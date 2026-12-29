/**
 * Utilidades de negocio exclusivas del trabajador_nomina.
 *
 * Reglas de negocio (modelo salario fijo + extras semanales):
 * - El salario base SIEMPRE se paga íntegro — no hay descuentos por jornadas cortas.
 * - Horas nocturnas, extra y festivo se pagan encima del salario base con el
 *   multiplicador de ley (nocturna ordinaria solo el recargo ×0.35 porque el
 *   sueldo ya paga la hora base; ×1.25 / ×1.75 / festivo según fecha, ver
 *   recargoFestivo en @api-client — Ley 2466 de 2025) — el mismo
 *   que usa la liquidación real (desglosarPagoNomina en el backend), para que
 *   el estimado que ve el trabajador coincida con lo que efectivamente se le paga.
 * - Horas extra se determinan semanalmente (Lun–Dom) contra el límite legal del año
 *   según Ley 2101 (reducción progresiva, corte 15 de julio de cada año):
 *   48h hasta jul-2023, 47h 2023-2024, 46h 2024-2025, 44h 2025-2026, 42h desde jul-2026.
 *   La ley se detiene en 42h — no baja más. Mismo valor que JORNADA_SEMANAL_HORAS
 *   en el backend (constants.js), que ya usa 42 sin escalonar por año.
 * - Domingo o festivo trabajado genera automáticamente 1 día de descanso compensatorio
 *   (Art. 179 CST) — la hora festiva trabajada igual lleva su recargo; lo que
 *   el compensatorio no lleva es un pago adicional POR EL DÍA DE DESCANSO en sí.
 */

import type { RegistroDiario, PeriodoNomina, TipoDia, TipoPeriodo, DescansoCompensatorio } from '@api-client';
import {
  recargoFestivo, HORAS_MES_NOMINA, JORNADA_SEMANAL_HORAS,
  RECARGO_NOCTURNO, RECARGO_EXTRA_DIURNA, RECARGO_EXTRA_NOCTURNA,
} from '@api-client';
import { toISODate, BOGOTA_OFFSET_MS } from '@/lib/formatters';

// ── Constantes ─────────────────────────────────────────────────────────────

// Umbral de jornada continua (Art. 167 CST): por debajo de esto no aplica
// descanso obligatorio, así que no tiene sentido preguntar por almuerzo.
// Espejo de JORNADA_CONTINUA_UMBRAL_HORAS en backend/config/constants.js.
export const JORNADA_CONTINUA_UMBRAL_HORAS = 6;

// Tope semanal FIJO que usa calcularHoras() en el backend para clasificar
// ordinaria vs extra (JORNADA_SEMANAL_HORAS en backend/config/constants.js) —
// a diferencia de getJornadaLegalSemanal() más abajo (que sí escalona por año
// y solo se usa para el resumen informativo del límite legal por semana), este
// es el número que realmente decidió el desglose ordinarias/extra de cada día.

// Espejo de desglosarPagoNomina (backend) para un asalariado — se suma encima
// del salario base (que se paga siempre íntegro, ver calcularSalarioBasePeriodo).
// Nocturna ordinaria: solo el recargo (+35 %), la hora base ya la paga el
// sueldo. Extras y festivo: multiplicador completo, son horas fuera de la
// jornada que el sueldo no cubre (festivo según fecha, recargoFestivo()).
export const RECARGO_EXTRA = {
  NOCTURNA:        RECARGO_NOCTURNO,       // solo el recargo: el salario base ya paga la hora (asalariado)
  EXTRA_DIURNA:    RECARGO_EXTRA_DIURNA,
  EXTRA_NOCTURNA:  RECARGO_EXTRA_NOCTURNA,
} as const;

// Límites semanales según Ley 2101 de 2021 (reducción progresiva, corte cada
// 15 de julio). Se aproxima por año calendario (no por fecha exacta de corte)
// — igual que el backend, que ya no escalona y usa 42h fijo (constants.js).
// ponytail: tope final de la ley es 42h, no baja más — no hace falta seguir
// agregando años — upgrade path: fetch from backend config si la ley cambia otra vez.
const LIMITE_SEMANAL: Record<number, number> = {
  2023: 47,
  2024: 46,
  2025: 44,
};
const LIMITE_SEMANAL_FINAL = 42; // 2026 en adelante — tope final de la ley, no baja más.

/** Límite legal de horas ordinarias semanales según el año (Ley 2101). */
export function getJornadaLegalSemanal(year: number): number {
  return LIMITE_SEMANAL[year] ?? (year >= 2026 ? LIMITE_SEMANAL_FINAL : 48);
}

