'use strict';

// La cuenta de cobro agrupa los ítems por grupo de turnos, con un subtotal por grupo. Si ningún ítem tiene grupo
// (empresas que no usan grupos) devuelve null y el PDF se dibuja como siempre.
const { PassThrough } = require('stream');
const PDFDocument = require('pdfkit');
const { agruparItemsPorGrupo, avanceGrupo, generarCuentaCobroPdf } = require('../utils/cuentaCobroPdf');

const item = (n, valor, extra = {}) => ({
  asignacion_id: n, fecha: `2030-01-0${n}`, descripcion: `Turno ${n}`, horas: 8, valor_base: valor,
  pago_extra: 0, bono_monto: 0, descuento_monto: 0, valor, ...extra,
});

describe('agruparItemsPorGrupo', () => {
  test('sin ningún grupo devuelve null (lista plana de siempre)', () => {
    expect(agruparItemsPorGrupo([item(1, 50000), item(2, 60000)])).toBeNull();
    expect(agruparItemsPorGrupo([])).toBeNull();
  });

  test('agrupa por grupo con su subtotal y deja "sin grupo" al final', () => {
    const items = [
      item(1, 50000, { grupo_id: 3, grupo_nombre: 'Feria' }),
      item(2, 40000),
      item(3, 60000, { grupo_id: 3, grupo_nombre: 'Feria' }),
      item(4, 55000, { grupo_id: 9, grupo_nombre: 'Obra' }),
    ];
    const secciones = agruparItemsPorGrupo(items);
    expect(secciones.map((s) => [s.nombre, s.subtotal, s.items.length])).toEqual([
      ['Feria', 110000, 2], ['Obra', 55000, 1], [null, 40000, 1],
    ]);
  });

  test('los subtotales suman exactamente el total de la cuenta (centavos incluidos)', () => {
    const items = [
      item(1, 10.1, { grupo_id: 1, grupo_nombre: 'A' }),
      item(2, 20.2, { grupo_id: 1, grupo_nombre: 'A' }),
      item(3, 0.3),
    ];
    const total = agruparItemsPorGrupo(items).reduce((s, x) => s + x.subtotal, 0);
    expect(Math.round(total * 100) / 100).toBe(30.6);
  });

  test('dos grupos con el mismo nombre se mantienen separados (se distinguen por id)', () => {
    const secciones = agruparItemsPorGrupo([
      item(1, 100, { grupo_id: 1, grupo_nombre: 'Feria' }),
      item(2, 200, { grupo_id: 2, grupo_nombre: 'Feria' }),
    ]);
    expect(secciones).toHaveLength(2);
  });

  test('un ítem con grupo_id pero sin nombre no rompe: usa "Grupo"', () => {
    expect(agruparItemsPorGrupo([item(1, 1, { grupo_id: 5, grupo_nombre: null })])[0].nombre).toBe('Grupo');
  });
});

describe('generarCuentaCobroPdf', () => {
  const cuenta = (items) => ({
    empresa_id: 1, empresa_nombre: 'Acme', trabajador_nombre: 'Ana', trabajador_apellido: 'Test', trabajador_cedula: '1',
    fecha_inicio: '2030-01-01', fecha_fin: '2030-01-15', numero_cuenta: 'CC-1-2', secuencia: 1, firmado_trabajador: 0,
    items, total_turnos: items.length, total_horas: items.length * 8,
    valor_total: items.reduce((s, i) => s + i.valor, 0),
  });
  const genera = (c) => new Promise((resolve, reject) => {
    const s = new PassThrough(); const partes = [];
    s.on('data', (d) => partes.push(d)); s.on('end', () => resolve(Buffer.concat(partes))); s.on('error', reject);
    generarCuentaCobroPdf(c, s).catch(reject);
  });

  test('con y sin grupos produce un PDF válido (también con muchos ítems, que saltan de página)', async () => {
    const muchos = Array.from({ length: 40 }, (_, i) => item(i % 9 + 1, 1000, { grupo_id: i % 3 ? 3 : null, grupo_nombre: i % 3 ? 'Feria' : null }));
    for (const items of [[item(1, 5)], [item(1, 5, { grupo_id: 3, grupo_nombre: 'Feria' })], muchos]) {
      const pdf = await genera(cuenta(items));
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    }
  });
});

