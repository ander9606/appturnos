'use strict';

const crypto = require('crypto');
const { pool } = require('../../config/database');
const { DIAS_GRACIA_SUSCRIPCION } = require('../../config/constants');

// Días respecto al vencimiento en que se avisa: antes, el día, durante la gracia y al terminar (sin repetir).
const DIAS_AVISO_SUSCRIPCION = [...new Set([7, 3, 1, 0, -1, -DIAS_GRACIA_SUSCRIPCION])];
const { ahoraColombiaSQL } = require('../../utils/fechaColombia');
const { cifrar, descifrar } = require('../../utils/firmaCrypto');

const hashFirma = (v) => (v ? crypto.createHash('sha256').update(v).digest('hex') : null);

// Ventana de referencia para "actividad reciente" del directorio — se mide
// sobre created_at (cuándo se publicó la oferta), no la fecha del turno:
// una oferta publicada hoy para dentro de 2 meses no debe contarse como
// actividad futura y distorsionar el promedio semanal. 12 semanas alcanza
// para reflejar el ritmo actual sin diluirlo con historial viejo.
const DIAS_VENTANA_ACTIVIDAD = 84;
const SEMANAS_VENTANA_ACTIVIDAD = DIAS_VENTANA_ACTIVIDAD / 7;

const COLUMNAS_PUBLICAS = `id, nombre, slug, ciudad, plan, actividad,
  logo_url, descripcion, acepta_postulaciones, created_at`;

const COLUMNAS_ADMIN = `id, nombre, slug, nit, representante_nombre, representante_cedula, firma_representante_b64,
  ciudad, plan, actividad,
  logo_url, descripcion, telefono, email_empresa, direccion, acepta_postulaciones,
  tipo_liquidacion, tipo_contrato, sumar_nocturnas_festivo, regla_domingo_habitual, vacaciones_sabado_habil,
  usa_grupos_turno, etiqueta_grupo, created_at`;

