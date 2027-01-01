import { api } from '@/shared/api/axios';
import type { EstadoPeriodo, TipoPeriodo, TipoDia, TipoDescuento, EstadoDescuento, EstadoCompensatorio, Ausencia, TipoAusencia } from '../types';

export const nominaApi = {
  listarPeriodos: (params?: { estado?: EstadoPeriodo; fecha_desde?: string; fecha_hasta?: string; page?: number; limit?: number; conTotales?: boolean }) =>
    api.get('/nomina/periodos', { params }).then(r => r.data),

  crearPeriodo: (data: { fecha_inicio: string; fecha_fin: string; tipo?: TipoPeriodo }) =>
    api.post('/nomina/periodos', data).then(r => r.data),

  cerrarPeriodo: (id: number) =>
    api.post(`/nomina/periodos/${id}/cerrar`).then(r => r.data),

  // Vive en el módulo cuentas-cobro; solo admin_empresa. No cierra el período.
  generarCuentasCobro: (id: number) =>
    api.post<{ data: { generadas: number; bloqueados: number } }>(`/cuentas-cobro/periodo/${id}/regenerar`).then(r => r.data.data),

  liquidarPeriodo: (id: number) =>
    api.post(`/nomina/periodos/${id}/liquidar`).then(r => r.data),

  listarRegistros: (params: { periodo_id?: number; trabajador_id?: number; fecha?: string; fecha_desde?: string; fecha_hasta?: string; sospechoso?: boolean; page?: number; limit?: number }) =>
    api.get('/nomina/registros', { params: { ...params, sospechoso: params.sospechoso === undefined ? undefined : (params.sospechoso ? '1' : '0') } }).then(r => r.data),

  crearRegistro: (data: { periodo_id: number; fecha: string; hora_entrada?: string; hora_salida?: string; trabajador_id: number; novedad?: string; tipo_dia?: TipoDia; compensatorio_id?: number }) =>
    api.post('/nomina/registros', data).then(r => r.data),

  corregirRegistro: (id: number, data: {
    hora_entrada?: string | null;
    hora_salida?: string | null;
    novedad?: string;
    tipo_dia?: TipoDia;
    /** Al pasar el día a 'compensatorio': cuál descanso pendiente se descuenta (si falta, el más antiguo que sirva). */
    compensatorio_id?: number;
    /** Día con reingreso (Registro.sesiones > 1): la lista COMPLETA de sesiones, en orden; reemplaza a hora_entrada/hora_salida. */
    sesiones?: { hora_entrada: string; hora_salida?: string | null }[];
  }) =>
    api.put(`/nomina/registros/${id}`, data).then(r => r.data),

  descartarSospechoso: (id: number) =>
    api.put(`/nomina/registros/${id}/sospechoso/descartar`).then(r => r.data),

  obtenerLiquidacion: (periodoId: number) =>
    api.get(`/nomina/liquidacion/${periodoId}`).then(r => r.data),

  exportarLiquidacion: (periodoId: number) =>
    api.get(`/nomina/liquidacion/${periodoId}/export`, { responseType: 'blob' }),

  // Ausencias (vacaciones, permisos…) — viven en /ausencias; el gestor ve las de toda la empresa.
  /** `sabado_habil`: si el sábado cuenta como hábil al contar vacaciones (jornada de la empresa). */
  listarAusencias: () =>
    api.get<{ data: { data: Ausencia[]; sabado_habil?: boolean } }>('/ausencias', { params: { limit: 100 } }).then(r => r.data.data),
  /** El gestor la registra para un trabajador y queda aprobada de una vez. */
  registrarAusencia: (data: { trabajador_id: number; tipo: TipoAusencia; fecha_inicio: string; fecha_fin: string; motivo?: string }) =>
    api.post('/ausencias', data).then(r => r.data),
  resolverAusencia: (id: number, estado: 'aprobada' | 'rechazada') =>
    api.patch(`/ausencias/${id}/estado`, { estado }).then(r => r.data),
  /** Volvió antes: `fecha_fin` es su nuevo último día de ausencia. */
  acortarAusencia: (id: number, fecha_fin: string) =>
    api.patch(`/ausencias/${id}/fin`, { fecha_fin }).then(r => r.data),
  anularAusencia: (id: number) =>
    api.patch(`/ausencias/${id}/anular`).then(r => r.data),
  /** Activos de nómina y 'ambos' (el filtro tipo del backend es exacto, así que se filtra aquí). */
  listarTrabajadoresConVacaciones: () =>
    api.get('/trabajadores', { params: { activo: true, limit: 100 } })
      .then(r => (r.data.data.data as { id: number; nombre: string; apellido: string; cargo: string | null; tipo: string }[]).filter(t => t.tipo !== 'turnos')),

  listarTrabajadores: () =>
    api.get('/trabajadores', { params: { tipo: 'nomina', activo: true, limit: 100 } }).then(r => r.data),

  listarDescuentos: (params?: { periodo_id?: number; estado?: EstadoDescuento }) =>
    api.get('/nomina/descuentos', { params }).then(r => r.data),

  crearDescuento: (data: { trabajador_id: number; periodo_id: number; tipo: TipoDescuento; motivo: string; monto: number }) =>
    api.post('/nomina/descuentos', data).then(r => r.data),

  eliminarDescuento: (id: number) =>
    api.delete(`/nomina/descuentos/${id}`).then(r => r.data),

  listarCompensatorios: (params?: { estado?: EstadoCompensatorio }) =>
    api.get('/nomina/compensatorios', { params }).then(r => r.data),

  asignarCompensatorio: (id: number, fechaAsignada: string) =>
    api.put(`/nomina/compensatorios/${id}/asignar`, { fechaAsignada }).then(r => r.data),

  reasignarCompensatorio: (id: number, fechaAsignada: string) =>
    api.put(`/nomina/compensatorios/${id}/reasignar`, { fechaAsignada }).then(r => r.data),

  rangoCompensatorio: (id: number) =>
    api.get(`/nomina/compensatorios/${id}/rango`).then(r => r.data),

  // Turnos eventuales (extra) del segmento 'nomina' — trabajadores de nómina que
  // además toman turnos ocasionales, pagados como bono trimestral (no contrato).
  periodoActivoEventual: () =>
    api.get('/turnos/eventual/periodo-activo').then(r => r.data),

  periodosEventual: () =>
    api.get('/turnos/eventual/periodos', { params: { segmento: 'nomina' } }).then(r => r.data),

  liquidacionEventual: (periodoId: number) =>
    api.get(`/turnos/eventual/${periodoId}/liquidacion`).then(r => r.data),

  liquidarEventual: (periodoId: number) =>
    api.post(`/turnos/eventual/${periodoId}/liquidar`).then(r => r.data),
};