describe('avanceGrupo (grupo partido entre dos cuentas)', () => {
  test('sin datos de avance o con el grupo completo no dice nada (el PDF queda como siempre)', () => {
    expect(avanceGrupo(null)).toBeNull();
    expect(avanceGrupo({ total: 4, en_periodo: 4, despues: 0, proxima: null })).toBeNull();
  });

  test('3 de 4 con el último turno el 16: avisa que queda para la siguiente cuenta', () => {
    const a = avanceGrupo({ total: 4, en_periodo: 3, despues: 1, proxima: '2030-01-16' });
    expect(a.titulo).toBe('3 de 4 turnos');
    expect(a.nota).toMatch(/^1 turno queda para la siguiente cuenta \(desde el 16/);
  });

  test('la cuenta siguiente (1 de 4) cuenta los turnos de cuentas anteriores', () => {
    const a = avanceGrupo({ total: 4, en_periodo: 1, despues: 0, proxima: null });
    expect(a.titulo).toBe('1 de 4 turnos');
    expect(a.nota).toBe('3 turnos en cuentas anteriores');
  });

  test('grupo en el medio: anteriores y siguientes a la vez', () => {
    const a = avanceGrupo({ total: 5, en_periodo: 2, despues: 2, proxima: '2030-02-01' });
    expect(a.nota).toMatch(/^1 turno en cuentas anteriores · 2 turnos quedan para la siguiente cuenta/);
  });

  test('agruparItemsPorGrupo conserva el avance de cada grupo', () => {
    const progreso = { total: 4, en_periodo: 3, despues: 1, proxima: '2030-01-16' };
    const secciones = agruparItemsPorGrupo([item(1, 10, { grupo_id: 3, grupo_nombre: 'Feria', grupo_progreso: progreso })]);
    expect(secciones[0].progreso).toEqual(progreso);
  });

  test('el PDF con un grupo partido se genera sin error', async () => {
    const progreso = { total: 4, en_periodo: 3, despues: 1, proxima: '2030-01-16' };
    const items = [1, 2, 3].map((n) => item(n, 50000, { grupo_id: 3, grupo_nombre: 'Feria', grupo_progreso: progreso }));
    const chunks = [];
    const out = new PassThrough();
    out.on('data', (c) => chunks.push(c));
    const fin = new Promise((r) => out.on('end', r));
    await generarCuentaCobroPdf({
      empresa_id: 1, empresa_nombre: 'Acme', trabajador_nombre: 'Ana', trabajador_apellido: 'Test', trabajador_cedula: '1',
      fecha_inicio: '2030-01-01', fecha_fin: '2030-01-15', numero_cuenta: 'CC-1-2', secuencia: 1, firmado_trabajador: 0,
      items, total_turnos: 3, total_horas: 24, valor_total: 150000,
    }, out);
    await fin;
    expect(Buffer.concat(chunks).length).toBeGreaterThan(1000);
  });

  // Cuando un grupo no cabe en una página, la siguiente repite el nombre del grupo: sin él, las filas de arriba quedan
  // huérfanas (parecen sueltas o de «Sin grupo»).
  describe('grupo que cruza de página', () => {
    const generar = async (items) => {
      const chunks = [];
      const out = new PassThrough();
      out.on('data', (c) => chunks.push(c));
      const fin = new Promise((r) => out.on('end', r));
      await generarCuentaCobroPdf({
        empresa_id: 1, empresa_nombre: 'Acme', trabajador_nombre: 'Ana', trabajador_apellido: 'Test', trabajador_cedula: '1',
        fecha_inicio: '2030-01-01', fecha_fin: '2030-01-31', numero_cuenta: 'CC-1-2', secuencia: 1, firmado_trabajador: 0,
        items, total_turnos: items.length, total_horas: items.length * 8, valor_total: items.length * 50000,
      }, out);
      await fin;
    };
    const conGrupo = (n, nombre, id) => Array.from({ length: n }, (_, i) =>
      item(i + 1, 50000, { grupo_id: id, grupo_nombre: nombre, fecha: '2030-01-05' }));
    const textos = (spy) => spy.mock.calls.map((c) => c[0]);
    let spy;
    beforeEach(() => { spy = jest.spyOn(PDFDocument.prototype, 'text'); });
    afterEach(() => spy.mockRestore());

    test('un grupo largo repite su nombre al empezar cada página nueva', async () => {
      await generar(conGrupo(40, 'Feria', 3));
      const continuaciones = textos(spy).filter((t) => t === 'Feria (continuación)');
      expect(continuaciones.length).toBeGreaterThanOrEqual(1);
    });

    test('un grupo que cabe en una página no lleva «continuación»', async () => {
      await generar(conGrupo(3, 'Feria', 3));
      expect(textos(spy).some((t) => String(t).includes('(continuación)'))).toBe(false);
    });

    test('la continuación nombra el grupo en curso, también «Sin grupo»', async () => {
      await generar([...conGrupo(1, 'Feria', 3), ...conGrupo(40, null, null).map((i, n) => ({ ...i, asignacion_id: 100 + n }))]);
      const t = textos(spy);
      expect(t).toContain('Sin grupo (continuación)');
      expect(t).not.toContain('Feria (continuación)');
    });

    test('una cuenta sin grupos no cambia: sin «continuación» aunque tenga varias páginas', async () => {
      await generar(conGrupo(40, null, null));
      expect(textos(spy).some((t) => String(t).includes('(continuación)'))).toBe(false);
    });
  });
});
