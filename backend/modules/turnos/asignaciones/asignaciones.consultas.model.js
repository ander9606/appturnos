'use strict';

const { pool } = require('../../../config/database');
const { ahoraColombiaSQL } = require('../../../utils/fechaColombia');

/**
 * Construye geofence_info según tipo_geofence del cargo — misma regla para
 * cualquier fila que traiga las columnas de la selección de abajo (tipo_geofence,
 * punto_*, lugar/latitud/longitud de la oferta). Antes solo vivía inline en
 * obtenerConDetalles (vista gestor); listarPorTrabajador/listarPorUsuario (la
 * vista "mis-turnos" que usa el trabajador para marcar ingreso) nunca la
 * calculaban, así que el cliente creía que esos turnos no tenían geofence
 * — el fix de useGeofence.ts en el celular nunca corría, y el ingreso se
 * mandaba con lat/lng en 0,0.
 *
 * `ofertas_turno.ubicacion_libre` (migración 090) es un override por turno
 * puntual — a diferencia de cargos.tipo_geofence, que aplica a todos los
 * turnos de ese cargo. Cuando está activo, gana sin importar el cargo del
 * puesto (útil para un turno suelto de entrega/ruta sin crear un cargo aparte).
 */
function construirGeofenceInfo(row) {
  if (row.ubicacion_libre) return { tipo: 'libre' };
  const tipo = row.tipo_geofence ?? 'oferta';
  if (tipo === 'fijo' && row.punto_latitud != null) {
    return {
      tipo: 'fijo',
      nombre: row.punto_nombre,
      latitud: Number(row.punto_latitud),
      longitud: Number(row.punto_longitud),
      radio_metros: row.punto_radio ?? 100,
    };
  }
  if (tipo === 'libre') return { tipo: 'libre' };
  if (tipo === 'zonal') return { tipo: 'zonal' };
  return {
    tipo: 'oferta',
    nombre: row.lugar,
    latitud: row.latitud != null ? Number(row.latitud) : null,
    longitud: row.longitud != null ? Number(row.longitud) : null,
    radio_metros: 1000,
  };
}

// Grupo del turno (migración 120) para la etiqueta de las tarjetas: NULL si no tiene. `grupo_etiqueta` es cómo llama
// la empresa del turno a sus grupos («Evento», «Obra»…; NULL = «Grupo»): un trabajador en dos empresas puede ver dos nombres.
// Columnas de asignaciones_turno para LISTADOS: todas menos firma_digital
// (base64, ~100 KB por fila). La firma solo se lee en el detalle.
// ponytail: lista a mano — upgrade path: si agregas una columna a asignaciones_turno que un listado necesite, súmala aquí.
const COLS_ASIGNACION_LISTADO = `a.id, a.empresa_id, a.oferta_id, a.puesto_id, a.trabajador_id, a.estado,
  a.hora_ingreso_real, a.hora_egreso_real, a.latitud_ingreso, a.longitud_ingreso, a.device_ingreso,
  a.sospechoso, a.latitud_egreso, a.longitud_egreso, a.contrato_pdf_url, a.horas_trabajadas,
  a.pago_total, a.periodo_turno_id, a.pagado_at, a.created_at, a.pago_extra, a.rechazado_por,
  a.rechazado_at, a.cancelado_por, a.cancelado_at, a.bono_monto, a.bono_motivo, a.bono_creado_por,
  a.bono_creado_at, a.periodo_pago_id, a.compensacion_motivo, a.fallido_por, a.fallido_at,
  a.fallido_aceptado_at, a.compensacion_propuesta, a.compensacion_propuesta_por,
  a.compensacion_propuesta_at, a.compensacion_pago_anterior, a.compensacion_decision,
  a.compensacion_decision_at, a.compensacion_alerta_at`;

// La firma guardada del trabajador solo se usa para marcar salida (turno en_progreso):
// en el resto de filas de "mis turnos" era la misma firma repetida N veces.
const SELECT_FIRMA_GUARDADA_COL = "CASE WHEN a.estado = 'en_progreso' THEN t.firma_guardada END AS trabajador_firma_guardada";