// ── Tipos públicos ─────────────────────────────────────────────────────────

export type EstadoHoy =
  | 'sin_periodo'
  | 'vacaciones'            // vacaciones aprobadas que cubren hoy — el backend bloquea el ingreso
  | 'compensatorio'         // hoy es su descanso compensatorio — no debe marcar entrada
  | 'sin_registro'
  | 'en_jornada'
  | 'jornada_completa'
  | 'reingreso_pendiente'   // solicitud enviada, esperando aprobación del gestor
  | 'reingreso_aprobado';   // aprobado, puede marcar nueva entrada

export type TipoAlertaDia = 'sin_salida';

export interface AnalisisDia {
  totalHoras:    number;
  esFestivo:     boolean;
  tieneExtras:   boolean;
  valorExtraCOP: number;
  alertas:       TipoAlertaDia[];
}

export interface ResumenPeriodoNomina {
  totalHoras:          number;
  horasOrdinarias:     number;
  horasExtraDiurnas:   number;
  horasExtraNocturnas: number;
  horasNocturnas:      number;
  horasFestivo:        number;
  diasRegistrados:     number;
  diasConExtras:       number;
  diasEspeciales:      number;
  valorExtraCOP:       number;
  // Semanas en el período con desglose semanal
  semanas:             ResumenSemana[];
}

export interface ResumenSemana {
  /** ISO de lunes de la semana */
  inicioSemana: string;
  horasTotales: number;
  limiteHoras:  number;
  horasExtra:   number;
  /** Horas de esta semana que cayeron en el período anterior y ya están sumadas en horasTotales. */
  horasPrevias?: number;
  /**
   * Horas de festivo habitual (3.º día festivo/domingo del mes en adelante) de esta semana. NO están en
   * horasTotales: no consumen el cupo de 42 h, llevan recargo y se acreditan en la semana del compensatorio.
   */
  horasFestivo?: number;
  /** Extras guardadas por el backend en los registros de la semana (para estimar el pago con la tasa de cada tipo). */
  horasExtraDiurnas?: number;
  horasExtraNocturnas?: number;
  /**
   * Horas de festivo habitual acreditadas a ESTA semana por un compensatorio tomado en ella. Ya están
   * sumadas en horasTotales; el festivo se trabajó en otra semana (o período) y `origenesCompensatorio`
   * dice cuándo (ISO de cada festivo de origen).
   */
  horasCompensatorio?: number;
  origenesCompensatorio?: string[];
  /** Día(s) de la semana en que se toma el compensatorio que acredita esas horas (fecha_asignada). */
  fechasCompensatorio?: string[];
}

// ── Helpers internos ───────────────────────────────────────────────────────

export interface SesionSimple {
  hora_entrada: string | null;
  hora_salida: string | null;
}

/** Minutos entre entrada y salida de UNA sesión (cruza medianoche si sale < entra). */
export function spanMinutosSesion(s: SesionSimple): number | null {
  if (!s.hora_entrada || !s.hora_salida) return null;
  const [hE, mE] = s.hora_entrada.split(':').map(Number);
  const [hS, mS] = s.hora_salida.split(':').map(Number);
  let diffMin = (hS * 60 + mS) - (hE * 60 + mE);
  if (diffMin < 0) diffMin += 24 * 60;
  return diffMin;
}

/**
 * Todas las sesiones del día en orden: las cerradas (sesiones_detalle) + la
 * vigente (hora_entrada/hora_salida) — mismo criterio que usa
 * registro-detalle/[id].tsx para reconstruir un día con reingreso.
 */
export function sesionesDelRegistro(r: RegistroDiario): SesionSimple[] {
  return [...(r.sesiones_detalle ?? []), { hora_entrada: r.hora_entrada, hora_salida: r.hora_salida }];
}

/** ISO string de la fecha del lunes de la semana a la que pertenece `fecha`. */
export function lunesDeSemana(fecha: string): string {
  const d = new Date(`${fecha}T00:00:00`);
  const dia = d.getDay(); // 0=Dom
  const diff = dia === 0 ? -6 : 1 - dia;
  d.setDate(d.getDate() + diff);
  return toISODate(d);
}

// ── Funciones públicas ─────────────────────────────────────────────────────

/** Valor de la hora ordinaria a partir del salario base. */
export function getValorHora(salarioBase: number | null): number {
  if (!salarioBase) return 0;
  return salarioBase / HORAS_MES_NOMINA;
}

