import { api } from './client';
import type { TipoLiquidacion } from './empresas';

// ── Types ─────────────────────────────────────────────────────────────────

// 'por_reconfirmar': estaba 'confirmado' pero el gestor cambió fecha/hora/lugar
// de la oferta — deja de contar en plazas_cubiertas hasta que el trabajador
// reconfirme (→ 'confirmado') o decline (→ 'cancelado'). Ver reconfirmarAsignacion.
// 'fallido': cancelación de la oferta por fuerza mayor (ver marcarOfertaFallida)
// mientras ya estaba 'en_progreso' — a diferencia de 'cancelado', conlleva una
// compensación (pago_total queda fijado al monto de la compensación).
export type EstadoAsignacion =
  | 'pendiente'
  | 'confirmado'
  | 'en_progreso'
  | 'completado'
  | 'no_presentado'
  | 'cancelado'
  | 'por_reconfirmar'
  | 'fallido';

// Fuente de verdad para validación en runtime. El backend (JS) debe
// mantenerse en sync con este array; ver backend/config/constants.js.
export const ESTADOS_ASIGNACION = [
  'pendiente',
  'confirmado',
  'en_progreso',
  'completado',
  'no_presentado',
  'cancelado',
  'por_reconfirmar',
  'fallido',
] as const satisfies EstadoAsignacion[];

/**
 * Compensación mínima de un turno fallido (fuerza mayor): la mitad de la tarifa_dia del puesto,
 * por trabajador. El backend la exige (backend/config/constants.js → COMPENSACION_FALLIDO_MINIMA):
 * mantener iguales.
 */
export const COMPENSACION_FALLIDO_MINIMA = 0.5;

export type EstadoOferta =
  | 'borrador'
  | 'abierta'
  | 'publicada'
  | 'en_proceso'
  | 'cerrada'
  | 'completada'
  | 'cancelada';

export type TipoGeofence = 'oferta' | 'fijo' | 'zonal' | 'libre';

export type GeofenceInfo =
  | { tipo: 'oferta'; nombre: string | null; latitud: number | null; longitud: number | null; radio_metros: number }
  | { tipo: 'fijo';   nombre: string;        latitud: number;        longitud: number;        radio_metros: number }
  | { tipo: 'zonal' }
  | { tipo: 'libre' };

