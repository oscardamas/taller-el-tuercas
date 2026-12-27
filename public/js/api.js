import { state } from './state.js';
import { leerJsonSeguro } from './utils.js';
import { mostrarToast } from './ui.js';

let onUnauthorizedCallback = null;
let ultimoAviso401Ms = 0;

export function registrarOnUnauthorized(fn) {
  onUnauthorizedCallback = fn;
}

export async function fetchSeguro(url, options = {}) {
  if (!state.token) {
    if (onUnauthorizedCallback) onUnauthorizedCallback();
    throw new Error('Sin sesión activa');
  }

  const tokenUsado = state.token;
  const esFormData = options.body instanceof FormData;
  const headers = {
    Authorization: `Bearer ${tokenUsado}`,
    ...(esFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(options.headers || {})
  };
  const config = { cache: 'no-store', ...options, headers };

  const res = await fetch(url, config);

  // Ignorar respuestas tardías de una sesión o taller anterior para jamás mezclar avisos entre talleres
  if (state.token !== tokenUsado) {
    throw new Error('No autorizado');
  }

  if (res.status === 401) {
    const errData = await leerJsonSeguro(res);
    if (onUnauthorizedCallback) onUnauthorizedCallback();
    const ahora = Date.now();
    if (ahora - ultimoAviso401Ms > 3000) {
      ultimoAviso401Ms = ahora;
      mostrarToast(errData.error || 'Tu sesión ha expirado. Inicia sesión nuevamente.', 'warning', 5000);
    }
    throw new Error('No autorizado');
  }
  if (res.status === 403) {
    const errData = await leerJsonSeguro(res);
    const esBloqueoCuentaOTaller =
      errData.codigo === 'TALLER_BLOQUEADO' ||
      errData.codigo === 'USUARIO_BLOQUEADO' ||
      errData.codigo === 'TALLER_INEXISTENTE';

    if (esBloqueoCuentaOTaller) {
      if (onUnauthorizedCallback) {
        onUnauthorizedCallback({ avisoBloqueo: errData });
      }
      throw new Error('Sin permisos');
    }

    mostrarToast(errData.error || 'No tienes permisos para realizar esta acción.', 'error', 4500);
    throw new Error('Sin permisos');
  }
  return res;
}
