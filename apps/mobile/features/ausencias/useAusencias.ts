import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ausenciasApi } from '@api-client';
import type { EstadoAusencia, CrearAusenciaPayload } from '@api-client';

const KEY = 'ausencias';

export function useAusencias(params: { estado?: EstadoAusencia; limit?: number } = {}) {
  return useQuery({
    queryKey: [KEY, params],
    queryFn: () => ausenciasApi.listar(params),
    staleTime: 60_000,
  });
}

export function useAusenciasPendientesCount(enabled = true) {
  return useQuery({
    queryKey: [KEY, 'pendientes-count'],
    queryFn: () => ausenciasApi.contarPendientes(),
    staleTime: 60_000,
    enabled,
  });
}

export function useCrearAusencia() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: CrearAusenciaPayload) => ausenciasApi.crear(payload),
    onSuccess: () => qc.invalidateQueries({ queryKey: [KEY] }),
  });
}

export function useActualizarEstadoAusencia() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, estado }: { id: number; estado: 'aprobada' | 'rechazada' }) =>
      ausenciasApi.actualizarEstado(id, estado),
    onSuccess: () => qc.invalidateQueries({ queryKey: [KEY] }),
  });
}

export function useAcortarAusencia() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, fecha_fin }: { id: number; fecha_fin: string }) => ausenciasApi.acortar(id, fecha_fin),
    onSuccess: () => qc.invalidateQueries({ queryKey: [KEY] }),
  });
}

export function useAnularAusencia() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => ausenciasApi.anular(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: [KEY] }),
  });
}
