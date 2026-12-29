import { api } from './client';
import type { PuntoMarcaje } from './puntos-marcaje';
import type { TipoContrato } from './empresas';

// ── Types ─────────────────────────────────────────────────────────────────

export type EstadoPeriodo = 'abierto' | 'cerrado' | 'liquidado';
export type TipoPeriodo   = 'semanal' | 'quincenal' | 'mensual';

export interface PeriodoNomina {
  id: number;
  empresa_id: number;
  fecha_inicio: string;  // YYYY-MM-DD
  fecha_fin: string;     // YYYY-MM-DD
  tipo: TipoPeriodo;
  estado: EstadoPeriodo;
  cerrado_por: number | null;
  cerrado_at: string | null;
  created_at: string;
}

export interface RegistroDiario {
  id: number;
  empresa_id: number;
  trabajador_id: number;
  periodo_id: number;
  fecha: string;           // YYYY-MM-DD
  hora_entrada: string | null; // HH:MM:SS — entrada de la sesión activa
  hora_salida: string | null;
  /** Ubicación donde se marcó — null si el dispositivo no dio GPS o negó el permiso. */
  latitud_entrada: number | null;
  longitud_entrada: number | null;
  latitud_salida: number | null;
  longitud_salida: number | null;
  sesiones: number;            // cantidad de sesiones del día (1 = normal, 2+ = con reingreso)
  hora_entrada_inicial: string | null; // HH:MM:SS — primer ingreso del día (no cambia en reingresos)
  sesiones_detalle: { hora_entrada: string; hora_salida: string }[] | null; // sesiones ya cerradas (sin la vigente) — ver hora_entrada/hora_salida para la última
  horas_ordinarias: number;    // totales acumulados de todas las sesiones
  horas_extra_diurnas: number;
  horas_extra_nocturnas: number;
  horas_nocturnas: number;
  /** Horas ordinarias+nocturnas ya acumuladas esta semana (lunes–ayer) antes de este día — explica por qué el resto pasó a extra. */
  horas_acumuladas_semana: number;
  horas_festivo: number;
  es_festivo: 0 | 1;
  /** Trabajador marcó que no tomó almuerzo — omite el descuento automático de 1h en jornadas > 6h. */
  jornada_continua: 0 | 1;
  novedad: string | null;
  sospechoso: 0 | 1; // otro trabajador marcó muy cerca en tiempo/espacio — posible buddy punching, solo auditoría
  tipo_dia: TipoDia;
  aprobado_por: number | null;
  valor_hora_snapshot: number | null; // frozen at period close (migration 010b); null for open periods
  created_at: string;
  // Joined
  trabajador_nombre: string;
  trabajador_apellido: string;
  advertencia?: string | null; // set by marcarSalida when weekly extra limit is near/exceeded
  reingreso_estado?: 'pendiente' | 'aprobado' | null; // solicitud activa del día
  /** true si horas_* son una proyección en vivo (turno abierto, sin hora_salida) y no el cierre real — sigue cambiando hasta que el trabajador marque salida. */
  en_vivo?: boolean;
}

export type EstadoSolicitudReingreso = 'pendiente' | 'aprobado' | 'rechazado' | 'usado';

export interface SolicitudReingreso {
  id: number;
  empresa_id: number;
  registro_id: number;
  trabajador_id: number;
  estado: EstadoSolicitudReingreso;
  motivo: string | null;
  aprobado_por: number | null;
  aprobado_at: string | null;
  created_at: string;
  // Joined (en listarPendientes)
  trabajador_nombre?: string;
  trabajador_apellido?: string;
  fecha?: string;
  hora_entrada?: string | null;
  hora_salida?: string | null;
}

export type EstadoCompensatorio = 'pendiente' | 'asignado' | 'tomado';
export type ClasificacionCompensatorio = 'ocasional' | 'habitual';

