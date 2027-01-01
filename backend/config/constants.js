'use strict';

/**
 * Constantes globales de App Turnos.
 * Centraliza enums y valores de negocio para evitar strings mágicos.
 */

const ROLES = {
  SUPER_ADMIN: 'super_admin',
  ADMIN_EMPRESA: 'admin_empresa',
  JEFE_TURNOS: 'jefe_turnos',
  JEFE_NOMINA: 'jefe_nomina',
  NOMINA: 'nomina',
  TRABAJADOR_TURNOS: 'trabajador_turnos',
  TRABAJADOR_NOMINA: 'trabajador_nomina',
};

const ROLES_VALIDOS = Object.values(ROLES);

// Rol con el que se activa/resincroniza la cuenta de un trabajador según
// trabajadores.tipo. 'ambos' usa el rol de Turnos por defecto (track
// principal en campo). Única fuente de verdad — auth.service.js (activación)
// y trabajadores.service.js (edición por el gestor) deben usar esta misma
// tabla para que el rol de la cuenta nunca quede desincronizado del tipo.
const ROL_POR_TIPO = {
  nomina: ROLES.TRABAJADOR_NOMINA,
  turnos: ROLES.TRABAJADOR_TURNOS,
  ambos: ROLES.TRABAJADOR_TURNOS,
};

// Agrupaciones útiles para verificarRol
const GRUPOS_ROLES = {
  ADMINS: [ROLES.SUPER_ADMIN, ROLES.ADMIN_EMPRESA],
  JEFES: [ROLES.JEFE_TURNOS, ROLES.JEFE_NOMINA],
  TRACK_NOMINA: [ROLES.JEFE_NOMINA, ROLES.NOMINA, ROLES.TRABAJADOR_NOMINA],
  TRACK_TURNOS: [ROLES.JEFE_TURNOS, ROLES.TRABAJADOR_TURNOS],
};

const ESTADOS_OFERTA = ['borrador', 'abierta', 'publicada', 'en_proceso', 'cerrada', 'completada', 'cancelada'];

/**
 * Tope de ofertas activas (no canceladas/completadas) por empresa. Defensa de
 * negocio contra creación masiva por error o abuso — independiente del
 * rate-limit de la ruta, que solo frena el ritmo de peticiones.
 */
const MAX_OFERTAS_ACTIVAS_POR_EMPRESA = 500;

/**
 * Margen antes de asumir que una asignación 'confirmado'/'en_progreso' quedó
 * colgada porque nadie la va a resolver a mano (trabajador que nunca marcó
 * salida, oferta que nadie cerró). Usado por turnos.worker.js para el cierre
 * automático de ofertas vencidas y por OfertasService.completar() para
 * permitir forzar el cierre manual pasado ese plazo.
 */
const DIAS_GRACIA_ASIGNACIONES_COLGADAS = 2;

/**
 * Días que una empresa sigue operando después de vencida su suscripción. Pasado el plazo, las rutas de
 * gestión con verificarSuscripcion devuelven 402 (el marcaje de los trabajadores nunca se bloquea).
 */
const DIAS_GRACIA_SUSCRIPCION = 2;

/**
 * Horas antes de hora_inicio a partir de las cuales ya no se puede cambiar
 * fecha/hora_inicio/hora_fin_estimada/lugar de una oferta (ver
 * OfertasService.actualizar) — deja tiempo real para que el trabajador vea
 * la notificación de reconfirmación y reaccione antes de que el turno
 * empiece. Editar esos campos también está bloqueado sin importar la hora
 * si ya hay alguien en_progreso/completado en ese turno.
 */
const HORAS_CORTE_EDICION_OFERTA = 2;

/**
 * Compensación mínima de un turno fallido (fuerza mayor): la mitad de la tarifa_dia del
 * puesto, por trabajador. El gestor puede subirla, no bajarla de ahí. Se valida en
 * OfertasService.marcarFallida; se refleja en api-client (COMPENSACION_FALLIDO_MINIMA) y en
 * el modal web — mantenerlos iguales.
 */
const COMPENSACION_FALLIDO_MINIMA = 0.5;

/**
 * Interruptor de la cláusula UNDÉCIMA — FUERZA MAYOR del contrato diario. APAGADO por defecto: la cláusula está lista
 * pero oculta hasta que se revise en lo legal. Con CLAUSULA_FUERZA_MAYOR=1 en el entorno, los contratos que se CREEN
 * desde entonces la llevan (contratos_diarios.clausula_fuerza_mayor = 1); los creados antes no cambian, estén o no
 * firmados, y el PDF de uno que ya la lleva sigue mostrándola aunque después se apague (un contrato no se altera).
 */
