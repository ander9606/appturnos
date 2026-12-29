import { SkeletonDetail, SkeletonTable } from '@/shared/components/Skeleton';
import { useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { Plus, Pencil, Trash2, ToggleLeft, ToggleRight, Building2, Upload, X, Copy, Check } from 'lucide-react';
import {
  useEmpresa, useUpdateEmpresa,
  usePuntos, useCreatePunto, useUpdatePunto, useDeletePunto,
  useCargos, useCreateCargo, useUpdateCargo, useDeleteCargo,
  useGestores, useCreateGestor, useUpdateGestor, useToggleGestor, useDeleteGestor,
  useSuscripcion, usePagarSuscripcion, useCancelarSuscripcion, useReactivarSuscripcion, useReprocesarRecargos,
} from '../hooks/useConfiguracion';
import { useAuthStore } from '@/modules/auth/authStore';
import { LugarInput } from '@/modules/turnos/components/LugarInput';
import { ErrorState } from '@/shared/components/ErrorState';
import { Modal } from '@/shared/components/Modal';
import { ConfirmModal } from '@/shared/components/ConfirmModal';
import { useConfirm } from '@/shared/hooks/useConfirm';
import { fmtCOP } from '@/shared/lib/format';
import { DEDUCCION_SALUD, DEDUCCION_PENSION } from '@/shared/laboral';
import type { PuntoMarcaje, AlcancePunto, Cargo, Gestor, GestorCreado, LinkPago, PlanCodigo, PlanOpcion } from '../types';

type Tab = 'empresa' | 'puntos' | 'cargos' | 'gestores' | 'plan';

// admin_empresa puede repetirse (socios/co-dueños) — el backend ya valida que
// nunca quede la empresa sin ningún admin activo (ver AuthService.eliminarGestor
// / actualizarGestor / setActivoGestor).
const ROLES_GESTOR = ['admin_empresa', 'jefe_turnos', 'jefe_nomina', 'nomina'];

const TABS_VALIDOS: Tab[] = ['empresa', 'puntos', 'cargos', 'gestores', 'plan'];

export function ConfiguracionPage() {
  const [searchParams] = useSearchParams();
  const tabInicial = TABS_VALIDOS.find(t => t === searchParams.get('tab')) ?? 'empresa';
  const [tab, setTab] = useState<Tab>(tabInicial);
  const usuario = useAuthStore(s => s.usuario);
  const tabs: { label: string; value: Tab }[] = [
    { label: 'Empresa', value: 'empresa' },
    { label: 'Puntos de marcaje', value: 'puntos' },
    { label: 'Cargos', value: 'cargos' },
    { label: 'Gestores', value: 'gestores' },
    // Billing es responsabilidad del dueño de la empresa, no de los demás gestores.
    ...(usuario?.rol === 'admin_empresa' ? [{ label: 'Mi plan', value: 'plan' as Tab }] : []),
  ];

  return (
    <div>
      <h1 className="text-2xl font-bold text-foreground mb-6">Configuración</h1>
      <div className="flex gap-1 mb-6 border-b border-border overflow-x-auto">
        {tabs.map(t => (
          <button
            key={t.value}
            onClick={() => setTab(t.value)}
            className={`px-4 py-2 text-sm font-medium border-b-2 whitespace-nowrap transition-colors ${
              tab === t.value ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'empresa' && <EmpresaTab />}
      {tab === 'puntos' && <PuntosTab />}
      {tab === 'cargos' && <CargosTab />}
      {tab === 'gestores' && <GestoresTab />}
      {tab === 'plan' && <PlanTab />}
    </div>
  );
}

/* ── Empresa ── */
const EMPRESA_FIELDS: { key: string; label: string; type?: string; full?: boolean; textarea?: boolean }[] = [
  { key: 'nombre',         label: 'Nombre de la empresa *' },
  { key: 'nit',            label: 'NIT' },
  { key: 'representante_nombre', label: 'Representante legal' },
  { key: 'representante_cedula', label: 'Cédula del representante' },
  { key: 'ciudad',         label: 'Ciudad *' },
  { key: 'actividad',      label: 'Actividad económica' },
  { key: 'descripcion',    label: 'Descripción', textarea: true, full: true },
  { key: 'telefono',       label: 'Teléfono' },
  { key: 'email_empresa',  label: 'Email de la empresa', type: 'email' },
  { key: 'direccion',      label: 'Dirección', full: true },
];

/** Redimensiona a 512px máx. y comprime a JPEG — mismo criterio que el picker de la app (quality 0.5-0.6), para no superar el límite de 1MB del body JSON del backend. */
function fileToLogoDataUri(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer el archivo'));
    reader.onload = () => {
      const img = new window.Image();
      img.onerror = () => reject(new Error('Archivo de imagen inválido'));
      img.onload = () => {
        const scale = Math.min(1, 512 / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.6));
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
}

function LogoUploader({ logoUrl, uploading, onUpload, onRemove }: { logoUrl: string | null; uploading: boolean; onUpload: (dataUri: string) => void; onRemove: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { toast.error('Selecciona un archivo de imagen'); return; }
    try {
      onUpload(await fileToLogoDataUri(file));
    } catch {
      toast.error('No se pudo procesar la imagen');
    }
  };

  return (
    <div className="flex items-center gap-4 mb-5 pb-5 border-b border-border">
      <div className="w-20 h-20 rounded-2xl bg-muted border border-border flex items-center justify-center overflow-hidden shrink-0">
        {logoUrl ? <img src={logoUrl} alt="Logo de la empresa" className="w-full h-full object-contain" /> : <Building2 size={28} className="text-muted-foreground/60" />}
      </div>
      <div className="flex flex-col gap-2">
        <input ref={inputRef} type="file" accept="image/*" className="hidden" onChange={handleFile} />
        <button type="button" onClick={() => inputRef.current?.click()} disabled={uploading} className="flex items-center gap-1.5 text-sm border border-border rounded-lg px-3 py-1.5 hover:bg-muted disabled:opacity-50 w-fit">
          <Upload size={14} /> {uploading ? 'Subiendo...' : logoUrl ? 'Cambiar logo' : 'Subir logo'}
        </button>
        {logoUrl && (
          <button type="button" onClick={onRemove} disabled={uploading} className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-danger disabled:opacity-50 w-fit">
            <X size={12} /> Quitar logo
          </button>
        )}
      </div>
    </div>
  );
}

/** Firma del representante legal: se guarda una sola vez y se estampa en todos los contratos (ver contratoPdf.js) — solo admin_empresa la ve/edita, nunca gestores. */
function FirmaUploader({ firmaB64, uploading, onUpload, onRemove }: { firmaB64: string | null; uploading: boolean; onUpload: (dataUri: string) => void; onRemove: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { toast.error('Selecciona un archivo de imagen'); return; }
    try {
      onUpload(await fileToLogoDataUri(file));
    } catch {
      toast.error('No se pudo procesar la imagen');
    }
  };

  return (
    <div className="mt-6 pt-6 border-t border-border">
      <h3 className="text-sm font-semibold text-foreground">Firma del representante legal</h3>
      <p className="text-xs text-muted-foreground mt-0.5 mb-3">
        Se imprime en todos los contratos de prestación de servicios de la empresa. Sube una foto o captura de tu firma.
      </p>
      <div className="flex items-center gap-4">
        <div className="w-40 h-20 rounded-xl bg-muted border border-border flex items-center justify-center overflow-hidden shrink-0">
          {firmaB64 && firmaB64.startsWith('data:')
            ? <img src={firmaB64} alt="Firma del representante legal" className="w-full h-full object-contain" />
            : <span className="text-xs text-muted-foreground/60 px-2 text-center">Sin firma cargada</span>}
        </div>
        <div className="flex flex-col gap-2">
          <input ref={inputRef} type="file" accept="image/*" className="hidden" onChange={handleFile} />
          <button type="button" onClick={() => inputRef.current?.click()} disabled={uploading} className="flex items-center gap-1.5 text-sm border border-border rounded-lg px-3 py-1.5 hover:bg-muted disabled:opacity-50 w-fit">
            <Upload size={14} /> {uploading ? 'Subiendo...' : firmaB64 ? 'Cambiar firma' : 'Subir firma'}
          </button>
          {firmaB64 && (
            <button type="button" onClick={onRemove} disabled={uploading} className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-danger disabled:opacity-50 w-fit">
              <X size={12} /> Quitar firma
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

const INPUT_CLS = 'w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40 disabled:bg-muted disabled:text-muted-foreground';

function EmpresaTab() {
  const isAdmin = useAuthStore(s => s.usuario?.rol) === 'admin_empresa';
  const { data, isLoading, isError, error, refetch } = useEmpresa();
  const update = useUpdateEmpresa();
  const empresa = data?.data;
  const [form, setForm] = useState<Record<string, string> | null>(null);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [uploadingFirma, setUploadingFirma] = useState(false);

  if (isLoading) return <SkeletonDetail />;
  if (isError) return <ErrorState error={error} onRetry={refetch} />;
  if (!empresa) return null;

  const withLogoUpload = async (logo_url: string) => {
    setUploadingLogo(true);
    try { await update.mutateAsync({ logo_url }); } finally { setUploadingLogo(false); }
  };

  const withFirmaUpload = async (firma_representante_b64: string) => {
    setUploadingFirma(true);
    try { await update.mutateAsync({ firma_representante_b64 }); } finally { setUploadingFirma(false); }
  };

  const editing = form !== null;
  const base: Record<string, string> = {};
  for (const { key } of EMPRESA_FIELDS) base[key] = ((empresa as unknown as Record<string, unknown>)[key] as string) ?? '';
  base.tipo_contrato = empresa.tipo_contrato ?? 'laboral';
  base.sumar_nocturnas_festivo = (empresa.sumar_nocturnas_festivo ?? true) ? '1' : '0';
  base.regla_domingo_habitual = empresa.regla_domingo_habitual ?? 'ley';
  base.vacaciones_sabado_habil = (empresa.vacaciones_sabado_habil ?? true) ? '1' : '0';
  base.usa_grupos_turno = empresa.usa_grupos_turno ? '1' : '0';
  base.etiqueta_grupo = empresa.etiqueta_grupo ?? '';
  const val = editing ? form : base;

  const handleSave = async () => {
    if (!form) return;
    if (!form.ciudad?.trim()) {
      toast.error('La ciudad es obligatoria: sin ella los trabajadores no te encuentran al filtrar el directorio por ciudad.');
      return;
    }
    // Los campos de grupos solo se envían si se tocaron: guardar otros datos nunca pisa con valores
    // viejos lo que otro admin cambió mientras tanto, y quien no usa grupos guarda lo de siempre.
    const cambios = { ...form };
    for (const k of ['usa_grupos_turno', 'etiqueta_grupo']) if (form[k] === base[k]) delete cambios[k];
    await update.mutateAsync(cambios);
    setForm(null);
  };

  return (
    <div className="bg-card border border-border rounded-2xl p-6 max-w-2xl">
      <div className="flex items-center justify-between mb-5">
        <h2 className="text-base font-semibold text-foreground">Datos de la empresa</h2>
        {!editing
          ? <button onClick={() => setForm({ ...val })} className="flex items-center gap-1.5 text-sm text-primary hover:text-primary-600"><Pencil size={14} /> Editar</button>
          : <div className="flex gap-2">
              <button onClick={() => setForm(null)} className="text-sm text-muted-foreground hover:text-foreground px-3 py-1 border border-border rounded-lg">Cancelar</button>
              <button onClick={handleSave} disabled={update.isPending} className="text-sm bg-primary hover:bg-primary-600 disabled:opacity-50 text-white px-3 py-1 rounded-lg">
                {update.isPending ? 'Guardando...' : 'Guardar'}
              </button>
            </div>
        }
      </div>
      <LogoUploader
        logoUrl={empresa.logo_url}
        uploading={uploadingLogo}
        onUpload={dataUri => withLogoUpload(dataUri)}
        onRemove={() => withLogoUpload('')}
      />
      <div className="grid grid-cols-2 gap-4">
        {EMPRESA_FIELDS.map(({ key, label, type = 'text', full, textarea }) => (
          <div key={key} className={full ? 'col-span-2' : ''}>
            <label className="block text-xs font-medium text-muted-foreground uppercase mb-1">{label}</label>
            {textarea
              ? <textarea
                  rows={3}
                  disabled={!editing}
                  value={val[key] ?? ''}
                  onChange={e => setForm(f => ({ ...f!, [key]: e.target.value }))}
                  className={INPUT_CLS + ' resize-none'}
                />
              : <input
                  type={type}
                  disabled={!editing}
                  value={val[key] ?? ''}
                  onChange={e => setForm(f => ({ ...f!, [key]: e.target.value }))}
                  className={INPUT_CLS}
                />
            }
          </div>
        ))}
        {!base.ciudad?.trim() && (
          <p className="col-span-2 -mt-2 text-xs text-warning">
            Falta la ciudad: sin ella los trabajadores no te encuentran al filtrar el directorio por ciudad.
          </p>
        )}
        <div className="col-span-2">
          <label className="block text-xs font-medium text-muted-foreground uppercase mb-1">Régimen de contratación</label>
          <select
            disabled={!editing}
            value={val.tipo_contrato ?? 'laboral'}
            onChange={e => setForm(f => ({ ...f!, tipo_contrato: e.target.value }))}
            className={INPUT_CLS}
          >
            <option value="laboral">Contrato laboral</option>
            <option value="prestacion_servicios">Prestación de servicios</option>
          </select>
          <p className="text-xs text-muted-foreground mt-1">
            {val.tipo_contrato === 'prestacion_servicios'
              ? 'La liquidación no calcula descuentos (el independiente se autoliquida salud/pensión).'
              : `La liquidación descuenta salud (${Math.round(DEDUCCION_SALUD * 100)}%) y pensión (${Math.round(DEDUCCION_PENSION * 100)}%, + fondo de solidaridad si aplica) del pago de cada trabajador.`}
          </p>
        </div>
      </div>
      <RecargosSection editing={editing} val={val} setForm={setForm} />
      <GruposTurnoSection editing={editing} val={val} setForm={setForm} />
      {isAdmin && (
        <FirmaUploader
          firmaB64={empresa.firma_representante_b64}
          uploading={uploadingFirma}
          onUpload={dataUri => withFirmaUpload(dataUri)}
          onRemove={() => withFirmaUpload('')}
        />
      )}
    </div>
  );
}

/* ── Cálculo de recargos: se guarda con el botón Guardar de los datos de la empresa ── */
const OPCIONES_DOMINGO: { valor: 'ley' | 'dos_meses'; titulo: string }[] = [
  { valor: 'ley', titulo: '3 o más domingos en el mes (ley)' },
  { valor: 'dos_meses', titulo: '2 meses seguidos trabajando domingos' },
];

const BOTON_RECARGO = (activo: boolean) =>
  `text-left rounded-xl border p-3 transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${activo ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted'}`;

// Mantener presionado "Con recargos" reprocesa el período abierto con la regla
// actual — deliberadamente prolongado (no un simple long-press) para que no
// se dispare por accidente: recalcula horas ya registradas de todo el equipo.
const HOLD_MS = 1800;

function RecargosSection({ editing, val, setForm }: {
  editing: boolean;
  val: Record<string, string>;
  setForm: Dispatch<SetStateAction<Record<string, string> | null>>;
}) {
  const { confirmState, confirm, close } = useConfirm();
  const reprocesar = useReprocesarRecargos();
  const sumar = val.sumar_nocturnas_festivo !== '0';
  const regla = val.regla_domingo_habitual ?? 'ley';
  const sabadoHabil = val.vacaciones_sabado_habil !== '0';
  const [holdProgress, setHoldProgress] = useState(0);
  const holdRaf = useRef<number | null>(null);

  const elegirSumar = (valor: boolean) => {
    if (!editing || valor === sumar) return;
    const aplicar = () => { setForm(f => ({ ...f!, sumar_nocturnas_festivo: valor ? '1' : '0' })); close(); };
    if (valor) return aplicar();
    confirm({
      title: 'Dejar de sumar recargos',
      detail: 'Zaturno dejará de calcular el recargo nocturno y festivo. Las horas son normales hasta 42 h a la semana y, después, extra diurna. La empresa calcula esos recargos y responde por la liquidación. ¿Confirmas?',
      confirmLabel: 'Sí, dejar de sumar',
      onConfirm: aplicar,
    });
  };

  const cancelarHold = () => {
    if (holdRaf.current != null) cancelAnimationFrame(holdRaf.current);
    holdRaf.current = null;
    setHoldProgress(0);
  };
  const iniciarHold = () => {
    // Independiente del modo edición: reprocesar no cambia ni guarda el
    // formulario, así que no debe depender de haber tocado "Editar" primero
    // (y el atributo disabled del botón en modo vista bloqueaba el gesto).
    if (!sumar || reprocesar.isPending) return;
    const inicio = performance.now();
    const tick = () => {
      const p = Math.min(1, (performance.now() - inicio) / HOLD_MS);
      setHoldProgress(p);
      if (p >= 1) { reprocesar.mutate(); cancelarHold(); return; }
      holdRaf.current = requestAnimationFrame(tick);
    };
    holdRaf.current = requestAnimationFrame(tick);
  };

  return (
    <div className="mt-6 pt-6 border-t border-border">
      <h3 className="text-sm font-semibold text-foreground">Cálculo de recargos</h3>
      <p className="text-xs text-muted-foreground mt-0.5 mb-4">
        Define si Zaturno calcula los recargos nocturnos y festivos al liquidar. {editing ? 'Se guarda con el botón Guardar.' : 'Edita los datos para cambiarlo.'}
      </p>

      <div role="radiogroup" aria-label="Cálculo de recargos" className="grid grid-cols-2 gap-3">
        <button
          type="button" role="radio" aria-checked={sumar}
          onClick={() => elegirSumar(true)}
          onPointerDown={iniciarHold} onPointerUp={cancelarHold} onPointerLeave={cancelarHold} onPointerCancel={cancelarHold}
          title={sumar ? 'Mantén presionado para reprocesar el período abierto con esta regla' : undefined}
          className={`relative overflow-hidden ${BOTON_RECARGO(sumar)} ${!editing ? 'cursor-default' : ''}`}
        >
          {holdProgress > 0 && (
            <span className="absolute inset-y-0 left-0 bg-primary/25 pointer-events-none" style={{ width: `${holdProgress * 100}%` }} />
          )}
          <span className={`relative block text-sm font-semibold ${sumar ? 'text-primary' : 'text-foreground'}`}>Con recargos</span>
          <span className="relative block text-xs text-muted-foreground mt-0.5">Recargo nocturno y festivo según la ley. Lo que pase de 42 h a la semana es extra.</span>
          {sumar && (
            <span className="relative block text-[11px] text-muted-foreground/70 mt-1.5">Mantén presionado para reprocesar el período abierto con esta regla</span>
          )}
        </button>
        <button type="button" role="radio" aria-checked={!sumar} disabled={!editing} onClick={() => elegirSumar(false)} className={BOTON_RECARGO(!sumar)}>
          <span className={`block text-sm font-semibold ${!sumar ? 'text-primary' : 'text-foreground'}`}>Sin recargos</span>
          <span className="block text-xs text-muted-foreground mt-0.5">Normales hasta 42 h a la semana y, después, extra diurna, sea de noche, festivo o no.</span>
        </button>
      </div>

      {!sumar && (
        <details className="text-xs text-muted-foreground mt-3">
          <summary className="cursor-pointer text-primary hover:text-primary-600 w-fit">Aviso sobre el cálculo</summary>
          <p className="mt-1">
            Zaturno registra las horas trabajadas. Si la empresa no suma recargos automáticamente, el cálculo de recargos y horas extra lo hace la empresa con la información que toma de Zaturno, y la empresa es la responsable de revisarlo y de la liquidación que paga. Zaturno no responde por los montos que se liquiden con esta opción.
          </p>
        </details>
      )}

      {sumar && (
        <div className="mt-5">
          <h4 className="text-xs font-medium text-muted-foreground uppercase mb-2">Cuándo un domingo es habitual</h4>
          <div role="radiogroup" aria-label="Cuándo un domingo es habitual" className="grid grid-cols-2 gap-3">
            {OPCIONES_DOMINGO.map(o => (
              <button key={o.valor} type="button" role="radio" aria-checked={regla === o.valor} disabled={!editing}
                onClick={() => editing && setForm(f => ({ ...f!, regla_domingo_habitual: o.valor }))}
                className={BOTON_RECARGO(regla === o.valor)}>
                <span className={`block text-sm font-semibold ${regla === o.valor ? 'text-primary' : 'text-foreground'}`}>{o.titulo}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Concepto MinTrabajo 6510 de 2026: los 15 días hábiles se cuentan según la jornada pactada. */}
      <div className="mt-5">
        <h4 className="text-xs font-medium text-muted-foreground uppercase mb-2">Jornada para contar las vacaciones</h4>
        <div role="radiogroup" aria-label="Jornada para contar las vacaciones" className="grid grid-cols-2 gap-3">
          {[
            { valor: true,  titulo: 'Lunes a sábado', detalle: 'El sábado cuenta como día hábil de vacaciones (la regla general).' },
            { valor: false, titulo: 'Lunes a viernes', detalle: 'Si la jornada pactada no incluye el sábado, no se descuenta de las vacaciones.' },
          ].map(o => (
            <button key={o.titulo} type="button" role="radio" aria-checked={sabadoHabil === o.valor} disabled={!editing}
              onClick={() => editing && setForm(f => ({ ...f!, vacaciones_sabado_habil: o.valor ? '1' : '0' }))}
              className={BOTON_RECARGO(sabadoHabil === o.valor)}>
              <span className={`block text-sm font-semibold ${sabadoHabil === o.valor ? 'text-primary' : 'text-foreground'}`}>{o.titulo}</span>
              <span className="block text-xs text-muted-foreground mt-0.5">{o.detalle}</span>
            </button>
          ))}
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

/* ── Grupos de turnos: se guarda con el botón Guardar de los datos de la empresa ── */
function GruposTurnoSection({ editing, val, setForm }: {
  editing: boolean;
  val: Record<string, string>;
  setForm: Dispatch<SetStateAction<Record<string, string> | null>>;
}) {
  const usa = val.usa_grupos_turno === '1';
  const elegir = (valor: boolean) => editing && setForm(f => ({ ...f!, usa_grupos_turno: valor ? '1' : '0' }));

  return (
    <div className="mt-6 pt-6 border-t border-border">
      <h3 className="text-sm font-semibold text-foreground">Grupos de turnos</h3>
      <p className="text-xs text-muted-foreground mt-0.5 mb-4">
        Une turnos de distintos días bajo un mismo nombre: una feria, una obra, un proyecto. {editing ? 'Se guarda con el botón Guardar.' : 'Edita los datos para cambiarlo.'}
      </p>

      <div role="radiogroup" aria-label="Grupos de turnos" className="grid grid-cols-2 gap-3">
        <button type="button" role="radio" aria-checked={!usa} disabled={!editing} onClick={() => elegir(false)} className={BOTON_RECARGO(!usa)}>
          <span className={`block text-sm font-semibold ${!usa ? 'text-primary' : 'text-foreground'}`}>No agrupar</span>
          <span className="block text-xs text-muted-foreground mt-0.5">Los turnos se manejan como hasta ahora.</span>
        </button>
        <button type="button" role="radio" aria-checked={usa} disabled={!editing} onClick={() => elegir(true)} className={BOTON_RECARGO(usa)}>
          <span className={`block text-sm font-semibold ${usa ? 'text-primary' : 'text-foreground'}`}>Agrupar turnos</span>
          <span className="block text-xs text-muted-foreground mt-0.5">Podrás crear grupos y asociarles turnos de distintos días.</span>
        </button>
      </div>

      {usa ? (
        <div className="mt-4">
          <label htmlFor="etiqueta_grupo" className="block text-xs font-medium text-muted-foreground uppercase mb-1">¿Cómo los llamas?</label>
          <input
            id="etiqueta_grupo"
            type="text"
            maxLength={40}
            disabled={!editing}
            placeholder="Grupo"
            value={val.etiqueta_grupo ?? ''}
            onChange={e => setForm(f => ({ ...f!, etiqueta_grupo: e.target.value }))}
            className={INPUT_CLS}
          />
          <p className="text-xs text-muted-foreground mt-1">Por ejemplo: Evento, Obra o Proyecto. Si lo dejas vacío se llama «Grupo».</p>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground mt-3">Si ya tenías grupos, se conservan: al volver a activarlos todo sigue ahí.</p>
      )}
    </div>
  );
}

/* ── Puntos de marcaje ── */
type PuntoForm = { nombre: string; latitud: string; longitud: string; radio_metros: string; alcance: AlcancePunto };
const emptyPunto: PuntoForm = { nombre: '', latitud: '', longitud: '', radio_metros: '100', alcance: 'todos' };

function PuntosTab() {
  const { data, isLoading, isError, error, refetch } = usePuntos();
  const puntos: PuntoMarcaje[] = data?.data ?? [];
  const create = useCreatePunto();
  const update = useUpdatePunto();
  const del = useDeletePunto();
  const { confirmState, confirm, close } = useConfirm();
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<PuntoMarcaje | null>(null);
  const [form, setForm] = useState<PuntoForm>(emptyPunto);
  const [direccionBusqueda, setDireccionBusqueda] = useState('');

  const openCreate = () => { setEditing(null); setForm(emptyPunto); setDireccionBusqueda(''); setShowForm(true); };
  const openEdit = (p: PuntoMarcaje) => {
    setEditing(p);
    setForm({ nombre: p.nombre, latitud: String(p.latitud), longitud: String(p.longitud), radio_metros: String(p.radio_metros), alcance: p.alcance });
    setDireccionBusqueda('');
    setShowForm(true);
  };
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const lat = Number(form.latitud);
    const lng = Number(form.longitud);
    if (!form.latitud || !form.longitud || Number.isNaN(lat) || Number.isNaN(lng)) {
      toast.error('Buscá la dirección o ajustá el pin en el mapa para fijar la ubicación.');
      return;
    }
    const payload = { nombre: form.nombre, latitud: lat, longitud: lng, radio_metros: Number(form.radio_metros), alcance: form.alcance };
    if (editing) await update.mutateAsync({ id: editing.id, ...payload });
    else await create.mutateAsync(payload);
    setShowForm(false);
  };

  return (
    <div>
      <div className="flex justify-end mb-4">
        <button onClick={openCreate} className="flex items-center gap-1.5 bg-primary hover:bg-primary-600 text-white text-sm font-medium px-3 py-2 rounded-lg transition-colors">
          <Plus size={16} /> Nuevo punto
        </button>
      </div>
      {isLoading ? <SkeletonTable /> : isError ? <ErrorState error={error} onRetry={refetch} /> : (
        <div className="bg-card border border-border rounded-2xl overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-muted text-muted-foreground text-xs uppercase">
                <th className="text-left px-4 py-3 font-medium">Nombre</th>
                <th className="text-right px-4 py-3 font-medium">Latitud</th>
                <th className="text-right px-4 py-3 font-medium">Longitud</th>
                <th className="text-right px-4 py-3 font-medium">Radio (m)</th>
                <th className="text-left px-4 py-3 font-medium">Disponible para</th>
                <th className="text-left px-4 py-3 font-medium">Estado</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {puntos.length === 0 && (
                <tr><td colSpan={7} className="px-4 py-6 text-center text-muted-foreground/60 text-sm">Sin puntos de marcaje</td></tr>
              )}
              {puntos.map(p => (
                <tr key={p.id} className="border-t border-border/60 hover:bg-muted">
                  <td className="px-4 py-3 text-foreground">{p.nombre}</td>
                  <td className="px-4 py-3 text-right text-muted-foreground">{p.latitud}</td>
                  <td className="px-4 py-3 text-right text-muted-foreground">{p.longitud}</td>
                  <td className="px-4 py-3 text-right text-muted-foreground">{p.radio_metros}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${p.alcance === 'todos' ? 'bg-info-light text-info' : 'bg-muted text-muted-foreground'}`}>
                      {p.alcance === 'todos' ? 'Todos + turnos' : 'Solo nómina'}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${p.activo ? 'bg-success-light text-success' : 'bg-muted text-muted-foreground'}`}>
                      {p.activo ? 'Activo' : 'Inactivo'}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2 justify-end">
                      <button onClick={() => openEdit(p)} className="text-muted-foreground/60 hover:text-primary transition-colors"><Pencil size={14} /></button>
                      <button
                        onClick={() => confirm({
                          title: 'Eliminar punto',
                          detail: `¿Eliminar el punto de marcaje "${p.nombre}"? Esta acción no se puede deshacer.`,
                          confirmLabel: 'Eliminar',
                          onConfirm: () => { del.mutate(p.id); close(); },
                        })}
                        className="text-muted-foreground/60 hover:text-danger transition-colors"
                      ><Trash2 size={14} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {showForm && (
        <Modal onClose={() => setShowForm(false)}>
          <h2 className="text-lg font-semibold text-foreground mb-4">{editing ? 'Editar punto' : 'Nuevo punto'}</h2>
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">Nombre *</label>
              <input required type="text" value={form.nombre} onChange={e => setForm(f => ({ ...f, nombre: e.target.value }))} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40" />
            </div>
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">Ubicación *</label>
              <LugarInput
                value={direccionBusqueda}
                latitud={form.latitud ? Number(form.latitud) : null}
                longitud={form.longitud ? Number(form.longitud) : null}
                onChange={(lugar, lat, lng) => {
                  setDireccionBusqueda(lugar);
                  setForm(f => ({
                    ...f,
                    latitud: lat != null ? String(lat) : '',
                    longitud: lng != null ? String(lng) : '',
                  }));
                }}
                ocultarBiblioteca
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">
                Coordenadas exactas (opcional) — si ya las tenés de otra fuente
              </label>
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="number" step="any" placeholder="Latitud"
                  value={form.latitud}
                  onChange={e => setForm(f => ({ ...f, latitud: e.target.value }))}
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
                <input
                  type="number" step="any" placeholder="Longitud"
                  value={form.longitud}
                  onChange={e => setForm(f => ({ ...f, longitud: e.target.value }))}
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">Radio (metros) *</label>
              <input required type="number" min="10" max="5000" value={form.radio_metros} onChange={e => setForm(f => ({ ...f, radio_metros: e.target.value }))} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40" />
            </div>
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">Disponible para</label>
              <select value={form.alcance} onChange={e => setForm(f => ({ ...f, alcance: e.target.value as AlcancePunto }))} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40">
                <option value="todos">Todos los tipos de trabajadores (también al crear turnos)</option>
                <option value="nomina">Solo nómina (marcación fija/zonal de trabajadores)</option>
              </select>
            </div>
            <div className="flex gap-2 pt-2">
              <button type="button" onClick={() => setShowForm(false)} className="flex-1 border border-border hover:bg-muted text-sm font-medium py-2 rounded-lg transition-colors">Cancelar</button>
              <button type="submit" disabled={create.isPending || update.isPending} className="flex-1 bg-primary hover:bg-primary-600 disabled:opacity-50 text-white text-sm font-medium py-2 rounded-lg transition-colors">Guardar</button>
            </div>
          </form>
        </Modal>
      )}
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

/* ── Cargos ── */
function CargosTab() {
  const { data, isLoading, isError, error, refetch } = useCargos();
  const cargos: Cargo[] = data?.data ?? [];
  const create = useCreateCargo();
  const update = useUpdateCargo();
  const del = useDeleteCargo();
  const { confirmState, confirm, close } = useConfirm();
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Cargo | null>(null);
  const [form, setForm] = useState({ nombre: '', descripcion: '' });

  const openCreate = () => { setEditing(null); setForm({ nombre: '', descripcion: '' }); setShowForm(true); };
  const openEdit = (c: Cargo) => { setEditing(c); setForm({ nombre: c.nombre, descripcion: c.descripcion ?? '' }); setShowForm(true); };
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = { nombre: form.nombre, descripcion: form.descripcion || undefined };
    if (editing) await update.mutateAsync({ id: editing.id, ...payload });
    else await create.mutateAsync(payload);
    setShowForm(false);
  };

  return (
    <div>
      <div className="flex justify-end mb-4">
        <button onClick={openCreate} className="flex items-center gap-1.5 bg-primary hover:bg-primary-600 text-white text-sm font-medium px-3 py-2 rounded-lg transition-colors">
          <Plus size={16} /> Nuevo cargo
        </button>
      </div>
      {isLoading ? <SkeletonTable /> : isError ? <ErrorState error={error} onRetry={refetch} /> : (
        <div className="bg-card border border-border rounded-2xl overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-muted text-muted-foreground text-xs uppercase">
                <th className="text-left px-4 py-3 font-medium">Nombre</th>
                <th className="text-left px-4 py-3 font-medium">Descripción</th>
                <th className="text-left px-4 py-3 font-medium">Estado</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {cargos.length === 0 && (
                <tr><td colSpan={4} className="px-4 py-6 text-center text-muted-foreground/60 text-sm">Sin cargos</td></tr>
              )}
              {cargos.map(c => (
                <tr key={c.id} className="border-t border-border/60 hover:bg-muted">
                  <td className="px-4 py-3 font-medium text-foreground">{c.nombre}</td>
                  <td className="px-4 py-3 text-muted-foreground">{c.descripcion ?? '—'}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${c.activo ? 'bg-success-light text-success' : 'bg-muted text-muted-foreground'}`}>
                      {c.activo ? 'Activo' : 'Inactivo'}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2 justify-end">
                      <button onClick={() => openEdit(c)} className="text-muted-foreground/60 hover:text-primary transition-colors"><Pencil size={14} /></button>
                      <button
                        onClick={() => confirm({
                          title: 'Eliminar cargo',
                          detail: `¿Eliminar el cargo "${c.nombre}"? Esta acción no se puede deshacer.`,
                          confirmLabel: 'Eliminar',
                          onConfirm: () => { del.mutate(c.id); close(); },
                        })}
                        className="text-muted-foreground/60 hover:text-danger transition-colors"
                      ><Trash2 size={14} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {showForm && (
        <Modal onClose={() => setShowForm(false)}>
          <h2 className="text-lg font-semibold text-foreground mb-4">{editing ? 'Editar cargo' : 'Nuevo cargo'}</h2>
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">Nombre *</label>
              <input required type="text" value={form.nombre} onChange={e => setForm(f => ({ ...f, nombre: e.target.value }))} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40" />
            </div>
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">Descripción <span className="font-normal text-muted-foreground">(opcional)</span></label>
              <textarea
                rows={3}
                value={form.descripcion}
                onChange={e => setForm(f => ({ ...f, descripcion: e.target.value }))}
                placeholder="Funciones principales del cargo…"
                maxLength={255}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40 resize-none"
              />
              <p className="text-xs text-muted-foreground text-right mt-0.5">{form.descripcion.length}/255</p>
            </div>
            <div className="flex gap-2 pt-2">
              <button type="button" onClick={() => setShowForm(false)} className="flex-1 border border-border hover:bg-muted text-sm font-medium py-2 rounded-lg transition-colors">Cancelar</button>
              <button type="submit" disabled={create.isPending || update.isPending} className="flex-1 bg-primary hover:bg-primary-600 disabled:opacity-50 text-white text-sm font-medium py-2 rounded-lg transition-colors">Guardar</button>
            </div>
          </form>
        </Modal>
      )}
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

/* ── Gestores ── */
function GestoresTab() {
  const { data, isLoading, isError, error, refetch } = useGestores();
  const gestores: Gestor[] = data?.data ?? [];
  const create = useCreateGestor();
  const update = useUpdateGestor();
  const toggle = useToggleGestor();
  const del = useDeleteGestor();
  const { confirmState, confirm, close } = useConfirm();
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ nombre: '', apellido: '', email: '', rol: 'jefe_turnos' });
  const [creado, setCreado] = useState<GestorCreado | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [editando, setEditando] = useState<Gestor | null>(null);
  const [editForm, setEditForm] = useState({ nombre: '', apellido: '', email: '', rol: 'jefe_turnos' });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await create.mutateAsync(form);
    setCreado(res.data);
    setForm({ nombre: '', apellido: '', email: '', rol: 'jefe_turnos' });
  };

  function cerrarModalCrear() {
    setShowForm(false);
    setCreado(null);
  }

  async function copiarCredenciales() {
    if (!creado) return;
    await navigator.clipboard.writeText(`Email: ${creado.email}\nContraseña temporal: ${creado.password_temporal}`);
    setCopiado(true);
    setTimeout(() => setCopiado(false), 2000);
  }

  function abrirEdicion(g: Gestor) {
    setEditando(g);
    setEditForm({ nombre: g.nombre, apellido: g.apellido, email: g.email, rol: g.rol });
  }

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await update.mutateAsync({ id: editando!.id, ...editForm });
    setEditando(null);
  };

  const ROL_LABEL: Record<string, string> = {
    admin_empresa: 'Admin', jefe_turnos: 'Jefe Turnos', jefe_nomina: 'Jefe Nómina', nomina: 'Nómina',
  };

  return (
    <div>
      <div className="flex justify-end mb-4">
        <button onClick={() => setShowForm(true)} className="flex items-center gap-1.5 bg-primary hover:bg-primary-600 text-white text-sm font-medium px-3 py-2 rounded-lg transition-colors">
          <Plus size={16} /> Nuevo gestor
        </button>
      </div>
      {isLoading ? <SkeletonTable /> : isError ? <ErrorState error={error} onRetry={refetch} /> : (
        <div className="bg-card border border-border rounded-2xl overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-muted text-muted-foreground text-xs uppercase">
                <th className="text-left px-4 py-3 font-medium">Nombre</th>
                <th className="text-left px-4 py-3 font-medium">Email</th>
                <th className="text-left px-4 py-3 font-medium">Rol</th>
                <th className="text-left px-4 py-3 font-medium">Estado</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {gestores.length === 0 && (
                <tr><td colSpan={5} className="px-4 py-6 text-center text-muted-foreground/60 text-sm">Sin gestores</td></tr>
              )}
              {gestores.map(g => (
                <tr key={g.id} className="border-t border-border/60 hover:bg-muted">
                  <td className="px-4 py-3 text-foreground">{g.nombre} {g.apellido}</td>
                  <td className="px-4 py-3 text-muted-foreground">{g.email}</td>
                  <td className="px-4 py-3 text-muted-foreground">{ROL_LABEL[g.rol] ?? g.rol}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${g.activo ? 'bg-success-light text-success' : 'bg-muted text-muted-foreground'}`}>
                      {g.activo ? 'Activo' : 'Inactivo'}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <button
                        onClick={() => abrirEdicion(g)}
                        className="text-muted-foreground/60 hover:text-primary transition-colors"
                        title="Editar"
                      >
                        <Pencil size={16} />
                      </button>
                      <button
                        onClick={() => toggle.mutate({ id: g.id, activo: !g.activo })}
                        className="text-muted-foreground/60 hover:text-primary transition-colors"
                        title={g.activo ? 'Desactivar' : 'Activar'}
                      >
                        {g.activo ? <ToggleRight size={18} className="text-green-500" /> : <ToggleLeft size={18} />}
                      </button>
                      <button
                        onClick={() => confirm({
                          title: 'Eliminar gestor',
                          detail: `¿Eliminar a ${g.nombre} ${g.apellido}? Pierde el acceso y sus datos personales se anonimizan — su historial de turnos/nómina ya registrado se conserva. Esta acción no se puede deshacer.`,
                          confirmLabel: 'Eliminar',
                          onConfirm: () => { del.mutate(g.id); close(); },
                        })}
                        className="text-muted-foreground/60 hover:text-danger transition-colors"
                        title="Eliminar"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {showForm && (
        <Modal onClose={cerrarModalCrear}>
          {creado ? (
            <>
              <h2 className="text-lg font-semibold text-foreground mb-1">¡Gestor creado!</h2>
              <p className="text-sm text-muted-foreground mb-4">
                {creado.nombre} {creado.apellido ?? ''} fue registrado como {ROL_LABEL[creado.rol] ?? creado.rol}
              </p>
              <div className="bg-warning-light border border-warning/30 rounded-xl p-4">
                <p className="text-xs font-semibold text-warning mb-2">Credenciales de acceso</p>
                <p className="text-xs text-muted-foreground uppercase tracking-widest mb-0.5">Email</p>
                <p className="text-sm font-medium text-foreground mb-3 font-mono">{creado.email}</p>
                <p className="text-xs text-muted-foreground uppercase tracking-widest mb-0.5">Contraseña temporal</p>
                <div className="bg-card border border-border rounded-lg px-3 py-2">
                  <p className="text-lg font-bold text-foreground tracking-widest text-center font-mono">
                    {creado.password_temporal}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={copiarCredenciales}
                  className="w-full flex items-center justify-center gap-1.5 mt-3 h-10 rounded-lg border border-warning/40 text-sm font-medium text-warning hover:bg-warning/10 transition-colors"
                >
                  {copiado ? <Check size={14} /> : <Copy size={14} />}
                  {copiado ? 'Copiado' : 'Copiar email y contraseña'}
                </button>
                <p className="text-xs text-warning mt-3">
                  Guarda esta contraseña — solo se muestra una vez. El usuario deberá cambiarla al iniciar sesión.
                </p>
              </div>
              <div className="pt-4">
                <button type="button" onClick={cerrarModalCrear} className="w-full bg-primary hover:bg-primary-600 text-white text-sm font-medium py-2 rounded-lg transition-colors">
                  Listo
                </button>
              </div>
            </>
          ) : (
            <>
              <h2 className="text-lg font-semibold text-foreground mb-4">Nuevo gestor</h2>
              <form onSubmit={handleSubmit} className="flex flex-col gap-4">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-medium text-foreground mb-1">Nombre *</label>
                    <input required type="text" value={form.nombre} onChange={e => setForm(f => ({ ...f, nombre: e.target.value }))} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-foreground mb-1">Apellido *</label>
                    <input required type="text" value={form.apellido} onChange={e => setForm(f => ({ ...f, apellido: e.target.value }))} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40" />
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-medium text-foreground mb-1">Email *</label>
                  <input required type="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-foreground mb-1">Rol *</label>
                  <select value={form.rol} onChange={e => setForm(f => ({ ...f, rol: e.target.value }))} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40">
                    {ROLES_GESTOR.map(r => <option key={r} value={r}>{r}</option>)}
                  </select>
                </div>
                <p className="text-xs text-muted-foreground -mt-1">
                  El sistema genera una contraseña temporal — se mostrará al terminar para que se la compartas.
                </p>
                <div className="flex gap-2 pt-2">
                  <button type="button" onClick={cerrarModalCrear} className="flex-1 border border-border hover:bg-muted text-sm font-medium py-2 rounded-lg transition-colors">Cancelar</button>
                  <button type="submit" disabled={create.isPending} className="flex-1 bg-primary hover:bg-primary-600 disabled:opacity-50 text-white text-sm font-medium py-2 rounded-lg transition-colors">
                    {create.isPending ? 'Creando...' : 'Crear gestor'}
                  </button>
                </div>
              </form>
            </>
          )}
        </Modal>
      )}
      {editando && (
        <Modal onClose={() => setEditando(null)}>
          <h2 className="text-lg font-semibold text-foreground mb-4">Editar gestor</h2>
          <form onSubmit={handleEditSubmit} className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-foreground mb-1">Nombre *</label>
                <input required type="text" value={editForm.nombre} onChange={e => setEditForm(f => ({ ...f, nombre: e.target.value }))} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40" />
              </div>
              <div>
                <label className="block text-sm font-medium text-foreground mb-1">Apellido</label>
                <input type="text" value={editForm.apellido} onChange={e => setEditForm(f => ({ ...f, apellido: e.target.value }))} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40" />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">Email *</label>
              <input required type="email" value={editForm.email} onChange={e => setEditForm(f => ({ ...f, email: e.target.value }))} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40" />
            </div>
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">Rol *</label>
              <select value={editForm.rol} onChange={e => setEditForm(f => ({ ...f, rol: e.target.value }))} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40">
                {ROLES_GESTOR.map(r => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <div className="flex gap-2 pt-2">
              <button type="button" onClick={() => setEditando(null)} className="flex-1 border border-border hover:bg-muted text-sm font-medium py-2 rounded-lg transition-colors">Cancelar</button>
              <button type="submit" disabled={update.isPending} className="flex-1 bg-primary hover:bg-primary-600 disabled:opacity-50 text-white text-sm font-medium py-2 rounded-lg transition-colors">
                {update.isPending ? 'Guardando...' : 'Guardar cambios'}
              </button>
            </div>
          </form>
        </Modal>
      )}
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

/* ── Mi plan ── */
const PLAN_LABEL: Record<string, string> = { basico: 'Básico', profesional: 'Profesional', empresarial: 'Empresarial', ilimitado: 'Ilimitado' };

// ponytail: formatea tanto suscripcion_vigente_hasta (DATE) como link.expira_at (datetime ISO
// generado en el backend) — el fmtDate compartido asume fechas puras (columnas DATE) y rompería
// el segundo caso, así que se queda local en vez de forzar un solo formateador para ambos.
function fmtDate(s: string) {
  return new Intl.DateTimeFormat('es-CO', { dateStyle: 'long' }).format(new Date(s));
}

/** "Hasta 10 trabajadores" / "80 incluidos + $3.500 por adicional" / "Sin tope de trabajadores". */
function describirPlan(p: PlanOpcion): string {
  if (p.incluidos != null) return `${p.incluidos} trabajadores incluidos + ${fmtCOP(p.precio_adicional_cop ?? 0)} por adicional`;
  return p.max_trabajadores != null ? `Hasta ${p.max_trabajadores} trabajadores` : 'Sin tope de trabajadores';
}

function PlanTab() {
  const { data, isLoading, isError, error, refetch } = useSuscripcion();
  const pagar = usePagarSuscripcion();
  const cancelar = useCancelarSuscripcion();
  const reactivar = useReactivarSuscripcion();
  const { confirmState, confirm, close } = useConfirm();
  const [meses, setMeses] = useState(1);
  const [planElegido, setPlanElegido] = useState<PlanCodigo | null>(null);
  const [link, setLink] = useState<LinkPago | null>(null);
  const [descargandoReglas, setDescargandoReglas] = useState(false);
  const s = data?.data;

  const handleDescargarReglas = async () => {
    setDescargandoReglas(true);
    try {
      const res = await import('../api/configuracionApi').then(m => m.configuracionApi.getReglasPago());
      const url = URL.createObjectURL(res.data as Blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'Zaturno-reglas-calculo-pagos.pdf';
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setDescargandoReglas(false);
    }
  };

  if (isLoading) return <SkeletonDetail />;
  if (isError) return <ErrorState error={error} onRetry={refetch} />;
  if (!s) return null;

  const elegido = planElegido ?? s.plan;
  const opcion = s.planes.find(p => p.codigo === elegido);
  const esCambio = elegido !== s.plan;
  const soloDiferencia = opcion?.precio_cambio_cop != null;
  const uso = s.max_trabajadores ? Math.min(100, Math.round((s.trabajadores_activos / s.max_trabajadores) * 100)) : null;
  const enTope = s.max_trabajadores != null && s.trabajadores_activos >= s.max_trabajadores;

  const handleGenerar = async () => {
    const res = await pagar.mutateAsync({ meses, plan: elegido });
    setLink(res.data);
  };

  const handleCancelar = () => confirm({
    title: 'Cancelar mi plan',
    detail: s.vigente_hasta
      ? `No se te cobrará de nuevo. Mantienes acceso hasta el ${fmtDate(s.vigente_hasta)}, cuando vence tu período ya pagado.`
      : 'No se te cobrará de nuevo.',
    confirmLabel: 'Sí, cancelar',
    onConfirm: () => { cancelar.mutate(); close(); },
  });

  return (
    <div className="max-w-2xl flex flex-col gap-6">
      <div className="bg-card border border-border rounded-2xl p-6">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-base font-semibold text-foreground">Mi plan</h2>
          <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${s.activa ? 'bg-success-light text-success' : 'bg-danger-light text-danger'}`}>
            {s.activa ? 'Activa' : 'Vencida'}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-4 text-sm">
          <div>
            <p className="text-xs text-muted-foreground uppercase mb-1">Plan actual</p>
            <p className="font-medium text-foreground">{PLAN_LABEL[s.plan] ?? s.plan}</p>
          </div>
          {s.origen === 'logiq360' ? (
            <div>
              <p className="text-xs text-muted-foreground uppercase mb-1">Origen</p>
              <p className="font-medium text-foreground">Integración logiq360</p>
            </div>
          ) : (
            <>
              <div>
                <p className="text-xs text-muted-foreground uppercase mb-1">Vence</p>
                <p className="font-medium text-foreground">{s.vigente_hasta ? fmtDate(s.vigente_hasta) : 'Sin vencimiento'}</p>
              </div>
              {s.dias_restantes !== null && (
                <div>
                  <p className="text-xs text-muted-foreground uppercase mb-1">Días restantes</p>
                  <p className={`font-medium ${s.dias_restantes <= 7 ? 'text-danger' : 'text-foreground'}`}>{s.dias_restantes}</p>
                </div>
              )}
            </>
          )}
        </div>

        {s.cancelada && (
          <div className="mt-4 bg-warning-light border border-warning/30 rounded-xl px-4 py-3 flex items-center gap-3 text-sm">
            <span className="text-warning flex-1">
              No se renovará — pierdes el acceso {s.vigente_hasta ? `el ${fmtDate(s.vigente_hasta)}` : 'al vencer'}.
            </span>
            <button
              onClick={() => reactivar.mutate()}
              disabled={reactivar.isPending}
              className="text-sm font-semibold text-primary hover:underline disabled:opacity-50"
            >
              {reactivar.isPending ? 'Reactivando…' : 'Reactivar'}
            </button>
          </div>
        )}

        {/* Uso del plan: trabajadores activos frente al tope. */}
        <div className="mt-5">
          <div className="flex justify-between text-xs mb-1">
            <span className="text-muted-foreground uppercase">Trabajadores activos</span>
            <span className={`font-medium ${enTope ? 'text-danger' : 'text-foreground'}`}>
              {s.trabajadores_activos}{s.max_trabajadores != null ? ` de ${s.max_trabajadores}` : ' · sin tope'}
            </span>
          </div>
          {uso !== null && (
            <div
              role="progressbar"
              aria-label="Trabajadores activos frente al tope del plan"
              aria-valuenow={s.trabajadores_activos}
              aria-valuemin={0}
              aria-valuemax={s.max_trabajadores ?? undefined}
              className="h-2 bg-muted rounded-full overflow-hidden"
            >
              <div
                className={`h-full rounded-full ${enTope ? 'bg-danger' : uso >= 80 ? 'bg-warning' : 'bg-primary-600'}`}
                style={{ width: `${uso}%` }}
              />
            </div>
          )}
          {enTope && s.origen !== 'logiq360' && (
            <p className="text-xs text-danger mt-2">
              Llegaste al tope de tu plan. Para agregar más trabajadores, amplía tu plan abajo.
            </p>
          )}
        </div>

        {s.origen === 'logiq360' && (
          <p className="text-xs text-muted-foreground mt-4">
            Tu suscripción se gestiona a través de tu integración con logiq360 — no necesitas pagarla aquí.
          </p>
        )}
      </div>

      <div className="bg-card border border-border rounded-2xl p-6">
        <h2 className="text-base font-semibold text-foreground">Cómo calculamos los pagos</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Reglas completas de horas, recargos de ley, descuentos, auxilio de transporte y turnos, con un ejemplo numérico.
        </p>
        <button
          onClick={handleDescargarReglas}
          disabled={descargandoReglas}
          className="inline-flex items-center mt-3 text-sm font-medium px-4 py-2 rounded-xl bg-primary-600 text-white hover:bg-primary-700 disabled:opacity-50 transition-colors"
        >
          {descargandoReglas ? 'Descargando…' : 'Descargar PDF'}
        </button>
      </div>

      {s.origen !== 'logiq360' && (
        <div className="bg-card border border-border rounded-2xl p-6">
          <h2 className="text-sm font-semibold text-foreground mb-1">Renovar o ampliar plan</h2>
          <p className="text-xs text-muted-foreground mb-4">
            Al pagar, el plan elegido se activa de inmediato y tu suscripción se extiende por el período que pagues.
          </p>
          {link ? (
            <div className="flex flex-col gap-2">
              <a
                href={link.url}
                target="_blank"
                rel="noreferrer"
                className="text-sm text-primary hover:text-primary-600 font-medium break-all"
              >
                {link.url}
              </a>
              <p className="text-xs text-muted-foreground">
                Plan {PLAN_LABEL[link.plan] ?? link.plan} · Válido hasta {fmtDate(link.expira_at)} · {fmtCOP(link.monto_cop)}
              </p>
              <button
                onClick={() => setLink(null)}
                className="text-xs text-muted-foreground hover:text-foreground self-start transition-colors"
              >
                Generar nuevo link
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <fieldset className="flex flex-col gap-2">
                <legend className="sr-only">Plan</legend>
                {s.planes.map(p => (
                  <label
                    key={p.codigo}
                    className={`flex items-center gap-3 border rounded-xl px-4 py-3 text-sm transition-colors ${
                      !p.disponible ? 'cursor-not-allowed border-border bg-muted/50 grayscale opacity-60'
                      : elegido === p.codigo ? 'border-primary-600 bg-primary-50 cursor-pointer'
                      : 'border-border hover:bg-muted/40 cursor-pointer'}`}
                  >
                    <input
                      type="radio"
                      name="plan"
                      value={p.codigo}
                      checked={elegido === p.codigo}
                      disabled={!p.disponible}
                      onChange={() => setPlanElegido(p.codigo)}
                      className="accent-primary-600"
                    />
                    <div className="flex-1">
                      <p className="font-medium text-foreground">
                        {p.nombre}{p.codigo === s.plan && <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-primary-100 text-primary-600 text-[10px] font-semibold align-middle">Tu plan actual</span>}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {p.disponible ? describirPlan(p) : `No admite tus ${s.trabajadores_activos} trabajadores activos`}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="font-semibold text-foreground">{fmtCOP(p.precio_mensual_cop)}<span className="text-xs font-normal text-muted-foreground">/mes</span></p>
                      <p className="text-xs text-muted-foreground">o {fmtCOP(p.precio_anual_cop)}/año</p>
                    </div>
                  </label>
                ))}
              </fieldset>

              {soloDiferencia ? (
                <p className="text-sm text-foreground bg-primary-50 border border-primary-600/30 rounded-xl px-4 py-3">
                  Como ya tienes una suscripción vigente, solo pagas la diferencia por lo que te resta.
                  Tu fecha de vencimiento no cambia.
                </p>
              ) : (
                <>
              <fieldset className="flex flex-col gap-2">
                  <legend className="sr-only">Modalidad de pago</legend>
                  <label className={`flex items-center gap-3 border rounded-xl px-4 py-3 text-sm cursor-pointer transition-colors ${
                    meses === 1 ? 'border-primary-600 bg-primary-50' : 'border-border hover:bg-muted/40'}`}>
                    <input type="radio" name="modalidad" checked={meses === 1} onChange={() => setMeses(1)} className="accent-primary-600" />
                    <span className="flex-1 font-medium text-foreground">Mensual</span>
                    <span className="font-semibold text-foreground">{opcion ? fmtCOP(opcion.precio_mensual_cop) : '—'}</span>
                  </label>
                  <label className={`flex items-center gap-3 border rounded-xl px-4 py-3 text-sm cursor-pointer transition-colors ${
                    meses === 12 ? 'border-primary-600 bg-primary-50' : 'border-border hover:bg-muted/40'}`}>
                    <input type="radio" name="modalidad" checked={meses === 12} onChange={() => setMeses(12)} className="accent-primary-600" />
                    <div className="flex-1">
                      <p className="font-medium text-foreground">Anual · promoción</p>
                      <p className="text-xs text-muted-foreground">
                        12 meses{opcion ? ` — ahorras ${fmtCOP(opcion.precio_mensual_cop * 12 - opcion.precio_anual_cop)}` : ''}
                      </p>
                    </div>
                    <span className="font-semibold text-foreground">{opcion ? fmtCOP(opcion.precio_anual_cop) : '—'}</span>
                  </label>
                </fieldset>
                <p className="text-xs text-muted-foreground">
                  Si durante la vigencia superas el tope de trabajadores de tu plan, deberás pasar a un plan superior.
                </p>
                </>
              )}

              <div className="flex gap-3 items-end">
                <div className="flex-1 text-sm">
                  <p className="text-xs text-muted-foreground uppercase mb-1">Total</p>
                  <p className="font-semibold text-foreground">
                    {opcion ? fmtCOP(opcion.precio_cambio_cop ?? (meses === 12 ? opcion.precio_anual_cop : opcion.precio_mensual_cop)) : '—'}
                  </p>
                </div>
                <button
                  onClick={handleGenerar}
                  disabled={pagar.isPending || !opcion?.disponible}
                  className="text-sm font-medium px-4 py-2 rounded-xl bg-primary-600 text-white hover:bg-primary-700 disabled:opacity-50 transition-colors"
                >
                  {pagar.isPending ? 'Generando...' : esCambio ? `Pagar y cambiar a ${opcion?.nombre ?? ''}` : 'Generar link de pago'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {s.origen !== 'logiq360' && s.vigente_hasta && !s.cancelada && (
        <button
          onClick={handleCancelar}
          disabled={cancelar.isPending}
          className="self-center text-xs font-medium text-muted-foreground hover:text-foreground underline"
        >
          {cancelar.isPending ? 'Cancelando…' : 'Cancelar mi plan'}
        </button>
      )}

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
