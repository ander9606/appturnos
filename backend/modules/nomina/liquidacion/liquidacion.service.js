'use strict';

const LiquidacionModel = require('./liquidacion.model');
const PeriodosModel = require('../periodos/periodos.model');
const EmpresasModel = require('../../empresas/empresas.model');
const TrabajadoresModel = require('../../trabajadores/trabajadores.model');
const DescuentosModel = require('../descuentos/descuentos.model');
const RegistrosModel = require('../registros/registros.model');
const AusenciasModel = require('../../ausencias/ausencias.model');
const { diaSiguiente } = require('../registros/registros.helpers');
const PuntosMarcajeModel = require('../../puntos-marcaje/puntos-marcaje.model');
const GeocodingService = require('../../geocoding/geocoding.service');
const AppError = require('../../../utils/AppError');
const { ROLES, HORAS_MES_NOMINA } = require('../../../config/constants');
const { valorHora, desglosarPagoNomina, calcularSalarioBasePeriodo, calcularDeducciones, calcularSubsidioTransporte, diasPagoPeriodo, diasComerciales, calcularPagoVacaciones } = require('../../../utils/laboralUtils');
const { estaEnAlgunPunto } = require('../../../utils/geoUtils');

function redondear(n) {
  return Math.round(n * 100) / 100;
}

const diaAntes = (f) => new Date(Date.parse(`${f}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
/** Mismo día del año anterior (29-feb → 28-feb): inicio de la ventana de un año. */
function haceUnAnio(f) {
  const [y, m, d] = f.split('-').map(Number);
  const dt = new Date(Date.UTC(y - 1, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) dt.setUTCDate(0);
  return dt.toISOString().slice(0, 10);
}

/**
 * Vacaciones aprobadas que tocan el período: cuándo empezó cada una (de ahí sale la ventana
 * de un año para el promedio) y, si el período sigue abierto, cuántos días suyos aún no
 * tienen registro — se rellenan como 'vacacion' recién al cerrar, pero el estimado ya debe
 * contarlos (auxilio y pago). Cerrado, solo valen los registros: el período es inmutable.
 */
function vacacionesDelPeriodo(empresaId, periodo, trabajadorId) {
  return vacacionesEnRango(empresaId, periodo.fecha_inicio, periodo.fecha_fin, {
    trabajadorId,
    fechasConRegistro: periodo.estado === 'abierto' ? () => RegistrosModel.listarFechasConRegistro(empresaId, periodo.id) : null,
  });
}

/**
 * Lo mismo para un rango cualquiera (el reporte de costos). `fechasConRegistro` carga los
 * pares trabajador/fecha que ya tienen registro; null = no contar días sin registro.
 */
async function vacacionesEnRango(empresaId, desde, hasta, { trabajadorId = null, fechasConRegistro = null } = {}) {
  const vacs = (await AusenciasModel.vacacionesAprobadasEnRango(empresaId, desde, hasta))
    .filter((v) => trabajadorId == null || v.trabajador_id === trabajadorId);
  const inicio = new Map();
  for (const v of vacs) {
    if (!inicio.has(v.trabajador_id) || v.fecha_inicio < inicio.get(v.trabajador_id)) inicio.set(v.trabajador_id, v.fecha_inicio);
  }
  const sinRegistro = new Map();
  if (fechasConRegistro && vacs.length) {
    const con = new Set((await fechasConRegistro()).map((r) => `${r.trabajador_id}|${r.fecha}`));
    for (const v of vacs) {
      const fin = v.fecha_fin < hasta ? v.fecha_fin : hasta;
      for (let f = v.fecha_inicio > desde ? v.fecha_inicio : desde; f <= fin; f = diaSiguiente(f)) {
        if (!con.has(`${v.trabajador_id}|${f}`)) sinRegistro.set(v.trabajador_id, (sinRegistro.get(v.trabajador_id) ?? 0) + 1);
      }
    }
  }
  return { inicio, sinRegistro };
}

/** Pago de vacaciones (art. 192 CST) con el promedio del año anterior a `inicio`. */
async function pagoVacaciones(empresaId, f, vh, salarioFijo, inicio, diasVacaciones) {
  const hasta = diaAntes(inicio);
  const base = await LiquidacionModel.baseVacaciones(empresaId, f.trabajador_id, haceUnAnio(inicio), hasta, vh);
  // Menos de un año trabajado: el promedio es sobre el tiempo laborado.
  const diasVentana = base.primerRegistro && base.primerRegistro <= hasta ? diasComerciales(base.primerRegistro, hasta) : 0;
  return calcularPagoVacaciones({ salarioFijo, ...base, diasVentana, diasVacaciones });
}

/**
 * Nombra una coordenada de marcaje sin llamar a un servicio externo cuando es
 * posible:
 * 1. Si el trabajador es 'fijo' y tiene punto asignado, es ese punto (ya
 *    validado por geofence al marcar) — no hace falta ni comparar distancia.
 * 2. Si no, pero la coordenada cae dentro del radio de CUALQUIER punto de
 *    marcaje de la empresa (zonal, fijo de otro trabajador, etc.), usamos su
 *    nombre — más barato y más útil que una dirección, incluso para 'libre'.
 * 3. Solo si no hay ningún punto conocido cerca cae a Nominatim (con caché y
 *    límite de 1 req/s ya resueltos por GeocodingService).
 */
async function nombrarUbicacion(latRaw, lngRaw, trabajador, puntosPorId, puntos) {
  if (latRaw == null || lngRaw == null) return null;
  const lat = Number(latRaw);
  const lng = Number(lngRaw);

  if (trabajador.tipo_marcacion === 'fijo' && trabajador.punto_marcaje_id) {
    const punto = puntosPorId.get(trabajador.punto_marcaje_id);
    if (punto) return punto.nombre;
  }

  const { ok, punto } = estaEnAlgunPunto(lat, lng, puntos);
  if (ok) return punto.nombre;

  try {
    const data = await GeocodingService.reverse(lat, lng);
    return data?.display_name ?? `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  } catch {
    return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  }
}

