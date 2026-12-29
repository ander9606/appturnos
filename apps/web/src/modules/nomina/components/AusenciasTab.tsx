import { SkeletonList } from '@/shared/components/Skeleton';
import { useMemo, useState } from 'react';
import { Plus, Sun } from 'lucide-react';
import {
  useAusencias, useTrabajadoresConVacaciones, useRegistrarAusencia,
  useResolverAusencia, useAcortarAusencia, useAnularAusencia,
} from '../hooks/useNomina';
import type { Ausencia, TipoAusencia } from '../types';
import { ErrorState } from '@/shared/components/ErrorState';
import { EmptyState } from '@/shared/components/EmptyState';
import { Modal } from '@/shared/components/Modal';
import { ConfirmModal } from '@/shared/components/ConfirmModal';
import { fmtDate, fmtDiaSemana, bogotaToday } from '@/shared/lib/format';
import { diasHabilesRango, diaHabilSiguiente } from '@/shared/laboral';

const TIPO_LABEL: Record<TipoAusencia, string> = {
  vacaciones: 'Vacaciones', permiso: 'Permiso', incapacidad: 'Incapacidad', otro: 'Otro',
};

const sumarDias = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const diaAntes = (iso: string) => sumarDias(iso, -1);

/**
 * Días hábiles (sin domingos ni festivos; el sábado según la jornada de la empresa),
 * festivos del rango y día de regreso — igual que en móvil.
 */
function ResumenVacaciones({ desde, hasta, sabadoHabil }: { desde: string; hasta: string; sabadoHabil: boolean }) {
  const { habiles, festivos } = diasHabilesRango(desde, hasta, sabadoHabil);
  return (
    <div className="text-xs text-muted-foreground space-y-0.5">
      <p className="text-foreground">
        <span className="font-semibold text-success-600">{habiles} día{habiles === 1 ? '' : 's'} hábil{habiles === 1 ? '' : 'es'}</span> (lunes a {sabadoHabil ? 'sábado' : 'viernes'})
        {' · '}regresa el {fmtDiaSemana(diaHabilSiguiente(hasta, sabadoHabil))}
      </p>
      {festivos.length > 0 && (
        <p>Festivos que no cuentan: {festivos.map(f => `${fmtDiaSemana(f.fecha)} (${f.nombre})`).join(', ')}</p>
      )}
    </div>
  );
}

type Accion = { tipo: 'volvio' | 'anular'; ausencia: Ausencia };

/**
 * Ausencias de la empresa: el gestor aprueba solicitudes, registra vacaciones (quedan aprobadas)
 * y las acorta o anula. Las vacaciones aprobadas bloquean el ingreso y, al cerrar cada período,
 * sus días quedan como 'vacacion' (ver ausencias.service.js del backend).
 */
