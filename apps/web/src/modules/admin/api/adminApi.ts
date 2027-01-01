import { api } from '@/shared/api/axios';
import type { EmpresaAdmin, Plan, PlanConfig, ActualizarPlanPayload, SmmlvVigencia, SmmlvVistaPrevia } from '../types';

export const adminApi = {
  getReportes: () =>
    api.get('/admin/reportes/global').then(r => r.data),

  listarEmpresas: (params?: { busqueda?: string; activo?: boolean; sumar_recargos?: boolean; page?: number; limit?: number }) =>
    api.get('/admin/empresas', { params }).then(r => r.data),

  obtenerEmpresa: (id: number) =>
    api.get<{ data: EmpresaAdmin }>(`/admin/empresas/${id}`).then(r => r.data),

  crearEmpresa: (data: { nombre: string; slug: string; nit?: string; ciudad?: string; plan?: Plan; descripcion?: string }) =>
    api.post('/admin/empresas', data).then(r => r.data),

  actualizarEmpresa: (id: number, data: Record<string, unknown>) =>
    api.put(`/admin/empresas/${id}`, data).then(r => r.data),

  cambiarEstado: (id: number, activo: boolean) =>
    api.patch(`/admin/empresas/${id}/estado`, { activo }).then(r => r.data),

  gestionarSuscripcion: (id: number, data: { plan?: Plan; vigente_hasta?: string | null; origen?: string }) =>
    api.patch(`/admin/empresas/${id}/suscripcion`, data).then(r => r.data),

  generarLinkPago: (id: number, data: { plan: Plan; meses: number }) =>
    api.post(`/admin/empresas/${id}/link-pago`, data).then(r => r.data),

  listarSmmlv: () =>
    api.get<{ data: SmmlvVigencia[] }>('/admin/smmlv').then(r => r.data),

  vistaPreviaSmmlv: (smmlv: number, auxilio: number) =>
    api.get<{ data: SmmlvVistaPrevia }>('/admin/smmlv/vista-previa', { params: { smmlv, auxilio } }).then(r => r.data),

  crearSmmlv: (data: { desde: string; smmlv: number; auxilio: number }) =>
    api.post<{ data: SmmlvVigencia[] }>('/admin/smmlv', data).then(r => r.data),

  listarPlanes: () =>
    api.get<{ data: PlanConfig[] }>('/admin/planes').then(r => r.data),

  actualizarPlan: (codigo: Plan, data: ActualizarPlanPayload) =>
    api.put<{ data: PlanConfig[] }>(`/admin/planes/${codigo}`, data).then(r => r.data),

  listarWompiEventos: (params?: { estado?: string; empresa_id?: number; page?: number; limit?: number }) =>
    api.get('/admin/wompi-eventos', { params }).then((r: any) => r.data),

  reintentarWompiEvento: (id: number) =>
    api.post(`/admin/wompi-eventos/${id}/reintentar`).then((r: any) => r.data),

  /** PDF de la cuenta de cobro (persona natural) de un pago ya procesado. */
  descargarCuentaCobroWompi: (id: number) =>
    api.get(`/admin/wompi-eventos/${id}/cuenta-cobro`, { responseType: 'blob' }).then(r => r.data as Blob),

  /**
   * Cuenta de cobro del período vigente actual de la empresa, sin depender de un evento
   * Wompi puntual. `meses` (1 o 12) corrige a mano la modalidad cuando la autodetectada
   * (suscripcion_meses o el último pago Wompi) está mal — omitido, se autodetecta.
   */
  descargarCuentaCobroEmpresa: (empresaId: number, meses?: 1 | 12) =>
    api.get(`/admin/empresas/${empresaId}/cuenta-cobro`, { responseType: 'blob', params: meses ? { meses } : undefined }).then(r => r.data as Blob),
};
