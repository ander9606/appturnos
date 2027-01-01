import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import axios from 'axios';
import { toast } from 'sonner';
import { adminApi } from '../api/adminApi';
import type { Plan, ActualizarPlanPayload } from '../types';

function getErrMsg(err: unknown) {
  return axios.isAxiosError(err)
    ? (err.response?.data?.message as string | undefined) ?? 'Error'
    : 'Error inesperado';
}

export function useReportesGlobales() {
  return useQuery({
    queryKey: ['admin', 'reportes'],
    queryFn: adminApi.getReportes,
    staleTime: 60_000,
  });
}

export function useEmpresas(params?: { busqueda?: string; activo?: boolean; sumar_recargos?: boolean; page?: number; limit?: number }) {
  return useQuery({
    queryKey: ['admin', 'empresas', params],
    queryFn: () => adminApi.listarEmpresas({ limit: 50, ...params }),
    staleTime: 30_000,
  });
}

export function useEmpresa(id: number | null) {
  return useQuery({
    queryKey: ['admin', 'empresa', id],
    queryFn: () => adminApi.obtenerEmpresa(id!),
    enabled: id !== null,
    staleTime: 60_000,
  });
}

export function useCrearEmpresa() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: adminApi.crearEmpresa,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin', 'empresas'] });
      qc.invalidateQueries({ queryKey: ['admin', 'reportes'] });
      toast.success('Empresa creada');
    },
    onError: (err: unknown) => toast.error(getErrMsg(err)),
  });
}

export function useCambiarEstadoEmpresa() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, activo }: { id: number; activo: boolean }) => adminApi.cambiarEstado(id, activo),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin', 'empresas'] });
      qc.invalidateQueries({ queryKey: ['admin', 'reportes'] });
      toast.success('Estado actualizado');
    },
    onError: (err: unknown) => toast.error(getErrMsg(err)),
  });
}

export function useActualizarEmpresa(id: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => adminApi.actualizarEmpresa(id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin', 'empresa', id] });
      qc.invalidateQueries({ queryKey: ['admin', 'empresas'] });
      toast.success('Empresa actualizada');
    },
    onError: (err: unknown) => toast.error(getErrMsg(err)),
  });
}

export function useGestionarSuscripcion(id: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { plan?: Plan; vigente_hasta?: string | null; origen?: string }) =>
      adminApi.gestionarSuscripcion(id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin', 'empresa', id] });
      toast.success('Suscripción actualizada');
    },
    onError: (err: unknown) => toast.error(getErrMsg(err)),
  });
}

export function useGenerarLinkPago(id: number) {
  return useMutation({
    mutationFn: (data: { plan: Plan; meses: number }) => adminApi.generarLinkPago(id, data),
    onError: (err: unknown) => toast.error(getErrMsg(err)),
  });
}

export function useSmmlv() {
  return useQuery({ queryKey: ['admin', 'smmlv'], queryFn: adminApi.listarSmmlv, staleTime: 60_000 });
}

/** Vista previa solo cuando hay valores completos y válidos (no se pide en cada tecla inválida). */
export function useSmmlvVistaPrevia(smmlv: number, auxilio: number, habilitado: boolean) {
  return useQuery({
    queryKey: ['admin', 'smmlv', 'vista-previa', smmlv, auxilio],
    queryFn: () => adminApi.vistaPreviaSmmlv(smmlv, auxilio),
    enabled: habilitado,
  });
}

export function useCrearSmmlv() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: adminApi.crearSmmlv,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin', 'smmlv'] });
      toast.success('Vigencia guardada — se avisa por correo a los administradores de cada empresa');
    },
    onError: (err: unknown) => toast.error(getErrMsg(err)),
  });
}

export function usePlanes() {
  return useQuery({
    queryKey: ['admin', 'planes'],
    queryFn: adminApi.listarPlanes,
    staleTime: 60_000,
  });
}

export function useActualizarPlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ codigo, data }: { codigo: Plan; data: ActualizarPlanPayload }) => adminApi.actualizarPlan(codigo, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin', 'planes'] });
      qc.invalidateQueries({ queryKey: ['admin', 'reportes'] });
      toast.success('Plan actualizado — aplica a los próximos links de pago');
    },
    onError: (err: unknown) => toast.error(getErrMsg(err)),
  });
}

export function useWompiEventos(params?: { estado?: string; empresa_id?: number; page?: number; limit?: number }) {
  return useQuery({
    queryKey: ['admin', 'wompi-eventos', params],
    queryFn: () => adminApi.listarWompiEventos(params),
    staleTime: 30_000,
  });
}

export function useReintentarWompiEvento() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => adminApi.reintentarWompiEvento(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin', 'wompi-eventos'] });
      toast.success('Evento reintentado con éxito');
    },
    onError: (err: unknown) => toast.error(getErrMsg(err)),
  });
}