export interface Asignacion {
  id: number;
  empresa_id: number;
  oferta_id: number;
  trabajador_id: number;
  /** Grupo del turno (etiqueta de la tarjeta). null o ausente = sin grupo. */
  grupo_id?: number | null;
  grupo_nombre?: string | null;
  /** Cómo llama la empresa de este turno a sus grupos («Evento», «Obra»…); null = «Grupo». Un trabajador en dos empresas ve dos nombres. */
  grupo_etiqueta?: string | null;
  estado: EstadoAsignacion;
  hora_ingreso_real: string | null;
  hora_egreso_real: string | null;
  horas_trabajadas: number | null;
  pago_total: number | null;
  /** Descuentos que el trabajador ya aceptó sobre este turno (MySQL lo manda como texto). Lo que cobra es `pago_total` menos esto. */
  descuento_aceptado?: number | string | null;
  /** Bono extra (ej. propina) que el gestor asignó a este turno — ya sumado dentro de `pago_total`. */
  bono_monto?: number;
  bono_motivo?: string | null;
  latitud_ingreso: number | null;
  longitud_ingreso: number | null;
  latitud_egreso: number | null;
  longitud_egreso: number | null;
  sospechoso: 0 | 1; // otro trabajador marcó ingreso desde el mismo dispositivo y ubicación — posible buddy punching, solo auditoría
  /** Solo en el detalle (gestor); los listados no la traen — pesa ~100 KB. */
  firma_digital?: string | null;
  created_at: string;
  /** Solo presente en listarPorUsuario (feed "Mis Turnos" multi-empresa del trabajador). */
  empresa_nombre?: string;
  empresa_tipo_liquidacion?: TipoLiquidacion;
  // Joined from ofertas_turno
  oferta_titulo: string;
  oferta_descripcion: string | null;
  /** Detalles adicionales para el trabajador (ej. qué llevar) — el trabajador SÍ los ve, pero nunca salen en el contrato. */
  oferta_notas_adicionales?: string | null;
  oferta_externo_notas: string | null;
  oferta_fecha: string; // YYYY-MM-DD
  hora_inicio: string;  // HH:MM:SS
  hora_fin_estimada: string | null;
  /** 1 si el turno termina al día siguiente (cruza la medianoche). */
  fin_dia_siguiente?: number | null;
  lugar: string | null;
  /** Nombre corto del lugar (tarjetas y cuenta de cobro); la dirección completa sigue en `lugar`. */
  lugar_alias?: string | null;
  latitud: number | null;
  longitud: number | null;
  encargado_nombre: string | null;
  encargado_telefono: string | null;
  // Joined from oferta_puestos
  tarifa_dia: number;
  puesto_id?: number;
  cargo_id?: number;
  cargo_codigo?: string;
  cargo_nombre?: string;
  tipo_geofence?: TipoGeofence;
  /** Capacidad del puesto al momento de la consulta — solo en obtenerConDetalles (detalle de una asignación). */
  plazas?: number;
  plazas_cubiertas?: number;
  // Constructed by model — obtenerConDetalles, listarPorTrabajador, listarPorUsuario
  geofence_info?: GeofenceInfo;
  // Hour breakdown (computed on-the-fly for completado shifts — all optional)
  horas_ordinarias?: number;
  horas_extra_diurnas?: number;
  horas_extra_nocturnas?: number;
  horas_nocturnas?: number;
  horas_festivo?: number;
  es_festivo?: number;
  // Auditoría de acciones de gestores
  rechazado_por: number | null;
  rechazado_at: string | null;
  cancelado_por: number | null;
  cancelado_at: string | null;
  /** Solo presente cuando estado === 'fallido' — por qué se canceló por fuerza mayor (ej. "Fuerza mayor"). */
  compensacion_motivo?: string | null;
  fallido_por?: number | null;
  fallido_at?: string | null;
  /** Cuándo el trabajador dio por enterado el turno fallido; null = aún no (el pago no depende de esto). */
  fallido_aceptado_at?: string | null;
  /**
   * Propuesta de compensación sobre un turno que el trabajador YA completó y que bajaría su pago (fuerza mayor).
   * 'pendiente': espera su autorización y mientras tanto se le paga según su contrato; 'rechazada': no la autorizó;
   * 'autorizada': el turno ya pasó a 'fallido'. null/ausente: nunca hubo propuesta.
   */
  compensacion_propuesta?: number | string | null;
  compensacion_decision?: 'pendiente' | 'autorizada' | 'rechazada' | null;
  compensacion_decision_at?: string | null;
  // Joined from calificaciones_turno (LEFT JOIN — null if not yet rated)
  calificacion: number | null;
  calificacion_comentario: string | null;
  /** Si es `0`, el contrato del turno completado aún no lo firma el trabajador
   *  — su pago no cuenta en la liquidación hasta que exista la firma. Siempre
   *  viene `0` cuando trabajador_tipo es 'nomina' aunque no exista contrato
   *  (no aplica — su turno eventual se paga como bono, no como contrato). */
  contrato_firmado?: 0 | 1;
  /** tipo del trabajador dueño de la asignación ('nomina' = turno eventual
   *  pagado como bono, sin contrato civil independiente). */
  trabajador_tipo?: 'nomina' | 'turnos' | 'ambos';
  /** Última firma digital guardada del trabajador (mismo campo que en Contrato/CuentaCobro) — permite reusarla al marcar egreso en vez de dibujarla de nuevo. */
  trabajador_firma_guardada?: string | null;
  // Joined from trabajadores (only in gestor detail view)
  trabajador_nombre?: string;
  trabajador_apellido?: string;
  trabajador_cargo?: string;
  trabajador_telefono?: string | null;
  trabajador_ranking?: number | null;
  trabajador_total_calificaciones?: number;
  /** Avisos devueltos por el backend (ej: turno ya empezó). Presente solo cuando hay condiciones que avisar. */
  warnings?: string[];
}

export interface CalificacionResponse {
  asignacion_id: number;
  trabajador_id: number;
  ranking: number;
  total_calificaciones: number;
}

export interface OfertaPuesto {
  id: number;
  cargo_id: number;
  cargo_codigo: string;
  cargo_nombre: string;
  plazas: number;
  plazas_cubiertas: number;
  tarifa_dia: number;
  notas: string | null;
  /** Solo presente justo después de crear/actualizar: aviso si `plazas` supera
   *  los trabajadores activos certificados para el cargo. No bloquea. */
  advertencia?: string | null;
}

/** Vacante nueva para una oferta ya creada (POST /ofertas/:id/puestos). */
export interface CrearPuestoPayload {
  cargo_id: number;
  plazas?: number;
  tarifa_dia: number;
  notas?: string;
}

/** Descuento sobre un turno completado. Solo los 'aceptado' restan del pago. */
export interface DescuentoTurno {
  id: number;
  monto: number;
  motivo: string;
  estado: 'pendiente' | 'aceptado' | 'rechazado';
  respondido_at: string | null;
  created_at: string;
}

