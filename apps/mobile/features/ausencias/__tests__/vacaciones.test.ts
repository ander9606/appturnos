import type { Ausencia } from '@api-client';
import { vacacionRelevante, resumenVacaciones } from '../vacaciones';

const aus = (p: Partial<Ausencia>): Ausencia => ({
  id: 1, empresa_id: 1, trabajador_id: 5, tipo: 'vacaciones', fecha_inicio: '2026-12-29', fecha_fin: '2027-01-18',
  motivo: null, estado: 'aprobada', aprobado_por: 10, aprobado_at: null, created_at: '2026-12-20', ...p,
});

describe('vacacionRelevante', () => {
  test('en curso hoy', () => {
    expect(vacacionRelevante([aus({})], '2027-01-05')).toMatchObject({ enCurso: true });
  });
  test('próxima dentro de 7 días; más lejos, nada', () => {
    expect(vacacionRelevante([aus({})], '2026-12-23')).toMatchObject({ enCurso: false });
    expect(vacacionRelevante([aus({})], '2026-12-20')).toBeNull();
  });
  test('ignora pendientes, otros tipos y las ya terminadas', () => {
    const lista = [aus({ estado: 'pendiente' }), aus({ tipo: 'permiso' }), aus({ fecha_fin: '2027-01-01' })];
    expect(vacacionRelevante(lista, '2027-01-05')).toBeNull();
  });
});

test('resumenVacaciones del caso de fin de año', () => {
  expect(resumenVacaciones('2026-12-29', '2027-01-18')).toEqual({
    habiles: 16,
    habilesTexto: '16 días hábiles (lunes a sábado)',
    festivosTexto: 'Festivos que no cuentan: Vie 1 Ene (Año Nuevo), Lun 11 Ene (Reyes Magos)',
    regreso: 'Mar 19 Ene',
  });
});

test('jornada de lunes a viernes: el sábado no cuenta (Concepto MinTrabajo 6510 de 2026)', () => {
  expect(resumenVacaciones('2026-12-29', '2027-01-18', false)).toMatchObject({
    habiles: 13,
    habilesTexto: '13 días hábiles (lunes a viernes)',
  });
  // Termina el viernes 8: no vuelve el sábado, ni el lunes 11 (Reyes Magos) → martes 12.
  expect(resumenVacaciones('2027-01-04', '2027-01-08', false).regreso).toBe('Mar 12 Ene');
});
