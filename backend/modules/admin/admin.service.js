'use strict';

const crypto = require('crypto');
const bcrypt = require('bcrypt');

const AdminModel = require('./admin.model');
const AuthModel = require('../auth/auth.model');
const AppError = require('../../utils/AppError');
const logger = require('../../utils/logger');
const { enviarEmail } = require('../../utils/mailer');
const { plantillaCorreo, esc, tablaDatos } = require('../../utils/plantillaCorreo');
const { ROLES } = require('../../config/constants');
const { PlanesModel, CODIGOS_PLAN, montoSuscripcionCop } = require('../suscripciones/planes.model');
const { SmmlvModel } = require('../suscripciones/smmlv.model');
const { smmlvEn, combinarVigencias } = require('../../utils/laboralUtils');
const { SMMLV_VIGENCIAS, HORAS_MES_NOMINA, SUBSIDIO_TRANSPORTE_TOPE_SMMLV } = require('../../config/constants');
const EmpresasModel = require('../empresas/empresas.model');

const DEFAULT_PAGE_SIZE = 20;
const BCRYPT_ROUNDS = 11;

/** Contraseña temporal aleatoria de alta entropía (9 bytes ≈ 12 caracteres URL-safe). */
function generarPasswordTemporal() {
  return crypto.randomBytes(9).toString('base64url');
}

function credencialesHtml({ nombre, empresa, email, password }) {
  return plantillaCorreo({
    titulo: 'Tu cuenta de administrador está lista',
    cuerpo:
      `<p style="margin:0 0 12px">Hola <strong>${esc(nombre)}</strong>,</p>` +
      `<p style="margin:0">Se creó tu cuenta de administrador para <strong>${esc(empresa)}</strong> en Zaturno. Estas son tus credenciales de acceso:</p>` +
      tablaDatos([['Email', email], ['Contraseña', password]]),
    nota: 'Por seguridad, cambia esta contraseña apenas ingreses.',
  });
}

