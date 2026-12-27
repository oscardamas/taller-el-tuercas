import { state, normalizarTema } from './state.js';
import { esUrlImagenSegura } from './utils.js';

const hooksCierreModales = [];
let confirmResolver = null;
let confirmInputHandler = null;
let confirmRetornarDetalle = false;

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

// --- MODAL DE CONFIRMACIÓN PERSONALIZADO (con soporte de confirmación escrita y casilla opcional) ---
export function confirmarAccion({
  titulo = 'Confirmar acción',
  mensaje = '¿Deseas continuar?',
  textoConfirmar = 'Confirmar',
  peligroso = false,
  textoRequerido = '',
  etiquetaRequerido = '',
  checkboxTexto = '',
  checkboxDefault = false,
  retornarDetalle = false
} = {}) {
  const modal = document.getElementById('modal-confirmar');
  const tituloEl = document.getElementById('confirm-titulo');
  const msgEl = document.getElementById('confirm-mensaje');
  const btnOk = document.getElementById('btn-confirm-aceptar');
  const btnCancel = document.getElementById('btn-confirm-cancelar');
  const inputWrap = document.getElementById('confirm-input-wrap');
  const inputLabel = document.getElementById('confirm-input-label');
  const inputEl = document.getElementById('confirm-input');
  const chkWrap = document.getElementById('confirm-checkbox-wrap');
  const chkEl = document.getElementById('confirm-checkbox');
  const chkLabel = document.getElementById('confirm-checkbox-label');

  if (!modal || !btnOk || !btnCancel) {
    const ok = window.confirm(mensaje);
    return Promise.resolve(retornarDetalle ? { confirmado: ok, checkboxMarcado: Boolean(checkboxDefault) } : ok);
  }

  // Si había una confirmación previa abierta, cancelarla limpiamente
  if (confirmResolver) {
    confirmResolver(confirmRetornarDetalle ? { confirmado: false, checkboxMarcado: false } : false);
    confirmResolver = null;
  }

  if (inputEl && confirmInputHandler) {
    inputEl.removeEventListener('input', confirmInputHandler);
    confirmInputHandler = null;
  }

  confirmRetornarDetalle = Boolean(retornarDetalle);

  if (tituloEl) tituloEl.textContent = titulo;
  if (msgEl) msgEl.textContent = mensaje;
  btnOk.textContent = textoConfirmar;
  btnOk.classList.toggle('btn-danger', Boolean(peligroso));
  btnOk.classList.toggle('btn-approve', !peligroso);

  const chkTxt = String(checkboxTexto || '').trim();
  if (chkTxt && chkWrap && chkEl) {
    chkWrap.classList.remove('hidden');
    if (chkLabel) chkLabel.textContent = chkTxt;
    chkEl.checked = Boolean(checkboxDefault);
  } else {
    chkWrap?.classList.add('hidden');
    if (chkEl) chkEl.checked = false;
  }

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
  const chkWrap = document.getElementById('confirm-checkbox-wrap');
  const chkEl = document.getElementById('confirm-checkbox');
  if (aceptado && btnOk && btnOk.disabled) return;
  const checkboxMarcado = Boolean(chkEl && !chkWrap?.classList.contains('hidden') && chkEl.checked);
  if (inputEl && confirmInputHandler) {
    inputEl.removeEventListener('input', confirmInputHandler);
    confirmInputHandler = null;
  }
  if (inputEl) inputEl.value = '';
  inputWrap?.classList.add('hidden');
  chkWrap?.classList.add('hidden');
  if (chkEl) chkEl.checked = false;
  if (btnOk) btnOk.disabled = false;
  if (modal) modal.classList.add('hidden');
  if (confirmResolver) {
    const fn = confirmResolver;
    const devolverDetalle = confirmRetornarDetalle;
    confirmResolver = null;
    confirmRetornarDetalle = false;
    fn(devolverDetalle ? { confirmado: Boolean(aceptado), checkboxMarcado } : Boolean(aceptado));
  }
}

