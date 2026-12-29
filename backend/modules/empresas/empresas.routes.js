'use strict';

const express = require('express');
const { body, query, param } = require('express-validator');

const { validar } = require('../../middleware/validator');
const { verificarToken, verificarRol } = require('../../middleware/authMiddleware');
const promoverTokenDeQuery = require('../../middleware/promoverTokenDeQuery');
const verificarSuscripcion = require('../../middleware/verificarSuscripcion');
const { ROLES } = require('../../config/constants');
const ctrl = require('./empresas.controller');
const { CODIGOS_PLAN } = require('../suscripciones/planes.model');

const router = express.Router();

const PUEDEN_VER_DIRECTORIO = [
  ROLES.TRABAJADOR_TURNOS,
  ROLES.ADMIN_EMPRESA,
  ROLES.JEFE_TURNOS,
];

const SOLO_ADMIN = [ROLES.ADMIN_EMPRESA];

// GET /api/empresas/reglas-pago — PDF de reglas de cálculo de pagos, solo
// admin_empresa (documento pensado para quien administra la empresa, no
// para todo el equipo). Acepta ?token= para abrirlo desde el navegador
// externo en mobile (WebBrowser.openBrowserAsync, sin headers propios).
router.get(
  '/reglas-pago',
  promoverTokenDeQuery,
  verificarToken,
  verificarRol(SOLO_ADMIN),
  ctrl.reglasPago
);

// GET /api/empresas/directorio
router.get(
  '/directorio',
  verificarToken,
  verificarRol(PUEDEN_VER_DIRECTORIO),
  [
    query('busqueda').optional().isString().trim(),
    query('ciudad').optional().isString().trim(),
    query('page').optional().isInt({ min: 1 }).toInt(),
    query('limit').optional().isInt({ min: 1, max: 50 }).toInt(),
  ],
  validar,
  ctrl.directorio
);

// GET /api/empresas/suscripcion — cualquier rol autenticado consulta el estado de su suscripción
router.get('/suscripcion', verificarToken, ctrl.obtenerSuscripcion);

// GET /api/empresas/opciones — cualquier rol autenticado sabe si su empresa usa grupos de turnos y cómo los llama
router.get('/opciones', verificarToken, ctrl.opcionesGruposTurno);

// POST /api/empresas/suscripcion/pagar — admin_empresa genera su propio link de pago Wompi.
// Empresas con integracion_config activa (logiq360) quedan excluidas — 409, ver empresas.service.js.
router.post(
  '/suscripcion/pagar',
  verificarToken,
  verificarRol(SOLO_ADMIN),
  [
    body('meses').optional().isInt({ min: 1, max: 12 }).toInt(),
    body('plan').optional().isIn(CODIGOS_PLAN),
  ],
  validar,
  ctrl.generarLinkPago
);

// POST /api/empresas/suscripcion/cancelar — deja de renovar (no cobra de nuevo ni
// manda más recordatorios); el acceso ya pagado sigue hasta que venza. Ver empresas.service.js.
router.post('/suscripcion/cancelar', verificarToken, verificarRol(SOLO_ADMIN), ctrl.cancelarSuscripcion);

// POST /api/empresas/suscripcion/reactivar — revierte la cancelación antes de que venza.
router.post('/suscripcion/reactivar', verificarToken, verificarRol(SOLO_ADMIN), ctrl.reactivarSuscripcion);

// GET /api/empresas/me — admin_empresa ve su propia empresa (campos completos)
// Debe ir ANTES de /:id para que Express no interprete "me" como un ID.
router.get('/me', verificarToken, verificarRol(SOLO_ADMIN), ctrl.miEmpresa);

// PATCH /api/empresas/me — admin_empresa actualiza su empresa
router.patch(
  '/me',
  verificarToken,
  verificarRol(SOLO_ADMIN),
  verificarSuscripcion,
  [
    body('nombre').optional().isString().trim().notEmpty().withMessage('nombre no puede ir vacío'),
    body('nit').optional({ values: 'falsy' }).isString().trim(),
    body('representante_nombre').optional({ values: 'falsy' }).isString().trim().isLength({ max: 150 }),
    body('representante_cedula').optional({ values: 'falsy' }).isString().trim().isLength({ max: 20 }),
    // Acepta tanto el SVG de trazos (mobile, como trabajadores.firma_guardada) como una imagen subida (web, como logo_url).
    body('firma_representante_b64').optional({ values: 'falsy' }).isString().isLength({ max: 500000 }).withMessage('firma_representante_b64 inválida o demasiado grande'),
    body('ciudad').optional({ values: 'falsy' }).isString().trim(),
    body('descripcion').optional({ values: 'falsy' }).isString().trim(),
    body('actividad').optional({ values: 'falsy' }).isString().trim(),
    // Acepta tanto una URL externa como un data URI subido desde la app (cámara/galería).
    body('logo_url').optional({ values: 'falsy' }).isString().withMessage('logo_url inválido'),
    body('telefono').optional({ values: 'falsy' }).isString().trim().isLength({ max: 30 }),
    body('email_empresa').optional({ values: 'falsy' }).isEmail().withMessage('email_empresa debe ser un email válido')
      .customSanitizer(v => v.trim().toLowerCase()),
    body('direccion').optional({ values: 'falsy' }).isString().trim().isLength({ max: 300 }),
    body('acepta_postulaciones').optional().isBoolean().withMessage('acepta_postulaciones debe ser booleano'),
    body('tipo_liquidacion').optional().isIn(['mensual', 'quincenal', 'semanal']).withMessage('tipo_liquidacion inválido'),
    body('tipo_contrato').optional().isIn(['laboral', 'prestacion_servicios']).withMessage('tipo_contrato inválido'),
    body('sumar_nocturnas_festivo').optional().isBoolean().withMessage('sumar_nocturnas_festivo debe ser booleano'),
    body('regla_domingo_habitual').optional().isIn(['ley', 'dos_meses']).withMessage('regla_domingo_habitual inválida'),
    body('vacaciones_sabado_habil').optional().isBoolean().withMessage('vacaciones_sabado_habil debe ser booleano'),
    // Grupos de turnos: el propio admin enciende la función y decide cómo la llama (p. ej. "Evento", "Obra").
    body('usa_grupos_turno').optional().isBoolean().withMessage('usa_grupos_turno debe ser booleano'),
    body('etiqueta_grupo').optional({ values: 'falsy' }).isString().trim().isLength({ min: 1, max: 40 }).withMessage('etiqueta_grupo inválida (máx. 40 caracteres)'),
  ],
  validar,
  ctrl.actualizarMiEmpresa
);

// GET /api/empresas/me/historial-firma — auditoría legal de cambios a la firma del representante
router.get('/me/historial-firma', verificarToken, verificarRol(SOLO_ADMIN), ctrl.historialFirma);

// POST /api/empresas/reprocesar-recargos — reclasifica el período abierto con
// la config de recargos actual (ver RegistrosService.reprocesarPeriodoAbierto).
router.post(
  '/reprocesar-recargos',
  verificarToken,
  verificarRol(SOLO_ADMIN),
  verificarSuscripcion,
  ctrl.reprocesarRecargos
);

// GET /api/empresas/:id — detalle público
router.get(
  '/:id',
  verificarToken,
  verificarRol(PUEDEN_VER_DIRECTORIO),
  [param('id').isInt({ min: 1 }).toInt().withMessage('id de empresa inválido')],
  validar,
  ctrl.detalle
);

module.exports = router;
