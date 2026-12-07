import { useContext, useEffect, useState } from 'react';
import { Keyboard, Platform, useWindowDimensions, type ViewStyle } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

/**
 * Estilos para una hoja inferior (bottom sheet) dentro de un <Modal transparent> con campos de texto.
 *
 * iOS: `KeyboardAvoidingView behavior="padding"` ya sube la hoja.
 * Android: la app va "de borde a borde" (react-native-edge-to-edge) y dentro de un Modal ni
 * `KeyboardAvoidingView` ("height" o "padding") ni `adjustResize` mueven nada, así que la hoja se
 * quedaba debajo del teclado. Aquí se lee la altura real del teclado, se ancla la hoja arriba y se
 * limita su altura a lo que queda sobre el teclado. Si el sistema además redimensionara la
 * ventana, la hoja solo queda más corta: nunca tapada.
 *
 * Uso: `<KeyboardAvoidingView behavior={comportamientoTeclado} style={contenedor}> <View style={hoja}>…`
 */
export const comportamientoTeclado = Platform.OS === 'ios' ? 'padding' : undefined;

export function useHojaConTeclado(fraccionMax: number): { contenedor: ViewStyle; hoja: ViewStyle } {
  const [teclado, setTeclado] = useState(0);
  const { height: alto } = useWindowDimensions();
  // Contexto directo (no useSafeAreaInsets): sin SafeAreaProvider, p. ej. en pruebas, no lanza; asume 0.
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0 };

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const abre = Keyboard.addListener('keyboardDidShow', (e) => setTeclado(e.endCoordinates.height));
    const cierra = Keyboard.addListener('keyboardDidHide', () => setTeclado(0));
    return () => { abre.remove(); cierra.remove(); };
  }, []);

  const subido = teclado > 0;
  return {
    contenedor: subido
      ? { justifyContent: 'flex-start', paddingTop: insets.top }
      : { justifyContent: 'flex-end' },
    hoja: { maxHeight: subido ? Math.max(alto - teclado - insets.top, 200) : alto * fraccionMax },
  };
}
