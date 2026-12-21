import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { turnosApi, cargosApi } from '@api-client';
import type { LiquidacionTurnosTrabajador, OfertaDetalle, PaginatedResponse, Asignacion, CrearOfertaPayload, ActualizarOfertaPayload, CrearPuestoPayload, CrearCargoPayload, ActualizarCargoPayload } from '@api-client';
import type { CargoFuncion } from '@api-client';
import { esYaPostulado } from './turnosUtils';
import { useAuthStore } from '@/features/auth/useAuthStore';
import { GRUPOS_KEY } from '@/features/grupos/useGrupos';
import { bogotaToday } from '@/lib/formatters';
import { getDeviceId } from '@/lib/deviceId';

// ── Query keys ────────────────────────────────────────────────────────────

export const QUERY_KEYS = {
  misTurnos:    ['misTurnos'] as const,
  ofertas:      (params?: object) => ['ofertas', params] as const,
  oferta:       (id: number) => ['oferta', id] as const,
  asignacion:   (id: number) => ['asignacion', id] as const,
  asignaciones: (params: object) => ['asignaciones', params] as const,
  liquidacion:  (params?: object) => ['liquidacion-turnos', params] as const,
  cargos:       ['cargos'] as const,
  funcionesCargo: (cargoId: number) => ['cargo-funciones', cargoId] as const,
  descuentosAsignacion: (asignacionId: number) => ['descuentos-turno', asignacionId] as const,
};

// ── Queries ───────────────────────────────────────────────────────────────

/** Turnos y postulaciones del trabajador autenticado. */
export function useMisTurnos(opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: QUERY_KEYS.misTurnos,
    queryFn:  () => turnosApi.misTurnos(),
    staleTime: 30_000,
    enabled:  opts.enabled ?? true,
  });
}

/** Lista de ofertas disponibles. */
export function useOfertas(
  params?: Parameters<typeof turnosApi.listarOfertas>[0],
  opts: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: QUERY_KEYS.ofertas(params),
    queryFn:  () => turnosApi.listarOfertas(params),
    staleTime: 30_000,
    enabled:  opts.enabled ?? true,
  });
}

/**
 * Todas las ofertas disponibles, sin el límite de una sola página — para sumas que no pueden
 * quedarse cortas (ej. "potencial" de Mis eventos). Pagina hasta agotar `pagination.total`.
 */
export function useTodasLasOfertasDisponibles(opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ['ofertas', 'disponibles-todas'] as const,
    queryFn: async () => {
      const limit = 200; // tope real del backend (ofertas.controller.js)
      const primera = await turnosApi.listarOfertas({ disponibles: true, limit });
      const todas = primera.data;
      for (let page = 2; todas.length < primera.pagination.total; page++) {
        const siguiente = await turnosApi.listarOfertas({ disponibles: true, limit, page });
        if (siguiente.data.length === 0) break; // ponytail: corta si el backend no avanza, nunca debería pasar
        todas.push(...siguiente.data);
      }
      return todas;
    },
    staleTime: 30_000,
    enabled: opts.enabled ?? true,
  });
}

/**
 * ¿La empresa ya creó alguna oferta? Solo para el checklist de "primeros pasos"
 * del dashboard — es un hecho monótono (una vez true, siempre true), así que no
 * hace falta refrescarlo cada vez que se abre la pantalla: `useCrearOferta` lo
 * invalida cuando de verdad cambia.
 */
export function useExisteAlgunaOferta(enabled = true) {
  return useQuery({
    queryKey: ['ofertas', 'existe-alguna'] as const,
    queryFn:  () => turnosApi.listarOfertas({ limit: 1 }),
    staleTime: Infinity,
    enabled,
  });
}

/**
 * Obtiene una asignación concreta.
 * - Trabajadores: busca en el caché de misTurnos (sin fetch extra).
 * - Gestores/Admin: llama al endpoint GET /asignaciones/:id directamente.
 */
