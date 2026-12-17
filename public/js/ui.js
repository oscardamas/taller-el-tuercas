import { state, normalizarTema } from './state.js';
import { esUrlImagenSegura } from './utils.js';

const hooksCierreModales = [];
let confirmResolver = null;
let confirmInputHandler = null;

export function registrarHookCierreModales(fn) {
  if (typeof fn === 'function') {
    hooksCierreModales.push(fn);
  }
}

function obtenerClaveTemaStorage() {
  return state.tallerIdActual ? `taller_tema_${state.tallerIdActual}` : 'taller_tema';
}

// --- GESTIÓN DE TEMAS VISUALES (Claro, Oscuro y Gris Oscuro, aislado por taller) ---
export function aplicarTema(tema, guardarPreferencia = true) {
  const temaFinal = normalizarTema(tema);
  document.documentElement.setAttribute('data-theme', temaFinal);
  if (guardarPreferencia) {
    localStorage.setItem(obtenerClaveTemaStorage(), temaFinal);
    if (!state.tallerIdActual) {
      localStorage.setItem('taller_tema', temaFinal);
    }
  }

  const selLogin = document.getElementById('select-tema-login');
  const selApp = document.getElementById('select-tema-app');
  const selSa = document.getElementById('select-tema-superadmin');
  if (selLogin) selLogin.value = temaFinal;
  if (selApp) selApp.value = temaFinal;
  if (selSa) selSa.value = temaFinal;
}

export function aplicarTemaParaTallerActual(temaDefault = 'slate') {
  const clave = obtenerClaveTemaStorage();
  const preferenciaTaller = localStorage.getItem(clave);
  const temaElegido = preferenciaTaller ? normalizarTema(preferenciaTaller) : normalizarTema(temaDefault);
  aplicarTema(temaElegido, false);
}

export function tieneTemaGuardadoTallerActual() {
  return Boolean(localStorage.getItem(obtenerClaveTemaStorage()));
}

export function cambiarTema(tema) {
  aplicarTema(tema, true);
}

export function inicializarTema() {
  const lastId = localStorage.getItem('taller_last_id') || '';
  const guardado = (lastId ? localStorage.getItem(`taller_tema_${lastId}`) : '') || localStorage.getItem('taller_tema');
  const normalizado = normalizarTema(guardado);
  if (!lastId && guardado && guardado !== normalizado) {
    localStorage.setItem('taller_tema', normalizado);
  }
  aplicarTema(normalizado, false);
}

// --- NOTIFICACIONES TOAST (reemplazo moderno de alert()) ---
export function limpiarToasts() {
  const contenedor = document.getElementById('toast-container');
  if (contenedor) contenedor.innerHTML = '';
}

export function mostrarToast(mensaje, tipo = 'info', duracionMs = 4000) {
  const contenedor = document.getElementById('toast-container');
  if (!contenedor) {
    console.log(`[${tipo}]`, mensaje);
    return;
  }

  const iconos = {
    success: '✅',
    error: '❌',
    warning: '⚠️',
    info: 'ℹ️'
  };

  const toast = document.createElement('div');
  toast.className = `toast-item toast-${tipo}`;
  toast.setAttribute('role', tipo === 'error' ? 'alert' : 'status');

  const spanIcon = document.createElement('span');
  spanIcon.className = 'toast-icon';
  spanIcon.textContent = iconos[tipo] || iconos.info;

  const spanMsg = document.createElement('span');
  spanMsg.className = 'toast-msg';
  spanMsg.textContent = String(mensaje || '');

  const btnClose = document.createElement('button');
  btnClose.type = 'button';
  btnClose.className = 'toast-close';
  btnClose.setAttribute('aria-label', 'Cerrar notificación');
  btnClose.textContent = '✖';

  const quitar = () => {
    toast.classList.add('toast-leaving');
    setTimeout(() => toast.remove(), 220);
  };

  btnClose.addEventListener('click', quitar);
  toast.append(spanIcon, spanMsg, btnClose);
  contenedor.appendChild(toast);

  if (duracionMs > 0) {
    setTimeout(quitar, duracionMs);
  }
}