/** Pesos ADICIONALES al salario base generados por un registro. */
export function calcularValorExtraDia(r: RegistroDiario, valorHora: number): number {
  // Períodos cerrados congelan el valor/hora vigente al cierre (migración 010b) —
  // usarlo evita que un cambio posterior de salario distorsione el historial.
  const vh = r.valor_hora_snapshot ?? valorHora;
  if (vh <= 0) return 0;
  return Math.round(
    vh * (
      RECARGO_EXTRA.NOCTURNA       * Number(r.horas_nocturnas)      +
      RECARGO_EXTRA.EXTRA_DIURNA   * Number(r.horas_extra_diurnas)  +
      RECARGO_EXTRA.EXTRA_NOCTURNA * Number(r.horas_extra_nocturnas) +
      recargoFestivo(r.fecha)      * Number(r.horas_festivo)
    )
  );
}

/** Análisis de un registro para la UI del día. Sin concepto de día corto. */
export function analizarDia(r: RegistroDiario, valorHora: number): AnalisisDia {
  const exd  = Number(r.horas_extra_diurnas);
  const exn  = Number(r.horas_extra_nocturnas);
  const noc  = Number(r.horas_nocturnas);
  const fest = Number(r.horas_festivo);
  const ord  = Number(r.horas_ordinarias);
  const totalHoras = ord + exd + exn + noc + fest;

  const tieneExtras   = exd > 0 || exn > 0 || noc > 0 || fest > 0;
  const esFestivo     = r.es_festivo === 1;
  const valorExtraCOP = calcularValorExtraDia(r, valorHora);

  const alertas: TipoAlertaDia[] = [];
  if (r.hora_entrada && !r.hora_salida) alertas.push('sin_salida');

  return { totalHoras, esFestivo, tieneExtras, valorExtraCOP, alertas };
}

/** Resumen acumulado del período. Extras calculados semanalmente vs límite legal. */
export function calcularResumenPeriodo(
  registros: RegistroDiario[],
  valorHora: number,
): ResumenPeriodoNomina {
  let horasOrdinarias     = 0;
  let horasExtraDiurnas   = 0;
  let horasExtraNocturnas = 0;
  let horasNocturnas      = 0;
  let horasFestivo        = 0;
  let diasConExtras       = 0;
  let diasEspeciales      = 0;
  let valorExtraCOP       = 0;

  // Acumulado de horas totales por semana (lunes ISO → horas)
  const horasPorSemana = new Map<string, number>();
  const festivoPorSemana = new Map<string, number>();
  const extraDiurnaPorSemana = new Map<string, number>();
  const extraNocturnaPorSemana = new Map<string, number>();

  for (const r of registros) {
    const exd  = Number(r.horas_extra_diurnas);
    const exn  = Number(r.horas_extra_nocturnas);
    const noc  = Number(r.horas_nocturnas);
    const fest = Number(r.horas_festivo);
    const ord  = Number(r.horas_ordinarias);

    horasOrdinarias     += ord;
    horasExtraDiurnas   += exd;
    horasExtraNocturnas += exn;
    horasNocturnas      += noc;
    horasFestivo        += fest;

    if (exd > 0 || exn > 0 || noc > 0 || fest > 0) diasConExtras++;
    if (r.tipo_dia !== 'ordinario') diasEspeciales++;

    const analisis = analizarDia(r, valorHora);
    valorExtraCOP += analisis.valorExtraCOP;

    // Acumular horas totales por semana para desglose semanal
    const lunes = lunesDeSemana(r.fecha);
    // El festivo habitual (horas_festivo) no consume el cupo semanal: va aparte. El ocasional ya viene
    // clasificado como horas normales y sí suma.
    horasPorSemana.set(lunes, (horasPorSemana.get(lunes) ?? 0) + analisis.totalHoras - fest);
    if (fest > 0) festivoPorSemana.set(lunes, (festivoPorSemana.get(lunes) ?? 0) + fest);
    extraDiurnaPorSemana.set(lunes, (extraDiurnaPorSemana.get(lunes) ?? 0) + exd);
    extraNocturnaPorSemana.set(lunes, (extraNocturnaPorSemana.get(lunes) ?? 0) + exn);
  }

  // Construir resumen por semana
  const semanas: ResumenSemana[] = Array.from(horasPorSemana.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([inicioSemana, horasTotales]) => {
      const year = Number(inicioSemana.slice(0, 4));
      const limiteHoras = getJornadaLegalSemanal(year);
      const horasExtra = Math.max(0, horasTotales - limiteHoras);
      const horasFestivo = festivoPorSemana.get(inicioSemana);
      return {
        inicioSemana, horasTotales, limiteHoras, horasExtra,
        horasExtraDiurnas: extraDiurnaPorSemana.get(inicioSemana) ?? 0,
        horasExtraNocturnas: extraNocturnaPorSemana.get(inicioSemana) ?? 0,
        ...(horasFestivo ? { horasFestivo } : {}),
      };
    });

  const round = (n: number) => Math.round(n * 100) / 100;

  return {
    totalHoras:          round(horasOrdinarias + horasExtraDiurnas + horasExtraNocturnas + horasNocturnas + horasFestivo),
    horasOrdinarias:     round(horasOrdinarias),
    horasExtraDiurnas:   round(horasExtraDiurnas),
    horasExtraNocturnas: round(horasExtraNocturnas),
    horasNocturnas:      round(horasNocturnas),
    horasFestivo:        round(horasFestivo),
    diasRegistrados:     registros.length,
    diasConExtras,
    diasEspeciales,
    valorExtraCOP,
    semanas,
  };
}

