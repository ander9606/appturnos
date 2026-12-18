'use strict';

const PDFDocument = require('pdfkit');
const { piePdfMarca } = require('./marcaPdf');
const { dibujarFirma } = require('./firmaPdf');
const logger = require('./logger');
const { lugarCorto } = require('./lugarCorto');

/**
 * `empresas.logo_url` guarda, en la misma columna MEDIUMTEXT, una imagen
 * subida como data URI ("data:image/png;base64,...") o una URL externa
 * vieja de cuando el campo solo aceptaba links (ver migración 098). Las
 * URLs externas no se descargan (SSRF: la URL la controla admin_empresa,
 * un rol de confianza baja en un backend multi-tenant) — igual que
 * firmaPdf.js, que maneja la misma columna y nunca hace fetch de red. Las
 * filas viejas con URL externa simplemente no muestran logo, igual que ya
 * pasa en cualquier otro PDF que usa esta columna.
 */
async function obtenerLogoBuffer(logoUrl) {
  if (!logoUrl) return null;
  if (/^data:image\/(png|jpe?g);base64,/.test(logoUrl)) {
    return Buffer.from(logoUrl.replace(/^data:image\/[\w+-]+;base64,/, ''), 'base64');
  }
  return null;
}

const redondear2 = (n) => Math.round(Number(n) * 100) / 100;

/**
 * Reparte los ítems de la cuenta por grupo de turnos, con el subtotal de cada uno. Devuelve null si ningún ítem
 * tiene grupo: entonces la cuenta se dibuja como siempre (lista plana), igual que para las empresas que no usan
 * grupos. Orden: cada grupo según su primer ítem (los ítems ya vienen por fecha) y «sin grupo» al final. La
 * clave es el id (el nombre es el de cuando se generó la cuenta). Los subtotales suman exactamente `valor_total`.
 */
function agruparItemsPorGrupo(items) {
  if (!items.some((i) => i.grupo_id)) return null;
  const secciones = new Map();
  for (const item of items) {
    const clave = item.grupo_id ?? null;
    if (!secciones.has(clave)) secciones.set(clave, { grupo_id: clave, nombre: clave === null ? null : (item.grupo_nombre || 'Grupo'), progreso: null, items: [], subtotal: 0 });
    const sec = secciones.get(clave);
    if (item.grupo_progreso && !sec.progreso) sec.progreso = item.grupo_progreso;
    sec.items.push(item);
    sec.subtotal = redondear2(sec.subtotal + Number(item.valor));
  }
  const lista = [...secciones.values()];
  return [...lista.filter((s) => s.grupo_id !== null), ...lista.filter((s) => s.grupo_id === null)];
}

const fechaCorta = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' });
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

/**
 * Avance del grupo en esta cuenta cuando el grupo se parte entre varios períodos: «3 de 4 turnos» y una nota de lo
 * que quedó en otras cuentas. Devuelve null si la cuenta tiene el grupo completo (o es una cuenta anterior a esta
 * función, sin datos de avance): entonces el PDF queda igual que siempre.
 */
function avanceGrupo(progreso) {
  if (!progreso || !(progreso.total > progreso.en_periodo)) return null;
  const antes = progreso.total - progreso.en_periodo - progreso.despues;
  const partes = [];
  if (antes > 0) partes.push(`${plural(antes, 'turno', 'turnos')} en cuentas anteriores`);
  if (progreso.despues > 0) {
    const desde = progreso.proxima ? ` (desde el ${fechaCorta(progreso.proxima)})` : '';
    partes.push(`${plural(progreso.despues, 'turno queda', 'turnos quedan')} para la siguiente cuenta${desde}`);
  }
  return { titulo: `${progreso.en_periodo} de ${progreso.total} turnos`, nota: partes.join(' · ') };
}