const SELECT_GRUPO_COLS = `o.grupo_id, (SELECT g.nombre FROM grupos_turno g WHERE g.id = o.grupo_id) AS grupo_nombre,
              (SELECT e.etiqueta_grupo FROM empresas e WHERE e.id = o.empresa_id AND o.grupo_id IS NOT NULL) AS grupo_etiqueta,`;
// Descuentos que el trabajador ya aceptó sobre el turno (los mismos que resta la liquidación): con ellos, `pago_total`
// (bruto) pasa a lo que realmente cobra. Los pendientes o rechazados no cuentan.
const SELECT_DESCUENTO_COL = `COALESCE((SELECT SUM(d.monto) FROM descuentos_turno d
                WHERE d.asignacion_id = a.id AND d.estado = 'aceptado'), 0) AS descuento_aceptado,`;
const SELECT_GEOFENCE_COLS = `carg.tipo_geofence,
              pm.id   AS punto_id,      pm.nombre AS punto_nombre,
              pm.latitud AS punto_latitud, pm.longitud AS punto_longitud,
              pm.radio_metros AS punto_radio,`;
const JOIN_PUNTO_MARCAJE = 'LEFT JOIN puntos_marcaje pm ON pm.id = carg.punto_marcaje_id';

// Mismo patrón que geofence_info y trabajador_tipo: obtenerConDetalles (vista
// gestor) ya traía estos campos, listarPorTrabajador/listarPorUsuario ("mis-
// turnos") no — el trabajador nunca veía a quién llamar al llegar (encargado),
// la cadencia de pago de la empresa, ni las notas externas de la oferta,
// porque turno/[id].tsx los renderiza sin gate de rol (silencioso, sin crash).
const SELECT_DETALLE_OFERTA_COLS = `o.externo_notas AS oferta_externo_notas,
              o.encargado_nombre, o.encargado_telefono,`;

/**
 * Lecturas y listados de asignaciones (sin mutar estado ni pago).
 * Ver asignaciones.model.js para el resto de AsignacionesModel.
 */
