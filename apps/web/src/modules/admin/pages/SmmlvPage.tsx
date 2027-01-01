import { SkeletonList } from '@/shared/components/Skeleton';
import { useState } from 'react';
import { Link } from 'react-router';
import { ArrowLeft, Send } from 'lucide-react';
import { useSmmlv, useSmmlvVistaPrevia, useCrearSmmlv } from '../hooks/useAdmin';
import { ErrorState } from '@/shared/components/ErrorState';
import { ConfirmModal } from '@/shared/components/ConfirmModal';
import { fmtCOP } from '@/shared/lib/format';

const fmtFecha = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' });

/** 1 de enero del año en curso si estamos en enero; si no, del próximo: la fecha típica del decreto. */
function primeroDeEnero() {
  const hoy = new Date();
  return `${hoy.getMonth() === 0 ? hoy.getFullYear() : hoy.getFullYear() + 1}-01-01`;
}

function Campo({ id, label, hint, value, onChange, type = 'number' }: {
  id: string; label: string; hint?: string; value: string; onChange: (v: string) => void; type?: string;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-medium text-muted-foreground mb-1">{label}</label>
      <input
        id={id}
        type={type}
        min={type === 'number' ? 0 : undefined}
        inputMode={type === 'number' ? 'numeric' : undefined}
        value={value}
        onChange={e => onChange(e.target.value)}
        className="w-full text-sm border border-border rounded-lg px-3 py-2 bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
      />
      {hint && <p className="text-[11px] text-muted-foreground mt-1">{hint}</p>}
    </div>
  );
}