export interface DescansoCompensatorio {
  id: number;
  empresa_id: number;
  trabajador_id: number;
  periodo_id: number;
  origen_fecha: string;       // YYYY-MM-DD — el domingo/festivo trabajado
  origen_registro_id: number | null;
  estado: EstadoCompensatorio;
  /** Art. 180/181 CST — ocasional: sin recargo, solo compensatorio; habitual: recargo + compensatorio. */
  clasificacion: ClasificacionCompensatorio;
  fecha_asignada: string | null; // YYYY-MM-DD — asignada por el empleador
  asignado_por: number | null;
  asignado_en: string | null;
  created_at: string;
  // Joined
  trabajador_nombre: string;
  trabajador_apellido: string;
  /**
   * Horas de festivo habitual del día trabajado: se acreditan al tope de 42 h de la semana en que se
   * toma el descanso (`fecha_asignada`), aunque el festivo fuera de otra semana u otro período.
   * 0 si fue ocasional. MySQL DECIMAL llega como string.
   */
  horas_festivo_origen?: number | string;
}

export interface RangoDiaCompensatorio {
  fecha: string;       // YYYY-MM-DD
  disponible: boolean; // false si ya está ocupado por otro registro/compensatorio, o es domingo/festivo
  zona: 'verde' | 'ambar' | 'rojo'; // cercanía al día trabajado dentro del plazo legal de 28 días
}

export interface LiquidacionLinea {
  trabajador_id: number;
  nombre: string;
  apellido: string;
  cedula: string;
  /** Datos bancarios del trabajador — para pagarle sin salir de la liquidación. */
  banco: string | null;
  tipo_cuenta: 'ahorros' | 'corriente' | null;
  numero_cuenta: string | null;
  dias_registrados: number;
  horas_ordinarias: number;
  horas_extra_diurnas: number;
  horas_extra_nocturnas: number;
  horas_nocturnas: number;
  horas_festivo: number;
  valor_hora: number;
  /** Salario mensual del trabajador (snapshot si el período ya cerró) — null si cobra por `tarifa_hora`. Junto con `dias_periodo` reconstruye la fórmula real de `pago_ordinario`. */
  salario_base: number | null;
  /** Días de pago del período (semana=7, quincena=15, mes=30 comerciales) — ver diasPagoPeriodo en el backend. */
  dias_periodo: number;
  /**
   * Pesos por concepto, ya con el recargo de ley aplicado, suman `total`.
   * `pago_ordinario` es el salario mensual prorrateado al período si el
   * trabajador tiene `salario_base` (siempre completo, no depende de
   * horas_ordinarias) — fórmula: `salario_base ÷ 30 × dias_periodo`.
   * Si es por `tarifa_hora` (`salario_base: null`), es `horas_ordinarias × valor_hora`.
   */
  pago_ordinario: number;
  pago_nocturno: number;
  pago_extra_diurno: number;
  pago_extra_nocturno: number;
  pago_festivo: number;
  /** Días del período que el trabajador estuvo de vacaciones aprobadas. */
  dias_vacaciones?: number;
  /**
   * Lo variable que se le debe por esos días (art. 192 CST, promedio del último año): por tarifa_hora,
   * sus horas; asalariado, solo el recargo nocturno habitual (el salario de esos días ya va en pago_ordinario).
   * Suma al total (y a la base de aportes).
   */
  pago_vacaciones?: number;
  /** Multiplicador dominical/festivo aplicado (Ley 2466: 1.80 → 1.90 → 2.00 según fecha). */
  recargo_festivo: number;
  /** Multiplicador de la hora nocturna ordinaria: 0.35 asalariado (el sueldo ya paga la base), 1.35 por tarifa_hora. */
  recargo_nocturno: number;
  total: number;
  /** Descuento de salud (4% del total). 0 si la empresa es prestación de servicios. */
  descuento_salud: number;
  /** Descuento de pensión (4% + fondo de solidaridad si aplica). 0 si prestación de servicios. */
  descuento_pension: number;
  /** Descuentos manuales ya aceptados por el trabajador (préstamos, inasistencias, etc.). */
  otros_descuentos: Array<{ id: number; tipo: TipoDescuento; motivo: string; monto: number }>;
  otros_descuentos_total: number;
  /** Auxilio de transporte proporcional al período. No es IBC — se suma después de las deducciones. 0 si prestación de servicios o si el salario supera el tope legal. */
  subsidio_transporte: number;
  /** total - descuento_salud - descuento_pension - otros_descuentos_total + subsidio_transporte. */
  neto: number;
}

// ── Descuentos manuales (préstamos, inasistencias, daños, anticipos, etc.) ─

export type TipoDescuento = 'prestamo' | 'inasistencia' | 'dano_equipo' | 'anticipo' | 'otro';
export type EstadoDescuento = 'pendiente' | 'aceptado' | 'rechazado';

