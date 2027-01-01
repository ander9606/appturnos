import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { turnosEventualApi } from '@api-client';

const QK = {
  periodo: ['turnos-eventual', 'periodo'] as const,
  liquidacion: (id: number) => ['turnos-eventual', 'liquidacion', id] as const,
};

/** Devuelve los dos períodos activos: 'nomina' (trimestral) y 'turnos' (ciclo de la empresa). */
export function usePeriodosEventual(enabled = true) {
  return useQuery({
    queryKey: QK.periodo,
    queryFn:  () => turnosEventualApi.periodoActivo(),
    staleTime: 60_000,
    enabled,
  });
}

/** Trimestres (activo + vencidos) del segmento 'nomina', para consultar uno que ya pasó. */
export function usePeriodosNomina(enabled = true) {
  return useQuery({
    queryKey: ['turnos-eventual', 'periodos', 'nomina'] as const,
    queryFn:  () => turnosEventualApi.periodos('nomina'),
    staleTime: 60_000,
    enabled,
  });
}

export function useLiquidacionEventual(periodoId: number | null) {
  return useQuery({
    queryKey: QK.liquidacion(periodoId!),
    queryFn:  () => turnosEventualApi.liquidacion(periodoId!),
    enabled:  periodoId != null,
    staleTime: 60_000,
  });
}

export function useLiquidarEventual() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (periodoId: number) => turnosEventualApi.liquidar(periodoId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['turnos-eventual'] });
    },
  });
}
