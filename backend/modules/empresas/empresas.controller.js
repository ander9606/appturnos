'use strict';

const path = require('path');
const EmpresasService = require('./empresas.service');

const REGLAS_PAGO_PDF = path.join(__dirname, '..', '..', 'documentos', 'reglas-calculo-pagos.pdf');

async function directorio(req, res) {
  const { busqueda, ciudad, page = 1, limit = 20 } = req.query;
  const data = await EmpresasService.directorio({
    busqueda,
    ciudad,
    page: Number(page),
    limit: Math.min(Number(limit), 50),
  });
  res.json({ success: true, data, message: 'Directorio de empresas' });
}

async function detalle(req, res) {
  const data = await EmpresasService.detalle(Number(req.params.id));
  res.json({ success: true, data, message: 'Detalle de empresa' });
}

async function miEmpresa(req, res) {
  const data = await EmpresasService.miEmpresa(req.empresa_id);
  res.json({ success: true, data, message: 'Mi empresa' });
}

async function reprocesarRecargos(req, res) {
  const data = await EmpresasService.reprocesarRecargos(req.empresa_id, req.usuario);
  res.json({ success: true, data, message: `${data.registros_actualizados} registros recalculados` });
}

async function actualizarMiEmpresa(req, res) {
  const {
    nombre, nit, representante_nombre, representante_cedula, firma_representante_b64, ciudad,
    descripcion, actividad, logo_url,
    telefono, email_empresa, direccion, acepta_postulaciones, tipo_liquidacion, tipo_contrato,
    sumar_nocturnas_festivo, regla_domingo_habitual, vacaciones_sabado_habil, usa_grupos_turno, etiqueta_grupo,
  } = req.body;
  const datos = {};
  if (nombre               !== undefined) datos.nombre               = nombre;
  if (nit                  !== undefined) datos.nit                  = nit;
  if (representante_nombre !== undefined) datos.representante_nombre = representante_nombre;
  if (representante_cedula !== undefined) datos.representante_cedula = representante_cedula;
  if (firma_representante_b64 !== undefined) datos.firma_representante_b64 = firma_representante_b64;
  if (ciudad               !== undefined) datos.ciudad               = ciudad;
  if (descripcion          !== undefined) datos.descripcion          = descripcion;
  if (actividad            !== undefined) datos.actividad            = actividad;
  if (logo_url             !== undefined) datos.logo_url             = logo_url;
  if (telefono             !== undefined) datos.telefono             = telefono;
  if (email_empresa        !== undefined) datos.email_empresa        = email_empresa;
  if (direccion            !== undefined) datos.direccion            = direccion;
  if (acepta_postulaciones !== undefined) datos.acepta_postulaciones = acepta_postulaciones ? 1 : 0;
  if (tipo_liquidacion     !== undefined) datos.tipo_liquidacion     = tipo_liquidacion;
  if (tipo_contrato        !== undefined) datos.tipo_contrato        = tipo_contrato;
  // El web manda '1'/'0' (form de strings): '0' es truthy, por eso se compara explícito.
  if (sumar_nocturnas_festivo !== undefined) datos.sumar_nocturnas_festivo = ['1', 'true', 1, true].includes(sumar_nocturnas_festivo) ? 1 : 0;
  if (regla_domingo_habitual  !== undefined) datos.regla_domingo_habitual  = regla_domingo_habitual;
  if (vacaciones_sabado_habil !== undefined) datos.vacaciones_sabado_habil = ['1', 'true', 1, true].includes(vacaciones_sabado_habil) ? 1 : 0;
  if (usa_grupos_turno        !== undefined) datos.usa_grupos_turno        = ['1', 'true', 1, true].includes(usa_grupos_turno) ? 1 : 0;
  // Vacío o null = volver al nombre por defecto ("Grupo").
  if (etiqueta_grupo          !== undefined) datos.etiqueta_grupo          = etiqueta_grupo || null;

  const data = await EmpresasService.actualizarMiEmpresa(req.empresa_id, datos, {
    usuario_id: req.usuario.sub,
    usuario_nombre: req.usuario.nombre,
    usuario_rol: req.usuario.rol,
    ip: req.ip,
  });
  res.json({ success: true, data, message: 'Empresa actualizada' });
}

async function historialFirma(req, res) {
  const data = await EmpresasService.historialFirma(req.empresa_id);
  res.json({ success: true, data });
}

async function generarLinkPago(req, res) {
  const { meses, plan } = req.body;
  const data = await EmpresasService.generarLinkPago(req.empresa_id, { meses, plan });
  res.json({ success: true, data, message: 'Link de pago generado' });
}

async function opcionesGruposTurno(req, res) {
  const data = await EmpresasService.opcionesGruposTurno(req.empresa_id);
  res.json({ success: true, data, message: 'Opciones de grupos de turnos' });
}

async function obtenerSuscripcion(req, res) {
  const data = await EmpresasService.estadoSuscripcion(req.empresa_id);
  res.json({ success: true, data });
}

async function cancelarSuscripcion(req, res) {
  await EmpresasService.cancelarSuscripcion(req.empresa_id);
  res.json({ success: true, data: null, message: 'Dejamos de renovar tu plan. Tu acceso sigue activo hasta que termine el período ya pagado.' });
}

async function reactivarSuscripcion(req, res) {
  await EmpresasService.reactivarSuscripcion(req.empresa_id);
  res.json({ success: true, data: null, message: 'Tu plan volverá a renovarse normalmente' });
}

/**
 * Descarga el PDF de reglas de cálculo de pagos — solo admin_empresa (ver
 * routes). Documento estático generado con
 * backend/scripts/generar-pdf-reglas.js a partir de
 * docs/REGLAS-CALCULO-PAGOS.md; no depende de la empresa que lo pide.
 */
function reglasPago(req, res) {
  res.sendFile(REGLAS_PAGO_PDF, {
    headers: { 'Content-Disposition': 'inline; filename="Zaturno-reglas-calculo-pagos.pdf"' },
  });
}

module.exports = {
  directorio, detalle, miEmpresa, actualizarMiEmpresa, historialFirma, reprocesarRecargos, generarLinkPago, obtenerSuscripcion,
  cancelarSuscripcion, reactivarSuscripcion, opcionesGruposTurno, reglasPago,
};
