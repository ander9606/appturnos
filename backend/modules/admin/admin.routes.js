'use strict';

const express = require('express');
const { body, param, query } = require('express-validator');

const { validar } = require('../../middleware/validator');
const { verificarToken, verificarRol } = require('../../middleware/authMiddleware');
const promoverTokenDeQuery = require('../../middleware/promoverTokenDeQuery');
const { ROLES } = require('../../config/constants');
const ctrl = require('./admin.controller');
const { CODIGOS_PLAN } = require('../suscripciones/planes.model');

const router = express.Router();

// Todos los endpoints de este módulo requieren ser super_admin.
const SOLO_SUPER = [ROLES.SUPER_ADMIN];

// ── Reportes ──────────────────────────────────────────────────────────────

// GET /api/admin/reportes/global
router.get(
  '/reportes/global',
  verificarToken,
  verificarRol(SOLO_SUPER),
  ctrl.reportesGlobales
);

// ── Planes y precios ─────────────────────────────────────────────────────

// GET /api/admin/planes
router.get('/planes', verificarToken, verificarRol(SOLO_SUPER), ctrl.listarPlanes);

// PUT /api/admin/planes/:codigo — el nuevo precio aplica a los próximos links
// de pago; lo ya pagado no cambia.
const enteroONull = (campo, { min, max }) =>
  body(campo)
    .exists().withMessage(`${campo} es requerido (null para "sin valor")`)
    .custom((v) => v === null || (Number.isInteger(v) && v >= min && v <= max))
    .withMessage(`${campo} debe ser un entero entre ${min} y ${max}, o null`);

router.put(
  '/planes/:codigo',
  verificarToken,
  verificarRol(SOLO_SUPER),
  [
    param('codigo').isIn(CODIGOS_PLAN),
    body('precio_cop').isInt({ min: 0, max: 10_000_000 }).toInt()
      .withMessage('precio_cop debe ser un entero entre 0 y 10.000.000'),
    body('precio_anual_cop').optional({ nullable: true }).isInt({ min: 0, max: 100_000_000 }).toInt()
      .withMessage('precio_anual_cop debe ser un entero entre 0 y 100.000.000'),
    enteroONull('max_trabajadores', { min: 1, max: 100_000 }),
    enteroONull('incluidos', { min: 0, max: 100_000 }),
    enteroONull('precio_adicional_cop', { min: 0, max: 1_000_000 }),
  ],
  validar,
  ctrl.actualizarPlan
);

// ── Salario mínimo (SMMLV) y auxilio de transporte ───────────────────────

const validarSmmlv = [
  body('smmlv').isInt({ min: 500_000, max: 20_000_000 }).toInt()
    .withMessage('smmlv debe ser un entero entre 500.000 y 20.000.000'),
  body('auxilio').isInt({ min: 0, max: 2_000_000 }).toInt()
    .withMessage('auxilio debe ser un entero entre 0 y 2.000.000'),
];

// GET /api/admin/smmlv — vigencias (las del código y las agregadas aquí), de la más reciente a la más antigua
router.get('/smmlv', verificarToken, verificarRol(SOLO_SUPER), ctrl.listarSmmlv);

// GET /api/admin/smmlv/vista-previa?smmlv=&auxilio= — qué cambiaría, sin guardar nada
router.get(
  '/smmlv/vista-previa',
  verificarToken,
  verificarRol(SOLO_SUPER),
  [
    query('smmlv').isInt({ min: 500_000, max: 20_000_000 }).toInt(),
    query('auxilio').isInt({ min: 0, max: 2_000_000 }).toInt(),
  ],
  validar,
  ctrl.vistaPreviaSmmlv
);

// POST /api/admin/smmlv — agrega una vigencia (no se edita ni se borra) y avisa por correo a los admin_empresa
router.post(
  '/smmlv',
  verificarToken,
  verificarRol(SOLO_SUPER),
  [body('desde').matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('desde debe ser AAAA-MM-DD'), ...validarSmmlv],
  validar,
  ctrl.crearSmmlv
);

// ── Empresas ──────────────────────────────────────────────────────────────

// GET /api/admin/empresas
router.get(
  '/empresas',
  verificarToken,
  verificarRol(SOLO_SUPER),
  [
    query('busqueda').optional().isString().trim(),
    query('plan').optional().isIn(CODIGOS_PLAN),
    query('activo').optional().isIn(['true', 'false']),
    query('page').optional().isInt({ min: 1 }).toInt(),
    query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  ],
  validar,
  ctrl.listarEmpresas
);

// GET /api/admin/empresas/:id
router.get(
  '/empresas/:id',
  verificarToken,
  verificarRol(SOLO_SUPER),
  [param('id').isInt({ min: 1 }).toInt()],
  validar,
  ctrl.obtenerEmpresa
);

// POST /api/admin/empresas
router.post(
  '/empresas',
  verificarToken,
  verificarRol(SOLO_SUPER),
  [
    body('nombre').isString().trim().notEmpty().withMessage('nombre requerido'),
    body('slug')
      .isString()
      .trim()
      .notEmpty()
      .matches(/^[a-z0-9-]+$/)
      .withMessage('slug: solo letras minúsculas, números y guiones'),
    body('nit').optional({ nullable: true }).isString().trim(),
    body('ciudad').optional({ nullable: true }).isString().trim(),
    body('plan')
      .optional()
      .isIn(CODIGOS_PLAN)
      .withMessage('plan inválido'),
    body('descripcion').optional({ nullable: true }).isString().trim(),
    body('admin_nombre').optional({ nullable: true }).isString().trim().notEmpty(),
    body('admin_email').optional({ nullable: true }).isEmail().withMessage('admin_email inválido'),
  ],
  validar,
  ctrl.crearEmpresa
);

