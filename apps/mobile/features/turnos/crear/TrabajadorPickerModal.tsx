import { SkeletonList } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
import { Text, TextInput } from '@/components/ui/Text';
import { COLORS } from '@/lib/designTokens';
import { useHojaConTeclado, comportamientoTeclado } from '@/lib/useHojaConTeclado';
import React, { useState, useMemo, useEffect } from 'react';
import {
  View,
  Modal,
  KeyboardAvoidingView,
  FlatList,
  TouchableOpacity,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { useTrabajadores } from '@/features/equipo/useEquipo';
import type { DestinatarioInput } from './types';

type Props = {
  visible: boolean;
  seleccionados: DestinatarioInput[];
  onConfirm: (destinatarios: DestinatarioInput[]) => void;
  onClose: () => void;
  /** Tipo de destinatario del turno (Step1Basicos) — filtra la lista a trabajadores compatibles. */
  paraQuien?: 'turnos' | 'nomina' | 'ambos';
};

export function TrabajadorPickerModal({ visible, seleccionados, onConfirm, onClose, paraQuien }: Props) {
  const { contenedor, hoja } = useHojaConTeclado(0.8);
  const [search, setSearch] = useState('');
  const [elegidos, setElegidos] = useState<DestinatarioInput[]>(seleccionados);

  // Vuelve a sincronizar con la selección del wizard cada vez que se reabre
  // (el modal queda montado entre aperturas, no se resetea solo).
  useEffect(() => {
    if (visible) setElegidos(seleccionados);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const { data, isLoading } = useTrabajadores({ activo: true, limit: 200, enabled: visible });

  const elegidoIds = useMemo(() => new Set(elegidos.map((d) => d.id)), [elegidos]);

  const filtrados = useMemo(() => {
    // 'ambos' de un trabajador califica tanto para turnos como para nómina.
    const compatibles = (data?.data ?? []).filter(
      (t) => !paraQuien || paraQuien === 'ambos' || t.tipo === paraQuien || t.tipo === 'ambos',
    );
    const q = search.trim().toLowerCase();
    if (!q) return compatibles;
    return compatibles.filter(
      (t) =>
        `${t.nombre} ${t.apellido}`.toLowerCase().includes(q) ||
        (t.cedula ?? '').includes(q),
    );
  }, [data, search, paraQuien]);

  function toggle(id: number, nombre: string, apellido: string) {
    setElegidos((prev) =>
      prev.some((d) => d.id === id)
        ? prev.filter((d) => d.id !== id)
        : [...prev, { id, nombre, apellido }],
    );
  }

  function handleDone() {
    onConfirm(elegidos);
    onClose();
  }

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      {/* iOS: KeyboardAvoidingView. Android (borde a borde): hoja anclada arriba y limitada a lo que
          queda sobre el teclado; ver lib/useHojaConTeclado. */}
      <KeyboardAvoidingView behavior={comportamientoTeclado} className="flex-1 bg-black/40" style={contenedor}>
        <View className="bg-background rounded-t-3xl" style={hoja}>
          <View className="flex-row items-center justify-between px-5 pt-5 pb-3">
            <Text className="text-base font-bold text-foreground">Elegir personas</Text>
            <TouchableOpacity onPress={onClose}>
              <Ionicons name="close" size={24} color={COLORS.mutedForeground} />
            </TouchableOpacity>
          </View>

          <View className="mx-5 mb-3 flex-row items-center bg-muted rounded-2xl px-3 gap-2">
            <Ionicons name="search-outline" size={16} color={COLORS.mutedForeground} />
            <TextInput
              className="flex-1 py-3 text-sm text-foreground"
              placeholder="Buscar por nombre o cédula…"
              placeholderTextColor={COLORS.placeholder}
              value={search}
              onChangeText={setSearch}
            />
          </View>

          {isLoading ? (
            <SkeletonList count={4} />
          ) : (
            <FlatList
            keyboardShouldPersistTaps="handled"
              data={filtrados}
              keyExtractor={(item) => String(item.id)}
              contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 12 }}
              ItemSeparatorComponent={() => <View className="h-px bg-border" />}
              ListEmptyComponent={
                <EmptyState compact variant="search" title="Sin resultados" />
              }
              renderItem={({ item }) => {
                const elegido = elegidoIds.has(item.id);
                return (
                  <TouchableOpacity
                    className="py-3.5 flex-row items-center gap-3"
                    onPress={() => toggle(item.id, item.nombre, item.apellido)}
                  >
                    <View
                      className={`w-5 h-5 rounded-full border items-center justify-center ${
                        elegido ? 'bg-primary border-primary' : 'border-border'
                      }`}
                    >
                      {elegido && <Ionicons name="checkmark" size={13} color={COLORS.white} />}
                    </View>
                    <View className="flex-1">
                      <Text className="text-sm font-semibold text-foreground">
                        {item.nombre} {item.apellido}
                      </Text>
                      {item.cedula && (
                        <Text className="text-xs text-muted-foreground">{item.cedula}</Text>
                      )}
                    </View>
                  </TouchableOpacity>
                );
              }}
            />
          )}

          <View className="px-5 pb-6 pt-2">
            <TouchableOpacity
              className="bg-primary rounded-2xl py-3.5 items-center"
              onPress={handleDone}
            >
              <Text className="text-white text-sm font-bold">
                Listo{elegidos.length > 0 ? ` (${elegidos.length})` : ''}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