/**
 * Línea de desglose de un turno ("Base $ 80.000 + bono $ 15.000 - descuento $ 5.000 (motivo)"), o null si el
 * turno no tiene recargo, bono ni descuento. Ojo: el PDF usa la fuente estándar Helvetica (WinAnsi), que no
 * trae el signo de resta Unicode "−": salía como una comilla ("). Aquí va el guion normal.
 */
function textoDesglose(item) {
  const extra = Number(item.pago_extra || 0);
  const bono = Number(item.bono_monto || 0);
  const descuento = Number(item.descuento_monto || 0);
  if (!(extra > 0 || bono > 0 || descuento > 0)) return null;
  const partes = [`Base $ ${Number(item.valor_base).toLocaleString('es-CO')}`];
  if (extra > 0) partes.push(`recargo $ ${extra.toLocaleString('es-CO')}`);
  if (bono > 0) partes.push(`bono $ ${bono.toLocaleString('es-CO')}${item.bono_motivo ? ` (${item.bono_motivo})` : ''}`);
  let texto = partes.join(' + ');
  if (descuento > 0) texto += ` - descuento $ ${descuento.toLocaleString('es-CO')}${item.descuento_motivo ? ` (${item.descuento_motivo})` : ''}`;
  return texto;
}

/** "$ 1.234" o, si es negativo (cuenta de ajuste), "- $ 1.234". */
const cop = (n) => `${Number(n) < 0 ? '- ' : ''}$ ${Math.abs(Number(n)).toLocaleString('es-CO')}`;

/**
 * Genera el PDF de una cuenta de cobro (agregado de turnos de un período) y
 * lo escribe en `stream` (normalmente la respuesta HTTP). `cuenta` debe venir
 * con los datos de empresa, trabajador e `items` ya parseado (ver
 * CuentasCobroModel.obtenerPorId).
 */
