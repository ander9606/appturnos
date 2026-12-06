import { showAlert } from '@/lib/alertDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { Text, TextInput } from '@/components/ui/Text';
import { Spinner } from '@/components/ui/Spinner';
import { COLORS } from '@/lib/designTokens';
import { useHojaConTeclado, comportamientoTeclado } from '@/lib/useHojaConTeclado';
import React, { useState, useMemo } from 'react';
import {
  View,
  Modal,
  KeyboardAvoidingView,
  FlatList,
  TouchableOpacity,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { Cargo } from '@api-client';
import { useCrearCargo } from '@/features/turnos/useTurnos';

type Props = {
  visible: boolean;
  cargos: Cargo[];
  usedIds: Set<number>;
  onSelect: (c: Cargo) => void;
  onClose: () => void;
};

export function CargoModal({ visible, cargos, usedIds, onSelect, onClose }: Props) {
  const { contenedor, hoja } = useHojaConTeclado(0.75);
  const [search, setSearch] = useState('');
  const crearCargo = useCrearCargo();

  const filtered = useMemo(
    () =>
      cargos.filter(
        (c) =>
          !usedIds.has(c.id) &&
          c.nombre.toLowerCase().includes(search.toLowerCase()),
      ),
    [cargos, usedIds, search],
  );

  const nombreNuevo = search.trim();
  const yaExiste = cargos.some((c) => c.nombre.toLowerCase() === nombreNuevo.toLowerCase());

  function handleCrear() {
    crearCargo.mutate(
      { nombre: nombreNuevo },
      {
        onSuccess: (cargo) => { onSelect(cargo); onClose(); setSearch(''); },
        onError: () => showAlert('Error', 'No se pudo crear el cargo.'),
      },
    );
  }

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      {/* iOS: KeyboardAvoidingView. Android (borde a borde): hoja anclada arriba y limitada a lo que
          queda sobre el teclado; ver lib/useHojaConTeclado. */}
      <KeyboardAvoidingView behavior={comportamientoTeclado} className="flex-1 bg-black/40" style={contenedor}>
        <View className="bg-background rounded-t-3xl" style={hoja}>
          <View className="flex-row items-center justify-between px-5 pt-5 pb-3">
            <Text className="text-base font-bold text-foreground">Seleccionar rol</Text>
            <TouchableOpacity onPress={onClose}>
              <Ionicons name="close" size={24} color={COLORS.mutedForeground} />
            </TouchableOpacity>
          </View>

          <View className="mx-5 mb-3 flex-row items-center bg-muted rounded-2xl px-3 gap-2">
            <Ionicons name="search-outline" size={16} color={COLORS.mutedForeground} />
            <TextInput
              className="flex-1 py-3 text-sm text-foreground"
              placeholder="Buscar cargo…"
              placeholderTextColor={COLORS.placeholder}
              value={search}
              onChangeText={setSearch}
            />
          </View>

          {nombreNuevo.length > 0 && !yaExiste && (
            <TouchableOpacity
              className="mx-5 mb-3 flex-row items-center gap-3 bg-primary-50 border border-primary-200 rounded-2xl px-4 py-3 active:opacity-70"
              onPress={handleCrear}
              disabled={crearCargo.isPending}
            >
              {crearCargo.isPending ? (
                <Spinner size="small" color={COLORS.primary} />
              ) : (
                <Ionicons name="add-circle" size={20} color={COLORS.primary} />
              )}
              <Text className="text-sm font-semibold text-primary-600 flex-1">
                Crear cargo "{nombreNuevo}"
              </Text>
            </TouchableOpacity>
          )}

          <FlatList
            keyboardShouldPersistTaps="handled"
            data={filtered}
            keyExtractor={(item) => String(item.id)}
            contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32 }}
            ItemSeparatorComponent={() => <View className="h-px bg-border" />}
            ListEmptyComponent={
              nombreNuevo.length === 0 ? (
                <EmptyState
                  compact
                  variant={usedIds.size === cargos.length ? 'done' : 'search'}
                  title={usedIds.size === cargos.length ? 'Ya agregaste todos los cargos' : 'Sin resultados'}
                />
              ) : null
            }
            renderItem={({ item }) => (
              <TouchableOpacity
                className="py-3.5 flex-row items-center gap-3"
                onPress={() => { onSelect(item); onClose(); setSearch(''); }}
              >
                <View className="w-8 h-8 bg-primary-100 rounded-xl items-center justify-center">
                  <Ionicons name="briefcase-outline" size={16} color={COLORS.primary} />
                </View>
                <View className="flex-1">
                  <Text className="text-sm font-semibold text-foreground">{item.nombre}</Text>
                  {item.descripcion && (
                    <Text className="text-xs text-muted-foreground" numberOfLines={1}>
                      {item.descripcion}
                    </Text>
                  )}
                </View>
                <Ionicons name="chevron-forward" size={16} color={COLORS.placeholder} />
              </TouchableOpacity>
            )}
          />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