export interface DescuentoNomina {
  id: number;
  empresa_id: number;
  trabajador_id: number;
  periodo_id: number;
  tipo: TipoDescuento;
  motivo: string;
  monto: number;
  estado: EstadoDescuento;
  creado_por: number;
  respondido_at: string | null;
  created_at: string;
  // Joined
  trabajador_nombre: string;
  trabajador_apellido: string;
}

export interface LiquidacionResumen {
  periodo: PeriodoNomina;
  /** Régimen de la empresa — determina si `lineas[].neto` trae descuentos aplicados. */
  tipo_contrato: TipoContrato;
  lineas: LiquidacionLinea[];
  totales: { trabajadores: number; total_general: number; total_neto_general: number };
}

export interface ResumenHoras {
  ordinarias: number;
  extraDiurnas: number;
  extraNocturnas: number;
  nocturnas: number;
  festivo: number;
  totalHoras: number;
  diasRegistrados: number;
}

export type TipoMarcacion = 'libre' | 'fijo' | 'zonal';
export type TipoDia = 'ordinario' | 'descanso' | 'compensatorio' | 'incapacidad' | 'vacacion' | 'licencia' | 'ausencia';

export interface TrabajadorNominaPerfil {
  id: number;
  nombre: string;
  apellido: string;
  cargo: string | null;
  empresa_nombre: string | null;
  cargos: Array<{ id: number; nombre: string; codigo: string | null }>;
  tipo_marcacion: TipoMarcacion;
  punto_marcaje: PuntoMarcaje | null;
  puntos_zonales: PuntoMarcaje[];
  salario_base: number | null;
  acepta_extras: boolean;
}

// ── API ───────────────────────────────────────────────────────────────────

