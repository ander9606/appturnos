'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = rateLimit;
const { body, param } = require('express-validator');

const { validar } = require('../../middleware/validator');
const { verificarToken, intentarAutenticar, verificarRol } = require('../../middleware/authMiddleware');
const { ROLES } = require('../../config/constants');
const ctrl = require('./auth.controller');

const router = express.Router();

// Clave por destino (no solo IP): un SMS/email cuesta dinero real y hostigar
// un número/correo ajeno no requiere cambiar de red. Cae a IP si no hay
// destino válido (el body ya pasó por validar/destinoSanitizado en ese punto).
const otpLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 3,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.body?.destino || ipKeyGenerator(req.ip),
  message: { success: false, message: 'Demasiados códigos solicitados, intenta más tarde' },
});

// Además del límite por destino: sin tope por IP, un atacante podría usar el
// endpoint para mandar correos/SMS desde nuestro dominio a cualquier lista de destinos.
const otpIpLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  message: { success: false, message: 'Demasiados códigos solicitados, intenta más tarde' },
});

const emailSanitizado = body('email')
  .isEmail()
  .withMessage('Email inválido')
  .bail()
  .customSanitizer((v) => v.trim().toLowerCase());

// POST /api/auth/login
router.post(
  '/login',
  [emailSanitizado, body('password').notEmpty().withMessage('Contraseña requerida')],
  validar,
  ctrl.login
);

// POST /api/auth/refresh
router.post(
  '/refresh',
  [body('refresh_token').notEmpty().withMessage('refresh_token requerido')],
  validar,
  ctrl.refresh
);

// POST /api/auth/logout
router.post(
  '/logout',
  [body('refresh_token').notEmpty().withMessage('refresh_token requerido')],
  validar,
  ctrl.logout
);

// GET /api/auth/me
router.get('/me', verificarToken, ctrl.me);

// GET /api/auth/verificar-cedula?cedula=xxx — público (sin token también funciona),
// pero el nombre de la empresa que invitó solo se revela si llega autenticado.
router.get('/verificar-cedula', intentarAutenticar, ctrl.verificarCedula);

// POST /api/auth/activar-cuenta
router.post(
  '/activar-cuenta',
  [
    body('cedula').isString().trim().notEmpty().withMessage('Cédula requerida'),
    emailSanitizado,
    body('password')
      .isString()
      .isLength({ min: 8 })
      .withMessage('La contraseña debe tener al menos 8 caracteres'),
    body('email_token').isString().notEmpty().withMessage('Token de verificación de email requerido'),
  ],
  validar,
  ctrl.activarCuenta
);

// POST /api/auth/registro-empresa — registro público de empresa nueva + admin_empresa.
router.post(
  '/registro-empresa',
  [
    body('nombre_empresa').isString().trim().notEmpty().withMessage('Nombre de empresa requerido'),
    body('nit').optional({ values: 'falsy' }).isString().trim(),
    body('descripcion').optional({ values: 'falsy' }).isString().trim().isLength({ max: 500 }),
    body('actividad').optional({ values: 'falsy' }).isString().trim().isLength({ max: 200 }),
    body('telefono').optional({ values: 'falsy' }).isString().trim().isLength({ max: 30 }),
    body('email_empresa').optional({ values: 'falsy' }).isEmail().withMessage('Email de empresa inválido')
      .customSanitizer(v => v.trim().toLowerCase()),
    body('direccion').optional({ values: 'falsy' }).isString().trim().isLength({ max: 300 }),
    body('ciudad').isString().trim().notEmpty().withMessage('Ciudad requerida').isLength({ max: 100 }),
    body('nombre').isString().trim().notEmpty().withMessage('Nombre requerido'),
    body('apellido').optional().isString().trim(),
    emailSanitizado,
    body('password')
      .isString()
      .isLength({ min: 8 })
      .withMessage('La contraseña debe tener al menos 8 caracteres'),
    body('email_token').isString().notEmpty().withMessage('Token de verificación de email requerido'),
  ],
  validar,
  ctrl.registrarEmpresa
);

// Mismo criterio que emailSanitizado — un destino "email" debe llegar en
// minúsculas para calzar con el email que /registro-empresa y /registro
// terminan guardando/validando. No afecta destinos "telefono" (no-op en dígitos).
const destinoSanitizado = body('destino')
  .isString()
  .trim()
  .notEmpty()
  .withMessage('destino requerido')
  .customSanitizer((v) => v.toLowerCase());

// POST /api/auth/enviar-otp — envía código OTP por email o SMS
router.post(
  '/enviar-otp',
  [
    body('tipo').isIn(['email', 'telefono']).withMessage('tipo debe ser "email" o "telefono"'),
    destinoSanitizado,
    body('proposito')
      .optional()
      .isIn(['recuperacion'])
      .withMessage('proposito inválido')
      .bail()
      .custom((v, { req }) => req.body.tipo === 'email')
      .withMessage('La recuperación solo aplica a email'),
  ],
  validar,
  otpIpLimiter,
  otpLimiter,
  ctrl.enviarOtp,
);

// POST /api/auth/verificar-otp — verifica OTP y devuelve token de verificación
router.post(
  '/verificar-otp',
  [
    body('tipo').isIn(['email', 'telefono']).withMessage('tipo debe ser "email" o "telefono"'),
    destinoSanitizado,
    body('codigo').isString().isLength({ min: 6, max: 6 }).withMessage('codigo debe tener 6 dígitos'),
  ],
  validar,
  ctrl.verificarOtp,
);

