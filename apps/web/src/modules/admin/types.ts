export type Plan = 'basico' | 'profesional' | 'empresarial' | 'ilimitado';

/** Fila de la tabla `planes` (backend) — precios editables por super_admin, COP/mes. */
export interface PlanConfig {
  codigo: Plan;
  nombre: string;
  orden: number;
  max_trabajadores: number | null;
  precio_cop: number;
  precio_anual_cop: number | null;
  incluidos: number | null;
  precio_adicional_cop: number | null;
  updated_at: string;
}

/** Vigencia del SMMLV y del auxilio de transporte (`origen: 'codigo'` = la base de constants.js, no editable). */
export interface SmmlvVigencia {
  desde: string;
  smmlv: number;
  auxilio: number;
  origen: 'codigo' | 'super_admin';
  avisado_at: string | null;
  vigente_hoy: boolean;
}

export interface SmmlvVistaPrevia {
  smmlv: number;
  auxilio: number;
  minimo_diario: number;
  valor_hora_minima: number;
  tope_auxilio: number;
  desde_fondo_solidaridad: number;
  empresas_a_avisar: number;
  empresas_con_trabajadores_bajo_minimo: number;
  trabajadores_bajo_minimo: number;
}

export type ActualizarPlanPayload = Pick<PlanConfig, 'precio_cop' | 'max_trabajadores' | 'incluidos' | 'precio_adicional_cop'>;

/** Precio de un plan para `trabajadores` activos — espejo de montoSuscripcionCop (backend): 12 meses = precio anual. */
export function precioPlan(p: PlanConfig, trabajadores: number, meses = 1): number {
  const extra = p.incluidos != null ? Math.max(0, trabajadores - p.incluidos) : 0;
  if (meses === 12) return (p.precio_anual_cop ?? p.precio_cop * 10) + extra * (p.precio_adicional_cop ?? 0) * 10;
  return (p.precio_cop + extra * (p.precio_adicional_cop ?? 0)) * meses;
}

export type OrigenSuscripcion = 'manual' | 'wompi' | 'logiq360';

export interface EmpresaAdmin {
  id: number;
  nombre: string;
  slug: string;
  nit: string | null;
  ciudad: string | null;
  activo: boolean | number;
  plan: Plan;
  suscripcion_vigente_hasta: string | null;
  suscripcion_origen: OrigenSuscripcion;
  acepta_postulaciones: boolean | number;
  logo_url: string | null;
  descripcion: string | null;
  /** false = la empresa no suma recargos nocturnos/festivos automáticamente. */
  sumar_nocturnas_festivo: boolean;
  regla_domingo_habitual: 'ley' | 'dos_meses';
  created_at: string;
  total_trabajadores: number;
  total_usuarios: number;
  total_ofertas?: number;
  total_periodos?: number;
  /** Derivado en vivo de integracion_config — no confundir con suscripcion_origen. */
  logiq360_conectado: boolean;
  /** Ingresos históricos (COP) generados por esta empresa vía Wompi. Solo en el listado. */
  ingresos_totales_cop?: number;
}

export type EstadoWompiEvento = 'recibido' | 'procesado' | 'error' | 'ignorado' | 'rechazado';

export interface WompiEvento {
  id: number;
  transaction_id: string;
  referencia: string | null;
  empresa_id: number | null;
  empresa_nombre: string | null;
  plan: Plan | null;
  meses: number | null;
  monto_cop: number | null;
  estado: EstadoWompiEvento;
  intentos: number;
  error_detalle: string | null;
  created_at: string;
  procesado_at: string | null;
}

export interface MrrMes {
  /** 'YYYY-MM' */
  mes: string;
  ingresos_cop: number;
}

export interface RenovacionRiesgo {
  id: number;
  nombre: string;
  vigente_hasta: string;
  /** Negativo = ya vencida hace N días. */
  dias_restantes: number;
}

export interface ReportesGlobales {
  empresas: { total: number; activas: number; inactivas: number; sin_recargos: number };
  usuarios: { total: number };
  trabajadores: { total: number; activos: number };
  turnos: { ultimo_mes: number };
  nomina: { periodos_abiertos: number };
  integraciones: { logiq360: number; pago_directo: number };
  ingresos: {
    mes_actual: number;
    ganado_mes_pasado: number;
    proyeccion_mes_actual: number;
    planes: PlanConfig[];
    mrr_historico: MrrMes[];
  };
  renovaciones_riesgo: RenovacionRiesgo[];
}