export function useAsignacion(id: number | null) {
  const rol = useAuthStore((s) => s.usuario?.rol);
  const isWorker = rol === 'trabajador_turnos' || rol === 'trabajador_nomina';

  // Vista trabajador — reutiliza el caché de misTurnos
  const workerQuery = useQuery({
    queryKey: QUERY_KEYS.misTurnos,
    queryFn:  () => turnosApi.misTurnos(),
    select:   (data) => data.find((a) => a.id === id) ?? null,
    staleTime: 30_000,
    enabled: id !== null && isWorker,
  });

  // Vista gestor — fetches individualmente con datos de trabajador y calificación
  const gestorQuery = useQuery({
    queryKey: QUERY_KEYS.asignacion(id!),
    queryFn:  () => turnosApi.obtenerAsignacion(id!),
    staleTime: 30_000,
    enabled: id !== null && !isWorker,
  });

  return isWorker ? workerQuery : gestorQuery;
}

/** Asignaciones de un trabajador concreto (gestores/admin). */
export function useAsignacionesTrabajador(
  trabajadorId: number | null,
  params?: { limit?: number },
) {
  return useQuery({
    queryKey: QUERY_KEYS.asignaciones({ trabajadorId, ...params }),
    queryFn:  () =>
      turnosApi.listarAsignaciones({
        trabajador_id: trabajadorId!,
        limit: params?.limit ?? 20,
      }),
    enabled:  trabajadorId !== null,
    staleTime: 60_000,
  });
}

/** Asignaciones de hoy para el resumen del dashboard (gestores/admin). */
export function useAsignacionesHoy(opts: { enabled?: boolean } = {}) {
  const today = bogotaToday();
  return useQuery({
    queryKey: QUERY_KEYS.asignaciones({ fecha: today }),
    queryFn:  () => turnosApi.listarAsignaciones({ fecha: today, limit: 200 }),
    staleTime: 30_000,
    enabled:  opts.enabled ?? true,
  });
}

/** Postulaciones pendientes de toda la empresa — para el inbox del gestor. */
export function usePostulacionesPendientes(opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: QUERY_KEYS.asignaciones({ estado: 'pendiente' }),
    queryFn:  () => turnosApi.listarAsignaciones({ estado: 'pendiente', limit: 200 }),
    staleTime: 15_000,
    refetchOnMount: true,
    enabled:  opts.enabled ?? true,
  });
}

/**
 * Todo lo que alguna vez se aceptó, de toda la empresa — pestaña "Aceptados" del
 * inbox. No solo 'confirmado': una vez que el turno pasa (o el worker/gestor lo
 * cierra), queda en 'en_progreso'/'completado'/'no_presentado' — si el filtro
 * fuera solo 'confirmado' esos turnos desaparecerían de la lista en cuanto se
 * resolvieran, en vez de quedar como historial de lo aceptado.
 */
const ESTADOS_ACEPTADOS = ['confirmado', 'en_progreso', 'completado', 'no_presentado'] as const;

export function useAsignacionesConfirmadas(opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: QUERY_KEYS.asignaciones({ estado: ESTADOS_ACEPTADOS.join(',') }),
    queryFn:  () => turnosApi.listarAsignaciones({ estado: [...ESTADOS_ACEPTADOS], limit: 200 }),
    staleTime: 30_000,
    enabled:  opts.enabled ?? true,
  });
}

/**
 * Postulaciones rechazadas de toda la empresa — pestaña "Rechazados" del inbox.
 * Rechazar deja estado='cancelado' (mismo estado que cancelar un confirmado);
 * se distingue por rechazado_por, filtrado client-side en el consumidor.
 */
export function useAsignacionesRechazadas(opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: QUERY_KEYS.asignaciones({ estado: 'cancelado', origen: 'rechazo' }),
    queryFn:  () => turnosApi.listarAsignaciones({ estado: 'cancelado', limit: 200 }),
    staleTime: 30_000,
    enabled:  opts.enabled ?? true,
  });
}

/** Detalle de una oferta. */
export function useOferta(id: number | null) {
  return useQuery({
    queryKey: QUERY_KEYS.oferta(id!),
    queryFn:  () => turnosApi.obtenerOferta(id!),
    enabled: id !== null,
  });
}

// ── Cache helpers ─────────────────────────────────────────────────────────