const AdminService = {
  // ── Empresas ──────────────────────────────────────────────────────────────

  async listarEmpresas({ busqueda, activo, plan, sumarRecargos, page = 1, limit = DEFAULT_PAGE_SIZE } = {}) {
    const offset = (page - 1) * limit;
    const { data, total } = await AdminModel.listarEmpresas({
      busqueda: busqueda?.trim() || undefined,
      activo,
      plan,
      sumarRecargos,
      limit,
      offset,
    });
    return {
      data,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    };
  },

  async obtenerEmpresa(id) {
    const empresa = await AdminModel.obtenerEmpresa(id);
    if (!empresa) throw new AppError('Empresa no encontrada', 404);
    return empresa;
  },

  async crearEmpresa({ nombre, slug, nit, ciudad, plan, descripcion, admin_nombre, admin_email }) {
    if (!nombre?.trim()) throw new AppError('El nombre es obligatorio', 400);
    if (!slug?.trim()) throw new AppError('El slug es obligatorio', 400);
    if ((admin_nombre && !admin_email) || (!admin_nombre && admin_email)) {
      throw new AppError('admin_nombre y admin_email deben enviarse juntos', 400);
    }

    // Slug: solo letras minúsculas, números y guiones
    const slugLimpio = slug.trim().toLowerCase();
    if (!/^[a-z0-9-]+$/.test(slugLimpio)) {
      throw new AppError('El slug solo puede contener letras minúsculas, números y guiones', 400);
    }

    const existe = await AdminModel.existeSlug(slugLimpio);
    if (existe) throw new AppError('El slug ya está en uso por otra empresa', 409);

    const emailAdmin = admin_email?.trim().toLowerCase() || null;
    if (emailAdmin) {
      const existente = await AuthModel.buscarUsuarioPorEmail(emailAdmin);
      if (existente) throw new AppError('El email del administrador ya está registrado', 409);
    }

    const id = await AdminModel.crearEmpresa({
      nombre: nombre.trim(),
      slug: slugLimpio,
      nit: nit?.trim() || null,
      ciudad: ciudad?.trim() || null,
      plan: plan || 'basico',
      descripcion: descripcion?.trim() || null,
    });

    let credencialesEnviadas = false;
    if (emailAdmin) {
      const passwordTemporal = generarPasswordTemporal();
      const passwordHash = await bcrypt.hash(passwordTemporal, BCRYPT_ROUNDS);
      await AuthModel.crearGestor({
        empresaId: id,
        nombre: admin_nombre.trim(),
        apellido: null,
        email: emailAdmin,
        passwordHash,
        rol: ROLES.ADMIN_EMPRESA,
      });
      try {
        await enviarEmail({
          to: emailAdmin,
          subject: 'Tu cuenta de administrador en Zaturno',
          html: credencialesHtml({ nombre: admin_nombre.trim(), empresa: nombre.trim(), email: emailAdmin, password: passwordTemporal }),
        });
        credencialesEnviadas = true;
      } catch (err) {
        // El usuario ya quedó creado — no reventar la creación de la empresa por un fallo de SMTP.
        logger.error(`No se pudo enviar credenciales a ${emailAdmin} (empresa ${id}): ${err.message}`);
      }
    }

    const empresa = await AdminModel.obtenerEmpresa(id);
    return { ...empresa, admin_creado: Boolean(emailAdmin), credenciales_email_enviado: credencialesEnviadas };
  },

  async actualizarEmpresa(id, datos) {
    await AdminService.obtenerEmpresa(id); // throws 404 if not found

    const campos = {};
    if (datos.nombre !== undefined) campos.nombre = datos.nombre.trim();
    if (datos.nit !== undefined) campos.nit = datos.nit?.trim() || null;
    if (datos.ciudad !== undefined) campos.ciudad = datos.ciudad?.trim() || null;
    if (datos.plan !== undefined) campos.plan = datos.plan;
    if (datos.acepta_postulaciones !== undefined)
      campos.acepta_postulaciones = datos.acepta_postulaciones ? 1 : 0;
    if (datos.descripcion !== undefined) campos.descripcion = datos.descripcion?.trim() || null;
    if (datos.logo_url !== undefined) campos.logo_url = datos.logo_url?.trim() || null;

    await AdminModel.actualizarEmpresa(id, campos);
    return AdminModel.obtenerEmpresa(id);
  },

  async cambiarEstadoEmpresa(id, activo) {
    await AdminService.obtenerEmpresa(id); // throws 404 if not found
    await AdminModel.cambiarEstado(id, activo);
    return AdminModel.obtenerEmpresa(id);
  },

  /**
   * Borrado permanente de una empresa y todos sus datos. Bloqueado si tiene
   * nómina cerrada/liquidada (retención legal de 5 años — ver habeas data) o
   * si algún trabajador suyo también está vinculado a otra empresa.
   */
  async eliminarEmpresa(id, usuarioId) {
    const empresa = await AdminService.obtenerEmpresa(id); // throws 404 if not found

    if (await AdminModel.tieneNominaLiquidada(id)) {
      throw new AppError(
        'No se puede eliminar: tiene períodos de nómina cerrados o liquidados, sujetos a retención legal',
        409
      );
    }
    if (await AdminModel.tieneTrabajadorCompartido(id)) {
      throw new AppError(
        'No se puede eliminar: tiene trabajadores vinculados también a otra empresa',
        409
      );
    }

    await AdminModel.eliminarEmpresaCompleta(id);
    logger.info(`[admin] super_admin ${usuarioId} eliminó la empresa ${id} (${empresa.nombre})`);
  },

  listarPlanes() {
    return PlanesModel.listar();
  },

  /** Vigencias vigentes hoy y anteriores: las del código (`origen: 'codigo'`) y las agregadas desde la pantalla. */
  async listarSmmlv() {
    const guardadas = await SmmlvModel.listar();
    const vigentes = combinarVigencias(SMMLV_VIGENCIAS, guardadas);
    const hoy = smmlvEn();
    return vigentes.map((v) => ({
      ...v,
      origen: guardadas.some((g) => g.desde === v.desde) ? 'super_admin' : 'codigo',
      avisado_at: guardadas.find((g) => g.desde === v.desde)?.avisado_at ?? null,
      vigente_hoy: v.desde === hoy.desde,
    }));
  },

  /** Lo derivado del SMMLV y el auxilio que se van a guardar, más cuánta gente toca — para confirmar antes de guardar. */
  async vistaPreviaSmmlv(smmlv, auxilio) {
    return {
      smmlv, auxilio,
      minimo_diario: Math.ceil(smmlv / 30),
      valor_hora_minima: Math.round(smmlv / HORAS_MES_NOMINA),
      tope_auxilio: smmlv * SUBSIDIO_TRANSPORTE_TOPE_SMMLV,
      desde_fondo_solidaridad: smmlv * 4,
      ...(await SmmlvModel.impacto(smmlv)),
    };
  },

  /**
   * Agrega una vigencia. Solo hacia adelante (`desde` posterior a la última): editar o insertar una fecha
   * pasada cambiaría cómo se re-liquidan períodos ya cerrados. El correo lo despacha smmlv.worker.js.
   */
  async crearSmmlv({ desde, smmlv, auxilio }, usuarioId) {
    if (Number.isNaN(Date.parse(`${desde}T00:00:00Z`)) || new Date(`${desde}T00:00:00Z`).toISOString().slice(0, 10) !== desde) {
      throw new AppError('desde no es una fecha válida', 400);
    }
    const lejos = new Date(Date.now() + 400 * 864e5).toISOString().slice(0, 10);
    if (desde > lejos) throw new AppError('desde no puede estar a más de un año', 400);
    const ultima = combinarVigencias(SMMLV_VIGENCIAS, await SmmlvModel.listar())[0].desde;
    if (desde <= ultima) {
      throw new AppError(`desde debe ser posterior a la última vigencia (${ultima}): las anteriores no se modifican`, 409);
    }
    await SmmlvModel.crear({ desde, smmlv, auxilio }, usuarioId);
    await SmmlvModel.cargarCache();
    logger.info(`[smmlv] super_admin ${usuarioId} agregó vigencia ${desde}: smmlv=${smmlv} auxilio=${auxilio}`);
    // El aviso por correo sale en segundo plano: no hace esperar a quien guarda.
    require('../suscripciones/smmlv.worker').ciclo();
    return AdminService.listarSmmlv();
  },

  async actualizarPlan(codigo, datos, usuarioId) {
    // Los adicionales van en pareja: "80 incluidos" sin precio por adicional
    // (o al revés) no define ningún cobro.
    if ((datos.incluidos == null) !== (datos.precio_adicional_cop == null)) {
      throw new AppError('incluidos y precio_adicional_cop se configuran juntos (ambos o ninguno)', 400);
    }
    if (datos.incluidos != null && datos.max_trabajadores != null && datos.incluidos > datos.max_trabajadores) {
      throw new AppError('incluidos no puede superar max_trabajadores', 400);
    }
    const ok = await PlanesModel.actualizar(codigo, datos, usuarioId);
    if (!ok) throw new AppError('Plan no encontrado', 404);
    logger.info(`[planes] super_admin ${usuarioId} actualizó ${codigo}: ${JSON.stringify(datos)}`);
    return PlanesModel.listar();
  },

  async generarLinkPago(id, { plan, meses = 1 }) {
    const empresa = await AdminService.obtenerEmpresa(id);
    const WompiService = require('../webhooks/wompi.service');
    return WompiService.generarLinkPago({
      empresaId: id,
      nombreEmpresa: empresa.nombre,
      plan,
      meses,
    });
  },

  async gestionarSuscripcion(id, { plan, vigente_hasta, origen = 'manual' }) {
    const empresa = await AdminService.obtenerEmpresa(id); // throws 404 if not found
    const planesValidos = CODIGOS_PLAN;
    if (plan && !planesValidos.includes(plan)) throw new AppError('plan inválido', 400);
    // vigente_hasta null explícito = indefinido (super_admin override)
    const vha = vigente_hasta === null ? null : vigente_hasta ? new Date(vigente_hasta) : undefined;
    if (vha instanceof Date && isNaN(vha)) throw new AppError('vigente_hasta no es una fecha válida', 400);
    await AdminModel.actualizarSuscripcion(id, {
      plan: plan ?? empresa.plan,
      vigente_hasta: vha instanceof Date ? vha.toISOString().slice(0, 10) : vha,
      origen,
    });
    return AdminModel.obtenerEmpresa(id);
  },

  // ── Wompi eventos ─────────────────────────────────────────────────────────

  async listarWompiEventos({ estado, empresaId, page = 1, limit = 30 } = {}) {
    const offset = (page - 1) * limit;
    const { data, total } = await AdminModel.listarWompiEventos({ estado, empresaId, limit, offset });
    return { data, total, page, limit, pages: Math.ceil(total / limit) };
  },

  async reintentarWompiEvento(id) {
    const WompiService = require('../webhooks/wompi.service');
    return WompiService.reintentarEvento(id);
  },

  /** PDF de la cuenta de cobro (persona natural) de un pago ya procesado — para que el super_admin la descargue cuando la necesite. */
  async generarCuentaCobroWompi(id) {
    const ev = await AdminModel.obtenerWompiEvento(id);
    if (!ev) throw new AppError('Evento no encontrado', 404);
    if (ev.estado !== 'procesado') throw new AppError('Este evento no tiene un pago procesado para cobrar', 409);

    const { generarFacturaPdf, emisorDesdeEnv } = require('../../utils/facturaPdf');
    const numero = `ZT-${String(ev.id).padStart(6, '0')}`;
    const pdf = await generarFacturaPdf({
      numero,
      fecha: new Date(ev.procesado_at ?? ev.created_at).toLocaleDateString('es-CO', { timeZone: 'America/Bogota' }),
      emisor: emisorDesdeEnv(),
      cliente: { nombre: ev.empresa_nombre, nit: ev.empresa_nit, email: ev.empresa_email },
      concepto: ev.meses === 0
        ? `Cambio a plan ${ev.plan} — diferencia por el resto de la vigencia`
        : `Suscripción Zaturno plan ${ev.plan} — ${ev.meses} mes${ev.meses !== 1 ? 'es' : ''}`,
      montoCop: ev.monto_cop,
      medioPago: 'Wompi',
    });
    return { pdf, numero };
  },

  /**
   * Cuenta de cobro del período vigente actual, sin depender de que exista un
   * evento Wompi puntual (empresas activadas a mano, por logiq360 antes de
   * desconectarse, o pagadas antes de que existiera el tracking de eventos).
   * El período se calcula hacia atrás desde suscripcion_vigente_hasta, con la
   * modalidad (1 = mensual, 12 = anual) que diga `mesesOverride` si el
   * super_admin la corrige a mano; si no, suscripcion_meses y, si tampoco se
   * conoce, la del último pago Wompi procesado de la empresa (1 si nunca pagó
   * por ahí tampoco). El monto usa lo que ya paga por mes
   * (suscripcion_valor_mes_cop) solo cuando la modalidad no se corrigió a
   * mano — si se corrigió, ese valor quedó calculado para OTRA modalidad y no
   * sirve, así que se recalcula con el precio vigente para sus trabajadores activos.
   */
  async generarCuentaCobroActual(empresaId, { meses: mesesOverride } = {}) {
    const emp = await AdminModel.obtenerEmpresaParaCuentaCobro(empresaId);
    if (!emp) throw new AppError('Empresa no encontrada', 404);
    if (!emp.suscripcion_vigente_hasta) {
      throw new AppError('Esta empresa no tiene una fecha de fin de plan definida', 409);
    }

    const meses = mesesOverride
      || emp.suscripcion_meses
      || await AdminModel.obtenerUltimoMesesPagado(empresaId)
      || 1;
    // suscripcion_vigente_hasta es una fecha de calendario pura (columna DATE), sin hora —
    // se opera y se formatea siempre en UTC. Si se interpretara con zona horaria local
    // (America/Bogotá, UTC-5) el día mostrado quedaría un día atrás.
    const fin = new Date(`${emp.suscripcion_vigente_hasta}T00:00:00Z`);
    const inicio = new Date(fin);
    inicio.setUTCMonth(inicio.getUTCMonth() - meses);

    let montoCop = !mesesOverride && emp.suscripcion_valor_mes_cop != null
      ? emp.suscripcion_valor_mes_cop * meses
      : null;
    if (montoCop == null) {
      const [planes, activos] = await Promise.all([
        PlanesModel.listar(), EmpresasModel.contarTrabajadoresActivos(empresaId),
      ]);
      const planConfig = planes.find((p) => p.codigo === emp.plan);
      montoCop = planConfig ? montoSuscripcionCop(planConfig, activos, meses) : 0;
    }

    const fmtDia = (d) => d.toLocaleDateString('es-CO', { timeZone: 'UTC' });
    const numero = `ZT-E${empresaId}-${fmtDia(fin).replace(/\//g, '')}`;
    const { generarFacturaPdf, emisorDesdeEnv } = require('../../utils/facturaPdf');
    const pdf = await generarFacturaPdf({
      numero,
      // "fecha" sí es un instante real (hoy, al generar el PDF) — a diferencia de fin/inicio,
      // aquí la zona horaria de Colombia es la correcta.
      fecha: new Date().toLocaleDateString('es-CO', { timeZone: 'America/Bogota' }),
      emisor: emisorDesdeEnv(),
      cliente: { nombre: emp.nombre, nit: emp.nit, email: emp.email },
      concepto: `Suscripción Zaturno plan ${emp.plan} — del ${fmtDia(inicio)} al ${fmtDia(fin)}`,
      montoCop,
      // Solo se afirma el canal real cuando se conoce — empresas activadas a mano no pasaron por Wompi.
      medioPago: emp.suscripcion_origen === 'wompi' ? 'Wompi' : undefined,
    });
    return { pdf, numero };
  },

  // ── Reportes ──────────────────────────────────────────────────────────────

  async obtenerReportesGlobales() {
    return AdminModel.obtenerReportesGlobales();
  },
};

module.exports = AdminService;