const LiquidacionService = {
  /**
   * Resumen de liquidación de un período: una línea por trabajador con sus
   * horas acumuladas y el total a pagar según los recargos de ley.
   *
   * `usuario` es opcional: si es un trabajador_nomina, el resultado se filtra
   * a su propia línea únicamente — nunca ve la liquidación de sus compañeros.
   */
  async generar(empresaId, periodoId, usuario) {
    const periodo = await PeriodosModel.obtenerPorId(empresaId, periodoId);
    if (!periodo) throw new AppError('Período no encontrado', 404);

    let trabajadorId;
    if (usuario?.rol === ROLES.TRABAJADOR_NOMINA) {
      const trabajador = await TrabajadoresModel.obtenerPorUsuarioId(empresaId, usuario.sub);
      if (!trabajador) throw new AppError('Tu usuario no está vinculado a un trabajador activo', 403);
      trabajadorId = trabajador.id;
    }

    const tipoContrato = await EmpresasModel.obtenerTipoContrato(empresaId);
    const { sumarNocturnasFestivo } = await EmpresasModel.obtenerConfigRecargos(empresaId);
    const filas = await LiquidacionModel.resumenPorPeriodo(empresaId, periodoId, trabajadorId);

    // Descuentos manuales ya aceptados por el trabajador (préstamos, inasistencias, etc.)
    // — los pendientes/rechazados no afectan el neto, se gestionan aparte.
    const descuentosAceptados = await DescuentosModel.aceptadosPorPeriodo(empresaId, periodoId);
    const descuentosPorTrabajador = new Map();
    for (const d of descuentosAceptados) {
      const lista = descuentosPorTrabajador.get(d.trabajador_id) ?? [];
      lista.push({ id: d.id, tipo: d.tipo, motivo: d.motivo, monto: Number(d.monto) });
      descuentosPorTrabajador.set(d.trabajador_id, lista);
    }

    // Días a pagar en mes comercial (quincena = 15, mes = 30, semana = 7) — prorratea salario y auxilio.
    const diasPeriodo = diasPagoPeriodo(periodo);

    // Vacaciones: quien está todo el período abierto de vacaciones aún no tiene registros —
    // se agrega su línea para que el estimado muestre su sueldo y pago de vacaciones.
    const vac = await vacacionesDelPeriodo(empresaId, periodo, trabajadorId);
    for (const id of vac.sinRegistro.keys()) {
      if (filas.some((f) => f.trabajador_id === id)) continue;
      const t = await TrabajadoresModel.obtenerPorId(empresaId, id);
      if (!t) continue;
      filas.push({
        trabajador_id: t.id, nombre: t.nombre, apellido: t.apellido, cedula: t.cedula,
        salario_base: t.salario_base, tarifa_hora: t.tarifa_hora,
        banco: t.banco, tipo_cuenta: t.tipo_cuenta, numero_cuenta: t.numero_cuenta,
        valor_hora_snapshot: null, salario_base_snapshot: null, dias_registrados: 0,
        dias_sin_subsidio: 0, dias_vacacion: 0, primer_dia_vacacion: null,
        horas_ordinarias: 0, horas_extra_diurnas: 0, horas_extra_nocturnas: 0, horas_nocturnas: 0, horas_festivo: 0,
      });
    }
    if (vac.sinRegistro.size) filas.sort((a, b) => `${a.apellido}${a.nombre}`.localeCompare(`${b.apellido}${b.nombre}`));
    const vhDe = (f) => (f.valor_hora_snapshot != null ? Number(f.valor_hora_snapshot) : valorHora(f));
    const salarioDe = (f) => (f.salario_base_snapshot != null ? Number(f.salario_base_snapshot) : f.salario_base);
    const diasVacDe = (f) => Math.min(diasPeriodo, (Number(f.dias_vacacion) || 0) + (vac.sinRegistro.get(f.trabajador_id) ?? 0));
    // Solo contrato laboral tiene vacaciones (prestación de servicios no).
    const pagosVacaciones = new Map();
    if (tipoContrato === 'laboral') {
      for (const f of filas) {
        const dias = diasVacDe(f);
        const inicio = vac.inicio.get(f.trabajador_id) ?? f.primer_dia_vacacion;
        if (dias > 0 && inicio) {
          pagosVacaciones.set(f.trabajador_id, await pagoVacaciones(empresaId, f, vhDe(f), salarioDe(f) != null, inicio, dias));
        }
      }
    }

    let totalGeneral = 0;
    let totalNetoGeneral = 0;
    const lineas = filas.map((f) => {
      const desglose = {
        horas_ordinarias: Number(f.horas_ordinarias) || 0,
        horas_extra_diurnas: Number(f.horas_extra_diurnas) || 0,
        horas_extra_nocturnas: Number(f.horas_extra_nocturnas) || 0,
        horas_nocturnas: Number(f.horas_nocturnas) || 0,
        horas_festivo: Number(f.horas_festivo) || 0,
      };
      const vh = vhDe(f);
      // Si el período ya cerró, usa el salario congelado (igual que vh arriba)
      // — un cambio de sueldo posterior no debe recalcular períodos pasados.
      const salarioBase = salarioDe(f);
      const desglosePago = desglosarPagoNomina(desglose, vh, periodo.fecha_fin, {
        salarioFijo: salarioBase != null,
      });

      // Asalariado (salario_base): el sueldo fijo se paga íntegro, prorrateado
      // por días del período — no depende de horas_ordinarias registradas.
      // Por tarifa_hora: sigue siendo horas_ordinarias × valor_hora.
      const pagoOrdinario = redondear(calcularSalarioBasePeriodo({
        tarifaHora: f.tarifa_hora,
        salarioBase,
        horasOrdinarias: desglose.horas_ordinarias,
        valorHoraTrabajador: vh,
        diasPeriodo,
      }));
      const pagoNocturno      = redondear(desglosePago.pago_nocturno);
      const pagoExtraDiurno   = redondear(desglosePago.pago_extra_diurno);
      const pagoExtraNocturno = redondear(desglosePago.pago_extra_nocturno);
      const pagoFestivo       = redondear(desglosePago.pago_festivo);
      // Entra en el total: las vacaciones disfrutadas cotizan salud y pensión.
      const pagoVacacionesLinea = redondear(pagosVacaciones.get(f.trabajador_id) ?? 0);
      const total = redondear(pagoOrdinario + pagoNocturno + pagoExtraDiurno + pagoExtraNocturno + pagoFestivo + pagoVacacionesLinea);

      // Descuentos de ley: solo si la empresa contrata por nómina laboral.
      // Prestación de servicios se autoliquida — no calculamos ese descuento aquí.
      const deducciones = tipoContrato === 'laboral'
        ? calcularDeducciones(total, periodo.fecha_fin)
        : { salud: 0, pension: 0, total: 0, neto: total };

      const otrosDescuentos = descuentosPorTrabajador.get(f.trabajador_id) ?? [];
      const otrosDescuentosTotal = redondear(otrosDescuentos.reduce((s, d) => s + d.monto, 0));
      const sueldo = redondear(deducciones.neto - otrosDescuentosTotal);

      // Auxilio de transporte: solo contrato laboral, no es IBC (no lleva descuentos).
      // No se paga los días de ausencia/incapacidad/licencia/vacación — no hubo desplazamiento al trabajo.
      const diasSinSubsidio = (Number(f.dias_sin_subsidio) || 0) + (vac.sinRegistro.get(f.trabajador_id) ?? 0);
      const diasConSubsidio = Math.max(0, diasPeriodo - diasSinSubsidio);
      const subsidioTransporte = tipoContrato === 'laboral'
        ? redondear(calcularSubsidioTransporte(vh * HORAS_MES_NOMINA, diasConSubsidio, periodo.fecha_fin))
        : 0;
      const neto = redondear(sueldo + subsidioTransporte);

      totalGeneral += total;
      totalNetoGeneral += neto;

      return {
        trabajador_id: f.trabajador_id,
        nombre: f.nombre,
        apellido: f.apellido,
        cedula: f.cedula,
        banco: f.banco,
        tipo_cuenta: f.tipo_cuenta,
        numero_cuenta: f.numero_cuenta,
        dias_registrados: f.dias_registrados,
        ...desglose,
        valor_hora: redondear(vh),
        // Para que el frontend pueda mostrar la fórmula real de pago_ordinario:
        // asalariado → salario_base ÷ 30 × dias_periodo; tarifa_hora → null,
        // la fórmula es horas_ordinarias × valor_hora (ver calcularSalarioBasePeriodo).
        salario_base: salarioBase ?? null,
        dias_periodo: diasPeriodo,
        pago_ordinario: pagoOrdinario,
        pago_nocturno: pagoNocturno,
        pago_extra_diurno: pagoExtraDiurno,
        pago_extra_nocturno: pagoExtraNocturno,
        pago_festivo: pagoFestivo,
        dias_vacaciones: diasVacDe(f),
        pago_vacaciones: pagoVacacionesLinea,
        recargo_festivo: desglosePago.recargo_festivo,
        recargo_nocturno: desglosePago.recargo_nocturno,
        total,
        descuento_salud: redondear(deducciones.salud),
        descuento_pension: redondear(deducciones.pension),
        otros_descuentos: otrosDescuentos,
        otros_descuentos_total: otrosDescuentosTotal,
        sueldo,
        subsidio_transporte: subsidioTransporte,
        neto,
      };
    });

    return {
      periodo,
      tipo_contrato: tipoContrato,
      recargos_automaticos: sumarNocturnasFestivo,
      lineas,
      totales: {
        trabajadores: lineas.length,
        total_general: redondear(totalGeneral),
        total_neto_general: redondear(totalNetoGeneral),
      },
    };
  },

  /**
   * Registros diarios del período con su ubicación de entrada/salida ya
   * resuelta a un nombre legible (para el Excel exportable). Ordenados por
   * trabajador y fecha, a diferencia de RegistrosModel.listar (fecha DESC).
   */
  async marcajesConUbicacion(empresaId, periodoId) {
    const [{ data: registros }, puntos] = await Promise.all([
      RegistrosModel.listar(empresaId, { periodoId, limit: 5000, offset: 0 }),
      PuntosMarcajeModel.listar(empresaId),
    ]);
    const puntosPorId = new Map(puntos.map((p) => [p.id, p]));

    const conUbicacion = await Promise.all(registros.map(async (r) => ({
      ...r,
      ubicacion_entrada: await nombrarUbicacion(r.latitud_entrada, r.longitud_entrada, r, puntosPorId, puntos),
      ubicacion_salida: await nombrarUbicacion(r.latitud_salida, r.longitud_salida, r, puntosPorId, puntos),
    })));

    return conUbicacion.sort((a, b) =>
      `${a.trabajador_apellido}${a.trabajador_nombre}${a.fecha}`
        .localeCompare(`${b.trabajador_apellido}${b.trabajador_nombre}${b.fecha}`)
    );
  },
};

module.exports = LiquidacionService;
// El reporte de costos (reportes.service.js) usa el mismo cálculo para no divergir.
module.exports.pagoVacaciones = pagoVacaciones;
module.exports.vacacionesEnRango = vacacionesEnRango;