function aplicarEstadoEnCache(
  qc: ReturnType<typeof useQueryClient>,
  asignacion: Asignacion,
  ofertaId: number,
) {
  qc.setQueryData<OfertaDetalle>(QUERY_KEYS.oferta(ofertaId), (old) => {
    if (!old) return old;
    return {
      ...old,
      asignaciones: old.asignaciones.map((a) =>
        a.id === asignacion.id ? { ...a, estado: asignacion.estado } : a
      ),
    };
  });
  qc.setQueryData<PaginatedResponse<Asignacion>>(
    QUERY_KEYS.asignaciones({ gestor: true }),
    (old) => {
      if (!old) return old;
      return { ...old, data: old.data.map((a) => a.id === asignacion.id ? { ...a, estado: asignacion.estado } : a) };
    },
  );
  qc.invalidateQueries({ queryKey: QUERY_KEYS.oferta(ofertaId) });
  qc.invalidateQueries({ queryKey: ['ofertas'] });
  qc.invalidateQueries({ queryKey: ['asignaciones'] });
}

// ── Mutations ─────────────────────────────────────────────────────────────

/** Confirmar una postulación pendiente (gestores/admin). */
export function useConfirmar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ asignacionId }: { asignacionId: number; ofertaId: number }) =>
      turnosApi.confirmar(asignacionId),
    onSuccess: (data, { ofertaId }) => aplicarEstadoEnCache(qc, data, ofertaId),
  });
}

/** Postular a una oferta. Devuelve warnings si el turno ya comenzó. Invalida misTurnos y la oferta en cuestión. */
export function useAplicar() {
  const qc = useQueryClient();
  return useMutation({
    // Un reintento tras timeout recibe 409 "ya postulado" aunque el primer intento sí funcionó: se toma como éxito.
    mutationFn: ({ ofertaId, puestoId }: { ofertaId: number; puestoId: number }) =>
      turnosApi.aplicar(ofertaId, puestoId).catch((err): Asignacion => {
        if (esYaPostulado(err)) return {} as Asignacion;
        throw err;
      }),
    // Se devuelve la promesa: la mutación sigue "pendiente" hasta que el refetch trae el estado nuevo,
    // así el botón no reaparece pulsable con red lenta mientras la pantalla aún muestra el estado viejo.
    onSuccess: (data, { ofertaId }) => Promise.all([
      qc.invalidateQueries({ queryKey: QUERY_KEYS.misTurnos }),
      qc.invalidateQueries({ queryKey: QUERY_KEYS.oferta(ofertaId) }),
      qc.invalidateQueries({ queryKey: ['ofertas'] }),
    ]),
  });
}

/** Retirar postulación. */
export function useRetirar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ofertaId, puestoId }: { ofertaId: number; puestoId: number }) =>
      turnosApi.retirar(ofertaId, puestoId),
    onSuccess: (_, { ofertaId }) => Promise.all([
      qc.invalidateQueries({ queryKey: QUERY_KEYS.misTurnos }),
      qc.invalidateQueries({ queryKey: QUERY_KEYS.oferta(ofertaId) }),
      qc.invalidateQueries({ queryKey: ['ofertas'] }),
    ]),
  });
}

/** Cancelar una asignación confirmada, devuelve la plaza (gestores/admin). */
export function useCancelar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ asignacionId }: { asignacionId: number; ofertaId: number }) =>
      turnosApi.cancelar(asignacionId),
    onSuccess: (data, { ofertaId }) => aplicarEstadoEnCache(qc, data, ofertaId),
  });
}

/** Rechazar una postulación pendiente (gestores/admin). */
export function useRechazar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ asignacionId }: { asignacionId: number; ofertaId: number }) =>
      turnosApi.rechazar(asignacionId),
    onSuccess: (data, { ofertaId }) => aplicarEstadoEnCache(qc, data, ofertaId),
  });
}

/** Marcar ingreso con GPS. */
export function useMarcarIngreso() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, lat, lng }: { id: number; lat?: number; lng?: number }) =>
      turnosApi.marcarIngreso(id, lat, lng, await getDeviceId()),
    onSuccess: (_, { id }) => Promise.all([
      qc.invalidateQueries({ queryKey: QUERY_KEYS.misTurnos }),
      qc.invalidateQueries({ queryKey: QUERY_KEYS.asignacion(id) }),
    ]),
  });
}

