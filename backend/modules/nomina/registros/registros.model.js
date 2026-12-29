'use strict';

const { pool } = require('../../../config/database');

/** Acceso a datos de registros diarios de nómina (tabla registros_diarios). */
const RegistrosModel = {
  async listar(empresaId, { periodoId, trabajadorId, fecha, fechaDesde, fechaHasta, sospechoso, limit, offset }) {
    const where = ['r.empresa_id = ?'];
    const params = [empresaId];
    if (periodoId)   { where.push('r.periodo_id = ?');    params.push(periodoId); }
    if (trabajadorId){ where.push('r.trabajador_id = ?'); params.push(trabajadorId); }
    if (fecha)       { where.push('r.fecha = ?');         params.push(fecha); }
    if (fechaDesde)  { where.push('r.fecha >= ?');        params.push(fechaDesde); }
    if (fechaHasta)  { where.push('r.fecha <= ?');        params.push(fechaHasta); }
    if (sospechoso != null) { where.push('r.sospechoso = ?'); params.push(sospechoso ? 1 : 0); }
    const whereSql = where.join(' AND ');

    const [filas] = await pool.query(
      `SELECT r.*, t.nombre AS trabajador_nombre, t.apellido AS trabajador_apellido, t.cedula,
              t.tipo_marcacion, t.punto_marcaje_id,
              sr.estado AS reingreso_estado
       FROM registros_diarios r
       JOIN trabajadores t ON t.id = r.trabajador_id
       LEFT JOIN solicitudes_reingreso sr
         ON sr.id = (
           SELECT id FROM solicitudes_reingreso
           WHERE registro_id = r.id AND estado IN ('pendiente','aprobado')
           ORDER BY created_at DESC LIMIT 1
         )
       WHERE ${whereSql}
       ORDER BY r.fecha DESC, t.apellido
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
    const [[{ total }]] = await pool.query(
      `SELECT COUNT(*) AS total FROM registros_diarios r WHERE ${whereSql}`,
      params
    );
    return { data: filas, total };
  },

  async obtenerPorId(empresaId, id) {
    const [filas] = await pool.query(
      `SELECT r.*, t.nombre AS trabajador_nombre, t.apellido AS trabajador_apellido
       FROM registros_diarios r
       JOIN trabajadores t ON t.id = r.trabajador_id
       WHERE r.id = ? AND r.empresa_id = ? LIMIT 1`,
      [id, empresaId]
    );
    const row = filas[0];
    if (row && typeof row.sesiones_detalle === 'string') {
      row.sesiones_detalle = JSON.parse(row.sesiones_detalle);
    }
    return row || null;
  },

  /** Pares (trabajador_id, fecha) que YA tienen registro en el período — para detectar huecos al cerrarlo. */
  async listarFechasConRegistro(empresaId, periodoId) {
    const [filas] = await pool.query(
      'SELECT DISTINCT trabajador_id, fecha FROM registros_diarios WHERE empresa_id = ? AND periodo_id = ?',
      [empresaId, periodoId]
    );
    return filas;
  },

  /** Igual, por rango de fechas (el reporte de costos no va por período). */
  async listarFechasConRegistroEnRango(empresaId, desde, hasta) {
    const [filas] = await pool.query(
      'SELECT DISTINCT trabajador_id, fecha FROM registros_diarios WHERE empresa_id = ? AND fecha BETWEEN ? AND ?',
      [empresaId, desde, hasta]
    );
    return filas;
  },

  async obtenerPorFecha(empresaId, trabajadorId, fecha) {
    const [filas] = await pool.query(
      `SELECT r.*, sr.estado AS reingreso_estado
       FROM registros_diarios r
       LEFT JOIN solicitudes_reingreso sr
         ON sr.id = (
           SELECT id FROM solicitudes_reingreso
           WHERE registro_id = r.id AND estado IN ('pendiente','aprobado')
           ORDER BY created_at DESC LIMIT 1
         )
       WHERE r.empresa_id = ? AND r.trabajador_id = ? AND r.fecha = ?
       LIMIT 1`,
      [empresaId, trabajadorId, fecha]
    );
    return filas[0] || null;
  },

  async crear(empresaId, d) {
    const [res] = await pool.query(
      `INSERT INTO registros_diarios
         (empresa_id, trabajador_id, periodo_id, fecha, hora_entrada, hora_salida,
          horas_ordinarias, horas_extra_diurnas, horas_extra_nocturnas, horas_nocturnas,
          horas_festivo, es_festivo, novedad, tipo_dia, jornada_continua, horas_acumuladas_semana)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        empresaId,
        d.trabajador_id,
        d.periodo_id,
        d.fecha,
        d.hora_entrada,
        d.hora_salida,
        d.horas_ordinarias,
        d.horas_extra_diurnas,
        d.horas_extra_nocturnas,
        d.horas_nocturnas,
        d.horas_festivo,
        d.es_festivo,
        d.novedad,
        d.tipo_dia || 'ordinario',
        d.jornada_continua ? 1 : 0,
        d.horas_acumuladas_semana || 0,
      ]
    );
    return res.insertId;
  },

  /** INSERT for real-time clock-in: only hora_entrada, hours start at 0. */
  async crearConEntrada(empresaId, d) {
    const [res] = await pool.query(
      `INSERT INTO registros_diarios
         (empresa_id, trabajador_id, periodo_id, fecha, hora_entrada, hora_entrada_inicial,
          latitud_entrada, longitud_entrada, device_entrada,
          horas_ordinarias, horas_extra_diurnas, horas_extra_nocturnas,
          horas_nocturnas, horas_festivo, es_festivo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 0, 0)`,
      [
        empresaId, d.trabajador_id, d.periodo_id, d.fecha, d.hora_entrada, d.hora_entrada,
        d.latitud ?? null, d.longitud ?? null, d.deviceId ?? null,
      ]
    );
    return res.insertId;
  },

  /**
   * Inicia una nueva sesión del día tras un reingreso aprobado.
   * Antes de resetear, la sesión que se cierra (hora_entrada/hora_salida vigentes)
   * se archiva en sesiones_detalle — si no, su hora_salida se perdería para siempre
   * al limpiarla más abajo, y el detalle del día no podría mostrar esa fracción.
   * Los horas_* acumuladas de la sesión anterior se preservan;
   * hora_entrada se resetea a la nueva entrada y hora_salida se limpia.
   * latitud_salida/longitud_salida/device_salida también se limpian — pertenecían a la sesión cerrada.
   */
  async iniciarReingreso(empresaId, id, horaEntrada, latitud, longitud, deviceId) {
    const [res] = await pool.query(
      `UPDATE registros_diarios
       SET sesiones_detalle = JSON_ARRAY_APPEND(
             COALESCE(sesiones_detalle, JSON_ARRAY()), '$',
             JSON_OBJECT('hora_entrada', TIME_FORMAT(hora_entrada, '%H:%i:%s'),
                         'hora_salida', TIME_FORMAT(hora_salida, '%H:%i:%s'))
           ),
           hora_entrada = ?, latitud_entrada = ?, longitud_entrada = ?, device_entrada = ?,
           hora_salida = NULL, latitud_salida = NULL, longitud_salida = NULL, device_salida = NULL,
           sesiones = sesiones + 1, alerta_extra_enviada = 0
       WHERE id = ? AND empresa_id = ? AND hora_salida IS NOT NULL`,
      [horaEntrada, latitud ?? null, longitud ?? null, deviceId ?? null, id, empresaId]
    );
    return res.affectedRows;
  },

  /** Set hora_entrada on an existing registro that has none yet (race-condition safe). */
  async actualizarEntrada(empresaId, id, horaEntrada, latitud, longitud, deviceId) {
    const [res] = await pool.query(
      `UPDATE registros_diarios SET hora_entrada = ?, latitud_entrada = ?, longitud_entrada = ?, device_entrada = ?
       WHERE id = ? AND empresa_id = ? AND hora_entrada IS NULL`,
      [horaEntrada, latitud ?? null, longitud ?? null, deviceId ?? null, id, empresaId]
    );
    return res.affectedRows;
  },

  /** Set hora_salida + recalculated hours. Guard: only when salida still NULL. */
  async actualizarSalida(empresaId, id, d) {
    const [res] = await pool.query(
      `UPDATE registros_diarios SET
         hora_salida = ?, latitud_salida = ?, longitud_salida = ?, device_salida = ?,
         horas_ordinarias = ?, horas_extra_diurnas = ?,
         horas_extra_nocturnas = ?, horas_nocturnas = ?, horas_festivo = ?, es_festivo = ?,
         jornada_continua = ?, horas_acumuladas_semana = ?
       WHERE id = ? AND empresa_id = ? AND hora_salida IS NULL`,
      [
        d.hora_salida,
        d.latitud ?? null,
        d.longitud ?? null,
        d.deviceId ?? null,
        d.horas_ordinarias,
        d.horas_extra_diurnas,
        d.horas_extra_nocturnas,
        d.horas_nocturnas,
        d.horas_festivo,
        d.es_festivo,
        d.jornada_continua ? 1 : 0,
        d.horas_acumuladas_semana || 0,
        id,
        empresaId,
      ]
    );
    return res.affectedRows;
  },

  /**
   * Suma horas ordinarias y extras de la semana actual (lunes → antes de hoy).
   * Las horas festivo NO se cuentan en la semana en que se trabajaron; en cambio
   * se acreditan en la semana en que se toma el compensatorio (fecha_asignada).
   */
  async sumarOrdinariasEnSemana(empresaId, trabajadorId, fechaLunes, fechaHoy) {
    const [[work]] = await pool.query(
      `SELECT COALESCE(SUM(horas_ordinarias + horas_nocturnas), 0)          AS ordinarias,
              COALESCE(SUM(horas_extra_diurnas + horas_extra_nocturnas), 0) AS extras
       FROM registros_diarios
       WHERE empresa_id = ? AND trabajador_id = ?
         AND fecha >= ? AND fecha < ?
         AND hora_salida IS NOT NULL`,
      [empresaId, trabajadorId, fechaLunes, fechaHoy]
    );
    // Horas del festivo original acreditadas esta semana vía compensatorio tomado/asignado
    const [[comp]] = await pool.query(
      `SELECT COALESCE(SUM(r.horas_festivo), 0) AS horas_comp
       FROM descansos_compensatorios dc
       JOIN registros_diarios r ON r.id = dc.origen_registro_id
       WHERE dc.empresa_id = ? AND dc.trabajador_id = ?
         AND dc.fecha_asignada >= ? AND dc.fecha_asignada < ?
         AND dc.estado IN ('asignado', 'tomado')`,
      [empresaId, trabajadorId, fechaLunes, fechaHoy]
    );
    return {
      ordinarias: Number(work.ordinarias) + Number(comp.horas_comp),
      extras:     Number(work.extras),
    };
  },

  /**
   * Cuenta domingos Y festivos de calendario YA trabajados ANTES de `fecha`,
   * dentro de su mismo mes calendario — domingo y festivo entre semana cuentan
   * para el MISMO umbral (regla 'ley', decisión de producto: el 3er día
   * domingo/festivo trabajado en el mes ya es habitual, sea cual sea el tipo).
   * Por `es_festivo` (no DAYOFWEEK): esa columna ya marca domingo U holiday de
   * calendario por fila (calcularHoras la fija así sin importar si recibió
   * recargo o no — ver `recargoFestivo`), y evita reimplementar el cálculo de
   * festivos (Ley Emiliani, Semana Santa) en SQL.
   *
   * `fecha < ?` (estrictamente anterior), no `fecha != ?`: con `!=` también
   * contaba los días POSTERIORES del mes que ya tuvieran salida registrada
   * (p. ej. al reprocesar un mes completo), inflando el conteo y marcando
   * como habitual el 1er o 2º día solo porque el 3º/4º ya estaban cerrados.
   */
  async contarFestivosTrabajadosEnMes(empresaId, trabajadorId, fecha) {
    const [[row]] = await pool.query(
      `SELECT COUNT(*) AS total FROM registros_diarios
       WHERE empresa_id = ? AND trabajador_id = ?
         AND fecha >= DATE_FORMAT(?, '%Y-%m-01')
         AND fecha <  ?
         AND es_festivo = 1
         AND hora_salida IS NOT NULL
         AND (horas_ordinarias + horas_extra_diurnas + horas_extra_nocturnas + horas_nocturnas + horas_festivo) > 0`,
      [empresaId, trabajadorId, fecha, fecha]
    );
    return row.total;
  },

  /** Domingos distintos trabajados entre desde y hasta (incluidos). */
  async contarDomingosTrabajadosEntre(empresaId, trabajadorId, desde, hasta) {
    const [[row]] = await pool.query(
      `SELECT COUNT(DISTINCT fecha) AS total FROM registros_diarios
       WHERE empresa_id = ? AND trabajador_id = ? AND fecha BETWEEN ? AND ?
         AND DAYOFWEEK(fecha) = 1
         AND hora_salida IS NOT NULL
         AND (horas_ordinarias + horas_extra_diurnas + horas_extra_nocturnas + horas_nocturnas + horas_festivo) > 0`,
      [empresaId, trabajadorId, desde, hasta]
    );
    return Number(row.total);
  },

  /** Jornadas activas (con entrada, sin salida) que aún no dispararon la alerta de horas extra. Cross-tenant — usado por el worker. */
  async listarActivosSinAlertaExtra() {
    const [filas] = await pool.query(
      `SELECT r.id, r.empresa_id, r.trabajador_id, r.fecha, r.hora_entrada,
              r.horas_ordinarias, r.horas_nocturnas, r.sesiones,
              t.nombre, t.apellido, t.usuario_id, e.sumar_nocturnas_festivo
       FROM registros_diarios r
       JOIN trabajadores t ON t.id = r.trabajador_id
       JOIN empresas e ON e.id = r.empresa_id
       WHERE r.hora_entrada IS NOT NULL AND r.hora_salida IS NULL AND r.alerta_extra_enviada = 0`
    );
    return filas;
  },

  async marcarAlertaExtraEnviada(id) {
    await pool.query('UPDATE registros_diarios SET alerta_extra_enviada = 1 WHERE id = ?', [id]);
  },

  /**
   * Reemplaza los campos recalculables del registro (corrección). Si trae `sesiones_detalle`
   * (corrección de un día con reingreso) también reescribe las sesiones cerradas y la primera
   * entrada, en el MISMO UPDATE: así los totales y las sesiones nunca quedan desincronizados.
   */
  async actualizar(empresaId, id, d) {
    const conSesiones = d.sesiones_detalle !== undefined;
    const [res] = await pool.query(
      `UPDATE registros_diarios SET
         hora_entrada = ?, hora_salida = ?, horas_ordinarias = ?, horas_extra_diurnas = ?,
         horas_extra_nocturnas = ?, horas_nocturnas = ?, horas_festivo = ?, es_festivo = ?,
         novedad = ?, tipo_dia = ?, aprobado_por = ?, jornada_continua = ?, horas_acumuladas_semana = ?
         ${conSesiones ? ', sesiones_detalle = ?, hora_entrada_inicial = ?' : ''}
       WHERE id = ? AND empresa_id = ?`,
      [
        d.hora_entrada,
        d.hora_salida,
        d.horas_ordinarias,
        d.horas_extra_diurnas,
        d.horas_extra_nocturnas,
        d.horas_nocturnas,
        d.horas_festivo,
        d.es_festivo,
        d.novedad,
        d.tipo_dia,
        d.aprobado_por,
        d.jornada_continua ? 1 : 0,
        d.horas_acumuladas_semana || 0,
        ...(conSesiones ? [JSON.stringify(d.sesiones_detalle), d.hora_entrada_inicial] : []),
        id,
        empresaId,
      ]
    );
    return res.affectedRows;
  },

  /**
   * Registros de OTROS trabajadores de la empresa, mismo día y mismo tipo de marcaje
   * (entrada u salida), dentro de una ventana de tiempo — candidatos a comparar por
   * distancia GPS para detectar marcaje sospechoso (dos personas, un solo lugar).
   */
  async listarMarcajesCercanos(empresaId, fecha, trabajadorId, tipo, hora, ventanaSeg) {
    const [col, latCol, lngCol, deviceCol] = tipo === 'entrada'
      ? ['hora_entrada', 'latitud_entrada', 'longitud_entrada', 'device_entrada']
      : ['hora_salida', 'latitud_salida', 'longitud_salida', 'device_salida'];
    const [filas] = await pool.query(
      `SELECT id AS registro_id, trabajador_id, ${latCol} AS lat, ${lngCol} AS lng, ${deviceCol} AS device
       FROM registros_diarios
       WHERE empresa_id = ? AND fecha = ? AND trabajador_id != ?
         AND ${latCol} IS NOT NULL AND ${deviceCol} IS NOT NULL
         AND ABS(TIME_TO_SEC(TIMEDIFF(${col}, ?))) <= ?`,
      [empresaId, fecha, trabajadorId, hora, ventanaSeg]
    );
    return filas;
  },

  /** Marca uno o más registros como sospechosos (no bloquea, solo audita). */
  async marcarSospechoso(empresaId, ids) {
    if (ids.length === 0) return;
    await pool.query(
      `UPDATE registros_diarios SET sospechoso = 1 WHERE empresa_id = ? AND id IN (?)`,
      [empresaId, ids]
    );
  },

  /** Descarta el flag de sospechoso tras revisión del gestor (no vuelve a evaluarse). */
  async descartarSospechoso(empresaId, id) {
    const [res] = await pool.query(
      `UPDATE registros_diarios SET sospechoso = 0 WHERE id = ? AND empresa_id = ?`,
      [id, empresaId]
    );
    return res.affectedRows;
  },

  /** Borra un registro (usado al mover un compensatorio a otra fecha). */
  async eliminar(empresaId, id) {
    const [res] = await pool.query(
      'DELETE FROM registros_diarios WHERE id = ? AND empresa_id = ?',
      [id, empresaId]
    );
    return res.affectedRows;
  },

  /** ¿Tiene el trabajador una jornada de nómina registrada ese día que se cruce con [horaInicio, horaFin]? */
  async existeJornadaSolapada(empresaId, trabajadorId, fecha, horaInicio, horaFin) {
    const [[fila]] = await pool.query(
      `SELECT id FROM registros_diarios
       WHERE empresa_id = ? AND trabajador_id = ? AND fecha = ?
         AND hora_entrada IS NOT NULL
         AND hora_entrada < ? AND COALESCE(hora_salida,'23:59:00') > ?
       LIMIT 1`,
      [empresaId, trabajadorId, fecha, horaFin, horaInicio]
    );
    return Boolean(fila);
  },
};

module.exports = RegistrosModel;
