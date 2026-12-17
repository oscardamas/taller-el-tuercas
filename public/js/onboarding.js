import { state, normalizarTema } from './state.js';
import { fetchSeguro } from './api.js';
import {
  getValorElemento,
  setValorElemento,
  leerJsonSeguro,
  escapeHtml,
  esUrlImagenSegura,
  comprimirImagenArchivo
} from './utils.js';
import { aplicarTema, mostrarToast } from './ui.js';
import { aplicarBrandingTaller } from './branding.js';

let onbPasoActual = 1;
let onbMecanicosLista = [];
let onbPaquetesSugeridos = [];
let onOnboardingCompletadoCb = null;
let onbLogoSubidoEnSesionPublicId = '';

export function registrarOnOnboardingCompletado(fn) {
  onOnboardingCompletadoCb = fn;
}

export function limpiarLogoTemporalOnboarding() {
  const pid = onbLogoSubidoEnSesionPublicId;
  onbLogoSubidoEnSesionPublicId = '';
  if (pid && state.token) {
    fetchSeguro('/api/config/logo/eliminar', {
      method: 'POST',
      body: JSON.stringify({ public_id: pid })
    }).catch(() => {});
  }
}

export async function iniciarAsistenteOnboarding() {
  const overlay = document.getElementById('onboarding-overlay');
  const cardAdmin = document.getElementById('onb-wizard-card');
  const cardEspera = document.getElementById('onb-espera-admin-card');

  overlay?.classList.remove('hidden');

  if (state.rolUsuario !== 'admin') {
    cardAdmin?.classList.add('hidden');
    cardEspera?.classList.remove('hidden');
    return;
  }

  cardEspera?.classList.add('hidden');
  cardAdmin?.classList.remove('hidden');

  onbPasoActual = 1;
  onbMecanicosLista = [];
  onbPaquetesSugeridos = [];
  onbLogoSubidoEnSesionPublicId = '';
  actualizarPasoOnboardingUI();

  try {
    const res = await fetchSeguro('/api/onboarding/estado');
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      mostrarToast(data.error || 'No se pudo cargar la configuración inicial. Puedes llenar los datos o reintentar.', 'warning', 5000);
      return;
    }

    const cfg = data.config || {};
    setValorElemento('onb-nombre', cfg.nombre_taller || data.taller_nombre || '');
    setValorElemento('onb-subtitulo', cfg.subtitulo || '');
    setValorElemento('onb-tema', normalizarTema(cfg.tema_default));
    setValorElemento('onb-logo-url', cfg.logo_url || '');
    setValorElemento('onb-logo-public-id', cfg.logo_public_id || '');
    actualizarPreviewLogoOnb(cfg.logo_url || '');

    setValorElemento('onb-telefono', cfg.telefono || '');
    setValorElemento('onb-direccion', cfg.direccion || '');
    setValorElemento('onb-rfc', cfg.rfc || '');
    setValorElemento('onb-razon-social', cfg.razon_social || '');
    setValorElemento('onb-regimen-fiscal', cfg.regimen_fiscal || '');
    setValorElemento('onb-cp-fiscal', cfg.codigo_postal_fiscal || '');
    setValorElemento('onb-google-maps', cfg.google_maps_review_url || '');

    onbMecanicosLista = Array.isArray(data.mecanicos)
      ? data.mecanicos.map((m) => ({
          nombre: m.nombre,
          especialidad: m.especialidad || '',
          porcentaje_comision: Number(m.porcentaje_comision) || 0
        }))
      : [];

    onbPaquetesSugeridos = Array.isArray(data.paquetes_sugeridos) ? data.paquetes_sugeridos : [];
    renderizarMecanicosOnb();
    renderizarPaquetesSugeridosOnb();
  } catch (err) {
    console.error('Error cargando estado onboarding:', err);
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      mostrarToast('Error de conexión al cargar el asistente inicial. Verifica tu red y reintenta.', 'error', 5000);
    }
  }
}

function actualizarPreviewLogoOnb(url) {
  const img = document.getElementById('onb-logo-preview');
  const empty = document.getElementById('onb-logo-empty');
  const segura = esUrlImagenSegura(url) ? url : '';
  if (img && empty) {
    if (segura) {
      img.src = segura;
      img.classList.remove('hidden');
      empty.classList.add('hidden');
    } else {
      img.src = '';
      img.classList.add('hidden');
      empty.classList.remove('hidden');
    }
  }
}

