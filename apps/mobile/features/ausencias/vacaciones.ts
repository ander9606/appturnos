import { diasHabilesRango, diaHabilSiguiente } from '@api-client';
import type { Ausencia } from '@api-client';
import { formatShortDate } from '@/lib/formatters';

/** Con cuántos días de anticipación se avisa que vienen las vacaciones. */
const DIAS_AVISO = 7;

const sumarDias = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Las vacaciones aprobadas que importan hoy: las que están en curso o, si no hay,
 * las próximas que empiezan dentro de DIAS_AVISO días. null si no hay ninguna.
 */
export function vacacionRelevante(ausencias: Ausencia[], hoy: string): { ausencia: Ausencia; enCurso: boolean } | null {
  const vac = ausencias.filter((a) => a.tipo === 'vacaciones' && a.estado === 'aprobada' && a.fecha_fin >= hoy);
  const enCurso = vac.find((a) => a.fecha_inicio <= hoy);
  if (enCurso) return { ausencia: enCurso, enCurso: true };
  const limite = sumarDias(hoy, DIAS_AVISO);
  const proxima = vac
    .filter((a) => a.fecha_inicio <= limite)
    .sort((a, b) => a.fecha_inicio.localeCompare(b.fecha_inicio))[0];
  return proxima ? { ausencia: proxima, enCurso: false } : null;
}

/**
 * Textos de un rango de vacaciones: días hábiles, festivos que caen dentro y el día de regreso.
 * `sabadoHabil` viene de la empresa (GET /ausencias → sabado_habil): depende de la jornada pactada.
 */
export function resumenVacaciones(desde: string, hasta: string, sabadoHabil = true) {
  const { habiles, festivos } = diasHabilesRango(desde, hasta, sabadoHabil);
  return {
    habiles,
    habilesTexto: `${habiles} día${habiles === 1 ? '' : 's'} hábil${habiles === 1 ? '' : 'es'} (lunes a ${sabadoHabil ? 'sábado' : 'viernes'})`,
    festivosTexto: festivos.length
      ? `Festivos que no cuentan: ${festivos.map((f) => `${formatShortDate(f.fecha)} (${f.nombre})`).join(', ')}`
      : null,
    regreso: formatShortDate(diaHabilSiguiente(hasta, sabadoHabil)),
  };
}
