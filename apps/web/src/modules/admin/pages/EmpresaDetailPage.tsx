import { SkeletonDetail } from '@/shared/components/Skeleton';
import { useState } from 'react';
import { useParams, useNavigate } from 'react-router';
import { ArrowLeft, Building2, Users, Briefcase, Calendar, DollarSign, ToggleLeft, ToggleRight, Copy, Check, CreditCard, Zap } from 'lucide-react';
import { useEmpresa, useActualizarEmpresa, useCambiarEstadoEmpresa, useGestionarSuscripcion, useGenerarLinkPago, usePlanes, useWompiEventos } from '../hooks/useAdmin';
import { adminApi } from '../api/adminApi';
import { ErrorState } from '@/shared/components/ErrorState';
import { ConfirmModal } from '@/shared/components/ConfirmModal';
import { useConfirm } from '@/shared/hooks/useConfirm';
import { fmtCOP } from '@/shared/lib/format';
import { precioPlan, type Plan, type OrigenSuscripcion, type PlanConfig, type WompiEvento } from '../types';

const PLAN_BADGE: Record<Plan, string> = {
  basico: 'bg-muted text-muted-foreground',
  profesional: 'bg-primary-100 text-primary-600',
  empresarial: 'bg-warning-light text-warning',
  ilimitado: 'bg-success-light text-success',
};

const PLAN_LABEL: Record<Plan, string> = {
  basico: 'Básico',
  profesional: 'Profesional',
  empresarial: 'Empresarial',
  ilimitado: 'Ilimitado',
};

const ORIGEN_BADGE: Record<OrigenSuscripcion, string> = {
  manual:   'bg-muted text-muted-foreground',
  wompi:    'bg-primary-100 text-primary-600',
  logiq360: 'bg-success-light text-success',
};

/** "hasta 10 trabajadores" / "80 incluidos + $3.500 c/u adicional" / "sin tope". */
function describirTope(p: PlanConfig): string {
  if (p.incluidos != null) return `${p.incluidos} incluidos + ${fmtCOP(p.precio_adicional_cop ?? 0)} c/u adicional`;
  return p.max_trabajadores != null ? `hasta ${p.max_trabajadores} trabajadores` : 'sin tope';
}

// ponytail: created_at es TIMESTAMP (llega "YYYY-MM-DD HH:MM:SS", dateStrings:true en el pool) —
// el fmtDate compartido asume fechas puras y le agrega T00:00:00, rompería este formato.
function fmtDate(s: string) {
  return new Intl.DateTimeFormat('es-CO', { dateStyle: 'long' }).format(new Date(s));
}

function suscripcionActiva(vigente_hasta: string | null): boolean {
  if (vigente_hasta === null) return true;
  return new Date(vigente_hasta) >= new Date();
}