const CLAUSULA_FUERZA_MAYOR_ACTIVA = process.env.CLAUSULA_FUERZA_MAYOR === '1';

/**
 * Horas que una propuesta de compensación puede quedar sin respuesta del trabajador antes de avisarle al gestor
 * (una sola vez). Mientras tanto el turno está en espera: no suma ni resta (ver asignaciones.liquidacion.model.js).
 */
const HORAS_ALERTA_COMPENSACION_SIN_RESPUESTA = 48;

// Fuente de verdad en TS: packages/api-client/src/turnos.ts → ESTADOS_ASIGNACION
// Si añades un estado aquí, actualiza también ese array, el ESTADO_CONFIG en
// apps/mobile/features/turnos/turnosUtils.ts, y todos los demás mapas listados
// en el comentario de EstadoAsignacion en packages/api-client/src/turnos.ts.
const ESTADOS_ASIGNACION = [
  'pendiente',
  'confirmado',
  'en_progreso',
  'completado',
  'no_presentado',
  'cancelado',
  'por_reconfirmar',
  'fallido',
];

const ESTADOS_PERIODO = ['abierto', 'cerrado', 'liquidado'];

// Recargos de ley laboral colombiana. El dominical/festivo cambia por fecha
// (ver RECARGO_FESTIVO_VIGENCIAS) — no está aquí.
// NOCTURNO_ADICIONAL es solo el recargo (35 %) sobre la hora ordinaria: a un
// asalariado la hora base ya se la cubre el sueldo, así que su hora nocturna
// ordinaria paga ×0.35; al de tarifa_hora se le paga base + recargo (×1.35)
// porque sus horas nocturnas no entran en horas_ordinarias.
const RECARGOS = {
  EXTRA_DIURNA: 1.25,
  EXTRA_NOCTURNA: 1.75,
  NOCTURNO_ADICIONAL: 0.35,
};

// Ley 2466 de 2025 (reforma laboral, sancionada 25-jun-2025). Tablas por
// vigencia, de la más reciente a la más antigua: aplica la primera cuya
// `desde` sea ≤ la fecha trabajada, así un período viejo se sigue liquidando
// con la regla de su época (ver vigenteEn() en laboralUtils.js).
//
// Art. 10 (modifica art. 160 CST): trabajo nocturno desde las 19:00, vigente
// 6 meses después de la sanción → 25-dic-2025. Antes: 21:00.
const HORA_INICIO_NOCTURNO_VIGENCIAS = [
  { desde: '2025-12-25', hora: 19 },
  { desde: '0000-01-01', hora: 21 },
];
// Art. 14 (modifica art. 179 CST): recargo dominical/festivo gradual —
// 80 % desde 1-jul-2025, 90 % desde 1-jul-2026, 100 % desde 1-jul-2027.
const RECARGO_FESTIVO_VIGENCIAS = [
  { desde: '2027-07-01', factor: 2.00 },
  { desde: '2026-07-01', factor: 1.90 },
  { desde: '2025-07-01', factor: 1.80 },
  { desde: '0000-01-01', factor: 1.75 },
];

// Jornada y horario nocturno
const JORNADA_ORDINARIA_HORAS = 8;        // referencia diaria (no usada para extras)
const JORNADA_SEMANAL_HORAS   = 42;       // umbral semanal ordinario → extra
const HORAS_EXTRA_MAX_SEMANA  = 12;       // límite legal de horas extra por semana
const HORA_FIN_NOCTURNO = 6; // 06:00 (inicio: HORA_INICIO_NOCTURNO_VIGENCIAS)

// Almuerzo: Art. 167 CST solo obliga descanso si la jornada continua supera
// 6h. Por defecto se asume que el trabajador lo tomó y se descuenta del
// cierre de jornada; `jornada_continua` (registros_diarios) permite marcar
// que NO lo tomó y omitir el descuento (ver calcularHoras en laboralUtils.js).
const JORNADA_CONTINUA_UMBRAL_HORAS = 6;
const DURACION_ALMUERZO_MIN = 60;