/** Marcar egreso con firma + ubicación (el backend valida geofence según el cargo). */
export function useMarcarEgreso() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, firma, lat, lng }: { id: number; firma: string; lat?: number; lng?: number }) =>
      turnosApi.marcarEgreso(id, firma, lat, lng),
    onSuccess: (_, { id }) => Promise.all([
      qc.invalidateQueries({ queryKey: QUERY_KEYS.misTurnos }),
      qc.invalidateQueries({ queryKey: QUERY_KEYS.asignacion(id) }),
    ]),
  });
}

/** El trabajador responde a una asignación 'por_reconfirmar' (aceptar de nuevo o declinar). */
export function useReconfirmarAsignacion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, acepta }: { id: number; acepta: boolean }) =>
      turnosApi.reconfirmarAsignacion(id, acepta),
    onSuccess: (_, { id }) => {
      qc.invalidateQueries({ queryKey: QUERY_KEYS.misTurnos });
      qc.invalidateQueries({ queryKey: QUERY_KEYS.asignacion(id) });
      qc.invalidateQueries({ queryKey: QUERY_KEYS.ofertas() });
    },
  });
}

/** El trabajador decide sobre la propuesta de bajarle el pago de un turno que ya trabajó (autoriza o no). */
export function useDecidirCompensacion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, autoriza }: { id: number; autoriza: boolean }) =>
      autoriza ? turnosApi.autorizarCompensacion(id) : turnosApi.rechazarCompensacion(id),
    onSuccess: (_, { id }) => {
      qc.invalidateQueries({ queryKey: QUERY_KEYS.misTurnos });
      qc.invalidateQueries({ queryKey: QUERY_KEYS.asignacion(id) });
      qc.invalidateQueries({ queryKey: ['asignaciones'] });
    },
  });
}

/** El trabajador da por enterado su turno fallido (fuerza mayor) y la compensación. */
export function useAceptarFallido() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => turnosApi.aceptarFallido(id),
    onSuccess: (_, id) => {
      qc.invalidateQueries({ queryKey: QUERY_KEYS.misTurnos });
      qc.invalidateQueries({ queryKey: QUERY_KEYS.asignacion(id) });
    },
  });
}

/** El trabajador cancela su turno confirmado (penaliza si faltan < 12 h; ver `penalizado` en la respuesta). */
export function useCancelarPropiaAsignacion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => turnosApi.cancelarPropia(id),
    onSuccess: (_, id) => {
      qc.invalidateQueries({ queryKey: QUERY_KEYS.misTurnos });
      qc.invalidateQueries({ queryKey: QUERY_KEYS.asignacion(id) });
      qc.invalidateQueries({ queryKey: QUERY_KEYS.ofertas() });
    },
  });
}

/** Liquidación de turnos por trabajador (gestores/admin). */
export function useLiquidacionTurnos(
  params?: { fecha_inicio?: string; fecha_fin?: string },
  opts: { enabled?: boolean } = {},
) {
  return useQuery<LiquidacionTurnosTrabajador[]>({
    queryKey: QUERY_KEYS.liquidacion(params),
    queryFn:  () => turnosApi.liquidacion(params),
    staleTime: 60_000,
    enabled:  opts.enabled ?? true,
  });
}

/** Solo el total a pagar del rango: liviano, para tableros que no necesitan el detalle. */
export function useLiquidacionTurnosTotal(
  params?: { fecha_inicio?: string; fecha_fin?: string },
  opts: { enabled?: boolean } = {},
) {
  return useQuery<number>({
    // Empieza por 'liquidacion-turnos' para que las mutaciones que invalidan la liquidación lo refresquen también.
    queryKey: ['liquidacion-turnos', 'total', params] as const,
    queryFn:  () => turnosApi.liquidacionTotal(params),
    staleTime: 60_000,
    enabled:  opts.enabled ?? true,
  });
}

/**
 * Calificar una asignación completada (gestores/admin).
 * Invalida el detalle de la asignación y el perfil del trabajador (ranking).
 */
