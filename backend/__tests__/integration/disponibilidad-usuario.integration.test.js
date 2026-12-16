/**
 * Migración 128 (disponibilidad por persona) y su modelo contra MySQL real: lo que un mock no
 * puede probar — qué copia el INSERT…SELECT, que re-ejecutarlo no reviva días, el UNIQUE, el
 * rollback, el formato de las horas y el ON DELETE CASCADE.
 * Se salta si no hay base: corre en CI (job "MySQL") o con RUN_DB_TESTS=1 y DB_* en el entorno.
 */
const fs = require('fs');
const path = require('path');

const corre = process.env.RUN_DB_TESTS === '1';
const d = corre ? describe : describe.skip;

// Solo el INSERT…SELECT de la migración (el CREATE TABLE ya lo aplicó `npm run migrate`).
const SQL_COPIA = fs.readFileSync(path.join(__dirname, '../../migrations/sql/128_disponibilidad_por_usuario.sql'), 'utf8')
  .split('\n').filter((l) => !l.startsWith('--')).join('\n')
  .match(/INSERT INTO disponibilidad_usuario[\s\S]*?;/)[0];

d('migración 128 y modelo: disponibilidad por usuario', () => {
  let pool, Model, empA, empB, usuMulti, usuSolo, fichas = [];
  const marca = Date.now();

  const filas = async (usuarioId) => (await pool.query(
    "SELECT dia_semana, TIME_FORMAT(hora_inicio, '%H:%i') AS ini, activo FROM disponibilidad_usuario WHERE usuario_id = ? ORDER BY dia_semana",
    [usuarioId]
  ))[0];

  beforeAll(async () => {
    ({ pool } = require('../../config/database'));
    Model = require('../../modules/trabajadores/trabajadores.model');
    const empresa = async (k) => (await pool.query(
      "INSERT INTO empresas (nombre, slug, plan) VALUES (?, ?, 'basico')", [`Test disp ${k}`, `t-disp-${k}-${marca}`]))[0].insertId;
    const usuario = async (k) => (await pool.query(
      "INSERT INTO usuarios (empresa_id, nombre, email, password_hash, rol) VALUES (?, 'Ana', ?, 'x', 'trabajador_turnos')",
      [empA, `t-disp-${k}-${marca}@test.local`]))[0].insertId;
    const ficha = async (empresaId, usuarioId) => {
      const id = (await pool.query(
        "INSERT INTO trabajadores (empresa_id, usuario_id, nombre, apellido, tipo, activo) VALUES (?, ?, 'Ana', 'Test', 'turnos', 1)",
        [empresaId, usuarioId]))[0].insertId;
      fichas.push(id);
      return id;
    };
    const slot = (empresaId, trabajadorId, dia, ini) => pool.query(
      "INSERT INTO disponibilidad_trabajador (empresa_id, trabajador_id, dia_semana, hora_inicio, hora_fin, activo) VALUES (?, ?, ?, ?, '23:00', 1)",
      [empresaId, trabajadorId, dia, ini]);

    empA = await empresa('a');
    empB = await empresa('b');
    usuMulti = await usuario('multi');
    usuSolo = await usuario('solo');
    const fA = await ficha(empA, usuMulti);
    const fB = await ficha(empB, usuMulti);
    const fSolo = await ficha(empA, usuSolo);
    const fSinCuenta = await ficha(empA, null);
    // Empresa A se guardó primero (lun, mar); empresa B después (lun, mié): gana B COMPLETA.
    await slot(empA, fA, 1, '08:00');
    await slot(empA, fA, 2, '08:00');
    await slot(empB, fB, 1, '14:00');
    await slot(empB, fB, 3, '14:00');
    await slot(empA, fSolo, 0, '06:00');
    await slot(empA, fSinCuenta, 5, '07:00');
    await pool.query(SQL_COPIA);
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query('DELETE FROM disponibilidad_usuario WHERE usuario_id IN (?, ?)', [usuMulti, usuSolo]);
    await pool.query('DELETE FROM disponibilidad_trabajador WHERE empresa_id IN (?, ?)', [empA, empB]);
    await pool.query('DELETE FROM trabajadores WHERE id IN (?)', [fichas]);
    await pool.query('DELETE FROM usuarios WHERE id IN (?, ?)', [usuMulti, usuSolo]);
    await pool.query('DELETE FROM empresas WHERE id IN (?, ?)', [empA, empB]);
    await pool.end();
  });

  test('copia el horario completo del último guardado, sin mezclar días de dos empresas', async () => {
    expect(await filas(usuMulti)).toEqual([
      { dia_semana: 1, ini: '14:00', activo: 1 },
      { dia_semana: 3, ini: '14:00', activo: 1 },
    ]);
    expect(await filas(usuSolo)).toEqual([{ dia_semana: 0, ini: '06:00', activo: 1 }]);
  });

  test('re-ejecutar la copia no revive días que la persona ya quitó', async () => {
    await Model.guardarDisponibilidad(usuMulti, [{ dia_semana: 4, hora_inicio: '09:00', hora_fin: '10:00', activo: true }]);
    await pool.query(SQL_COPIA);
    expect(await filas(usuMulti)).toEqual([{ dia_semana: 4, ini: '09:00', activo: 1 }]);
  });

  test('el modelo devuelve HH:MM, el mismo formato que el PUT acepta (la app reenvía lo que lee)', async () => {
    const [s] = await Model.obtenerDisponibilidad(usuMulti);
    expect(s).toMatchObject({ hora_inicio: '09:00', hora_fin: '10:00' });
  });

  test('guardar es todo o nada: si una fila falla, queda la disponibilidad anterior', async () => {
    const dup = { dia_semana: 2, hora_inicio: '08:00', hora_fin: '09:00', activo: true };
    await expect(Model.guardarDisponibilidad(usuMulti, [dup, dup])).rejects.toMatchObject({ errno: 1062 });
    expect(await filas(usuMulti)).toEqual([{ dia_semana: 4, ini: '09:00', activo: 1 }]);
  });

  test('guardar [] deja a la persona sin disponibilidad', async () => {
    await Model.guardarDisponibilidad(usuMulti, []);
    expect(await filas(usuMulti)).toEqual([]);
  });

  test('borrar el usuario borra su disponibilidad (ON DELETE CASCADE)', async () => {
    await pool.query('DELETE FROM trabajadores WHERE usuario_id = ?', [usuSolo]);
    await pool.query('DELETE FROM usuarios WHERE id = ?', [usuSolo]);
    expect(await filas(usuSolo)).toEqual([]);
  });
});
