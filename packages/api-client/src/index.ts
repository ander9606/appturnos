// Types
export * from './types';

// Descuentos de ley (contrato laboral) — cálculo compartido para previews en UI
export { calcularDeducciones, recargoFestivo, festivosColombia, nombreFestivo, diasHabilesRango, diaHabilSiguiente, smmlvEn, SMMLV_COP, HORAS_MES_NOMINA, JORNADA_SEMANAL_HORAS, RECARGO_NOCTURNO, RECARGO_EXTRA_DIURNA, RECARGO_EXTRA_NOCTURNA, DEDUCCION_SALUD, DEDUCCION_PENSION } from './laboral';
export type { Deducciones } from './laboral';

// Client initializer + TokenStore interface
export { initApiClient } from './client';
export type { TokenStore } from './client';

// API modules
export { authApi } from './auth';
export type { CrearGestorPayload, ActualizarGestorPayload, CrearGestorResult, Gestor } from './auth';
export { empresasApi } from './empresas';
export type { EmpresaDirectorio, Empresa, ActualizarMiEmpresaPayload, DirectorioResponse, TipoLiquidacion, TipoContrato, Suscripcion, PlanOpcion, OpcionesGrupos } from './empresas';
export { trabajadorEmpresaApi } from './trabajador-empresa';
export type {
  Vinculo,
  MisEmpresasResponse,
  SolicitudAdmin,
  PerfilPrevio,
  EstadoVinculo,
} from './trabajador-empresa';
export type {
  LoginResponse,
  ActivarCuentaResponse,
  UsuarioPerfil,
  UpdateProfileParams,
  ChangePasswordParams,
  OAuthLoginResponse,
  OAuthVinculo,
} from './types';
export { nominaApi, calcularResumenHoras } from './nomina';
export type {
  PeriodoNomina,
  RegistroDiario,
  LiquidacionResumen,
  LiquidacionLinea,
  EstadoPeriodo,
  TipoPeriodo,
  ResumenHoras,
  TipoMarcacion,
  TipoDia,
  TrabajadorNominaPerfil,
  DescansoCompensatorio,
  EstadoCompensatorio,
  ClasificacionCompensatorio,
  RangoDiaCompensatorio,
  SolicitudReingreso,
  EstadoSolicitudReingreso,
  DescuentoNomina,
  TipoDescuento,
  EstadoDescuento,
} from './nomina';
export { turnosApi, ESTADOS_ASIGNACION, COMPENSACION_FALLIDO_MINIMA } from './turnos';
export type {
  Asignacion,
  CalificacionResponse,
  CrearOfertaPayload,
  ActualizarOfertaPayload,
  CrearPuestoPayload,
  DescuentoTurno,
  DescuentosAsignacion,
  Oferta,
  OfertaDetalle,
  OfertaPuesto,
  AsignacionResumen,
  EstadoAsignacion,
  EstadoOferta,
  TipoGeofence,
  GeofenceInfo,
  PaginatedResponse,
  LiquidacionTurnoLinea,
  LiquidacionTurnosTrabajador,
  ParaQuienOferta,
} from './turnos';
export { gruposTurnoApi, esAvisoCierre } from './grupos-turno';
export type {
  GrupoTurno,
  GrupoTurnoDetalle,
  CostosGrupo,
  TurnoDeGrupo,
  EstadoGrupo,
  FaseGrupo,
  CrearGrupoPayload,
  ActualizarGrupoPayload,
} from './grupos-turno';
export { turnosEventualApi } from './turnosEventual';
export type {
  PeriodoTurnoEventual,
  PeriodosEventualActivos,
  SegmentoTurnoEventual,
  LineaLiquidacionEventual,
  TurnoLiquidacionEventual,
  LiquidacionEventualResponse,
} from './turnosEventual';
export { cargosApi } from './cargos';
export type { Cargo, CrearCargoPayload, ActualizarCargoPayload, EliminarCargoResult, CargoCertificado, CargoFuncion } from './cargos';
export { geocodingApi } from './geocoding';
export type { SugerenciaLugar, DireccionInversa } from './geocoding';
export { puntosMarcajeApi } from './puntos-marcaje';
export type {
  PuntoMarcaje,
  TipoPunto,
  AlcancePunto,
  CrearPuntoMarcajePayload,
  ActualizarPuntoMarcajePayload,
  PuntoParaTurno,
} from './puntos-marcaje';
export { trabajadoresApi } from './trabajadores';
export type {
  Trabajador,
  TrabajadoresListParams,
  TrabajadoresListResponse,
  CrearTrabajadorPayload,
  ActualizarTrabajadorPayload,
  UpdateMePayload,
  Experiencia,
  Diploma,
  CargoAsignado,
  ExperienciaPayload,
  DiplomaPayload,
  TipoDocumento,
  SexoTrabajador,
  TipoCuenta,
  DisponibilidadSlot,
  BancoTalentoWorker,
  BancoTalentoParams,
  CambioSalario,
  BancoTalentoResponse,
} from './trabajadores';
export { ausenciasApi } from './ausencias';
export type { Ausencia, TipoAusencia, EstadoAusencia, CrearAusenciaPayload } from './ausencias';
export { contratosApi } from './contratos';
export type { Contrato, ContratoResumen } from './contratos';
export { cuentasCobroApi } from './cuentas-cobro';
export type { CuentaCobro, CuentaCobroResumen, CuentaCobroItem, GrupoProgreso } from './cuentas-cobro';
export { notificacionesApi } from './notificaciones';
export type { Notificacion, ListarNotificacionesResponse } from './notificaciones';
export { novedadesApi } from './novedades';
export type { Novedad, TipoNovedad, CrearNovedadPayload } from './novedades';
export { adminApi, precioPlanCop } from './admin';
export { reportesApi } from './reportes';
export { integracionApi } from './integracion';
export type {
  IntegracionConfig,
  ActualizarIntegracionPayload,
  EstadoIntegracion,
  ConteoEstado,
  EmparejarResultado,
  CandidatoLogiq360,
  TrabajadorPendiente,
  Conciliacion,
} from './integracion';
export type {
  ReporteParams,
  ReporteRango,
  AsistenciaResponse,
  AsistenciaTurno,
  AsistenciaNomina,
  CostosResponse,
  CostoNominaDetalle,
  ResumenPeriodoResponse,
  ResumenTurnos,
  CalificacionesTurnos,
  CalificacionPersona,
  PersonaCalificada,
  ResumenNomina,
  CostoComparado,
  PersonasResponse,
  ResumenJornadas,
  ExtremoJornada,
  HorasPersona,
  PersonaCargo,
  CargoTurnos,
  ResumenInsight,
  NivelInsight,
  HistorialTrabajadorResponse,
  GrupoReporte,
  GruposReporteResponse,
} from './reportes';
export type {
  EmpresaAdmin,
  EmpresaCreada,
  EmpresasListResponse,
  EmpresasListParams,
  CrearEmpresaPayload,
  ActualizarEmpresaPayload,
  ReportesGlobales,
  PlanEmpresa,
  PlanConfig,
  ActualizarPlanPayload,
  SuscripcionOrigen,
  LinkPagoResponse,
  WompiEstado,
  WompiEvento,
  WompiEventosParams,
  WompiEventosResponse,
} from './admin';
