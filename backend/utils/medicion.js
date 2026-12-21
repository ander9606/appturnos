'use strict';

/**
 * Medición mínima para saber DÓNDE está la lentitud sin adivinar (sin dependencias, solo logs):
 *   - medirPool(pool):      consultas SQL lentas + cuántas esperaron una conexión libre del pool (por minuto).
 *   - medirPeticiones():    middleware que registra las peticiones HTTP lentas con ruta, estado y tamaño.
 *
 * Qué NUNCA se registra: parámetros de las consultas (pueden ser datos personales) ni la query string de la URL
 * (puede llevar `?token=`); de la URL solo se guarda el patrón de la ruta (`/api/turnos/:id`), no los valores.
 *
 * Umbrales por entorno: SQL_LENTA_MS (200), HTTP_LENTA_MS (1000). MEDICION=0 lo apaga todo.
 */

const logger = require('./logger');

const activa = () => process.env.MEDICION !== '0';
const umbralSql = () => Number(process.env.SQL_LENTA_MS) || 200;
const umbralHttp = () => Number(process.env.HTTP_LENTA_MS) || 1000;

/** SQL en una línea y acotada: la forma de la consulta basta para reconocerla en el código. */
const resumirSql = (sql) => String(sql?.sql ?? sql).replace(/\s+/g, ' ').trim().slice(0, 240);

/** Filas devueltas (SELECT) o afectadas (INSERT/UPDATE/DELETE) de un resultado de mysql2. */
function filasDe(resultado) {
  const r = Array.isArray(resultado) ? resultado[0] : resultado;
  return Array.isArray(r) ? r.length : (r?.affectedRows ?? 0);
}

/** Envuelve `objeto[metodo]` (query/execute) para cronometrarlo. Idempotente. */
function cronometrar(objeto, metodo) {
  const original = objeto[metodo];
  if (typeof original !== 'function' || original.__medido) return;
  const envuelto = async function (...args) {
    const t0 = process.hrtime.bigint();
    let resultado;
    try {
      resultado = await original.apply(this, args);
      return resultado;
    } finally {
      const ms = Number(process.hrtime.bigint() - t0) / 1e6;
      if (ms >= umbralSql()) {
        // Si la consulta falló no hay resultado: se registra igual el tiempo, con filas "?".
        const filas = resultado === undefined ? '?' : filasDe(resultado);
        logger.warn(`[SQL lenta] ${Math.round(ms)}ms filas=${filas} :: ${resumirSql(args[0])}`);
      }
    }
  };
  envuelto.__medido = true;
  objeto[metodo] = envuelto;
}

/**
 * Instrumenta un pool de mysql2/promise: query/execute del pool, las de cada conexión que se pide
 * con getConnection (las transacciones), y un contador por minuto de consultas que esperaron conexión.
 */
function medirPool(pool, { cadaMs = 60_000 } = {}) {
  if (!activa()) return pool;

  cronometrar(pool, 'query');
  cronometrar(pool, 'execute');

  const getConnection = pool.getConnection.bind(pool);
  pool.getConnection = async (...args) => {
    const conn = await getConnection(...args);
    cronometrar(conn, 'query');
    cronometrar(conn, 'execute');
    return conn;
  };

  // 'enqueue' se emite cada vez que una consulta tiene que ESPERAR porque las conexiones están todas ocupadas:
  // si pasa a menudo, el límite del pool (connectionLimit) es lo que frena la app, no las consultas.
  let esperas = 0;
  pool.on('enqueue', () => { esperas += 1; });
  const temporizador = setInterval(() => {
    if (esperas > 0) {
      logger.warn(`[pool] ${esperas} consulta(s) esperaron una conexión libre en el último minuto`);
      esperas = 0;
    }
  }, cadaMs);
  temporizador.unref(); // que el temporizador no impida cerrar el proceso

  return pool;
}

/** Middleware: registra las peticiones que tardan más del umbral (o terminan sin respuesta completa). */
function medirPeticiones() {
  return (req, res, next) => {
    if (!activa()) return next();
    const t0 = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - t0) / 1e6;
      if (ms < umbralHttp()) return;
      // Patrón de la ruta, no la URL real: sin ids ni query string (`?token=`). Fuera de Express (404): solo el método.
      const ruta = req.route ? `${req.baseUrl}${req.route.path}` : '(sin ruta)';
      const bytes = res.getHeader('content-length') ?? '?';
      logger.warn(`[HTTP lenta] ${Math.round(ms)}ms ${req.method} ${ruta} -> ${res.statusCode} (${bytes} bytes)`);
    });
    next();
  };
}

module.exports = { medirPool, medirPeticiones, resumirSql, filasDe };