/** Descuentos de un turno con el tope legal (art. 113 CST: 1/5 de la tarifa del día). */
export interface DescuentosAsignacion {
  descuentos: DescuentoTurno[];
  tarifa_dia: number;
  tope_cop: number;
  /** Pendientes + aceptados: lo que ya ocupa el tope. */
  comprometido_cop: number;
}

export type ParaQuienOferta = 'turnos' | 'nomina' | 'ambos';
export type VisibilidadOferta = 'abierta' | 'dirigida';

export interface OfertaDestinatario {
  trabajador_id: number;
  usuario_id: number;
  nombre: string;
  apellido: string;
}

/** Punto zonal acotado para este turno (migración 099) — ver PuntosMarcajeModel.listarZonalesEfectivos. */
export interface OfertaPuntoMarcaje {
  id: number;
  nombre: string;
  latitud: number;
  longitud: number;
  radio_metros: number;
}

export interface Oferta {
  id: number;
  empresa_id: number;
  /** Solo presente en el feed agregado multi-empresa (listarOfertas para trabajador_turnos). */
  empresa_nombre?: string;
  /** Grupo al que pertenece el turno (etiqueta de la tarjeta). null o ausente = sin grupo. */
  grupo_id?: number | null;
  grupo_nombre?: string | null;
  /** Solo en el detalle de una oferta; un grupo cerrado no recibe turnos nuevos. */
  grupo_estado?: 'activo' | 'cerrado' | null;
  titulo: string;
  descripcion: string | null;
  /** Detalles adicionales para el trabajador (ej. qué llevar) — el trabajador SÍ los ve, pero nunca salen en el contrato. */
  notas_adicionales: string | null;
  fecha: string; // YYYY-MM-DD
  hora_inicio: string;
  hora_fin_estimada: string | null;
  /** 1 si el turno termina al día siguiente (cruza la medianoche). */
  fin_dia_siguiente?: number | null;
  lugar: string | null;
  /** Nombre corto del lugar (tarjetas y cuenta de cobro); la dirección completa sigue en `lugar`. */
  lugar_alias?: string | null;
  /** Resuelta por geocodificación a partir de latitud/longitud (best-effort, puede tardar unos segundos
   *  tras crear la oferta o quedar null si no se pudo resolver). Alimenta el filtro por ciudad del
   *  directorio de empresas — no se muestra en ninguna pantalla todavía. */
  ciudad: string | null;
  latitud: number | null;
  longitud: number | null;
  /** Sin restricción de ubicación al marcar ingreso/egreso — gana sobre el tipo_geofence del cargo. */
  ubicacion_libre: 0 | 1;
  encargado_nombre: string | null;
  encargado_telefono: string | null;
  estado: EstadoOferta;
  para_quien: ParaQuienOferta;
  /** 'dirigida': solo `destinatarios` la ven/reciben notificación, sin filtro de ranking (el cargo sí se exige). */
  visibilidad: VisibilidadOferta;
  /** Presente cuando visibilidad = 'dirigida'. */
  destinatarios: OfertaDestinatario[];
  /** Puntos zonales que acotan el geofence de este turno — vacío = sin acotar (cualquier punto zonal de la empresa). */
  puntos_marcaje: OfertaPuntoMarcaje[];
  creado_por: number;
  created_at: string;
  puestos: OfertaPuesto[];
  /** Solo presente justo después de crear: avisos de capacidad por puesto
   *  (plazas pedidas > trabajadores certificados activos). No bloquea. */
  advertencias?: string[];
  /** Solo presente junto a `advertencias`: true si además ya está en el tope
   *  de trabajadores de su plan (invitar más gente rebotaría con 402). */
  cupo_lleno?: boolean;
  /** true: el turno ya terminó, todas sus asignaciones están resueltas
   *  (nadie pendiente/confirmado/en_progreso) y nadie le dio "Marcar completada"
   *  todavía — probable olvido del gestor. */
  necesita_completar?: boolean;
  /** Solo presente en la respuesta de completarOferta: cuántos trabajadores
   *  confirmados que nunca marcaron ingreso quedaron como no_presentado al completar. */
  no_presentados_al_completar?: number;
  /** Solo presente en la respuesta de completarOferta: cuántos trabajadores
   *  que seguían en_progreso (sin marcar salida) se cerraron a la fuerza —
   *  solo ocurre pasado el margen de gracia (DIAS_GRACIA_ASIGNACIONES_COLGADAS
   *  en el backend). Sus horas quedan capeadas en hora_fin_estimada salvo que
   *  se pida `capearHoras: false` ("cerrar ahora") al completar. */
  forzados_al_completar?: number;
  /** Solo presente junto a `forzados_al_completar`: true si ese cierre forzado
   *  usó la hora real del cierre en vez de capear en hora_fin_estimada. */
  forzados_con_hora_actual?: boolean;
  /** Solo presente en la respuesta de completarOferta: cuántos trabajadores
   *  'por_reconfirmar' que nunca respondieron al cambio de horario/lugar
   *  quedaron declinados (sin penalizar ranking) al completar la oferta. */
  auto_declinados_al_completar?: number;
}