export function SmmlvPage() {
  const { data, isLoading, isError, error, refetch } = useSmmlv();
  const crear = useCrearSmmlv();
  const vigencias = data?.data ?? [];
  const ultima = vigencias[0];

  const [smmlv, setSmmlv] = useState('');
  const [auxilio, setAuxilio] = useState('');
  const [desde, setDesde] = useState(primeroDeEnero());
  const [confirmando, setConfirmando] = useState(false);

  const smmlvN = Math.round(Number(smmlv));
  const auxilioN = Math.round(Number(auxilio));
  const valoresOk = smmlv.trim() !== '' && auxilio.trim() !== '' && smmlvN >= 500_000 && smmlvN <= 20_000_000 && auxilioN >= 0 && auxilioN <= 2_000_000;
  const fechaOk = /^\d{4}-\d{2}-\d{2}$/.test(desde) && (!ultima || desde > ultima.desde);
  const { data: prev } = useSmmlvVistaPrevia(smmlvN, auxilioN, valoresOk);
  const p = prev?.data;

  const guardar = () => crear.mutate(
    { desde, smmlv: smmlvN, auxilio: auxilioN },
    { onSuccess: () => { setConfirmando(false); setSmmlv(''); setAuxilio(''); } },
  );

  return (
    <div className="flex flex-col gap-5 max-w-3xl">
      <div>
        <Link to="/admin/empresas" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground mb-2">
          <ArrowLeft size={13} /> Panel global
        </Link>
        <h1 className="text-xl font-bold text-foreground">Salario mínimo y auxilio de transporte</h1>
        <p className="text-sm text-muted-foreground">
          Cada enero escribe los valores del decreto. La nómina usa la vigencia que corresponde a cada período, así que lo ya liquidado no cambia,
          y Zaturno avisa por correo al administrador de cada empresa.
        </p>
      </div>

      <div className="bg-card border border-border rounded-2xl p-5 flex flex-col gap-4">
        <h2 className="text-base font-semibold text-foreground">Nueva vigencia</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Campo id="smmlv" label="Salario mínimo mensual (COP)" value={smmlv} onChange={setSmmlv} />
          <Campo id="auxilio" label="Auxilio de transporte (COP/mes)" value={auxilio} onChange={setAuxilio} />
          <Campo
            id="desde" type="date" label="Rige desde" value={desde} onChange={setDesde}
            hint={ultima ? `Debe ser posterior a ${fmtFecha(ultima.desde)}` : undefined}
          />
        </div>
        {!fechaOk && desde !== '' && ultima && (
          <p role="alert" className="text-xs text-danger">La fecha debe ser posterior a la última vigencia: las anteriores no se modifican.</p>
        )}

        {p && (
          <div className="bg-muted/40 rounded-xl px-3 py-2 text-xs text-foreground flex flex-col gap-0.5">
            <p className="text-[11px] font-medium text-muted-foreground uppercase mb-1">Qué cambiaría</p>
            <div className="flex justify-between"><span>Mínimo diario</span><span className="font-medium">{fmtCOP(p.minimo_diario)}</span></div>
            <div className="flex justify-between"><span>Valor de la hora mínima</span><span className="font-medium">{fmtCOP(p.valor_hora_minima)}</span></div>
            <div className="flex justify-between"><span>Auxilio aplica hasta (2 SMMLV)</span><span className="font-medium">{fmtCOP(p.tope_auxilio)}</span></div>
            <div className="flex justify-between"><span>Fondo de solidaridad desde (4 SMMLV)</span><span className="font-medium">{fmtCOP(p.desde_fondo_solidaridad)}</span></div>
            <div className="flex justify-between border-t border-border mt-1 pt-1">
              <span>Empresas que recibirán el correo</span><span className="font-medium">{p.empresas_a_avisar}</span>
            </div>
            <div className="flex justify-between">
              <span>Trabajadores por debajo del nuevo mínimo</span>
              <span className="font-medium">{p.trabajadores_bajo_minimo} en {p.empresas_con_trabajadores_bajo_minimo} empresas</span>
            </div>
          </div>
        )}

        <button
          onClick={() => setConfirmando(true)}
          disabled={!valoresOk || !fechaOk || crear.isPending}
          className="self-end inline-flex items-center gap-1.5 text-sm font-medium px-4 py-2 rounded-xl bg-primary-600 text-white hover:bg-primary-700 disabled:opacity-50 transition-colors"
        >
          <Send size={14} />
          Guardar y avisar
        </button>
      </div>

      <div className="bg-card border border-border rounded-2xl p-5">
        <h2 className="text-base font-semibold text-foreground mb-3">Vigencias</h2>
        {isLoading && <SkeletonList count={2} />}
        {isError && <ErrorState error={error} onRetry={refetch} />}
        <ul className="divide-y divide-border">
          {vigencias.map(v => (
            <li key={v.desde} className="py-2 flex flex-wrap items-baseline justify-between gap-2 text-sm">
              <span className="text-foreground">
                {v.desde === '0000-01-01' ? 'Hasta la siguiente' : `Desde ${fmtFecha(v.desde)}`}
                {v.vigente_hoy && <span className="ml-2 text-[11px] font-medium text-success">vigente hoy</span>}
              </span>
              <span className="text-muted-foreground">
                {fmtCOP(v.smmlv)} · auxilio {fmtCOP(v.auxilio)}
                {v.origen === 'super_admin' && (v.avisado_at ? ' · avisada' : ' · aviso pendiente')}
              </span>
            </li>
          ))}
        </ul>
      </div>

      {confirmando && (
        <ConfirmModal
          title="¿Guardar y avisar a las empresas?"
          detail={`Desde el ${fmtFecha(desde)} el salario mínimo será ${fmtCOP(smmlvN)} y el auxilio ${fmtCOP(auxilioN)}. Se enviará un correo a los administradores de ${p?.empresas_a_avisar ?? 'todas las'} empresas. Una vez guardada, la vigencia no se puede editar ni borrar.`}
          confirmLabel="Guardar y avisar"
          onConfirm={guardar}
          onCancel={() => setConfirmando(false)}
          pending={crear.isPending}
        />
      )}
    </div>
  );
}