const EmpresasModel = {
  /**
   * Empresas con suscripción propia (no logiq360) que vencen en 7, 3 o 0 días, o vencieron hace 3, con el email de su
   * admin_empresa: [{ id, nombre, plan, suscripcion_vigente_hasta, dias_restantes, email, admin_nombre }]. Máximo 100.
   */
  /**
   * Empresas con aviso de renovación hoy, cada una con `destinatarios`: todos sus gestores activos
   * con correo (admin_empresa, jefe_turnos, jefe_nomina y nomina), no solo el admin.
   */
  async listarConRenovacionPendiente() {
    const [empresas] = await pool.query(
      `SELECT e.id, e.nombre, e.plan, e.suscripcion_vigente_hasta,
              DATEDIFF(e.suscripcion_vigente_hasta, CURDATE()) AS dias_restantes
         FROM empresas e
        WHERE e.activo = 1
          AND e.suscripcion_origen != 'logiq360'
          AND e.suscripcion_vigente_hasta IS NOT NULL
          AND e.suscripcion_cancelada_at IS NULL
          AND DATEDIFF(e.suscripcion_vigente_hasta, CURDATE()) IN (${DIAS_AVISO_SUSCRIPCION.join(', ')})
        LIMIT 100`
    );
    if (empresas.length === 0) return empresas;

    const [gestores] = await pool.query(
      `SELECT empresa_id, email, nombre FROM usuarios
        WHERE empresa_id IN (?) AND rol IN ('admin_empresa','jefe_turnos','jefe_nomina','nomina')
          AND activo = 1 AND email IS NOT NULL AND email != ''`,
      [empresas.map((e) => e.id)]
    );
    return empresas.map((e) => ({ ...e, destinatarios: gestores.filter((g) => g.empresa_id === e.id) }));
  },

  async listarDirectorio({ busqueda, ciudad, limit, offset }) {
    const where = ['activo = 1', 'acepta_postulaciones = 1'];
    const params = [];
    if (busqueda) {
      where.push('(nombre LIKE ? OR slug LIKE ?)');
      params.push(`%${busqueda}%`, `%${busqueda}%`);
    }
    if (ciudad) {
      // LIKE, no "=" — el campo ciudad es texto libre (mi-empresa.tsx), así que
      // "Bogotá D.C." o "bogota" no calzaban con el chip fijo "Bogotá" y la
      // empresa quedaba invisible en el directorio para ese filtro. Además
      // empresas.ciudad es un solo valor autoreportado: una empresa con sede
      // en una ciudad puede publicar turnos en otra, así que también se
      // busca en la ciudad geocodificada de sus ofertas recientes (ver
      // ofertas.gestion.service.js geocodificarCiudadOferta).
      where.push(`(
        ciudad LIKE ?
        OR EXISTS (
          SELECT 1 FROM ofertas_turno o
          WHERE o.empresa_id = empresas.id AND o.ciudad LIKE ?
            AND o.created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
        )
      )`);
      params.push(`%${ciudad}%`, `%${ciudad}%`, DIAS_VENTANA_ACTIVIDAD);
    }
    const whereSql = where.join(' AND ');
    const [filas] = await pool.query(
      `SELECT ${COLUMNAS_PUBLICAS} FROM empresas WHERE ${whereSql} ORDER BY nombre LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
    const [[{ total }]] = await pool.query(
      `SELECT COUNT(*) AS total FROM empresas WHERE ${whereSql}`,
      params
    );

    // Cargos visibles en el directorio — solo informativo, para que el
    // trabajador sepa qué roles tiene la empresa antes de solicitar vínculo.
    // La empresa sigue eligiendo qué cargo(s) asignarle al aprobar (solicitudes.tsx).
    const empresaIds = filas.map((f) => f.id);
    if (empresaIds.length > 0) {
      const [cargoFilas] = await pool.query(
        `SELECT id, nombre, empresa_id FROM cargos
         WHERE activo = 1 AND (empresa_id IS NULL OR empresa_id IN (?))
         ORDER BY nombre`,
        [empresaIds]
      );
      const sistema = cargoFilas.filter((c) => c.empresa_id === null).map(({ id, nombre }) => ({ id, nombre }));
      const porEmpresa = new Map();
      for (const c of cargoFilas) {
        if (c.empresa_id === null) continue;
        if (!porEmpresa.has(c.empresa_id)) porEmpresa.set(c.empresa_id, []);
        porEmpresa.get(c.empresa_id).push({ id: c.id, nombre: c.nombre });
      }
      for (const f of filas) {
        f.cargos = [...sistema, ...(porEmpresa.get(f.id) ?? [])].sort((a, b) => a.nombre.localeCompare(b.nombre));
      }

      // Actividad reciente — cuántos turnos suele publicar por semana, cuánto
      // suele pagar por turno y qué cargos pide más seguido. Solo ofertas
      // abiertas al pool y no dirigidas a alguien puntual ni canceladas: es
      // lo que un candidato nuevo realmente podría llegar a tomar.
      const condicion = `
        o.empresa_id IN (?) AND o.created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
        AND o.estado != 'cancelada' AND o.visibilidad = 'abierta'
        AND o.para_quien IN ('turnos', 'ambos')`;

      const [actividadFilas] = await pool.query(
        `SELECT o.empresa_id, COUNT(DISTINCT o.id) AS total_turnos, AVG(op.tarifa_dia) AS pago_promedio
         FROM ofertas_turno o
         JOIN oferta_puestos op ON op.oferta_id = o.id
         WHERE ${condicion}
         GROUP BY o.empresa_id`,
        [empresaIds, DIAS_VENTANA_ACTIVIDAD]
      );
      const actividadPorEmpresa = new Map(actividadFilas.map((f) => [f.empresa_id, f]));

      const [cargoFrecFilas] = await pool.query(
        `SELECT o.empresa_id, c.id, c.nombre, COUNT(*) AS veces
         FROM ofertas_turno o
         JOIN oferta_puestos op ON op.oferta_id = o.id
         JOIN cargos c ON c.id = op.cargo_id
         WHERE ${condicion}
         GROUP BY o.empresa_id, c.id, c.nombre
         ORDER BY o.empresa_id, veces DESC`,
        [empresaIds, DIAS_VENTANA_ACTIVIDAD]
      );
      const frecuentesPorEmpresa = new Map();
      for (const f of cargoFrecFilas) {
        if (!frecuentesPorEmpresa.has(f.empresa_id)) frecuentesPorEmpresa.set(f.empresa_id, []);
        const lista = frecuentesPorEmpresa.get(f.empresa_id);
        if (lista.length < 5) lista.push({ id: f.id, nombre: f.nombre, veces: Number(f.veces) });
      }

      for (const f of filas) {
        const actividad = actividadPorEmpresa.get(f.id);
        f.turnos_promedio_semana = actividad ? Number((actividad.total_turnos / SEMANAS_VENTANA_ACTIVIDAD).toFixed(1)) : null;
        f.pago_promedio = actividad?.pago_promedio != null ? Number(actividad.pago_promedio) : null;
        f.cargos_frecuentes = frecuentesPorEmpresa.get(f.id) ?? [];
      }
    }

    // Ciudades que SÍ hay en el directorio, sin aplicar los filtros de la consulta: así los chips de la app
    // no ofrecen ciudades vacías y no cambian al filtrar.
    // ponytail: valores literales de un campo de texto libre ("Bogotá" y "Bogotá D.C." salen como dos) —
    // upgrade path: catálogo de ciudades o normalizar al guardar.
    const [ciudadFilas] = await pool.query(
      `SELECT DISTINCT TRIM(ciudad) AS ciudad FROM empresas
        WHERE activo = 1 AND acepta_postulaciones = 1 AND ciudad IS NOT NULL AND TRIM(ciudad) != ''
        ORDER BY ciudad`
    );

    return { data: filas, total, ciudades: ciudadFilas.map((c) => c.ciudad) };
  },

  async obtenerDetalle(empresaId) {
    const [filas] = await pool.query(
      `SELECT ${COLUMNAS_PUBLICAS} FROM empresas WHERE id = ? AND activo = 1 LIMIT 1`,
      [empresaId]
    );
    return filas[0] || null;
  },

  async obtenerParaAdmin(empresaId) {
    const [filas] = await pool.query(
      `SELECT ${COLUMNAS_ADMIN} FROM empresas WHERE id = ? AND activo = 1 LIMIT 1`,
      [empresaId]
    );
    const fila = filas[0];
    if (fila) fila.firma_representante_b64 = descifrar(fila.firma_representante_b64);
    return fila || null;
  },

  /**
   * firma_representante_b64 queda fuera de esta allowlist a propósito: solo se
   * escribe cifrada y con auditoría, vía actualizarFirmaConAuditoria.
   */
  async actualizarPorAdmin(empresaId, datos) {
    const CAMPOS = ['nombre', 'nit', 'representante_nombre', 'representante_cedula', 'ciudad', 'descripcion', 'actividad', 'logo_url', 'telefono', 'email_empresa', 'direccion', 'acepta_postulaciones', 'tipo_liquidacion', 'tipo_contrato', 'sumar_nocturnas_festivo', 'regla_domingo_habitual', 'vacaciones_sabado_habil', 'usa_grupos_turno', 'etiqueta_grupo'];
    const sets = [];
    const params = [];
    for (const campo of CAMPOS) {
      if (datos[campo] !== undefined) {
        sets.push(`${campo} = ?`);
        params.push(datos[campo]);
      }
    }
    if (sets.length === 0) return 0;
    params.push(empresaId);
    const [res] = await pool.query(
      `UPDATE empresas SET ${sets.join(', ')} WHERE id = ? AND activo = 1`,
      params
    );
    return res.affectedRows;
  },

  /**
   * Cambia la firma del representante legal en una sola transacción: se
   * guarda cifrada (empresaId, SELECT...FOR UPDATE evita una carrera con otra
   * escritura simultánea) y se deja un registro de auditoría con un hash de
   * antes/después — nunca la firma en claro — para poder detectar un cambio
   * sin tener que exponer el valor. firmaB64 vacío/null = quitar la firma.
   */
  async actualizarFirmaConAuditoria(empresaId, firmaB64, auditoria) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [[actual]] = await conn.query(
        'SELECT firma_representante_b64 FROM empresas WHERE id = ? AND activo = 1 FOR UPDATE',
        [empresaId]
      );
      if (!actual) {
        await conn.rollback();
        return null;
      }

      const valorAnterior = descifrar(actual.firma_representante_b64) || null;
      const valorNuevo = firmaB64 || null;
      if (valorAnterior === valorNuevo) {
        await conn.commit();
        return { cambio: false };
      }

      const hashAnterior = hashFirma(valorAnterior);
      const hashNueva = hashFirma(valorNuevo);
      const accion = !hashAnterior ? 'creada' : !hashNueva ? 'eliminada' : 'actualizada';

      await conn.query(
        'UPDATE empresas SET firma_representante_b64 = ? WHERE id = ? AND activo = 1',
        [cifrar(valorNuevo), empresaId]
      );
      await conn.query(
        `INSERT INTO empresas_firma_auditoria
           (empresa_id, accion, hash_anterior, hash_nueva, usuario_id, usuario_nombre, usuario_rol, ip)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [empresaId, accion, hashAnterior, hashNueva, auditoria.usuario_id, auditoria.usuario_nombre, auditoria.usuario_rol, auditoria.ip ?? null]
      );
      await conn.commit();
      return { cambio: true, accion };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  /** Historial de auditoría de la firma del representante — solo admin_empresa (ver routes). */
  async listarHistorialFirma(empresaId) {
    const [filas] = await pool.query(
      `SELECT id, accion, usuario_nombre, usuario_rol, ip, created_at
       FROM empresas_firma_auditoria
       WHERE empresa_id = ?
       ORDER BY created_at DESC, id DESC`,
      [empresaId]
    );
    return filas;
  },

  async obtenerTipoContrato(empresaId) {
    const [filas] = await pool.query(
      'SELECT tipo_contrato FROM empresas WHERE id = ? AND activo = 1 LIMIT 1',
      [empresaId]
    );
    return filas[0]?.tipo_contrato || 'laboral';
  },

  /** Guarda quién confirmó el aviso al pasar a 'sin recargos' y cuándo (evidencia para Zaturno). */
  async registrarAvisoRecargos(empresaId, usuarioId) {
    await pool.query(
      'UPDATE empresas SET aviso_recargos_aceptado_por = ?, aviso_recargos_aceptado_at = ? WHERE id = ?',
      [usuarioId, ahoraColombiaSQL(), empresaId]
    );
  },

  /** { suscripcion_vigente_hasta } de la empresa activa (NULL = acceso indefinido); undefined si no existe o está inactiva. */
  async obtenerVigenciaSuscripcion(empresaId) {
    const [[empresa]] = await pool.query(
      'SELECT suscripcion_vigente_hasta FROM empresas WHERE id = ? AND activo = 1 LIMIT 1',
      [empresaId]
    );
    return empresa;
  },

  /**
   * Opciones de grupos de turnos de la empresa (la enciende su admin_empresa). Sin empresa
   * (trabajador multi-empresa sin empresa activa) o inexistente: apagado y sin etiqueta.
   */
  async opcionesGruposTurno(empresaId) {
    const [[empresa]] = await pool.query(
      'SELECT usa_grupos_turno, etiqueta_grupo FROM empresas WHERE id = ? AND activo = 1 LIMIT 1',
      [empresaId ?? 0]
    );
    return { usa_grupos_turno: Boolean(empresa?.usa_grupos_turno), etiqueta_grupo: empresa?.etiqueta_grupo ?? null };
  },

  /** ¿La empresa activa tiene encendida la función de grupos de turnos? */
  async usaGruposTurno(empresaId) {
    return (await this.opcionesGruposTurno(empresaId)).usa_grupos_turno;
  },

  /** Opciones de la empresa que cambian cómo se clasifica y se paga un día trabajado. */
  async obtenerConfigRecargos(empresaId) {
    const [filas] = await pool.query(
      'SELECT sumar_nocturnas_festivo, regla_domingo_habitual FROM empresas WHERE id = ? AND activo = 1 LIMIT 1',
      [empresaId]
    );
    return {
      sumarNocturnasFestivo: filas[0]?.sumar_nocturnas_festivo !== 0,
      reglaDomingoHabitual: filas[0]?.regla_domingo_habitual ?? 'ley',
    };
  },

  async obtenerParaPago(empresaId) {
    const [filas] = await pool.query(
      'SELECT id, nombre FROM empresas WHERE id = ? AND activo = 1 LIMIT 1',
      [empresaId]
    );
    return filas[0] || null;
  },

  async contarTrabajadoresActivos(empresaId) {
    const [[{ total }]] = await pool.query(
      'SELECT COUNT(*) AS total FROM trabajadores WHERE empresa_id = ? AND activo = 1',
      [empresaId]
    );
    return Number(total);
  },

  async obtenerEstadoSuscripcion(empresaId) {
    const [filas] = await pool.query(
      'SELECT plan, suscripcion_vigente_hasta, suscripcion_cancelada_at FROM empresas WHERE id = ? AND activo = 1 LIMIT 1',
      [empresaId]
    );
    return filas[0] || null;
  },

  /** No toca suscripcion_vigente_hasta — el acceso ya pagado sigue hasta esa fecha, solo deja de renovarse. */
  async cancelarSuscripcion(empresaId) {
    await pool.query('UPDATE empresas SET suscripcion_cancelada_at = NOW() WHERE id = ? AND activo = 1', [empresaId]);
  },

  async reactivarSuscripcion(empresaId) {
    await pool.query('UPDATE empresas SET suscripcion_cancelada_at = NULL WHERE id = ? AND activo = 1', [empresaId]);
  },

  async obtenerPorSlug(slug) {
    const [filas] = await pool.query(
      'SELECT id, nombre, slug, activo FROM empresas WHERE slug = ? LIMIT 1',
      [slug]
    );
    return filas[0] || null;
  },
};

module.exports = EmpresasModel;