// PUT /api/admin/empresas/:id
router.put(
  '/empresas/:id',
  verificarToken,
  verificarRol(SOLO_SUPER),
  [
    param('id').isInt({ min: 1 }).toInt(),
    body('nombre').optional().isString().trim().notEmpty(),
    body('nit').optional({ nullable: true }).isString().trim(),
    body('ciudad').optional({ nullable: true }).isString().trim(),
    body('plan').optional().isIn(CODIGOS_PLAN),
    body('acepta_postulaciones').optional().isBoolean().toBoolean(),
    body('descripcion').optional({ nullable: true }).isString().trim(),
    body('logo_url').optional({ nullable: true }).isURL().withMessage('logo_url debe ser una URL válida'),
  ],
  validar,
  ctrl.actualizarEmpresa
);

// GET /api/admin/empresas/:id/cuenta-cobro — cuenta de cobro del período vigente
// actual, sin depender de un evento Wompi puntual (ver generarCuentaCobroActual).
router.get(
  '/empresas/:id/cuenta-cobro',
  promoverTokenDeQuery,
  verificarToken,
  verificarRol(SOLO_SUPER),
  [
    param('id').isInt({ min: 1 }).toInt(),
    // Corrección manual de modalidad cuando la autodetectada (suscripcion_meses o el
    // último pago Wompi) está mal — ver generarCuentaCobroActual.
    query('meses').optional().isIn(['1', '12']).withMessage('meses debe ser 1 (mensual) o 12 (anual)'),
  ],
  validar,
  ctrl.descargarCuentaCobroEmpresa
);

// POST /api/admin/empresas/:id/link-pago
router.post(
  '/empresas/:id/link-pago',
  verificarToken,
  verificarRol(SOLO_SUPER),
  [
    param('id').isInt({ min: 1 }).toInt(),
    body('plan').isIn(CODIGOS_PLAN).withMessage('plan requerido'),
    body('meses').optional().isInt({ min: 1, max: 12 }).toInt(),
  ],
  validar,
  ctrl.generarLinkPago
);

// PATCH /api/admin/empresas/:id/suscripcion
router.patch(
  '/empresas/:id/suscripcion',
  verificarToken,
  verificarRol(SOLO_SUPER),
  [
    param('id').isInt({ min: 1 }).toInt(),
    body('plan').optional().isIn(CODIGOS_PLAN),
    body('vigente_hasta').optional({ nullable: true }).custom((v) => {
      if (v === null) return true;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error('vigente_hasta debe ser YYYY-MM-DD o null');
      return true;
    }),
    body('origen').optional().isIn(['manual', 'wompi', 'logiq360']),
  ],
  validar,
  ctrl.gestionarSuscripcion
);

// PATCH /api/admin/empresas/:id/estado
router.patch(
  '/empresas/:id/estado',
  verificarToken,
  verificarRol(SOLO_SUPER),
  [
    param('id').isInt({ min: 1 }).toInt(),
    body('activo').isBoolean().toBoolean().withMessage('activo debe ser true o false'),
  ],
  validar,
  ctrl.cambiarEstadoEmpresa
);

// DELETE /api/admin/empresas/:id — borrado permanente, ver AdminService.eliminarEmpresa
router.delete(
  '/empresas/:id',
  verificarToken,
  verificarRol(SOLO_SUPER),
  [param('id').isInt({ min: 1 }).toInt()],
  validar,
  ctrl.eliminarEmpresa
);

// ── Wompi eventos ─────────────────────────────────────────────────────────

// GET /api/admin/wompi-eventos
router.get(
  '/wompi-eventos',
  verificarToken,
  verificarRol(SOLO_SUPER),
  [
    query('estado').optional().isIn(['recibido', 'procesado', 'error', 'ignorado', 'rechazado']),
    query('empresa_id').optional().isInt({ min: 1 }).toInt(),
  ],
  validar,
  ctrl.listarWompiEventos
);

// POST /api/admin/wompi-eventos/:id/reintentar
router.post(
  '/wompi-eventos/:id/reintentar',
  verificarToken,
  verificarRol(SOLO_SUPER),
  [param('id').isInt({ min: 1 }).toInt()],
  validar,
  ctrl.reintentarWompiEvento
);

// GET /api/admin/wompi-eventos/:id/cuenta-cobro — PDF de la cuenta de cobro de un
// pago procesado. promoverTokenDeQuery antes de verificarToken: mobile la abre con
// WebBrowser.openBrowserAsync, que no manda headers propios (igual que reglas-pago).
router.get(
  '/wompi-eventos/:id/cuenta-cobro',
  promoverTokenDeQuery,
  verificarToken,
  verificarRol(SOLO_SUPER),
  [param('id').isInt({ min: 1 }).toInt()],
  validar,
  ctrl.descargarCuentaCobroWompi
);

module.exports = router;
