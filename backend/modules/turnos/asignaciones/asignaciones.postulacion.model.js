'use strict';

const { pool } = require('../../../config/database');
const ContratosModel = require('../../contratos/contratos.model');
const RankingModel = require('../../trabajadores/ranking.model');
const { ahoraColombiaSQL } = require('../../../utils/fechaColombia');
const { enTransaccion } = require('../../../utils/enTransaccion');
const { HORAS_CANCELACION_SIN_PENALIZACION, CALIFICACION_CANCELACION_TARDIA } = require('../../../config/constants');

/**
 * Ciclo de vida de la postulación/asignación: crear, confirmar, cancelar,
 * rechazar, asignación directa, no-presentado y calificación. Es la parte
 * más transaccional de AsignacionesModel (ver asignaciones.model.js).
 */
module.exports = {
  /**
   * Crea una postulación en estado 'pendiente' apuntada a un puesto concreto.
   *
   * La comprobación de duplicado y el INSERT van juntos bajo un candado de la fila del puesto:
   * sin UNIQUE (la migración 127 lo quitó para poder repostularse tras cancelar), "leer y luego
   * insertar" deja pasar dos peticiones simultáneas — justo lo que pasa cuando el móvil reintenta
   * tras un timeout mientras el primer intento sigue corriendo en el servidor.
   */
  async crear(empresaId, ofertaId, puestoId, trabajadorId) {
    return enTransaccion(async (conn) => {
      await conn.query('SELECT id FROM oferta_puestos WHERE id = ? FOR UPDATE', [puestoId]);
      const [dup] = await conn.query(
        "SELECT id FROM asignaciones_turno WHERE puesto_id = ? AND trabajador_id = ? AND estado != 'cancelado' LIMIT 1",
        [puestoId, trabajadorId]
      );
      if (dup.length) {
        const AppError = require('../../../utils/AppError');
        throw new AppError('Ya estás postulado a este puesto', 409, 'YA_POSTULADO');
      }
      const [res] = await conn.query(
        `INSERT INTO asignaciones_turno (empresa_id, oferta_id, puesto_id, trabajador_id, estado)
         VALUES (?, ?, ?, ?, 'pendiente')`,
        [empresaId, ofertaId, puestoId, trabajadorId]
      );
      return res.insertId;
    });
  },

  /**
   * Confirma una asignación y suma una plaza cubierta al PUESTO (no a la
   * oferta — la oferta ya no lleva ese contador desde mig 013). Todo en una
   * transacción con bloqueo de fila.
   *
   * `estadosValidos` (default `['pendiente']`, el flujo normal donde el
   * GESTOR aprueba una postulación) acota desde qué estado se puede
   * confirmar. `AsignacionesService.reconfirmar` pasa explícitamente
   * `['por_reconfirmar']` para el caso donde el propio TRABAJADOR re-acepta
   * tras un cambio de fecha/hora/lugar — nunca lo dejamos en el default,
   * porque si no, la ruta de gestor POST /:id/confirmar (pensada solo para
   * aprobar postulaciones pendientes) podría reconfirmar en nombre del
   * trabajador una asignación que este nunca llegó a ver ni aceptar.
   * @returns {Promise<{ok:boolean, motivo?:string}>}
   */
  async confirmar(empresaId, id, estadosValidos = ['pendiente']) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      const [[asig]] = await conn.query(
        'SELECT * FROM asignaciones_turno WHERE id = ? AND empresa_id = ? FOR UPDATE',
        [id, empresaId]
      );
      if (!asig) {
        await conn.rollback();
        return { ok: false, motivo: 'no_existe' };
      }
      if (!estadosValidos.includes(asig.estado)) {
        await conn.rollback();
        return { ok: false, motivo: 'estado' };
      }

      const [[oferta]] = await conn.query(
        'SELECT * FROM ofertas_turno WHERE id = ? AND empresa_id = ? FOR UPDATE',
        [asig.oferta_id, empresaId]
      );
      if (!oferta || !['abierta', 'publicada'].includes(oferta.estado)) {
        await conn.rollback();
        return { ok: false, motivo: 'oferta' };
      }
      if (oferta.fecha < ahoraColombiaSQL().slice(0, 10)) {
        await conn.rollback();
        return { ok: false, motivo: 'vencida' };
      }

      const [[puesto]] = await conn.query(
        'SELECT * FROM oferta_puestos WHERE id = ? FOR UPDATE',
        [asig.puesto_id]
      );
      if (!puesto) {
        await conn.rollback();
        return { ok: false, motivo: 'puesto' };
      }
      if (puesto.plazas_cubiertas >= puesto.plazas) {
        await conn.rollback();
        return { ok: false, motivo: 'lleno' };
      }

      // Bloqueo de traslape: el trabajador no puede tener dos turnos confirmados simultáneos.
      const finNuevo = oferta.hora_fin_estimada ?? '23:59:59';
      const [[traslape]] = await conn.query(
        `SELECT a.id
         FROM asignaciones_turno a
         JOIN ofertas_turno o ON o.id = a.oferta_id
         WHERE a.trabajador_id = ?
           AND a.id != ?
           AND a.estado IN ('confirmado', 'en_progreso')
           AND o.inicio_ts < TIMESTAMP(DATE_ADD(?, INTERVAL ? DAY), ?)
           AND o.fin_ts > TIMESTAMP(?, ?)
         LIMIT 1`,
        [asig.trabajador_id, id, oferta.fecha, oferta.fin_dia_siguiente ? 1 : 0, finNuevo, oferta.fecha, oferta.hora_inicio]
      );
      if (traslape) {
        await conn.rollback();
        return { ok: false, motivo: 'traslape' };
      }

      await conn.query(
        "UPDATE asignaciones_turno SET estado = 'confirmado' WHERE id = ?",
        [id]
      );
      await conn.query(
        'UPDATE oferta_puestos SET plazas_cubiertas = plazas_cubiertas + 1 WHERE id = ?',
        [asig.puesto_id]
      );

      // Contrato diario atómico al confirmar. Tarifa la fija el PUESTO.
      const [[empresaContrato]] = await conn.query(
        'SELECT tipo_contrato FROM empresas WHERE id = ?', [empresaId]
      );
      await ContratosModel.crear(
        empresaId,
        {
          asignacionId: id,
          anio: String(oferta.fecha).slice(0, 4),
          fecha: oferta.fecha,
          descripcionLabor: oferta.descripcion || oferta.titulo,
          valorDia: puesto.tarifa_dia,
          tipoContrato: (empresaContrato?.tipo_contrato || 'laboral').toUpperCase(),
        },
        conn
      );

      await conn.commit();
      return { ok: true };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  /**
   * Cancela una asignación confirmada (confirmado → cancelado).
   * Devuelve la plaza al puesto dentro de una transacción.
   * @returns {Promise<{ok:boolean, motivo?:string}>}
   */
  async cancelar(empresaId, id, gestorId) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      const [[asig]] = await conn.query(
        'SELECT * FROM asignaciones_turno WHERE id = ? AND empresa_id = ? FOR UPDATE',
        [id, empresaId]
      );
      if (!asig) {
        await conn.rollback();
        return { ok: false, motivo: 'no_existe' };
      }
      if (asig.estado !== 'confirmado') {
        await conn.rollback();
        return { ok: false, motivo: 'estado' };
      }

      await conn.query(
        "UPDATE asignaciones_turno SET estado = 'cancelado', cancelado_por = ?, cancelado_at = NOW() WHERE id = ?",
        [gestorId, id]
      );
      await conn.query(
        'UPDATE oferta_puestos SET plazas_cubiertas = GREATEST(0, plazas_cubiertas - 1) WHERE id = ?',
        [asig.puesto_id]
      );

      await conn.commit();
      return { ok: true };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  /**
   * El propio trabajador cancela su asignación confirmada. Igual que cancelar()
   * (libera la plaza), pero si faltan menos de HORAS_CANCELACION_SIN_PENALIZACION
   * para el inicio del turno inserta una calificación automática baja
   * (calificado_por NULL = sistema) y recalcula el ranking, todo atómico.
   * @returns {Promise<{ok:boolean, motivo?:string, penalizado?:boolean, trabajador_id?:number}>}
   */
  async cancelarPorTrabajador(empresaId, id, usuarioId) {
    return enTransaccion(async (conn) => {
      const [[asig]] = await conn.query(
        'SELECT * FROM asignaciones_turno WHERE id = ? AND empresa_id = ? FOR UPDATE',
        [id, empresaId]
      );
      if (!asig) return { ok: false, motivo: 'no_existe' };
      if (asig.estado !== 'confirmado') return { ok: false, motivo: 'estado' };

      const [[oferta]] = await conn.query(
        'SELECT fecha, hora_inicio FROM ofertas_turno WHERE id = ? AND empresa_id = ?',
        [asig.oferta_id, empresaId]
      );
      // dateStrings: true → ambos son strings en hora Colombia; comparar texto basta.
      const limite = ahoraColombiaSQL(HORAS_CANCELACION_SIN_PENALIZACION * 3_600_000);
      const penalizado = `${oferta.fecha} ${oferta.hora_inicio}` < limite;

      await conn.query(
        "UPDATE asignaciones_turno SET estado = 'cancelado', cancelado_por = ?, cancelado_at = NOW() WHERE id = ?",
        [usuarioId, id]
      );
      await conn.query(
        'UPDATE oferta_puestos SET plazas_cubiertas = GREATEST(0, plazas_cubiertas - 1) WHERE id = ?',
        [asig.puesto_id]
      );

      if (penalizado) {
        await conn.query(
          `INSERT INTO calificaciones_turno
             (empresa_id, asignacion_id, trabajador_id, calificacion, comentario, calificado_por)
           VALUES (?, ?, ?, ?, ?, NULL)`,
          [empresaId, id, asig.trabajador_id, CALIFICACION_CANCELACION_TARDIA,
           `Canceló con menos de ${HORAS_CANCELACION_SIN_PENALIZACION} h de anticipación`]
        );
        await RankingModel.recalcular(conn, empresaId, asig.trabajador_id);
      }

      return { ok: true, penalizado, trabajador_id: asig.trabajador_id, oferta_id: asig.oferta_id };
    });
  },

  /**
   * Rechaza una postulación pendiente (pendiente → cancelado).
   * No requiere transacción: plazas_cubiertas no fue incrementado aún.
   * @returns {Promise<{ok:boolean, motivo?:string}>}
   */
  async rechazar(empresaId, id, gestorId) {
    const [[asig]] = await pool.query(
      'SELECT estado FROM asignaciones_turno WHERE id = ? AND empresa_id = ? LIMIT 1',
      [id, empresaId]
    );
    if (!asig) return { ok: false, motivo: 'no_existe' };
    if (asig.estado !== 'pendiente') return { ok: false, motivo: 'estado' };

    await pool.query(
      "UPDATE asignaciones_turno SET estado = 'cancelado', rechazado_por = ?, rechazado_at = NOW() WHERE id = ? AND empresa_id = ?",
      [gestorId, id, empresaId]
    );
    return { ok: true };
  },

  /**
   * Registra una calificación de la asignación y recomputa el ranking del
   * trabajador. Lanza ER_DUP_ENTRY si la asignación ya tenía calificación.
   * calificadoPor = null → calificación automática del sistema (ej. no_presentado).
   */
  async calificar(empresaId, asignacionId, { trabajadorId, calificacion, comentario, calificadoPor }) {
    return enTransaccion(async (conn) => {
      await conn.query(
        `INSERT INTO calificaciones_turno
           (empresa_id, asignacion_id, trabajador_id, calificacion, comentario, calificado_por)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [empresaId, asignacionId, trabajadorId, calificacion, comentario ?? null, calificadoPor ?? null]
      );
      const resultado = await RankingModel.recalcular(conn, empresaId, trabajadorId);
      return resultado;
    });
  },

  /**
   * Marca una asignación como no_presentado, devuelve la plaza al puesto
   * e inserta automáticamente una calificación de 0 estrellas.
   * Todo atómico en una transacción.
   * @returns {Promise<{ok:boolean, motivo?:string, trabajador_id?:number}>}
   */
  async marcarNoPresentado(empresaId, id) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      const [[asig]] = await conn.query(
        'SELECT * FROM asignaciones_turno WHERE id = ? AND empresa_id = ? FOR UPDATE',
        [id, empresaId]
      );
      if (!asig) {
        await conn.rollback();
        return { ok: false, motivo: 'no_existe' };
      }
      if (!['confirmado', 'en_progreso'].includes(asig.estado)) {
        await conn.rollback();
        return { ok: false, motivo: 'estado' };
      }

      await conn.query(
        "UPDATE asignaciones_turno SET estado = 'no_presentado' WHERE id = ?",
        [id]
      );

      // Devolver la plaza al puesto (igual que cancelar).
      await conn.query(
        'UPDATE oferta_puestos SET plazas_cubiertas = GREATEST(0, plazas_cubiertas - 1) WHERE id = ?',
        [asig.puesto_id]
      );

      // Insertar 0-star solo si la asignación aún no tiene calificación.
      const [[ya]] = await conn.query(
        'SELECT id FROM calificaciones_turno WHERE asignacion_id = ? LIMIT 1',
        [id]
      );
      if (!ya) {
        await conn.query(
          `INSERT INTO calificaciones_turno
             (empresa_id, asignacion_id, trabajador_id, calificacion, calificado_por)
           VALUES (?, ?, ?, 0, NULL)`,
          [empresaId, id, asig.trabajador_id]
        );
        await RankingModel.recalcular(conn, empresaId, asig.trabajador_id);
      }

      await conn.commit();
      return { ok: true, trabajador_id: asig.trabajador_id, oferta_id: asig.oferta_id };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  /**
   * Oferta editada (fecha/hora/lugar) con esta asignación 'confirmado':
   * pasa a 'por_reconfirmar' y libera la plaza — deja de contar como cubierta
   * hasta que el trabajador reconfirme o decline (ver
   * AsignacionesService.reconfirmar). Llamada desde OfertasService.actualizar.
   * @returns {Promise<{ok:boolean, motivo?:string}>}
   */
  async marcarPorReconfirmar(empresaId, id) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      const [[asig]] = await conn.query(
        'SELECT * FROM asignaciones_turno WHERE id = ? AND empresa_id = ? FOR UPDATE',
        [id, empresaId]
      );
      if (!asig) {
        await conn.rollback();
        return { ok: false, motivo: 'no_existe' };
      }
      if (asig.estado !== 'confirmado') {
        await conn.rollback();
        return { ok: false, motivo: 'estado' };
      }

      await conn.query(
        "UPDATE asignaciones_turno SET estado = 'por_reconfirmar' WHERE id = ?",
        [id]
      );
      await conn.query(
        'UPDATE oferta_puestos SET plazas_cubiertas = GREATEST(0, plazas_cubiertas - 1) WHERE id = ?',
        [asig.puesto_id]
      );

      await conn.commit();
      return { ok: true };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  /**
   * El trabajador declina una asignación 'por_reconfirmar' (no puede con el
   * nuevo horario/lugar). No toca plazas_cubiertas: ya se liberó al entrar
   * en 'por_reconfirmar' (marcarPorReconfirmar) — descontarla de nuevo acá
   * dejaría el contador negativo/desfasado.
   * @returns {Promise<{ok:boolean, motivo?:string, trabajador_id?:number, oferta_id?:number}>}
   */
  async declinarReconfirmacion(empresaId, id) {
    const [[asig]] = await pool.query(
      'SELECT trabajador_id, oferta_id FROM asignaciones_turno WHERE id = ? AND empresa_id = ? LIMIT 1',
      [id, empresaId]
    );
    if (!asig) return { ok: false, motivo: 'no_existe' };

    // UPDATE...WHERE estado = 'por_reconfirmar' en vez de SELECT-then-UPDATE:
    // atómico ante un doble tap/retry — solo una de dos llamadas concurrentes
    // gana la fila (affectedRows = 0 en la otra), evitando notificar dos veces
    // a los gestores por una sola declinación (mismo criterio que
    // registrarIngreso/registrarEgreso en asignaciones.marcaje.model.js).
    const [res] = await pool.query(
      "UPDATE asignaciones_turno SET estado = 'cancelado' WHERE id = ? AND empresa_id = ? AND estado = 'por_reconfirmar'",
      [id, empresaId]
    );
    if (res.affectedRows === 0) return { ok: false, motivo: 'estado' };

    return { ok: true, trabajador_id: asig.trabajador_id, oferta_id: asig.oferta_id };
  },

  /**
   * El trabajador AUTORIZA la propuesta de compensación: recién ahora el turno pasa a 'fallido' y su pago
   * pasa a ser la compensación propuesta + el bono ya otorgado (el pago extra deja de contar). Conserva las
   * horas y la salida reales. Atómico: solo actúa si sigue 'completado' con la propuesta pendiente.
   * @returns {Promise<boolean>} true si esta llamada la aplicó.
   */
  async autorizarCompensacion(empresaId, id) {
    const ahora = ahoraColombiaSQL();
    const [res] = await pool.query(
      `UPDATE asignaciones_turno
       SET estado = 'fallido', pago_extra = 0, pago_total = compensacion_propuesta + bono_monto,
           fallido_por = compensacion_propuesta_por, fallido_at = ?,
           compensacion_decision = 'autorizada', compensacion_decision_at = ?
       WHERE id = ? AND empresa_id = ? AND estado = 'completado' AND compensacion_decision = 'pendiente'`,
      [ahora, ahora, id, empresaId]
    );
    return res.affectedRows > 0;
  },

  /**
   * Propuestas de compensación que siguen sin respuesta del trabajador desde antes de `limiteSQL` y de las que aún
   * no se le avisó al gestor (compensacion_alerta_at IS NULL).
   */
  async listarCompensacionesSinResponder(limiteSQL) {
    const [filas] = await pool.query(
      `SELECT a.id, a.empresa_id, a.oferta_id, a.compensacion_propuesta_at,
              t.nombre AS trabajador_nombre, t.apellido AS trabajador_apellido, o.titulo AS oferta_titulo
       FROM asignaciones_turno a
       JOIN trabajadores t ON t.id = a.trabajador_id
       JOIN ofertas_turno o ON o.id = a.oferta_id
       WHERE a.estado = 'completado' AND a.compensacion_decision = 'pendiente'
         AND a.compensacion_alerta_at IS NULL AND a.compensacion_propuesta_at <= ?`,
      [limiteSQL]
    );
    return filas;
  },

  /**
   * Reclama el aviso de una propuesta sin respuesta: atómico (solo una de dos instancias del worker lo gana) y solo
   * si sigue pendiente. @returns {Promise<boolean>} true si esta llamada es la que debe avisar.
   */
  async reclamarAlertaCompensacion(id) {
    const [res] = await pool.query(
      `UPDATE asignaciones_turno SET compensacion_alerta_at = ?
       WHERE id = ? AND compensacion_alerta_at IS NULL AND compensacion_decision = 'pendiente'`,
      [ahoraColombiaSQL(), id]
    );
    return res.affectedRows > 0;
  },

  /**
   * El trabajador NO autoriza: el turno sigue 'completado' y se le paga según su contrato.
   * @returns {Promise<boolean>} true si esta llamada la registró.
   */
  async rechazarCompensacion(empresaId, id) {
    const [res] = await pool.query(
      `UPDATE asignaciones_turno SET compensacion_decision = 'rechazada', compensacion_decision_at = ?
       WHERE id = ? AND empresa_id = ? AND estado = 'completado' AND compensacion_decision = 'pendiente'`,
      [ahoraColombiaSQL(), id, empresaId]
    );
    return res.affectedRows > 0;
  },

  /**
   * El trabajador da por enterado un turno fallido. Idempotente: si ya lo aceptó conserva
   * la primera fecha (WHERE fallido_aceptado_at IS NULL). Solo sobre asignaciones 'fallido'.
   * @returns {Promise<boolean>} true si esta llamada fue la que lo aceptó.
   */
  async aceptarFallido(empresaId, id) {
    const [res] = await pool.query(
      "UPDATE asignaciones_turno SET fallido_aceptado_at = ? WHERE id = ? AND empresa_id = ? AND estado = 'fallido' AND fallido_aceptado_at IS NULL",
      [ahoraColombiaSQL(), id, empresaId]
    );
    return res.affectedRows > 0;
  },

  /**
   * Asignación directa: crea la asignación en estado 'confirmado' sin postulación previa.
   * Hace las mismas validaciones atómicas que `confirmar` (plazas, traslape, duplicados).
   * @returns {Promise<{ok:boolean, asignacionId?:number, motivo?:string}>}
   */
  async asignarDirecto(empresaId, ofertaId, puestoId, trabajadorId) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      const [[oferta]] = await conn.query(
        'SELECT * FROM ofertas_turno WHERE id = ? AND empresa_id = ? FOR UPDATE',
        [ofertaId, empresaId]
      );
      if (!oferta || !['abierta', 'publicada'].includes(oferta.estado)) {
        await conn.rollback();
        return { ok: false, motivo: 'oferta' };
      }

      const [[puesto]] = await conn.query(
        'SELECT * FROM oferta_puestos WHERE id = ? AND oferta_id = ? FOR UPDATE',
        [puestoId, ofertaId]
      );
      if (!puesto) {
        await conn.rollback();
        return { ok: false, motivo: 'puesto' };
      }
      if (puesto.plazas_cubiertas >= puesto.plazas) {
        await conn.rollback();
        return { ok: false, motivo: 'lleno' };
      }

      // El gestor elige a la persona, pero no al cargo: exigir certificación
      // también aquí, igual que en la postulación (ver ofertas.postulacion.service.js)
      // — si no, asignarDirecto era la puerta de atrás para saltarse el cargo.
      const [[vinculo]] = await conn.query(
        'SELECT id FROM trabajador_empresa WHERE trabajador_id = ? AND empresa_id = ? LIMIT 1',
        [trabajadorId, empresaId]
      );
      const [[certificado]] = vinculo
        ? await conn.query(
            'SELECT id FROM trabajador_cargos WHERE trabajador_empresa_id = ? AND cargo_id = ? LIMIT 1',
            [vinculo.id, puesto.cargo_id]
          )
        : [[]];
      if (!certificado) {
        await conn.rollback();
        return { ok: false, motivo: 'cargo' };
      }

      const finNuevo = oferta.hora_fin_estimada ?? '23:59:59';
      const [[traslape]] = await conn.query(
        `SELECT a.id FROM asignaciones_turno a
         JOIN ofertas_turno o ON o.id = a.oferta_id
         WHERE a.trabajador_id = ?
           AND a.estado IN ('confirmado', 'en_progreso')
           AND o.inicio_ts < TIMESTAMP(DATE_ADD(?, INTERVAL ? DAY), ?)
           AND o.fin_ts > TIMESTAMP(?, ?)
         LIMIT 1`,
        [trabajadorId, oferta.fecha, oferta.fin_dia_siguiente ? 1 : 0, finNuevo, oferta.fecha, oferta.hora_inicio]
      );
      if (traslape) {
        await conn.rollback();
        return { ok: false, motivo: 'traslape' };
      }

      const [[existente]] = await conn.query(
        `SELECT id FROM asignaciones_turno
         WHERE puesto_id = ? AND trabajador_id = ? AND estado NOT IN ('cancelado')
         LIMIT 1`,
        [puestoId, trabajadorId]
      );
      if (existente) {
        await conn.rollback();
        return { ok: false, motivo: 'duplicado' };
      }

      const [res] = await conn.query(
        `INSERT INTO asignaciones_turno (empresa_id, oferta_id, puesto_id, trabajador_id, estado)
         VALUES (?, ?, ?, ?, 'confirmado')`,
        [empresaId, ofertaId, puestoId, trabajadorId]
      );
      const asignacionId = res.insertId;

      await conn.query(
        'UPDATE oferta_puestos SET plazas_cubiertas = plazas_cubiertas + 1 WHERE id = ?',
        [puestoId]
      );

      const [[empresaContrato]] = await conn.query(
        'SELECT tipo_contrato FROM empresas WHERE id = ?', [empresaId]
      );
      await ContratosModel.crear(
        empresaId,
        {
          asignacionId,
          anio: String(oferta.fecha).slice(0, 4),
          fecha: oferta.fecha,
          descripcionLabor: oferta.descripcion || oferta.titulo,
          valorDia: puesto.tarifa_dia,
          tipoContrato: (empresaContrato?.tipo_contrato || 'laboral').toUpperCase(),
        },
        conn
      );

      await conn.commit();
      return { ok: true, asignacionId };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },
};
