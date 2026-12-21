'use strict';

const Sentry = require('../instrument');
const AppError = require('../utils/AppError');
const logger = require('../utils/logger');

/**
 * Mapea errores conocidos de MySQL a respuestas legibles.
 * @returns {AppError|null}
 */
function traducirErrorMySQL(err) {
  switch (err.code) {
    case 'ER_DUP_ENTRY':
      return new AppError('Ya existe un registro con esos datos', 409);
    case 'ER_NO_REFERENCED_ROW_2':
    case 'ER_NO_REFERENCED_ROW':
      return new AppError('Referencia a un registro inexistente', 400);
    case 'ER_ROW_IS_REFERENCED_2':
    case 'ER_ROW_IS_REFERENCED':
      return new AppError('No se puede eliminar: tiene registros asociados', 409);
    case 'ER_TRUNCATED_WRONG_VALUE':
    case 'ER_TRUNCATED_WRONG_VALUE_FOR_FIELD':
      return new AppError('Tipo de dato inválido: verifica que las horas sean fechas válidas en formato ISO 8601', 422);
    case 'ER_DATA_OUT_OF_RANGE':
      return new AppError('Valor fuera de rango permitido', 422);
    default:
      return null;
  }
}

/**
 * Manejador de errores central. Debe registrarse al final de la cadena
 * de middleware en server.js (después de las rutas).
 */
// eslint-disable-next-line no-unused-vars -- Express identifica el handler por su aridad (4 args).
function errorHandler(err, req, res, _next) {
  let error = err;

  if (!(error instanceof AppError)) {
    const mysqlErr = error?.code ? traducirErrorMySQL(error) : null;
    error = mysqlErr || error;
  }

  // Errores de body-parser (JSON malformado, body demasiado grande): son del cliente, no un 500.
  if (!(error instanceof AppError) && error?.type === 'entity.too.large') {
    error = new AppError('El archivo o la foto es demasiado pesada. Intenta con una más liviana.', 413);
  } else if (!(error instanceof AppError) && error?.type === 'entity.parse.failed') {
    error = new AppError('JSON inválido en la petición', 400);
  }

  const esOperacional = error instanceof AppError;
  const statusCode = esOperacional ? error.statusCode : 500;

  // El cliente cortó la conexión antes de que termináramos de leer el body (logout/backgrounding
  // en mobile con un fetch en vuelo, red inestable, etc.) — raw-body lo reporta como error, pero
  // no es un bug del servidor: no hay nada que corregir ni alertar. El socket ya está cerrado del
  // lado del cliente, así que la respuesta de abajo no le llega a nadie de todos modos.
  const esAbortoDeCliente = error?.type === 'request.aborted';

  if (!esOperacional && !esAbortoDeCliente) {
    logger.error(`${req.method} ${req.originalUrl}`, err.stack || err.message);
    Sentry.captureException(err);
  }

  const cuerpo = {
    success: false,
    status: esOperacional ? error.status : 'error',
    message: esOperacional ? error.message : 'Error interno del servidor',
  };

  if (esOperacional && error.codigo) {
    cuerpo.codigo = error.codigo;
  }

  if (esOperacional && Array.isArray(error.detalles)) {
    cuerpo.detalles = error.detalles;
  }

  if (process.env.NODE_ENV !== 'production') {
    if (!esOperacional) {
      cuerpo.stack = err.stack;
      cuerpo.debug_message = err.message;
      cuerpo.debug_code = error?.code;
    }
  }

  res.status(statusCode).json(cuerpo);
}

/** Handler 404 para rutas no registradas. */
function noEncontrado(req, _res, next) {
  next(new AppError(`Ruta no encontrada: ${req.method} ${req.originalUrl}`, 404));
}

module.exports = { errorHandler, noEncontrado };
