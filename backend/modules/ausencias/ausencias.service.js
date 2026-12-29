'use strict';

const AusenciasModel = require('./ausencias.model');
const TrabajadoresModel = require('../trabajadores/trabajadores.model');
const NotificacionesService = require('../notificaciones/notificaciones.service');
const AppError = require('../../utils/AppError');
const { ROLES } = require('../../config/constants');

const GESTORES = [ROLES.ADMIN_EMPRESA, ROLES.JEFE_TURNOS, ROLES.JEFE_NOMINA];

/** '2027-01-18' → '18 ene 2027' (fecha sin hora: se formatea en UTC para no correrse de día). */
function fmtFecha(iso) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

async function avisarTrabajador(empresaId, ausencia, titulo, mensaje) {
  const t = await TrabajadoresModel.obtenerPorId(empresaId, ausencia.trabajador_id).catch(() => null);
  if (!t?.usuario_id) return;
  await NotificacionesService.notificar({
    empresaId, usuarioId: t.usuario_id, tipo: 'ausencia.resuelta', titulo, mensaje, data: { ausencia_id: ausencia.id },
  }).catch(() => {});
}

async function resolverTrabajador(empresaId, usuarioId) {
  const t = await TrabajadoresModel.obtenerPorUsuarioId(empresaId, usuarioId);
  if (!t) throw new AppError('Perfil de trabajador no encontrado', 404);
  return t;
}