/**
 * Tramo de la primera semana del período que cayó ANTES de `primeraFecha` (fecha más temprana
 * con registros): [lunes, día anterior]. null si esa fecha ya es lunes — no hay semana partida.
 */
export function tramoSemanaPrevia(primeraFecha: string): { desde: string; hasta: string } | null {
  const lunes = lunesDeSemana(primeraFecha);
  if (lunes === primeraFecha) return null;
  const d = new Date(`${primeraFecha}T00:00:00`);
  d.setDate(d.getDate() - 1);
  return { desde: lunes, hasta: toISODate(d) };
}

/**
 * Estimado en pesos del extra de la semana: cada tipo con su tasa (×1.25 diurna, ×1.75 nocturna).
 * Si el backend aún no guardó extras por tipo (registro en curso), cae a todo diurno.
 */
export function estimarExtraSemanaCOP(semana: ResumenSemana, valorHora: number): number {
  if (semana.horasExtra <= 0 || valorHora <= 0) return 0;
  const exd = semana.horasExtraDiurnas ?? 0;
  const exn = semana.horasExtraNocturnas ?? 0;
  const multiplicadas = exd + exn > 0 ? exd * RECARGO_EXTRA.EXTRA_DIURNA + exn * RECARGO_EXTRA.EXTRA_NOCTURNA
                                      : semana.horasExtra * RECARGO_EXTRA.EXTRA_DIURNA;
  return Math.round(multiplicadas * valorHora);
}

export interface Tramo { desde: string; hasta: string }

/**
 * Parte una semana (lun–dom) según un período: los días que son de ESTE período, los que quedaron en
 * el ANTERIOR (semana que empieza a mitad de semana) y los que seguirán en el SIGUIENTE. Sirve igual
 * para quincena y mes, donde la primera y la última semana casi siempre están partidas.
 */
export function tramosSemana(lunes: string, periodoInicio: string, periodoFin: string): {
  enPeriodo: Tramo; anterior: Tramo | null; siguiente: Tramo | null;
} {
  const dia = (iso: string, n: number) => {
    const d = new Date(`${iso}T00:00:00`);
    d.setDate(d.getDate() + n);
    return toISODate(d);
  };
  const domingo = dia(lunes, 6);
  return {
    enPeriodo: { desde: lunes > periodoInicio ? lunes : periodoInicio, hasta: domingo < periodoFin ? domingo : periodoFin },
    anterior:  lunes < periodoInicio ? { desde: lunes, hasta: dia(periodoInicio, -1) } : null,
    siguiente: domingo > periodoFin ? { desde: dia(periodoFin, 1), hasta: domingo } : null,
  };
}

export type ZonaDia = 'anterior' | 'este' | 'siguiente';

/**
 * Los 7 días de una semana (lun–dom) con la zona a la que pertenecen según el período: antes de su inicio
 * ('anterior'), dentro ('este') o después de su fin ('siguiente'). Es lo que dibuja la franja de la semana.
 */
export function diasSemanaEnPeriodo(lunes: string, periodoInicio: string, periodoFin: string): { fecha: string; zona: ZonaDia }[] {
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(`${lunes}T00:00:00`);
    d.setDate(d.getDate() + i);
    const fecha = toISODate(d);
    return { fecha, zona: fecha < periodoInicio ? 'anterior' : fecha > periodoFin ? 'siguiente' : 'este' };
  });
}

/** Agrupa días consecutivos de la misma zona: [anterior×4, este×3] → [{zona:'anterior',n:4},{zona:'este',n:3}]. */
export function tramosContiguos(dias: { zona: ZonaDia }[]): { zona: ZonaDia; n: number }[] {
  const out: { zona: ZonaDia; n: number }[] = [];
  for (const d of dias) {
    const ultimo = out[out.length - 1];
    if (ultimo && ultimo.zona === d.zona) ultimo.n++;
    else out.push({ zona: d.zona, n: 1 });
  }
  return out;
}

