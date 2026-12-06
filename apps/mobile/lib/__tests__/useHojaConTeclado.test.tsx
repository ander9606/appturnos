import React from 'react';
import { Dimensions, Keyboard, Platform, View } from 'react-native';
import { act, render } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useHojaConTeclado } from '../useHojaConTeclado';

const ALTO = Dimensions.get('window').height;
const metrics = { frame: { x: 0, y: 0, width: 400, height: 800 }, insets: { top: 30, left: 0, right: 0, bottom: 0 } };

let ultimo: ReturnType<typeof useHojaConTeclado>;
function Sonda() {
  ultimo = useHojaConTeclado(0.75);
  return <View />;
}
// Keyboard está simulado en Jest: se capturan los listeners para dispararlos a mano.
const oyentes: Record<string, (e: unknown) => void> = {};
const emitir = (evento: string, datos: unknown) => act(() => { oyentes[evento]?.(datos); });

const montar = () => render(<SafeAreaProvider initialMetrics={metrics}><Sonda /></SafeAreaProvider>);

describe('useHojaConTeclado', () => {
  const original = Platform.OS;
  beforeEach(() => {
    for (const k of Object.keys(oyentes)) delete oyentes[k];
    jest.spyOn(Keyboard, 'addListener').mockImplementation(((evento: string, cb: (e: unknown) => void) => {
      oyentes[evento] = cb;
      return { remove: jest.fn() };
    }) as never);
  });
  afterEach(() => { Platform.OS = original; jest.restoreAllMocks(); });

  it('en Android ancla la hoja arriba y la limita a lo que queda sobre el teclado', () => {
    Platform.OS = 'android';
    montar();
    expect(ultimo.contenedor.justifyContent).toBe('flex-end');
    expect(ultimo.hoja.maxHeight).toBe(ALTO * 0.75);

    emitir('keyboardDidShow', { endCoordinates: { height: 300 } });
    expect(ultimo.contenedor).toEqual({ justifyContent: 'flex-start', paddingTop: 30 });
    expect(ultimo.hoja.maxHeight).toBe(ALTO - 300 - 30);

    emitir('keyboardDidHide', {});
    expect(ultimo.contenedor.justifyContent).toBe('flex-end');
    expect(ultimo.hoja.maxHeight).toBe(ALTO * 0.75);
  });

  it('en iOS no hace nada (lo resuelve KeyboardAvoidingView)', () => {
    Platform.OS = 'ios';
    montar();
    emitir('keyboardDidShow', { endCoordinates: { height: 300 } });
    expect(ultimo.contenedor.justifyContent).toBe('flex-end');
  });
});
