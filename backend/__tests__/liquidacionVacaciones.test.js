'use strict';

// Pago de vacaciones en la liquidación (art. 192 CST) y estimado del período abierto.

jest.mock('../config/database', () => ({
  pool: { query: jest.fn().mockResolvedValue([[]]) },
}));
jest.mock('../modules/nomina/liquidacion/liquidacion.model');
jest.mock('../modules/nomina/periodos/periodos.model');
jest.mock('../modules/empresas/empresas.model');
jest.mock('../modules/nomina/descuentos/descuentos.model');
jest.mock('../modules/ausencias/ausencias.model');
jest.mock('../modules/nomina/registros/registros.model');
jest.mock('../modules/trabajadores/trabajadores.model');

const LiquidacionModel  = require('../modules/nomina/liquidacion/liquidacion.model');
const PeriodosModel     = require('../modules/nomina/periodos/periodos.model');
const EmpresasModel     = require('../modules/empresas/empresas.model');
const DescuentosModel   = require('../modules/nomina/descuentos/descuentos.model');
const AusenciasModel    = require('../modules/ausencias/ausencias.model');
const RegistrosModel    = require('../modules/nomina/registros/registros.model');
const TrabajadoresModel = require('../modules/trabajadores/trabajadores.model');
const LiquidacionService = require('../modules/nomina/liquidacion/liquidacion.service');

const ENERO = { id: 2, tipo: 'quincenal', fecha_inicio: '2027-01-01', fecha_fin: '2027-01-15', estado: 'abierto' };
const VAC = { trabajador_id: 5, fecha_inicio: '2026-12-29', fecha_fin: '2027-01-18' };
const SALARIO = 1_750_905;

beforeEach(() => {
  jest.clearAllMocks();
  EmpresasModel.obtenerTipoContrato.mockResolvedValue('laboral');
  EmpresasModel.obtenerConfigRecargos.mockResolvedValue({ sumarNocturnasFestivo: true });
  DescuentosModel.aceptadosPorPeriodo.mockResolvedValue([]);
  RegistrosModel.listarFechasConRegistro.mockResolvedValue([]);
  AusenciasModel.vacacionesAprobadasEnRango.mockResolvedValue([]);
});

test('período abierto todo de vacaciones: aparece su línea, sueldo completo, auxilio 0 y recargo nocturno promediado', async () => {
  PeriodosModel.obtenerPorId.mockResolvedValue(ENERO);
  LiquidacionModel.resumenPorPeriodo.mockResolvedValue([]); // aún sin registros
  AusenciasModel.vacacionesAprobadasEnRango.mockResolvedValue([VAC]);
  TrabajadoresModel.obtenerPorId.mockResolvedValue({ id: 5, nombre: 'Ana', apellido: 'Gómez', cedula: '1', salario_base: SALARIO, tarifa_hora: null });
  // Un año trabajando de noche: 360.000 en horas nocturnas → recargo 0.35 = 126.000/año.
  LiquidacionModel.baseVacaciones.mockResolvedValue({ primerRegistro: '2025-12-29', valorOrdinarias: 9_000_000, valorNocturnas: 360_000 });

  const { lineas } = await LiquidacionService.generar(1, 2);

  expect(lineas).toHaveLength(1);
  const l = lineas[0];
  expect(l.dias_vacaciones).toBe(15);
  expect(l.pago_ordinario).toBeCloseTo(SALARIO / 2, 0);
  expect(l.subsidio_transporte).toBe(0); // los 15 días son de vacaciones
  expect(l.pago_vacaciones).toBeCloseTo(126_000 / 360 * 15, 2);
  // La ventana del promedio es el año anterior al INICIO de las vacaciones, no del período.
  expect(LiquidacionModel.baseVacaciones).toHaveBeenCalledWith(1, 5, '2025-12-29', '2026-12-28', expect.any(Number));
});

test('por hora, período cerrado: paga el promedio de lo ordinario por cada día de vacación', async () => {
  PeriodosModel.obtenerPorId.mockResolvedValue({ ...ENERO, estado: 'cerrado' });
  LiquidacionModel.resumenPorPeriodo.mockResolvedValue([{
    trabajador_id: 7, nombre: 'Luis', apellido: 'Paz', salario_base: null, tarifa_hora: 10_000,
    valor_hora_snapshot: 10_000, salario_base_snapshot: null, dias_registrados: 15,
    dias_sin_subsidio: 3, dias_vacacion: 3, primer_dia_vacacion: '2027-01-13',
    horas_ordinarias: 80, horas_extra_diurnas: 0, horas_extra_nocturnas: 0, horas_nocturnas: 0, horas_festivo: 0,
  }]);
  // Trabajó 6 meses (180 días comerciales) y ganó 3.600.000 ordinario → 20.000/día.
  LiquidacionModel.baseVacaciones.mockResolvedValue({ primerRegistro: '2026-07-13', valorOrdinarias: 3_600_000, valorNocturnas: 0 });

  const { lineas } = await LiquidacionService.generar(1, 2);

  expect(lineas[0].pago_vacaciones).toBeCloseTo(60_000, 2);
  expect(lineas[0].total).toBeCloseTo(80 * 10_000 + 60_000, 2);
  expect(RegistrosModel.listarFechasConRegistro).not.toHaveBeenCalled(); // cerrado: solo registros
});

test('prestación de servicios: sin pago de vacaciones', async () => {
  EmpresasModel.obtenerTipoContrato.mockResolvedValue('prestacion_servicios');
  PeriodosModel.obtenerPorId.mockResolvedValue({ ...ENERO, estado: 'cerrado' });
  LiquidacionModel.resumenPorPeriodo.mockResolvedValue([{
    trabajador_id: 7, nombre: 'Luis', apellido: 'Paz', salario_base: null, tarifa_hora: 10_000,
    valor_hora_snapshot: 10_000, dias_vacacion: 3, primer_dia_vacacion: '2027-01-13',
    horas_ordinarias: 80, horas_extra_diurnas: 0, horas_extra_nocturnas: 0, horas_nocturnas: 0, horas_festivo: 0,
  }]);

  const { lineas } = await LiquidacionService.generar(1, 2);

  expect(lineas[0].pago_vacaciones).toBe(0);
  expect(LiquidacionModel.baseVacaciones).not.toHaveBeenCalled();
});
