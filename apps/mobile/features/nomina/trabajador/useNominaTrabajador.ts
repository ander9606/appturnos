/**
 * Hook maestro del trabajador_nomina.
 * Centraliza toda la lógica de estado: perfil, períodos, registros,
 * geofence y mutaciones de marcaje.
 */

import { showAlert } from '@/lib/alertDialog';
import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { ApiError } from '@api-client';
import type { RegistroDiario, PeriodoNomina, PuntoMarcaje, LiquidacionLinea, TipoContrato, DescuentoNomina, LineaLiquidacionEventual, PeriodoTurnoEventual } from '@api-client';
import { bogotaToday } from '@/lib/formatters';
import { confirm } from '@/lib/confirmDialog';
import { actionToast } from '@/lib/actionToast';
import { useGeofence } from '@/features/turnos/useGeofence';
import { usePeriodosEventual, useLiquidacionEventual } from '@/features/turnos/useTurnosEventual';
import {
  usePeriodos,
  useRegistros,
  useRegistrosHistorial,
  useNominaPerfil,
  useLiquidacion,
  useMarcarEntrada,
  useMarcarSalida,
  useSolicitarReingreso,
} from '../useNomina';
import { useMisDescuentos } from '../descuentos/useDescuentos';
import { useHorasPreviasSemana } from '../useHorasPreviasSemana';
import { useMisCompensatorios } from '../compensatorios/useCompensatorios';
import { useAusencias } from '@/features/ausencias/useAusencias';
import { vacacionRelevante } from '@/features/ausencias/vacaciones';
import type { Ausencia } from '@api-client';
import {
  getValorHora,
  calcularResumenPeriodo,
  aplicarHorasPrevias,
  aplicarCompensatorios,
  creditosDeCompensatorios,
  sumarHoras,
  lunesDeSemana,
  encontrarRegistroActivo,
  getEstadoHoy,
  debePreguntarJornadaContinua,
  type EstadoHoy,
  type ResumenPeriodoNomina,
} from './nominaTrabajadorUtils';

export type EstadoUbicacionLibre = 'obteniendo' | 'lista' | 'denegada' | 'no_disponible';

// Mismo timeout/antigüedad que useGeofence.ts — ver comentarios ahí.
const FIX_TIMEOUT_MS = 8_000;
const LAST_KNOWN_TIMEOUT_MS = 3_000;
const MAX_EDAD_UBICACION_MS = 2 * 60_000;

const conTimeout = <T,>(promesa: Promise<T>, ms: number): Promise<T> =>
  Promise.race([
    promesa,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);

/**
 * Para trabajadores tipo_marcacion 'libre' no hay geofence que validar, pero
 * igual se exige un fix de GPS antes de dejar marcar — sin esto, un trabajador
 * 'libre' podía marcar entrada/salida sin dejar ningún rastro de dónde lo hizo
 * (el fix anterior era best-effort y nunca bloqueaba). Un solo intento por
 * activación alcanza — no hace falta vigilar la posición en el tiempo como sí
 * hace useGeofence para fijo/zonal.
 */
function useUbicacionParaLibre(activo: boolean) {
  const [estado, setEstado] = useState<EstadoUbicacionLibre>('obteniendo');
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const estadoRef = useRef(estado);
  estadoRef.current = estado;

  const intentar = useCallback(async () => {
    setEstado('obteniendo');
    try {
      const Location = await import('expo-location');
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setEstado('denegada');
        return;
      }
      try {
        // mayShowUserSettingsDialog (default true en Android) abre un diálogo del
        // sistema pidiendo "ubicación mejorada" cuando el modo de ubicación no
        // satisface accuracy High — ese diálogo pausa/reanuda la Activity, dispara
        // el listener de AppState de abajo y reiniciaba este intentar() en bucle
        // sin dejar nunca llegar a 'lista' (bug: "se reinicia el cálculo varias
        // veces y nunca permite marcar"). Igual se le pone timeout porque
        // getCurrentPositionAsync puede quedar colgado sin resolver en señal débil.
        const loc = await conTimeout(
          Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High, mayShowUserSettingsDialog: false }),
          FIX_TIMEOUT_MS
        );
        setCoords({ lat: loc.coords.latitude, lng: loc.coords.longitude });
        setEstado('lista');
      } catch {
        const last = await conTimeout(
          Location.getLastKnownPositionAsync({ maxAge: MAX_EDAD_UBICACION_MS }),
          LAST_KNOWN_TIMEOUT_MS
        );
        if (!last) throw new Error('sin ultima ubicacion');
        setCoords({ lat: last.coords.latitude, lng: last.coords.longitude });
        setEstado('lista');
      }
    } catch {
      setEstado('no_disponible');
    }
  }, []);

  useEffect(() => {
    if (!activo) return;
    intentar();
    // Si el trabajador salió a Ajustes a conceder el permiso y vuelve, se
    // reintenta solo — sin esto quedaba trabado en 'denegada' hasta salir y
    // reentrar a la pantalla. Mismo patrón que useGeofence. Solo reintenta si
    // antes falló: un 'active' espurio (diálogo del sistema, modal de firma)
    // no debe botar un fix bueno que ya estaba en 'lista'.
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active' && (estadoRef.current === 'denegada' || estadoRef.current === 'no_disponible')) {
        intentar();
      }
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activo]);

  return { estado, coords, reintentar: intentar };
}