export interface CrearOfertaPayload {
  titulo: string;
  descripcion?: string;
  /** Grupo de turnos al que pertenece. Debe ser de la empresa y estar activo; omitido = sin grupo. */
  grupo_id?: number;
  /** Detalles adicionales para el trabajador (ej. qué llevar) — el trabajador SÍ los ve, pero nunca salen en el contrato. */
  notas_adicionales?: string;
  fecha: string;           // YYYY-MM-DD
  hora_inicio: string;     // HH:mm:ss
  hora_fin_estimada?: string;
  /** El turno termina al día siguiente (cruza la medianoche). */
  fin_dia_siguiente?: boolean;
  lugar?: string;
  /** Nombre corto del lugar; opcional. */
  lugar_alias?: string;
  latitud?: number;
  longitud?: number;
  /** Sin restricción de ubicación al marcar ingreso/egreso (ej. rutas, entregas). Default: false. */
  ubicacion_libre?: boolean;
  encargado_nombre?: string;
  encargado_telefono?: string;
  para_quien?: ParaQuienOferta;
  /** 'dirigida' requiere trabajador_ids con al menos una persona. */
  visibilidad?: VisibilidadOferta;
  trabajador_ids?: number[];
  /** IDs de puntos_marcaje que acotan el geofence 'zonal' de este turno. Omitido = sin acotar. */
  punto_marcaje_ids?: number[];
  puestos: Array<{
    cargo_id: number;
    plazas: number;
    tarifa_dia: number;
    notas?: string;
  }>;
}

/**
 * Edición parcial de una oferta ya creada (PUT). Solo aplica mientras está en
 * 'abierta' o 'borrador' — el backend rechaza el resto de estados. Refleja
 * CAMPOS_EDITABLES en ofertas.model.js; puestos/destinatarios no son editables
 * acá. `punto_marcaje_ids` sí es editable — reemplaza por completo el set
 * acotado de este turno (enviar `[]` lo vuelve a dejar sin acotar).
 */
export interface ActualizarOfertaPayload {
  titulo?: string;
  descripcion?: string;
  /** Detalles adicionales para el trabajador (ej. qué llevar) — el trabajador SÍ los ve, pero nunca salen en el contrato. */
  notas_adicionales?: string;
  fecha?: string;
  hora_inicio?: string;
  hora_fin_estimada?: string;
  fin_dia_siguiente?: boolean;
  lugar?: string;
  /** Nombre corto del lugar; con '' se quita. */
  lugar_alias?: string;
  latitud?: number;
  longitud?: number;
  ubicacion_libre?: boolean;
  encargado_nombre?: string;
  encargado_telefono?: string;
  para_quien?: ParaQuienOferta;
  punto_marcaje_ids?: number[];
}

export interface OfertaDetalle extends Oferta {
  asignaciones: AsignacionResumen[];
}

export interface AsignacionResumen {
  id: number;
  trabajador_id: number;
  trabajador_nombre: string;
  trabajador_apellido: string;
  estado: EstadoAsignacion;
  puesto_id: number;
  cargo_codigo: string;
  cargo_nombre: string;
  /** Lo que ya tiene a pagar este turno (DECIMAL: puede llegar como string). */
  pago_total?: number | string | null;
  /** Bono ya otorgado: el pago tras la compensación es compensación + bono. */
  bono_monto?: number | string | null;
}

export interface PaginatedResponse<T> {
  data: T[];
  pagination: { page: number; limit: number; total: number };
}

export interface LiquidacionTurnoLinea {
  asignacion_id: number;
  /** 'fallido': compensación por fuerza mayor, no un turno trabajado — se paga igual que 'completado'. */
  estado?: EstadoAsignacion;
  /** Solo presente cuando estado === 'fallido'. */
  compensacion_motivo?: string | null;
  /** Agrupa líneas del mismo turno entre distintos trabajadores — ver liquidacionPorTurno(). */
  oferta_id: number;
  oferta_titulo: string;
  oferta_descripcion: string | null;
  oferta_fecha: string;
  hora_inicio: string;
  hora_fin_estimada: string | null;
  fin_dia_siguiente?: number | null;
  lugar: string | null;
  /** Nombre corto del lugar (tarjetas y cuenta de cobro); la dirección completa sigue en `lugar`. */
  lugar_alias?: string | null;
  /** Grupo de turnos al que pertenece el turno; null si no tiene. */
  grupo_id?: number | null;
  grupo_nombre?: string | null;
  hora_ingreso_real: string | null;
  hora_egreso_real: string | null;
  horas_trabajadas: number;
  tarifa_dia: number;
  cargo_nombre: string;
  pago_extra: number;
  /** Bono extra (ej. propina) de este turno — ya sumado dentro de `pago_total`. */
  bono_monto: number;
  bono_motivo: string | null;
  pago_total: number;
  calificacion: number | null;
  /** Si es `false`, el contrato del turno aún no lo firma el trabajador —
   *  su pago no está incluido en los totales de `LiquidacionTurnosTrabajador`. */
  firmado_trabajador: boolean;
  /** Propuesta de compensación sin respuesta del trabajador: el turno está en espera y no suma ni resta todavía. */
  pendiente_autorizacion?: boolean;
}