// --- MODAL DE CONFIRMACIÓN PERSONALIZADO (con soporte de confirmación escrita para borrados críticos) ---
export function confirmarAccion({
  titulo = 'Confirmar acción',
  mensaje = '¿Deseas continuar?',
  textoConfirmar = 'Confirmar',
  peligroso = false,
  textoRequerido = '',
  etiquetaRequerido = ''
} = {}) {
  const modal = document.getElementById('modal-confirmar');
  const tituloEl = document.getElementById('confirm-titulo');
  const msgEl = document.getElementById('confirm-mensaje');
  const btnOk = document.getElementById('btn-confirm-aceptar');
  const btnCancel = document.getElementById('btn-confirm-cancelar');
  const inputWrap = document.getElementById('confirm-input-wrap');
  const inputLabel = document.getElementById('confirm-input-label');
  const inputEl = document.getElementById('confirm-input');

  if (!modal || !btnOk || !btnCancel) {
    return Promise.resolve(window.confirm(mensaje));
  }

  // Si había una confirmación previa abierta, cancelarla limpiamente
  if (confirmResolver) {
    confirmResolver(false);
    confirmResolver = null;
  }

  if (inputEl && confirmInputHandler) {
    inputEl.removeEventListener('input', confirmInputHandler);
    confirmInputHandler = null;
  }

  if (tituloEl) tituloEl.textContent = titulo;
  if (msgEl) msgEl.textContent = mensaje;
  btnOk.textContent = textoConfirmar;
  btnOk.classList.toggle('btn-danger', Boolean(peligroso));
  btnOk.classList.toggle('btn-approve', !peligroso);

  const reqLimpio = String(textoRequerido || '').trim();
  if (reqLimpio && inputWrap && inputEl) {
    inputWrap.classList.remove('hidden');
    if (inputLabel) {
      inputLabel.textContent =
        etiquetaRequerido || `Para confirmar, escribe exactamente "${reqLimpio}":`;
    }
    inputEl.value = '';
    inputEl.placeholder = reqLimpio;
    btnOk.disabled = true;
    confirmInputHandler = () => {
      const okTexto = inputEl.value.trim().toLowerCase() === reqLimpio.toLowerCase();
      btnOk.disabled = !okTexto;
    };
    inputEl.addEventListener('input', confirmInputHandler);
  } else {
    inputWrap?.classList.add('hidden');
    if (inputEl) inputEl.value = '';
    btnOk.disabled = false;
  }

  modal.classList.remove('hidden');
  setTimeout(() => {
    if (reqLimpio && inputEl) inputEl.focus();
    else if (peligroso) btnCancel.focus();
    else btnOk.focus();
  }, 30);

  return new Promise((resolve) => {
    confirmResolver = resolve;
  });
}

export function resolverConfirmModal(aceptado) {
  const modal = document.getElementById('modal-confirmar');
  const btnOk = document.getElementById('btn-confirm-aceptar');
  const inputWrap = document.getElementById('confirm-input-wrap');
  const inputEl = document.getElementById('confirm-input');
  if (aceptado && btnOk && btnOk.disabled) return;
  if (inputEl && confirmInputHandler) {
    inputEl.removeEventListener('input', confirmInputHandler);
    confirmInputHandler = null;
  }
  if (inputEl) inputEl.value = '';
  inputWrap?.classList.add('hidden');
  if (btnOk) btnOk.disabled = false;
  if (modal) modal.classList.add('hidden');
  if (confirmResolver) {
    const fn = confirmResolver;
    confirmResolver = null;
    fn(Boolean(aceptado));
  }
}