export interface NominaTrabajadorState {
  // Perfil
  valorHora:       number;
  salarioBase:     number | null;
  tipoMarcacion:   'libre' | 'fijo' | 'zonal';
  cargo:           string | null;
  puntoMarcaje:    PuntoMarcaje | null;
  puntosZonales:   PuntoMarcaje[];

  // Períodos
  periodos:               PeriodoNomina[];
  periodoActivo:          PeriodoNomina | undefined;
  setPeriodoSeleccionado: (id: number) => void;

  // Registros
  registros:     RegistroDiario[];
  resumen:       ResumenPeriodoNomina;
  /** Lunes → hoy, sin importar el período: el tope de 42 h cruza períodos. */
  resumenSemana: ResumenPeriodoNomina;
  /** Parte de resumenSemana.totalHoras que cayó antes del inicio del período activo. */
  horasSemanaPeriodoAnterior: number;
  registroHoy:   RegistroDiario | null;
  estadoHoy:     EstadoHoy;
  todayISO:      string;
  /** Vacaciones aprobadas en curso, o las próximas (≤ 7 días). En curso bloquean el ingreso. */
  vacacion:      { ausencia: Ausencia; enCurso: boolean } | null;
  /** Si el sábado cuenta como hábil al contar vacaciones (jornada de la empresa). */
  sabadoHabil:   boolean;

  // Liquidación real (bruto/neto/descuentos) — la misma que ve el gestor, filtrada a su propia línea.
  miLiquidacion: LiquidacionLinea | undefined;
  tipoContrato:  TipoContrato | undefined;
  misDescuentos: DescuentoNomina[];

  // Turnos eventuales (extra, trimestral) — solo si activó acepta_extras.
  aceptaExtras:     boolean;
  periodoEventual:  PeriodoTurnoEventual | undefined;
  miLineaEventual:  LineaLiquidacionEventual | undefined;

  // Geofence
  geo: ReturnType<typeof useGeofence>;
  marcajeBloqueado: boolean;
  // Ubicación para tipo_marcacion 'libre' — ver useUbicacionParaLibre.
  ubicacionLibre: { estado: EstadoUbicacionLibre; reintentar: () => void };

  // Marcaje
  isMutating:       boolean;
  handleEntrada:    () => Promise<void>;
  handleSalida:     () => void;
  handleReingreso:  (motivo?: string) => Promise<void>;

  // Loading / refresh
  loading:          boolean;
  loadingRegistros: boolean;
  isRefetching:     boolean;
  onRefresh:        () => void;
  isError:          boolean;
  error:            unknown;
}

