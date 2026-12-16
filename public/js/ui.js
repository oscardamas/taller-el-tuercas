import { normalizarTema } from './state.js';
import { esUrlImagenSegura } from './utils.js';

const hooksCierreModales = [];
let confirmResolver = null;

export function registrarHookCierreModales(fn) {
  if (typeof fn === 'function') {
    hooksCierreModales.push(fn);
  }
}

// --- GESTIÓN DE TEMAS VISUALES (Claro, Oscuro y Gris Oscuro) ---
export function aplicarTema(tema, guardarPreferencia = true) {
  const temaFinal = normalizarTema(tema);
  document.documentElement.setAttribute('data-theme', temaFinal);
  if (guardarPreferencia) {
    localStorage.setItem('taller_tema', temaFinal);
  }

  const selLogin = document.getElementById('select-tema-login');
  const selApp = document.getElementById('select-tema-app');
  const selSa = document.getElementById('select-tema-superadmin');
  if (selLogin) selLogin.value = temaFinal;
  if (selApp) selApp.value = temaFinal;
  if (selSa) selSa.value = temaFinal;
}

export function cambiarTema(tema) {
  aplicarTema(tema, true);
}

export function inicializarTema() {
  const guardado = localStorage.getItem('taller_tema');
  const normalizado = normalizarTema(guardado);
  if (guardado && guardado !== normalizado) {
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

// --- MODAL DE CONFIRMACIÓN PERSONALIZADO (reemplazo moderno de confirm()) ---
export function confirmarAccion({
  titulo = 'Confirmar acción',
  mensaje = '¿Deseas continuar?',
  textoConfirmar = 'Confirmar',
  peligroso = false
} = {}) {
  const modal = document.getElementById('modal-confirmar');
  const tituloEl = document.getElementById('confirm-titulo');
  const msgEl = document.getElementById('confirm-mensaje');
  const btnOk = document.getElementById('btn-confirm-aceptar');
  const btnCancel = document.getElementById('btn-confirm-cancelar');

  if (!modal || !btnOk || !btnCancel) {
    return Promise.resolve(window.confirm(mensaje));
  }

  // Si había una confirmación previa abierta, cancelarla limpiamente
  if (confirmResolver) {
    confirmResolver(false);
    confirmResolver = null;
  }

  if (tituloEl) tituloEl.textContent = titulo;
  if (msgEl) msgEl.textContent = mensaje;
  btnOk.textContent = textoConfirmar;
  btnOk.classList.toggle('btn-danger', Boolean(peligroso));
  btnOk.classList.toggle('btn-approve', !peligroso);

  modal.classList.remove('hidden');
  setTimeout(() => btnOk.focus(), 30);

  return new Promise((resolve) => {
    confirmResolver = resolve;
  });
}

export function resolverConfirmModal(aceptado) {
  const modal = document.getElementById('modal-confirmar');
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

  const ids = [
    'modal-cliente',
    'modal-vehiculo',
    'modal-servicio',
    'modal-usuarios',
    'modal-cambiar-password',
    'modal-reset-password',
    'modal-config-taller',
    'modal-producto-inventario',
    'modal-paquete',
    'modal-pagos',
    'modal-dvi',
    'modal-gasto',
    'modal-cita',
    'modal-reagendar-cita'
  ];
  ids.forEach((id) => document.getElementById(id)?.classList.add('hidden'));
  document.querySelectorAll('.modal:not(#modal-confirmar):not(#modal-lightbox)').forEach((el) => {
    el.classList.add('hidden');
  });
  cerrarLightbox();
}

export function inicializarInteraccionesModales() {
  document.getElementById('btn-confirm-aceptar')?.addEventListener('click', () => resolverConfirmModal(true));
  document.getElementById('btn-confirm-cancelar')?.addEventListener('click', () => resolverConfirmModal(false));

  // Cerrar modales al hacer clic fuera del cuadro (backdrop)
  document.querySelectorAll('.modal').forEach((modalEl) => {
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

  // Cerrar el modal superior con tecla Escape
  document.addEventListener('keydown', (e) => {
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
