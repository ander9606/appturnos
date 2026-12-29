import { festivosColombia, nombreFestivo, diasHabilesRango, diaHabilSiguiente } from '@api-client';

// Mismo cálculo que el backend: si divergen, el calendario marcaría festivos que nómina no paga.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { festivosDeAnio } = require('../../../../backend/utils/laboralUtils');

describe('festivosColombia', () => {
  test.each([2024, 2025, 2026, 2027, 2028, 2030])('coincide con el backend en %i', (anio) => {
    expect(Object.keys(festivosColombia(anio)).sort()).toEqual(festivosDeAnio(anio));
  });

  test('nombres de festivos conocidos', () => {
    expect(nombreFestivo('2026-10-12')).toBe('Día de la Raza'); // lunes: no se traslada
    expect(nombreFestivo('2026-04-03')).toBe('Viernes Santo');
    expect(nombreFestivo('2026-12-25')).toBe('Navidad');
  });

  test('un día normal y un domingo sin festivo no devuelven nombre', () => {
    expect(nombreFestivo('2026-10-22')).toBeUndefined();
    expect(nombreFestivo('2026-10-18')).toBeUndefined();
  });
});

describe('diasHabilesRango / diaHabilSiguiente (vacaciones)', () => {
  test('29 dic 2026 → 18 ene 2027: 16 días hábiles (lun–sáb), con Año Nuevo y Reyes Magos', () => {
    expect(diasHabilesRango('2026-12-29', '2027-01-18')).toEqual({
      habiles: 16,
      festivos: [
        { fecha: '2027-01-01', nombre: 'Año Nuevo' },
        { fecha: '2027-01-11', nombre: 'Reyes Magos' }, // 6 ene (miércoles) pasa al lunes 11
      ],
    });
  });

  test('vuelve el primer día hábil después del último día', () => {
    expect(diaHabilSiguiente('2027-01-18')).toBe('2027-01-19'); // lunes → martes
    expect(diaHabilSiguiente('2027-01-09')).toBe('2027-01-12'); // sábado → salta domingo y el lunes festivo
  });
});
