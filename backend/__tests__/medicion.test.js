const { EventEmitter } = require('events');
const logger = require('../utils/logger');
const { medirPool, medirPeticiones, resumirSql } = require('../utils/medicion');

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
let warn;
beforeEach(() => { warn = jest.spyOn(logger, 'warn').mockImplementation(() => {}); process.env.SQL_LENTA_MS = '20'; process.env.HTTP_LENTA_MS = '20'; delete process.env.MEDICION; });
afterEach(() => { warn.mockRestore(); delete process.env.SQL_LENTA_MS; delete process.env.HTTP_LENTA_MS; jest.useRealTimers(); });

/** Pool falso: query tarda `ms`, y getConnection devuelve una conexión con su propio query. */
function poolFalso(ms) {
  const pool = new EventEmitter();
  const consulta = async () => { await dormir(ms); return [[{ a: 1 }, { a: 2 }, { a: 3 }]]; };
  pool.query = consulta; pool.execute = consulta;
  pool.getConnection = async () => ({ query: consulta, execute: consulta });
  return pool;
}

describe('medirPool — SQL lenta', () => {
  test('registra la consulta lenta con tiempo, filas y SQL en una línea, sin los parámetros', async () => {
    const pool = medirPool(poolFalso(40));
    const r = await pool.query('SELECT *\n   FROM trabajadores\n WHERE cedula = ?', ['1234567890']);
    expect(r[0]).toHaveLength(3); // el resultado pasa intacto
    expect(warn).toHaveBeenCalledTimes(1);
    const linea = warn.mock.calls[0][0];
    expect(linea).toMatch(/^\[SQL lenta\] \d+ms filas=3 :: SELECT \* FROM trabajadores WHERE cedula = \?$/);
    expect(linea).not.toContain('1234567890');
  });

  test('una consulta rápida no deja rastro', async () => {
    const pool = medirPool(poolFalso(0));
    await pool.query('SELECT 1');
    expect(warn).not.toHaveBeenCalled();
  });

  test('también mide las consultas de una conexión (transacciones) y execute', async () => {
    const pool = medirPool(poolFalso(40));
    const conn = await pool.getConnection();
    await conn.query('SELECT 2');
    await pool.execute('SELECT 3');
    expect(warn).toHaveBeenCalledTimes(2);
  });

  test('si la consulta falla registra igual el tiempo y propaga el error', async () => {
    const pool = poolFalso(0);
    pool.query = async () => { await dormir(40); throw new Error('boom'); };
    medirPool(pool);
    await expect(pool.query('SELECT x')).rejects.toThrow('boom');
    expect(warn.mock.calls[0][0]).toMatch(/filas=\? :: SELECT x/);
  });

  test('MEDICION=0 lo apaga', async () => {
    process.env.MEDICION = '0';
    const pool = medirPool(poolFalso(40));
    await pool.query('SELECT 1');
    expect(warn).not.toHaveBeenCalled();
  });

  test('resumirSql acota consultas enormes', () => {
    expect(resumirSql('SELECT ' + 'a, '.repeat(500))).toHaveLength(240);
  });
});

describe('medirPool — esperas por conexión', () => {
  test('cada minuto avisa cuántas consultas esperaron, y vuelve a cero', () => {
    jest.useFakeTimers();
    const pool = medirPool(poolFalso(0), { cadaMs: 60_000 });
    pool.emit('enqueue'); pool.emit('enqueue'); pool.emit('enqueue');
    jest.advanceTimersByTime(60_000);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/\[pool\] 3 consulta\(s\) esperaron/);
    jest.advanceTimersByTime(60_000);
    expect(warn).toHaveBeenCalledTimes(1); // minuto sin esperas: silencio
  });
});

describe('medirPeticiones', () => {
  function correr(ms, { ruta = true } = {}) {
    const req = { method: 'GET', baseUrl: '/api/turnos', url: '/asignaciones/7?token=SECRETO', ...(ruta && { route: { path: '/asignaciones/:id' } }) };
    const res = Object.assign(new EventEmitter(), { statusCode: 200, getHeader: () => 102400 });
    medirPeticiones()(req, res, () => {});
    return dormir(ms).then(() => res.emit('finish'));
  }

  test('registra la lenta con el patrón de la ruta (sin ids ni token), estado y bytes', async () => {
    await correr(40);
    const linea = warn.mock.calls[0][0];
    expect(linea).toMatch(/^\[HTTP lenta\] \d+ms GET \/api\/turnos\/asignaciones\/:id -> 200 \(102400 bytes\)$/);
    expect(linea).not.toContain('SECRETO');
  });

  test('una petición rápida no deja rastro', async () => {
    await correr(0);
    expect(warn).not.toHaveBeenCalled();
  });

  test('una ruta que no existe (404) no filtra la URL', async () => {
    await correr(40, { ruta: false });
    expect(warn.mock.calls[0][0]).toContain('(sin ruta)');
    expect(warn.mock.calls[0][0]).not.toContain('SECRETO');
  });
});
