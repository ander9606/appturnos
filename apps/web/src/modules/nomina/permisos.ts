import { useAuthStore } from '@/modules/auth/authStore';

/** Gestión de nómina. Lee el rol sin hook para poder usarlo dentro de JSX condicional. */
export function puedeGestionarNomina(): boolean {
  const rol = useAuthStore.getState().usuario?.rol;
  return rol === 'admin_empresa' || rol === 'jefe_nomina';
}

/** Generar cuentas de cobro sin cerrar el período: decisión solo del admin (la ruta también lo exige). */
export function esAdminEmpresa(): boolean {
  return useAuthStore.getState().usuario?.rol === 'admin_empresa';
}
