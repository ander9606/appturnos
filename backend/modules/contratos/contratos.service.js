'use strict';

const ContratosModel = require('./contratos.model');
const IntegracionService = require('../integracion/integracion.service');
const TrabajadoresModel = require('../trabajadores/trabajadores.model');
const DescuentosTurnoModel = require('../turnos/descuentos/descuentos-turno.model');
const CuentasCobroService = require('../cuentas-cobro/cuentas-cobro.service');
const AppError = require('../../utils/AppError');
const logger = require('../../utils/logger');

/**
 * Un turno dado por fallido (fuerza mayor) ya no tiene contrato vigente: su pago es una compensación y no
 * hay nada que firmar. Si venía de un turno completado el contrato queda guardado (auditoría) pero con el
 * valor anterior, así que no se muestra, no se descarga, no se firma y no se genera de nuevo.
 */
const MENSAJE_FALLIDO = 'Este turno se dio por fallido (fuerza mayor): ya no tiene contrato, su pago es una compensación.';
function exigirNoFallido(estado) {
  if (estado === 'fallido') throw new AppError(MENSAJE_FALLIDO, 409);
}

/** Solo los descuentos aceptados van en el contrato: son los que cambian el pago pactado. */
async function adjuntarDescuentos(contrato) {
  contrato.descuentos = await DescuentosTurnoModel.listarPorAsignacion(
    contrato.empresa_id, contrato.asignacion_id, { estado: 'aceptado' }
  );
  return contrato;
}
const {
  ROLES,
  CONTRATOS_ACUMULATIVOS_LIMITE,
  CONTRATOS_ACUMULATIVOS_ALERTA,
} = require('../../config/constants');
const EmpresasModel = require('../empresas/empresas.model');
const { salarioMinimoDiarioEn } = require('../../utils/laboralUtils');

function verificarAcceso(contrato, usuario) {
  if (
    usuario.rol === ROLES.TRABAJADOR_TURNOS &&
    contrato.trabajador_usuario_id !== usuario.sub
  ) {
    throw new AppError('No tienes acceso a este contrato', 403);
  }
}

/**
 * trabajador_firma_guardada es un atajo reutilizable para firmar sin
 * redibujar (ver TrabajadoresModel.guardarFirma) — solo le sirve, y solo
 * debe vérselo, al propio trabajador. Un gestor viendo el contrato de otra
 * persona no necesita ese dato y no debe recibirlo en la respuesta.
 */
function limpiarCamposSensibles(contrato, usuario) {
  if (contrato.trabajador_usuario_id !== usuario.sub) {
    contrato.trabajador_firma_guardada = null;
  }
  return contrato;
}

function validarSalarioMinimo(valorDia, fecha) {
  const minimo = salarioMinimoDiarioEn(fecha);
  if (valorDia < minimo) {
    throw new AppError(
      `El salario diario debe ser mínimo $${minimo.toLocaleString('es-CO')}. ` +
      `Propuesto: $${valorDia.toLocaleString('es-CO')}`,
      400
    );
  }
  return true;
}

