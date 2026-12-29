'use strict';

const { pool } = require('../../../config/database');

/** Acceso a datos de liquidación: agrega registros_diarios por trabajador. */
const LiquidacionModel = {
  /** @param {number} [trabajadorId] Si se pasa, filtra a un solo trabajador (vista propia). */
  async resumenPorPeriodo(empresaId, periodoId, trabajadorId) {
    const params = [empresaId, periodoId];
    let filtroTrabajador = '';
    if (trabajadorId != null) {
      filtroTrabajador = 'AND r.trabajador_id = ?';
      params.push(trabajadorId);
    }
    const [filas] = await pool.query(
      `SELECT r.trabajador_id,
              t.nombre, t.apellido, t.cedula,
              t.salario_base, t.tarifa_hora,
              t.banco, t.tipo_cuenta, t.numero_cuenta,
              -- Snapshot congelado al cerrar el período (NULL si sigue abierto).
              -- MAX() es seguro: todos los registros del mismo trabajador
              -- en el mismo período tienen el mismo snapshot.
              MAX(r.valor_hora_snapshot)    AS valor_hora_snapshot,
              MAX(r.salario_base_snapshot)  AS salario_base_snapshot,
              COUNT(DISTINCT r.fecha)    AS dias_registrados,
              -- Días sin auxilio de transporte: no hubo desplazamiento al trabajo ese
              -- día. Si además tiene hora_entrada (p. ej. una incapacidad de medio día
              -- en que sí fue a trabajar antes de retirarse), sí hubo desplazamiento y
              -- no se descuenta.
              SUM(CASE
                    WHEN r.tipo_dia IN ('ausencia', 'incapacidad', 'licencia', 'vacacion')
                         AND r.hora_entrada IS NULL
                    THEN 1 ELSE 0
                  END) AS dias_sin_subsidio,
              -- Vacaciones del período (pago según art. 192 CST, ver calcularPagoVacaciones).
              SUM(CASE WHEN r.tipo_dia = 'vacacion' AND r.hora_entrada IS NULL THEN 1 ELSE 0 END) AS dias_vacacion,
              MIN(CASE WHEN r.tipo_dia = 'vacacion' AND r.hora_entrada IS NULL THEN r.fecha END) AS primer_dia_vacacion,
              SUM(r.horas_ordinarias)      AS horas_ordinarias,
              SUM(r.horas_extra_diurnas)   AS horas_extra_diurnas,
              SUM(r.horas_extra_nocturnas) AS horas_extra_nocturnas,
              SUM(r.horas_nocturnas)       AS horas_nocturnas,
              SUM(r.horas_festivo)         AS horas_festivo
       FROM registros_diarios r
       JOIN trabajadores t ON t.id = r.trabajador_id
       WHERE r.empresa_id = ? AND r.periodo_id = ? ${filtroTrabajador}
       GROUP BY r.trabajador_id, t.nombre, t.apellido, t.cedula,
                t.salario_base, t.tarifa_hora, t.banco, t.tipo_cuenta, t.numero_cuenta
       ORDER BY t.apellido, t.nombre`,
      params
    );
    return filas;
  },

  /**
   * Base para pagar vacaciones (art. 192 CST): lo ordinario devengado en [desde, hasta].
   * Usa el valor hora congelado de cada registro (períodos cerrados) y, si no lo tiene,
   * el actual (`vhActual`). Excluye extras y festivo: no entran en el salario de vacaciones.
   */
  async baseVacaciones(empresaId, trabajadorId, desde, hasta, vhActual) {
    const [[fila]] = await pool.query(
      `SELECT MIN(fecha) AS primer_registro,
              SUM(horas_ordinarias * COALESCE(valor_hora_snapshot, ?)) AS valor_ordinarias,
              SUM(horas_nocturnas  * COALESCE(valor_hora_snapshot, ?)) AS valor_nocturnas
       FROM registros_diarios
       WHERE empresa_id = ? AND trabajador_id = ? AND fecha BETWEEN ? AND ?`,
      [vhActual, vhActual, empresaId, trabajadorId, desde, hasta]
    );
    return {
      primerRegistro: fila?.primer_registro ?? null,
      valorOrdinarias: Number(fila?.valor_ordinarias) || 0,
      valorNocturnas: Number(fila?.valor_nocturnas) || 0,
    };
  },
};

module.exports = LiquidacionModel;