module.exports = {
  // empresaId null: trabajador_turnos multi-empresa (JWT sin empresa_id fija) — mismo
  // patrón que obtenerConDetalles más abajo.
  async obtenerPorId(empresaId, id) {
    const [filas] = await pool.query(
      `SELECT * FROM asignaciones_turno WHERE id = ?${empresaId != null ? ' AND empresa_id = ?' : ''} LIMIT 1`,
      empresaId != null ? [id, empresaId] : [id]
    );
    return filas[0] || null;
  },

  /**
   * Una postulación es única por (puesto, trabajador): el trabajador puede
   * postularse a varios puestos distintos de la misma oferta.
   * Ignora 'cancelado' (mismo criterio que el chequeo de duplicado de
   * asignarDirecto): una postulación cancelada/rechazada no debe bloquear
   * para siempre volver a postularse al mismo puesto.
   */
  async obtenerPorPuestoYTrabajador(puestoId, trabajadorId) {
    const [filas] = await pool.query(
      "SELECT * FROM asignaciones_turno WHERE puesto_id = ? AND trabajador_id = ? AND estado != 'cancelado' ORDER BY id DESC LIMIT 1",
      [puestoId, trabajadorId]
    );
    return filas[0] || null;
  },

  /** Asignaciones de una oferta, con nombre del trabajador y cargo del puesto (para el detalle). */
  async listarPorOferta(empresaId, ofertaId) {
    const [filas] = await pool.query(
      `SELECT ${COLS_ASIGNACION_LISTADO}, t.nombre AS trabajador_nombre, t.apellido AS trabajador_apellido,
              carg.codigo AS cargo_codigo, carg.nombre AS cargo_nombre
       FROM asignaciones_turno a
       JOIN trabajadores t ON t.id = a.trabajador_id
       JOIN oferta_puestos p ON p.id = a.puesto_id
       JOIN cargos carg ON carg.id = p.cargo_id
       WHERE a.empresa_id = ? AND a.oferta_id = ?
       ORDER BY a.created_at`,
      [empresaId, ofertaId]
    );
    return filas;
  },

  /**
   * Asignaciones de una oferta con el external_ref del trabajador.
   * Usado por costo-labor.service para construir el payload del evento
   * `costo_labor.calculado` que se emite a logiq360.
   */
  async listarConTrabajadorRef(empresaId, ofertaId) {
    const [filas] = await pool.query(
      `SELECT a.id, a.estado, a.horas_trabajadas, a.pago_total,
              a.hora_ingreso_real, a.hora_egreso_real,
              p.tarifa_dia, carg.codigo AS cargo_codigo,
              t.external_ref AS trabajador_external_ref,
              t.nombre AS trabajador_nombre, t.apellido AS trabajador_apellido,
              t.tipo AS trabajador_tipo
       FROM asignaciones_turno a
       JOIN trabajadores t ON t.id = a.trabajador_id
       JOIN oferta_puestos p ON p.id = a.puesto_id
       JOIN cargos carg ON carg.id = p.cargo_id
       WHERE a.empresa_id = ? AND a.oferta_id = ?
       ORDER BY a.created_at`,
      [empresaId, ofertaId]
    );
    return filas;
  },

  /**
   * Asignaciones no terminales de una oferta con la tarifa de su puesto —
   * usado por OfertasService.marcarFallida para calcular la compensación
   * default (tarifa_dia) de quien ya marcó ingreso y para notificar a todos
   * los afectados (en_progreso y los que aún no habían empezado).
   */
  async listarActivasConTarifa(empresaId, ofertaId) {
    const [filas] = await pool.query(
      `SELECT a.id, a.estado, a.trabajador_id, t.usuario_id,
              t.nombre AS trabajador_nombre, t.apellido AS trabajador_apellido,
              a.pago_total, a.bono_monto,
              p.tarifa_dia
       FROM asignaciones_turno a
       JOIN trabajadores t ON t.id = a.trabajador_id
       JOIN oferta_puestos p ON p.id = a.puesto_id
       WHERE a.empresa_id = ? AND a.oferta_id = ?
         AND a.estado != 'cancelado'`,
      [empresaId, ofertaId]
    );
    return filas;
  },

  async eliminar(empresaId, id) {
    const [res] = await pool.query(
      'DELETE FROM asignaciones_turno WHERE id = ? AND empresa_id = ?',
      [id, empresaId]
    );
    return res.affectedRows;
  },

  /**
   * usuario_id de los trabajadores asignados a una oferta (no cancelados)
   * que tienen cuenta de usuario. Sirve para notificarlos.
   */
  async listarUsuariosAsignados(empresaId, ofertaId) {
    const [filas] = await pool.query(
      `SELECT DISTINCT t.usuario_id
       FROM asignaciones_turno a
       JOIN trabajadores t ON t.id = a.trabajador_id
       WHERE a.empresa_id = ? AND a.oferta_id = ?
         AND a.estado <> 'cancelado' AND t.usuario_id IS NOT NULL`,
      [empresaId, ofertaId]
    );
    return filas.map((f) => f.usuario_id);
  },

  /** Total de asignaciones (cualquier estado) de una oferta — usado para bloquear el borrado definitivo. */
  async contarPorOferta(empresaId, ofertaId) {
    const [[fila]] = await pool.query(
      'SELECT COUNT(*) AS total FROM asignaciones_turno WHERE empresa_id = ? AND oferta_id = ?',
      [empresaId, ofertaId]
    );
    return fila.total;
  },

  /** Listado para jefes/admin, con datos de oferta y trabajador. */
  async listar(empresaId, { fecha, ofertaId, trabajadorId, estado, sospechoso, limit, offset }) {
    const where = ['a.empresa_id = ?'];
    const params = [empresaId];
    if (ofertaId) {
      where.push('a.oferta_id = ?');
      params.push(ofertaId);
    }
    if (trabajadorId) {
      where.push('a.trabajador_id = ?');
      params.push(trabajadorId);
    }
    if (fecha) {
      where.push('o.fecha = ?');
      params.push(fecha);
    }
    if (estado) {
      const estados = estado.split(',');
      if (estados.length > 1) {
        where.push(`a.estado IN (${estados.map(() => '?').join(',')})`);
        params.push(...estados);
      } else {
        where.push('a.estado = ?');
        params.push(estado);
        // El inbox de "pendientes" (usePostulacionesPendientes / badge del
        // dashboard) es para turnos que todavía se pueden cubrir — una
        // postulación 'pendiente' de un turno cuya fecha ya pasó no necesita
        // revisión (confirmar ya no aplica), solo queda ahí hasta que un
        // gestor la rechace a mano desde el detalle de la oferta.
        if (estado === 'pendiente') {
          where.push('o.fecha >= ?');
          params.push(ahoraColombiaSQL().slice(0, 10));
        }
      }
    }
    if (sospechoso != null) {
      where.push('a.sospechoso = ?');
      params.push(sospechoso ? 1 : 0);
    }
    const whereSql = where.join(' AND ');

    const [filas] = await pool.query(
      `SELECT ${COLS_ASIGNACION_LISTADO}, o.titulo AS oferta_titulo, o.descripcion AS oferta_descripcion,
              ${SELECT_GRUPO_COLS}
              ${SELECT_DESCUENTO_COL}
              o.fecha AS oferta_fecha, o.hora_inicio,
              t.nombre AS trabajador_nombre, t.apellido AS trabajador_apellido,
              carg.codigo AS cargo_codigo, carg.nombre AS cargo_nombre
       FROM asignaciones_turno a
       JOIN ofertas_turno o ON o.id = a.oferta_id
       JOIN trabajadores t ON t.id = a.trabajador_id
       JOIN oferta_puestos p ON p.id = a.puesto_id
       JOIN cargos carg ON carg.id = p.cargo_id
       WHERE ${whereSql}
       ORDER BY o.fecha DESC, o.hora_inicio
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
    const [[{ total }]] = await pool.query(
      `SELECT COUNT(*) AS total
       FROM asignaciones_turno a
       JOIN ofertas_turno o ON o.id = a.oferta_id
       WHERE ${whereSql}`,
      params
    );
    return { data: filas, total };
  },

  /** Turnos y postulaciones de un trabajador (vista "mis-turnos"). Incluye calificación. */
  async listarPorTrabajador(empresaId, trabajadorId) {
    const [filas] = await pool.query(
      `SELECT a.id, a.empresa_id, a.oferta_id, a.puesto_id, a.trabajador_id, a.estado,
              a.horas_trabajadas, a.pago_total, a.pago_extra,
              a.bono_monto, a.bono_motivo,
              a.compensacion_motivo, a.fallido_aceptado_at,
              a.compensacion_propuesta, a.compensacion_decision, a.compensacion_decision_at,
              a.hora_ingreso_real, a.hora_egreso_real,
              a.latitud_ingreso, a.longitud_ingreso,
              a.latitud_egreso, a.longitud_egreso,
              a.device_ingreso, a.sospechoso, a.cancelado_por, a.cancelado_at,
              a.rechazado_por, a.rechazado_at,
              o.titulo AS oferta_titulo, o.descripcion AS oferta_descripcion,
              ${SELECT_GRUPO_COLS}
              ${SELECT_DESCUENTO_COL}
              o.fecha AS oferta_fecha, o.hora_inicio, o.hora_fin_estimada, o.fin_dia_siguiente,
              o.lugar, o.lugar_alias, o.latitud, o.longitud, o.ubicacion_libre,
              ${SELECT_DETALLE_OFERTA_COLS}
              emp.nombre AS empresa_nombre, emp.tipo_liquidacion AS empresa_tipo_liquidacion,
              p.tarifa_dia, p.cargo_id,
              carg.codigo AS cargo_codigo, carg.nombre AS cargo_nombre,
              t.tipo AS trabajador_tipo, ${SELECT_FIRMA_GUARDADA_COL},
              ${SELECT_GEOFENCE_COLS}
              cal.calificacion, cal.comentario AS calificacion_comentario,
              COALESCE(cd.firmado_trabajador, 0) AS contrato_firmado
       FROM asignaciones_turno a
       JOIN ofertas_turno o ON o.id = a.oferta_id
       JOIN empresas emp ON emp.id = a.empresa_id
       JOIN oferta_puestos p ON p.id = a.puesto_id
       JOIN cargos carg ON carg.id = p.cargo_id
       JOIN trabajadores t ON t.id = a.trabajador_id
       ${JOIN_PUNTO_MARCAJE}
       LEFT JOIN calificaciones_turno cal ON cal.asignacion_id = a.id
       LEFT JOIN contratos_diarios cd     ON cd.asignacion_id = a.id
       WHERE a.empresa_id = ? AND a.trabajador_id = ?
       ORDER BY o.fecha DESC, o.hora_inicio`,
      [empresaId, trabajadorId]
    );
    return filas.map((row) => ({ ...row, geofence_info: construirGeofenceInfo(row) }));
  },

  /**
   * Mis-turnos para trabajador_turnos (empresa_id = null en JWT).
   * Localiza todos los trabajador_id del usuario vía trabajador_empresa
   * y devuelve sus asignaciones de todas las empresas vinculadas.
   */
  async listarPorUsuario(usuarioId) {
    const [filas] = await pool.query(
      `SELECT a.id, a.empresa_id, a.oferta_id, a.puesto_id, a.trabajador_id, a.estado,
              a.horas_trabajadas, a.pago_total, a.pago_extra,
              a.bono_monto, a.bono_motivo,
              a.compensacion_motivo, a.fallido_aceptado_at,
              a.compensacion_propuesta, a.compensacion_decision, a.compensacion_decision_at,
              a.hora_ingreso_real, a.hora_egreso_real,
              a.latitud_ingreso, a.longitud_ingreso,
              a.latitud_egreso, a.longitud_egreso,
              a.device_ingreso, a.sospechoso, a.cancelado_por, a.cancelado_at,
              a.rechazado_por, a.rechazado_at,
              o.titulo AS oferta_titulo, o.descripcion AS oferta_descripcion,
              ${SELECT_GRUPO_COLS}
              ${SELECT_DESCUENTO_COL}
              o.fecha AS oferta_fecha, o.hora_inicio, o.hora_fin_estimada, o.fin_dia_siguiente,
              o.lugar, o.lugar_alias, o.latitud, o.longitud, o.ubicacion_libre,
              ${SELECT_DETALLE_OFERTA_COLS}
              emp.nombre AS empresa_nombre, emp.tipo_liquidacion AS empresa_tipo_liquidacion,
              p.tarifa_dia, p.cargo_id,
              carg.codigo AS cargo_codigo, carg.nombre AS cargo_nombre,
              t.tipo AS trabajador_tipo, ${SELECT_FIRMA_GUARDADA_COL},
              ${SELECT_GEOFENCE_COLS}
              cal.calificacion, cal.comentario AS calificacion_comentario,
              COALESCE(cd.firmado_trabajador, 0) AS contrato_firmado
       FROM asignaciones_turno a
       JOIN trabajador_empresa te ON te.trabajador_id = a.trabajador_id
       JOIN ofertas_turno o       ON o.id = a.oferta_id
       JOIN empresas emp          ON emp.id = a.empresa_id
       JOIN oferta_puestos p      ON p.id = a.puesto_id
       JOIN cargos carg           ON carg.id = p.cargo_id
       JOIN trabajadores t        ON t.id = a.trabajador_id
       ${JOIN_PUNTO_MARCAJE}
       LEFT JOIN calificaciones_turno cal ON cal.asignacion_id = a.id
       LEFT JOIN contratos_diarios cd     ON cd.asignacion_id = a.id
       WHERE te.usuario_id = ? AND te.estado = 'activo'
       ORDER BY o.fecha DESC, o.hora_inicio`,
      [usuarioId]
    );
    return filas.map((row) => ({ ...row, geofence_info: construirGeofenceInfo(row) }));
  },

  /**
   * Asignación completa con datos de oferta, trabajador y calificación.
   * Usada por gestores al acceder al detalle de una asignación concreta.
   */
  async obtenerConDetalles(empresaId, id) {
    const [filas] = await pool.query(
      `SELECT a.*,
              o.titulo AS oferta_titulo, o.descripcion AS oferta_descripcion,
              ${SELECT_GRUPO_COLS}
              ${SELECT_DESCUENTO_COL}
              o.notas_adicionales AS oferta_notas_adicionales,
              o.externo_notas AS oferta_externo_notas,
              o.fecha AS oferta_fecha, o.hora_inicio, o.hora_fin_estimada, o.fin_dia_siguiente,
              o.lugar, o.lugar_alias, o.latitud, o.longitud, o.ubicacion_libre,
              o.encargado_nombre, o.encargado_telefono,
              o.external_ref AS oferta_external_ref,
              emp.nombre AS empresa_nombre, emp.tipo_liquidacion AS empresa_tipo_liquidacion,
              p.tarifa_dia, p.cargo_id, p.plazas, p.plazas_cubiertas,
              carg.codigo AS cargo_codigo, carg.nombre AS cargo_nombre,
              carg.tipo_geofence,
              pm.id   AS punto_id,      pm.nombre AS punto_nombre,
              pm.latitud AS punto_latitud, pm.longitud AS punto_longitud,
              pm.radio_metros AS punto_radio,
              t.id AS trabajador_id_entity, t.nombre AS trabajador_nombre, t.apellido AS trabajador_apellido,
              t.cargo AS trabajador_cargo, t.external_ref AS trabajador_external_ref, t.usuario_id,
              t.tipo AS trabajador_tipo, t.cedula AS trabajador_cedula,
              t.telefono AS trabajador_telefono, t.ranking AS trabajador_ranking,
              t.total_calificaciones AS trabajador_total_calificaciones,
              cal.calificacion, cal.comentario AS calificacion_comentario,
              COALESCE(cd.firmado_trabajador, 0) AS contrato_firmado
       FROM asignaciones_turno a
       JOIN ofertas_turno o    ON o.id   = a.oferta_id
       JOIN empresas emp       ON emp.id = a.empresa_id
       JOIN oferta_puestos p   ON p.id   = a.puesto_id
       JOIN cargos carg        ON carg.id = p.cargo_id
       JOIN trabajadores t     ON t.id   = a.trabajador_id
       LEFT JOIN puntos_marcaje pm ON pm.id = carg.punto_marcaje_id
       LEFT JOIN calificaciones_turno cal ON cal.asignacion_id = a.id
       LEFT JOIN contratos_diarios cd     ON cd.asignacion_id = a.id
       WHERE a.id = ?${empresaId != null ? ' AND a.empresa_id = ?' : ''} LIMIT 1`,
      empresaId != null ? [id, empresaId] : [id]
    );
    const row = filas[0];
    if (!row) return null;

    row.geofence_info = construirGeofenceInfo(row);
    return row;
  },

  /** Fecha y horario de la oferta de una asignación (undefined si no existe en esa empresa). */
  async obtenerHorarioDeAsignacion(empresaId, id) {
    const [[fila]] = await pool.query(
      `SELECT o.fecha, o.hora_inicio, o.hora_fin_estimada, o.fin_dia_siguiente
       FROM asignaciones_turno a
       JOIN ofertas_turno o ON o.id = a.oferta_id
       WHERE a.id = ? AND a.empresa_id = ?`,
      [id, empresaId]
    );
    return fila;
  },

  /**
   * ¿El USUARIO tiene otro turno confirmado/en curso que se solape en horario, sin importar la empresa?
   * `trabajador_id` es una fila por vínculo empresa-trabajador, así que el traslape de una sola empresa
   * no alcanza a ver esto: un trabajador_turnos suele trabajar para varias empresas a la vez.
   * `excluirAsignacionId` deja fuera la propia asignación (null/undefined → ninguna).
   */
  async existeSolapeDeUsuario(usuarioId, excluirAsignacionId, fecha, horaInicio, horaFinEstimada, finDiaSiguiente = 0) {
    const horaFin = horaFinEstimada || '23:59:59';
    const [[fila]] = await pool.query(
      `SELECT a.id
       FROM asignaciones_turno a
       JOIN ofertas_turno o ON o.id = a.oferta_id
       JOIN trabajadores t2 ON t2.id = a.trabajador_id
       WHERE t2.usuario_id = ?
         AND a.id != ?
         AND a.estado IN ('confirmado', 'en_progreso')
         AND o.inicio_ts < TIMESTAMP(DATE_ADD(?, INTERVAL ? DAY), ?)
         AND o.fin_ts > TIMESTAMP(?, ?)
       LIMIT 1`,
      [usuarioId, excluirAsignacionId ?? 0, fecha, finDiaSiguiente ? 1 : 0, horaFin, fecha, horaInicio]
    );
    return Boolean(fila);
  },
};
