'use strict';

/**
 * Error operacional con código HTTP.
 * Los errores creados con esta clase son "esperados" (validación, permisos,
 * no encontrado, etc.) y el errorHandler los devuelve tal cual al cliente.
 * Cualquier otro error se trata como fallo interno (500).
 */
class AppError extends Error {
  /**
   * @param {string} mensaje  Texto legible para el cliente.
   * @param {number} statusCode  Código HTTP (default 500).
   * @param {string} [codigo]  Identificador estable para que el cliente decida qué hacer SIN depender del texto
   *   (que se puede reescribir): p. ej. 'YA_POSTULADO'. Va en la respuesta como `codigo`. Opcional: casi todos
   *   los errores solo necesitan el mensaje. (No se llama `code`: el errorHandler ya usa `err.code` para MySQL.)
   */
  constructor(mensaje, statusCode = 500, codigo) {
    super(mensaje);
    this.statusCode = statusCode;
    if (codigo) this.codigo = codigo;
    this.status = statusCode >= 400 && statusCode < 500 ? 'fail' : 'error';
    this.esOperacional = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

module.exports = AppError;
