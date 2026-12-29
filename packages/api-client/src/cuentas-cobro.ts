import { api } from './client';

/**
 * Avance del trabajador en un grupo de turnos, calculado al generar la cuenta. Cuenta solo SUS turnos del grupo
 * (confirmados, en curso, completados o fallidos), no los de otras personas.
 */
export interface GrupoProgreso {
  /** Turnos suyos en el grupo. */
  total: number;
  /** Los que caen dentro del período de la cuenta. */
  en_periodo: number;
  /** Los que quedan después del período (para la siguiente cuenta). */
  despues: number;
  /** Fecha (YYYY-MM-DD) del siguiente turno después del período; null si no hay. */
  proxima: string | null;
}

export interface CuentaCobroItem {
  asignacion_id: number;
  fecha: string;
  descripcion: string;
  cargo: string | null;
  lugar: string | null;
  hora_inicio: string | null;
  hora_fin: string | null;
  horas: number;
  valor_base: number;
  pago_extra: number;
  bono_monto: number;
  bono_motivo: string | null;
  valor: number;
  /** Grupo de turnos del turno cuando se generó la cuenta (queda fijo aunque luego renombren el grupo). Ausente si no tenía. */
  grupo_id?: number | null;
  grupo_nombre?: string | null;
  /** Avance del trabajador en ese grupo; solo viene en cuentas generadas con rango cerrado y grupos. */
  grupo_progreso?: GrupoProgreso | null;
}

export interface CuentaCobroResumen {
  id: number;
  numero_cuenta: string;
  /** 1 = cuenta original; 2+ = complementaria por la diferencia de un turno que cambió. */
  secuencia: number;
  fecha_inicio: string;
  fecha_fin: string;
  total_turnos: number;
  total_horas: number;
  valor_total: number;
  firmado_trabajador: boolean;
  firmado_at: string | null;
}

export interface CuentaCobro extends CuentaCobroResumen {
  empresa_id: number;
  periodo_id: number;
  trabajador_id: number;
  items: CuentaCobroItem[];
  firma_b64: string | null;
  created_at: string;
  trabajador_nombre: string;
  trabajador_apellido: string;
  trabajador_cedula: string;
  empresa_nombre: string;
  empresa_nit: string | null;
  /** Última firma guardada del trabajador — atajo para firmar sin redibujar. */
  trabajador_firma_guardada: string | null;
  trabajador_banco: string | null;
  trabajador_tipo_cuenta: string | null;
  trabajador_numero_cuenta: string | null;
}

export const cuentasCobroApi = {
  listar(): Promise<CuentaCobroResumen[]> {
    return api.get('/api/cuentas-cobro');
  },
  listarSinFirmar(): Promise<CuentaCobroResumen[]> {
    return api.get('/api/cuentas-cobro/sin-firmar');
  },
  obtener(id: number): Promise<CuentaCobro> {
    return api.get(`/api/cuentas-cobro/${id}`);
  },
  firmar(id: number, firma_b64: string): Promise<CuentaCobro> {
    return api.post(`/api/cuentas-cobro/${id}/firmar`, { firma_b64 });
  },
  /** Solo admin_empresa: genera las cuentas del período sin cerrarlo (idempotente). */
  generarParaPeriodo(periodoId: number): Promise<{ generadas: number; bloqueados: number }> {
    return api.post(`/api/cuentas-cobro/periodo/${periodoId}/regenerar`);
  },
};