export const nominaApi = {
  // ── Períodos ──────────────────────────────────────────────────────────

  listarPeriodos(params?: { estado?: EstadoPeriodo; fecha_desde?: string; fecha_hasta?: string; page?: number; limit?: number }) {
    const qs = new URLSearchParams();
    if (params?.estado) qs.set('estado', params.estado);
    if (params?.fecha_desde) qs.set('fecha_desde', params.fecha_desde);
    if (params?.fecha_hasta) qs.set('fecha_hasta', params.fecha_hasta);
    if (params?.page)   qs.set('page',   String(params.page));
    if (params?.limit)  qs.set('limit',  String(params.limit));
    const q = qs.toString() ? `?${qs}` : '';
    return api.get<{ data: PeriodoNomina[]; pagination: { page: number; limit: number; total: number } }>(
      `/api/nomina/periodos${q}`,
    );
  },

  crearPeriodo(datos: { fecha_inicio: string; fecha_fin: string; tipo?: TipoPeriodo }): Promise<PeriodoNomina> {
    return api.post<PeriodoNomina>('/api/nomina/periodos', datos);
  },

  cerrarPeriodo(periodoId: number): Promise<PeriodoNomina> {
    return api.post<PeriodoNomina>(`/api/nomina/periodos/${periodoId}/cerrar`);
  },

  liquidarPeriodo(periodoId: number): Promise<PeriodoNomina> {
    return api.post<PeriodoNomina>(`/api/nomina/periodos/${periodoId}/liquidar`);
  },

  // ── Registros diarios ─────────────────────────────────────────────────

  /** trabajador_nomina → solo sus registros; jefe/admin → todos */
  listarRegistros(params: {
    periodo_id?: number;
    trabajador_id?: number;
    fecha?: string;
    fecha_desde?: string;
    fecha_hasta?: string;
    sospechoso?: boolean;
    page?: number;
    limit?: number;
  }) {
    const qs = new URLSearchParams();
    if (params.periodo_id)    qs.set('periodo_id',    String(params.periodo_id));
    if (params.trabajador_id) qs.set('trabajador_id', String(params.trabajador_id));
    if (params.fecha)         qs.set('fecha',         params.fecha);
    if (params.fecha_desde)   qs.set('fecha_desde',   params.fecha_desde);
    if (params.fecha_hasta)   qs.set('fecha_hasta',   params.fecha_hasta);
    if (params.sospechoso !== undefined) qs.set('sospechoso', params.sospechoso ? '1' : '0');
    if (params.page)          qs.set('page',          String(params.page));
    if (params.limit)         qs.set('limit',         String(params.limit));
    const q = qs.toString() ? `?${qs}` : '';
    return api.get<{ data: RegistroDiario[]; pagination: { page: number; limit: number; total: number } }>(
      `/api/nomina/registros${q}`,
    );
  },

  /** Obtiene un registro específico por ID (para gestores que corrijen). */
  obtenerRegistro(registroId: number): Promise<RegistroDiario> {
    return api.get<RegistroDiario>(`/api/nomina/registros/${registroId}`);
  },

  /** Descarta el flag de sospechoso de un registro tras revisión del gestor. */
  descartarSospechoso(registroId: number): Promise<null> {
    return api.put<null>(`/api/nomina/registros/${registroId}/sospechoso/descartar`);
  },

  crearRegistro(datos: {
    periodo_id: number;
    fecha: string;
    /** Requerida salvo cuando tipo_dia es 'ausencia' (no se presentó). */
    hora_entrada?: string;
    hora_salida?: string;
    trabajador_id?: number;
    novedad?: string;
    jornada_continua?: boolean;
    tipo_dia?: TipoDia;
    /** Con tipo_dia 'compensatorio': cuál descanso pendiente se descuenta (si falta, el más antiguo que sirva). */
    compensatorio_id?: number;
  }): Promise<RegistroDiario> {
    return api.post<RegistroDiario>('/api/nomina/registros', datos);
  },

  corregirRegistro(id: number, datos: {
    tipo_dia?: TipoDia;
    /** Al pasar el día a 'compensatorio': cuál descanso pendiente se descuenta (si falta, el más antiguo que sirva). */
    compensatorio_id?: number;
    novedad?: string;
    /** null limpia el valor guardado — ej. al reclasificar a compensatorio/ausencia. */
    hora_entrada?: string | null;
    hora_salida?: string | null;
    jornada_continua?: boolean;
    /**
     * Día con reingreso (RegistroDiario.sesiones > 1): la lista COMPLETA de sesiones, en orden.
     * Reemplaza a hora_entrada/hora_salida, que el backend rechaza en ese caso. La última puede
     * ir con hora_salida null solo si sigue abierta.
     */
    sesiones?: { hora_entrada: string; hora_salida?: string | null }[];
  }): Promise<RegistroDiario> {
    return api.put<RegistroDiario>(`/api/nomina/registros/${id}`, datos);
  },

  // ── Marcaje en tiempo real (trabajador_nomina) ────────────────────────────

  obtenerMiPerfil(): Promise<TrabajadorNominaPerfil> {
    return api.get<TrabajadorNominaPerfil>('/api/nomina/me');
  },

  marcarEntrada(datos?: { latitud?: number; longitud?: number; device_id?: string }): Promise<RegistroDiario> {
    return api.post<RegistroDiario>('/api/nomina/registros/marcar-entrada', datos ?? {});
  },

  marcarSalida(registroId: number, datos?: { latitud?: number; longitud?: number; device_id?: string; jornada_continua?: boolean }): Promise<RegistroDiario> {
    return api.post<RegistroDiario>(`/api/nomina/registros/${registroId}/marcar-salida`, datos ?? {});
  },

  // ── Reingreso ─────────────────────────────────────────────────────────

  solicitarReingreso(datos?: { motivo?: string }): Promise<{ id: number; registro_id: number }> {
    return api.post('/api/nomina/registros/reingreso', datos ?? {});
  },

  listarReingresosPendientes(): Promise<SolicitudReingreso[]> {
    return api.get<SolicitudReingreso[]>('/api/nomina/registros/reingresos/pendientes');
  },

  aprobarReingreso(id: number): Promise<void> {
    return api.post(`/api/nomina/registros/reingresos/${id}/aprobar`);
  },

  rechazarReingreso(id: number): Promise<void> {
    return api.post(`/api/nomina/registros/reingresos/${id}/rechazar`);
  },

  // ── Compensatorios ────────────────────────────────────────────────────

  /** Trabajador → solo los suyos; gestor → todos (filtrable por estado). */
  listarCompensatorios(params?: { estado?: EstadoCompensatorio }): Promise<DescansoCompensatorio[]> {
    const qs = params?.estado ? `?estado=${params.estado}` : '';
    return api.get<DescansoCompensatorio[]>(`/api/nomina/compensatorios${qs}`);
  },

  /** Solo jefe_nomina / admin_empresa. */
  asignarCompensatorio(id: number, fechaAsignada: string): Promise<DescansoCompensatorio> {
    return api.put<DescansoCompensatorio>(
      `/api/nomina/compensatorios/${id}/asignar`,
      { fechaAsignada }
    );
  },

  /** Solo jefe_nomina / admin_empresa. Mueve un descanso ya asignado/tomado a otra fecha dentro del plazo legal. */
  reasignarCompensatorio(id: number, fechaAsignada: string): Promise<DescansoCompensatorio> {
    return api.put<DescansoCompensatorio>(
      `/api/nomina/compensatorios/${id}/reasignar`,
      { fechaAsignada }
    );
  },

  /** Solo jefe_nomina / admin_empresa. Los 28 días candidatos con su zona de color y disponibilidad. */
  rangoCompensatorio(id: number): Promise<RangoDiaCompensatorio[]> {
    return api.get<RangoDiaCompensatorio[]>(`/api/nomina/compensatorios/${id}/rango`);
  },

  // ── Descuentos manuales ────────────────────────────────────────────────

  /** Trabajador → solo los suyos; gestor → todos (filtrable por período/estado). */
  listarDescuentos(params?: { periodo_id?: number; estado?: EstadoDescuento }): Promise<DescuentoNomina[]> {
    const qs = new URLSearchParams();
    if (params?.periodo_id) qs.set('periodo_id', String(params.periodo_id));
    if (params?.estado)     qs.set('estado', params.estado);
    const q = qs.toString() ? `?${qs}` : '';
    return api.get<DescuentoNomina[]>(`/api/nomina/descuentos${q}`);
  },

  /** Solo jefe_nomina / admin_empresa. Queda pendiente hasta que el trabajador lo acepte. */
  crearDescuento(datos: {
    trabajador_id: number;
    periodo_id: number;
    tipo: TipoDescuento;
    motivo: string;
    monto: number;
  }): Promise<DescuentoNomina> {
    return api.post<DescuentoNomina>('/api/nomina/descuentos', datos);
  },

  /** Solo trabajador_nomina, sobre su propio descuento. */
  aceptarDescuento(id: number): Promise<DescuentoNomina> {
    return api.post<DescuentoNomina>(`/api/nomina/descuentos/${id}/aceptar`);
  },

  /** Solo trabajador_nomina, sobre su propio descuento. */
  rechazarDescuento(id: number): Promise<DescuentoNomina> {
    return api.post<DescuentoNomina>(`/api/nomina/descuentos/${id}/rechazar`);
  },

  /** Solo jefe_nomina / admin_empresa. */
  eliminarDescuento(id: number): Promise<void> {
    return api.delete(`/api/nomina/descuentos/${id}`);
  },

  // ── Liquidación ───────────────────────────────────────────────────────

  /** Gestores ven todas las líneas; trabajador_nomina recibe solo la suya (`lineas.length` ≤ 1). */
  obtenerLiquidacion(periodoId: number): Promise<LiquidacionResumen> {
    return api.get<LiquidacionResumen>(`/api/nomina/liquidacion/${periodoId}`);
  },
};

// ── Client-side helpers ───────────────────────────────────────────────────

/** Aggregate horas from a list of registros (for the worker's own view). */
export function calcularResumenHoras(registros: RegistroDiario[]): ResumenHoras {
  const r = registros.reduce(
    (acc, reg) => ({
      ordinarias:    acc.ordinarias    + Number(reg.horas_ordinarias),
      extraDiurnas:  acc.extraDiurnas  + Number(reg.horas_extra_diurnas),
      extraNocturnas:acc.extraNocturnas + Number(reg.horas_extra_nocturnas),
      nocturnas:     acc.nocturnas     + Number(reg.horas_nocturnas),
      festivo:       acc.festivo       + Number(reg.horas_festivo),
    }),
    { ordinarias: 0, extraDiurnas: 0, extraNocturnas: 0, nocturnas: 0, festivo: 0 },
  );

  const totalHoras =
    r.ordinarias + r.extraDiurnas + r.extraNocturnas + r.nocturnas + r.festivo;

  return { ...r, totalHoras, diasRegistrados: registros.length };
}
