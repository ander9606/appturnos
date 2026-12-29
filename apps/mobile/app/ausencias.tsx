import { SkeletonList } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
import { Text } from '@/components/ui/Text';
import { Spinner } from '@/components/ui/Spinner';
import { COLORS } from '@/lib/designTokens';
import React, { useMemo } from 'react';
import {
  View, FlatList, TouchableOpacity, RefreshControl, } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuthStore } from '@/features/auth/useAuthStore';
import { useTheme } from '@/lib/theme';
import {
  useAusencias, useActualizarEstadoAusencia, useAcortarAusencia, useAnularAusencia,
} from '@/features/ausencias/useAusencias';
import { resumenVacaciones } from '@/features/ausencias/vacaciones';
import { Badge } from '@/components/ui/Badge';
import type { Ausencia } from '@api-client';
import { confirm } from '@/lib/confirmDialog';
import { showAlert } from '@/lib/alertDialog';
import { showToast } from '@/lib/toast';
import { apiErrorMessage } from '@/lib/apiErrorMessage';
import { bogotaToday, formatShortDate } from '@/lib/formatters';

const TIPO_LABEL: Record<string, string> = {
  vacaciones: 'Vacaciones',
  permiso:    'Permiso',
  incapacidad:'Incapacidad',
  otro:       'Otro',
};

const ESTADO_VARIANT: Record<string, 'warning' | 'success' | 'danger'> = {
  pendiente:  'warning',
  aprobada:   'success',
  rechazada:  'danger',
};

const ESTADO_LABEL: Record<string, string> = {
  pendiente:  'Pendiente',
  aprobada:   'Aprobada',
  rechazada:  'Rechazada',
};

const GESTORES = ['admin_empresa', 'jefe_turnos', 'jefe_nomina'];

const conAnio = (iso: string) => `${formatShortDate(iso)} ${iso.slice(0, 4)}`;
const diaAntes = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** Vigente = aprobada y todavía no termina: en curso o por venir. Va primero en la lista. */
const vigente = (a: Ausencia, hoy: string) => a.estado === 'aprobada' && a.fecha_fin >= hoy;

