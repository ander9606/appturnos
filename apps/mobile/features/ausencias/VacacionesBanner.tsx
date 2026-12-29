import React from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { Ausencia } from '@api-client';
import { Text } from '@/components/ui/Text';
import { COLORS, alpha } from '@/lib/designTokens';
import { formatShortDate } from '@/lib/formatters';
import { resumenVacaciones } from './vacaciones';

/**
 * Aviso de vacaciones del propio trabajador: en curso (reemplaza el botón de marcar —
 * el backend bloquea el ingreso) o próximas. Mismo verde que el tipo de día 'vacacion'.
 */
export function VacacionesBanner({ ausencia, enCurso, sabadoHabil = true }: { ausencia: Ausencia; enCurso: boolean; sabadoHabil?: boolean }) {
  const r = resumenVacaciones(ausencia.fecha_inicio, ausencia.fecha_fin, sabadoHabil);
  return (
    <View
      className="rounded-2xl py-4 px-4 gap-1.5"
      style={{ backgroundColor: alpha(COLORS.success, 0.09) }}
      accessibilityRole="summary"
    >
      <View className="flex-row items-center justify-center gap-2">
        <Ionicons name="sunny-outline" size={20} color={COLORS.success} />
        <Text className="text-sm font-semibold text-center text-success">
          {enCurso
            ? `Estás de vacaciones hasta el ${formatShortDate(ausencia.fecha_fin)}`
            : `Tus vacaciones empiezan el ${formatShortDate(ausencia.fecha_inicio)}`}
        </Text>
      </View>
      <Text className="text-xs text-muted-foreground text-center">
        {enCurso
          ? `Vuelves el ${r.regreso}. No tienes que marcar entrada.`
          : `Del ${formatShortDate(ausencia.fecha_inicio)} al ${formatShortDate(ausencia.fecha_fin)} · vuelves el ${r.regreso}.`}
      </Text>
      <Text className="text-xs text-muted-foreground text-center">{r.habilesTexto}</Text>
      {r.festivosTexto && <Text className="text-xs text-muted-foreground text-center">{r.festivosTexto}</Text>}
      {enCurso && (
        <Text className="text-[11px] text-muted-foreground text-center mt-1">
          ¿Volviste antes? Pide a tu gestor que acorte tus vacaciones para poder marcar.
        </Text>
      )}
    </View>
  );
}
