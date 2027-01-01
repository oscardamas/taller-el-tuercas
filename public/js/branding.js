import { state, normalizarTema } from './state.js';
import {
  obtenerNombreTaller,
  obtenerSubtituloTaller,
  obtenerContactoTallerLinea,
  esUrlImagenSegura,
  leerJsonSeguro,
  setValorElemento,
  getValorElemento,
  escapeHtml,
  validarRFCFiscalFrontend,
  validarCodigoPostalFiscalFrontend,
  comprimirImagenArchivo
} from './utils.js';
import { fetchSeguro } from './api.js';
import {
  aplicarTema,
  aplicarTemaParaTallerActual,
  tieneTemaGuardadoTallerActual,
  cerrarModales,
  mostrarToast
} from './ui.js';
import { cargarListaMecanicos } from './mecanicos.js';

export async function cargarConfiguracionPublica() {
  try {
    const res = await fetch('/api/config/publica');
    if (!res.ok) return;
    const cfg = await leerJsonSeguro(res);
    aplicarBrandingTaller(cfg);
    if (!localStorage.getItem('taller_tema') && cfg.tema_default) {
      aplicarTema(cfg.tema_default, false);
    }
  } catch (e) {
    console.warn('No se pudo cargar la configuración pública del taller.');
  }
}

export async function cargarConfiguracionMiTaller() {
  try {
    const res = await fetchSeguro('/api/config/mi-taller');
    if (!res.ok) return;
    const cfg = await leerJsonSeguro(res);
    aplicarBrandingTaller(cfg);
    aplicarTemaParaTallerActual(cfg.tema_default);
  } catch (e) {
    console.warn('No se pudo cargar la configuración del taller actual.');
  }
}

export function aplicarBrandingTaller(cfg = {}) {
  state.configTallerGlobal = {
    nombre_taller: String(cfg.nombre_taller || state.configTallerGlobal.nombre_taller || 'Tu Taller Mecánico').trim(),
    subtitulo: String(cfg.subtitulo || state.configTallerGlobal.subtitulo || '').trim(),
    telefono: String(cfg.telefono || '').trim(),
    direccion: String(cfg.direccion || '').trim(),
    rfc: String(cfg.rfc || '').trim(),
    razon_social: String(cfg.razon_social || '').trim(),
    regimen_fiscal: String(cfg.regimen_fiscal || '').trim(),
    codigo_postal_fiscal: String(cfg.codigo_postal_fiscal || '').trim(),
    logo_url: esUrlImagenSegura(cfg.logo_url) ? String(cfg.logo_url).trim() : '',
    logo_public_id: String(cfg.logo_public_id || '').trim(),
    tema_default: normalizarTema(cfg.tema_default),
    comision_mecanico_default: Number(cfg.comision_mecanico_default) || 0,
    google_maps_review_url: String(cfg.google_maps_review_url || '').trim(),
    acceso_directo_nombre: String(cfg.acceso_directo_nombre ?? state.configTallerGlobal.acceso_directo_nombre ?? '').trim(),
    acceso_directo_url: String(cfg.acceso_directo_url ?? state.configTallerGlobal.acceso_directo_url ?? '').trim(),
    codigo_pais_whatsapp:
      String(cfg.codigo_pais_whatsapp || state.configTallerGlobal.codigo_pais_whatsapp || '52').replace(/\D/g, '') || '52',
    dominio_app: String(cfg.dominio_app || state.configTallerGlobal.dominio_app || 'tutallermecanicomx.com').trim()
  };

  const nombre = obtenerNombreTaller();
  const subtitulo = obtenerSubtituloTaller();
  const contacto = obtenerContactoTallerLinea();
  const tieneLogo = Boolean(state.configTallerGlobal.logo_url);

  document.title = `${nombre} - Gestión Automotriz`;

  const loginSub = document.getElementById('login-taller-subtitulo');
  if (loginSub && state.loginModo !== 'superadmin') {
    loginSub.innerText = 'Ingresa tus credenciales para acceder automáticamente a tu taller';
  }

  const footerBrand = document.getElementById('app-footer-brand');
  if (footerBrand) {
    footerBrand.textContent = `${nombre.toUpperCase()} — ${(state.configTallerGlobal.dominio_app || 'GESTIÓN AUTOMOTRIZ').toUpperCase()}`;
  }

  const loginLogo = document.getElementById('login-logo-img');
  if (loginLogo) {
    // Mantiene siempre visible el logotipo oficial de la plataforma en la pantalla de acceso
    loginLogo.src = tieneLogo ? state.configTallerGlobal.logo_url : 'img/logo-tu-taller-mx.png';
    loginLogo.classList.remove('hidden');
  }

  const headerLogo = document.getElementById('header-logo-img');
  if (headerLogo) {
    if (tieneLogo) {
      headerLogo.src = state.configTallerGlobal.logo_url;
      headerLogo.classList.remove('hidden');
    } else {
      headerLogo.src = '';
      headerLogo.classList.add('hidden');
    }
  }

  const headerNombre = document.getElementById('header-taller-nombre');
  if (headerNombre) headerNombre.innerText = nombre;

  const loginBrandNombre = document.getElementById('login-brand-nombre');
  if (loginBrandNombre) loginBrandNombre.innerText = nombre;

  const loginBrandDomain = document.getElementById('login-brand-domain');
  if (loginBrandDomain && state.configTallerGlobal.dominio_app) {
    loginBrandDomain.innerText = state.configTallerGlobal.dominio_app.toUpperCase();
  }

  const headerSub = document.getElementById('header-taller-subtitulo');
  if (headerSub) headerSub.innerText = subtitulo;

  const headerContacto = document.getElementById('header-taller-contacto');
  if (headerContacto) {
    if (contacto) {
      headerContacto.innerText = contacto;
      headerContacto.classList.remove('hidden');
    } else {
      headerContacto.innerText = '';
      headerContacto.classList.add('hidden');
    }
  }

  renderizarAccesoDirectoTopbar();
}