/** Agrupa los registros por semana (lun–dom) conservando el orden en que vienen: así la lista del mes se corta por semana. */
export function agruparRegistrosPorSemana<T extends { fecha: string }>(registros: T[]): { lunes: string; data: T[] }[] {
  const grupos = new Map<string, T[]>();
  for (const r of registros) {
    const lunes = lunesDeSemana(r.fecha);
    const g = grupos.get(lunes);
    if (g) g.push(r); else grupos.set(lunes, [r]);
  }
  return Array.from(grupos, ([lunes, data]) => ({ lunes, data }));
}

/** "Lun 12 – Dom 18 Oct" (mismo mes) o "Lun 28 Sep – Dom 4 Oct". Un solo día: "Vie 16 Oct". */
export function fmtRangoDias(desde: string, hasta: string): string {
  const a = new Date(`${desde}T00:00:00`);
  const b = new Date(`${hasta}T00:00:00`);
  const dm = (d: Date) => `${SHORT_DAYS[d.getDay()]} ${d.getDate()}`;
  if (desde === hasta) return `${dm(a)} ${SHORT_MONTHS[a.getMonth()]}`;
  return a.getMonth() === b.getMonth()
    ? `${dm(a)} – ${dm(b)} ${SHORT_MONTHS[b.getMonth()]}`
    : `${dm(a)} ${SHORT_MONTHS[a.getMonth()]} – ${dm(b)} ${SHORT_MONTHS[b.getMonth()]}`;
}

/** Horas que cuentan para el cupo semanal de 42 h: todas menos el festivo habitual (horas_festivo). */
export function sumarHoras(registros: RegistroDiario[]): number {
  return registros.reduce((acc, r) => acc + analizarDia(r, 0).totalHoras - Number(r.horas_festivo), 0);
}

/**
 * El tope de 42 h es semanal y cruza períodos: si el período empezó a mitad de semana, las horas de
 * esa semana en el período anterior cuentan. Suma `horas` a la semana `lunesISO` del resumen y
 * recalcula el extra; el resto del resumen (totales del período) no cambia.
 */
export function aplicarHorasPrevias(
  resumen: ResumenPeriodoNomina,
  lunesISO: string | null | undefined,
  horas: number | undefined,
): ResumenPeriodoNomina {
  if (!lunesISO || !horas || horas <= 0) return resumen;
  return {
    ...resumen,
    semanas: resumen.semanas.map((s) => {
      if (s.inicioSemana !== lunesISO) return s;
      const horasTotales = s.horasTotales + horas;
      return { ...s, horasTotales, horasExtra: Math.max(0, horasTotales - s.limiteHoras), horasPrevias: horas };
    }),
  };
}

export interface CreditoCompensatorio { fecha_asignada: string; origen_fecha: string; horas: number }

/**
 * Créditos al tope semanal que dan los compensatorios de un trabajador: mismo criterio que
 * `sumarOrdinariasEnSemana` del backend — solo descansos asignados/tomados, con horas de festivo
 * habitual > 0 y ya llegados (`fecha_asignada <= hastaISO`).
 */
export function creditosDeCompensatorios(
  compensatorios: readonly Pick<DescansoCompensatorio, 'trabajador_id' | 'estado' | 'fecha_asignada' | 'origen_fecha' | 'horas_festivo_origen'>[],
  trabajadorId: number | undefined,
  hastaISO: string,
): CreditoCompensatorio[] {
  const out: CreditoCompensatorio[] = [];
  for (const c of compensatorios) {
    const horas = Number(c.horas_festivo_origen ?? 0);
    if (trabajadorId === undefined || c.trabajador_id !== trabajadorId) continue;
    if ((c.estado !== 'asignado' && c.estado !== 'tomado') || !c.fecha_asignada || c.fecha_asignada > hastaISO) continue;
    if (horas > 0) out.push({ fecha_asignada: c.fecha_asignada, origen_fecha: c.origen_fecha, horas });
  }
  return out;
}

/**
 * Suma a cada semana las horas que le acreditan los compensatorios tomados en ella y recalcula el
 * extra. Sin esto la barra semanal muestra menos horas de las que el backend contó para el tope.
 * Solo toca semanas que ya están en el resumen; el total del período no cambia.
 */
