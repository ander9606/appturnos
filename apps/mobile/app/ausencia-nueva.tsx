import { Text, TextInput } from '@/components/ui/Text';
import { showAlert } from '@/lib/alertDialog';
import { COLORS, alpha } from '@/lib/designTokens';
import React, { useMemo, useState } from 'react';
import {
  View, ScrollView, TouchableOpacity, } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Stack, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAusencias, useCrearAusencia } from '@/features/ausencias/useAusencias';
import { resumenVacaciones } from '@/features/ausencias/vacaciones';
import { useTrabajadores } from '@/features/equipo/useEquipo';
import { useAuthStore } from '@/features/auth/useAuthStore';
import { useTheme } from '@/lib/theme';
import { showToast } from '@/lib/toast';
import { apiErrorMessage } from '@/lib/apiErrorMessage';
import { toISODate, formatShortDate } from '@/lib/formatters';
import { Button } from '@/components/ui/Button';
import type { TipoAusencia } from '@api-client';

const TIPOS: { key: TipoAusencia; label: string }[] = [
  { key: 'vacaciones', label: 'Vacaciones' },
  { key: 'permiso',    label: 'Permiso' },
  { key: 'incapacidad',label: 'Incapacidad' },
  { key: 'otro',       label: 'Otro' },
];

const GESTORES = ['admin_empresa', 'jefe_turnos', 'jefe_nomina'];

/**
 * El trabajador solicita una ausencia (queda pendiente) o el gestor la registra para un
 * trabajador y queda aprobada de una vez. Las fechas son libres (pueden cruzar períodos y
 * el año): el backend bloquea el ingreso en vacaciones y las asienta al cerrar cada período.
 */
