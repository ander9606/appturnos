import { SkeletonList } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
import { Text } from '@/components/ui/Text';
import { COLORS } from '@/lib/designTokens';
import React, { useState } from 'react';
import {
  View,
  FlatList,
  Pressable,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

import { usePeriodosEventual, usePeriodosNomina, useLiquidacionEventual, useLiquidarEventual } from '@/features/turnos/useTurnosEventual';
import { bogotaToday } from '@/lib/formatters';
import { Button } from '@/components/ui/Button';
import { useTheme } from '@/lib/theme';
import { useRoleGuard } from '@/components/RoleGuard';
import { useAuthStore } from '@/features/auth/useAuthStore';
import { confirm } from '@/lib/confirmDialog';
import type { LineaLiquidacionEventual, TurnoLiquidacionEventual } from '@api-client';

const TIPO_LABELS: Record<'mensual' | 'quincenal' | 'semanal' | 'trimestral', string> = {
  mensual: 'Período mensual',
  quincenal: 'Período quincenal',
  semanal: 'Período semanal',
  trimestral: 'Período trimestral',
};

function cop(n: number): string {
  return '$' + Math.round(n).toLocaleString('es-CO');
}

function formatRango(inicio: string, fin: string): string {
  const opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' };
  const i = new Date(inicio + 'T00:00:00').toLocaleDateString('es-CO', opts);
  const f = new Date(fin + 'T00:00:00').toLocaleDateString('es-CO', opts);
  return `${i} – ${f}`;
}

function fechaCorta(iso: string): string {
  return new Date(iso + 'T00:00:00').toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' });
}

function TurnoDetalleRow({ turno }: { turno: TurnoLiquidacionEventual }) {
  return (
    <View className="flex-row items-center justify-between gap-3 py-2">
      <View className="flex-1 gap-0.5">
        <Text className="text-sm text-foreground" numberOfLines={1}>{turno.titulo}</Text>
        <Text className="text-xs text-muted-foreground" numberOfLines={1}>
          {fechaCorta(turno.fecha)} · {turno.horas.toFixed(1)}h{turno.lugar ? ` · ${turno.lugar}` : ''}
          {turno.estado === 'fallido' ? ' · Compensado' : ''}
        </Text>
      </View>
      <Text className="text-sm font-semibold text-violet-700">{cop(turno.total)}</Text>
    </View>
  );
}

function LineaRow({ item }: { item: LineaLiquidacionEventual }) {
  const [abierta, setAbierta] = useState(false);
  const detalle = item.detalle ?? [];
  return (
    <Pressable
      onPress={() => setAbierta((v) => !v)}
      accessibilityRole="button"
      accessibilityState={{ expanded: abierta }}
      accessibilityLabel={`${item.nombre_completo}, ${item.turnos} turnos, ${cop(item.total)}`}
      className="bg-card rounded-2xl px-4 py-4 gap-1.5"
      style={{ elevation: 2, shadowColor: COLORS.shadow, shadowOpacity: 0.05, shadowRadius: 6, shadowOffset: { width: 0, height: 2 } }}
    >
      <View className="flex-row items-center justify-between gap-2">
        <Text className="text-sm font-semibold text-foreground flex-1" numberOfLines={1}>
          {item.nombre_completo}
        </Text>
        <Text className="text-base font-bold text-violet-700">{cop(item.total)}</Text>
      </View>
      <View className="flex-row items-center justify-between">
        <View className="flex-row gap-4">
          <View className="flex-row items-center gap-1">
            <Ionicons name="briefcase-outline" size={12} color={COLORS.placeholder} />
            <Text className="text-xs text-muted-foreground">{item.turnos} turno{item.turnos !== 1 ? 's' : ''}</Text>
          </View>
          <View className="flex-row items-center gap-1">
            <Ionicons name="time-outline" size={12} color={COLORS.placeholder} />
            <Text className="text-xs text-muted-foreground">{item.horas.toFixed(1)}h</Text>
          </View>
        </View>
        <Ionicons name={abierta ? 'chevron-up' : 'chevron-down'} size={16} color={COLORS.placeholder} />
      </View>
      {abierta && (
        <View className="mt-2 pt-1 border-t border-border">
          {detalle.map((t) => <TurnoDetalleRow key={t.asignacion_id} turno={t} />)}
        </View>
      )}
    </Pressable>
  );
}

export default function LiquidacionEventualScreen() {
  const theme = useTheme();
  const rol = useAuthStore((s) => s.usuario?.rol);
  const esTrabajador = rol === 'trabajador_nomina';
  const { data: periodos, isLoading: loadingPeriodo, refetch: refetchPeriodo } = usePeriodosEventual();
  // Solo trabajadores de nómina: el personal de apoyo se liquida en /liquidacion-turnos.
  const { data: historial } = usePeriodosNomina();
  const [seleccionadoId, setSeleccionadoId] = useState<number | null>(null);
  // Por defecto el activo; los chips permiten ir a trimestres ya vencidos.
  const periodo = historial?.find((p) => p.id === seleccionadoId) ?? periodos?.nomina;
  const { data: liquidacion, isLoading: loadingLiq, refetch: refetchLiq, isRefetching } = useLiquidacionEventual(periodo?.id ?? null);
  const liquidarMutation = useLiquidarEventual();

  const isLoading = loadingPeriodo || loadingLiq;
  const lineas = liquidacion?.lineas ?? [];
  const totalGeneral = liquidacion?.total_general ?? 0;

  const hoy = bogotaToday();
  const puedeL = !esTrabajador && periodo && periodo.estado === 'abierto' && periodo.fecha_fin < hoy;

  const denied = useRoleGuard(['admin_empresa', 'jefe_turnos', 'jefe_nomina', 'trabajador_nomina']);
  if (denied) return denied;

  async function handleLiquidar() {
    if (!periodo) return;
    const ok = await confirm({
      title: 'Liquidar período',
      message: `¿Confirmar el pago de ${cop(totalGeneral)} a ${lineas.length} trabajador${lineas.length !== 1 ? 'es' : ''}? Esta acción no se puede deshacer.`,
      confirmLabel: 'Liquidar',
      destructive: true,
    });
    if (ok) liquidarMutation.mutate(periodo.id);
  }

  return (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          headerTitle: 'Turnos eventuales',
          headerTitleStyle: { fontWeight: '700', fontSize: 17 },
          headerTintColor: COLORS.eventual,
          headerStyle: { backgroundColor: COLORS.white },
          headerShadowVisible: true,
        }}
      />

      <SafeAreaView className="flex-1 bg-background" edges={['bottom']}>
        {isLoading ? (
          <SkeletonList style={{ paddingHorizontal: 16, paddingTop: 12 }} />
        ) : !periodo ? (
          <View className="flex-1 justify-center">
            <EmptyState title="Sin período activo" message="No hay un período abierto para tu empresa." />
          </View>
        ) : (
          <FlatList
            data={lineas}
            keyExtractor={(item) => String(item.trabajador_id)}
            contentContainerStyle={{ padding: 20, gap: 10, paddingBottom: 40 }}
            showsVerticalScrollIndicator={false}
            refreshControl={
              <RefreshControl
                refreshing={isRefetching}
                onRefresh={() => { refetchPeriodo(); refetchLiq(); }}
                tintColor={COLORS.eventual}
                colors={[COLORS.eventual]}
              />
            }
            ListHeaderComponent={
              <View className="mb-2 gap-3">
                {historial && historial.length > 1 && (
                  <View className="flex-row flex-wrap gap-2">
                    {historial.map((p) => {
                      const sel = p.id === periodo.id;
                      return (
                        <Pressable
                          key={p.id}
                          onPress={() => setSeleccionadoId(p.id)}
                          accessibilityRole="button"
                          accessibilityState={{ selected: sel }}
                          accessibilityLabel={`Trimestre ${formatRango(p.fecha_inicio, p.fecha_fin)}`}
                          className={`px-3 py-1.5 rounded-xl border ${sel ? 'bg-violet-100 border-violet-300' : 'border-border'}`}
                        >
                          <Text className={`text-xs font-semibold ${sel ? 'text-violet-700' : 'text-muted-foreground'}`}>
                            {formatRango(p.fecha_inicio, p.fecha_fin)}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}

                {/* Período info */}
                <View className="bg-violet-50 border border-violet-200 rounded-2xl px-5 py-4 gap-2">
                  <View className="flex-row items-center justify-between">
                    <View>
                      <Text className="text-xs text-violet-500 uppercase tracking-wide font-medium">
                        {TIPO_LABELS[periodo.tipo]}
                      </Text>
                      <Text className="text-lg font-bold text-violet-700">
                        {formatRango(periodo.fecha_inicio, periodo.fecha_fin)}
                      </Text>
                    </View>
                    <View className={`px-3 py-1.5 rounded-xl ${periodo.estado === 'abierto' ? 'bg-green-100' : 'bg-gray-100'}`}>
                      <Text className={`text-xs font-semibold ${periodo.estado === 'abierto' ? 'text-green-700' : 'text-gray-500'}`}>
                        {periodo.estado === 'abierto' ? 'Abierto' : 'Liquidado'}
                      </Text>
                    </View>
                  </View>
                  <Text className="text-xs text-violet-400">{periodo.fecha_inicio} – {periodo.fecha_fin}</Text>
                </View>

                {/* Resumen global */}
                {lineas.length > 0 && (
                  <View className="rounded-2xl px-5 py-4 flex-row items-center justify-between bg-violet-100">
                    <View className="gap-0.5">
                      <Text className="text-xs font-medium text-violet-500">Total a pagar</Text>
                      <Text className="text-2xl font-bold text-violet-700">{cop(totalGeneral)}</Text>
                    </View>
                    <View className="items-end gap-0.5">
                      {!esTrabajador && (
                        <Text className="text-xs text-violet-500">{lineas.length} trabajador{lineas.length !== 1 ? 'es' : ''}</Text>
                      )}
                      <Text className="text-xs text-violet-500">
                        {lineas.reduce((s, l) => s + l.turnos, 0)} turnos
                      </Text>
                    </View>
                  </View>
                )}
              </View>
            }
            renderItem={({ item }) => <LineaRow item={item} />}
            ItemSeparatorComponent={() => <View className="h-0" />}
            ListEmptyComponent={
              <EmptyState
                title="Sin turnos eventuales"
                message={esTrabajador ? 'Aún no tienes turnos eventuales completados en este período.' : 'No hay turnos completados en este período.'}
              />
            }
            ListFooterComponent={
              puedeL ? (
                <View className="mt-4 gap-1">
                  <Button
                    label={liquidarMutation.isPending ? 'Liquidando…' : 'Liquidar período'}
                    variant="primary"
                    size="lg"
                    fullWidth
                    loading={liquidarMutation.isPending}
                    onPress={handleLiquidar}
                  />
                  {!liquidarMutation.isPending && (
                    <Text className="text-xs text-muted-foreground text-center">No se puede deshacer</Text>
                  )}
                </View>
              ) : null
            }
          />
        )}
      </SafeAreaView>
    </>
  );
}