export function aplicarCompensatorios(
  resumen: ResumenPeriodoNomina,
  creditos: CreditoCompensatorio[],
): ResumenPeriodoNomina {
  if (creditos.length === 0) return resumen;
  return {
    ...resumen,
    semanas: resumen.semanas.map((s) => {
      const delSemana = creditos.filter((c) => lunesDeSemana(c.fecha_asignada) === s.inicioSemana);
      if (delSemana.length === 0) return s;
      const horas = delSemana.reduce((a, c) => a + c.horas, 0);
      const horasTotales = s.horasTotales + horas;
      return {
        ...s,
        horasTotales,
        horasExtra: Math.max(0, horasTotales - s.limiteHoras),
        horasCompensatorio: (s.horasCompensatorio ?? 0) + horas,
        origenesCompensatorio: [...(s.origenesCompensatorio ?? []), ...delSemana.map((c) => c.origen_fecha)],
        fechasCompensatorio: [...(s.fechasCompensatorio ?? []), ...delSemana.map((c) => c.fecha_asignada)],
      };
    }),
  };
}

/** Estado del día actual según el registro de hoy y la solicitud de reingreso activa. */
export function getEstadoHoy(
  registroHoy: RegistroDiario | null,
  hayPeriodoAbierto: boolean,
  enVacaciones = false,
): EstadoHoy {
  // Antes que el período: de vacaciones no se marca aunque haya o no período abierto.
  if ((enVacaciones && !registroHoy?.hora_entrada) || registroHoy?.tipo_dia === 'vacacion') return 'vacaciones';
  if (!hayPeriodoAbierto)                          return 'sin_periodo';
  if (registroHoy?.tipo_dia === 'compensatorio')   return 'compensatorio';
  if (!registroHoy?.hora_entrada)                  return 'sin_registro';
  if (!registroHoy.hora_salida)   return 'en_jornada';
  if (registroHoy.reingreso_estado === 'aprobado')  return 'reingreso_aprobado';
  if (registroHoy.reingreso_estado === 'pendiente') return 'reingreso_pendiente';
  return 'jornada_completa';
}

/**
 * Minutos transcurridos desde hora_entrada ("HH:MM" u "HH:MM:SS", hora Bogotá
 * — así la guarda el backend) hasta ahora. Ancla ambos lados a hora Bogotá vía
 * aritmética UTC (mismo truco que bogotaToday()) en vez de new Date(y,m,d,hh,mm),
 * que se interpreta en el timezone del DISPOSITIVO — si el celular no tiene
 * configurado America/Bogota, esa construcción reintroduce el desfase de 5h.
 */
function minutosTranscurridosDesde(horaEntrada: string): number {
  const parts = horaEntrada.split(':').map(Number);
  const hh = parts[0];
  const mm = parts[1] ?? 0;
  if (isNaN(hh) || isNaN(mm)) return NaN;

  const nowBogota = new Date(Date.now() - BOGOTA_OFFSET_MS); // getUTC* == hora Bogotá
  const entradaBogota = Date.UTC(
    nowBogota.getUTCFullYear(), nowBogota.getUTCMonth(), nowBogota.getUTCDate(),
    hh, mm, 0, 0,
  );
  let diffMs = nowBogota.getTime() - entradaBogota;
  // Clamp a [0, 24h) — cruce de medianoche.
  if (diffMs < 0) diffMs += 24 * 3_600_000;
  if (diffMs >= 24 * 3_600_000) diffMs -= 24 * 3_600_000;
  return Math.floor(diffMs / 60_000);
}