export function AusenciasTab() {
  const { data: resp, isLoading, isError, error, refetch } = useAusencias();
  const data = resp?.data ?? [];
  const sabadoHabil = resp?.sabado_habil ?? true;
  const resolver = useResolverAusencia();
  const acortar = useAcortarAusencia();
  const anular = useAnularAusencia();
  const [registrando, setRegistrando] = useState(false);
  const [accion, setAccion] = useState<Accion | null>(null);
  const hoy = bogotaToday();

  const grupos = useMemo(() => [
    { titulo: 'En curso y próximas', filas: data.filter(a => a.estado === 'aprobada' && a.fecha_fin >= hoy).sort((a, b) => a.fecha_inicio.localeCompare(b.fecha_inicio)) },
    { titulo: 'Pendientes de aprobar', filas: data.filter(a => a.estado === 'pendiente') },
    { titulo: 'Historial', filas: data.filter(a => a.estado === 'rechazada' || (a.estado === 'aprobada' && a.fecha_fin < hoy)) },
  ].filter(g => g.filas.length > 0), [data, hoy]);

  if (isLoading) return <SkeletonList count={3} />;
  if (isError) return <ErrorState error={error} onRetry={refetch} />;

  function confirmarAccion() {
    if (!accion) return;
    const { tipo, ausencia } = accion;
    const listo = { onSuccess: () => setAccion(null) };
    if (tipo === 'volvio') acortar.mutate({ id: ausencia.id, fecha_fin: diaAntes(hoy) }, listo);
    else anular.mutate(ausencia.id, listo);
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <p className="text-sm text-muted-foreground">
          Las vacaciones aprobadas bloquean el ingreso del trabajador y, al cerrar cada período, sus días quedan como «Vacación».
        </p>
        <button
          onClick={() => setRegistrando(true)}
          className="flex items-center gap-1.5 bg-success hover:bg-success-600 text-white text-sm font-medium px-3 py-2 rounded-lg transition-colors flex-shrink-0 ml-4"
        >
          <Plus size={16} /> Registrar vacaciones o ausencia
        </button>
      </div>

      {grupos.length === 0 ? (
        <EmptyState title="Sin ausencias" />
      ) : grupos.map(g => (
        <section key={g.titulo} className="mb-6">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">{g.titulo}</h3>
          <div className="flex flex-col gap-2">
            {g.filas.map(a => {
              const enCurso = a.estado === 'aprobada' && a.fecha_inicio <= hoy && hoy <= a.fecha_fin;
              const vigente = a.estado === 'aprobada' && a.fecha_fin >= hoy;
              const ocupado = resolver.isPending || acortar.isPending || anular.isPending;
              return (
                <div key={a.id} className="bg-card border border-border rounded-xl px-4 py-3 flex items-start gap-4">
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-foreground">{a.trabajador_nombre} {a.trabajador_apellido}</span>
                      <span className="text-sm text-muted-foreground">· {TIPO_LABEL[a.tipo]}</span>
                      {enCurso && <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-success-light text-success-600 flex items-center gap-1"><Sun size={11} /> En curso</span>}
                      {vigente && !enCurso && <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-muted text-muted-foreground">Próxima</span>}
                      {a.estado === 'rechazada' && <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-danger-light text-danger">Rechazada / anulada</span>}
                    </div>
                    <p className="text-sm text-foreground">{fmtDate(a.fecha_inicio)} → {fmtDate(a.fecha_fin)}</p>
                    {a.tipo === 'vacaciones' && a.estado !== 'rechazada' && <ResumenVacaciones desde={a.fecha_inicio} hasta={a.fecha_fin} sabadoHabil={sabadoHabil} />}
                    {a.motivo && <p className="text-xs text-muted-foreground">{a.motivo}</p>}
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    {a.estado === 'pendiente' && (
                      <>
                        <button onClick={() => resolver.mutate({ id: a.id, estado: 'rechazada' })} disabled={ocupado}
                          className="text-xs border border-border text-danger hover:bg-danger-light px-2 py-1 rounded-lg transition-colors disabled:opacity-50">Rechazar</button>
                        <button onClick={() => resolver.mutate({ id: a.id, estado: 'aprobada' })} disabled={ocupado}
                          className="text-xs bg-success hover:bg-success-600 text-white px-2 py-1 rounded-lg transition-colors disabled:opacity-50">Aprobar</button>
                      </>
                    )}
                    {vigente && a.fecha_inicio < hoy && (
                      <button onClick={() => setAccion({ tipo: 'volvio', ausencia: a })} disabled={ocupado}
                        title="Sus vacaciones terminan ayer y desde hoy puede marcar ingreso"
                        className="text-xs border border-border hover:bg-muted px-2 py-1 rounded-lg transition-colors disabled:opacity-50">Volvió hoy</button>
                    )}
                    {vigente && (
                      <button onClick={() => setAccion({ tipo: 'anular', ausencia: a })} disabled={ocupado}
                        className="text-xs border border-border text-danger hover:bg-danger-light px-2 py-1 rounded-lg transition-colors disabled:opacity-50">Anular</button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}

      {registrando && <RegistrarAusenciaModal onClose={() => setRegistrando(false)} />}

      {accion && (
        <ConfirmModal
          title={accion.tipo === 'volvio' ? 'Volvió hoy' : `Anular ${TIPO_LABEL[accion.ausencia.tipo].toLowerCase()}`}
          detail={accion.tipo === 'volvio'
            ? `Las vacaciones de ${accion.ausencia.trabajador_nombre} terminarán el ${fmtDate(diaAntes(hoy))} y desde hoy podrá marcar ingreso.`
            : `${accion.ausencia.trabajador_nombre} podrá volver a marcar ingreso desde hoy. Lo que ya se cerró en nómina no cambia.`}
          confirmLabel={accion.tipo === 'volvio' ? 'Confirmar' : 'Anular'}
          pending={acortar.isPending || anular.isPending}
          onCancel={() => setAccion(null)}
          onConfirm={confirmarAccion}
        />
      )}
    </div>
  );
}

function RegistrarAusenciaModal({ onClose }: { onClose: () => void }) {
  const registrar = useRegistrarAusencia();
  const { data: trabajadores = [], isLoading } = useTrabajadoresConVacaciones(true);
  const sabadoHabil = useAusencias().data?.sabado_habil ?? true;
  const hoy = bogotaToday();
  const [form, setForm] = useState({ trabajador_id: '', tipo: 'vacaciones' as TipoAusencia, fecha_inicio: hoy, fecha_fin: hoy, motivo: '' });
  const rangoValido = form.fecha_inicio && form.fecha_fin && form.fecha_fin >= form.fecha_inicio;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.trabajador_id || !rangoValido) return;
    registrar.mutate({
      trabajador_id: Number(form.trabajador_id),
      tipo: form.tipo,
      fecha_inicio: form.fecha_inicio,
      fecha_fin: form.fecha_fin,
      motivo: form.motivo.trim() || undefined,
    }, { onSuccess: onClose });
  }

  const campo = 'w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40';
  return (
    <Modal onClose={onClose}>
      <h2 className="text-lg font-bold text-foreground mb-1">Registrar vacaciones o ausencia</h2>
      <p className="text-sm text-muted-foreground mb-4">Queda aprobada de una vez y se le avisa al trabajador. Las fechas pueden cruzar períodos y el año.</p>
      <form onSubmit={handleSubmit} className="space-y-3">
        <label className="block text-sm">
          <span className="text-muted-foreground">Trabajador</span>
          <select required value={form.trabajador_id} onChange={e => setForm(f => ({ ...f, trabajador_id: e.target.value }))} className={`${campo} mt-1`} disabled={isLoading}>
            <option value="">{isLoading ? 'Cargando…' : 'Elige un trabajador'}</option>
            {trabajadores.map(t => <option key={t.id} value={t.id}>{t.nombre} {t.apellido}{t.cargo ? ` — ${t.cargo}` : ''}</option>)}
          </select>
        </label>
        <label className="block text-sm">
          <span className="text-muted-foreground">Tipo</span>
          <select value={form.tipo} onChange={e => setForm(f => ({ ...f, tipo: e.target.value as TipoAusencia }))} className={`${campo} mt-1`}>
            {(Object.keys(TIPO_LABEL) as TipoAusencia[]).map(t => <option key={t} value={t}>{TIPO_LABEL[t]}</option>)}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-sm">
            <span className="text-muted-foreground">Desde</span>
            <input type="date" required value={form.fecha_inicio} className={`${campo} mt-1`}
              onChange={e => setForm(f => ({ ...f, fecha_inicio: e.target.value, fecha_fin: f.fecha_fin < e.target.value ? e.target.value : f.fecha_fin }))} />
          </label>
          <label className="block text-sm">
            <span className="text-muted-foreground">Hasta (último día)</span>
            <input type="date" required min={form.fecha_inicio} value={form.fecha_fin} className={`${campo} mt-1`}
              onChange={e => setForm(f => ({ ...f, fecha_fin: e.target.value }))} />
          </label>
        </div>
        {form.tipo === 'vacaciones' && rangoValido && (
          <div className="rounded-lg bg-success-light px-3 py-2">
            <ResumenVacaciones desde={form.fecha_inicio} hasta={form.fecha_fin} sabadoHabil={sabadoHabil} />
            <p className="text-xs text-muted-foreground mt-0.5">Los domingos{sabadoHabil ? '' : ' y sábados'} tampoco cuentan.</p>
          </div>
        )}
        {form.tipo === 'vacaciones' && rangoValido && form.fecha_inicio < sumarDias(hoy, 15) && (
          <p role="note" className="rounded-lg bg-warning-light text-warning-text text-xs px-3 py-2">
            La ley pide avisar las vacaciones con 15 días de anticipación (art. 187 CST). Si el trabajador las pidió, puedes continuar.
          </p>
        )}
        <label className="block text-sm">
          <span className="text-muted-foreground">Motivo (opcional)</span>
          <textarea value={form.motivo} maxLength={500} rows={2} onChange={e => setForm(f => ({ ...f, motivo: e.target.value }))} className={`${campo} mt-1`} />
        </label>
        <div className="flex gap-2 pt-1">
          <button type="button" onClick={onClose} className="flex-1 border border-border text-sm font-medium py-2 rounded-lg hover:bg-muted transition-colors">Cancelar</button>
          <button type="submit" disabled={registrar.isPending || !form.trabajador_id || !rangoValido}
            className="flex-1 bg-success-600 hover:bg-success-text disabled:opacity-50 text-white text-sm font-medium py-2 rounded-lg transition-colors">
            {registrar.isPending ? 'Guardando…' : 'Registrar y aprobar'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