// --- LIGHTBOX ---
export function abrirLightbox(url, caption = '') {
  if (!esUrlImagenSegura(url)) return;
  const img = document.getElementById('lightbox-img');
  const cap = document.getElementById('lightbox-caption');
  if (img) img.src = url;
  if (cap) cap.innerText = caption;
  document.getElementById('modal-lightbox')?.classList.remove('hidden');
}

export function cerrarLightbox() {
  document.getElementById('modal-lightbox')?.classList.add('hidden');
  const img = document.getElementById('lightbox-img');
  if (img) img.src = '';
}

// --- CIERRE CENTRALIZADO DE MODALES (con soporte de limpieza al cancelar) ---
export function cerrarModales({ cancelado = false } = {}) {
  if (cancelado) {
    hooksCierreModales.forEach((fn) => {
      try {
        fn();
      } catch (e) {}
    });
  }

  document.querySelectorAll('.modal:not(#modal-confirmar):not(#modal-lightbox)').forEach((el) => {
    el.classList.add('hidden');
  });
  cerrarLightbox();
}

function obtenerModalSuperiorVisible() {
  const visibles = Array.from(document.querySelectorAll('.modal:not(.hidden)'));
  if (visibles.length === 0) return null;
  visibles.sort((a, b) => {
    const za = parseInt(getComputedStyle(a).zIndex, 10) || 0;
    const zb = parseInt(getComputedStyle(b).zIndex, 10) || 0;
    return zb - za;
  });
  return visibles[0];
}

export function inicializarInteraccionesModales() {
  document.getElementById('btn-confirm-aceptar')?.addEventListener('click', () => resolverConfirmModal(true));
  document.getElementById('btn-confirm-cancelar')?.addEventListener('click', () => resolverConfirmModal(false));

  // Reinicia scrollTop al abrir cualquier modal largo
  const modalObserver = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.type === 'attributes' && m.attributeName === 'class') {
        const el = m.target;
        if (el.classList.contains('modal') && !el.classList.contains('hidden')) {
          const content = el.querySelector('.modal-content');
          if (content) content.scrollTop = 0;
        }
      }
    }
  });
  document.querySelectorAll('.modal').forEach((modalEl) => {
    modalObserver.observe(modalEl, { attributes: true, attributeFilter: ['class'] });
    modalEl.addEventListener('click', (e) => {
      if (e.target !== modalEl) return;
      if (modalEl.id === 'modal-lightbox') {
        cerrarLightbox();
      } else if (modalEl.id === 'modal-confirmar') {
        resolverConfirmModal(false);
      } else if (modalEl.id === 'modal-reset-password') {
        modalEl.classList.add('hidden');
      } else {
        cerrarModales({ cancelado: true });
      }
    });
  });

  // Cerrar el modal superior con tecla Escape + Focus-Trap con Tab dentro del modal activo
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      const modalActivo = obtenerModalSuperiorVisible();
      if (!modalActivo) return;
      const focusables = Array.from(
        modalActivo.querySelectorAll(
          'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => el.offsetParent !== null);
      if (focusables.length === 0) return;
      const primero = focusables[0];
      const ultimo = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === primero) {
        e.preventDefault();
        ultimo.focus();
      } else if (!e.shiftKey && document.activeElement === ultimo) {
        e.preventDefault();
        primero.focus();
      }
      return;
    }

    if (e.key !== 'Escape') return;
    const confirmModal = document.getElementById('modal-confirmar');
    if (confirmModal && !confirmModal.classList.contains('hidden')) {
      resolverConfirmModal(false);
      return;
    }
    const resetModal = document.getElementById('modal-reset-password');
    if (resetModal && !resetModal.classList.contains('hidden')) {
      resetModal.classList.add('hidden');
      return;
    }
    const lightbox = document.getElementById('modal-lightbox');
    if (lightbox && !lightbox.classList.contains('hidden')) {
      cerrarLightbox();
      return;
    }
    const abierto = document.querySelector('.modal:not(.hidden)');
    if (abierto) {
      cerrarModales({ cancelado: true });
    }
  });
}