export interface LiquidacionTurnosTrabajador {
  trabajador_id: number;
  nombre: string;
  apellido: string;
  cargo: string | null;
  ranking: number | null;
  total_calificaciones: number;
  total_turnos: number;
  total_horas: number;
  pago_base: number;
  pago_extra: number;
  /** Suma de bonos extra (ej. propinas) de los turnos firmados — ya incluida en `pago_total`. */
  bono_monto: number;
  pago_total: number;
  /** Turnos completados sin firma del trabajador, excluidos de los totales de pago. */
  turnos_pendientes_firma: number;
  /** Turnos en espera de que el trabajador autorice una compensación: no suman ni restan en los totales. */
  turnos_pendientes_autorizacion?: number;
  turnos: LiquidacionTurnoLinea[];
}

// ── API ───────────────────────────────────────────────────────────────────

export const turnosApi = {
  // ── Mis turnos (trabajador) ───────────────────────────────────────────

  /** Todos los turnos y postulaciones del trabajador autenticado. */
  misTurnos(): Promise<Asignacion[]> {
    return api.get<Asignacion[]>('/api/turnos/mis-turnos');
  },

  // ── Ofertas ───────────────────────────────────────────────────────────

  /** Lista de ofertas con filtros opcionales. */
  listarOfertas(params?: {
    estado?: EstadoOferta;
    disponibles?: boolean;
    fecha?: string;
    fecha_desde?: string;
    fecha_hasta?: string;
    page?: number;
    limit?: number;
    para_quien?: ParaQuienOferta;
  }): Promise<PaginatedResponse<Oferta>> {
    const qs = new URLSearchParams();
    if (params?.estado) qs.set('estado', params.estado);
    if (params?.disponibles) qs.set('disponibles', '1');
    if (params?.fecha) qs.set('fecha', params.fecha);
    if (params?.fecha_desde) qs.set('fecha_desde', params.fecha_desde);
    if (params?.fecha_hasta) qs.set('fecha_hasta', params.fecha_hasta);
    if (params?.page)  qs.set('page',  String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.para_quien) qs.set('para_quien', params.para_quien);
    const query = qs.toString() ? `?${qs}` : '';
    return api.get<PaginatedResponse<Oferta>>(`/api/turnos/ofertas${query}`);
  },

  /** Detalle de una oferta + sus asignaciones. */
  obtenerOferta(id: number): Promise<OfertaDetalle> {
    return api.get<OfertaDetalle>(`/api/turnos/ofertas/${id}`);
  },

  /** Crea una oferta nueva con sus puestos en una sola transacción. */
  crearOferta(payload: CrearOfertaPayload): Promise<Oferta> {
    return api.post<Oferta>('/api/turnos/ofertas', payload);
  },

  /**
   * Vincula la oferta a un grupo, la cambia de grupo o la saca de él (`null`). Es solo una etiqueta:
   * se permite en cualquier estado del turno. 409 si el grupo está cerrado, 404 si no es de la empresa.
   */
  vincularOfertaAGrupo(ofertaId: number, grupoId: number | null): Promise<OfertaDetalle> {
    return api.put<OfertaDetalle>(`/api/turnos/ofertas/${ofertaId}/grupo`, { grupo_id: grupoId });
  },

  /**
   * Edita una oferta existente (parcial). Solo mientras esté 'abierta' o
   * 'borrador' — el backend rechaza el resto de estados con 409.
   */
  actualizarOferta(ofertaId: number, payload: ActualizarOfertaPayload): Promise<Oferta> {
    return api.put<Oferta>(`/api/turnos/ofertas/${ofertaId}`, payload);
  },

  /** Descuentos de un turno. Lo ve el gestor o el trabajador dueño del turno. */
  listarDescuentosAsignacion(asignacionId: number): Promise<DescuentosAsignacion> {
    return api.get<DescuentosAsignacion>(`/api/turnos/descuentos/asignacion/${asignacionId}`);
  },

  /** El trabajador dueño del turno acepta o rechaza un descuento pendiente. */
  responderDescuento(id: number, aceptar: boolean): Promise<DescuentoTurno & { requiere_nueva_firma: boolean }> {
    return api.post<DescuentoTurno & { requiere_nueva_firma: boolean }>(`/api/turnos/descuentos/${id}/responder`, { aceptar });
  },

  /** El gestor registra un descuento sobre un turno completado; queda pendiente de aceptación. */
  crearDescuento(asignacionId: number, data: { monto: number; motivo: string }): Promise<DescuentoTurno> {
    return api.post<DescuentoTurno>(`/api/turnos/descuentos/asignacion/${asignacionId}`, data);
  },

  /** El gestor retira un descuento registrado por error. */
  eliminarDescuento(id: number): Promise<void> {
    return api.delete<void>(`/api/turnos/descuentos/${id}`);
  },

  /** Agrega una vacante (puesto) a una oferta existente. Sin restricción de estado en el backend. */
  crearPuesto(ofertaId: number, payload: CrearPuestoPayload): Promise<OfertaPuesto> {
    return api.post<OfertaPuesto>(`/api/turnos/ofertas/${ofertaId}/puestos`, payload);
  },

  /**
   * Cambia plazas y/o tarifa_dia de una vacante. El backend rechaza (409) bajar
   * las plazas por debajo de las ya cubiertas, y cambiar tarifa_dia si ya hay
   * alguien en_progreso/completado en ese puesto — a quien esté 'confirmado' lo
   * pasa a 'por_reconfirmar' y le notifica el nuevo pago.
   */
  actualizarPuesto(
    ofertaId: number,
    puestoId: number,
    payload: { plazas?: number; tarifa_dia?: number; notas?: string | null }
  ): Promise<OfertaPuesto> {
    return api.patch<OfertaPuesto>(`/api/turnos/ofertas/${ofertaId}/puestos/${puestoId}`, payload);
  },

  /**
   * Duplica una oferta a una nueva fecha (copia título, lugar y puestos).
   * `hora_inicio` (HH:MM:SS) es opcional — si se omite, conserva el horario original;
   * si se envía, la hora de fin se recalcula para conservar la misma duración.
   */
  duplicarOferta(ofertaId: number, fecha: string, hora_inicio?: string): Promise<Oferta> {
    return api.post<Oferta>(`/api/turnos/ofertas/${ofertaId}/duplicar`, { fecha, hora_inicio });
  },

  /** Marca la oferta como completada a mano (el jefe/admin decide, sin depender de la fecha ni del estado de las asignaciones). */
  /**
   * `capearHoras` (default true): si al completar hay que forzar el cierre de
   * alguien en_progreso colgado (pasado el margen de gracia), decide si sus
   * horas quedan capeadas en hora_fin_estimada o cuentan hasta el momento real
   * del cierre ("cerrar ahora"). Sin nadie colgado, no tiene efecto.
   */
  completarOferta(ofertaId: number, opts?: { capearHoras?: boolean }): Promise<Oferta> {
    return api.post<Oferta>(`/api/turnos/ofertas/${ofertaId}/completar`, {
      capear_horas: opts?.capearHoras ?? true,
    });
  },

  /** Cancela una oferta completa (todos sus puestos) y notifica a los postulados/asignados. */
  cancelarOferta(ofertaId: number): Promise<null> {
    return api.delete<null>(`/api/turnos/ofertas/${ofertaId}`);
  },

  /**
   * Cancela la oferta por fuerza mayor: quien ya marcó ingreso recibe una
   * compensación (por default la tarifa_dia de su puesto, o el monto que se
   * indique en `compensaciones` para esa asignación) en vez de perder el
   * turno sin nada; el resto queda cancelado como siempre, sin pago.
   */
  marcarOfertaFallida(
    ofertaId: number,
    datos?: { motivo?: string; compensaciones?: Array<{ asignacion_id: number; monto: number }> }
  ): Promise<null> {
    return api.post<null>(`/api/turnos/ofertas/${ofertaId}/fallido`, datos ?? {});
  },

  /** Borra definitivamente una oferta cancelada que nunca tuvo postulantes. */
  eliminarOfertaDefinitivo(ofertaId: number): Promise<null> {
    return api.delete<null>(`/api/turnos/ofertas/${ofertaId}/definitivo`);
  },

  /** Postular al turno en un puesto concreto. */
  aplicar(ofertaId: number, puestoId: number): Promise<Asignacion> {
    return api.post<Asignacion>(`/api/turnos/ofertas/${ofertaId}/aplicar`, { puesto_id: puestoId });
  },

  /**
   * Asignación directa por gestor/admin: confirma al trabajador sin postulación previa.
   * Solo para jefe_turnos y admin_empresa.
   */
  asignarDirecto(ofertaId: number, puestoId: number, trabajadorId: number): Promise<Asignacion> {
    return api.post<Asignacion>(`/api/turnos/ofertas/${ofertaId}/asignar`, {
      puesto_id: puestoId,
      trabajador_id: trabajadorId,
    });
  },

  /** Retirar postulación de un puesto (solo cuando estado === 'pendiente'). */
  retirar(ofertaId: number, puestoId: number): Promise<null> {
    return api.delete<null>(`/api/turnos/ofertas/${ofertaId}/aplicar`, { puesto_id: puestoId });
  },

  // ── Asignaciones ──────────────────────────────────────────────────────

  /**
   * Marca ingreso con GPS. lat/lng quedan `undefined` para cargos con
   * tipo_geofence='libre' sin fix de GPS disponible (ej. camioneros) — el
   * backend no exige ubicación en ese caso.
   * @param latitud  Latitud actual del dispositivo
   * @param longitud Longitud actual del dispositivo
   */
  marcarIngreso(asignacionId: number, latitud: number | undefined, longitud: number | undefined, deviceId?: string): Promise<Asignacion> {
    return api.post<Asignacion>(`/api/turnos/asignaciones/${asignacionId}/ingreso`, {
      latitud,
      longitud,
      device_id: deviceId,
    });
  },

  /** Descarta el flag de sospechoso de una asignación tras revisión del gestor. */
  descartarSospechoso(asignacionId: number): Promise<null> {
    return api.put<null>(`/api/turnos/asignaciones/${asignacionId}/sospechoso/descartar`);
  },

  /**
   * Marca egreso con firma digital (base64 PNG). Requiere ubicación GPS salvo
   * en cargos con tipo_geofence='libre' — igual que marcarIngreso.
   */
  marcarEgreso(asignacionId: number, firmaB64: string, latitud: number | undefined, longitud: number | undefined): Promise<Asignacion> {
    return api.post<Asignacion>(`/api/turnos/asignaciones/${asignacionId}/egreso`, {
      firma_b64: firmaB64,
      latitud,
      longitud,
    });
  },

  /**
   * El trabajador responde a una asignación 'por_reconfirmar' (el gestor
   * cambió fecha/hora/lugar mientras estaba 'confirmado'). `acepta: true`
   * la re-confirma (re-chequea traslapes, puede fallar si el cupo ya se
   * llenó mientras tanto); `acepta: false` la declina y libera el cupo
   * para siempre.
   */
  reconfirmarAsignacion(id: number, acepta: boolean): Promise<Asignacion> {
    return api.post<Asignacion>(`/api/turnos/asignaciones/${id}/reconfirmar`, { acepta });
  },

  /** El trabajador AUTORIZA bajarle el pago de un turno ya trabajado (propuesta de compensación por fuerza mayor). */
  autorizarCompensacion(id: number): Promise<Asignacion> {
    return api.post<Asignacion>(`/api/turnos/asignaciones/${id}/autorizar-compensacion`);
  },

  /** El trabajador NO la autoriza: su turno sigue completado y se le paga según su contrato. */
  rechazarCompensacion(id: number): Promise<Asignacion> {
    return api.post<Asignacion>(`/api/turnos/asignaciones/${id}/rechazar-compensacion`);
  },

  /** El trabajador da por enterado su turno fallido (fuerza mayor) y la compensación. Idempotente. */
  aceptarFallido(id: number): Promise<Asignacion> {
    return api.post<Asignacion>(`/api/turnos/asignaciones/${id}/aceptar-fallido`);
  },

  /**
   * Detalle completo de una asignación (gestores/admin).
   * Incluye datos de oferta, trabajador y calificación.
   */
  obtenerAsignacion(id: number): Promise<Asignacion> {
    return api.get<Asignacion>(`/api/turnos/asignaciones/${id}`);
  },

  /**
   * Listar asignaciones con filtros (gestores/admin).
   */
  listarAsignaciones(params?: {
    trabajador_id?: number;
    oferta_id?: number;
    fecha?: string;
    /** Uno o varios estados (ej. para "aceptados" = todo lo que alguna vez se confirmó). */
    estado?: EstadoAsignacion | EstadoAsignacion[];
    page?: number;
    limit?: number;
  }): Promise<PaginatedResponse<Asignacion>> {
    const qs = new URLSearchParams();
    if (params?.trabajador_id) qs.set('trabajador_id', String(params.trabajador_id));
    if (params?.oferta_id)     qs.set('oferta_id',     String(params.oferta_id));
    if (params?.fecha)          qs.set('fecha',          params.fecha);
    if (params?.estado)         qs.set('estado',         Array.isArray(params.estado) ? params.estado.join(',') : params.estado);
    if (params?.page)           qs.set('page',           String(params.page));
    if (params?.limit)          qs.set('limit',          String(params.limit));
    const query = qs.toString() ? `?${qs}` : '';
    return api.get<PaginatedResponse<Asignacion>>(`/api/turnos/asignaciones${query}`);
  },

  /**
   * Confirma una postulación pendiente (pendiente → confirmado). Solo gestores/admin.
   */
  confirmar(asignacionId: number): Promise<Asignacion> {
    return api.post<Asignacion>(`/api/turnos/asignaciones/${asignacionId}/confirmar`, {});
  },

  /**
   * Rechaza una postulación pendiente (pendiente → cancelado). Solo gestores/admin.
   */
  rechazar(asignacionId: number): Promise<Asignacion> {
    return api.post<Asignacion>(`/api/turnos/asignaciones/${asignacionId}/rechazar`, {});
  },

  /**
   * Cancela una asignación confirmada (confirmado → cancelado). Devuelve la plaza. Solo gestores/admin.
   */
  cancelar(asignacionId: number): Promise<Asignacion> {
    return api.post<Asignacion>(`/api/turnos/asignaciones/${asignacionId}/cancelar`, {});
  },

  /**
   * El trabajador cancela su propio turno confirmado. Si faltan menos de 12 h
   * para el inicio, `penalizado` viene en true (recibió una calificación baja).
   */
  cancelarPropia(asignacionId: number): Promise<Asignacion & { penalizado: boolean }> {
    return api.post<Asignacion & { penalizado: boolean }>(`/api/turnos/asignaciones/${asignacionId}/cancelar-propia`, {});
  },

  /**
   * Corrección manual de ingreso y/o egreso por gestor/admin (sin GPS ni firma).
   * Recalcula horas_trabajadas si se proporcionan ambos extremos.
   * Acepta ISO 8601: "2025-06-20T08:30:00" o "2025-06-20T08:30:00.000Z".
   */
  corregirAsignacion(
    asignacionId: number,
    datos: { hora_ingreso_real?: string; hora_egreso_real?: string }
  ): Promise<Asignacion> {
    return api.patch<Asignacion>(`/api/turnos/asignaciones/${asignacionId}/corregir`, datos);
  },

  /**
   * Agrega o edita el bono extra (ej. propina) de un turno puntual. Solo
   * gestores/admin, y solo mientras el contrato del turno no esté firmado.
   * `monto: 0` quita el bono.
   */
  agregarBono(asignacionId: number, datos: { monto: number; motivo?: string }): Promise<Asignacion> {
    return api.put<Asignacion>(`/api/turnos/asignaciones/${asignacionId}/bono`, datos);
  },

  /**
   * Liquidación de turnos: por trabajador, cuánto se le debe pagar.
   * Agrupa asignaciones completadas en el rango de fechas dado.
   */
  liquidacion(params?: { fecha_inicio?: string; fecha_fin?: string }): Promise<LiquidacionTurnosTrabajador[]> {
    const qs = new URLSearchParams();
    if (params?.fecha_inicio) qs.set('fecha_inicio', params.fecha_inicio);
    if (params?.fecha_fin)    qs.set('fecha_fin',    params.fecha_fin);
    const query = qs.toString() ? `?${qs}` : '';
    return api.get<LiquidacionTurnosTrabajador[]>(`/api/turnos/asignaciones/liquidacion${query}`);
  },

  /** Solo el total a pagar del rango (misma regla que liquidacion(), sin el detalle por trabajador). */
  async liquidacionTotal(params?: { fecha_inicio?: string; fecha_fin?: string }): Promise<number> {
    const qs = new URLSearchParams();
    if (params?.fecha_inicio) qs.set('fecha_inicio', params.fecha_inicio);
    if (params?.fecha_fin)    qs.set('fecha_fin',    params.fecha_fin);
    const query = qs.toString() ? `?${qs}` : '';
    const r = await api.get<{ total: number }>(`/api/turnos/asignaciones/liquidacion/total${query}`);
    return r.total;
  },

  /**
   * Marca al trabajador como no presentado. Automáticamente registra 0 estrellas
   * y recalcula su ranking. Solo gestores/admin.
   */
  marcarNoPresentado(asignacionId: number): Promise<Asignacion> {
    return api.post<Asignacion>(`/api/turnos/asignaciones/${asignacionId}/no-presentado`, {});
  },

  /**
   * Califica una asignación completada (1–5 ⭐). Solo gestores/admin.
   * Una asignación solo puede calificarse una vez.
   */
  calificar(
    asignacionId: number,
    calificacion: number,
    comentario?: string,
  ): Promise<CalificacionResponse> {
    return api.post<CalificacionResponse>(
      `/api/turnos/asignaciones/${asignacionId}/calificar`,
      { calificacion, comentario: comentario || undefined },
    );
  },
};
