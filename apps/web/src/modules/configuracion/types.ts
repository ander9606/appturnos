export type TipoContrato = 'laboral' | 'prestacion_servicios';

export interface Empresa {
  id: number;
  nombre: string;
  nit: string | null;
  /** Nombre y cédula de quien firma por la empresa — se imprimen en el contrato de cada trabajador. */
  representante_nombre: string | null;
  representante_cedula: string | null;
  /** Firma guardada del representante — se estampa en todos los contratos. Solo admin_empresa la carga. */
  firma_representante_b64: string | null;
  direccion: string | null;
  telefono: string | null;
  email: string | null;
  logo_url: string | null;
  /** Determina si la liquidación de nómina calcula descuentos de ley (salud/pensión). */
  tipo_contrato: TipoContrato;
  /** false = no se suman recargos nocturnos/festivos; solo se acumulan horas y se avisa al pasar 42 h. */
  sumar_nocturnas_festivo: boolean;
  /** 'ley' = habitual desde el 3.º domingo del mes; 'dos_meses' = domingos seguidos trabajados durante 2 meses. */
  regla_domingo_habitual: 'ley' | 'dos_meses';
  /** Si el sábado cuenta como día hábil al contar vacaciones (jornada lunes a sábado). */
  vacaciones_sabado_habil?: boolean | 0 | 1;
  /** Grupos de turnos encendidos para la empresa (0/1: así sale de la base). Los enciende su admin_empresa. */
  usa_grupos_turno?: 0 | 1;
  /** Cómo llama la empresa a un grupo ("Evento", "Obra"…). null = "Grupo". */
  etiqueta_grupo?: string | null;
}

/** Lo que cualquier rol necesita saber de los grupos de turnos de su empresa. */
export interface OpcionesGrupos {
  usa_grupos_turno: boolean;
  /** null = usar el nombre por defecto ("Grupo"). */
  etiqueta_grupo: string | null;
}

export type AlcancePunto = 'todos' | 'nomina';
export type TipoPunto = 'fijo' | 'zonal';

export interface PuntoMarcaje {
  id: number;
  nombre: string;
  latitud: number;
  longitud: number;
  radio_metros: number;
  alcance: AlcancePunto;
  /** 'zonal' = cualquier punto de ese tipo es válido para el geofence (ver ZonasMarcajeInput). Default 'fijo'. */
  tipo?: TipoPunto;
  activo: number;
}

/** Ubicación de la biblioteca disponible para prellenar un turno (alcance='todos'). */
export interface PuntoParaTurno {
  id: number;
  nombre: string;
  latitud: number;
  longitud: number;
  radio_metros: number;
}

export interface Cargo {
  id: number;
  nombre: string;
  descripcion: string | null;
  activo: number;
}

export interface Gestor {
  id: number;
  nombre: string;
  apellido: string;
  email: string;
  rol: string;
  activo: number;
}

/** Respuesta de crear-gestor — el backend genera la contraseña, nunca la recibe del cliente. */
export interface GestorCreado {
  id: number;
  nombre: string;
  apellido: string | null;
  email: string;
  rol: string;
  password_temporal: string;
}

export type PlanCodigo = 'basico' | 'profesional' | 'empresarial' | 'ilimitado';

/** Un plan tal como lo ve el admin_empresa, con el precio que pagaría hoy. */
export interface PlanOpcion {
  codigo: PlanCodigo;
  nombre: string;
  max_trabajadores: number | null;
  incluidos: number | null;
  precio_adicional_cop: number | null;
  /** Precio mensual con sus trabajadores activos actuales (incluye adicionales). */
  precio_mensual_cop: number;
  /** Año completo (12 meses) con la promo: 10 mensualidades. */
  precio_anual_cop: number;
  /** Si sube a este plan en plena vigencia: solo paga la diferencia (el vencimiento no cambia). null = plan completo. */
  precio_cambio_cop: number | null;
  /** false si el tope del plan es menor que sus trabajadores activos. */
  disponible: boolean;
}

export interface Suscripcion {
  activa: boolean;
  plan: PlanCodigo;
  vigente_hasta: string | null;
  dias_restantes: number | null;
  dias_gracia: number;
  origen: 'directo' | 'logiq360';
  /** Canceló la renovación — sigue con acceso hasta vigente_hasta (ya pagado), pero no se le cobra ni avisa de nuevo. */
  cancelada: boolean;
  trabajadores_activos: number;
  /** Tope del plan actual; null = sin tope. */
  max_trabajadores: number | null;
  planes: PlanOpcion[];
}

export interface LinkPago {
  url: string;
  referencia: string;
  plan: PlanCodigo;
  monto_cop: number;
  expira_at: string;
}