const ContratosService = {
  async listarMisContratos(empresaId, usuario) {
    // Agrega a través de todas las empresas activas del usuario — un
    // trabajador_turnos marketplace puede tener fila de trabajador en más de
    // una, y resolver "la" empresa antes de consultar escondía las demás.
    return ContratosModel.listarPorUsuario(usuario.sub);
  },

  async generarSiNoExiste(empresaId, asignacionId, usuario) {
    // empresaId puede ser null (TRABAJADOR_TURNOS multi-empresa) — el modelo
    // ya soporta buscar sin acotar por empresa cuando es null.
    let contrato = await ContratosModel.obtenerPorAsignacion(empresaId, asignacionId);
    if (contrato) {
      exigirNoFallido(contrato.asignacion_estado);
      verificarAcceso(contrato, usuario);
      return limpiarCamposSensibles(contrato, usuario);
    }

    // Si no existe, obtener asignación con detalles (trae su propio empresa_id
    // real — no hay que adivinarlo resolviendo un trabajador de antemano).
    const AsignacionesModel = require('../turnos/asignaciones/asignaciones.model');
    const asignacion = await AsignacionesModel.obtenerConDetalles(empresaId, asignacionId);
    if (!asignacion) throw new AppError('Asignación no encontrada', 404);
    exigirNoFallido(asignacion.estado);

    if (usuario.rol === ROLES.TRABAJADOR_TURNOS && asignacion.usuario_id !== usuario.sub) {
      throw new AppError('No tienes permiso para generar este contrato', 403);
    }

    contrato = await ContratosService.generarParaAsignacion(asignacion.empresa_id, asignacionId);
    verificarAcceso(contrato, usuario);
    return limpiarCamposSensibles(contrato, usuario);
  },

  /**
   * Crea el contrato diario de una asignación si aún no existe. A diferencia
   * de generarSiNoExiste, no requiere un `usuario` que la solicite: la usan
   * los flujos internos (marcarEgreso, corregir, cierre masivo) que completan
   * una asignación sin que el trabajador haya abierto antes el detalle del
   * turno — sin esto, el contrato nunca se creaba y el turno no aparecía en
   * "sin firmar" pese a estar completado.
   */
  async generarParaAsignacion(empresaId, asignacionId) {
    let contrato = await ContratosModel.obtenerPorAsignacion(empresaId, asignacionId);
    if (contrato) return contrato;

    const AsignacionesModel = require('../turnos/asignaciones/asignaciones.model');
    const asignacion = await AsignacionesModel.obtenerConDetalles(empresaId, asignacionId);
    if (!asignacion) throw new AppError('Asignación no encontrada', 404);
    exigirNoFallido(asignacion.estado);

    // Validar salario mínimo
    validarSalarioMinimo(asignacion.tarifa_dia, asignacion.oferta_fecha);

    // Obtener tipo de contrato de la empresa (guarda 'laboral'/'prestacion_servicios'
    // en minúscula; contratos_diarios.tipo_contrato espera 'LABORAL'/'PRESTACION_SERVICIOS')
    const tipoContratoEmpresa = await EmpresasModel.obtenerTipoContrato(empresaId);
    const tipoContrato = tipoContratoEmpresa.toUpperCase();

    // Auditoría: verificar acumulación de contratos
    const cantidadContratos = await ContratosModel.contarPorTrabajadorUltimo12Meses(empresaId, asignacion.trabajador_id);

    let estadoAcumulacion = 'normal';
    let accionAuditoria = 'generacion_permitida';

    if (cantidadContratos >= CONTRATOS_ACUMULATIVOS_LIMITE) {
      // Bloquear generación si ya alcanzó el límite
      await ContratosModel.registrarAuditoria(empresaId, asignacion.trabajador_id, cantidadContratos, 'bloqueado', 'generacion_bloqueada');
      throw new AppError(
        `Este trabajador ha excedido el límite de ${CONTRATOS_ACUMULATIVOS_LIMITE} contratos en 12 meses. ` +
        `Se recomienda cambiar a contrato laboral indefinido para cumplir con ley colombiana.`,
        409
      );
    } else if (cantidadContratos >= CONTRATOS_ACUMULATIVOS_ALERTA) {
      estadoAcumulacion = 'alerta_50';
      accionAuditoria = 'advertencia_mostrada';
    }

    // Registrar auditoría
    await ContratosModel.registrarAuditoria(empresaId, asignacion.trabajador_id, cantidadContratos, estadoAcumulacion, accionAuditoria);

    // Crear contrato con datos de la asignación
    const anio = asignacion.oferta_fecha.split('-')[0];
    const contratoId = await ContratosModel.crear(empresaId, {
      asignacionId,
      anio,
      fecha: asignacion.oferta_fecha,
      descripcionLabor: `${asignacion.cargo_nombre} - ${asignacion.oferta_titulo}`,
      valorDia: asignacion.tarifa_dia,
      tipoContrato,
      salarioMinimoValidado: true,
    });

    return ContratosModel.obtenerPorId(empresaId, contratoId);
  },

  async obtenerPorAsignacion(empresaId, asignacionId, usuario) {
    // empresaId puede ser null (TRABAJADOR_TURNOS multi-empresa) — el modelo
    // ya soporta buscar sin acotar por empresa cuando es null.
    const contrato = await ContratosModel.obtenerPorAsignacion(empresaId, asignacionId);
    if (!contrato) throw new AppError('Contrato no encontrado', 404);
    exigirNoFallido(contrato.asignacion_estado);
    verificarAcceso(contrato, usuario);
    limpiarCamposSensibles(contrato, usuario);
    return adjuntarDescuentos(contrato);
  },

  async obtener(empresaId, id, usuario) {
    const contrato = await ContratosModel.obtenerPorId(empresaId, id);
    if (!contrato) throw new AppError('Contrato no encontrado', 404);
    exigirNoFallido(contrato.asignacion_estado);
    verificarAcceso(contrato, usuario);
    limpiarCamposSensibles(contrato, usuario);
    return adjuntarDescuentos(contrato);
  },

  async firmar(empresaId, id, usuario, firmaB64) {
    const contrato = await ContratosModel.obtenerPorId(empresaId, id);
    if (!contrato) throw new AppError('Contrato no encontrado', 404);

    if (contrato.trabajador_usuario_id !== usuario.sub) {
      throw new AppError('Solo el trabajador del contrato puede firmarlo', 403);
    }
    exigirNoFallido(contrato.asignacion_estado);
    if (contrato.firmado_trabajador) {
      throw new AppError('El contrato ya está firmado', 409);
    }
    // Empresa real del contrato (nunca adivinada) — necesaria para firmar()
    // y emitir() aunque el caller (TRABAJADOR_TURNOS) haya llegado con null.
    const realEmpresaId = contrato.empresa_id;
    await ContratosModel.firmar(realEmpresaId, id, firmaB64);
    // Guarda la firma como atajo reutilizable para el próximo contrato (best-effort).
    await TrabajadoresModel.guardarFirma(contrato.trabajador_id, firmaB64).catch(() => null);
    await IntegracionService.emitir(realEmpresaId, 'contrato.completado', {
      contrato_id: id,
      asignacion_id: contrato.asignacion_id,
      numero_contrato: contrato.numero_contrato,
    });
    // Si el período del turno ya cerró, su cuenta de cobro se pone al día con esta firma
    // (best-effort: la firma del contrato ya quedó guardada, esto no debe tumbarla).
    await CuentasCobroService.actualizarPorTurnoFirmado(
      realEmpresaId, contrato.asignacion_id, contrato.trabajador_id
    ).catch((err) => logger.error(`[contratos] no se pudo actualizar la cuenta de cobro (contrato ${id}):`, err.message));
    return ContratosModel.obtenerPorId(realEmpresaId, id);
  },

  async listarSinFirmar(empresaId, usuario) {
    // Agrega a través de todas las empresas activas del usuario (ver
    // listarMisContratos) — este es el bug reportado: un trabajador con
    // turnos en 2 empresas solo veía los de la que se resolvía por casualidad.
    return ContratosModel.listarSinFirmarPorUsuario(usuario.sub);
  },
};

module.exports = ContratosService;