export async function subirLogoOnboarding() {
  const inputFile = document.getElementById('onb-logo-archivo');
  const btn = document.getElementById('btn-onb-subir-logo');
  const estado = document.getElementById('onb-logo-estado');

  if (!inputFile || !inputFile.files || inputFile.files.length === 0) {
    mostrarToast('Selecciona una imagen (PNG, JPG o WEBP) primero.', 'warning');
    return;
  }

  if (btn) btn.disabled = true;
  if (estado) estado.textContent = 'Subiendo logo...';

  try {
    let archivo = inputFile.files[0];
    let nombreFinal = archivo.name || `logo_${Date.now()}.png`;
    if (!state.infraConfigGlobal?.cloudinaryActivo && archivo.size > 400 * 1024) {
      archivo = await comprimirImagenArchivo(archivo, 520, 0.82, { preservarTransparencia: true });
      const ext = archivo.type === 'image/webp' ? 'webp' : archivo.type === 'image/png' ? 'png' : 'jpg';
      nombreFinal = `logo_${Date.now()}.${ext}`;
    }

    const formData = new FormData();
    formData.append('logo', archivo, nombreFinal);

    const res = await fetchSeguro('/api/config/logo', {
      method: 'POST',
      body: formData
    });
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      if (estado) estado.textContent = '❌ Error al subir logo';
      mostrarToast(data.error || 'No se pudo subir el logo.', 'error');
      return;
    }

    if (onbLogoSubidoEnSesionPublicId && onbLogoSubidoEnSesionPublicId !== data.public_id) {
      limpiarLogoTemporalOnboarding();
    }
    onbLogoSubidoEnSesionPublicId = data.public_id || '';

    setValorElemento('onb-logo-url', data.url || '');
    setValorElemento('onb-logo-public-id', data.public_id || '');
    actualizarPreviewLogoOnb(data.url || '');
    inputFile.value = '';
    if (estado) estado.textContent = '✔ Logo cargado correctamente.';
  } catch (err) {
    if (estado) estado.textContent = '❌ Error al subir logo';
    console.error(err);
  } finally {
    if (btn) btn.disabled = false;
  }
}

export function quitarLogoOnboarding() {
  limpiarLogoTemporalOnboarding();
  setValorElemento('onb-logo-url', '');
  setValorElemento('onb-logo-public-id', '');
  actualizarPreviewLogoOnb('');
  const estado = document.getElementById('onb-logo-estado');
  if (estado) estado.textContent = '';
}

function actualizarPasoOnboardingUI() {
  [1, 2, 3].forEach((n) => {
    document.getElementById(`onb-step-${n}`)?.classList.toggle('hidden', n !== onbPasoActual);
    const pill = document.getElementById(`onb-pill-${n}`);
    if (pill) {
      pill.classList.toggle('active', n === onbPasoActual);
      pill.classList.toggle('done', n < onbPasoActual);
    }
  });
  document.getElementById('btn-onb-anterior')?.classList.toggle('hidden', onbPasoActual === 1);
  document.getElementById('btn-onb-siguiente')?.classList.toggle('hidden', onbPasoActual === 3);
  document.getElementById('btn-onb-finalizar')?.classList.toggle('hidden', onbPasoActual !== 3);
}