// POST /api/auth/registro — registro libre para trabajador_turnos (marketplace).
// No requiere cédula ni empresa preexistente. Solo se verifica el email por
// OTP — el teléfono queda como dato de contacto opcional sin verificar
// (SMS tiene costo por mensaje; se retoma si hace falta más adelante).
router.post(
  '/registro',
  [
    body('nombre').isString().trim().notEmpty().withMessage('Nombre requerido'),
    body('apellido').optional().isString().trim(),
    emailSanitizado,
    body('telefono').optional({ values: 'falsy' }).isString().trim(),
    body('password')
      .isString()
      .isLength({ min: 8 })
      .withMessage('La contraseña debe tener al menos 8 caracteres'),
    body('email_token').isString().notEmpty().withMessage('Token de verificación de email requerido'),
  ],
  validar,
  ctrl.registrar
);

// PATCH /api/auth/me — actualizar nombre / apellido / email / telefono
router.patch(
  '/me',
  verificarToken,
  [
    body('nombre').optional().isString().trim().notEmpty().withMessage('Nombre inválido'),
    body('apellido').optional().isString().trim(),
    body('email')
      .optional()
      .isEmail().withMessage('Email inválido').bail()
      .customSanitizer((v) => v.trim().toLowerCase()),
    body('telefono').optional().isString().trim().isLength({ min: 7, max: 20 }).withMessage('Teléfono inválido'),
    body('telefono_token').optional().isString(),
  ],
  validar,
  ctrl.actualizarPerfil
);

// PATCH /api/auth/me/foto — actualizar foto de perfil
router.patch(
  '/me/foto',
  verificarToken,
  [body('foto_b64').optional({ values: 'falsy' }).isString().withMessage('foto_b64 debe ser string base64')],
  validar,
  ctrl.actualizarFoto
);

// PATCH /api/auth/me/password — cambiar contraseña
router.patch(
  '/me/password',
  verificarToken,
  [
    body('password_actual').notEmpty().withMessage('Contraseña actual requerida'),
    body('password_nueva')
      .isString()
      .isLength({ min: 8 })
      .withMessage('La nueva contraseña debe tener al menos 8 caracteres'),
  ],
  validar,
  ctrl.cambiarPassword
);

// DELETE /api/auth/me — eliminar (anonimizar) la propia cuenta
router.delete(
  '/me',
  verificarToken,
  [body('password').notEmpty().withMessage('Contraseña requerida')],
  validar,
  ctrl.eliminarCuenta
);

// admin_empresa puede repetirse (socios/co-dueños) — crear/editar/eliminar
// aquí ya valida que nunca quede la empresa sin ningún admin activo.
const ROLES_GESTOR = ['admin_empresa', 'jefe_turnos', 'jefe_nomina', 'nomina'];
const idGestorParam = param('id').isInt({ min: 1 }).withMessage('id inválido');

// POST /api/auth/crear-gestor — admin_empresa crea un usuario gestor en su empresa
router.post(
  '/crear-gestor',
  verificarToken,
  verificarRol([ROLES.ADMIN_EMPRESA]),
  [
    body('nombre').isString().trim().notEmpty().withMessage('Nombre requerido'),
    body('apellido').optional().isString().trim(),
    emailSanitizado,
    body('rol')
      .isIn(ROLES_GESTOR)
      .withMessage(`Rol inválido. Usa: ${ROLES_GESTOR.join(', ')}`),
  ],
  validar,
  ctrl.crearGestor
);

// GET /api/auth/gestores — lista gestores de la empresa
router.get('/gestores', verificarToken, verificarRol([ROLES.ADMIN_EMPRESA]), ctrl.listarGestores);

// PUT /api/auth/gestores/:id — editar nombre/apellido/email/rol de un gestor ya creado
router.put(
  '/gestores/:id',
  verificarToken,
  verificarRol([ROLES.ADMIN_EMPRESA]),
  [
    idGestorParam,
    body('nombre').optional().isString().trim().notEmpty().withMessage('Nombre inválido'),
    body('apellido').optional({ values: 'falsy' }).isString().trim(),
    body('email').optional().isEmail().withMessage('Email inválido').bail().customSanitizer((v) => v.trim().toLowerCase()),
    body('rol').optional().isIn(ROLES_GESTOR).withMessage(`Rol inválido. Usa: ${ROLES_GESTOR.join(', ')}`),
  ],
  validar,
  ctrl.actualizarGestor
);

// DELETE /api/auth/gestores/:id — elimina (anonimiza) un gestor, nunca borra la fila
router.delete(
  '/gestores/:id',
  verificarToken,
  verificarRol([ROLES.ADMIN_EMPRESA]),
  [idGestorParam],
  validar,
  ctrl.eliminarGestor
);

// PATCH /api/auth/gestores/:id/activo — activar/desactivar un gestor
router.patch(
  '/gestores/:id/activo',
  verificarToken,
  verificarRol([ROLES.ADMIN_EMPRESA]),
  [idGestorParam, body('activo').isBoolean().withMessage('activo debe ser booleano')],
  validar,
  ctrl.setActivoGestor
);

// PATCH /api/auth/me/terminos — aceptar términos y condiciones
router.patch('/me/terminos', verificarToken, ctrl.aceptarTerminos);

// POST /api/auth/reset-password — restablecer contraseña vía OTP de email (sin sesión)
router.post(
  '/reset-password',
  [
    emailSanitizado,
    body('password')
      .isString()
      .isLength({ min: 8 })
      .withMessage('La contraseña debe tener al menos 8 caracteres'),
    body('email_token').isString().notEmpty().withMessage('Token de verificación de email requerido'),
  ],
  validar,
  ctrl.resetPassword
);

// Sub-router OAuth — POST /api/auth/oauth/:provider, etc.
router.use('/oauth', require('./oauth/oauth.routes'));

module.exports = router;
