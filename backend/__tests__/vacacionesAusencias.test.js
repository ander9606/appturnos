'use strict';

// Vacaciones con rango libre: el gestor las registra aprobadas, bloquean el ingreso
// y al cerrar el período sus días quedan como 'vacacion' (no 'descanso').

jest.mock('../config/database', () => ({
  pool: { query: jest.fn().mockResolvedValue([[]]) },
}));
jest.mock('../modules/ausencias/ausencias.model');
jest.mock('../modules/nomina/registros/registros.model');
jest.mock('../modules/nomina/periodos/periodos.model');
jest.mock('../modules/trabajadores/trabajadores.model');
jest.mock('../modules/notificaciones/notificaciones.service');

const AusenciasModel    = require('../modules/ausencias/ausencias.model');
const RegistrosModel    = require('../modules/nomina/registros/registros.model');
const TrabajadoresModel = require('../modules/trabajadores/trabajadores.model');
const NotificacionesService = require('../modules/notificaciones/notificaciones.service');
const AusenciasService  = require('../modules/ausencias/ausencias.service');
const RegistrosService  = require('../modules/nomina/registros/registros.service');
const { ROLES }         = require('../config/constants');

const GESTOR = { sub: 10, rol: ROLES.ADMIN_EMPRESA };
const VAC = { tipo: 'vacaciones', fecha_inicio: '2026-12-29', fecha_fin: '2027-01-18' };

beforeEach(() => {
  jest.clearAllMocks();
  NotificacionesService.notificar.mockResolvedValue();
  NotificacionesService.notificarVarios.mockResolvedValue();
  AusenciasModel.haySolape.mockResolvedValue(false);
  AusenciasModel.crear.mockResolvedValue(7);
  AusenciasModel.obtenerPorId.mockResolvedValue({ id: 7 });
});

describe('AusenciasService.crear', () => {
  test('el gestor registra vacaciones que cruzan el año → quedan aprobadas por él', async () => {
    TrabajadoresModel.obtenerPorId.mockResolvedValue({ id: 5, tipo: 'nomina', usuario_id: 50 });
    await AusenciasService.crear(1, GESTOR, { ...VAC, trabajador_id: 5 });
    expect(AusenciasModel.crear).toHaveBeenCalledWith(1, 5, expect.objectContaining(VAC), GESTOR.sub);
    expect(NotificacionesService.notificar).toHaveBeenCalledWith(expect.objectContaining({ usuarioId: 50 }));
  });

  test('vacaciones para personal de turnos → 422', async () => {
    TrabajadoresModel.obtenerPorId.mockResolvedValue({ id: 6, tipo: 'turnos' });
    await expect(AusenciasService.crear(1, GESTOR, { ...VAC, trabajador_id: 6 }))
      .rejects.toMatchObject({ statusCode: 422 });
    expect(AusenciasModel.crear).not.toHaveBeenCalled();
  });

  test('se cruza con otra ausencia → 409', async () => {
    TrabajadoresModel.obtenerPorId.mockResolvedValue({ id: 5, tipo: 'nomina' });
    AusenciasModel.haySolape.mockResolvedValue(true);
    await expect(AusenciasService.crear(1, GESTOR, { ...VAC, trabajador_id: 5 }))
      .rejects.toMatchObject({ statusCode: 409 });
  });
});

describe('AusenciasService.acortar', () => {
  test('nuevo último día fuera del rango → 422', async () => {
    AusenciasModel.obtenerPorId.mockResolvedValue({ id: 7, estado: 'aprobada', ...VAC });
    await expect(AusenciasService.acortar(1, 7, '2027-01-18')).rejects.toMatchObject({ statusCode: 422 });
    await expect(AusenciasService.acortar(1, 7, '2026-12-28')).rejects.toMatchObject({ statusCode: 422 });
    expect(AusenciasModel.acortar).not.toHaveBeenCalled();
  });
});

describe('marcarEntrada en vacaciones', () => {
  test('con vacaciones aprobadas hoy → 409 sin crear registro', async () => {
    TrabajadoresModel.obtenerPorUsuarioId.mockResolvedValue({ id: 5 });
    TrabajadoresModel.obtenerPorId.mockResolvedValue({ id: 5, tipo_marcacion: 'libre' });
    AusenciasModel.vacacionAprobadaEn.mockResolvedValue({ ...VAC });
    await expect(RegistrosService.marcarEntrada(1, { sub: 50, rol: ROLES.TRABAJADOR_NOMINA }, {}))
      .rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining('vacaciones hasta el 18 de enero') });
    expect(RegistrosModel.crear).not.toHaveBeenCalled();
  });
});

describe('rellenarDiasVaciosComoDescanso', () => {
  test('los días de vacaciones quedan como vacacion; el resto, descanso', async () => {
    TrabajadoresModel.listarActivosNomina.mockResolvedValue([5]);
    RegistrosModel.listarFechasConRegistro.mockResolvedValue([]);
    RegistrosModel.crear.mockResolvedValue(1);
    // Período ya pasado: el relleno nunca llega más allá de hoy.
    AusenciasModel.vacacionesAprobadasEnRango.mockResolvedValue([
      { trabajador_id: 5, fecha_inicio: '2026-06-03', fecha_fin: '2026-06-20' },
    ]);

    await RegistrosService.rellenarDiasVaciosComoDescanso(1, { id: 3, fecha_inicio: '2026-06-01', fecha_fin: '2026-06-05' });

    const tipos = Object.fromEntries(RegistrosModel.crear.mock.calls.map(([, d]) => [d.fecha, d.tipo_dia]));
    expect(tipos).toEqual({
      '2026-06-01': 'descanso', '2026-06-02': 'descanso',
      '2026-06-03': 'vacacion', '2026-06-04': 'vacacion', '2026-06-05': 'vacacion',
    });
  });
});
