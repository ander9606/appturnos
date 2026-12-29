import { useMemo, useState } from 'react';
import { useParams, useNavigate } from 'react-router';
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  usePeriodos, useRegistros, useRegistrosRango, useLiquidacion, useDescuentosPeriodo, useCompensatorios,
} from '../hooks/useNomina';
import type { EstadoPeriodo, Registro, DescuentoNomina, DescansoCompensatorio } from '../types';
import { ErrorState } from '@/shared/components/ErrorState';
import { fmtPeriodo } from '@/shared/lib/format';
import { tramoSemanaPrevia, horasDeRegistro } from '../utils';
import { PendientesCompensatoriosBanner } from '../components/PendientesCompensatoriosBanner';
import { RegistrosTab } from '../components/RegistrosTab';
import { LiquidacionTab } from '../components/LiquidacionTab';
import { PeriodoPasos } from '../components/PeriodoPasos';
import { ConfirmarAccionPeriodo, type AccionPeriodo } from '../components/ConfirmarAccionPeriodo';
import { puedeGestionarNomina, esAdminEmpresa } from '../permisos';
import { CorregirModal } from '../components/CorregirModal';
import { CrearRegistroModal } from '../components/CrearRegistroModal';
import { DescuentoModal } from '../components/DescuentoModal';
import { AsignarCompensatorioModal, ReasignarCompensatorioModal } from '../components/CompensatorioAsignarModals';
import { EmptyState } from '@/shared/components/EmptyState';