export function useCalificar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      calificacion,
      comentario,
    }: {
      id: number;
      calificacion: number;
      comentario?: string;
    }) => turnosApi.calificar(id, calificacion, comentario),
    onSuccess: (_, { id }) => {
      qc.invalidateQueries({ queryKey: QUERY_KEYS.asignacion(id) });
      qc.invalidateQueries({ queryKey: ['asignaciones'] });
      qc.invalidateQueries({ queryKey: QUERY_KEYS.misTurnos });
    },
  });
}

/** Marcar no-presentado (jefe/admin) — registra 0 estrellas automático y recalcula ranking. */
export function useNoPresentado() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ asignacionId }: { asignacionId: number; ofertaId: number }) =>
      turnosApi.marcarNoPresentado(asignacionId),
    onSuccess: (data, { ofertaId }) => aplicarEstadoEnCache(qc, data, ofertaId),
  });
}

/**
 * Corrección manual de ingreso/egreso (gestores) — para cuando el trabajador
 * olvidó marcar. Un campo omitido (no enviado) deja ese valor sin cambios;
 * el backend rechaza `null` porque falla la validación isISO8601().
 */
export function useCorregirAsignacion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ asignacionId, ofertaId: _ofertaId, ...datos }: {
      asignacionId: number; ofertaId: number;
      hora_ingreso_real?: string; hora_egreso_real?: string;
    }) => turnosApi.corregirAsignacion(asignacionId, datos),
    onSuccess: (data, { ofertaId, asignacionId }) => {
      aplicarEstadoEnCache(qc, data, ofertaId);
      qc.invalidateQueries({ queryKey: QUERY_KEYS.asignacion(asignacionId) });
    },
  });
}

/** Agrega o edita el bono extra (ej. propina) de un turno puntual (jefe/admin). */
export function useAgregarBono() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ asignacionId, monto, motivo }: {
      asignacionId: number; monto: number; motivo?: string;
    }) => turnosApi.agregarBono(asignacionId, { monto, motivo }),
    onSuccess: (_data, { asignacionId }) => {
      qc.invalidateQueries({ queryKey: QUERY_KEYS.asignacion(asignacionId) });
      qc.invalidateQueries({ queryKey: ['asignaciones'] });
      qc.invalidateQueries({ queryKey: QUERY_KEYS.misTurnos });
      qc.invalidateQueries({ queryKey: ['liquidacion-turnos'] });
    },
  });
}

/** Duplicar una oferta existente a una nueva fecha/hora (gestores). */
export function useDuplicarOferta() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ofertaId, fecha, hora_inicio }: { ofertaId: number; fecha: string; hora_inicio?: string }) =>
      turnosApi.duplicarOferta(ofertaId, fecha, hora_inicio),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QUERY_KEYS.ofertas() });
      // La copia conserva el grupo: cambian sus contadores y fechas.
      qc.invalidateQueries({ queryKey: GRUPOS_KEY });
    },
  });
}

/** Vincular un turno ya creado a un grupo (o quitarlo con `null`). Cambian el turno y los contadores del grupo. */
export function useVincularGrupo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ofertaId, grupoId }: { ofertaId: number; grupoId: number | null }) =>
      turnosApi.vincularOfertaAGrupo(ofertaId, grupoId),
    onSuccess: (_d, { ofertaId }) => {
      qc.invalidateQueries({ queryKey: QUERY_KEYS.oferta(ofertaId) });
      qc.invalidateQueries({ queryKey: QUERY_KEYS.ofertas() });
      qc.invalidateQueries({ queryKey: ['asignaciones'] });
      qc.invalidateQueries({ queryKey: GRUPOS_KEY });
    },
  });
}

/** Marcar una oferta como completada a mano — el jefe/admin decide, sin depender de la fecha ni del estado de las asignaciones. */
export function useCompletarOferta() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ofertaId, capearHoras }: { ofertaId: number; capearHoras?: boolean }) =>
      turnosApi.completarOferta(ofertaId, { capearHoras }),
    onSuccess: (_data, { ofertaId }) => {
      qc.invalidateQueries({ queryKey: QUERY_KEYS.ofertas() });
      qc.invalidateQueries({ queryKey: QUERY_KEYS.oferta(ofertaId) });
    },
  });
}

