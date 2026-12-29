import { SkeletonList } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
import { Text } from '@/components/ui/Text';
import { ErrorState } from '@/components/ui/ErrorState';
import React, { useState, useMemo, useCallback } from 'react';
import {
  View, FlatList, RefreshControl, TouchableOpacity,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useLiquidacionTurnos } from '@/features/turnos/useTurnos';
import { useTheme } from '@/lib/theme';
import { formatCOP } from '@/lib/formatters';
import { usePeriodos } from './useNomina';
import { TipoPeriodoBadge } from './TipoPeriodoBadge';
import { PeriodoSelector } from './PeriodoSelector';
import { fmtPeriodo } from './trabajador/nominaTrabajadorUtils';
import { LiquidacionTrabajadorCard } from './LiquidacionTrabajadorCard';
import { useAuthStore } from '@/features/auth/useAuthStore';
import { cuentasCobroApi } from '@api-client';
import { confirm } from '@/lib/confirmDialog';
import { showAlert } from '@/lib/alertDialog';
import { showToast } from '@/lib/toast';
import { Ionicons } from '@expo/vector-icons';

export function NominaGestorTurnosView() {
  const theme = useTheme();

  // periodos_nomina ya viene ordenado fecha_inicio DESC — [0] es el actual.
  const { data: periodosResp, refetch: refetchPeriodos } = usePeriodos();
  const periodos = periodosResp?.data ?? [];

  const [periodoId, setPeriodoId] = useState<number | undefined>(undefined);
  const activePeriodoId = periodoId ?? periodos[0]?.id;
  const periodo = periodos.find((p) => p.id === activePeriodoId);

  const { data, isLoading, isError, error, refetch, isRefetching } = useLiquidacionTurnos({
    fecha_inicio: periodo?.fecha_inicio ?? '',
    fecha_fin:    periodo?.fecha_fin ?? '',
  }, { enabled: periodo !== undefined });

  const trabajadores = data ?? [];

  const totales = useMemo(() => trabajadores.reduce(
    (acc, w) => ({
      trabajadores: acc.trabajadores + 1,
      turnos:       acc.turnos + w.total_turnos,
      horas:        acc.horas  + Number(w.total_horas),
      pago:         acc.pago   + Number(w.pago_total),
      extra:        acc.extra  + Number(w.pago_extra),
    }),
    { trabajadores: 0, turnos: 0, horas: 0, pago: 0, extra: 0 }
  ), [trabajadores]);

  // Sin refetchPeriodos, un cambio de tipo_liquidacion (mensual → quincenal)
  // queda invisible en esta pantalla hasta reiniciar la app.
  const onRefresh = useCallback(() => { refetch(); refetchPeriodos(); }, [refetch, refetchPeriodos]);

  // Generar cuentas de cobro sin cerrar el período (p. ej. fin de año): decisión solo del admin.
  const esAdmin = useAuthStore((s) => s.usuario?.rol) === 'admin_empresa';
  const [generando, setGenerando] = useState(false);
  const generarCuentas = useCallback(async () => {
    if (!periodo) return;
    const ok = await confirm({
      title: 'Generar cuentas de cobro',
      message: `Se generarán ya las cuentas de cobro del período ${fmtPeriodo(periodo)} con los turnos firmados hasta hoy, `
        + 'y se avisará a cada trabajador para que firme la suya. El período sigue abierto: si después hay más turnos, '
        + 'al cerrarlo saldrá una cuenta complementaria por la diferencia.',
      confirmLabel: 'Generar cuentas',
      variant: 'warning',
    });
    if (!ok) return;
    setGenerando(true);
    try {
      const { generadas, bloqueados } = await cuentasCobroApi.generarParaPeriodo(periodo.id);
      const msg = `${generadas} cuenta${generadas !== 1 ? 's' : ''} de cobro generada${generadas !== 1 ? 's' : ''}`;
      if (bloqueados > 0) showToast(`${msg}. ${bloqueados} trabajador${bloqueados !== 1 ? 'es' : ''} con turnos sin firmar: ya se les avisó.`, 'warning');
      else showToast(msg);
      refetch();
    } catch (e) {
      showAlert('No se pudieron generar las cuentas', e instanceof Error ? e.message : undefined);
    } finally {
      setGenerando(false);
    }
  }, [periodo, refetch]);

  if (isLoading) {
    return (
      <SafeAreaView className="flex-1 bg-background" edges={['top']}>
        <SkeletonList style={{ paddingHorizontal: 16, paddingTop: 12 }} />
      </SafeAreaView>
    );
  }

  if (isError) {
    return (
      <SafeAreaView className="flex-1 bg-background items-center justify-center gap-3 px-8" edges={['top']}>
        <ErrorState error={error} onRetry={refetch} fallback="Error al cargar datos" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <FlatList
        data={trabajadores}
        keyExtractor={(item) => String(item.trabajador_id)}
        renderItem={({ item }) => (
          <LiquidacionTrabajadorCard trabajador={item} primaryColor={theme.primary} />
        )}
        contentContainerClassName="gap-2 pb-8"
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={isRefetching} onRefresh={onRefresh}
            tintColor={theme.primary} colors={[theme.primary]} />
        }
        ListHeaderComponent={
          <View className="gap-4 pb-2">
            <View className="pt-4 pb-6 px-6 rounded-b-[28px] gap-3"
              style={{ backgroundColor: theme.primary }}>
              <Text className="text-white/80 text-xs font-medium uppercase tracking-wide">
                Liquidación de Turnos
              </Text>

              {/* Selector de período */}
              <View className="flex-row items-center gap-2">
                <View className="flex-1">
                  <PeriodoSelector periodos={periodos} activeId={activePeriodoId} onSelect={setPeriodoId} variant="onColor" />
                </View>
                {periodo && <TipoPeriodoBadge tipo={periodo.tipo} />}
              </View>

              {/* Resumen */}
              <View className="flex-row gap-2 mt-1">
                <View className="flex-1 bg-white/15 rounded-2xl px-3 py-2.5 gap-0.5">
                  <Text className="text-white text-lg font-extrabold">{totales.turnos}</Text>
                  <Text className="text-white/70 text-[10px]">Turnos</Text>
                </View>
                <View className="flex-1 bg-white/15 rounded-2xl px-3 py-2.5 gap-0.5">
                  <Text className="text-white text-lg font-extrabold">{totales.horas.toFixed(1)}h</Text>
                  <Text className="text-white/70 text-[10px]">Horas</Text>
                </View>
                <View className="flex-[1.6] bg-white/25 rounded-2xl px-3 py-2.5 gap-0.5">
                  <Text className="text-white text-lg font-extrabold">
                    {formatCOP(totales.pago)}
                  </Text>
                  <Text className="text-white/70 text-[10px]">
                    {totales.extra > 0 ? `+${formatCOP(totales.extra)} extra` : 'Total a pagar'}
                  </Text>
                </View>
              </View>
            </View>

            {esAdmin && periodo?.estado === 'abierto' && (
              <TouchableOpacity
                onPress={generarCuentas}
                disabled={generando}
                accessibilityRole="button"
                accessibilityLabel="Generar cuentas de cobro sin cerrar el período"
                className="mx-5 flex-row items-center justify-center gap-2 border border-border bg-card rounded-xl py-3"
                style={{ opacity: generando ? 0.5 : 1 }}
              >
                <Ionicons name="document-text-outline" size={16} color={theme.primary} />
                <Text className="text-sm font-semibold text-primary">
                  {generando ? 'Generando…' : 'Generar cuentas de cobro'}
                </Text>
              </TouchableOpacity>
            )}

            {trabajadores.length > 0 && (
              <View className="px-5 flex-row items-center justify-between">
                <Text className="text-sm font-semibold text-foreground">
                  {totales.trabajadores} empleado{totales.trabajadores !== 1 ? 's' : ''}
                </Text>
                <Text className="text-xs text-muted-foreground">Toca para ver detalle</Text>
              </View>
            )}
          </View>
        }
        ListEmptyComponent={
          <EmptyState
            title="Sin turnos completados"
            message={`No hay turnos completados en el período ${periodo ? fmtPeriodo(periodo) : 'actual'}.`}
          />
        }
        ItemSeparatorComponent={() => <View className="h-2" />}
        contentContainerStyle={{ paddingHorizontal: 20 }}
      />
    </SafeAreaView>
  );
}