async function generarCuentaCobroPdf(cuenta, stream) {
  const logoBuffer = await obtenerLogoBuffer(cuenta.empresa_logo_url);

  const doc = new PDFDocument({ size: 'A4', margin: 56 });
  doc.pipe(stream);

  if (logoBuffer) {
    try {
      const anchoLogo = 120;
      doc.image(logoBuffer, (doc.page.width - anchoLogo) / 2, doc.y, { fit: [anchoLogo, 60] });
      doc.y += 66;
    } catch (err) {
      // Logo corrupto o en un formato que pdfkit no decodifica (solo PNG/JPEG) — se omite.
      logger.warn(`[cuentaCobroPdf] logo de la empresa ${cuenta.empresa_id} no se pudo dibujar: ${err.message}`);
    }
  }

  doc.fontSize(16).font('Helvetica-Bold').text('CUENTA DE COBRO', { align: 'center' });
  doc.moveDown(0.3);
  doc.fontSize(10).font('Helvetica').text(`N.º ${cuenta.numero_cuenta}`, { align: 'center' });
  if (Number(cuenta.valor_total) < 0) {
    doc.fontSize(9).font('Helvetica-Oblique')
      .text('Cuenta de ajuste: descuenta lo ya cobrado de un turno dado por fallido (fuerza mayor) con una compensación menor', { align: 'center' });
  } else if (cuenta.secuencia > 1) {
    doc.fontSize(9).font('Helvetica-Oblique')
      .text('Cuenta complementaria: diferencia de valores respecto a cuentas anteriores del período', { align: 'center' });
  }
  doc.moveDown(1.2);

  const linea = (etiqueta, valor) => {
    doc
      .font('Helvetica-Bold')
      .text(`${etiqueta}: `, { continued: true })
      .font('Helvetica')
      .text(valor != null && valor !== '' ? String(valor) : '—');
  };

  doc.fontSize(11);
  linea('Señores', `${cuenta.empresa_nombre}${cuenta.empresa_nit ? ` (NIT ${cuenta.empresa_nit})` : ''}`);
  linea('Debe a', `${cuenta.trabajador_nombre} ${cuenta.trabajador_apellido}`);
  linea('Cédula', cuenta.trabajador_cedula);
  linea('Período', `${cuenta.fecha_inicio} a ${cuenta.fecha_fin}`);
  doc.moveDown(1);

  doc.font('Helvetica-Bold').fontSize(10).text('Datos bancarios para pago:');
  doc.fontSize(10);
  if (cuenta.trabajador_banco) {
    linea('Banco', cuenta.trabajador_banco);
    linea('Tipo de cuenta', cuenta.trabajador_tipo_cuenta);
    linea('N.º de cuenta', cuenta.trabajador_numero_cuenta);
  } else {
    doc.font('Helvetica-Oblique').text('El trabajador no ha registrado datos bancarios.');
  }
  doc.moveDown(1);

  doc
    .font('Helvetica-Bold')
    .fontSize(10)
    .text('Por concepto de la prestación de servicios detallada a continuación:');
  doc.moveDown(0.6);

  // Tabla manual (pdfkit no trae helper de tablas) — columnas por posición x fija.
  const col = { fecha: 56, desc: 130, horas: 380, valor: 440 };
  const dibujarEncabezado = () => {
    const y = doc.y;
    doc.font('Helvetica-Bold').fontSize(9);
    doc.text('Fecha', col.fecha, y, { width: 70 });
    doc.text('Descripción', col.desc, y, { width: 240 });
    doc.text('Horas', col.horas, y, { width: 50, align: 'right' });
    doc.text('Valor', col.valor, y, { width: 100, align: 'right' });
    doc.moveDown(0.3);
    doc.moveTo(56, doc.y).lineTo(540, doc.y).strokeColor('#94A3B8').stroke();
    doc.moveDown(0.3);
  };
  dibujarEncabezado();

  // Grupo cuyas filas se están dibujando (null fuera de un grupo o en una cuenta sin grupos): si cambia de página, la
  // página nueva lo nombra otra vez; sin eso las primeras filas quedan huérfanas, sin saber a qué grupo pertenecen.
  let grupoEnCurso = null;

  const dibujarItem = (item) => {
    if (doc.y > 700) {
      doc.addPage();
      dibujarEncabezado();
      if (grupoEnCurso) {
        doc.font('Helvetica-Bold').fontSize(9).fillColor('#0F172A')
          .text(`${grupoEnCurso} (continuación)`, col.fecha, doc.y, { width: 484 });
        doc.moveDown(0.3);
      }
      doc.font('Helvetica').fontSize(9).fillColor('#000000');
    }
    const y = doc.y;
    const descripcion = item.descripcion || '—';
    // Una descripción larga ocupa varias líneas. Se mide antes de dibujar: si no, doc.y queda al final de la última
    // celda de la fila (una sola línea) y la línea de cargo/lugar de abajo se dibuja ENCIMA del resto del título.
    const alturaDescripcion = doc.heightOfString(descripcion, { width: 240 });
    doc.text(item.fecha, col.fecha, y, { width: 70 });
    doc.text(descripcion, col.desc, y, { width: 240 });
    doc.text(Number(item.horas).toFixed(1), col.horas, y, { width: 50, align: 'right' });
    doc.text(cop(item.valor), col.valor, y, { width: 100, align: 'right' });
    doc.y = y + alturaDescripcion;
    doc.moveDown(0.3);

    // Las cuentas ya generadas guardaron la dirección completa; lugarCorto no toca lo que ya es corto.
    const meta = [item.cargo, lugarCorto(item.lugar, item.lugar_alias)].filter(Boolean).join(' · ');
    if (meta) {
      doc.font('Helvetica-Oblique').fontSize(8).fillColor('#475569')
        .text(meta, col.desc, doc.y, { width: 240 });
      doc.font('Helvetica').fontSize(9).fillColor('#000000');
    }

    const texto = textoDesglose(item);
    if (texto) {
      doc.font('Helvetica-Oblique').fontSize(8).fillColor('#B45309')
        .text(texto, col.desc, doc.y, { width: 240 });
      doc.font('Helvetica').fontSize(9).fillColor('#000000');
    }
    doc.moveDown(0.4);
  };

  doc.font('Helvetica').fontSize(9);
  const secciones = agruparItemsPorGrupo(cuenta.items);
  if (!secciones) {
    cuenta.items.forEach(dibujarItem);
  } else {
    for (const sec of secciones) {
      if (doc.y > 680) {
        doc.addPage();
        dibujarEncabezado();
      }
      const avance = avanceGrupo(sec.progreso);
      doc.font('Helvetica-Bold').fontSize(10).fillColor('#0F172A')
        .text(`${sec.nombre ?? 'Sin grupo'}${avance ? ` · ${avance.titulo}` : ''}`, col.fecha, doc.y, { width: 484 });
      if (avance?.nota) {
        doc.font('Helvetica-Oblique').fontSize(8).fillColor('#475569').text(avance.nota, col.fecha, doc.y, { width: 484 });
      }
      doc.moveDown(0.3);
      doc.font('Helvetica').fontSize(9).fillColor('#000000');
      grupoEnCurso = sec.nombre ?? 'Sin grupo';
      sec.items.forEach(dibujarItem);
      grupoEnCurso = null;
      const y = doc.y;
      doc.font('Helvetica-Bold').fontSize(9);
      doc.text(`Subtotal ${sec.nombre ?? 'sin grupo'}`, col.desc, y, { width: 300 });
      doc.text(cop(sec.subtotal), col.valor, y, { width: 100, align: 'right' });
      doc.x = col.fecha; // el texto del subtotal deja el cursor en la columna de valores
      doc.moveDown(0.8);
      doc.font('Helvetica').fontSize(9);
    }
  }

  doc.moveTo(56, doc.y).lineTo(540, doc.y).strokeColor('#94A3B8').stroke();
  doc.moveDown(0.4);
  doc.font('Helvetica-Bold').fontSize(11);
  doc.text(`Total turnos: ${cuenta.total_turnos}    Total horas: ${Number(cuenta.total_horas).toFixed(1)}`);
  doc.text(`VALOR TOTAL: ${cop(cuenta.valor_total)}`);
  doc.moveDown(1.5);

  doc
    .font('Helvetica')
    .fontSize(10)
    .text(
      'El presente documento se expide como cuenta de cobro por servicios prestados de forma ' +
        'independiente y autónoma, sin que exista relación laboral, subordinación ni prestaciones ' +
        'sociales entre las partes, de conformidad con la legislación colombiana aplicable a ' +
        'contratos de prestación de servicios. El prestador del servicio declara estar afiliado y ' +
        'al día con sus aportes al Sistema General de Seguridad Social (salud y pensión).',
      { align: 'justify' }
    );
  doc.moveDown(2);

  if (cuenta.firmado_trabajador && cuenta.firma_b64) {
    try {
      dibujarFirma(doc, cuenta.firma_b64, { width: 180, height: 80 });
    } catch {
      doc.font('Helvetica-Oblique').fontSize(9).text('(firma digital no legible)');
    }
    doc
      .font('Helvetica')
      .fontSize(9)
      .text(`Firmado digitalmente el ${cuenta.firmado_at}`);
  } else {
    doc.font('Helvetica-Oblique').fontSize(10).text('Pendiente de firma del prestador del servicio.');
  }

  doc.moveDown(0.4);
  doc.font('Helvetica-Bold').fontSize(10).text('_______________________________');
  doc
    .font('Helvetica')
    .fontSize(10)
    .text(`${cuenta.trabajador_nombre} ${cuenta.trabajador_apellido}`);
  doc.text(`C.C. ${cuenta.trabajador_cedula}`);

  piePdfMarca(doc);
  doc.end();
}

module.exports = { generarCuentaCobroPdf, obtenerLogoBuffer, agruparItemsPorGrupo, avanceGrupo, textoDesglose };