/** 'YYYY-MM-DD' del día anterior a `iso`. */
export function ayerDe(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Registro que el trabajador tiene "en curso" ahora mismo. Normalmente es el de hoy; pero un
 * turno nocturno que cruza la medianoche queda guardado con la fecha de ENTRADA (ayer), así
 * que pasadas las 00:00 buscar solo por la fecha de hoy no lo ve y la app ofrecía "Marcar
 * ingreso" en vez de "Marcar salida". Si hoy aún no hay entrada y el de ayer sigue abierto
 * (entrada sin salida, hace menos de 24 h), ese es el activo. Mismo criterio que el guard
 * de marcarEntrada() en el backend.
 */
export function encontrarRegistroActivo(
  registros: RegistroDiario[],
  hoyISO: string,
  ahoraMs: number = Date.now(),
): RegistroDiario | null {
  const hoy = registros.find((r) => r.fecha === hoyISO) ?? null;
  if (hoy?.hora_entrada) return hoy;

  const ayer = ayerDe(hoyISO);
  const abiertoAyer = registros.find((r) => {
    if (r.fecha !== ayer || !r.hora_entrada || r.hora_salida) return false;
    const [y, m, d] = r.fecha.split('-').map(Number);
    const [hh, mm] = r.hora_entrada.split(':').map(Number);
    const entradaBogotaMs = Date.UTC(y, m - 1, d, hh, mm ?? 0);
    return (ahoraMs - BOGOTA_OFFSET_MS) - entradaBogotaMs < 24 * 3_600_000;
  });
  return abiertoAyer ?? hoy;
}

/** Nombre del período según su duración (semana / quincena / mes); "Período" si faltan las fechas. */
export function etiquetaPeriodo(fechaInicio?: string, fechaFin?: string): string {
  if (!fechaInicio || !fechaFin) return 'Período';
  const dias = (Date.parse(fechaFin) - Date.parse(fechaInicio)) / 86_400_000 + 1;
  return dias <= 7 ? 'Semana' : dias <= 16 ? 'Quincena' : 'Mes';
}

/** Formatea minutos totales como "1h 23m" / "45m" / "2h". */
export function fmtDuracionMin(totalMin: number): string {
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

/** Tiempo transcurrido desde hora_entrada hasta ahora, formateado ("1h 23m", "45m"). */
export function calcularElapsedLabel(horaEntrada: string): string {
  const totalMin = minutosTranscurridosDesde(horaEntrada);
  return isNaN(totalMin) ? '—' : fmtDuracionMin(totalMin);
}

/** Minutos transcurridos desde hora_entrada hasta ahora (para lógica de descanso). */
export function calcularElapsedMinutes(horaEntrada: string): number {
  const totalMin = minutosTranscurridosDesde(horaEntrada);
  return isNaN(totalMin) ? 0 : totalMin;
}

/**
 * True si la jornada en curso ya superó el umbral de jornada continua — punto
 * en el que backend (calcularHoras) empezaría a descontar 1h de almuerzo por
 * defecto. Se usa para decidir si vale la pena ofrecer la ventana de "jornada
 * continua" al marcar salida (por debajo del umbral el descuento no aplicaría
 * de todas formas).
 */
export function debePreguntarJornadaContinua(horaEntrada: string): boolean {
  return calcularElapsedMinutes(horaEntrada) > JORNADA_CONTINUA_UMBRAL_HORAS * 60;
}

/**
 * Minutos de almuerzo descontados automáticamente en un registro ya cerrado
 * (Art. 167 CST) — se derivan comparando la suma del span de CADA sesión
 * (entrada→salida, incluye las cerradas por reingreso vía sesiones_detalle)
 * contra el total de horas ya clasificadas, en vez de pedirle un campo nuevo
 * al backend. calcularHoras() en el backend aplica el descuento por sesión
 * (cada marcarSalida evalúa solo el span de ESA sesión), así que sumar todas
 * las sesiones reproduce exactamente el mismo total, con o sin reingreso.
 */
export function minutosAlmuerzoDescontados(r: RegistroDiario): number {
  const sesiones = sesionesDelRegistro(r);
  let span = 0;
  let huboSesionCerrada = false;
  for (const s of sesiones) {
    const m = spanMinutosSesion(s);
    if (m != null) { span += m; huboSesionCerrada = true; }
  }
  if (!huboSesionCerrada) return 0;

  const trabajado = Math.round(
    (Number(r.horas_ordinarias) + Number(r.horas_extra_diurnas) + Number(r.horas_extra_nocturnas)
      + Number(r.horas_nocturnas) + Number(r.horas_festivo)) * 60
  );
  const almuerzo = span - trabajado;
  return almuerzo > 0 ? almuerzo : 0;
}

/**
 * True si ALGUNA sesión del día superó el umbral de jornada continua — el
 * punto exacto en el que esa sesión, individualmente, habría disparado el
 * descuento de almuerzo en el backend (que evalúa sesión por sesión, no el
 * día completo).
 */
export function esJornadaLarga(r: RegistroDiario): boolean {
  return sesionesDelRegistro(r).some((s) => {
    const m = spanMinutosSesion(s);
    return m != null && m > JORNADA_CONTINUA_UMBRAL_HORAS * 60;
  });
}

export interface ExplicacionHorasExtra {
  /** Horas ordinarias+nocturnas que ya llevaba esta semana antes de hoy. */
  acumuladoSemana: number;
  /** Cuánto de la jornada de hoy sí cupo en el tope semanal (42h). */
  cupoUsado: number;
  /** Cuánto de la jornada de hoy quedó fuera del cupo y pasó a extra. */
  horasExtra: number;
  /** Tope semanal usado (JORNADA_SEMANAL_HORAS) — para el texto. */
  topeSemanal: number;
  /** "lun 12 Oct": lunes que abre la semana contada; puede caer en el período anterior. */
  desdeLunes: string;
  /** ISO de ese lunes — para compararlo con el inicio del período. */
  lunesISO: string;
}

/**
 * Explica por qué un día tuvo horas extra: no es que "trabajaste más de 8h",
 * es que el cupo ordinario (42h/semana, no por día) ya se agotó antes de hoy.
 * null si el día no tuvo horas extra por tope semanal — nada que explicar
 * (un día festivo también puede tener horas "extra" en el sentido coloquial,
 * pero esas van a horas_festivo, no a horas_extra_*, así que no aplica aquí).
 */
export function explicarHorasExtra(r: RegistroDiario): ExplicacionHorasExtra | null {
  const horasExtra = Number(r.horas_extra_diurnas) + Number(r.horas_extra_nocturnas);
  if (horasExtra <= 0) return null;
  const lunesISO = lunesDeSemana(r.fecha);
  const lunes = new Date(`${lunesISO}T00:00:00`);
  return {
    acumuladoSemana: Number(r.horas_acumuladas_semana),
    cupoUsado: Number(r.horas_ordinarias) + Number(r.horas_nocturnas),
    horasExtra,
    topeSemanal: JORNADA_SEMANAL_HORAS,
    desdeLunes: `lun ${lunes.getDate()} ${SHORT_MONTHS[lunes.getMonth()]}`,
    lunesISO,
  };
}

// ── Formatters ──────────────────────────────────────────────────────────────

const SHORT_MONTHS = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
const SHORT_DAYS   = ['Dom','Lun','Mar','Mié','Jue','Vie','Sáb'];

export function fmtHora(t: string | null | undefined): string {
  if (!t) return '—';
  return t.slice(0, 5);
}

/**
 * Hora de entrada a mostrar en UI: la primera apertura del día
 * (hora_entrada_inicial), no la sesión actual — que tras un reingreso
 * aprobado sobreescribe hora_entrada con la nueva hora de entrada.
 */
export function horaEntradaMostrada(r: RegistroDiario | null | undefined): string | null {
  return r?.hora_entrada_inicial ?? r?.hora_entrada ?? null;
}

export function fmtPeriodo(p: PeriodoNomina, conAnio = false): string {
  const [, ms, ds] = p.fecha_inicio.split('-');
  const [ye, me, de] = p.fecha_fin.split('-');
  const mi = Number(ms) - 1;
  const mf = Number(me) - 1;
  const rango = mi === mf
    ? `${Number(ds)}–${Number(de)} ${SHORT_MONTHS[mi]}`
    : `${Number(ds)} ${SHORT_MONTHS[mi]} – ${Number(de)} ${SHORT_MONTHS[mf]}`;
  return conAnio ? `${rango} ${ye}` : rango;
}

/** true si los períodos caen en más de un año: ahí "1–15 Jun" es ambiguo y hay que mostrar el año. */
export function abarcanVariosAnios(periodos: readonly Pick<PeriodoNomina, 'fecha_fin'>[]): boolean {
  return new Set(periodos.map((p) => p.fecha_fin.slice(0, 4))).size > 1;
}

/**
 * Lo que un gestor debe mirar de un trabajador en un período: días pasados con entrada y sin salida (olvidó marcar)
 * y marcajes sospechosos. Un turno de hoy sin salida es un turno en curso, no una novedad.
 */
export function novedadesDeRegistros(
  registros: readonly Pick<RegistroDiario, 'fecha' | 'hora_entrada' | 'hora_salida' | 'sospechoso'>[],
  hoyISO: string,
): { sinSalida: number; sospechosos: number } {
  let sinSalida = 0;
  let sospechosos = 0;
  for (const r of registros) {
    if (r.hora_entrada && !r.hora_salida && r.fecha < hoyISO) sinSalida++;
    if (r.sospechoso === 1) sospechosos++;
  }
  return { sinSalida, sospechosos };
}

export function fmtFechaCorta(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  return `${SHORT_DAYS[d.getDay()]} ${d.getDate()} ${SHORT_MONTHS[d.getMonth()]}`;
}

export const TIPO_PERIODO_LABEL: Record<TipoPeriodo, string> = {
  semanal:   'Semanal',
  quincenal: 'Quincenal',
  mensual:   'Mensual',
};

export const TIPO_PERIODO_LABEL_SALARIO: Record<TipoPeriodo, string> = {
  semanal:   'Salario semanal (fijo)',
  quincenal: 'Salario quincenal (fijo)',
  mensual:   'Salario mensual (fijo)',
};

export const TIPO_DIA_LABEL: Partial<Record<TipoDia, string>> = {
  descanso:      'Descanso',
  compensatorio: 'Compensatorio',
  incapacidad:   'Incapacidad',
  vacacion:      'Vacación',
  licencia:      'Licencia',
};