// Divisor para convertir el salario mensual en valor de la hora ordinaria:
// jornada de 42 h/semana (Ley 2101, desde 15-jul-2026) → 42 ÷ 6 días × 30 = 210.
// ponytail: valor único, no por fecha — no hay clientes con períodos
// anteriores (antes 240 = 30 × 8) — upgrade path: tabla *_VIGENCIAS.
const HORAS_MES_NOMINA = 210;

// Plazo (días corridos tras el domingo/festivo trabajado) dentro del cual el
// sistema debe ubicar automáticamente el descanso compensatorio (Art. 179
// CST: siguiente semana, ampliable hasta 4 semanas por acuerdo/política de
// la empresa). Si no hay día libre disponible dentro del plazo, el
// compensatorio queda 'pendiente' para asignación manual.
const COMPENSATORIO_PLAZO_DIAS = 28;

// ── Descuentos de ley (solo aplican a empresas.tipo_contrato = 'laboral') ──

// Salario mínimo mensual (SMMLV) y auxilio de transporte por vigencia, del más
// reciente al más antiguo: aplica la primera fila cuya `desde` sea <= la fecha
// (ver smmlvEn() en laboralUtils.js), así un período viejo se liquida con los
// valores de su época. CADA ENERO: agregar una fila arriba con los decretos del
// año y copiarla en packages/api-client/src/laboral.ts y
// apps/web/src/shared/laboral.ts (espejos).
// 2026: Decreto 1469 (SMMLV) y 1470 (auxilio) de 2025.
// ponytail: 2026 cubre también todo lo anterior (no hay clientes con períodos
// previos) — upgrade path: agregar las filas de años anteriores si hacen falta.
const SMMLV_VIGENCIAS = [
  { desde: '0000-01-01', smmlv: 1750905, auxilio: 249095 },
];

// A cargo del trabajador (se descuentan de su pago). ARL y caja de
// compensación NO se incluyen: en Colombia corren 100% por cuenta del
// empleador, nunca se descuentan del trabajador.
const DEDUCCION_SALUD = 0.04;
const DEDUCCION_PENSION = 0.04;

// Aporte adicional al Fondo de Solidaridad Pensional (Ley 100/1993 art. 27-28),
// sobre el 100% del IBC, según cuántos SMMLV gana el trabajador. Solo aplica
// si el IBC ≥ 4 SMMLV.
const FONDO_SOLIDARIDAD_TRAMOS = [
  { desdeSmmlv: 4, tasa: 0.01 },
  { desdeSmmlv: 16, tasa: 0.012 },
  { desdeSmmlv: 17, tasa: 0.014 },
  { desdeSmmlv: 18, tasa: 0.016 },
  { desdeSmmlv: 19, tasa: 0.018 },
  { desdeSmmlv: 20, tasa: 0.02 },
];

// Auxilio de transporte (Ley 15/1959, decreto anual del Gobierno junto con el
// SMMLV). Aplica solo a contrato laboral, a trabajadores que devengan hasta
// SUBSIDIO_TRANSPORTE_TOPE_SMMLV salarios mínimos. No es salario para efectos
// de IBC — no se le calculan descuentos de salud/pensión.
const SUBSIDIO_TRANSPORTE_TOPE_SMMLV = 2;

// Seguridad de login
const LOGIN = {
  MAX_INTENTOS: 5,
  LOCKOUT_MINUTOS: 15,
};

/**
 * Días de acceso gratuito al registrarse antes de exigir el pago (empresas no-logiq360).
 * 30 y no 14: la prueba debe alcanzar a cerrar al menos una quincena para
 * que la empresa vea su primera liquidación antes de pagar.
 */
const TRIAL_DIAS_GRATIS = 30;

// Cancelación del trabajador: si faltan menos de estas horas para el inicio del
// turno, queda una calificación automática (la del gestor nunca penaliza).
const HORAS_CANCELACION_SIN_PENALIZACION = 12;
const CALIFICACION_CANCELACION_TARDIA = 1;

/** Estados del vínculo trabajador ↔ empresa (tabla trabajador_empresa). */
const ESTADOS_TRABAJADOR_EMPRESA = {
  SOLICITADO_POR_TRABAJADOR: 'solicitado_por_trabajador',
  SOLICITADO_POR_EMPRESA: 'solicitado_por_empresa',
  ACTIVO: 'activo',
  RECHAZADO: 'rechazado',
  ARCHIVADO: 'archivado',
};