/** Cancelar una oferta completa — libera todas las plazas y notifica a los asignados. */
export function useCancelarOferta() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ofertaId: number) => turnosApi.cancelarOferta(ofertaId),
    onSuccess: (_data, ofertaId) => {
      qc.invalidateQueries({ queryKey: QUERY_KEYS.ofertas() });
      qc.invalidateQueries({ queryKey: QUERY_KEYS.oferta(ofertaId) });
    },
  });
}

/**
 * Cancelar la oferta por fuerza mayor — quien ya marcó ingreso recibe una
 * compensación en vez de perder el turno sin nada; el resto queda cancelado
 * sin pago, igual que useCancelarOferta.
 */
export function useMarcarOfertaFallida() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ofertaId, motivo, compensaciones }: {
      ofertaId: number;
      motivo?: string;
      compensaciones?: { asignacion_id: number; monto: number }[];
    }) => turnosApi.marcarOfertaFallida(ofertaId, { motivo, compensaciones }),
    onSuccess: (_data, { ofertaId }) => {
      qc.invalidateQueries({ queryKey: QUERY_KEYS.ofertas() });
      qc.invalidateQueries({ queryKey: QUERY_KEYS.oferta(ofertaId) });
    },
  });
}

/** Borrar definitivamente una oferta ya cancelada que nunca tuvo postulantes (creada por error). */
export function useEliminarOfertaDefinitivo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ofertaId: number) => turnosApi.eliminarOfertaDefinitivo(ofertaId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QUERY_KEYS.ofertas() });
    },
  });
}

/** Catálogo de cargos (sistema + custom de la empresa). */
export function useCargos(enabled = true) {
  return useQuery({
    queryKey: QUERY_KEYS.cargos,
    queryFn:  () => cargosApi.listar(),
    staleTime: 5 * 60_000,
    enabled,
  });
}

export function useCrearCargo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: CrearCargoPayload) => cargosApi.crear(payload),
    onSuccess: () => qc.invalidateQueries({ queryKey: QUERY_KEYS.cargos }),
  });
}

export function useActualizarCargo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, payload }: { id: number; payload: ActualizarCargoPayload }) =>
      cargosApi.actualizar(id, payload),
    onSuccess: () => qc.invalidateQueries({ queryKey: QUERY_KEYS.cargos }),
  });
}

export function useEliminarCargo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => cargosApi.eliminar(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: QUERY_KEYS.cargos }),
  });
}

/** Certifica a un trabajador ya vinculado (activo) para un cargo. */
export function useAsignarCargoAVinculo() {
  return useMutation({
    mutationFn: ({ vinculoId, cargoId }: { vinculoId: number; cargoId: number }) =>
      cargosApi.asignarAVinculo(vinculoId, cargoId),
  });
}

/** Funciones (responsabilidades) que el cargo tiene en mi empresa. */
export function useFuncionesCargo(cargoId: number | null, enabled = true) {
  return useQuery({
    queryKey: QUERY_KEYS.funcionesCargo(cargoId ?? 0),
    queryFn:  () => cargosApi.listarFunciones(cargoId as number),
    staleTime: 5 * 60_000,
    enabled: enabled && cargoId != null,
  });
}

/** Diligencia (reemplaza) el listado de funciones de un cargo. Solo jefe_turnos/admin. */
export function useActualizarFuncionesCargo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ cargoId, funciones }: { cargoId: number; funciones: string[] }) =>
      cargosApi.actualizarFunciones(cargoId, funciones),
    onSuccess: (data: CargoFuncion[], { cargoId }) => {
      qc.setQueryData(QUERY_KEYS.funcionesCargo(cargoId), data);
    },
  });
}

/** Crea una nueva oferta de turno con sus puestos. */
export function useCrearOferta() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: CrearOfertaPayload) => turnosApi.crearOferta(payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QUERY_KEYS.ofertas() });
      // useExisteAlgunaOferta no vence por tiempo — solo se refresca acá, cuando el hecho cambia de verdad.
      qc.invalidateQueries({ queryKey: ['ofertas', 'existe-alguna'] });
      // Cambió el total y las fechas del grupo al que se agregó el turno.
      qc.invalidateQueries({ queryKey: GRUPOS_KEY });
    },
  });
}

