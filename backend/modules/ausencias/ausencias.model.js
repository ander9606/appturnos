'use strict';

const { pool } = require('../../config/database');

const AusenciasModel = {
  async listar(empresaId, { estado, trabajadorId, limit, offset }) {
    const where = ['empresa_id = ?'];
    const params = [empresaId];
    if (estado)       { where.push('estado = ?');        params.push(estado); }
    if (trabajadorId) { where.push('trabajador_id = ?'); params.push(trabajadorId); }

    const [filas] = await pool.query(
      `SELECT a.*, t.nombre AS trabajador_nombre, t.apellido AS trabajador_apellido
       FROM ausencias a
       JOIN trabajadores t ON t.id = a.trabajador_id
       WHERE ${where.join(' AND ')}
       ORDER BY a.created_at DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
    const [[{ total }]] = await pool.query(
      `SELECT COUNT(*) AS total FROM ausencias WHERE ${where.join(' AND ')}`,
      params
    );
    return { data: filas, total };
  },

  async listarPorTrabajador(empresaId, trabajadorId, { limit, offset }) {
    const [filas] = await pool.query(
      `SELECT * FROM ausencias WHERE empresa_id = ? AND trabajador_id = ?
       ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      [empresaId, trabajadorId, limit, offset]
    );
    const [[{ total }]] = await pool.query(
      'SELECT COUNT(*) AS total FROM ausencias WHERE empresa_id = ? AND trabajador_id = ?',
      [empresaId, trabajadorId]
    );
    return { data: filas, total };
  },

  /** aprobadoPor: el gestor la registra ya aprobada (sin pasar por solicitud). */
  async crear(empresaId, trabajadorId, datos, aprobadoPor = null) {
    const [res] = await pool.query(
      `INSERT INTO ausencias (empresa_id, trabajador_id, tipo, fecha_inicio, fecha_fin, motivo, estado, aprobado_por, aprobado_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, IF(? IS NULL, NULL, NOW()))`,
      [empresaId, trabajadorId, datos.tipo, datos.fecha_inicio, datos.fecha_fin, datos.motivo ?? null,
        aprobadoPor ? 'aprobada' : 'pendiente', aprobadoPor, aprobadoPor]
    );
    return res.insertId;
  },

  /** Otra ausencia pendiente o aprobada del trabajador que se cruza con el rango. */
  async haySolape(empresaId, trabajadorId, desde, hasta) {
    const [[fila]] = await pool.query(
      `SELECT id FROM ausencias
       WHERE empresa_id = ? AND trabajador_id = ? AND estado IN ('pendiente','aprobada')
         AND fecha_inicio <= ? AND fecha_fin >= ?
       LIMIT 1`,
      [empresaId, trabajadorId, hasta, desde]
    );
    return Boolean(fila);
  },

  /** Vacaciones aprobadas del trabajador que cubren la fecha (bloquean el ingreso). */
  async vacacionAprobadaEn(empresaId, trabajadorId, fecha) {
    const [[fila]] = await pool.query(
      `SELECT * FROM ausencias
       WHERE empresa_id = ? AND trabajador_id = ? AND tipo = 'vacaciones' AND estado = 'aprobada'
         AND ? BETWEEN fecha_inicio AND fecha_fin
       LIMIT 1`,
      [empresaId, trabajadorId, fecha]
    );
    return fila ?? null;
  },

  /** Vacaciones aprobadas de la empresa que tocan el rango (para rellenar el cierre de período). */
  async vacacionesAprobadasEnRango(empresaId, desde, hasta) {
    const [filas] = await pool.query(
      `SELECT trabajador_id, fecha_inicio, fecha_fin FROM ausencias
       WHERE empresa_id = ? AND tipo = 'vacaciones' AND estado = 'aprobada'
         AND fecha_inicio <= ? AND fecha_fin >= ?`,
      [empresaId, hasta, desde]
    );
    return filas;
  },

  async acortar(empresaId, id, fechaFin) {
    const [res] = await pool.query(
      `UPDATE ausencias SET fecha_fin = ?
       WHERE id = ? AND empresa_id = ? AND estado = 'aprobada' AND fecha_inicio <= ? AND fecha_fin > ?`,
      [fechaFin, id, empresaId, fechaFin, fechaFin]
    );
    return res.affectedRows;
  },

  /** Anula una ausencia ya aprobada (queda 'rechazada'): los períodos cerrados no se tocan. */
  async anular(empresaId, id) {
    const [res] = await pool.query(
      `UPDATE ausencias SET estado = 'rechazada' WHERE id = ? AND empresa_id = ? AND estado = 'aprobada'`,
      [id, empresaId]
    );
    return res.affectedRows;
  },

  async obtenerPorId(empresaId, id) {
    const [[fila]] = await pool.query(
      'SELECT * FROM ausencias WHERE id = ? AND empresa_id = ? LIMIT 1',
      [id, empresaId]
    );
    return fila ?? null;
  },

  async actualizarEstado(empresaId, id, estado, aprobadoPor) {
    const [res] = await pool.query(
      `UPDATE ausencias SET estado = ?, aprobado_por = ?, aprobado_at = NOW()
       WHERE id = ? AND empresa_id = ? AND estado = 'pendiente'`,
      [estado, aprobadoPor, id, empresaId]
    );
    return res.affectedRows;
  },

  /** Si el sábado cuenta como hábil al contar vacaciones (empresas.vacaciones_sabado_habil). */
  async sabadoHabil(empresaId) {
    const [[fila]] = await pool.query('SELECT vacaciones_sabado_habil FROM empresas WHERE id = ? LIMIT 1', [empresaId]);
    return fila ? Boolean(fila.vacaciones_sabado_habil) : true;
  },

  async contarPendientes(empresaId) {
    const [[{ total }]] = await pool.query(
      "SELECT COUNT(*) AS total FROM ausencias WHERE empresa_id = ? AND estado = 'pendiente'",
      [empresaId]
    );
    return total;
  },

  async idsGestores(empresaId) {
    const [filas] = await pool.query(
      `SELECT id FROM usuarios WHERE empresa_id = ? AND rol IN ('admin_empresa','jefe_turnos','jefe_nomina','nomina') AND activo = 1`,
      [empresaId]
    );
    return filas.map((f) => f.id);
  },
};

module.exports = AusenciasModel;