const AusenciasService = {
  async listar(empresaId, usuario, { estado, page, limit }) {
    const offset = (page - 1) * limit;
    if (GESTORES.includes(usuario.rol)) {
      return AusenciasModel.listar(empresaId, { estado, limit, offset });
    }
    // trabajador: solo sus propias ausencias
    const t = await resolverTrabajador(empresaId, usuario.sub);
    return AusenciasModel.listarPorTrabajador(empresaId, t.id, { limit, offset });
  },

  /**
   * El trabajador la pide (queda pendiente) o el gestor la registra para un trabajador
   * (`trabajador_id`) y queda aprobada de una vez. Las fechas son libres: pueden cruzar
   * períodos y caer a futuro — las vacaciones aprobadas bloquean el ingreso y, al cerrar
   * cada período, sus días quedan como 'vacacion' (ver rellenarDiasVaciosComoDescanso).
   */
  async crear(empresaId, usuario, datos) {
    const esGestor = GESTORES.includes(usuario.rol);
    let t;
    if (esGestor) {
      if (!datos.trabajador_id) throw new AppError('trabajador_id es obligatorio', 422);
      t = await TrabajadoresModel.obtenerPorId(empresaId, datos.trabajador_id);
      if (!t) throw new AppError('Trabajador no encontrado', 404);
    } else {
      t = await resolverTrabajador(empresaId, usuario.sub);
    }
    if (datos.fecha_fin < datos.fecha_inicio) {
      throw new AppError('fecha_fin debe ser >= fecha_inicio', 400);
    }
    if (datos.tipo === 'vacaciones' && t.tipo === 'turnos') {
      throw new AppError('Las vacaciones aplican solo a trabajadores de nómina: el personal de turnos presta servicios y no las tiene.', 422);
    }
    if (await AusenciasModel.haySolape(empresaId, t.id, datos.fecha_inicio, datos.fecha_fin)) {
      throw new AppError('Ya hay una ausencia pendiente o aprobada que se cruza con esas fechas.', 409);
    }
    const id = await AusenciasModel.crear(empresaId, t.id, datos, esGestor ? usuario.sub : null);
    const rango = `del ${fmtFecha(datos.fecha_inicio)} al ${fmtFecha(datos.fecha_fin)}`;

    if (esGestor) {
      if (t.usuario_id) {
        await NotificacionesService.notificar({
          empresaId,
          usuarioId: t.usuario_id,
          tipo: 'ausencia.resuelta',
          titulo: datos.tipo === 'vacaciones' ? 'Vacaciones registradas' : 'Ausencia registrada',
          mensaje: `Tu gestor registró tus ${datos.tipo} ${rango}.`,
          data: { ausencia_id: id },
        }).catch(() => {});
      }
      return AusenciasModel.obtenerPorId(empresaId, id);
    }

    // Notificar a gestores (best-effort)
    const gestoraIds = await AusenciasModel.idsGestores(empresaId).catch(() => []);
    if (gestoraIds.length) {
      await NotificacionesService.notificarVarios(gestoraIds, {
        empresaId,
        tipo: 'ausencia.nueva',
        titulo: 'Nueva solicitud de ausencia',
        mensaje: `${t.nombre} ${t.apellido} solicitó ${datos.tipo} ${rango}.`,
        data: { ausencia_id: id },
      });
    }

    return AusenciasModel.obtenerPorId(empresaId, id);
  },

  /** El trabajador volvió antes: sus vacaciones terminan en `fechaFin` (desde el día siguiente puede marcar). */
  async acortar(empresaId, id, fechaFin) {
    const a = await AusenciasModel.obtenerPorId(empresaId, id);
    if (!a) throw new AppError('Ausencia no encontrada', 404);
    if (a.estado !== 'aprobada') throw new AppError('Solo se puede acortar una ausencia aprobada', 409);
    if (fechaFin < a.fecha_inicio || fechaFin >= a.fecha_fin) {
      throw new AppError(`El nuevo último día debe estar entre el ${fmtFecha(a.fecha_inicio)} y antes del ${fmtFecha(a.fecha_fin)}. Si no alcanzó a empezar, anúlala.`, 422);
    }
    await AusenciasModel.acortar(empresaId, id, fechaFin);
    await avisarTrabajador(empresaId, a, 'Ausencia modificada', `Tus ${a.tipo} ahora terminan el ${fmtFecha(fechaFin)}.`);
    return AusenciasModel.obtenerPorId(empresaId, id);
  },

  /** Anula una ausencia aprobada. Lo ya cerrado en nómina no cambia (períodos cerrados son inmutables). */
  async anular(empresaId, id) {
    const a = await AusenciasModel.obtenerPorId(empresaId, id);
    if (!a) throw new AppError('Ausencia no encontrada', 404);
    if (!(await AusenciasModel.anular(empresaId, id))) {
      throw new AppError('Solo se puede anular una ausencia aprobada', 409);
    }
    await avisarTrabajador(empresaId, a, 'Ausencia anulada',
      `Tus ${a.tipo} del ${fmtFecha(a.fecha_inicio)} al ${fmtFecha(a.fecha_fin)} fueron anuladas.`);
    return AusenciasModel.obtenerPorId(empresaId, id);
  },

  async actualizarEstado(empresaId, id, estado, aprobadoPor) {
    const ausencia = await AusenciasModel.obtenerPorId(empresaId, id);
    if (!ausencia) throw new AppError('Ausencia no encontrada', 404);
    if (ausencia.estado !== 'pendiente') {
      throw new AppError('Solo se puede actualizar una ausencia pendiente', 409);
    }
    const rows = await AusenciasModel.actualizarEstado(empresaId, id, estado, aprobadoPor);
    if (!rows) throw new AppError('No se pudo actualizar el estado', 500);

    // Notificar al trabajador
    const t = await TrabajadoresModel.obtenerPorId(empresaId, ausencia.trabajador_id).catch(() => null);
    if (t?.usuario_id) {
      await NotificacionesService.notificar({
        empresaId,
        usuarioId: t.usuario_id,
        tipo: 'ausencia.resuelta',
        titulo: estado === 'aprobada' ? 'Ausencia aprobada' : 'Ausencia rechazada',
        mensaje: `Tu solicitud de ${ausencia.tipo} fue ${estado}.`,
        data: { ausencia_id: id },
      });
    }

    return AusenciasModel.obtenerPorId(empresaId, id);
  },

  async contarPendientes(empresaId) {
    return AusenciasModel.contarPendientes(empresaId);
  },
};

module.exports = AusenciasService;