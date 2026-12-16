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

  const esFormData = options.body instanceof FormData;
  const headers = {
    Authorization: `Bearer ${state.token}`,
    ...(esFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(options.headers || {})
  };
  const config = { ...options, headers };

  const res = await fetch(url, config);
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
    if (
      (errData.codigo === 'TALLER_BLOQUEADO' ||
        errData.codigo === 'USUARIO_BLOQUEADO' ||
        errData.codigo === 'TALLER_INEXISTENTE') &&
      onUnauthorizedCallback
    ) {
      onUnauthorizedCallback();
    }
    mostrarToast(errData.error || 'No tienes permisos para realizar esta acción.', 'error', 5000);
    throw new Error('Sin permisos');
  }
  return res;
}
