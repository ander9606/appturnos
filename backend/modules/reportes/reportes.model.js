'use strict';

const { pool } = require('../../config/database');

/**
 * Consultas de agregación para los reportes. Todas se acotan por empresa_id
 * y por un rango de fechas [desde, hasta].
 * Turnos y nómina son poblaciones distintas: lo de turnos cuenta solo trabajadores tipo 'turnos' y
 * lo de nómina solo tipo 'nomina' (el historial individual no filtra: es de una persona concreta).
 */
const ReportesModel = {
  /** Asistencia a turnos por trabajador (cuenta por estado de la asignación). */
  async asistenciaTurnos(empresaId, desde, hasta) {
    const [filas] = await pool.query(
      `SELECT t.id AS trabajador_id, t.nombre, t.apellido,
              COUNT(*) AS total_turnos,
              SUM(a.estado = 'completado') AS completados,
              SUM(a.estado = 'no_presentado') AS no_presentados,
              SUM(a.estado = 'en_progreso') AS en_progreso,
              SUM(a.estado = 'confirmado') AS confirmados
       FROM asignaciones_turno a
       JOIN ofertas_turno o ON o.id = a.oferta_id
       JOIN trabajadores t ON t.id = a.trabajador_id
       WHERE a.empresa_id = ? AND o.fecha BETWEEN ? AND ? AND t.tipo = 'turnos'
       GROUP BY t.id, t.nombre, t.apellido
       ORDER BY t.apellido, t.nombre`,
      [empresaId, desde, hasta]
    );
    return filas;
  },

  /** Días registrados en nómina por trabajador. */
  async asistenciaNomina(empresaId, desde, hasta) {
    const [filas] = await pool.query(
      `SELECT t.id AS trabajador_id, t.nombre, t.apellido,
              COUNT(*) AS dias_registrados
       FROM registros_diarios r
       JOIN trabajadores t ON t.id = r.trabajador_id
       WHERE r.empresa_id = ? AND r.fecha BETWEEN ? AND ? AND t.tipo = 'nomina'
       GROUP BY t.id, t.nombre, t.apellido
       ORDER BY t.apellido, t.nombre`,
      [empresaId, desde, hasta]
    );
    return filas;
  },

  /** Costo de los turnos completados en el rango (suma de pago_total). */
  async costoTurnos(empresaId, desde, hasta) {
    const [[fila]] = await pool.query(
      `SELECT COUNT(*) AS turnos_completados, COALESCE(SUM(a.pago_total), 0) AS costo
       FROM asignaciones_turno a
       JOIN ofertas_turno o ON o.id = a.oferta_id
       JOIN trabajadores t ON t.id = a.trabajador_id
       WHERE a.empresa_id = ? AND a.estado = 'completado' AND t.tipo = 'turnos'
         AND o.fecha BETWEEN ? AND ?`,
      [empresaId, desde, hasta]
    );
    return fila;
  },

  /** Horas de nómina acumuladas por trabajador en el rango. */
  async horasNominaPorTrabajador(empresaId, desde, hasta) {
    const [filas] = await pool.query(
      `SELECT r.trabajador_id, t.nombre, t.apellido, t.salario_base, t.tarifa_hora,
              SUM(r.horas_ordinarias) AS horas_ordinarias,
              SUM(r.horas_extra_diurnas) AS horas_extra_diurnas,
              SUM(r.horas_extra_nocturnas) AS horas_extra_nocturnas,
              SUM(r.horas_nocturnas) AS horas_nocturnas,
              SUM(r.horas_festivo) AS horas_festivo,
              -- Días de vacaciones (sin marcaje) del rango y el primero: base del pago de vacaciones.
              SUM(r.tipo_dia = 'vacacion' AND r.hora_entrada IS NULL) AS dias_vacacion,
              MIN(CASE WHEN r.tipo_dia = 'vacacion' AND r.hora_entrada IS NULL THEN r.fecha END) AS primer_dia_vacacion
       FROM registros_diarios r
       JOIN trabajadores t ON t.id = r.trabajador_id
       WHERE r.empresa_id = ? AND r.fecha BETWEEN ? AND ? AND t.tipo = 'nomina'
       GROUP BY r.trabajador_id, t.nombre, t.apellido, t.salario_base, t.tarifa_hora`,
      [empresaId, desde, hasta]
    );
    return filas;
  },

  /** Totales de turnos del rango: asistencia y costo (el bono ya viene dentro de pago_total). */
  async resumenTurnos(empresaId, desde, hasta) {
    const [[fila]] = await pool.query(
      `SELECT COUNT(*) AS convocados,
              COALESCE(SUM(a.estado = 'completado'), 0) AS completados,
              COALESCE(SUM(a.estado = 'no_presentado'), 0) AS no_presentados,
              COALESCE(SUM(CASE WHEN a.estado = 'completado' THEN a.pago_total END), 0) AS costo,
              COALESCE(SUM(CASE WHEN a.estado = 'completado' THEN a.bono_monto END), 0) AS bonos
       FROM asignaciones_turno a
       JOIN ofertas_turno o ON o.id = a.oferta_id
       JOIN trabajadores t ON t.id = a.trabajador_id
       WHERE a.empresa_id = ? AND o.fecha BETWEEN ? AND ? AND t.tipo = 'turnos'
         AND a.estado IN ('completado', 'no_presentado', 'confirmado', 'en_progreso')`,
      [empresaId, desde, hasta]
    );
    return fila;
  },

  /** Plazas pedidas vs cubiertas en las ofertas del rango (sin las canceladas ni borradores). */
  async coberturaTurnos(empresaId, desde, hasta) {
    const [[fila]] = await pool.query(
      `SELECT COALESCE(SUM(p.plazas), 0) AS plazas, COALESCE(SUM(p.plazas_cubiertas), 0) AS cubiertas
       FROM oferta_puestos p
       JOIN ofertas_turno o ON o.id = p.oferta_id
       WHERE o.empresa_id = ? AND o.fecha BETWEEN ? AND ?
         AND o.estado NOT IN ('borrador', 'cancelada')`,
      [empresaId, desde, hasta]
    );
    return fila;
  },

  /**
   * Asistencia y costo de los turnos del rango por grupo (grupo_id NULL = turnos sin grupo). Mismo criterio que
   * resumenTurnos: solo trabajadores de turnos y el costo cuenta los completados.
   */
  async asistenciaPorGrupo(empresaId, desde, hasta) {
    const [filas] = await pool.query(
      `SELECT o.grupo_id, g.nombre, g.estado,
              COUNT(*) AS convocados,
              COALESCE(SUM(a.estado = 'completado'), 0) AS completados,
              COALESCE(SUM(a.estado = 'no_presentado'), 0) AS no_presentados,
              COALESCE(SUM(CASE WHEN a.estado = 'completado' THEN a.pago_total END), 0) AS costo
       FROM asignaciones_turno a
       JOIN ofertas_turno o ON o.id = a.oferta_id
       JOIN trabajadores t ON t.id = a.trabajador_id
       LEFT JOIN grupos_turno g ON g.id = o.grupo_id AND g.empresa_id = o.empresa_id
       WHERE a.empresa_id = ? AND o.fecha BETWEEN ? AND ? AND t.tipo = 'turnos'
         AND a.estado IN ('completado', 'no_presentado', 'confirmado', 'en_progreso')
       GROUP BY o.grupo_id, g.nombre, g.estado`,
      [empresaId, desde, hasta]
    );
    return filas;
  },

  /** Turnos y plazas (pedidas y cubiertas) de cada grupo en el rango, sin canceladas ni borradores. */
  async coberturaPorGrupo(empresaId, desde, hasta) {
    const [filas] = await pool.query(
      `SELECT o.grupo_id, g.nombre, g.estado,
              COUNT(DISTINCT o.id) AS turnos,
              COALESCE(SUM(p.plazas), 0) AS plazas, COALESCE(SUM(p.plazas_cubiertas), 0) AS cubiertas
       FROM ofertas_turno o
       JOIN grupos_turno g ON g.id = o.grupo_id AND g.empresa_id = o.empresa_id
       LEFT JOIN oferta_puestos p ON p.oferta_id = o.id
       WHERE o.empresa_id = ? AND o.fecha BETWEEN ? AND ?
         AND o.estado NOT IN ('borrador', 'cancelada')
       GROUP BY o.grupo_id, g.nombre, g.estado`,
      [empresaId, desde, hasta]
    );
    return filas;
  },

  /** Horas totales (todos los baldes, que son disjuntos) y días con horas por trabajador de nómina. */
  async horasTotalesPorTrabajador(empresaId, desde, hasta) {
    const total = 'r.horas_ordinarias + r.horas_extra_diurnas + r.horas_extra_nocturnas + r.horas_nocturnas + r.horas_festivo';
    const [filas] = await pool.query(
      `SELECT r.trabajador_id, t.nombre, t.apellido,
              SUM(${total}) AS horas,
              SUM((${total}) > 0) AS dias
       FROM registros_diarios r
       JOIN trabajadores t ON t.id = r.trabajador_id
       WHERE r.empresa_id = ? AND r.fecha BETWEEN ? AND ? AND t.tipo = 'nomina'
       GROUP BY r.trabajador_id, t.nombre, t.apellido`,
      [empresaId, desde, hasta]
    );
    return filas;
  },

  /**
   * Turnos completados y pago por cargo y trabajador. Mira también `ventanaDias` antes de `desde`
   * para encontrar a quienes ya hicieron ese cargo pero no tuvieron turnos en el rango (turnos = 0).
   */
  async turnosPorCargoYTrabajador(empresaId, desde, hasta, ventanaDias) {
    const [filas] = await pool.query(
      `SELECT p.cargo_id, c.nombre AS cargo, a.trabajador_id, t.nombre, t.apellido,
              COALESCE(SUM(o.fecha >= ?), 0) AS turnos,
              COALESCE(SUM(CASE WHEN o.fecha >= ? THEN a.pago_total END), 0) AS pago
       FROM asignaciones_turno a
       JOIN ofertas_turno o ON o.id = a.oferta_id
       JOIN oferta_puestos p ON p.id = a.puesto_id
       JOIN cargos c ON c.id = p.cargo_id
       JOIN trabajadores t ON t.id = a.trabajador_id
       WHERE a.empresa_id = ? AND a.estado = 'completado' AND t.activo = 1 AND t.tipo = 'turnos'
         AND o.fecha BETWEEN DATE_SUB(?, INTERVAL ? DAY) AND ?
       GROUP BY p.cargo_id, c.nombre, a.trabajador_id, t.nombre, t.apellido`,
      [desde, desde, empresaId, desde, ventanaDias, hasta]
    );
    return filas;
  },

  /**
   * Duración de las jornadas del rango: promedio, la más larga y la más corta (solo días con horas).
   * `fuente` = 'nomina' (un día de registros_diarios) o 'turnos' (un turno completado).
   */
  async jornadas(empresaId, desde, hasta, fuente) {
    const nomina = fuente === 'nomina';
    const horas = nomina
      ? '(r.horas_ordinarias + r.horas_extra_diurnas + r.horas_extra_nocturnas + r.horas_nocturnas + r.horas_festivo)'
      : 'a.horas_trabajadas';
    const desdeSql = nomina
      ? `FROM registros_diarios r JOIN trabajadores t ON t.id = r.trabajador_id
         WHERE r.empresa_id = ? AND r.fecha BETWEEN ? AND ? AND t.tipo = 'nomina' AND ${horas} > 0`
      : `FROM asignaciones_turno a JOIN ofertas_turno o ON o.id = a.oferta_id
         JOIN trabajadores t ON t.id = a.trabajador_id
         WHERE a.empresa_id = ? AND a.estado = 'completado' AND t.tipo = 'turnos' AND o.fecha BETWEEN ? AND ? AND ${horas} > 0`;
    const fecha = nomina ? 'r.fecha' : 'o.fecha';
    const extremo = (orden) =>
      pool.query(
        `SELECT t.id AS trabajador_id, t.nombre, t.apellido, ${fecha} AS fecha, ${horas} AS horas
         ${desdeSql} ORDER BY ${horas} ${orden}, ${fecha} DESC LIMIT 1`,
        [empresaId, desde, hasta]
      );
    const [[[resumen]], [[mayor]], [[menor]]] = await Promise.all([
      pool.query(`SELECT COUNT(*) AS jornadas, AVG(${horas}) AS promedio ${desdeSql}`, [empresaId, desde, hasta]),
      extremo('DESC'),
      extremo('ASC'),
    ]);
    return { resumen, mayor: mayor || null, menor: menor || null };
  },

  /**
   * Calificaciones de los turnos del rango. Cuenta solo las que puso un gestor (calificado_por no nulo):
   * el 0 automático de "no se presentó" ya se mide aparte como inasistencia.
   * `sin_calificar` = turnos completados que todavía no tienen calificación.
   */
  async resumenCalificaciones(empresaId, desde, hasta) {
    const [[agg]] = await pool.query(
      `SELECT COUNT(*) AS calificadas, AVG(c.calificacion) AS promedio,
              COALESCE(SUM(c.calificacion = 1), 0) AS e1, COALESCE(SUM(c.calificacion = 2), 0) AS e2,
              COALESCE(SUM(c.calificacion = 3), 0) AS e3, COALESCE(SUM(c.calificacion = 4), 0) AS e4,
              COALESCE(SUM(c.calificacion = 5), 0) AS e5
       FROM calificaciones_turno c
       JOIN asignaciones_turno a ON a.id = c.asignacion_id
       JOIN ofertas_turno o ON o.id = a.oferta_id
       JOIN trabajadores t ON t.id = c.trabajador_id
       WHERE c.empresa_id = ? AND o.fecha BETWEEN ? AND ? AND t.tipo = 'turnos' AND c.calificado_por IS NOT NULL`,
      [empresaId, desde, hasta]
    );
    const [[pend]] = await pool.query(
      `SELECT COUNT(*) AS sin_calificar
       FROM asignaciones_turno a
       JOIN ofertas_turno o ON o.id = a.oferta_id
       JOIN trabajadores t ON t.id = a.trabajador_id
       LEFT JOIN calificaciones_turno c ON c.asignacion_id = a.id
       WHERE a.empresa_id = ? AND a.estado = 'completado' AND t.tipo = 'turnos'
         AND o.fecha BETWEEN ? AND ? AND c.id IS NULL`,
      [empresaId, desde, hasta]
    );
    return { ...agg, ...pend };
  },

  /** Promedio de calificaciones por trabajador de turnos en el rango (solo las manuales). */
  async calificacionesPorTrabajador(empresaId, desde, hasta) {
    const [filas] = await pool.query(
      `SELECT c.trabajador_id, t.nombre, t.apellido, COUNT(*) AS n, AVG(c.calificacion) AS promedio
       FROM calificaciones_turno c
       JOIN asignaciones_turno a ON a.id = c.asignacion_id
       JOIN ofertas_turno o ON o.id = a.oferta_id
       JOIN trabajadores t ON t.id = c.trabajador_id
       WHERE c.empresa_id = ? AND o.fecha BETWEEN ? AND ? AND t.tipo = 'turnos' AND c.calificado_por IS NOT NULL
       GROUP BY c.trabajador_id, t.nombre, t.apellido`,
      [empresaId, desde, hasta]
    );
    return filas;
  },

  async turnosDeTrabajador(empresaId, trabajadorId, desde, hasta) {
    const [filas] = await pool.query(
      `SELECT a.id, a.estado, a.horas_trabajadas, a.pago_total,
              a.hora_ingreso_real, a.hora_egreso_real,
              o.titulo AS oferta_titulo, o.fecha, o.hora_inicio, o.lugar
       FROM asignaciones_turno a
       JOIN ofertas_turno o ON o.id = a.oferta_id
       WHERE a.empresa_id = ? AND a.trabajador_id = ? AND o.fecha BETWEEN ? AND ?
       ORDER BY o.fecha DESC`,
      [empresaId, trabajadorId, desde, hasta]
    );
    return filas;
  },

  async registrosDeTrabajador(empresaId, trabajadorId, desde, hasta) {
    const [filas] = await pool.query(
      `SELECT id, periodo_id, fecha, hora_entrada, hora_salida, horas_ordinarias,
              horas_extra_diurnas, horas_extra_nocturnas, horas_nocturnas,
              horas_festivo, es_festivo, novedad
       FROM registros_diarios
       WHERE empresa_id = ? AND trabajador_id = ? AND fecha BETWEEN ? AND ?
       ORDER BY fecha DESC`,
      [empresaId, trabajadorId, desde, hasta]
    );
    return filas;
  },
};

module.exports = ReportesModel;
