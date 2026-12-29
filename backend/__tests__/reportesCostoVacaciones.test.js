'use strict';

// El reporte de costos suma el pago de vacaciones (art. 192 CST) con el mismo cálculo de la liquidación.
jest.mock('../modules/reportes/reportes.model');
jest.mock('../modules/empresas/empresas.model');
jest.mock('../modules/ausencias/ausencias.model');
jest.mock('../modules/nomina/liquidacion/liquidacion.model');

const ReportesModel    = require('../modules/reportes/reportes.model');
const EmpresasModel    = require('../modules/empresas/empresas.model');
const AusenciasModel   = require('../modules/ausencias/ausencias.model');
const LiquidacionModel = require('../modules/nomina/liquidacion/liquidacion.model');
const ReportesService  = require('../modules/reportes/reportes.service');

const POR_HORA = {
  trabajador_id: 5, nombre: 'Ana', apellido: 'Paz', salario_base: null, tarifa_hora: 10000,
  horas_ordinarias: 0, horas_extra_diurnas: 0, horas_extra_nocturnas: 0, horas_nocturnas: 0, horas_festivo: 0,
  dias_vacacion: 5, primer_dia_vacacion: '2026-07-01',
};

beforeEach(() => {
  jest.clearAllMocks();
  ReportesModel.horasNominaPorTrabajador.mockResolvedValue([POR_HORA]);
  AusenciasModel.vacacionesAprobadasEnRango.mockResolvedValue([{ trabajador_id: 5, fecha_inicio: '2026-06-29', fecha_fin: '2026-07-05' }]);
  // 1-ene → 28-jun = 178 días comerciales; 3.560.000 ÷ 178 = 20.000 por día.
  LiquidacionModel.baseVacaciones.mockResolvedValue({ primerRegistro: '2026-01-01', valorOrdinarias: 3_560_000, valorNocturnas: 0 });
});

test('por tarifa_hora: suma el promedio diario × días de vacaciones al costo y al desglose', async () => {
  EmpresasModel.obtenerTipoContrato.mockResolvedValue('laboral');
  const r = await ReportesService.calcularNomina(1, '2026-07-01', '2026-07-15');
  // La ventana arranca un año antes del inicio de la ausencia (no del primer día del rango).
  expect(LiquidacionModel.baseVacaciones).toHaveBeenCalledWith(1, 5, '2025-06-29', '2026-06-28', 10000);
  expect(r.desglose.vacaciones).toBe(100_000);
  expect(r.costo).toBe(100_000);
});

test('prestación de servicios: no hay pago de vacaciones', async () => {
  EmpresasModel.obtenerTipoContrato.mockResolvedValue('prestacion_servicios');
  const r = await ReportesService.calcularNomina(1, '2026-07-01', '2026-07-15');
  expect(LiquidacionModel.baseVacaciones).not.toHaveBeenCalled();
  expect(r.desglose.vacaciones).toBe(0);
});
