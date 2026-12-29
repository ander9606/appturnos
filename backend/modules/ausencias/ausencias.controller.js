'use strict';

const AusenciasService = require('./ausencias.service');
const AusenciasModel = require('./ausencias.model');

async function listar(req, res) {
  const page  = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, parseInt(req.query.limit, 10) || 20);
  const [{ data, total }, sabadoHabil] = await Promise.all([
    AusenciasService.listar(req.empresa_id, req.usuario, { estado: req.query.estado || undefined, page, limit }),
    AusenciasModel.sabadoHabil(req.empresa_id),
  ]);
  // sabado_habil: para contar días hábiles de vacaciones según la jornada de la empresa.
  res.json({ success: true, data: { data, pagination: { page, limit, total }, sabado_habil: sabadoHabil } });
}

async function crear(req, res) {
  const data = await AusenciasService.crear(req.empresa_id, req.usuario, req.body);
  res.status(201).json({ success: true, data, message: 'Solicitud de ausencia creada' });
}

async function actualizarEstado(req, res) {
  const data = await AusenciasService.actualizarEstado(
    req.empresa_id, Number(req.params.id), req.body.estado, req.usuario.sub
  );
  res.json({ success: true, data, message: `Ausencia ${req.body.estado}` });
}

async function acortar(req, res) {
  const data = await AusenciasService.acortar(req.empresa_id, Number(req.params.id), req.body.fecha_fin);
  res.json({ success: true, data, message: 'Ausencia acortada' });
}

async function anular(req, res) {
  const data = await AusenciasService.anular(req.empresa_id, Number(req.params.id));
  res.json({ success: true, data, message: 'Ausencia anulada' });
}

async function contarPendientes(req, res) {
  const total = await AusenciasService.contarPendientes(req.empresa_id);
  res.json({ success: true, data: { total } });
}

module.exports = { listar, crear, actualizarEstado, acortar, anular, contarPendientes };