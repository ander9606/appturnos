'use strict';

const { SmmlvModel } = require('./smmlv.model');
const { enviarEmail } = require('../../utils/mailer');
const { plantillaCorreo, esc, tablaDatos } = require('../../utils/plantillaCorreo');
const { HORAS_MES_NOMINA, SUBSIDIO_TRANSPORTE_TOPE_SMMLV } = require('../../config/constants');
const logger = require('../../utils/logger');

const INTERVALO_MS = 5 * 60 * 1000; // refresca el caché y revisa avisos pendientes cada 5 min
const MAX_LISTADOS = 15;            // trabajadores nombrados en el correo; el resto va como "y N más"

const cop = (n) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(n);
const fechaLarga = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' });

/**
 * Correo para los administradores de una empresa con todo lo que cambia. Las empresas de prestación de
 * servicios no tienen descuentos de ley ni auxilio, pero el mínimo diario sí les aplica a los contratos diarios.
 * @param {{ nombre: string, tipo_contrato: string }} empresa
 * @param {{ desde: string, smmlv: number, auxilio: number }} v
 * @param {{ nombre: string, apellido: string, mensual: number }[]} bajoMinimo
 */
function correoSmmlv(empresa, v, bajoMinimo) {
  const laboral = empresa.tipo_contrato === 'laboral';
  const minimoDiario = Math.ceil(v.smmlv / 30);
  const filas = [
    ['Rige desde', fechaLarga(v.desde)],
    ['Salario mínimo mensual (SMMLV)', cop(v.smmlv)],
    ['Salario mínimo diario', cop(minimoDiario)],
    ...(laboral ? [
      ['Valor de la hora mínima', cop(v.smmlv / HORAS_MES_NOMINA)],
      ['Auxilio de transporte', `${cop(v.auxilio)} al mes`],
      ['Auxilio: aplica hasta', `${cop(v.smmlv * SUBSIDIO_TRANSPORTE_TOPE_SMMLV)} (${SUBSIDIO_TRANSPORTE_TOPE_SMMLV} SMMLV)`],
      ['Aporte extra a pensión', `desde ${cop(v.smmlv * 4)} (4 SMMLV)`],
    ] : []),
  ];

  const efecto = laboral
    ? 'Desde esa fecha Zaturno liquida con estos valores el auxilio de transporte, los descuentos de ley y el fondo de solidaridad. ' +
      'Los períodos anteriores se mantienen con los valores que regían entonces.'
    : `Desde esa fecha Zaturno exige que la tarifa diaria de los contratos sea de al menos ${cop(minimoDiario)}. ` +
      'Los períodos anteriores se mantienen con los valores que regían entonces.';

  let listado = '';
  if (laboral && bajoMinimo.length > 0) {
    const items = bajoMinimo.slice(0, MAX_LISTADOS)
      .map((t) => `<li>${esc(`${t.nombre} ${t.apellido}`.trim())}: ${esc(cop(t.mensual))} al mes</li>`).join('');
    const resto = bajoMinimo.length - MAX_LISTADOS;
    listado = `<p><strong>Trabajadores con pago mensual por debajo del nuevo mínimo (${bajoMinimo.length}):</strong></p>` +
      `<ul style="margin:0 0 12px;padding-left:20px">${items}${resto > 0 ? `<li>y ${resto} más</li>` : ''}</ul>` +
      '<p>Zaturno no cambia sueldos por su cuenta: revisa sus salarios o tarifas antes de la próxima liquidación.</p>';
  }

  return plantillaCorreo({
    titulo: 'Nuevo salario mínimo',
    cuerpo: `<p>Se actualizó el salario mínimo en Zaturno para <strong>${esc(empresa.nombre)}</strong>.</p>` +
      tablaDatos(filas) + `<p>${esc(efecto)}</p>` + listado,
    nota: 'Las reglas de cálculo de pagos completas están en Configuración → Mi plan.',
  });
}

/** Manda el aviso de cada vigencia pendiente a los admin_empresa de todas las empresas activas y la marca como avisada. */
async function procesarAvisos() {
  const pendientes = await SmmlvModel.pendientesDeAviso();
  if (pendientes.length === 0) return;
  const empresas = await SmmlvModel.empresasConAdmins();

  for (const v of pendientes) {
    let enviados = 0;
    for (const emp of empresas) {
      if (emp.admins.length === 0) continue;
      try {
        const bajo = emp.tipo_contrato === 'laboral' ? await SmmlvModel.trabajadoresBajoMinimo(emp.id, v.smmlv) : [];
        const html = correoSmmlv(emp, v, bajo);
        for (const a of emp.admins) {
          try {
            await enviarEmail({ to: a.email, subject: `Nuevo salario mínimo: ${cop(v.smmlv)}`, html });
            enviados += 1;
          } catch (err) {
            logger.error(`[smmlv-worker] no se pudo enviar a ${a.email} (empresa ${emp.id}): ${err.message}`);
          }
        }
      } catch (err) {
        logger.error(`[smmlv-worker] error empresa ${emp.id}: ${err.message}`);
      }
    }
    // ponytail: se marca avisada aunque algún correo falle (queda en el log) — evita reenviar a quien ya lo recibió;
    // upgrade path: tabla de envíos por destinatario con reintento.
    await SmmlvModel.marcarAvisado(v.id);
    logger.info(`[smmlv-worker] vigencia ${v.desde}: ${enviados} correo(s) enviado(s)`);
  }
}

let _corriendo = false;
/** Refresca el caché de vigencias y despacha los avisos. Sin solaparse consigo mismo. */
async function ciclo() {
  if (_corriendo) return;
  _corriendo = true;
  try {
    await SmmlvModel.cargarCache();
    await procesarAvisos();
  } catch (err) {
    logger.error(`[smmlv-worker] ${err.message}`);
  } finally {
    _corriendo = false;
  }
}

function iniciarWorker() {
  ciclo();
  const timer = setInterval(ciclo, INTERVALO_MS);
  timer.unref();
  logger.info('[smmlv-worker] iniciado (cada 5 min)');
  return timer;
}

module.exports = { iniciarWorker, correoSmmlv, ciclo };
