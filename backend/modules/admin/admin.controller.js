'use strict';

const AdminService = require('./admin.service');

const AdminController = {
  // GET /api/admin/empresas
  async listarEmpresas(req, res, next) {
    try {
      const { busqueda, plan, page, limit } = req.query;
      const sumarRecargos =
        req.query.sumar_recargos === 'true' ? true
        : req.query.sumar_recargos === 'false' ? false
        : undefined;
      const activo =
        req.query.activo === 'true' ? true
        : req.query.activo === 'false' ? false
        : undefined;

      const resultado = await AdminService.listarEmpresas({
        busqueda,
        activo,
        plan,
        sumarRecargos,
        page: Number(page) || 1,
        limit: Math.min(Number(limit) || 20, 100),
      });

      res.json({ success: true, data: resultado, message: 'Empresas obtenidas' });
    } catch (err) {
      next(err);
    }
  },

  // GET /api/admin/empresas/:id
  async obtenerEmpresa(req, res, next) {
    try {
      const empresa = await AdminService.obtenerEmpresa(Number(req.params.id));
      res.json({ success: true, data: empresa, message: 'Empresa obtenida' });
    } catch (err) {
      next(err);
    }
  },

  // POST /api/admin/empresas
  async crearEmpresa(req, res, next) {
    try {
      const empresa = await AdminService.crearEmpresa(req.body);
      res.status(201).json({ success: true, data: empresa, message: 'Empresa creada' });
    } catch (err) {
      next(err);
    }
  },

  // PUT /api/admin/empresas/:id
  async actualizarEmpresa(req, res, next) {
    try {
      const empresa = await AdminService.actualizarEmpresa(Number(req.params.id), req.body);
      res.json({ success: true, data: empresa, message: 'Empresa actualizada' });
    } catch (err) {
      next(err);
    }
  },

  // PATCH /api/admin/empresas/:id/estado
  async cambiarEstadoEmpresa(req, res, next) {
    try {
      const empresa = await AdminService.cambiarEstadoEmpresa(
        Number(req.params.id),
        req.body.activo
      );
      res.json({ success: true, data: empresa, message: 'Estado actualizado' });
    } catch (err) {
      next(err);
    }
  },

  // DELETE /api/admin/empresas/:id
  async eliminarEmpresa(req, res, next) {
    try {
      await AdminService.eliminarEmpresa(Number(req.params.id), req.usuario.sub);
      res.json({ success: true, data: null, message: 'Empresa eliminada' });
    } catch (err) {
      next(err);
    }
  },

  // GET /api/admin/planes
  async listarPlanes(req, res, next) {
    try {
      res.json({ success: true, data: await AdminService.listarPlanes() });
    } catch (err) {
      next(err);
    }
  },

  // GET /api/admin/smmlv
  async listarSmmlv(req, res, next) {
    try {
      res.json({ success: true, data: await AdminService.listarSmmlv() });
    } catch (err) {
      next(err);
    }
  },

  // GET /api/admin/smmlv/vista-previa
  async vistaPreviaSmmlv(req, res, next) {
    try {
      res.json({ success: true, data: await AdminService.vistaPreviaSmmlv(req.query.smmlv, req.query.auxilio) });
    } catch (err) {
      next(err);
    }
  },

  // POST /api/admin/smmlv
  async crearSmmlv(req, res, next) {
    try {
      const { desde, smmlv, auxilio } = req.body;
      const data = await AdminService.crearSmmlv({ desde, smmlv, auxilio }, req.usuario.sub);
      res.status(201).json({ success: true, data, message: 'Vigencia guardada; se avisará por correo a los administradores' });
    } catch (err) {
      next(err);
    }
  },

  // PUT /api/admin/planes/:codigo
  async actualizarPlan(req, res, next) {
    try {
      const { precio_cop, precio_anual_cop, max_trabajadores, incluidos, precio_adicional_cop } = req.body;
      const planes = await AdminService.actualizarPlan(
        req.params.codigo,
        { precio_cop, precio_anual_cop, max_trabajadores, incluidos, precio_adicional_cop },
        req.usuario.sub
      );
      res.json({ success: true, data: planes, message: 'Plan actualizado' });
    } catch (err) {
      next(err);
    }
  },

  // POST /api/admin/empresas/:id/link-pago
  async generarLinkPago(req, res, next) {
    try {
      const resultado = await AdminService.generarLinkPago(
        Number(req.params.id),
        req.body
      );
      res.json({ success: true, data: resultado, message: 'Link de pago generado' });
    } catch (err) {
      next(err);
    }
  },

  // PATCH /api/admin/empresas/:id/suscripcion
  async gestionarSuscripcion(req, res, next) {
    try {
      const empresa = await AdminService.gestionarSuscripcion(
        Number(req.params.id),
        req.body
      );
      res.json({ success: true, data: empresa, message: 'Suscripción actualizada' });
    } catch (err) {
      next(err);
    }
  },

  // GET /api/admin/wompi-eventos
  async listarWompiEventos(req, res, next) {
    try {
      const { estado, empresa_id, page, limit } = req.query;
      const resultado = await AdminService.listarWompiEventos({
        estado: estado || undefined,
        empresaId: empresa_id ? Number(empresa_id) : undefined,
        page: Number(page) || 1,
        limit: Math.min(Number(limit) || 30, 100),
      });
      res.json({ success: true, data: resultado });
    } catch (err) { next(err); }
  },

  // POST /api/admin/wompi-eventos/:id/reintentar
  async reintentarWompiEvento(req, res, next) {
    try {
      const resultado = await AdminService.reintentarWompiEvento(Number(req.params.id));
      res.json({ success: true, data: resultado, message: 'Evento reintentado con éxito' });
    } catch (err) { next(err); }
  },

  // GET /api/admin/wompi-eventos/:id/cuenta-cobro
  async descargarCuentaCobroWompi(req, res, next) {
    try {
      const { pdf, numero } = await AdminService.generarCuentaCobroWompi(Number(req.params.id));
      res.set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${numero}.pdf"`,
      });
      res.send(pdf);
    } catch (err) { next(err); }
  },

  // GET /api/admin/empresas/:id/cuenta-cobro
  async descargarCuentaCobroEmpresa(req, res, next) {
    try {
      const { meses } = req.query;
      const { pdf, numero } = await AdminService.generarCuentaCobroActual(Number(req.params.id), {
        meses: meses ? Number(meses) : undefined,
      });
      res.set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${numero}.pdf"`,
      });
      res.send(pdf);
    } catch (err) { next(err); }
  },

  // GET /api/admin/reportes/global
  async reportesGlobales(req, res, next) {
    try {
      const reportes = await AdminService.obtenerReportesGlobales();
      res.json({ success: true, data: reportes, message: 'Reportes globales obtenidos' });
    } catch (err) {
      next(err);
    }
  },
};

module.exports = AdminController;
