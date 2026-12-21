/**
 * Postularse dos veces al mismo puesto a la vez (el móvil reintenta tras un timeout mientras el primer intento
 * sigue corriendo) debe dejar UNA sola postulación: la segunda recibe 409. Contra MySQL real, porque el fallo
 * es de concurrencia y un mock no lo reproduce. Sin UNIQUE en la tabla (migración 127), lo garantiza el candado.
 * Se salta si no hay base: corre en CI (job "MySQL") o con RUN_DB_TESTS=1 y DB_* en el entorno.
 */
const corre = process.env.RUN_DB_TESTS === '1';
const d = corre ? describe : describe.skip;

d('postulación duplicada concurrente (MySQL real)', () => {
  let pool, AsignacionesModel, empresaId, trabajadorId, ofertaId, puestoId;

  const cuenta = async () => (await pool.query(
    "SELECT COUNT(*) AS n FROM asignaciones_turno WHERE puesto_id = ? AND trabajador_id = ? AND estado != 'cancelado'",
    [puestoId, trabajadorId]))[0][0].n;

  beforeAll(async () => {
    ({ pool } = require('../../config/database'));
    AsignacionesModel = require('../../modules/turnos/asignaciones/asignaciones.model');
    const marca = Date.now();
    empresaId = (await pool.query("INSERT INTO empresas (nombre, slug, plan) VALUES ('Test dup', ?, 'basico')", [`t-dup-${marca}`]))[0].insertId;
    const usuarioId = (await pool.query(
      "INSERT INTO usuarios (empresa_id, nombre, email, password_hash, rol) VALUES (?, 'Ana', ?, 'x', 'trabajador_turnos')", [empresaId, `t-dup-${marca}@test.local`]))[0].insertId;
    trabajadorId = (await pool.query(
      "INSERT INTO trabajadores (empresa_id, usuario_id, nombre, apellido, tipo, activo) VALUES (?, ?, 'Ana', 'Test', 'turnos', 1)", [empresaId, usuarioId]))[0].insertId;
    ofertaId = (await pool.query(
      `INSERT INTO ofertas_turno (empresa_id, titulo, fecha, hora_inicio, hora_fin_estimada, estado, visibilidad)
       VALUES (?, 'Evento', '2030-01-05', '08:00:00', '17:00:00', 'publicada', 'abierta')`, [empresaId]))[0].insertId;
    const [[cargo]] = await pool.query('SELECT id FROM cargos WHERE empresa_id IS NULL LIMIT 1');
    puestoId = (await pool.query('INSERT INTO oferta_puestos (oferta_id, cargo_id, plazas, tarifa_dia) VALUES (?, ?, 5, 50000)', [ofertaId, cargo.id]))[0].insertId;
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query('DELETE FROM asignaciones_turno WHERE empresa_id = ?', [empresaId]);
    await pool.query('DELETE FROM oferta_puestos WHERE oferta_id = ?', [ofertaId]);
    await pool.query('DELETE FROM ofertas_turno WHERE empresa_id = ?', [empresaId]);
    await pool.query('DELETE FROM trabajadores WHERE empresa_id = ?', [empresaId]);
    await pool.query('DELETE FROM usuarios WHERE empresa_id = ?', [empresaId]);
    await pool.query('DELETE FROM empresas WHERE id = ?', [empresaId]);
    await pool.end();
  });

  test('cinco intentos simultáneos dejan una sola postulación y cuatro 409', async () => {
    const intentos = await Promise.allSettled(
      Array.from({ length: 5 }, () => AsignacionesModel.crear(empresaId, ofertaId, puestoId, trabajadorId)));
    expect(intentos.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const fallos = intentos.filter((r) => r.status === 'rejected');
    expect(fallos).toHaveLength(4);
    fallos.forEach((f) => { expect(f.reason.statusCode).toBe(409); expect(f.reason.codigo).toBe('YA_POSTULADO'); });
    expect(await cuenta()).toBe(1);
  });

  test('tras cancelar sí puede repostularse (la regla de la migración 127 se conserva)', async () => {
    await pool.query("UPDATE asignaciones_turno SET estado = 'cancelado' WHERE puesto_id = ? AND trabajador_id = ?", [puestoId, trabajadorId]);
    await AsignacionesModel.crear(empresaId, ofertaId, puestoId, trabajadorId);
    expect(await cuenta()).toBe(1);
  });
});
