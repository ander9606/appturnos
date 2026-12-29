import type { Periodo } from '../types';
import { useCerrarPeriodo, useLiquidarPeriodo, useGenerarCuentasCobro } from '../hooks/useNomina';
import { ConfirmModal } from '@/shared/components/ConfirmModal';
import { fmtDate } from '@/shared/lib/format';

export type AccionPeriodo = { type: 'cerrar' | 'liquidar' | 'cuentas'; periodo: Pick<Periodo, 'id' | 'fecha_inicio' | 'fecha_fin'> };

/** Confirmación de Cerrar / Liquidar / Generar cuentas de cobro — la misma en la lista de períodos y en el detalle. */
export function ConfirmarAccionPeriodo({ accion, onDone }: { accion: AccionPeriodo; onDone: () => void }) {
  const mutaciones = { cerrar: useCerrarPeriodo(), liquidar: useLiquidarPeriodo(), cuentas: useGenerarCuentasCobro() };
  const { type, periodo } = accion;
  const rango = `${fmtDate(periodo.fecha_inicio)} — ${fmtDate(periodo.fecha_fin)}`;
  const mutation = mutaciones[type];
  const textos = {
    cerrar: {
      title: 'Cerrar período',
      detail: `Se congelará el valor hora de todos los registros de ${rango}. Ya no se podrán editar registros de este período.`,
      confirm: 'Cerrar período',
    },
    liquidar: {
      title: 'Liquidar período',
      detail: `Se marcará como pagado el período ${rango}. Esta acción no se puede deshacer.`,
      confirm: 'Marcar liquidado',
    },
    cuentas: {
      title: 'Generar cuentas de cobro',
      detail: `Se generarán ya las cuentas de cobro de ${rango} con los turnos firmados hasta hoy, y se avisará a cada trabajador para que firme la suya. `
        + 'El período sigue abierto: si después hay más turnos, al cerrarlo saldrá una cuenta complementaria por la diferencia.',
      confirm: 'Generar cuentas',
    },
  }[type];
  return (
    <ConfirmModal
      title={textos.title}
      detail={textos.detail}
      confirmLabel={textos.confirm}
      pending={mutation.isPending}
      onCancel={onDone}
      onConfirm={() => mutation.mutate(periodo.id, { onSuccess: onDone })}
    />
  );
}
