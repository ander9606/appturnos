'use strict';

// Un domingo trabajado que luego se corrige a día no trabajado debe retirar su compensatorio
// (solo si sigue pendiente; si ya tiene fecha, 409 y no se toca).
jest.mock('../config/database', () => ({ pool: { query: jest.fn() } }));
jest.mock('../modules/nomina/compensatorios/compensatorios.model');

const CompensatoriosModel = require('../modules/nomina/compensatorios/compensatorios.model');
const CompensatoriosService = require('../modules/nomina/compensatorios/compensatorios.service');

beforeEach(() => jest.clearAllMocks());

describe('CompensatoriosService.validarRetiroPorRegistro / retirarPorRegistro', () => {
  test('pendiente → se devuelve y retirarPorRegistro lo borra', async () => {
    CompensatoriosModel.obtenerPorRegistroOrigen.mockResolvedValue({ id: 9, estado: 'pendiente' });
    const comp = await CompensatoriosService.validarRetiroPorRegistro(1, 77);
    await CompensatoriosService.retirarPorRegistro(1, comp);
    expect(CompensatoriosModel.eliminarPendiente).toHaveBeenCalledWith(1, 9);
  });

  test('sin compensatorio → no hace nada', async () => {
    CompensatoriosModel.obtenerPorRegistroOrigen.mockResolvedValue(null);
    const comp = await CompensatoriosService.validarRetiroPorRegistro(1, 77);
    await CompensatoriosService.retirarPorRegistro(1, comp);
    expect(CompensatoriosModel.eliminarPendiente).not.toHaveBeenCalled();
  });

  test.each(['asignado', 'tomado'])('%s → 409 y no borra', async (estado) => {
    CompensatoriosModel.obtenerPorRegistroOrigen.mockResolvedValue({ id: 9, estado });
    await expect(CompensatoriosService.validarRetiroPorRegistro(1, 77)).rejects.toMatchObject({ statusCode: 409 });
    expect(CompensatoriosModel.eliminarPendiente).not.toHaveBeenCalled();
  });
});
