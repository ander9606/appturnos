'use strict';

// La disponibilidad es de la persona (migración 128). Antes se guardaba con el empresa_id de la
// ficha: un trabajador registrado solo, sin empresa que lo haya aprobado, tiene empresa_id NULL
// y el PUT /me/disponibilidad respondía 500 (ER_BAD_NULL_ERROR).
jest.mock('../modules/trabajadores/trabajadores.model', () => ({
  obtenerDisponibilidad: jest.fn(),
  guardarDisponibilidad: jest.fn(),
  usuarioDeTrabajadorEnEmpresa: jest.fn(),
}));
jest.mock('../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));

const TrabajadoresModel = require('../modules/trabajadores/trabajadores.model');
const ctrl = require('../modules/trabajadores/trabajadores.controller');

const SLOTS = [{ dia_semana: 1, hora_inicio: '08:00', hora_fin: '12:00', activo: true }];
const res = () => ({ json: jest.fn() });

beforeEach(() => jest.clearAllMocks());

test('un trabajador sin empresa (empresa_id null) guarda y lee su disponibilidad por usuario', async () => {
  TrabajadoresModel.obtenerDisponibilidad.mockResolvedValue(SLOTS);
  const r = res();
  await ctrl.guardarDisponibilidad({ empresa_id: null, usuario: { sub: 42 }, params: {}, body: { slots: SLOTS } }, r);

  expect(TrabajadoresModel.guardarDisponibilidad).toHaveBeenCalledWith(42, SLOTS);
  expect(TrabajadoresModel.obtenerDisponibilidad).toHaveBeenCalledWith(42);
  expect(r.json).toHaveBeenCalledWith({ success: true, data: SLOTS });
});

test('el gestor solo ve trabajadores de su empresa; una ficha sin cuenta no tiene disponibilidad', async () => {
  TrabajadoresModel.usuarioDeTrabajadorEnEmpresa.mockResolvedValueOnce(undefined);
  await expect(ctrl.obtenerDisponibilidad({ empresa_id: 1, usuario: { sub: 9 }, params: { id: '5' } }, res()))
    .rejects.toMatchObject({ statusCode: 404 });

  TrabajadoresModel.usuarioDeTrabajadorEnEmpresa.mockResolvedValueOnce({ usuario_id: null });
  const r = res();
  await ctrl.obtenerDisponibilidad({ empresa_id: 1, usuario: { sub: 9 }, params: { id: '5' } }, r);
  expect(r.json).toHaveBeenCalledWith({ success: true, data: [] });
  expect(TrabajadoresModel.obtenerDisponibilidad).not.toHaveBeenCalled();
});

test('un día repetido es un 400 claro (no llega al UNIQUE de MySQL como 500)', async () => {
  const dup = [SLOTS[0], { ...SLOTS[0], hora_inicio: '14:00', hora_fin: '18:00' }];
  await expect(ctrl.guardarDisponibilidad({ usuario: { sub: 42 }, params: {}, body: { slots: dup } }, res()))
    .rejects.toMatchObject({ statusCode: 400 });
  expect(TrabajadoresModel.guardarDisponibilidad).not.toHaveBeenCalled();
});