// --- PAGINACIÓN VISUAL REUTILIZABLE PARA LISTAS Y TABLAS ---
export function renderizarBarraPaginacion(
  contenedorId,
  {
    paginaActual = 1,
    totalPaginas = 1,
    totalItems = 0,
    inicio = 0,
    fin = 0,
    dataAction = '',
    etiqueta = 'registros'
  } = {}
) {
  const cont = document.getElementById(contenedorId);
  if (!cont) return;

  if (totalItems <= 0) {
    cont.innerHTML = '';
    return;
  }

  const pag = Math.max(1, Math.min(paginaActual, totalPaginas));
  const botonesPagina = [];

  if (totalPaginas > 1) {
    const ventana = 2;
    const minP = Math.max(1, pag - ventana);
    const maxP = Math.min(totalPaginas, pag + ventana);

    if (minP > 1) {
      botonesPagina.push(
        `<button type="button" class="btn btn-secondary btn-sm" data-action="${dataAction}" data-pagina="1">1</button>`
      );
      if (minP > 2) botonesPagina.push('<span style="color: var(--text-muted); padding: 0 4px;">…</span>');
    }
    for (let i = minP; i <= maxP; i++) {
      botonesPagina.push(
        `<button type="button" class="btn ${i === pag ? '' : 'btn-secondary'} btn-sm" data-action="${dataAction}" data-pagina="${i}" ${i === pag ? 'aria-current="page"' : ''}>${i}</button>`
      );
    }
    if (maxP < totalPaginas) {
      if (maxP < totalPaginas - 1) {
        botonesPagina.push('<span style="color: var(--text-muted); padding: 0 4px;">…</span>');
      }
      botonesPagina.push(
        `<button type="button" class="btn btn-secondary btn-sm" data-action="${dataAction}" data-pagina="${totalPaginas}">${totalPaginas}</button>`
      );
    }
  }

  cont.innerHTML = `
    <span class="pagination-info">Mostrando <strong>${inicio}–${fin}</strong> de <strong>${totalItems}</strong> ${etiqueta} (Página ${pag} de ${totalPaginas})</span>
    ${
      totalPaginas > 1
        ? `<div class="pagination-actions">
             <button type="button" class="btn btn-secondary btn-sm" ${pag <= 1 ? 'disabled' : ''} data-action="${dataAction}" data-pagina="${pag - 1}">⬅ Anterior</button>
             ${botonesPagina.join('')}
             <button type="button" class="btn btn-secondary btn-sm" ${pag >= totalPaginas ? 'disabled' : ''} data-action="${dataAction}" data-pagina="${pag + 1}">Siguiente ➡</button>
           </div>`
        : ''
    }
  `;
}

export function abrirModalAyuda() {
  document.getElementById('modal-ayuda')?.classList.remove('hidden');
}

// --- PANEL LATERAL IZQUIERDO: OCULTAR / MOSTRAR (con persistencia por equipo) ---
const CLAVE_SIDEBAR_STORAGE = 'taller_sidebar_hidden';

export function aplicarEstadoSidebar(oculto, guardar = true) {
  const shell = document.getElementById('app-shell') || document.querySelector('.app-shell');
  const btnTop = document.getElementById('btn-toggle-sidebar');
  const labelTop = document.getElementById('topbar-sidebar-label');
  const sidebar = document.getElementById('app-sidebar');
  const estaOculto = Boolean(oculto);

  shell?.classList.toggle('sidebar-hidden', estaOculto);
  if (sidebar) {
    sidebar.setAttribute('aria-hidden', estaOculto ? 'true' : 'false');
  }
  if (btnTop) {
    btnTop.setAttribute('aria-expanded', estaOculto ? 'false' : 'true');
    btnTop.title = estaOculto ? 'Mostrar panel lateral (Ctrl+B)' : 'Ocultar panel lateral (Ctrl+B)';
    btnTop.setAttribute(
      'aria-label',
      estaOculto ? 'Mostrar panel lateral de módulos' : 'Ocultar panel lateral de módulos'
    );
  }
  if (labelTop) {
    labelTop.classList.toggle('hidden', !estaOculto);
  }
  if (guardar) {
    try {
      localStorage.setItem(CLAVE_SIDEBAR_STORAGE, estaOculto ? '1' : '0');
    } catch (e) {}
  }
}

export function toggleSidebar() {
  const shell = document.getElementById('app-shell') || document.querySelector('.app-shell');
  const ocultoActual = Boolean(shell?.classList.contains('sidebar-hidden'));
  aplicarEstadoSidebar(!ocultoActual, true);
}

export function inicializarSidebar() {
  let ocultoGuardado = false;
  try {
    ocultoGuardado = localStorage.getItem(CLAVE_SIDEBAR_STORAGE) === '1';
  } catch (e) {}
  aplicarEstadoSidebar(ocultoGuardado, false);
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