function validarPasoOnboarding(paso) {
  if (paso === 1) {
    const nombre = getValorElemento('onb-nombre').trim();
    if (nombre.length < 2) {
      mostrarToast('Ingresa el nombre de tu taller para continuar (mín. 2 caracteres).', 'warning');
      onbPasoActual = 1;
      actualizarPasoOnboardingUI();
      document.getElementById('onb-nombre')?.focus();
      return false;
    }
  }
  if (paso === 2) {
    const rfc = getValorElemento('onb-rfc').trim().toUpperCase().replace(/[^A-ZÑ&0-9]/g, '');
    if (rfc && (rfc.length < 12 || rfc.length > 13)) {
      mostrarToast('Si ingresas RFC, debe tener 12 o 13 caracteres.', 'warning');
      onbPasoActual = 2;
      actualizarPasoOnboardingUI();
      document.getElementById('onb-rfc')?.focus();
      return false;
    }
    const gmaps = getValorElemento('onb-google-maps').trim();
    if (gmaps && !/^https?:\/\/[^\s"'<>]+$/i.test(gmaps)) {
      mostrarToast('El enlace de Google Maps debe iniciar con https:// o http:// (o dejarse vacío).', 'warning');
      onbPasoActual = 2;
      actualizarPasoOnboardingUI();
      document.getElementById('onb-google-maps')?.focus();
      return false;
    }
  }
  return true;
}

export function avanzarPasoOnboarding() {
  if (!validarPasoOnboarding(onbPasoActual)) return;
  if (onbPasoActual < 3) {
    onbPasoActual += 1;
    actualizarPasoOnboardingUI();
  }
}

export function retrocederPasoOnboarding() {
  if (onbPasoActual > 1) {
    onbPasoActual -= 1;
    actualizarPasoOnboardingUI();
  }
}

export function agregarMecanicoOnboarding() {
  const nombre = getValorElemento('onb-mec-nombre').trim();
  const especialidad = getValorElemento('onb-mec-especialidad').trim();
  const comision = Math.min(100, Math.max(0, parseFloat(getValorElemento('onb-mec-comision')) || 0));

  if (nombre.length < 2) {
    mostrarToast('Escribe el nombre del mecánico (mínimo 2 caracteres).', 'warning');
    document.getElementById('onb-mec-nombre')?.focus();
    return;
  }
  if (onbMecanicosLista.some((m) => m.nombre.toLowerCase() === nombre.toLowerCase())) {
    mostrarToast('Ese mecánico ya está en la lista.', 'warning');
    return;
  }

  onbMecanicosLista.push({ nombre, especialidad, porcentaje_comision: comision });
  setValorElemento('onb-mec-nombre', '');
  setValorElemento('onb-mec-especialidad', '');
  setValorElemento('onb-mec-comision', '');
  renderizarMecanicosOnb();
  document.getElementById('onb-mec-nombre')?.focus();
}

export function eliminarMecanicoOnboarding(idx) {
  onbMecanicosLista.splice(Number(idx), 1);
  renderizarMecanicosOnb();
}

function renderizarMecanicosOnb() {
  const cont = document.getElementById('onb-lista-mecanicos');
  if (!cont) return;
  if (onbMecanicosLista.length === 0) {
    cont.innerHTML =
      '<p style="color: var(--text-muted); font-size: 0.84rem; margin: 6px 0;">Agrega al menos 1 mecánico arriba para poder asignar órdenes y citas.</p>';
    return;
  }
  cont.innerHTML = onbMecanicosLista
    .map(
      (m, idx) => `
      <div class="ref-item">
        <span>👨‍🔧 <strong>${escapeHtml(m.nombre)}</strong>${m.especialidad ? ` <small style="color: var(--text-muted);">· ${escapeHtml(m.especialidad)}</small>` : ''}${m.porcentaje_comision > 0 ? ` <span class="plate-pill">${m.porcentaje_comision}% com.</span>` : ''}</span>
        <button type="button" class="ref-item-btn-del" data-action="onb-del-mecanico" data-index="${idx}">Quitar</button>
      </div>
    `
    )
    .join('');
}

function renderizarPaquetesSugeridosOnb() {
  const cont = document.getElementById('onb-lista-paquetes');
  if (!cont) return;
  cont.innerHTML = onbPaquetesSugeridos
    .map(
      (p, idx) => `
      <div class="onb-pkg-card">
        <label class="checkbox-inline" style="margin: 0; align-items: flex-start;">
          <input type="checkbox" class="js-onb-pkg-chk" data-index="${idx}" checked>
          <span style="flex: 1;">
            <strong>${escapeHtml(p.nombre)}</strong>
            <small style="display: block; color: var(--text-muted); margin-top: 2px;">${escapeHtml(p.trabajo_realizado)}</small>
          </span>
        </label>
        <div style="display: flex; align-items: center; gap: 6px; margin-top: 8px; padding-left: 26px;">
          <span style="font-size: 0.8rem; color: var(--text-muted);">Mano de obra ($):</span>
          <input type="number" class="js-onb-pkg-precio" data-index="${idx}" min="0" step="10" value="${Number(p.costo_mano_obra) || 0}" style="width: 110px; padding: 5px 8px;" aria-label="Costo mano de obra ${escapeHtml(p.nombre)}">
        </div>
      </div>
    `
    )
    .join('');
}

export async function finalizarOnboarding(e) {
  e.preventDefault();

  // Evita envío prematuro al pulsar Enter en Paso 1 o Paso 2: avanza al siguiente paso
  if (onbPasoActual < 3) {
    avanzarPasoOnboarding();
    return;
  }

  if (!validarPasoOnboarding(1) || !validarPasoOnboarding(2)) {
    return;
  }

  // Si el usuario escribió un mecánico en el input sin presionar "+ Agregar", incluirlo automáticamente
  const mecPendiente = getValorElemento('onb-mec-nombre').trim();
  if (mecPendiente.length >= 2 && !onbMecanicosLista.some((m) => m.nombre.toLowerCase() === mecPendiente.toLowerCase())) {
    onbMecanicosLista.push({
      nombre: mecPendiente,
      especialidad: getValorElemento('onb-mec-especialidad').trim(),
      porcentaje_comision: Math.min(100, Math.max(0, parseFloat(getValorElemento('onb-mec-comision')) || 0))
    });
    renderizarMecanicosOnb();
  }

  if (onbMecanicosLista.length === 0) {
    mostrarToast('Registra al menos un mecánico para terminar la configuración inicial.', 'warning');
    document.getElementById('onb-mec-nombre')?.focus();
    return;
  }

  const paquetesSeleccionados = [];
  document.querySelectorAll('.js-onb-pkg-chk').forEach((chk) => {
    if (!chk.checked) return;
    const idx = Number(chk.dataset.index);
    const base = onbPaquetesSugeridos[idx];
    if (!base) return;
    const inpPrecio = document.querySelector(`.js-onb-pkg-precio[data-index="${idx}"]`);
    const precio = Math.max(0, parseFloat(inpPrecio?.value) || 0);
    paquetesSeleccionados.push({
      ...base,
      costo_mano_obra: precio
    });
  });

  const payload = {
    nombre_taller: getValorElemento('onb-nombre').trim(),
    subtitulo: getValorElemento('onb-subtitulo').trim(),
    logo_url: getValorElemento('onb-logo-url').trim(),
    logo_public_id: getValorElemento('onb-logo-public-id').trim(),
    tema_default: normalizarTema(getValorElemento('onb-tema', 'slate')),
    telefono: getValorElemento('onb-telefono').trim(),
    direccion: getValorElemento('onb-direccion').trim(),
    rfc: getValorElemento('onb-rfc').trim().toUpperCase(),
    razon_social: getValorElemento('onb-razon-social').trim(),
    regimen_fiscal: getValorElemento('onb-regimen-fiscal').trim(),
    codigo_postal_fiscal: getValorElemento('onb-cp-fiscal').trim(),
    google_maps_review_url: getValorElemento('onb-google-maps').trim(),
    mecanicos: onbMecanicosLista,
    paquetes: paquetesSeleccionados
  };

  const btn = document.getElementById('btn-onb-finalizar');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Configurando tu taller...';
  }

  try {
    const res = await fetchSeguro('/api/onboarding/completar', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      mostrarToast(data.error || 'No se pudo completar la configuración.', 'error');
      return;
    }

    onbLogoSubidoEnSesionPublicId = '';
    state.onboardingCompletado = true;
    if (data.config) {
      aplicarBrandingTaller(data.config);
      aplicarTema(data.config.tema_default, true);
    }

    document.getElementById('onboarding-overlay')?.classList.add('hidden');
    mostrarToast(data.message || '¡Taller configurado y listo para operar!', 'success', 4500);

    if (typeof onOnboardingCompletadoCb === 'function') {
      onOnboardingCompletadoCb();
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error(err);
      mostrarToast('Error de conexión al guardar la configuración inicial.', 'error');
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '🚀 Finalizar Configuración y Abrir Taller';
    }
  }
}
