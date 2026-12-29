import { api } from './client';

// ── Tipos ─────────────────────────────────────────────────────────────────

export interface ReporteRango {
  desde: string;
  hasta: string;
}

export interface AsistenciaTurno {
  trabajador_id: number;
  nombre: string;
  apellido: string | null;
  total_turnos: number;
  completados: number;
  no_presentados: number;
  en_progreso: number;
  confirmados: number;
}

export interface AsistenciaNomina {
  trabajador_id: number;
  nombre: string;
  apellido: string | null;
  dias_registrados: number;
}

export interface AsistenciaResponse {
  rango: ReporteRango;
  turnos: AsistenciaTurno[];
  nomina: AsistenciaNomina[];
}

export interface CostoNominaDetalle {
  trabajador_id: number;
  nombre: string;
  apellido: string | null;
  total: number;
}

export interface CostosResponse {
  rango: ReporteRango;
  turnos: { turnos_completados: number; costo: number };
  /** null para quien no ve pagos individuales (jefe_turnos). */
  nomina: { trabajadores: number; costo: number; detalle: CostoNominaDetalle[] } | null;
  costo_total: number;
}

export type NivelInsight = 'alerta' | 'aviso' | 'info' | 'ok';

export interface ResumenInsight {
  id: string;
  nivel: NivelInsight;
  texto: string;
}

/** Costo de un lado (turnos o nómina) contra el período anterior de ese mismo lado. */
export interface CostoComparado {
  total: number;
  previo: number;
  /** null si el período anterior no tuvo costo (no hay base de comparación). */
  delta_pct: number | null;
}

/** Calificaciones (0 a 5) que los gestores dan a los turnos completados; solo las manuales. */
export interface CalificacionesTurnos {
  /** null si no hubo calificaciones en el período. */
  promedio: number | null;
  /** Promedio del período anterior; delta = promedio − previo (null si falta alguno). */
  previo: number | null;
  delta: number | null;
  calificadas: number;
  /** Turnos completados que todavía no tienen calificación. */
  sin_calificar: number;
  /** Cuántas calificaciones hubo de cada estrella. */
  distribucion: { 1: number; 2: number; 3: number; 4: number; 5: number };
}

export interface ResumenTurnos {
  costo: CostoComparado;
  desglose: { tarifas: number; bonos: number };
  convocados: number;
  completados: number;
  no_presentados: number;
  cobertura: { plazas: number; cubiertas: number; pct: number | null };
  calificaciones: CalificacionesTurnos;
  insights: ResumenInsight[];
}

export interface ResumenNomina {
  costo: CostoComparado;
  desglose: { ordinario: number; nocturno: number; extras: number; festivo: number; vacaciones?: number };
  insights: ResumenInsight[];
}

/** Turnos y nómina se analizan por separado y no se suman. */
export interface ResumenPeriodoResponse {
  rango: ReporteRango;
  /** Período anterior de igual duración, contra el que se compara. */
  previo: ReporteRango;
  turnos: ResumenTurnos;
  /** null para quien no ve nómina (jefe_turnos). */
  nomina: ResumenNomina | null;
}

export interface HorasPersona {
  trabajador_id: number;
  nombre: string;
  apellido: string | null;
  horas: number;
  dias: number;
  prom_dia: number;
  prom_semana: number;
}

/** Promedio de calificaciones de una persona en el período y cuántas son. */
export interface CalificacionPersona { promedio: number; n: number }

export interface PersonaCalificada {
  trabajador_id: number;
  nombre: string;
  apellido: string | null;
  n: number;
  promedio: number;
}

export interface PersonaCargo {
  trabajador_id: number;
  nombre: string;
  apellido: string | null;
  turnos: number;
  pago: number;
  /** null si no tuvo calificaciones en el período. */
  calificacion: CalificacionPersona | null;
}

export interface CargoTurnos {
  cargo_id: number;
  cargo: string;
  /** Ordenadas por pago, de más a menos. turnos = 0 → ya hizo este cargo (últimos 6 meses) pero no tuvo turnos. */
  personas: PersonaCargo[];
  total_turnos: number;
  total_pago: number;
  /** false con menos de 4 personas: no tiene sentido pedir rotación (jefes, encargados). */
  rotable: boolean;
}

export interface ExtremoJornada {
  trabajador_id: number;
  nombre: string;
  apellido: string | null;
  fecha: string;
  horas: number;
}

export interface ResumenJornadas {
  jornadas: number;
  /** Horas promedio de una jornada (solo días/turnos con horas). */
  promedio: number;
  mas_larga: ExtremoJornada | null;
  mas_corta: ExtremoJornada | null;
}

