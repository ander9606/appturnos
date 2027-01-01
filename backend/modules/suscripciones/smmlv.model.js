'use strict';

const { pool } = require('../../config/database');
const { setSmmlvVigencias } = require('../../utils/laboralUtils');
const { HORAS_MES_NOMINA } = require('../../config/constants');

const COLUMNAS = "id, DATE_FORMAT(desde, '%Y-%m-%d') AS desde, smmlv, auxilio, creado_por, avisado_at, created_at";

// Salario mensual equivalente de un trabajador de nómina: sueldo fijo o tarifa por hora × 210.
const MENSUAL_EQUIVALENTE = `COALESCE(t.salario_base, t.tarifa_hora * ${HORAS_MES_NOMINA})`;

const SmmlvModel = {
  /** Vigencias guardadas por el super_admin, de la más reciente a la más antigua (tabla de plataforma, sin empresa_id). */
  async listar() {
    const [filas] = await pool.query(`SELECT ${COLUMNAS} FROM smmlv_vigencias ORDER BY desde DESC`);
    return filas;
  },

  /** Carga las vigencias de la tabla en memoria para que smmlvEn() las vea (lectura síncrona en los cálculos). */
  async cargarCache() {
    setSmmlvVigencias(await SmmlvModel.listar());
  },

  async crear({ desde, smmlv, auxilio }, usuarioId) {
    await pool.query(
      'INSERT INTO smmlv_vigencias (desde, smmlv, auxilio, creado_por) VALUES (?, ?, ?, ?)',
      [desde, smmlv, auxilio, usuarioId]
    );
  },

  async pendientesDeAviso() {
    const [filas] = await pool.query(`SELECT ${COLUMNAS} FROM smmlv_vigencias WHERE avisado_at IS NULL ORDER BY desde`);
    return filas;
  },

  async marcarAvisado(id) {
    await pool.query('UPDATE smmlv_vigencias SET avisado_at = NOW() WHERE id = ?', [id]);
  },

  /** Empresas activas con los administradores (admin_empresa) que recibirán el aviso. */
  async empresasConAdmins() {
    const [empresas] = await pool.query('SELECT id, nombre, tipo_contrato FROM empresas WHERE activo = 1');
    if (empresas.length === 0) return [];
    const [admins] = await pool.query(
      `SELECT empresa_id, email, nombre FROM usuarios
        WHERE empresa_id IN (?) AND rol = 'admin_empresa' AND activo = 1 AND email IS NOT NULL AND email != ''`,
      [empresas.map((e) => e.id)]
    );
    return empresas.map((e) => ({ ...e, admins: admins.filter((a) => a.empresa_id === e.id) }));
  },

  /** Trabajadores activos de nómina de una empresa cuyo sueldo mensual equivalente queda por debajo de `smmlv`. */
  async trabajadoresBajoMinimo(empresaId, smmlv) {
    const [filas] = await pool.query(
      `SELECT t.nombre, t.apellido, ${MENSUAL_EQUIVALENTE} AS mensual
         FROM trabajadores t
        WHERE t.empresa_id = ? AND t.activo = 1 AND t.tipo IN ('nomina', 'ambos')
          AND ${MENSUAL_EQUIVALENTE} IS NOT NULL AND ${MENSUAL_EQUIVALENTE} < ?
        ORDER BY mensual, t.apellido, t.nombre`,
      [empresaId, smmlv]
    );
    return filas;
  },

  /** Vista previa para el super_admin: cuántas empresas laborales y trabajadores quedan por debajo del nuevo mínimo. */
  async impacto(smmlv) {
    const [[fila]] = await pool.query(
      `SELECT COUNT(DISTINCT e.id) AS empresas, COUNT(t.id) AS trabajadores
         FROM trabajadores t
         JOIN empresas e ON e.id = t.empresa_id AND e.activo = 1 AND e.tipo_contrato = 'laboral'
        WHERE t.activo = 1 AND t.tipo IN ('nomina', 'ambos')
          AND ${MENSUAL_EQUIVALENTE} IS NOT NULL AND ${MENSUAL_EQUIVALENTE} < ?`,
      [smmlv]
    );
    const [[{ total }]] = await pool.query('SELECT COUNT(*) AS total FROM empresas WHERE activo = 1');
    return { empresas_a_avisar: total, empresas_con_trabajadores_bajo_minimo: fila.empresas, trabajadores_bajo_minimo: fila.trabajadores };
  },
};

module.exports = { SmmlvModel };