/** Edita una oferta existente (solo mientras está 'abierta' o 'borrador'). */
export function useActualizarOferta() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...payload }: { id: number } & ActualizarOfertaPayload) =>
      turnosApi.actualizarOferta(id, payload),
    onSuccess: (_data, { id }) => {
      qc.invalidateQueries({ queryKey: QUERY_KEYS.ofertas() });
      qc.invalidateQueries({ queryKey: QUERY_KEYS.oferta(id) });
    },
  });
}

/** Descuentos del turno (pendientes, aceptados y rechazados). */
export function useDescuentosAsignacion(asignacionId: number, opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: QUERY_KEYS.descuentosAsignacion(asignacionId),
    queryFn:  () => turnosApi.listarDescuentosAsignacion(asignacionId),
    staleTime: 30_000,
    enabled:  (opts.enabled ?? true) && asignacionId > 0,
  });
}

/** El trabajador acepta o rechaza un descuento; el aceptado cambia su liquidación. */
export function useResponderDescuento() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, aceptar }: { id: number; aceptar: boolean; asignacionId: number }) =>
      turnosApi.responderDescuento(id, aceptar),
    onSuccess: (_data, { asignacionId }) => {
      qc.invalidateQueries({ queryKey: QUERY_KEYS.descuentosAsignacion(asignacionId) });
      // Puede reiniciar la firma del contrato: la tarjeta del turno tiene que reflejarlo.
      qc.invalidateQueries({ queryKey: QUERY_KEYS.asignacion(asignacionId) });
      qc.invalidateQueries({ queryKey: QUERY_KEYS.misTurnos });
      qc.invalidateQueries({ queryKey: ['liquidacion-turnos'] });
    },
  });
}

/** El gestor registra un descuento sobre un turno completado (CST art. 113: tope 1/5 tarifa día). */
export function useCrearDescuento() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ asignacionId, monto, motivo }: { asignacionId: number; monto: number; motivo: string }) =>
      turnosApi.crearDescuento(asignacionId, { monto, motivo }),
    onSuccess: (_data, { asignacionId }) => {
      qc.invalidateQueries({ queryKey: QUERY_KEYS.descuentosAsignacion(asignacionId) });
    },
  });
}

/** El gestor retira un descuento registrado por error. */
export function useEliminarDescuento() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id }: { id: number; asignacionId: number }) => turnosApi.eliminarDescuento(id),
    onSuccess: (_data, { asignacionId }) => {
      qc.invalidateQueries({ queryKey: QUERY_KEYS.descuentosAsignacion(asignacionId) });
      qc.invalidateQueries({ queryKey: QUERY_KEYS.asignacion(asignacionId) });
      qc.invalidateQueries({ queryKey: QUERY_KEYS.misTurnos });
      qc.invalidateQueries({ queryKey: ['liquidacion-turnos'] });
    },
  });
}

/**
 * Agrega una vacante a una oferta existente. Pisa el puesto actualizado
 * directo en la cache de la oferta (en vez de solo invalidar y esperar un
 * refetch) para que el nuevo valor se vea de inmediato, sin la ventana donde
 * la UI muestra brevemente el valor viejo mientras el refetch está en vuelo.
 */
export function useActualizarPuesto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ofertaId, puestoId, ...payload }: { ofertaId: number; puestoId: number; plazas?: number; tarifa_dia?: number }) =>
      turnosApi.actualizarPuesto(ofertaId, puestoId, payload),
    onSuccess: (puestoActualizado, { ofertaId }) => {
      qc.setQueryData<OfertaDetalle>(QUERY_KEYS.oferta(ofertaId), (old) =>
        old ? { ...old, puestos: old.puestos.map(p => p.id === puestoActualizado.id ? puestoActualizado : p) } : old
      );
      qc.invalidateQueries({ queryKey: QUERY_KEYS.ofertas() });
    },
  });
}

export function useCrearPuesto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ofertaId, ...payload }: { ofertaId: number } & CrearPuestoPayload) =>
      turnosApi.crearPuesto(ofertaId, payload),
    onSuccess: (_data, { ofertaId }) => {
      qc.invalidateQueries({ queryKey: QUERY_KEYS.ofertas() });
      qc.invalidateQueries({ queryKey: QUERY_KEYS.oferta(ofertaId) });
    },
  });
}