export interface PersonasResponse {
  rango: ReporteRango;
  turnos: {
    /** Duración de los turnos completados; null si no hubo. */
    jornadas: ResumenJornadas | null;
    cargos: CargoTurnos[];
    /** Solo con 3 o más calificaciones en el período; "peores" son los de menor promedio entre el resto. */
    calificaciones: { mejores: PersonaCalificada[]; peores: PersonaCalificada[] };
    insights: ResumenInsight[];
  };
  /** null para quien no ve nómina (jefe_turnos). */
  nomina: {
    /** Duración de los días trabajados; null si no hubo. */
    jornadas: ResumenJornadas | null;
    horas: {
      prom_semana_equipo: number | null;
      /** Solo quienes tienen 3 o más días con horas. */
      ranking: HorasPersona[];
      mas: HorasPersona[];
      menos: HorasPersona[];
    };
    insights: ResumenInsight[];
  } | null;
}

export interface TurnoHistorial {
  id: number;
  fecha: string;
  hora_inicio: string;
  hora_fin: string;
  pago_total: number;
  estado: string;
}

export interface RegistroHistorial {
  id: number;
  fecha: string;
  hora_entrada: string | null;
  hora_salida: string | null;
  tipo_dia: string;
  novedad: string | null;
}

export interface HistorialTrabajadorResponse {
  trabajador: {
    id: number;
    nombre: string;
    apellido: string | null;
    cedula: string | null;
    tipo: string;
    cargo: string | null;
  };
  rango: ReporteRango;
  turnos: TurnoHistorial[];
  registros_nomina: RegistroHistorial[];
  resumen: { total_turnos: number; pago_turnos: number; dias_nomina: number };
}

/** Un grupo (evento, obra…) con turnos en el período. */
export interface GrupoReporte {
  grupo_id: number;
  nombre: string;
  estado: 'activo' | 'cerrado';
  /** Turnos del grupo en el rango (sin cancelados ni borradores). */
  turnos: number;
  convocados: number;
  completados: number;
  no_presentados: number;
  /** Lo pagado por turnos completados (con bonos): el mismo costo del resumen de Turnos. */
  costo: number;
  plazas: number;
  cubiertas: number;
  /** Parte del costo de turnos del período; null si no hubo costo. */
  pct: number | null;
}

/** GET /api/reportes/grupos — solo existe para empresas que usan grupos de turnos (si no, 403). */
export interface GruposReporteResponse {
  rango: ReporteRango;
  costo_total: number;
  /** Turnos completados que no pertenecen a ningún grupo. */
  sin_grupo: { completados: number; costo: number };
  grupos: GrupoReporte[];
}

export interface ReporteParams {
  desde: string;
  hasta: string;
}

// ── API ───────────────────────────────────────────────────────────────────

export const reportesApi = {
  asistencia(params: ReporteParams): Promise<AsistenciaResponse> {
    const qs = new URLSearchParams({ desde: params.desde, hasta: params.hasta });
    return api.get<AsistenciaResponse>(`/api/reportes/asistencia?${qs}`);
  },

  resumen(params: ReporteParams): Promise<ResumenPeriodoResponse> {
    const qs = new URLSearchParams({ desde: params.desde, hasta: params.hasta });
    return api.get<ResumenPeriodoResponse>(`/api/reportes/resumen?${qs}`);
  },

  personas(params: ReporteParams): Promise<PersonasResponse> {
    const qs = new URLSearchParams({ desde: params.desde, hasta: params.hasta });
    return api.get<PersonasResponse>(`/api/reportes/personas?${qs}`);
  },

  grupos(params: ReporteParams): Promise<GruposReporteResponse> {
    const qs = new URLSearchParams({ desde: params.desde, hasta: params.hasta });
    return api.get<GruposReporteResponse>(`/api/reportes/grupos?${qs}`);
  },

  costos(params: ReporteParams): Promise<CostosResponse> {
    const qs = new URLSearchParams({ desde: params.desde, hasta: params.hasta });
    return api.get<CostosResponse>(`/api/reportes/costos?${qs}`);
  },

  historialTrabajador(trabajadorId: number, params: ReporteParams): Promise<HistorialTrabajadorResponse> {
    const qs = new URLSearchParams({ desde: params.desde, hasta: params.hasta });
    return api.get<HistorialTrabajadorResponse>(`/api/reportes/trabajador/${trabajadorId}?${qs}`);
  },
};