export function PeriodoDetailPage() {
  const { id } = useParams<{ id: string }>();
  const periodoId = Number(id);
  const navigate = useNavigate();
  const [tab, setTab] = useState<'liquidacion' | 'registros'>('liquidacion');
  const [corrigiendoId, setCorrigiendoId] = useState<number | null>(null);
  const [crearPara, setCrearPara] = useState<{ id: number; nombre: string } | undefined>(undefined);
  const [showCrear, setShowCrear] = useState(false);
  const [descuentoTrabajador, setDescuentoTrabajador] = useState<{ id: number; nombre: string } | null>(null);
  const [reasignando, setReasignando] = useState<DescansoCompensatorio | null>(null);
  const [asignando, setAsignando] = useState<DescansoCompensatorio | null>(null);
  const [accion, setAccion] = useState<AccionPeriodo | null>(null);

  const { data: periodosData, isLoading: loadingPeriodos, isError: errorPeriodos, error: errPeriodos, refetch: refetchPeriodos } = usePeriodos();
  const periodos = periodosData?.data?.data ?? [];
  const periodo = periodos.find((p: { id: number }) => p.id === periodoId);
  // Anterior / siguiente en el tiempo (no depende del orden en que llegue la lista).
  const cronologicos = [...periodos].sort((a, b) => a.fecha_inicio.localeCompare(b.fecha_inicio));
  const idx = cronologicos.findIndex((p) => p.id === periodoId);
  const anterior = idx > 0 ? cronologicos[idx - 1] : null;
  const siguiente = idx >= 0 && idx < cronologicos.length - 1 ? cronologicos[idx + 1] : null;

  const { data: descuentosData } = useDescuentosPeriodo(periodoId);
  const descuentos: DescuentoNomina[] = descuentosData?.data ?? [];

  const { data: registrosData, isLoading: loadingReg, error: errReg, refetch: refetchReg } = useRegistros({ periodo_id: periodoId });
  const registros: Registro[] = registrosData?.data?.data ?? [];

  // Si el período empezó a mitad de semana, las horas de esa semana en el período anterior cuentan para las 42 h.
  const tramoPrevio = useMemo(() => {
    let min: string | null = null;
    for (const r of registros) if (!min || r.fecha < min) min = r.fecha;
    return min ? tramoSemanaPrevia(min) : null;
  }, [registros]);
  const { data: previoData } = useRegistrosRango({ desde: tramoPrevio?.desde, hasta: tramoPrevio?.hasta });
  const horasPrevias = useMemo(() => {
    const porTrabajador = new Map<number, number>();
    if (tramoPrevio) {
      const previos: Registro[] = previoData?.data?.data ?? [];
      for (const r of previos) porTrabajador.set(r.trabajador_id, (porTrabajador.get(r.trabajador_id) ?? 0) + horasDeRegistro(r));
    }
    return { lunes: tramoPrevio?.desde ?? null, porTrabajador };
  }, [tramoPrevio, previoData]);

  const { data: compensatoriosData } = useCompensatorios();
  const compensatorios: DescansoCompensatorio[] = compensatoriosData?.data ?? [];
  const compensatorioPorDia = new Map<string, DescansoCompensatorio>();
  for (const c of compensatorios) {
    if (c.fecha_asignada) compensatorioPorDia.set(`${c.trabajador_id}|${c.fecha_asignada}`, c);
  }
  // Solo los de este período — un compensatorio pendiente de un período anterior
  // se asigna desde la página de ese período, no desde aquí.
  const pendientesEnPeriodo = compensatorios.filter(c => c.estado === 'pendiente' && c.periodo_id === periodoId);
  /** El registro del día 'compensatorio' no guarda el id del descanso — se cruza por trabajador_id + fecha, mismo criterio que usa el backend en compensatorios.service.js. */
  function compensatorioDe(r: Registro): DescansoCompensatorio | undefined {
    return r.tipo_dia === 'compensatorio' ? compensatorioPorDia.get(`${r.trabajador_id}|${r.fecha}`) : undefined;
  }

  const { data: liqData, isLoading: loadingLiq, error: errLiq, refetch: refetchLiq } = useLiquidacion(
    tab === 'liquidacion' ? periodoId : null
  );

  const handleExport = async () => {
    const res = await import('../api/nominaApi').then(m => m.nominaApi.exportarLiquidacion(periodoId));
    const url = URL.createObjectURL(res.data as Blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `liquidacion-${periodoId}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const corrigiendo = corrigiendoId !== null ? registros.find(r => r.id === corrigiendoId) : null;

  const volverBtn = (
    <button
      onClick={() => navigate('/nomina')}
      className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground mb-4 transition-colors"
    >
      <ArrowLeft size={16} /> Volver a Nómina
    </button>
  );

  if (errorPeriodos) {
    return (
      <div>
        {volverBtn}
        <ErrorState error={errPeriodos} onRetry={refetchPeriodos} />
      </div>
    );
  }

  if (!loadingPeriodos && !periodo) {
    return (
      <div>
        {volverBtn}
        <EmptyState title="Este período no existe o fue eliminado." variant="search" />
      </div>
    );
  }

  return (
    <div>
      {volverBtn}

      {periodo && (
        <div className="bg-card border border-border rounded-xl p-4 mb-6 flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-1">
            <button
              onClick={() => anterior && navigate(`/nomina/${anterior.id}`)}
              disabled={!anterior}
              aria-label={anterior ? `Período anterior: ${fmtPeriodo(anterior.fecha_inicio, anterior.fecha_fin)}` : 'No hay período anterior'}
              className="p-2 rounded-lg border border-border hover:bg-muted disabled:opacity-40 disabled:hover:bg-transparent transition-colors"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              onClick={() => siguiente && navigate(`/nomina/${siguiente.id}`)}
              disabled={!siguiente}
              aria-label={siguiente ? `Período siguiente: ${fmtPeriodo(siguiente.fecha_inicio, siguiente.fecha_fin)}` : 'No hay período siguiente'}
              className="p-2 rounded-lg border border-border hover:bg-muted disabled:opacity-40 disabled:hover:bg-transparent transition-colors"
            >
              <ChevronRight size={16} />
            </button>
          </div>
          <div className="flex-1 min-w-[10rem]">
            <p className="text-xs text-muted-foreground mb-0.5">Período</p>
            <p className="font-semibold text-foreground">{fmtPeriodo(periodo.fecha_inicio, periodo.fecha_fin)}</p>
          </div>
          <PeriodoPasos estado={periodo.estado as EstadoPeriodo} />
          {puedeGestionarNomina() && periodo.estado === 'abierto' && (
            <button
              onClick={() => setAccion({ type: 'cerrar', periodo })}
              className="text-sm border border-border hover:bg-muted px-3 py-1.5 rounded-lg transition-colors"
            >
              Cerrar período
            </button>
          )}
          {esAdminEmpresa() && periodo.estado === 'abierto' && (
            <button
              onClick={() => setAccion({ type: 'cuentas', periodo })}
              title="Genera las cuentas de cobro de los trabajadores de turnos sin cerrar el período"
              className="text-sm border border-border hover:bg-muted px-3 py-1.5 rounded-lg transition-colors"
            >
              Generar cuentas de cobro
            </button>
          )}
          {puedeGestionarNomina() && periodo.estado === 'cerrado' && (
            <button
              onClick={() => setAccion({ type: 'liquidar', periodo })}
              className="text-sm border border-amber-300 text-warning-text hover:bg-warning-light px-3 py-1.5 rounded-lg transition-colors"
            >
              Liquidar período
            </button>
          )}
        </div>
      )}

      <PendientesCompensatoriosBanner pendientes={pendientesEnPeriodo} onAsignar={setAsignando} />

      <div role="tablist" aria-label="Vista del período" className="flex gap-1 mb-6 border-b border-border">
        {(['liquidacion', 'registros'] as const).map(t => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors capitalize ${
              tab === t ? 'border-success-600 text-success-600' : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            {t === 'registros' ? 'Registros' : 'Liquidación'}
          </button>
        ))}
      </div>

      {tab === 'registros' && (
        <RegistrosTab
          registros={registros}
          periodoInicio={periodo?.fecha_inicio}
          periodoFin={periodo?.fecha_fin}
          compensatorios={compensatorios}
          horasPrevias={horasPrevias}
          loading={loadingReg}
          error={errReg}
          onRetry={refetchReg}
          compensatorioDe={compensatorioDe}
          onCorregir={setCorrigiendoId}
          onReasignar={setReasignando}
          onShowCrear={(trabajador) => { setCrearPara(trabajador); setShowCrear(true); }}
        />
      )}

      {tab === 'liquidacion' && (
        <LiquidacionTab
          periodoEstado={periodo?.estado as EstadoPeriodo | undefined}
          periodoInicio={periodo?.fecha_inicio}
          liqData={liqData?.data}
          loading={loadingLiq}
          error={errLiq}
          onRetry={refetchLiq}
          registros={registros}
          descuentos={descuentos}
          compensatorioDe={compensatorioDe}
          onExport={handleExport}
          onCorregir={setCorrigiendoId}
          onReasignar={setReasignando}
          onAbrirDescuentos={(id, nombre) => setDescuentoTrabajador({ id, nombre })}
          onShowCrear={(trabajador) => { setCrearPara(trabajador); setShowCrear(true); }}
        />
      )}

      {accion && <ConfirmarAccionPeriodo accion={accion} onDone={() => setAccion(null)} />}

      {corrigiendo && (
        <CorregirModal
          registro={corrigiendo}
          onClose={() => setCorrigiendoId(null)}
        />
      )}

      {asignando && (
        <AsignarCompensatorioModal
          compensatorio={asignando}
          onClose={() => setAsignando(null)}
        />
      )}

      {reasignando && (
        <ReasignarCompensatorioModal
          compensatorio={reasignando}
          onClose={() => setReasignando(null)}
        />
      )}

      {showCrear && (
        <CrearRegistroModal
          periodoId={periodoId}
          trabajador={crearPara}
          onClose={() => { setShowCrear(false); setCrearPara(undefined); }}
        />
      )}

      {descuentoTrabajador && (
        <DescuentoModal
          periodoId={periodoId}
          trabajadorId={descuentoTrabajador.id}
          trabajadorNombre={descuentoTrabajador.nombre}
          descuentos={descuentos.filter(d => d.trabajador_id === descuentoTrabajador.id)}
          onClose={() => setDescuentoTrabajador(null)}
        />
      )}
    </div>
  );
}
