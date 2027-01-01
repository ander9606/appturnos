'use strict';

const {
  smmlvEn, salarioMinimoDiarioEn, setSmmlvVigencias, combinarVigencias,
  calcularDeducciones, calcularSubsidioTransporte,
} = require('../utils/laboralUtils');
const { SMMLV_VIGENCIAS } = require('../config/constants');
const { correoSmmlv } = require('../modules/suscripciones/smmlv.worker');

const BASE = SMMLV_VIGENCIAS[0]; // 2026
const NUEVA = { desde: '2027-01-01', smmlv: 2_000_000, auxilio: 300_000 };

afterEach(() => setSmmlvVigencias([]));

test('sin filas guardadas rige la tabla base para cualquier fecha', () => {
  expect(smmlvEn('2026-06-30')).toEqual(BASE);
  expect(smmlvEn('2030-01-01')).toEqual(BASE);
});

test('una vigencia nueva aplica desde su fecha y deja intactos los períodos anteriores', () => {
  setSmmlvVigencias([NUEVA]);
  expect(smmlvEn('2026-12-31')).toEqual(BASE);
  expect(smmlvEn('2027-01-01')).toEqual(NUEVA);
  expect(salarioMinimoDiarioEn('2027-03-15')).toBe(66_667);
  expect(salarioMinimoDiarioEn('2026-12-31')).toBe(Math.ceil(BASE.smmlv / 30));
});

test('deducciones y auxilio usan la vigencia de la fecha (tope y fondo de solidaridad se mueven con el SMMLV)', () => {
  setSmmlvVigencias([NUEVA]);
  // Tope del auxilio = 2 SMMLV: 3.501.810 en 2026, 4.000.000 en 2027; 3.600.000 queda fuera y dentro.
  expect(calcularSubsidioTransporte(3_600_000, 30, '2026-12-31')).toBe(0);
  expect(calcularSubsidioTransporte(3_600_000, 30, '2027-01-15')).toBe(300_000);
  // Fondo de solidaridad desde 4 SMMLV: 7.003.620 en 2026, 8.000.000 en 2027; 7.200.000 lo paga solo en 2026.
  expect(calcularDeducciones(7_200_000, '2026-12-31').pension).toBeCloseTo(7_200_000 * 0.05);
  expect(calcularDeducciones(7_200_000, '2027-01-15').pension).toBeCloseTo(7_200_000 * 0.04);
});

test('si la tabla trae la misma fecha que la base, gana la de la tabla', () => {
  const r = combinarVigencias(SMMLV_VIGENCIAS, [{ desde: BASE.desde, smmlv: '1800000', auxilio: '250000' }]);
  expect(r[0]).toEqual({ desde: BASE.desde, smmlv: 1_800_000, auxilio: 250_000 });
});

describe('correoSmmlv', () => {
  const bajo = [{ nombre: 'Ana', apellido: 'Pérez', mensual: 1_900_000 }];

  test('empresa laboral: auxilio, fondo de solidaridad y trabajadores por debajo del mínimo', () => {
    const html = correoSmmlv({ nombre: 'Acme <SA>', tipo_contrato: 'laboral' }, NUEVA, bajo);
    expect(html).toContain('Auxilio de transporte');
    expect(html).toContain('Ana Pérez');
    expect(html).toContain('Acme &lt;SA&gt;'); // datos de usuario escapados
  });

  test('empresa de prestación de servicios: solo el mínimo diario, sin auxilio ni listado', () => {
    const html = correoSmmlv({ nombre: 'Acme', tipo_contrato: 'prestacion_servicios' }, NUEVA, bajo);
    expect(html).not.toContain('Auxilio de transporte');
    expect(html).not.toContain('Ana Pérez');
    expect(html).toContain('Salario mínimo diario');
  });
});