export default function AusenciaNuevaScreen() {
  const router = useRouter();
  const theme  = useTheme();
  const crear  = useCrearAusencia();
  const rol    = useAuthStore((s) => s.usuario?.rol);
  const esGestor = GESTORES.includes(rol ?? '');

  // Vacaciones: solo nómina — el personal de turnos presta servicios y no las tiene.
  const tipos = rol === 'trabajador_turnos' ? TIPOS.filter((t) => t.key !== 'vacaciones') : TIPOS;
  const [tipo,      setTipo]      = useState<TipoAusencia>(tipos[0].key);
  const [inicio,    setInicio]    = useState(new Date());
  const [fin,       setFin]       = useState(new Date());
  const [motivo,    setMotivo]    = useState('');
  const [picker,    setPicker]    = useState<'inicio' | 'fin' | null>(null);
  const [trabajadorId, setTrabajadorId] = useState<number | null>(null);
  const [busqueda,  setBusqueda]  = useState('');

  const { data: trabajadoresResp } = useTrabajadores({ activo: true, enabled: esGestor });
  const candidatos = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return (trabajadoresResp?.data ?? [])
      .filter((t) => tipo !== 'vacaciones' || t.tipo !== 'turnos')
      .filter((t) => !q || `${t.nombre} ${t.apellido}`.toLowerCase().includes(q));
  }, [trabajadoresResp, busqueda, tipo]);
  const elegido = candidatos.find((t) => t.id === trabajadorId) ?? null;

  const desde = toISODate(inicio);
  const hasta = toISODate(fin);
  // Misma consulta que la lista de ausencias (ya en caché): trae la jornada de la empresa.
  const sabadoHabil = useAusencias({ limit: 100 }).data?.sabado_habil ?? true;
  const resumen = tipo === 'vacaciones' && hasta >= desde ? resumenVacaciones(desde, hasta, sabadoHabil) : null;
  // Art. 187 CST: el empleador avisa con 15 días. Aviso, no bloqueo: el trabajador puede haberlas pedido.
  const avisoTardio = esGestor && !!resumen && desde < toISODate(new Date(Date.now() + 15 * 86_400_000));

  async function handleGuardar() {
    if (hasta < desde) {
      showAlert('Error', 'La fecha de fin no puede ser antes del inicio.');
      return;
    }
    if (esGestor && !elegido) {
      showAlert('Falta el trabajador', 'Elige a quién le registras la ausencia.', 'warning');
      return;
    }
    try {
      await crear.mutateAsync({
        tipo, fecha_inicio: desde, fecha_fin: hasta, motivo: motivo.trim() || undefined,
        ...(esGestor ? { trabajador_id: elegido!.id } : {}),
      });
      showToast(esGestor ? 'Ausencia registrada y aprobada.' : 'Tu solicitud fue enviada al gestor.');
      router.back();
    } catch (err) {
      showAlert('Error', apiErrorMessage(err, esGestor ? 'No se pudo registrar la ausencia.' : 'No se pudo enviar la solicitud.'));
    }
  }

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['bottom']}>
      {esGestor && <Stack.Screen options={{ title: 'Registrar ausencia' }} />}
      <ScrollView contentContainerClassName="px-5 py-5 gap-5 pb-12" showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">

        {/* Tipo */}
        <View className="gap-2">
          <Text className="text-sm font-semibold text-foreground">Tipo de ausencia</Text>
          <View className="flex-row flex-wrap gap-2">
            {tipos.map(({ key, label }) => (
              <TouchableOpacity
                key={key}
                onPress={() => setTipo(key)}
                className="px-4 py-2 rounded-xl border"
                style={{
                  borderColor: tipo === key ? theme.primary : COLORS.border,
                  backgroundColor: tipo === key ? alpha(theme.primary, 0.1) : COLORS.background,
                }}
              >
                <Text className="text-sm font-medium" style={{ color: tipo === key ? theme.primary : COLORS.mutedForeground }}>
                  {label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* Trabajador (solo gestor) */}
        {esGestor && (
          <View className="gap-2">
            <Text className="text-sm font-semibold text-foreground">Trabajador</Text>
            {elegido ? (
              <TouchableOpacity
                onPress={() => setTrabajadorId(null)}
                className="bg-card border rounded-xl px-4 py-3 flex-row items-center justify-between"
                style={{ borderColor: theme.primary }}
                accessibilityLabel={`Cambiar trabajador, elegido ${elegido.nombre} ${elegido.apellido}`}
              >
                <Text className="text-sm font-medium text-foreground">{elegido.nombre} {elegido.apellido}</Text>
                <Text className="text-xs" style={{ color: theme.primary }}>Cambiar</Text>
              </TouchableOpacity>
            ) : (
              <>
                <TextInput
                  value={busqueda}
                  onChangeText={setBusqueda}
                  placeholder="Buscar por nombre…"
                  placeholderTextColor={COLORS.placeholder}
                  className="bg-card border border-border rounded-xl px-4 py-3 text-sm text-foreground"
                />
                <View className="bg-card border border-border rounded-xl overflow-hidden">
                  {candidatos.slice(0, 8).map((t, i) => (
                    <TouchableOpacity
                      key={t.id}
                      onPress={() => setTrabajadorId(t.id)}
                      className={`px-4 py-3 ${i > 0 ? 'border-t border-border' : ''}`}
                    >
                      <Text className="text-sm text-foreground">{t.nombre} {t.apellido}</Text>
                      {t.cargo ? <Text className="text-xs text-muted-foreground">{t.cargo}</Text> : null}
                    </TouchableOpacity>
                  ))}
                  {candidatos.length === 0 && (
                    <Text className="px-4 py-3 text-xs text-muted-foreground">Sin coincidencias.</Text>
                  )}
                </View>
              </>
            )}
          </View>
        )}

        {/* Rango de fechas */}
        <View className="gap-2">
          <Text className="text-sm font-semibold text-foreground">Fechas</Text>
          <View className="flex-row gap-3">
            <TouchableOpacity
              onPress={() => setPicker('inicio')}
              className="flex-1 bg-card border border-border rounded-xl px-4 py-3 flex-row items-center gap-2"
            >
              <Ionicons name="calendar-outline" size={16} color={COLORS.mutedForeground} />
              <View>
                <Text className="text-xs text-muted-foreground">Desde</Text>
                <Text className="text-sm font-medium text-foreground">{formatShortDate(desde)} {desde.slice(0, 4)}</Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setPicker('fin')}
              className="flex-1 bg-card border border-border rounded-xl px-4 py-3 flex-row items-center gap-2"
            >
              <Ionicons name="calendar-outline" size={16} color={COLORS.mutedForeground} />
              <View>
                <Text className="text-xs text-muted-foreground">Hasta (último día)</Text>
                <Text className="text-sm font-medium text-foreground">{formatShortDate(hasta)} {hasta.slice(0, 4)}</Text>
              </View>
            </TouchableOpacity>
          </View>

          {resumen && (
            <View className="rounded-xl px-4 py-3 gap-1" style={{ backgroundColor: alpha(COLORS.success, 0.08) }}>
              <Text className="text-sm font-semibold text-success">{resumen.habilesTexto}</Text>
              {resumen.festivosTexto && <Text className="text-xs text-muted-foreground">{resumen.festivosTexto}</Text>}
              <Text className="text-xs text-muted-foreground">Los domingos{sabadoHabil ? '' : ' y sábados'} tampoco cuentan. Regresa el {resumen.regreso}.</Text>
            </View>
          )}
          {avisoTardio && (
            <View className="rounded-xl px-4 py-3 flex-row gap-2" style={{ backgroundColor: alpha(COLORS.warning, 0.1) }} accessibilityRole="alert">
              <Ionicons name="alert-circle-outline" size={16} color={COLORS.warning} />
              <Text className="text-xs text-foreground flex-1">La ley pide avisar las vacaciones con 15 días de anticipación (art. 187 CST). Si el trabajador las pidió, puedes continuar.</Text>
            </View>
          )}
        </View>

        {/* Motivo */}
        <View className="gap-2">
          <Text className="text-sm font-semibold text-foreground">Motivo (opcional)</Text>
          <TextInput
            value={motivo}
            onChangeText={setMotivo}
            placeholder="Describe brevemente el motivo..."
            placeholderTextColor={COLORS.placeholder}
            multiline
            numberOfLines={3}
            maxLength={500}
            className="bg-card border border-border rounded-xl px-4 py-3 text-sm text-foreground"
            style={{ textAlignVertical: 'top', minHeight: 72 }}
          />
        </View>

        <Button
          label={crear.isPending ? 'Guardando…' : esGestor ? 'Registrar y aprobar' : 'Enviar solicitud'}
          variant="primary"
          fullWidth
          loading={crear.isPending}
          onPress={handleGuardar}
        />
      </ScrollView>

      {picker && (
        <DateTimePicker
          mode="date"
          display="default"
          value={picker === 'inicio' ? inicio : fin}
          // El gestor puede registrar una ausencia que ya empezó; el trabajador solo pide desde hoy.
          minimumDate={picker === 'fin' ? inicio : esGestor ? undefined : new Date()}
          onChange={(_, date) => {
            setPicker(null);
            if (!date) return;
            if (picker === 'inicio') {
              setInicio(date);
              if (toISODate(date) > hasta) setFin(date);
            } else setFin(date);
          }}
        />
      )}
    </SafeAreaView>
  );
}