/** Cumplimiento Legal — Contratos Diarios */
const TIPOS_CONTRATO = {
  LABORAL: 'LABORAL',
  PRESTACION_SERVICIOS: 'PRESTACION_SERVICIOS',
};

// Salario mínimo diario (SMMLV ÷ 30 días) de la vigencia de `fecha`
// (sin fecha = hoy en Colombia).
const salarioMinimoDiarioEn = (fecha) => {
  const iso = fecha
    ? String(fecha).slice(0, 10)
    : new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Bogota' });
  return Math.ceil(SMMLV_VIGENCIAS.find((v) => v.desde <= iso).smmlv / 30);
};

// Descuentos por turno: CST art. 113 — la multa no puede superar la quinta parte del
// salario de un día. Aplicamos el tope al total de descuentos del turno (pendientes +
// aceptados), que es la lectura conservadora. Tope = tarifa del puesto ÷ 5.
const DESCUENTO_TURNO_TOPE_DIARIO_DIVISOR = 5;

// Auditoría de acumulación: límite de contratos diarios por trabajador/año
// Sentencia C-013-20: >50 contratos en 12 meses = riesgo de recalificación
const CONTRATOS_ACUMULATIVOS_LIMITE = 50;
const CONTRATOS_ACUMULATIVOS_ALERTA = 40;

// Datos de la PERSONA, no del vínculo laboral — deben ser iguales sin importar
// con cuántas empresas trabaje. Cada vínculo (trabajador_empresa) tiene su
// propia fila en `trabajadores` (una por empresa) para poder tener cargo/tarifa
// distintos, pero estos campos puntuales se copian al crear una fila nueva.
// Cambiarlos: un gestor los edita y se copian a las demás filas activas del
// trabajador. La cédula es la excepción: un gestor no la cambia si el trabajador
// tiene otra fila activa; la cambia él desde su perfil (PATCH /me).
const CAMPOS_PERSONALES_TRABAJADOR = [
  'cedula', 'tipo_documento', 'fecha_nacimiento', 'sexo',
  'contacto_emergencia_nombre', 'contacto_emergencia_tel',
  'eps', 'afp', 'banco', 'tipo_cuenta', 'numero_cuenta', 'direccion',
  'ant_judiciales_fecha', 'ant_disciplinarios_fecha', 'descripcion',
];

module.exports = {
  ROLES,
  ROLES_VALIDOS,
  ROL_POR_TIPO,
  GRUPOS_ROLES,
  ESTADOS_OFERTA,
  MAX_OFERTAS_ACTIVAS_POR_EMPRESA,
  DIAS_GRACIA_ASIGNACIONES_COLGADAS,
  DIAS_GRACIA_SUSCRIPCION,
  HORAS_CORTE_EDICION_OFERTA,
  COMPENSACION_FALLIDO_MINIMA,
  HORAS_ALERTA_COMPENSACION_SIN_RESPUESTA,
  CLAUSULA_FUERZA_MAYOR_ACTIVA,
  ESTADOS_ASIGNACION,
  ESTADOS_PERIODO,
  RECARGOS,
  JORNADA_ORDINARIA_HORAS,
  JORNADA_SEMANAL_HORAS,
  HORAS_EXTRA_MAX_SEMANA,
  HORA_INICIO_NOCTURNO_VIGENCIAS,
  RECARGO_FESTIVO_VIGENCIAS,
  HORA_FIN_NOCTURNO,
  JORNADA_CONTINUA_UMBRAL_HORAS,
  DURACION_ALMUERZO_MIN,
  HORAS_MES_NOMINA,
  COMPENSATORIO_PLAZO_DIAS,
  SMMLV_VIGENCIAS,
  DEDUCCION_SALUD,
  DEDUCCION_PENSION,
  FONDO_SOLIDARIDAD_TRAMOS,
  SUBSIDIO_TRANSPORTE_TOPE_SMMLV,
  LOGIN,
  ESTADOS_TRABAJADOR_EMPRESA,
  TRIAL_DIAS_GRATIS,
  HORAS_CANCELACION_SIN_PENALIZACION,
  CALIFICACION_CANCELACION_TARDIA,
  TIPOS_CONTRATO,
  salarioMinimoDiarioEn,
  CONTRATOS_ACUMULATIVOS_LIMITE,
  CONTRATOS_ACUMULATIVOS_ALERTA,
  DESCUENTO_TURNO_TOPE_DIARIO_DIVISOR,
  CAMPOS_PERSONALES_TRABAJADOR,
};
