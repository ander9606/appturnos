import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider, QueryCache } from '@tanstack/react-query';
import axios from 'axios';
import { Toaster, toast } from 'sonner';
import App from './App';
import { ErrorBoundary } from '@/shared/components/ErrorBoundary';
import '@fontsource-variable/inter';
import './index.css';

function getErrMsg(err: unknown) {
  return axios.isAxiosError(err)
    ? (err.response?.data?.message as string | undefined) ?? 'No se pudo cargar la información'
    : 'No se pudo cargar la información';
}

// Tras un deploy, los archivos de página que tenía esta pestaña (nombres con hash) ya no existen:
// al navegar a una ruta aún no abierta, el import() dinámico falla. Recargar trae el index nuevo,
// con los nombres vigentes. El freno (una recarga por minuto) evita un bucle si el servidor de verdad falla.
window.addEventListener('vite:preloadError', (e) => {
  try {
    const ultima = Number(sessionStorage.getItem('chunk-recarga') ?? 0);
    if (Date.now() - ultima < 60_000) return; // ya recargamos hace poco: dejar que ErrorBoundary lo muestre
    sessionStorage.setItem('chunk-recarga', String(Date.now()));
  } catch { /* sessionStorage bloqueado: recargar igual una vez es mejor que nada */ }
  e.preventDefault();
  window.location.reload();
});

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 60_000, retry: 1 } },
  // Sin esto, una petición fallida se veía igual que "no hay datos" — el usuario
  // nunca se enteraba de que fue un error de red, no una lista vacía real.
  queryCache: new QueryCache({
    onError: (err) => toast.error(getErrMsg(err)),
  }),
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <App />
        <Toaster richColors position="top-right" />
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>
);
