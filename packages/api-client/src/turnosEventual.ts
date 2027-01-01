import { api } from './client';

export type SegmentoTurnoEventual = 'nomina' | 'turnos';

export interface PeriodoTurnoEventual {
  id: number;
  empresa_id: number;
  segmento: SegmentoTurnoEventual;
  tipo: 'mensual' | 'quincenal' | 'semanal' | 'trimestral';
  fecha_inicio: string; // YYYY-MM-DD
  fecha_fin: string;
  estado: 'abierto' | 'liquidado';
  created_at: string;
}

export interface PeriodosEventualActivos {
  /** Trabajadores de nómina con turnos recurrentes ocasionales — ciclo trimestral. */
  nomina: PeriodoTurnoEventual;
  /** Personal de apoyo 100% turnos — sigue el ciclo de liquidación de la empresa. */
  turnos: PeriodoTurnoEventual;
}

/** Un turno que compone una línea de la liquidación. */
export interface TurnoLiquidacionEventual {
  asignacion_id: number;
  trabajador_id: number;
  titulo: string;
  lugar: string | null;
  fecha: string; // YYYY-MM-DD
  estado: 'completado' | 'fallido';
  horas: number;
  total: number;
}

export interface LineaLiquidacionEventual {
  trabajador_id: number;
  nombre_completo: string;
  turnos: number;
  horas: number;
  total: number;
  detalle: TurnoLiquidacionEventual[];
}

export interface LiquidacionEventualResponse {
  periodo: PeriodoTurnoEventual;
  lineas: LineaLiquidacionEventual[];
  total_general: number;
}

export const turnosEventualApi = {
  periodoActivo(): Promise<PeriodosEventualActivos> {
    return api.get<PeriodosEventualActivos>('/api/turnos/eventual/periodo-activo');
  },

  /** Períodos del segmento (activo + vencidos), el más reciente primero. */
  periodos(segmento: SegmentoTurnoEventual = 'nomina'): Promise<PeriodoTurnoEventual[]> {
    return api.get<PeriodoTurnoEventual[]>(`/api/turnos/eventual/periodos?segmento=${segmento}`);
  },

  liquidacion(periodoId: number): Promise<LiquidacionEventualResponse> {
    return api.get<LiquidacionEventualResponse>(`/api/turnos/eventual/${periodoId}/liquidacion`);
  },

  liquidar(periodoId: number): Promise<PeriodoTurnoEventual> {
    return api.post<PeriodoTurnoEventual>(`/api/turnos/eventual/${periodoId}/liquidar`, {});
  },
};