export function EmpresaDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const empresaId = Number(id);

  const { data, isLoading, isError, error, refetch } = useEmpresa(empresaId);
  const { data: planesData } = usePlanes();
  const planes = planesData?.data ?? [];
  const empresa = data?.data;

  const cambiarEstado      = useCambiarEstadoEmpresa();
  const actualizarEmpresa  = useActualizarEmpresa(empresaId);
  const gestionarSusc      = useGestionarSuscripcion(empresaId);
  const generarLink        = useGenerarLinkPago(empresaId);
  const { data: pagosData } = useWompiEventos({ empresa_id: empresaId, limit: 10 });
  const pagos: WompiEvento[] = pagosData?.data?.data ?? [];
  const [descargandoPagoId, setDescargandoPagoId] = useState<number | null>(null);
  const [descargandoActual, setDescargandoActual] = useState(false);
  const [modalidadActual, setModalidadActual] = useState<'' | '1' | '12'>('');
  const { confirmState, confirm, close } = useConfirm();

  // Link de pago
  const [linkPlan, setLinkPlan]   = useState<Plan>('basico');
  const [linkMeses, setLinkMeses] = useState(1);
  const [linkUrl, setLinkUrl]     = useState('');
  const [linkMonto, setLinkMonto] = useState<number | null>(null);
  const planLink = planes.find(p => p.codigo === linkPlan);
  const [copied, setCopied]       = useState(false);

  // Activación manual
  const [manualPlan,  setManualPlan]  = useState<Plan>('basico');
  const [manualFecha, setManualFecha] = useState('');

  if (isLoading) return <SkeletonDetail />;
  if (isError) return <ErrorState error={error} onRetry={refetch} />;
  if (!empresa)  return <p className="text-muted-foreground text-sm py-12 text-center">Empresa no encontrada</p>;

  const activo  = Boolean(empresa.activo);
  const activa  = suscripcionActiva(empresa.suscripcion_vigente_hasta);

  async function handleGenerarLink() {
    const res = await generarLink.mutateAsync({ plan: linkPlan, meses: linkMeses });
    setLinkUrl(res.data?.url ?? '');
    setLinkMonto(res.data?.monto_cop ?? null);
  }

  function handleCopiar() {
    navigator.clipboard.writeText(linkUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleDescargarCuentaCobro(pagoId: number) {
    setDescargandoPagoId(pagoId);
    try {
      const blob = await adminApi.descargarCuentaCobroWompi(pagoId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ZT-${String(pagoId).padStart(6, '0')}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setDescargandoPagoId(null);
    }
  }

  async function handleDescargarCuentaCobroActual() {
    setDescargandoActual(true);
    try {
      const blob = await adminApi.descargarCuentaCobroEmpresa(empresaId, modalidadActual ? Number(modalidadActual) as 1 | 12 : undefined);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ZT-E${empresaId}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setDescargandoActual(false);
    }
  }

  function handleActivarManual() {
    gestionarSusc.mutate({
      plan: manualPlan,
      vigente_hasta: manualFecha || null,
      origen: 'manual',
    });
  }

  return (
    <div>
      <button
        onClick={() => navigate('/admin/empresas')}
        className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground mb-4 transition-colors"
      >
        <ArrowLeft size={16} /> Volver
      </button>

      {/* Header */}
      <div className="bg-card border border-border rounded-2xl p-5 mb-6">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-primary-50 flex items-center justify-center flex-shrink-0">
              <Building2 size={22} className="text-primary-600" />
            </div>
            <div>
              <div className="flex items-center gap-2 mb-1">
                <h1 className="text-xl font-bold text-foreground">{empresa.nombre}</h1>
                <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${PLAN_BADGE[empresa.plan as Plan]}`}>
                  {PLAN_LABEL[empresa.plan as Plan]}
                </span>
                <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${activo ? 'bg-success-light text-success' : 'bg-muted text-muted-foreground'}`}>
                  {activo ? 'Activa' : 'Inactiva'}
                </span>
                {empresa.logiq360_conectado && (
                  <span
                    className="px-2 py-0.5 rounded-full text-xs font-medium bg-success-light text-success"
                    title="Integración activa con logiq360 — no paga suscripción"
                  >
                    Conectada a logiq360
                  </span>
                )}
              </div>
              <p className="text-sm text-muted-foreground font-mono">{empresa.slug}</p>
              {empresa.descripcion && <p className="text-sm text-muted-foreground mt-1">{empresa.descripcion}</p>}
            </div>
          </div>
          <button
            onClick={() => confirm({
              title: activo ? 'Desactivar empresa' : 'Activar empresa',
              detail: activo
                ? `¿Desactivar ${empresa.nombre}? Todos sus usuarios y trabajadores perderán acceso.`
                : `¿Activar ${empresa.nombre}?`,
              confirmLabel: activo ? 'Desactivar' : 'Activar',
              onConfirm: () => { cambiarEstado.mutate({ id: empresa.id, activo: !activo }); close(); },
            })}
            disabled={cambiarEstado.isPending}
            className={`flex items-center gap-2 text-sm font-medium px-4 py-2 rounded-xl border transition-colors disabled:opacity-50 ${
              activo
                ? 'border-danger/30 text-danger hover:bg-danger-light'
                : 'border-success/30 text-success hover:bg-success-light'
            }`}
          >
            {activo ? <><ToggleRight size={16} /> Desactivar</> : <><ToggleLeft size={16} /> Activar</>}
          </button>
        </div>
      </div>

      {/* Metrics */}
      <div className="grid grid-cols-4 gap-4 mb-6">
        <MetricCard icon={Briefcase} label="Trabajadores"     value={empresa.total_trabajadores} />
        <MetricCard icon={Users}     label="Usuarios gestores" value={empresa.total_usuarios} />
        <MetricCard icon={Calendar}  label="Ofertas de turno"  value={empresa.total_ofertas ?? 0} />
        <MetricCard icon={DollarSign} label="Períodos nómina"  value={empresa.total_periodos ?? 0} />
      </div>

      <div className="grid grid-cols-2 gap-6 mb-6">
        {/* Info */}
        <div className="bg-card border border-border rounded-2xl p-5">
          <h2 className="text-sm font-semibold text-foreground uppercase tracking-wide mb-4">Datos de la empresa</h2>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
            <InfoRow label="Nombre" value={empresa.nombre} />
            <InfoRow label="Slug"   value={empresa.slug} mono />
            <InfoRow label="NIT"    value={empresa.nit ?? '—'} />
            <CiudadRow
              key={empresa.ciudad ?? ''}
              ciudad={empresa.ciudad ?? ''}
              guardando={actualizarEmpresa.isPending}
              onGuardar={(ciudad) => actualizarEmpresa.mutate({ ciudad: ciudad || null })}
            />
            <InfoRow label="Plan"   value={PLAN_LABEL[empresa.plan as Plan]} />
            <InfoRow label="Alta"   value={fmtDate(empresa.created_at)} />
            <InfoRow label="Acepta postulaciones" value={empresa.acepta_postulaciones ? 'Sí' : 'No'} />
            <InfoRow label="Recargos automáticos" value={empresa.sumar_nocturnas_festivo ? 'Sí' : 'No (sin recargos)'} />
            {empresa.sumar_nocturnas_festivo && (
              <InfoRow label="Domingo habitual" value={empresa.regla_domingo_habitual === 'dos_meses' ? '2 meses seguidos trabajando domingos' : '3 o más en el mes (ley)'} />
            )}
          </dl>
        </div>

        {/* Suscripción — estado actual */}
        <div className="bg-card border border-border rounded-2xl p-5">
          <h2 className="text-sm font-semibold text-foreground uppercase tracking-wide mb-4">Suscripción</h2>
          <div className="flex items-center gap-2 mb-4">
            <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${activa ? 'bg-success-light text-success' : 'bg-danger-light text-danger'}`}>
              {activa ? 'Activa' : 'Vencida'}
            </span>
            <span className={`px-2.5 py-1 rounded-full text-xs font-medium ${ORIGEN_BADGE[empresa.suscripcion_origen ?? 'manual']}`}>
              {empresa.suscripcion_origen ?? 'manual'}
            </span>
          </div>
          {empresa.logiq360_conectado && (
            <p className="text-xs text-muted-foreground mb-3">
              Gratis por integración activa con logiq360 — no depende de "Vence" abajo.
            </p>
          )}
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm mb-0">
            <InfoRow label="Plan"  value={PLAN_LABEL[empresa.plan as Plan]} />
            <InfoRow
              label="Vence"
              value={empresa.suscripcion_vigente_hasta ? fmtDate(empresa.suscripcion_vigente_hasta) : 'Indefinido'}
            />
          </dl>
          {empresa.suscripcion_vigente_hasta && (
            <div className="mt-4 flex gap-2">
              <select
                value={modalidadActual}
                onChange={e => setModalidadActual(e.target.value as '' | '1' | '12')}
                title="Modalidad del período — vacío = autodetectar"
                className="text-xs border border-border rounded-lg px-2 bg-background text-foreground"
              >
                <option value="">Autodetectar</option>
                <option value="1">Mensual</option>
                <option value="12">Anual</option>
              </select>
              <button
                onClick={handleDescargarCuentaCobroActual}
                disabled={descargandoActual}
                className="flex-1 text-xs font-medium px-3 py-2 rounded-lg border border-border text-muted-foreground hover:border-foreground hover:text-foreground disabled:opacity-50 transition-colors"
              >
                {descargandoActual ? 'Descargando…' : 'Cuenta de cobro del plan actual'}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Pagos recientes */}
      {pagos.length > 0 && (
        <div className="bg-card border border-border rounded-2xl p-5">
          <h2 className="text-sm font-semibold text-foreground uppercase tracking-wide mb-4">Pagos recientes</h2>
          <div className="divide-y divide-border">
            {pagos.map(pago => (
              <div key={pago.id} className="flex items-center justify-between py-3 text-sm">
                <div>
                  <p className="font-medium text-foreground">
                    {pago.plan ?? '—'}
                    {pago.meses != null && (
                      <span className="text-muted-foreground font-normal">
                        {' '}· {pago.meses === 0 ? 'cambio de plan' : `${pago.meses} mes${pago.meses !== 1 ? 'es' : ''}`}
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {pago.monto_cop != null ? fmtCOP(pago.monto_cop) : '—'} · {pago.estado} · {fmtDate(pago.created_at)}
                  </p>
                </div>
                {pago.estado === 'procesado' && (
                  <button
                    onClick={() => handleDescargarCuentaCobro(pago.id)}
                    disabled={descargandoPagoId === pago.id}
                    className="text-xs font-medium px-3 py-1.5 rounded-lg border border-border text-muted-foreground hover:border-foreground hover:text-foreground disabled:opacity-50 transition-colors"
                  >
                    {descargandoPagoId === pago.id ? 'Descargando…' : 'Cuenta de cobro'}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Acciones de suscripción */}
      <div className="grid grid-cols-2 gap-6">
        {/* Generar link de pago */}
        <div className="bg-card border border-border rounded-2xl p-5">
          <div className="flex items-center gap-2 mb-4">
            <CreditCard size={16} className="text-primary-600" />
            <h2 className="text-sm font-semibold text-foreground">Generar link de pago</h2>
          </div>

          <div className="flex gap-3 mb-3">
            <div className="flex-1">
              <label className="text-xs text-muted-foreground mb-1 block">Plan</label>
              <select
                value={linkPlan}
                onChange={e => { setLinkPlan(e.target.value as Plan); setLinkUrl(''); }}
                className="w-full text-sm border border-border rounded-lg px-3 py-2 bg-background text-foreground"
              >
                {planes.map(p => (
                  <option key={p.codigo} value={p.codigo}>
                    {p.nombre} — {fmtCOP(p.precio_cop)}/mes ({describirTope(p)})
                  </option>
                ))}
              </select>
            </div>
            <div className="w-36">
              <label className="text-xs text-muted-foreground mb-1 block">Pago</label>
              <select
                value={linkMeses}
                onChange={e => { setLinkMeses(Number(e.target.value)); setLinkUrl(''); }}
                className="w-full text-sm border border-border rounded-lg px-3 py-2 bg-background text-foreground"
              >
                <option value={1}>Mensual</option>
                <option value={12}>Anual (promo)</option>
              </select>
            </div>
          </div>

          <p className="text-xs text-muted-foreground mb-3">
            {linkUrl && linkMonto != null ? 'Total cobrado' : 'Total estimado'}:{' '}
            <span className="font-semibold text-foreground">
              {fmtCOP(linkUrl && linkMonto != null
                ? linkMonto
                : planLink ? precioPlan(planLink, empresa.total_trabajadores ?? 0, linkMeses) : 0)}
            </span>
          </p>

          {linkUrl ? (
            <div className="flex flex-col gap-2">
              <div className="flex gap-2">
                <input
                  readOnly
                  value={linkUrl}
                  className="flex-1 text-xs border border-border rounded-lg px-3 py-2 bg-muted font-mono truncate"
                />
                <button
                  onClick={handleCopiar}
                  className="flex items-center gap-1.5 text-sm px-3 py-2 rounded-lg border border-border hover:bg-muted transition-colors"
                >
                  {copied ? <Check size={14} className="text-success" /> : <Copy size={14} />}
                </button>
              </div>
              <button
                onClick={() => setLinkUrl('')}
                className="text-xs text-muted-foreground hover:text-foreground self-start transition-colors"
              >
                Generar nuevo link
              </button>
            </div>
          ) : (
            <button
              onClick={handleGenerarLink}
              disabled={generarLink.isPending}
              className="w-full text-sm font-medium px-4 py-2 rounded-xl bg-primary-600 text-white hover:bg-primary-700 disabled:opacity-50 transition-colors"
            >
              {generarLink.isPending ? 'Generando...' : 'Generar link'}
            </button>
          )}
        </div>

        {/* Activación manual */}
        <div className="bg-card border border-border rounded-2xl p-5">
          <div className="flex items-center gap-2 mb-4">
            <Zap size={16} className="text-warning" />
            <h2 className="text-sm font-semibold text-foreground">Activar manualmente</h2>
          </div>

          <div className="flex gap-3 mb-3">
            <div className="flex-1">
              <label className="text-xs text-muted-foreground mb-1 block">Plan</label>
              <select
                value={manualPlan}
                onChange={e => setManualPlan(e.target.value as Plan)}
                className="w-full text-sm border border-border rounded-lg px-3 py-2 bg-background text-foreground"
              >
                <option value="basico">Básico</option>
                <option value="profesional">Profesional</option>
                <option value="empresarial">Empresarial</option>
                <option value="ilimitado">Ilimitado</option>
              </select>
            </div>
            <div className="flex-1">
              <label className="text-xs text-muted-foreground mb-1 block">Vence el (dejar vacío = indefinido)</label>
              <input
                type="date"
                value={manualFecha}
                onChange={e => setManualFecha(e.target.value)}
                className="w-full text-sm border border-border rounded-lg px-3 py-2 bg-background text-foreground"
              />
            </div>
          </div>

          <button
            onClick={handleActivarManual}
            disabled={gestionarSusc.isPending}
            className="w-full text-sm font-medium px-4 py-2 rounded-xl border border-warning/40 text-warning hover:bg-warning-light disabled:opacity-50 transition-colors"
          >
            {gestionarSusc.isPending ? 'Guardando...' : 'Activar suscripción'}
          </button>
        </div>
      </div>

      {confirmState && (
        <ConfirmModal
          title={confirmState.title}
          detail={confirmState.detail}
          confirmLabel={confirmState.confirmLabel ?? 'Confirmar'}
          onConfirm={confirmState.onConfirm}
          onCancel={close}
        />
      )}
    </div>
  );
}

function MetricCard({ icon: Icon, label, value }: {
  icon: React.ComponentType<{ size?: number; className?: string }>;
  label: string; value: number;
}) {
  return (
    <div className="bg-card border border-border rounded-xl p-4">
      <div className="w-8 h-8 rounded-lg bg-muted flex items-center justify-center mb-3">
        <Icon size={16} className="text-muted-foreground" />
      </div>
      <p className="text-2xl font-bold text-foreground">{value}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}

/** Ciudad editable por el super_admin: las empresas viejas no la tienen y sin ella no salen en los filtros del directorio. */
function CiudadRow({ ciudad, guardando, onGuardar }: { ciudad: string; guardando: boolean; onGuardar: (c: string) => void }) {
  const [valor, setValor] = useState(ciudad);
  const cambio = valor.trim() !== ciudad;
  return (
    <>
      <dt className="text-muted-foreground">Ciudad</dt>
      <dd className="flex gap-2">
        <input
          value={valor}
          onChange={(e) => setValor(e.target.value)}
          maxLength={100}
          placeholder="Ej. Bogotá"
          aria-label="Ciudad de la empresa"
          className="flex-1 min-w-0 text-sm border border-border rounded-lg px-2 py-1 bg-background"
        />
        {cambio && (
          <button
            onClick={() => onGuardar(valor.trim())}
            disabled={guardando}
            className="text-sm px-3 py-1 rounded-lg bg-primary-600 text-white hover:bg-primary-700 disabled:opacity-50"
          >
            {guardando ? 'Guardando…' : 'Guardar'}
          </button>
        )}
      </dd>
    </>
  );
}

function InfoRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={`font-medium text-foreground ${mono ? 'font-mono' : ''}`}>{value}</dd>
    </>
  );
}