function esUrlWebSeguraCliente(url) {
  try {
    const u = new URL(String(url || '').trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch (e) {
    return false;
  }
}

export function renderizarAccesoDirectoTopbar() {
  const linkEl = document.getElementById('topbar-custom-shortcut-link');
  const btnCfg = document.getElementById('btn-config-acceso-directo');
  if (!linkEl || !btnCfg) return;

  const nombre = String(state.configTallerGlobal.acceso_directo_nombre || '').trim();
  const url = String(state.configTallerGlobal.acceso_directo_url || '').trim();

  if (nombre && url && esUrlWebSeguraCliente(url)) {
    linkEl.href = url;
    linkEl.textContent = nombre;
    linkEl.title = `Abrir ${nombre} (${url})`;
    linkEl.classList.remove('hidden');

    btnCfg.textContent = '✎';
    btnCfg.title = `Editar acceso directo "${nombre}"`;
    btnCfg.classList.add('is-edit-icon');
  } else {
    linkEl.href = '#';
    linkEl.textContent = '';
    linkEl.classList.add('hidden');

    btnCfg.textContent = '+ Acceso';
    btnCfg.title = 'Agregar acceso directo personalizado';
    btnCfg.classList.remove('is-edit-icon');
  }
}

export function abrirModalAccesoDirecto() {
  const nombre = String(state.configTallerGlobal.acceso_directo_nombre || '').trim();
  const url = String(state.configTallerGlobal.acceso_directo_url || '').trim();

  setValorElemento('custom-shortcut-nombre', nombre);
  setValorElemento('custom-shortcut-url', url);

  const btnQuitar = document.getElementById('btn-quitar-acceso-directo');
  if (btnQuitar) btnQuitar.classList.toggle('hidden', !(nombre && url));

  const modal = document.getElementById('modal-acceso-directo');
  modal?.classList.remove('hidden');
  setTimeout(() => document.getElementById('custom-shortcut-nombre')?.focus(), 40);
}

export async function guardarAccesoDirecto(e) {
  e.preventDefault();
  const btn = document.getElementById('btn-guardar-acceso-directo');
  const nombre = getValorElemento('custom-shortcut-nombre').trim();
  let url = getValorElemento('custom-shortcut-url').trim();

  if (nombre.length < 2) {
    mostrarToast('Escribe un nombre para tu acceso directo (mín. 2 caracteres).', 'warning');
    return;
  }
  if (!url) {
    mostrarToast('Escribe el enlace (URL) del acceso directo.', 'warning');
    return;
  }
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) {
    url = `https://${url}`;
  }
  if (!esUrlWebSeguraCliente(url)) {
    mostrarToast('El enlace debe ser una dirección web válida (http:// o https://).', 'warning');
    return;
  }

  try {
    if (btn) btn.disabled = true;
    const res = await fetchSeguro('/api/config/acceso-directo', {
      method: 'PUT',
      body: JSON.stringify({ nombre, url })
    });
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      mostrarToast(data.error || 'No se pudo guardar el acceso directo.', 'error');
      return;
    }

    state.configTallerGlobal.acceso_directo_nombre = data.acceso_directo_nombre || nombre;
    state.configTallerGlobal.acceso_directo_url = data.acceso_directo_url || url;
    renderizarAccesoDirectoTopbar();
    cerrarModales();
    mostrarToast(data.message || 'Acceso directo guardado.', 'success', 2600);
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error guardando acceso directo:', err);
      mostrarToast('Error de conexión al guardar el acceso directo.', 'error');
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

export async function quitarAccesoDirecto() {
  const btn = document.getElementById('btn-quitar-acceso-directo');
  try {
    if (btn) btn.disabled = true;
    const res = await fetchSeguro('/api/config/acceso-directo', {
      method: 'PUT',
      body: JSON.stringify({ nombre: '', url: '' })
    });
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      mostrarToast(data.error || 'No se pudo quitar el acceso directo.', 'error');
      return;
    }

    state.configTallerGlobal.acceso_directo_nombre = '';
    state.configTallerGlobal.acceso_directo_url = '';
    renderizarAccesoDirectoTopbar();
    cerrarModales();
    mostrarToast('Acceso directo personalizado eliminado.', 'success', 2400);
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error quitando acceso directo:', err);
      mostrarToast('Error de conexión al eliminar el acceso directo.', 'error');
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

function actualizarPreviewLogoFormulario(url) {
  const img = document.getElementById('cfg-logo-preview');
  const empty = document.getElementById('cfg-logo-empty');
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

export function limpiarLogoTemporalSiNoGuardado() {
  const publicId = state.logoSubidoEnSesionPublicId;
  state.logoSubidoEnSesionPublicId = '';
  if (publicId && publicId !== state.configTallerGlobal.logo_public_id && state.token) {
    fetchSeguro('/api/config/logo/eliminar', {
      method: 'POST',
      body: JSON.stringify({ public_id: publicId })
    }).catch(() => {});
  }
}

export async function abrirModalConfigTaller() {
  state.logoSubidoEnSesionPublicId = '';
  try {
    const res = await fetchSeguro('/api/config/taller');
    if (res.ok) {
      const cfg = await leerJsonSeguro(res);
      aplicarBrandingTaller(cfg);
    }
  } catch (e) {}

  setValorElemento('cfg-nombre', state.configTallerGlobal.nombre_taller || '');
  setValorElemento('cfg-subtitulo', state.configTallerGlobal.subtitulo || '');
  setValorElemento('cfg-telefono', state.configTallerGlobal.telefono || '');
  setValorElemento('cfg-direccion', state.configTallerGlobal.direccion || '');
  setValorElemento('cfg-rfc', state.configTallerGlobal.rfc || '');
  setValorElemento('cfg-razon-social', state.configTallerGlobal.razon_social || '');
  setValorElemento('cfg-regimen-fiscal', state.configTallerGlobal.regimen_fiscal || '');
  setValorElemento('cfg-cp-fiscal', state.configTallerGlobal.codigo_postal_fiscal || '');
  setValorElemento('cfg-logo-url', state.configTallerGlobal.logo_url || '');
  setValorElemento('cfg-logo-public-id', state.configTallerGlobal.logo_public_id || '');
  setValorElemento('cfg-tema-default', normalizarTema(state.configTallerGlobal.tema_default));
  setValorElemento('cfg-comision-default', Number(state.configTallerGlobal.comision_mecanico_default) || 0);
  setValorElemento('cfg-google-maps-url', state.configTallerGlobal.google_maps_review_url || '');
  const fileInput = document.getElementById('cfg-logo-archivo');
  if (fileInput) fileInput.value = '';
  const estado = document.getElementById('cfg-logo-estado');
  if (estado) estado.innerText = '';
  actualizarPreviewLogoFormulario(state.configTallerGlobal.logo_url || '');
  cargarMecanicosConfig();
  const modal = document.getElementById('modal-config-taller');
  modal?.classList.remove('hidden');
  const content = modal?.querySelector('.modal-content');
  if (content) content.scrollTop = 0;
}

export async function cargarMecanicosConfig() {
  const cont = document.getElementById('cfg-lista-mecanicos');
  if (!cont) return;
  try {
    const res = await fetchSeguro('/api/mecanicos');
    if (!res.ok) return;
    const lista = await leerJsonSeguro(res);
    if (!Array.isArray(lista) || lista.length === 0) {
      cont.innerHTML = '<p style="font-size: 0.8rem; color: var(--text-muted); margin: 4px 0;">Sin mecánicos fijos registrados aún.</p>';
      return;
    }
    cont.innerHTML = lista
      .map(
        (m) => `
        <div class="ref-item" style="padding: 6px 10px;">
          <span>👨‍🔧 <strong>${escapeHtml(m.nombre)}</strong>${m.especialidad ? ` <small style="color: var(--text-muted);">· ${escapeHtml(m.especialidad)}</small>` : ''}${Number(m.porcentaje_comision) > 0 ? ` <span class="plate-pill">${Number(m.porcentaje_comision)}% com.</span>` : ''}</span>
          <button type="button" class="ref-item-btn-del" data-action="cfg-del-mecanico" data-mecanico-id="${Number(m.id)}">Quitar</button>
        </div>
      `
      )
      .join('');
  } catch (e) {}
}

export async function agregarMecanicoConfig() {
  const nombre = getValorElemento('cfg-nuevo-mec-nombre').trim();
  const especialidad = getValorElemento('cfg-nuevo-mec-esp').trim();
  const comRaw = parseFloat(getValorElemento('cfg-nuevo-mec-comision'));
  const porcentaje_comision = !Number.isNaN(comRaw) && comRaw >= 0 && comRaw <= 100 ? comRaw : 0;
  if (nombre.length < 2) {
    mostrarToast('Ingresa el nombre del mecánico (mín. 2 caracteres).', 'warning');
    return;
  }
  try {
    const res = await fetchSeguro('/api/mecanicos', {
      method: 'POST',
      body: JSON.stringify({ nombre, especialidad, porcentaje_comision })
    });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      setValorElemento('cfg-nuevo-mec-nombre', '');
      setValorElemento('cfg-nuevo-mec-esp', '');
      setValorElemento('cfg-nuevo-mec-comision', '');
      mostrarToast(data.message || 'Mecánico agregado.', 'success', 2500);
      cargarMecanicosConfig();
      cargarListaMecanicos();
    } else {
      mostrarToast(data.error || 'No se pudo agregar el mecánico.', 'error');
    }
  } catch (err) {
    console.error(err);
  }
}

export async function eliminarMecanicoConfig(mecId) {
  try {
    const res = await fetchSeguro(`/api/mecanicos/${Number(mecId)}`, { method: 'DELETE' });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      mostrarToast(data.message || 'Mecánico eliminado.', 'success', 2200);
      cargarMecanicosConfig();
      cargarListaMecanicos();
    } else {
      mostrarToast(data.error || 'No se pudo eliminar.', 'error');
    }
  } catch (err) {
    console.error(err);
  }
}

export function quitarLogoFormulario() {
  // Si el usuario subió un logo en esta misma sesión y ahora lo quita, limpiar ese recurso temporal
  limpiarLogoTemporalSiNoGuardado();
  setValorElemento('cfg-logo-url', '');
  setValorElemento('cfg-logo-public-id', '');
  const estado = document.getElementById('cfg-logo-estado');
  if (estado) estado.innerText = 'Logo quitado. Presiona "Guardar Configuración" para aplicar.';
  actualizarPreviewLogoFormulario('');
}

export async function subirLogoTaller() {
  const inputFile = document.getElementById('cfg-logo-archivo');
  const btnSubir = document.getElementById('btn-subir-logo');
  const estado = document.getElementById('cfg-logo-estado');

  if (!inputFile || !inputFile.files || inputFile.files.length === 0) {
    mostrarToast('Selecciona una imagen (PNG, JPG o WEBP) antes de subir el logo.', 'warning');
    return;
  }

  const archivo = inputFile.files[0];
  if (btnSubir) btnSubir.disabled = true;
  if (estado) estado.innerText = 'Subiendo logo...';

  try {
    let archivoFinal = archivo;
    let nombreFinal = archivo.name || `logo_${Date.now()}.png`;

    if (!state.infraConfigGlobal.cloudinaryActivo && archivo.size > 400 * 1024) {
      archivoFinal = await comprimirImagenArchivo(archivo, 520, 0.82, { preservarTransparencia: true });
      const ext = archivoFinal.type === 'image/webp' ? 'webp' : archivoFinal.type === 'image/png' ? 'png' : 'jpg';
      nombreFinal = `logo_${Date.now()}.${ext}`;
    }

    const formData = new FormData();
    formData.append('logo', archivoFinal, nombreFinal);

    const res = await fetchSeguro('/api/config/logo', {
      method: 'POST',
      body: formData
    });
    const data = await leerJsonSeguro(res);

    if (!res.ok) {
      if (estado) estado.innerText = '❌ Error al subir logo';
      mostrarToast(data.error || 'No se pudo subir el logo.', 'error');
      return;
    }

    // Si ya había un logo temporal subido previamente sin guardar, limpiarlo
    if (state.logoSubidoEnSesionPublicId && state.logoSubidoEnSesionPublicId !== data.public_id) {
      limpiarLogoTemporalSiNoGuardado();
    }
    state.logoSubidoEnSesionPublicId = data.public_id || '';

    setValorElemento('cfg-logo-url', data.url || '');
    setValorElemento('cfg-logo-public-id', data.public_id || '');
    actualizarPreviewLogoFormulario(data.url || '');
    inputFile.value = '';
    if (estado) {
      estado.innerText =
        data.almacenamiento === 'cloudinary'
          ? '✔ Logo subido a Cloudinary. Presiona "Guardar Configuración" para aplicarlo.'
          : '✔ Logo cargado (modo temporal). Presiona "Guardar Configuración" para aplicarlo.';
    }
  } catch (err) {
    if (estado) estado.innerText = '❌ Error al subir logo';
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error subiendo logo:', err);
      mostrarToast(`Error al subir logo: ${err.message}`, 'error');
    }
  } finally {
    if (btnSubir) btnSubir.disabled = false;
  }
}

export async function guardarConfigTaller(e) {
  e.preventDefault();
  const btnGuardar = document.getElementById('btn-guardar-config');
  const payload = {
    nombre_taller: getValorElemento('cfg-nombre').trim(),
    subtitulo: getValorElemento('cfg-subtitulo').trim(),
    telefono: getValorElemento('cfg-telefono').trim(),
    direccion: getValorElemento('cfg-direccion').trim(),
    rfc: getValorElemento('cfg-rfc').trim().toUpperCase(),
    razon_social: getValorElemento('cfg-razon-social').trim(),
    regimen_fiscal: getValorElemento('cfg-regimen-fiscal').trim(),
    codigo_postal_fiscal: getValorElemento('cfg-cp-fiscal').trim(),
    logo_url: getValorElemento('cfg-logo-url').trim(),
    logo_public_id: getValorElemento('cfg-logo-public-id').trim(),
    tema_default: normalizarTema(getValorElemento('cfg-tema-default', 'slate')),
    comision_mecanico_default: Math.min(100, Math.max(0, parseFloat(getValorElemento('cfg-comision-default')) || 0)),
    google_maps_review_url: getValorElemento('cfg-google-maps-url').trim()
  };

  if (!payload.nombre_taller) {
    mostrarToast('El nombre del taller es obligatorio.', 'warning');
    return;
  }
  const rfcVal = validarRFCFiscalFrontend(payload.rfc);
  if (!rfcVal.valido) {
    mostrarToast(rfcVal.error, 'warning', 5000);
    document.getElementById('cfg-rfc')?.focus();
    return;
  }
  payload.rfc = rfcVal.rfc;
  const cpVal = validarCodigoPostalFiscalFrontend(payload.codigo_postal_fiscal);
  if (!cpVal.valido) {
    mostrarToast(cpVal.error, 'warning', 5000);
    document.getElementById('cfg-cp-fiscal')?.focus();
    return;
  }
  payload.codigo_postal_fiscal = cpVal.cp;

  if (btnGuardar) {
    btnGuardar.disabled = true;
    btnGuardar.innerText = 'Guardando...';
  }

  try {
    const res = await fetchSeguro('/api/config/taller', {
      method: 'PUT',
      body: JSON.stringify(payload)
    });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      state.logoSubidoEnSesionPublicId = '';
      aplicarBrandingTaller(data.config || payload);
      if (!tieneTemaGuardadoTallerActual()) {
        aplicarTema(state.configTallerGlobal.tema_default, false);
      }
      cerrarModales();
      mostrarToast(data.message || 'Configuración del taller guardada.', 'success');
    } else {
      mostrarToast(data.error || 'No se pudo guardar la configuración del taller.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error guardando configuración:', err);
      mostrarToast('Error de conexión al guardar la configuración.', 'error');
    }
  } finally {
    if (btnGuardar) {
      btnGuardar.disabled = false;
      btnGuardar.innerText = '💾 Guardar Configuración';
    }
  }
}

export async function cargarEstadoInfraestructura() {
  try {
    const res = await fetchSeguro('/api/config/estado');
    if (!res.ok) return;
    state.infraConfigGlobal = await leerJsonSeguro(res);
    const bar = document.getElementById('rep-status-infra');
    if (bar) {
      const dbBadge = state.infraConfigGlobal.baseDatos.includes('PostgreSQL')
        ? '<span class="badge badge-Completado">🗄️ BD: PostgreSQL (Nube)</span>'
        : '<span class="badge badge-warning">🗄️ BD: SQLite (Local)</span>';
      const cloudBadge = state.infraConfigGlobal.cloudinaryActivo
        ? '<span class="badge badge-Completado">☁️ Fotos: Cloudinary Activo</span>'
        : '<span class="badge badge-warning">☁️ Fotos: Modo Temporal (Configura Cloudinary)</span>';
      bar.innerHTML = `${dbBadge} ${cloudBadge}`;
    }
  } catch (e) {}
}