export default function AusenciasScreen() {
  const router  = useRouter();
  const theme   = useTheme();
  const rol     = useAuthStore((s) => s.usuario?.rol);
  const isGestor = GESTORES.includes(rol ?? '');
  const hoy = bogotaToday();

  const { data, isLoading, refetch, isRefetching } = useAusencias({ limit: 100 });
  const resolverM = useActualizarEstadoAusencia();
  const acortarM  = useAcortarAusencia();
  const anularM   = useAnularAusencia();

  async function handleResolver(ausencia: Ausencia, estado: 'aprobada' | 'rechazada') {
    const label = estado === 'aprobada' ? 'Aprobar' : 'Rechazar';
    const ok = await confirm({
      title: label,
      message: `¿${label} la solicitud de ${ausencia.trabajador_nombre ?? 'este trabajador'}?`,
      confirmLabel: label,
      destructive: estado === 'rechazada',
    });
    if (ok) resolverM.mutate({ id: ausencia.id, estado });
  }

  async function handleAnular(a: Ausencia) {
    const ok = await confirm({
      title: `Anular ${TIPO_LABEL[a.tipo]?.toLowerCase() ?? 'ausencia'}`,
      message: `${a.trabajador_nombre ?? 'El trabajador'} podrá volver a marcar ingreso desde hoy. Lo que ya se cerró en nómina no cambia.`,
      confirmLabel: 'Anular',
      destructive: true,
    });
    if (!ok) return;
    anularM.mutate(a.id, {
      onSuccess: () => showToast('Ausencia anulada.'),
      onError: (err) => showAlert('Error', apiErrorMessage(err, 'No se pudo anular.')),
    });
  }

  /** Volvió hoy: sus vacaciones terminan ayer y desde hoy puede marcar ingreso. */
  async function handleVolvioHoy(a: Ausencia) {
    const ayer = diaAntes(hoy);
    const ok = await confirm({
      title: 'Volvió hoy',
      message: `Las vacaciones de ${a.trabajador_nombre ?? 'el trabajador'} terminarán el ${conAnio(ayer)} y desde hoy podrá marcar ingreso.`,
      confirmLabel: 'Confirmar',
      variant: 'warning',
    });
    if (!ok) return;
    acortarM.mutate({ id: a.id, fecha_fin: ayer }, {
      onSuccess: () => showToast(`Ahora terminan el ${conAnio(ayer)}.`),
      onError: (err) => showAlert('Error', apiErrorMessage(err, 'No se pudo acortar.')),
    });
  }

  const ausencias = useMemo(() => {
    const lista = data?.data ?? [];
    return [...lista].sort((a, b) => Number(vigente(b, hoy)) - Number(vigente(a, hoy)));
  }, [data, hoy]);

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['bottom']}>
      <FlatList
        data={ausencias}
        keyExtractor={(a) => String(a.id)}
        contentContainerClassName="px-5 py-4 gap-3 pb-12"
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={isRefetching} onRefresh={refetch}
            tintColor={theme.primary} colors={[theme.primary]} />
        }
        ListHeaderComponent={
          <TouchableOpacity
            onPress={() => router.push('/ausencia-nueva')}
            className="mb-3 flex-row items-center justify-center gap-2 rounded-2xl py-3 border border-dashed border-primary/40 bg-primary/5"
          >
            <Ionicons name="add-circle-outline" size={18} color={theme.primary} />
            <Text className="text-sm font-semibold" style={{ color: theme.primary }}>
              {isGestor ? 'Registrar vacaciones o ausencia' : 'Nueva solicitud'}
            </Text>
          </TouchableOpacity>
        }
        ListEmptyComponent={
          isLoading ? (
            <SkeletonList style={{ paddingHorizontal: 16, paddingTop: 12 }} />
          ) : (
            <EmptyState title="Sin ausencias" />
          )
        }
        renderItem={({ item: a }) => {
          const enCurso = vigente(a, hoy) && a.fecha_inicio <= hoy;
          const resumen = a.tipo === 'vacaciones' && a.estado !== 'rechazada' ? resumenVacaciones(a.fecha_inicio, a.fecha_fin, data?.sabado_habil ?? true) : null;
          const gestionando = (acortarM.isPending && acortarM.variables?.id === a.id) || (anularM.isPending && anularM.variables === a.id);
          return (
          <View className="bg-card rounded-2xl px-4 py-4 gap-2 border border-border">
            <View className="flex-row items-start justify-between">
              <View className="flex-1 gap-0.5">
                {isGestor && a.trabajador_nombre && (
                  <Text className="text-xs font-semibold text-muted-foreground">
                    {a.trabajador_nombre} {a.trabajador_apellido}
                  </Text>
                )}
                <Text className="text-sm font-semibold text-foreground">{TIPO_LABEL[a.tipo] ?? a.tipo}</Text>
                <Text className="text-xs text-muted-foreground">{conAnio(a.fecha_inicio)} → {conAnio(a.fecha_fin)}</Text>
              </View>
              <Badge
                label={enCurso ? 'En curso' : vigente(a, hoy) ? 'Próxima' : ESTADO_LABEL[a.estado] ?? a.estado}
                variant={enCurso ? 'primary' : ESTADO_VARIANT[a.estado] ?? 'default'}
                size="sm"
              />
            </View>

            {resumen && (
              <View className="gap-0.5">
                <Text className="text-xs text-foreground">{resumen.habilesTexto} · regresa el {resumen.regreso}</Text>
                {resumen.festivosTexto && <Text className="text-xs text-muted-foreground">{resumen.festivosTexto}</Text>}
              </View>
            )}
            {a.motivo ? <Text className="text-xs text-muted-foreground">{a.motivo}</Text> : null}

            {isGestor && a.estado === 'pendiente' && (() => {
              const resolvingThis = resolverM.isPending && resolverM.variables?.id === a.id;
              return (
                <View className="flex-row gap-2 mt-1">
                  <TouchableOpacity
                    onPress={() => handleResolver(a, 'rechazada')}
                    disabled={resolverM.isPending}
                    className="flex-1 items-center py-2 rounded-xl bg-danger/10 disabled:opacity-40"
                  >
                    {resolvingThis
                      ? <Spinner size="small" color={COLORS.dangerDark} />
                      : <Text className="text-xs font-semibold text-danger">Rechazar</Text>}
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => handleResolver(a, 'aprobada')}
                    disabled={resolverM.isPending}
                    className="flex-1 items-center py-2 rounded-xl bg-success/10 disabled:opacity-40"
                  >
                    {resolvingThis
                      ? <Spinner size="small" color={COLORS.success} />
                      : <Text className="text-xs font-semibold text-success">Aprobar</Text>}
                  </TouchableOpacity>
                </View>
              );
            })()}

            {/* Vigente: volvió antes (si ya iba al menos un día) o ya no va (anular). */}
            {isGestor && vigente(a, hoy) && (
              <View className="flex-row gap-2 mt-1">
                {a.fecha_inicio < hoy && (
                  <TouchableOpacity
                    onPress={() => handleVolvioHoy(a)}
                    disabled={gestionando}
                    className="flex-1 items-center py-2 rounded-xl bg-muted disabled:opacity-40"
                    accessibilityLabel="Volvió hoy: terminar las vacaciones ayer"
                  >
                    <Text className="text-xs font-semibold text-foreground">Volvió hoy</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  onPress={() => handleAnular(a)}
                  disabled={gestionando}
                  className="flex-1 items-center py-2 rounded-xl bg-danger/10 disabled:opacity-40"
                >
                  {gestionando
                    ? <Spinner size="small" color={COLORS.dangerDark} />
                    : <Text className="text-xs font-semibold text-danger">Anular</Text>}
                </TouchableOpacity>
              </View>
            )}
          </View>
          );
        }}
      />
    </SafeAreaView>
  );
}
