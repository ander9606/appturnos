import { COLORS } from '@/lib/designTokens';
import type { EstadoAsignacion } from '@api-client';
import { bogotaToday, BOGOTA_OFFSET_MS } from '@/lib/formatters';

// ── Week helpers ──────────────────────────────────────────────────────────

const SHORT_DAYS   = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const SHORT_MONTHS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

export interface WeekDay {
  date: Date;
  isoDate: string; // YYYY-MM-DD
  dayLabel: string; // "Lun"
  dayNum: number;   // 19
  monthLabel: string; // "May"
  isToday: boolean;
}

/** Flat range of days around today for the scrollable date strip. */
export function getDateRange(daysBack = 7, daysAhead = 42): WeekDay[] {
  const today = bogotaToday();
  const [y, mo, d] = today.split('-').map(Number);
  return Array.from({ length: daysBack + daysAhead }, (_, i) => {
    const dt = new Date(y, mo - 1, d - daysBack + i, 12); // noon avoids DST shift
    const iso = toISODate(dt);
    return {
      date:       dt,
      isoDate:    iso,
      dayLabel:   SHORT_DAYS[dt.getDay()],
      dayNum:     dt.getDate(),
      monthLabel: SHORT_MONTHS[dt.getMonth()],
      isToday:    iso === today,
    };
  });
}

/** Returns the 7 days of the week containing `ref` (Mon → Sun). */
export function getWeekDays(ref: Date = new Date()): WeekDay[] {
  const dow = ref.getDay(); // 0=Sun
  const monday = new Date(ref);
  monday.setDate(ref.getDate() - ((dow + 6) % 7));
  monday.setHours(0, 0, 0, 0);

  const today = bogotaToday();

  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    const iso = toISODate(d);
    return {
      date: d,
      isoDate: iso,
      dayLabel: SHORT_DAYS[d.getDay()],
      dayNum: d.getDate(),
      monthLabel: SHORT_MONTHS[d.getMonth()],
      isToday: iso === today,
    };
  });
}

/** Date → "YYYY-MM-DD" usando partes de fecha locales del dispositivo */
export function toISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** ¿Ya pasó la hora de inicio del turno (fecha + hora_inicio) en Bogotá? */
export function turnoYaInicio(fecha: string, horaInicio: string): boolean {
  const [y, mo, d] = fecha.split('-').map(Number);
  const [hh, mm, ss] = horaInicio.split(':').map(Number);
  const nowBogota = new Date(Date.now() - BOGOTA_OFFSET_MS); // getUTC* == hora Bogotá
  const inicioBogotaMs = Date.UTC(y, mo - 1, d, hh, mm ?? 0, ss ?? 0);
  return nowBogota.getTime() >= inicioBogotaMs;
}

/** Espejo de HORAS_CANCELACION_SIN_PENALIZACION (backend/config/constants.js): bajo este margen, cancelar baja la calificación. */
export const HORAS_CANCELACION_SIN_PENALIZACION = 12;

// ── Estado → visual ───────────────────────────────────────────────────────

export type BadgeVariant = 'success' | 'warning' | 'danger' | 'info' | 'default' | 'primary';

export interface EstadoConfig {
  label: string;
  badgeVariant: BadgeVariant;
  accentColor: string; // hex, for the left accent bar
}

const ESTADO_CONFIG: Record<EstadoAsignacion, EstadoConfig> = {
  pendiente:      { label: 'Pendiente',    badgeVariant: 'warning', accentColor: COLORS.warning },
  confirmado:     { label: 'Confirmado',   badgeVariant: 'info',    accentColor: COLORS.info },
  en_progreso:    { label: 'En curso',     badgeVariant: 'success', accentColor: COLORS.success },
  completado:     { label: 'Completado',   badgeVariant: 'default', accentColor: COLORS.mutedForeground },
  no_presentado:  { label: 'No presentado',badgeVariant: 'danger',  accentColor: COLORS.danger },
  cancelado:      { label: 'Cancelado',    badgeVariant: 'danger',  accentColor: COLORS.danger },
  por_reconfirmar: { label: 'Por reconfirmar', badgeVariant: 'warning', accentColor: COLORS.warning },
  fallido:        { label: 'Turno fallido', badgeVariant: 'warning', accentColor: COLORS.warning },
};

export function getEstadoConfig(estado: EstadoAsignacion): EstadoConfig {
  return ESTADO_CONFIG[estado] ?? ESTADO_CONFIG.pendiente;
}

// ── Time formatting ───────────────────────────────────────────────────────

/** "08:00:00" → "8:00" */
export function fmtTime(t: string): string {
  return t.slice(0, 5).replace(/^0/, '');
}

/** "08:00:00", "14:00:00" → "8:00 – 14:00" */
export function fmtRange(start: string, end: string | null, finDiaSiguiente?: number | boolean | null): string {
  return end ? `${fmtTime(start)} – ${fmtTime(end)}${finDiaSiguiente ? ' (día sig.)' : ''}` : fmtTime(start);
}

/** "2026-09-21" → "Lun, 21 de Sep" */
export function fmtDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  return `${SHORT_DAYS[d.getDay()]}, ${d.getDate()} de ${SHORT_MONTHS[d.getMonth()]}`;
}

/** Minutos restantes → etiqueta legible: "1h 23m", "45 min". */
export function fmtFaltan(min: number): string {
  const m = Math.max(1, Math.ceil(min));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h > 0 && rem > 0) return `${h}h ${rem}m`;
  if (h > 0) return `${h}h`;
  return `${rem} min`;
}

/** Lo mínimo que se mira de un turno del trabajador para decidir si cuenta en sus totales. */
interface TurnoParaTotales { estado: EstadoAsignacion; compensacion_decision?: 'pendiente' | 'autorizada' | 'rechazada' | null }

/**
 * Propuesta de compensación (fuerza mayor) que el trabajador aún no responde: el turno queda en el aire, no suma
 * ni resta en sus totales hasta que decida. Misma regla que el backend (asignaciones.liquidacion.model.js).
 */
export function turnoEnEspera(a: TurnoParaTotales): boolean {
  return a.estado === 'completado' && a.compensacion_decision === 'pendiente';
}

/** Cuenta como ganancia del trabajador: turno completado o fallido, salvo el que está en espera de su autorización. */
export function cuentaComoGanancia(a: TurnoParaTotales): boolean {
  return (a.estado === 'completado' || a.estado === 'fallido') && !turnoEnEspera(a);
}


// ── Postulación ───────────────────────────────────────────────────────────

/**
 * ¿El error de `aplicar` es "ya estabas postulado a este puesto"? Pasa cuando la app reintenta tras un timeout:
 * el primer intento sí llegó al servidor, así que para el usuario la postulación está hecha — no es un error.
 * Es un 409 con ese mensaje (otros 409, como "sin plazas" u "oferta cerrada", siguen siendo errores de verdad).
 * ponytail: se reconoce por el mensaje — upgrade path: un `code` propio en AppError y comparar por él.
 */
export function esYaPostulado(err: unknown): boolean {
  const e = err as { status?: number; message?: string } | null;
  return e?.status === 409 && e.message === 'Ya estás postulado a este puesto';
}