export function useNominaTrabajador(): NominaTrabajadorState {
  // ── Perfil ─────────────────────────────────────────────────────────────
  const { data: perfil } = useNominaPerfil();
  const tipoMarcacion = perfil?.tipo_marcacion ?? 'libre';
  const puntoMarcaje  = perfil?.punto_marcaje ?? null;
  const puntosZonales = perfil?.puntos_zonales ?? [];
  const salarioBase   = perfil?.salario_base ?? null;
  const cargo         = perfil?.cargo ?? null;
  const valorHora     = getValorHora(salarioBase);

  // ── Períodos ───────────────────────────────────────────────────────────
  const {
    data: periodosResp,
    isLoading: loading,
    isError: periodosError,
    error: periodosErrorObj,
    refetch: refetchPeriodos,
  } = usePeriodos('abierto');

  // Períodos vencidos pero aún sin liquidar: siguen mostrando descuentos por aceptar.
  const { data: cerradosResp } = usePeriodos('cerrado');
  const periodos = [...(periodosResp?.data ?? []), ...(cerradosResp?.data ?? [])]
    .sort((a, b) => b.fecha_inicio.localeCompare(a.fecha_inicio));
  const [periodoSeleccionado, setPeriodoSeleccionado] = useState<number | undefined>();
  const periodoActivo = periodos.find((p) => p.id === (periodoSeleccionado ?? periodos[0]?.id)) ?? periodos[0];

  // ── Registros ──────────────────────────────────────────────────────────
  const {
    data: registrosResp,
    isLoading: loadingRegistros,
    refetch: refetchRegistros,
    isRefetching,
  } = useRegistros({ periodo_id: periodoActivo?.id, limit: 100, refetchInterval: 60_000 });

  const registros = registrosResp?.data ?? [];

  // ── Cálculos derivados ─────────────────────────────────────────────────
  // Sin useMemo: con la app abierta pasada la medianoche, "hoy" tiene que cambiar solo.
  const todayISO = bogotaToday();

  const previas = useHorasPreviasSemana(registros);
  // Un compensatorio tomado esta semana acredita al tope de 42 h el festivo habitual trabajado antes
  // (otra semana u otro período): sin sumarlo, la barra mostraría menos horas que las que contó el backend.
  const { data: compensatorios = [] } = useMisCompensatorios();
  const trabajadorId = registros[0]?.trabajador_id;
  const creditos = useMemo(
    () => creditosDeCompensatorios(compensatorios, trabajadorId, todayISO),
    [compensatorios, trabajadorId, todayISO],
  );
  const resumen = useMemo(
    () => aplicarCompensatorios(
      aplicarHorasPrevias(calcularResumenPeriodo(registros, valorHora), previas.lunes,
        trabajadorId !== undefined ? previas.porTrabajador.get(trabajadorId) : undefined),
      creditos,
    ),
    [registros, valorHora, previas, trabajadorId, creditos],
  );

  // Semana lunes → hoy, consultada por fechas y no por período: si el período cambió a mitad
  // de semana, los días previos están en el período anterior pero siguen contando para las 42 h.
  const lunesISO = lunesDeSemana(todayISO);
  const { data: semanaResp, refetch: refetchSemana } = useRegistrosHistorial({
    fechaDesde: lunesISO,
    fechaHasta: todayISO,
    refetchInterval: 60_000,
  });
  const registrosSemana = useMemo(
    // Mientras carga, el filtro local del período activo evita que la barra parpadee en 0.
    () => semanaResp?.data ?? registros.filter((r) => r.fecha >= lunesISO),
    [semanaResp, registros, lunesISO],
  );
  const resumenSemana = useMemo(
    () => aplicarCompensatorios(calcularResumenPeriodo(registrosSemana, valorHora), creditos),
    [registrosSemana, valorHora, creditos],
  );
  // Horas de esta semana que quedaron en el período anterior: la barra pinta una raya donde terminan.
  const horasSemanaPeriodoAnterior = useMemo(() => {
    const inicio = periodoActivo?.fecha_inicio;
    if (!inicio) return 0;
    return sumarHoras(registrosSemana.filter((r) => r.fecha < inicio));
  }, [registrosSemana, periodoActivo?.fecha_inicio]);

  // El registro en curso: el de hoy, o el de ayer si el turno cruzó la medianoche y sigue abierto.
  const registroHoy = useMemo(
    () => encontrarRegistroActivo(registros, todayISO),
    [registros, todayISO],
  );

  // Vacaciones aprobadas (las propias: el backend filtra al trabajador). Bloquean el ingreso.
  const { data: ausenciasResp } = useAusencias();
  const vacacion = useMemo(
    () => vacacionRelevante(ausenciasResp?.data ?? [], todayISO),
    [ausenciasResp, todayISO],
  );

  const estadoHoy: EstadoHoy = useMemo(
    () => getEstadoHoy(registroHoy, periodoActivo?.estado === 'abierto', vacacion?.enCurso ?? false),
    [registroHoy, periodoActivo, vacacion],
  );

  // ── Liquidación real (backend la filtra a esta sola línea) ───────────────
  const { data: liquidacion } = useLiquidacion(periodoActivo?.id ?? null);
  const miLiquidacion = liquidacion?.lineas[0];
  const tipoContrato  = liquidacion?.tipo_contrato;

  // ── Descuentos manuales propios (préstamos, inasistencias, etc.) ─────────
  const { data: misDescuentos = [] } = useMisDescuentos(periodoActivo?.id);

  // ── Turnos eventuales (extra, trimestral) — solo si activó acepta_extras ──
  // Bloque secundario: no se suma a `loading`, no debe bloquear el spinner principal.
  const aceptaExtras = Boolean(perfil?.acepta_extras);
  const { data: periodosEventual } = usePeriodosEventual(aceptaExtras);
  const periodoEventual = periodosEventual?.nomina;
  const { data: liquidacionEventual } = useLiquidacionEventual(
    aceptaExtras ? periodoEventual?.id ?? null : null
  );
  const miLineaEventual = liquidacionEventual?.lineas[0];

  // ── Geofence ───────────────────────────────────────────────────────────
  const requiereGeofence = tipoMarcacion === 'fijo' || tipoMarcacion === 'zonal';
  const geofenceTargets = tipoMarcacion === 'fijo' && puntoMarcaje
    ? [{ lat: puntoMarcaje.latitud, lng: puntoMarcaje.longitud, radiusM: puntoMarcaje.radio_metros }]
    : tipoMarcacion === 'zonal' && puntosZonales.length > 0
    ? puntosZonales.map((p) => ({ lat: p.latitud, lng: p.longitud, radiusM: p.radio_metros }))
    : null;

  const geo = useGeofence({ targets: geofenceTargets, enabled: requiereGeofence });
  const tipoLibre = tipoMarcacion === 'libre';
  const ubicacionLibreState = useUbicacionParaLibre(tipoLibre);
  const marcajeBloqueado = requiereGeofence
    ? !geo.canMark
    : tipoLibre && ubicacionLibreState.estado !== 'lista';

  // ── Mutaciones ─────────────────────────────────────────────────────────
  const entradaMutation   = useMarcarEntrada();
  const salidaMutation    = useMarcarSalida();
  const reingresoMutation = useSolicitarReingreso();
  const isMutating        = entradaMutation.isPending || salidaMutation.isPending || reingresoMutation.isPending;

  // Con geofence (fijo/zonal) el fix ya lo trae useGeofence (vigilancia continua
  // para validar cercanía). Sin geofence (libre) el marcaje queda bloqueado
  // (marcajeBloqueado arriba) hasta tener el fix de useUbicacionParaLibre — así
  // que para cuando esta función corre, ya debería haber coordenadas.
  const obtenerCoordsParaMarcaje = useCallback(async () => {
    if (requiereGeofence) {
      return geo.currentLocation
        ? { latitud: geo.currentLocation.lat, longitud: geo.currentLocation.lng }
        : undefined;
    }
    return ubicacionLibreState.coords
      ? { latitud: ubicacionLibreState.coords.lat, longitud: ubicacionLibreState.coords.lng }
      : undefined;
  }, [requiereGeofence, geo.currentLocation, ubicacionLibreState.coords]);

  const handleEntrada = useCallback(async () => {
    try {
      const coords = await obtenerCoordsParaMarcaje();
      await entradaMutation.mutateAsync(coords);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Error al marcar entrada';
      showAlert('Error', msg);
    }
  }, [obtenerCoordsParaMarcaje, entradaMutation]);

  const handleSalida = useCallback(async () => {
    if (!registroHoy?.hora_entrada) return;
    const ok = await confirm({
      title: 'Confirmar salida',
      message: '¿Confirmas que deseas marcar tu salida?',
      confirmLabel: 'Marcar salida',
    });
    if (!ok) return;

    // Por defecto se descuenta 1h de almuerzo en jornadas largas (Art. 167 CST).
    // Solo se ofrece la ventana cuando ya es relevante: si la jornada no llega
    // al umbral, el descuento no aplicaría de todas formas. Es una ventana con
    // tiempo límite (no un diálogo bloqueante) — si no responde a tiempo, se
    // asume el comportamiento por defecto (si tomó almuerzo).
    const jornadaContinua = debePreguntarJornadaContinua(registroHoy.hora_entrada)
      ? await actionToast({
          message: 'Por defecto se descuenta 1h de almuerzo en jornadas largas. ¿Trabajaste jornada continua, sin tomar almuerzo?',
          actionLabel: 'Sí, jornada continua',
        })
      : false;

    try {
      const coords = await obtenerCoordsParaMarcaje();
      const result = await salidaMutation.mutateAsync({ registroId: registroHoy.id, jornada_continua: jornadaContinua, ...coords });
      if (result?.advertencia) showAlert('Horas extra', result.advertencia, 'warning');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Error al marcar salida';
      showAlert('Error', msg);
    }
  }, [registroHoy, obtenerCoordsParaMarcaje, salidaMutation]);

  // La confirmación (con explicación + motivo opcional) vive en la pantalla, en un
  // modal propio — un Alert nativo no permite pedir texto de forma consistente en iOS/Android.
  const handleReingreso = useCallback(async (motivo?: string) => {
    try {
      await reingresoMutation.mutateAsync(motivo);
      showAlert('Solicitud enviada', 'El gestor recibirá una notificación para aprobarte.', 'success');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Error al enviar la solicitud';
      showAlert('Error', msg);
    }
  }, [reingresoMutation]);

  // ── Refresh ────────────────────────────────────────────────────────────
  const onRefresh = useCallback(() => {
    refetchPeriodos();
    refetchRegistros();
    refetchSemana();
  }, [refetchPeriodos, refetchRegistros, refetchSemana]);

  return {
    valorHora,
    salarioBase,
    tipoMarcacion,
    cargo,
    puntoMarcaje,
    puntosZonales,
    periodos,
    periodoActivo,
    setPeriodoSeleccionado,
    registros,
    resumen,
    resumenSemana,
    horasSemanaPeriodoAnterior,
    registroHoy,
    estadoHoy,
    todayISO,
    vacacion,
    sabadoHabil: ausenciasResp?.sabado_habil ?? true,
    miLiquidacion,
    tipoContrato,
    misDescuentos,
    aceptaExtras,
    periodoEventual,
    miLineaEventual,
    geo,
    marcajeBloqueado,
    ubicacionLibre: { estado: ubicacionLibreState.estado, reintentar: ubicacionLibreState.reintentar },
    isMutating,
    handleEntrada,
    handleSalida,
    handleReingreso,
    loading,
    loadingRegistros,
    isRefetching,
    onRefresh,
    isError: periodosError,
    error: periodosErrorObj,
  };
}
