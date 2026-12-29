export type EstadoPeriodo = 'abierto' | 'cerrado' | 'liquidado';
export type TipoPeriodo = 'semanal' | 'quincenal' | 'mensual';
export type TipoDia = 'ordinario' | 'descanso' | 'compensatorio' | 'incapacidad' | 'vacacion' | 'licencia' | 'ausencia';

export interface Periodo {
  id: number;
  fecha_inicio: string;
  fecha_fin: string;
  tipo: TipoPeriodo;
  estado: EstadoPeriodo;
  created_at: string;
  /** Solo presentes cuando se pide `conTotales: true` (mismo cálculo que la pestaña Liquidación). */
  total_estimado?: number;
  total_neto_estimado?: number;
  trabajadores?: number;
  /** false si el período sigue abierto — el monto puede seguir cambiando. */
  es_definitivo?: boolean;
}

export interface Registro {
  id: number;
  trabajador_id: number;
  periodo_id: number;
  fecha: string;
  hora_entrada: string | null;
  /** Primer ingreso del día — no cambia si hubo un reingreso (hora_entrada sí cambia). */
  hora_entrada_inicial: string | null;
  hora_salida: string | null;
  /** Cantidad de sesiones del día (1 = normal, 2+ = con reingreso). */
  sesiones: number;
  /** Sesiones ya cerradas (sin la vigente) — ver hora_entrada/hora_salida para la última. */
  sesiones_detalle: { hora_entrada: string; hora_salida: string }[] | null;
  /** Trabajador marcó que no tomó almuerzo — omite el descuento automático de 1h en jornadas > 6h. */
  jornada_continua: 0 | 1;
  /** Ubicación donde se marcó — null si el dispositivo no dio GPS o negó el permiso. */
  latitud_entrada: number | null;
  longitud_entrada: number | null;
  latitud_salida: number | null;
  longitud_salida: number | null;
  horas_ordinarias: number;
  horas_extra_diurnas: number;
  horas_extra_nocturnas: number;
  horas_nocturnas: number;
  horas_festivo: number;
  /** Horas ordinarias+nocturnas ya acumuladas esta semana (lunes–ayer) antes de este día — explica por qué el resto pasó a extra. */
  horas_acumuladas_semana: number;
  es_festivo: number;
  tipo_dia: TipoDia;
  novedad: string | null;
  /** Otro trabajador marcó a pocos metros/minutos de este registro — posible buddy punching. Solo auditoría, no bloquea. */
  sospechoso: 0 | 1;
  trabajador_nombre: string;
  trabajador_apellido: string;
  /** true si horas_* son una proyección en vivo (turno abierto, sin hora_salida) y no el cierre real — sigue cambiando hasta que el trabajador marque salida. */
  en_vivo?: boolean;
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

export type EstadoCompensatorio = 'pendiente' | 'asignado' | 'tomado';
export type ClasificacionCompensatorio = 'ocasional' | 'habitual';

export interface DescansoCompensatorio {
  id: number;
  trabajador_id: number;
  periodo_id: number;
  origen_fecha: string;
  estado: EstadoCompensatorio;
  /** Art. 180/181 CST — ocasional: sin recargo, solo compensatorio; habitual: recargo + compensatorio. */
  clasificacion: ClasificacionCompensatorio;
  fecha_asignada: string | null;
  trabajador_nombre: string;
  trabajador_apellido: string;
  /** Horas de festivo habitual que este descanso acredita a la semana en que se toma (0 si fue ocasional). */
  horas_festivo_origen?: number | string;
}

export interface RangoDiaCompensatorio {
  fecha: string;
  disponible: boolean;
  zona: 'verde' | 'ambar' | 'rojo';
}

export type TipoContrato = 'laboral' | 'prestacion_servicios';

export type TipoDescuento = 'prestamo' | 'inasistencia' | 'dano_equipo' | 'anticipo' | 'otro';
export type EstadoDescuento = 'pendiente' | 'aceptado' | 'rechazado';

export interface DescuentoNomina {
  id: number;
  trabajador_id: number;
  periodo_id: number;
  tipo: TipoDescuento;
  motivo: string;
  monto: number;
  estado: EstadoDescuento;
  creado_por: number;
  respondido_at: string | null;
  created_at: string;
  trabajador_nombre: string;
  trabajador_apellido: string;
}

export interface LiquidacionData {
  periodo: Periodo;
  /** Régimen de la empresa — determina si `lineas[].neto` trae descuentos aplicados. */
  tipo_contrato: TipoContrato;
  lineas: LiquidacionLinea[];
  totales: { trabajadores: number; total_general: number; total_neto_general: number };
}

export interface Trabajador {
  id: number;
  nombre: string;
  apellido: string;
  cedula: string;
  cargo: string | null;
}

export type TipoAusencia = 'vacaciones' | 'permiso' | 'incapacidad' | 'otro';
export type EstadoAusencia = 'pendiente' | 'aprobada' | 'rechazada';

export interface Ausencia {
  id: number;
  trabajador_id: number;
  trabajador_nombre?: string;
  trabajador_apellido?: string;
  tipo: TipoAusencia;
  fecha_inicio: string;
  fecha_fin: string;
  motivo: string | null;
  estado: EstadoAusencia;
  created_at: string;
}
