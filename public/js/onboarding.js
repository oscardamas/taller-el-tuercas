import { state, normalizarTema } from './state.js';
import { fetchSeguro } from './api.js';
import {
  getValorElemento,
  setValorElemento,
  leerJsonSeguro,
  escapeHtml,
  formatearMoneda,
  esUrlImagenSegura,
  comprimirImagenArchivo
} from './utils.js';
import { aplicarTema, mostrarToast } from './ui.js';
import { aplicarBrandingTaller } from './branding.js';

const TOTAL_PASOS = 4;

const META_PASOS = {
  1: {
    kicker: 'Paso 1 de 4 · Obligatorio',
    titulo: 'Dale identidad y estilo a tu taller',
    desc: 'El nombre y el logotipo aparecerán en la barra superior del sistema, cotizaciones y Notas de Servicio en PDF.'
  },
  2: {
    kicker: 'Paso 2 de 4 · Opcional',
    titulo: 'Contacto, ubicación y datos fiscales',
    desc: 'Configura los datos que verán tus clientes en sus notas PDF y tu enlace de reseñas en Google Maps. Puedes omitirlo si prefieres.'
  },
  3: {
    kicker: 'Paso 3 de 4 · Obligatorio (mín. 1 mecánico)',
    titulo: 'Registra tu equipo y paquetes rápidos',
    desc: 'Da de alta al menos un mecánico para asignar órdenes y activa los paquetes de servicio que deseas precargar.'
  },
  4: {
    kicker: 'Paso 4 de 4 · Confirmación Final',
    titulo: 'Revisa tu resumen y abre tu taller',
    desc: 'Verifica que todo luzca como deseas. Al finalizar, tu entorno quedará activo de inmediato y editable en Configuración.'
  }
};

const ETIQUETAS_TEMA = {
  light: '☀️ Claro',
  slate: '🏢 Gris Oscuro',
  dark: '🌙 Oscuro Profundo'
};

const PAQUETES_FALLBACK = [
  {
    codigo: 'afinacion',
    icono: '🔧',
    recomendado: true,
    nombre: 'Afinación Mayor / Menor',
    descripcion_diagnostico: 'Servicio preventivo de afinación completa',
    trabajo_realizado: 'Cambio de aceite de motor, filtro de aceite, filtro de aire, bujías y revisión general de niveles y bandas.',
    costo_mano_obra: 650,
    proximo_meses: 6,
    proximo_km_delta: 10000,
    proximo_motivo: 'Próxima afinación y cambio de aceite'
  },
  {
    codigo: 'frenos',
    icono: '🛑',
    recomendado: true,
    nombre: 'Servicio de Frenos',
    descripcion_diagnostico: 'Revisión y mantenimiento del sistema de frenos',
    trabajo_realizado: 'Cambio de balatas, limpieza y ajuste de calipers, inspección de discos y nivel de líquido de frenos.',
    costo_mano_obra: 550,
    proximo_meses: 6,
    proximo_km_delta: 10000,
    proximo_motivo: 'Revisión preventiva de balatas y frenos'
  },
  {
    codigo: 'diagnostico',
    icono: '💻',
    recomendado: true,
    nombre: 'Diagnóstico Computarizado OBD-II',
    descripcion_diagnostico: 'Escaneo electrónico y diagnóstico de fallas',
    trabajo_realizado: 'Escaneo completo de módulos OBD-II, lectura y análisis de códigos DTC, pruebas de sensores y reporte técnico.',
    costo_mano_obra: 350,
    proximo_meses: 0,
    proximo_km_delta: 0,
    proximo_motivo: ''
  }
];

let onbPasoActual = 1;
let onbMecanicosLista = [];
let onbPaquetesEstado = [];
let onOnboardingCompletadoCb = null;
let onbLogoSubidoEnSesionPublicId = '';
let onbSubiendoLogo = false;
let onbCloudinaryActivo = false;

export function registrarOnOnboardingCompletado(fn) {
  onOnboardingCompletadoCb = fn;
}

function obtenerClaveBorrador() {
  return state.tallerIdActual ? `taller_onb_draft_${state.tallerIdActual}` : '';
}

function limpiarBorradorOnboarding() {
  const key = obtenerClaveBorrador();
  if (key) {
    try {
      sessionStorage.removeItem(key);
    } catch (e) {}
  }
}

function guardarBorradorOnboarding() {
  const key = obtenerClaveBorrador();
  if (!key) return;
  try {
    const borrador = {
      paso: onbPasoActual,
      nombre_taller: getValorElemento('onb-nombre'),
      subtitulo: getValorElemento('onb-subtitulo'),
      tema_default: normalizarTema(getValorElemento('onb-tema', 'slate')),
      telefono: getValorElemento('onb-telefono'),
      direccion: getValorElemento('onb-direccion'),
      rfc: getValorElemento('onb-rfc'),
      razon_social: getValorElemento('onb-razon-social'),
      regimen_fiscal: getValorElemento('onb-regimen-fiscal'),
      codigo_postal_fiscal: getValorElemento('onb-cp-fiscal'),
      google_maps_review_url: getValorElemento('onb-google-maps'),
      comision_mecanico_default: parseFloat(getValorElemento('onb-comision-default')) || 0,
      mecanicos: onbMecanicosLista,
      paquetes: onbPaquetesEstado.map((p) => ({
        codigo: p.codigo,
        nombre: p.nombre,
        seleccionado: Boolean(p.seleccionado),
        costo_mano_obra: Number(p.costo_mano_obra) || 0
      }))
    };
    sessionStorage.setItem(key, JSON.stringify(borrador));
  } catch (e) {}
}

function leerBorradorOnboarding() {
  const key = obtenerClaveBorrador();
  if (!key) return null;
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

export function limpiarLogoTemporalOnboarding() {
  limpiarBorradorOnboarding();
  const pid = onbLogoSubidoEnSesionPublicId;
  onbLogoSubidoEnSesionPublicId = '';
  if (pid && state.token) {
    fetchSeguro('/api/config/logo/eliminar', {
      method: 'POST',
      body: JSON.stringify({ public_id: pid })
    }).catch(() => {});
  }
}

function esTelefonoOpcionalValido(valor) {
  const digitos = String(valor || '').replace(/\D/g, '');
  if (!digitos) return true;
  if (digitos.length < 10 || digitos.length > 15) return false;
  if (/^(\d)\1+$/.test(digitos)) return false;
  return true;
}

function calcularMonograma(nombre) {
  const palabras = String(nombre || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (palabras.length === 0) return 'TM';
  if (palabras.length === 1) return palabras[0].slice(0, 2).toUpperCase();
  return `${palabras[0][0]}${palabras[1][0]}`.toUpperCase();
}

function marcarErrorCampo(inputId, errId, mensaje = '') {
  const input = inputId ? document.getElementById(inputId) : null;
  const errEl = errId ? document.getElementById(errId) : null;
  if (input) input.classList.toggle('onb-input-invalid', Boolean(mensaje));
  if (errEl) {
    errEl.textContent = mensaje || '';
    errEl.classList.toggle('hidden', !mensaje);
  }
}

export function limpiarErrorCampoOnboarding(inputId, errId) {
  marcarErrorCampo(inputId, errId, '');
}

function construirEstadoPaquetes(listaServidor, borrador = null) {
  const base = Array.isArray(listaServidor) && listaServidor.length > 0 ? listaServidor : PAQUETES_FALLBACK;
  const mapaBorrador = new Map();
  if (borrador && Array.isArray(borrador.paquetes)) {
    borrador.paquetes.forEach((bp) => {
      const clave = String(bp.codigo || bp.nombre || '').toLowerCase();
      if (clave) mapaBorrador.set(clave, bp);
    });
  }

  return base.map((p) => {
    const clave = String(p.codigo || p.nombre || '').toLowerCase();
    const prev = mapaBorrador.get(clave);
    return {
      ...p,
      seleccionado: prev ? Boolean(prev.seleccionado) : p.recomendado !== false,
      costo_mano_obra: prev ? Math.max(0, Number(prev.costo_mano_obra) || 0) : Number(p.costo_mano_obra) || 0
    };
  });
}

export async function iniciarAsistenteOnboarding() {
  const overlay = document.getElementById('onboarding-overlay');
  const cardAdmin = document.getElementById('onb-wizard-card');
  const cardEspera = document.getElementById('onb-espera-admin-card');
  const cargaEl = document.getElementById('onb-estado-carga');
  const errorEl = document.getElementById('onb-error-conexion');

  overlay?.classList.remove('hidden');

  if (state.rolUsuario !== 'admin') {
    cardAdmin?.classList.add('hidden');
    cardEspera?.classList.remove('hidden');
    const tituloEspera = document.getElementById('onb-espera-taller');
    if (tituloEspera) {
      tituloEspera.textContent = state.tallerNombreActual
        ? `"${state.tallerNombreActual}" está casi listo`
        : 'Tu taller está casi listo';
    }
    return;
  }

  cardEspera?.classList.add('hidden');
  cardAdmin?.classList.remove('hidden');
  errorEl?.classList.add('hidden');
  cargaEl?.classList.remove('hidden');

  onbPasoActual = 1;
  onbMecanicosLista = [];
  onbPaquetesEstado = construirEstadoPaquetes(PAQUETES_FALLBACK);
  onbLogoSubidoEnSesionPublicId = '';
  onbSubiendoLogo = false;
  onbCloudinaryActivo = Boolean(state.infraConfigGlobal?.cloudinaryActivo);

  const saludoEl = document.getElementById('onb-saludo-usuario');
  if (saludoEl) {
    saludoEl.textContent = state.usuarioActual
      ? `¡Bienvenido, ${state.usuarioActual}!`
      : '¡Bienvenido a tu nuevo taller!';
  }

  limpiarTodosLosErroresOnb();
  actualizarPasoOnboardingUI();

  try {
    const res = await fetchSeguro('/api/onboarding/estado');
    const data = await leerJsonSeguro(res);
    cargaEl?.classList.add('hidden');

    if (!res.ok) {
      errorEl?.classList.remove('hidden');
      renderizarMecanicosOnb();
      renderizarPaquetesSugeridosOnb();
      actualizarVistaPreviaOnb();
      mostrarToast(data.error || 'No se pudo cargar la configuración inicial. Puedes continuar o reintentar.', 'warning', 5000);
      return;
    }

    onbCloudinaryActivo = Boolean(data.cloudinary_activo);
    const cfg = data.config || {};
    const borrador = leerBorradorOnboarding();

    setValorElemento('onb-nombre', borrador?.nombre_taller ?? cfg.nombre_taller ?? data.taller_nombre ?? '');
    setValorElemento('onb-subtitulo', borrador?.subtitulo ?? cfg.subtitulo ?? '');
    const temaInicial = normalizarTema(borrador?.tema_default || cfg.tema_default || 'slate');
    seleccionarTemaOnboarding(temaInicial, { silencioso: true });

    setValorElemento('onb-logo-url', cfg.logo_url || '');
    setValorElemento('onb-logo-public-id', cfg.logo_public_id || '');
    actualizarPreviewLogoOnb(cfg.logo_url || '');

    setValorElemento('onb-telefono', borrador?.telefono ?? cfg.telefono ?? '');
    setValorElemento('onb-direccion', borrador?.direccion ?? cfg.direccion ?? '');
    setValorElemento('onb-rfc', borrador?.rfc ?? cfg.rfc ?? '');
    setValorElemento('onb-razon-social', borrador?.razon_social ?? cfg.razon_social ?? '');
    setValorElemento('onb-regimen-fiscal', borrador?.regimen_fiscal ?? cfg.regimen_fiscal ?? '');
    setValorElemento('onb-cp-fiscal', borrador?.codigo_postal_fiscal ?? cfg.codigo_postal_fiscal ?? '');
    setValorElemento('onb-google-maps', borrador?.google_maps_review_url ?? cfg.google_maps_review_url ?? '');

    const comDefault =
      borrador && borrador.comision_mecanico_default !== undefined
        ? Number(borrador.comision_mecanico_default) || 0
        : Number(cfg.comision_mecanico_default) || 0;
    setValorElemento('onb-comision-default', String(comDefault));
    sincronizarChipsComisionOnb(comDefault);

    const mecsServidor = Array.isArray(data.mecanicos)
      ? data.mecanicos.map((m) => ({
          nombre: m.nombre,
          especialidad: m.especialidad || '',
          porcentaje_comision: Number(m.porcentaje_comision) || 0
        }))
      : [];
    onbMecanicosLista =
      borrador && Array.isArray(borrador.mecanicos) && borrador.mecanicos.length > 0
        ? borrador.mecanicos
        : mecsServidor;

    onbPaquetesEstado = construirEstadoPaquetes(data.paquetes_sugeridos, borrador);

    const pasoBorrador = Number(borrador?.paso) || 1;
    if (pasoBorrador >= 1 && pasoBorrador <= TOTAL_PASOS) {
      const tieneNombre = getValorElemento('onb-nombre').trim().length >= 2;
      if (pasoBorrador === 4 && (!tieneNombre || onbMecanicosLista.length === 0)) {
        onbPasoActual = tieneNombre ? 3 : 1;
      } else if (pasoBorrador >= 2 && !tieneNombre) {
        onbPasoActual = 1;
      } else {
        onbPasoActual = pasoBorrador;
      }
    }

    renderizarMecanicosOnb();
    renderizarPaquetesSugeridosOnb();
    actualizarVistaPreviaOnb();
    actualizarPasoOnboardingUI();
  } catch (err) {
    cargaEl?.classList.add('hidden');
    errorEl?.classList.remove('hidden');
    console.error('Error cargando estado onboarding:', err);
    renderizarMecanicosOnb();
    renderizarPaquetesSugeridosOnb();
    actualizarVistaPreviaOnb();
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      mostrarToast('Error de conexión al cargar el asistente inicial. Verifica tu red o pulsa Reintentar.', 'error', 5000);
    }
  }
}

function limpiarTodosLosErroresOnb() {
  marcarErrorCampo('onb-nombre', 'onb-err-nombre', '');
  marcarErrorCampo('onb-telefono', 'onb-err-telefono', '');
  marcarErrorCampo('onb-rfc', 'onb-err-rfc', '');
  marcarErrorCampo('onb-cp-fiscal', 'onb-err-cp', '');
  marcarErrorCampo('onb-google-maps', 'onb-err-gmaps', '');
  marcarErrorCampo('onb-mec-nombre', 'onb-err-mecanicos', '');
}

function actualizarPreviewLogoOnb(url) {
  const img = document.getElementById('onb-logo-preview');
  const empty = document.getElementById('onb-logo-empty');
  const btnSubir = document.getElementById('btn-onb-subir-logo');
  const btnQuitar = document.getElementById('btn-onb-quitar-logo');
  const prevLogo = document.getElementById('onb-prev-logo');
  const prevMono = document.getElementById('onb-prev-monograma');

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
  if (btnSubir) btnSubir.textContent = segura ? '🔄 Cambiar Imagen' : '⬆ Elegir Imagen';
  btnQuitar?.classList.toggle('hidden', !segura);

  if (prevLogo && prevMono) {
    if (segura) {
      prevLogo.src = segura;
      prevLogo.classList.remove('hidden');
      prevMono.classList.add('hidden');
    } else {
      prevLogo.src = '';
      prevLogo.classList.add('hidden');
      prevMono.classList.remove('hidden');
    }
  }
}

export function abrirSelectorLogoOnboarding() {
  if (onbSubiendoLogo) return;
  document.getElementById('onb-logo-archivo')?.click();
}

export async function subirLogoOnboarding(archivoManual = null) {
  const inputFile = document.getElementById('onb-logo-archivo');
  const btn = document.getElementById('btn-onb-subir-logo');
  const estado = document.getElementById('onb-logo-estado');

  const archivoOrigen = archivoManual || (inputFile?.files && inputFile.files[0]);
  if (!archivoOrigen) {
    abrirSelectorLogoOnboarding();
    return;
  }

  const tiposValidos = ['image/png', 'image/jpeg', 'image/webp'];
  if (!tiposValidos.includes(archivoOrigen.type)) {
    mostrarToast('Formato no soportado. Usa una imagen PNG, JPG o WEBP.', 'warning');
    if (inputFile) inputFile.value = '';
    return;
  }
  if (archivoOrigen.size > 5 * 1024 * 1024) {
    mostrarToast('La imagen supera 5 MB. Elige un archivo más ligero.', 'warning');
    if (inputFile) inputFile.value = '';
    return;
  }

  onbSubiendoLogo = true;
  if (btn) btn.disabled = true;
  if (estado) estado.textContent = '⏳ Subiendo logotipo...';

  try {
    let archivo = archivoOrigen;
    let nombreFinal = archivo.name || `logo_${Date.now()}.png`;
    if (!onbCloudinaryActivo && archivo.size > 400 * 1024) {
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
      if (estado) estado.textContent = '❌ No se pudo subir el logotipo.';
      mostrarToast(data.error || 'No se pudo subir el logotipo.', 'error');
      return;
    }

    if (onbLogoSubidoEnSesionPublicId && onbLogoSubidoEnSesionPublicId !== data.public_id) {
      const pidAnterior = onbLogoSubidoEnSesionPublicId;
      fetchSeguro('/api/config/logo/eliminar', {
        method: 'POST',
        body: JSON.stringify({ public_id: pidAnterior })
      }).catch(() => {});
    }
    onbLogoSubidoEnSesionPublicId = data.public_id || '';

    setValorElemento('onb-logo-url', data.url || '');
    setValorElemento('onb-logo-public-id', data.public_id || '');
    actualizarPreviewLogoOnb(data.url || '');
    if (inputFile) inputFile.value = '';
    if (estado) estado.textContent = '✅ Logotipo cargado y aplicado a tu vista previa.';
    mostrarToast('Logotipo cargado correctamente.', 'success', 2500);
  } catch (err) {
    if (estado) estado.textContent = '❌ Error de red al subir el logotipo.';
    console.error(err);
  } finally {
    onbSubiendoLogo = false;
    if (btn) btn.disabled = false;
  }
}

export function quitarLogoOnboarding() {
  const pid = onbLogoSubidoEnSesionPublicId;
  onbLogoSubidoEnSesionPublicId = '';
  if (pid && state.token) {
    fetchSeguro('/api/config/logo/eliminar', {
      method: 'POST',
      body: JSON.stringify({ public_id: pid })
    }).catch(() => {});
  }
  setValorElemento('onb-logo-url', '');
  setValorElemento('onb-logo-public-id', '');
  const inputFile = document.getElementById('onb-logo-archivo');
  if (inputFile) inputFile.value = '';
  actualizarPreviewLogoOnb('');
  const estado = document.getElementById('onb-logo-estado');
  if (estado) estado.textContent = 'Logotipo retirado. Puedes volver a subirlo ahora o después en Configuración.';
}

export function seleccionarTemaOnboarding(tema, { silencioso = false } = {}) {
  const temaNorm = normalizarTema(tema);
  setValorElemento('onb-tema', temaNorm);
  document.querySelectorAll('#onb-step-1 .onb-theme-card').forEach((card) => {
    const activo = card.dataset.tema === temaNorm;
    card.classList.toggle('active', activo);
    card.setAttribute('aria-pressed', activo ? 'true' : 'false');
  });
  aplicarTema(temaNorm, false);
  actualizarVistaPreviaOnb();
  if (!silencioso) {
    guardarBorradorOnboarding();
  }
}

function sincronizarChipsComisionOnb(valor) {
  const num = Number(valor);
  document.querySelectorAll('#onb-step-3 [data-action="onb-comision-preset"]').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.valor) === num);
  });
}

export function seleccionarComisionDefaultOnboarding(valor) {
  const limpio = Math.min(100, Math.max(0, parseFloat(valor) || 0));
  setValorElemento('onb-comision-default', String(limpio));
  sincronizarChipsComisionOnb(limpio);
  renderizarMecanicosOnb();
  guardarBorradorOnboarding();
}

export function manejarCambioComisionDefaultOnb() {
  const limpio = Math.min(100, Math.max(0, parseFloat(getValorElemento('onb-comision-default')) || 0));
  sincronizarChipsComisionOnb(limpio);
  renderizarMecanicosOnb();
  guardarBorradorOnboarding();
}

export function aplicarEspecialidadPresetOnb(valor) {
  setValorElemento('onb-mec-especialidad', String(valor || '').trim());
  const nom = document.getElementById('onb-mec-nombre');
  if (nom && !nom.value.trim()) nom.focus();
}

export function actualizarVistaPreviaOnb() {
  const nombre = getValorElemento('onb-nombre').trim() || 'Tu Taller Mecánico';
  const subtitulo = getValorElemento('onb-subtitulo').trim() || 'Mecánica General y Servicio Automotriz';
  const telefono = getValorElemento('onb-telefono').trim();
  const direccion = getValorElemento('onb-direccion').trim();
  const rfc = getValorElemento('onb-rfc').trim().toUpperCase();
  const tema = normalizarTema(getValorElemento('onb-tema', 'slate'));

  const elNombre = document.getElementById('onb-prev-nombre');
  const elSub = document.getElementById('onb-prev-subtitulo');
  const elMono = document.getElementById('onb-prev-monograma');
  const elContacto = document.getElementById('onb-prev-contacto');
  const elRfc = document.getElementById('onb-prev-rfc');
  const elTema = document.getElementById('onb-prev-tema-badge');
  const elMecs = document.getElementById('onb-prev-mecs-badge');
  const elPkgs = document.getElementById('onb-prev-pkgs-badge');

  if (elNombre) elNombre.textContent = nombre;
  if (elSub) elSub.textContent = subtitulo;
  if (elMono) elMono.textContent = calcularMonograma(nombre);

  if (elContacto) {
    const partes = [];
    if (telefono) partes.push(`📞 ${telefono}`);
    if (direccion) partes.push(`📍 ${direccion}`);
    elContacto.textContent =
      partes.length > 0 ? partes.join(' · ') : 'Opcional: agrega teléfono y dirección en el Paso 2';
  }

  if (elRfc) {
    if (rfc) {
      elRfc.textContent = `RFC: ${rfc}`;
      elRfc.classList.remove('hidden');
    } else {
      elRfc.textContent = '';
      elRfc.classList.add('hidden');
    }
  }

  if (elTema) elTema.textContent = ETIQUETAS_TEMA[tema] || '🏢 Gris Oscuro';
  if (elMecs) {
    const nMecs = onbMecanicosLista.length;
    elMecs.textContent = `👨‍🔧 ${nMecs} ${nMecs === 1 ? 'mecánico' : 'mecánicos'}`;
  }
  if (elPkgs) {
    const nPkgs = onbPaquetesEstado.filter((p) => p.seleccionado).length;
    elPkgs.textContent = `📦 ${nPkgs} ${nPkgs === 1 ? 'paquete' : 'paquetes'}`;
  }
}

export function onCampoOnboardingInput(inputId) {
  if (inputId === 'onb-nombre') limpiarErrorCampoOnboarding('onb-nombre', 'onb-err-nombre');
  if (inputId === 'onb-telefono') limpiarErrorCampoOnboarding('onb-telefono', 'onb-err-telefono');
  if (inputId === 'onb-rfc') {
    const el = document.getElementById('onb-rfc');
    if (el) el.value = el.value.toUpperCase().replace(/[^A-ZÑ&0-9]/g, '');
    limpiarErrorCampoOnboarding('onb-rfc', 'onb-err-rfc');
  }
  if (inputId === 'onb-cp-fiscal') {
    const el = document.getElementById('onb-cp-fiscal');
    if (el) el.value = el.value.replace(/\D/g, '').slice(0, 5);
    limpiarErrorCampoOnboarding('onb-cp-fiscal', 'onb-err-cp');
  }
  if (inputId === 'onb-google-maps') limpiarErrorCampoOnboarding('onb-google-maps', 'onb-err-gmaps');
  if (inputId === 'onb-mec-nombre') limpiarErrorCampoOnboarding('onb-mec-nombre', 'onb-err-mecanicos');

  actualizarVistaPreviaOnb();
  guardarBorradorOnboarding();
}

function actualizarPasoOnboardingUI() {
  const meta = META_PASOS[onbPasoActual] || META_PASOS[1];
  const kickerEl = document.getElementById('onb-paso-kicker');
  const tituloEl = document.getElementById('onb-paso-titulo');
  const descEl = document.getElementById('onb-paso-desc');
  if (kickerEl) kickerEl.textContent = meta.kicker;
  if (tituloEl) tituloEl.textContent = meta.titulo;
  if (descEl) descEl.textContent = meta.desc;

  const pct = Math.round((onbPasoActual / TOTAL_PASOS) * 100);
  const pctEl = document.getElementById('onb-progress-pct');
  const fillEl = document.getElementById('onb-progress-fill');
  if (pctEl) pctEl.textContent = `${pct}%`;
  if (fillEl) fillEl.style.width = `${pct}%`;

  for (let n = 1; n <= TOTAL_PASOS; n++) {
    document.getElementById(`onb-step-${n}`)?.classList.toggle('hidden', n !== onbPasoActual);
    const pill = document.getElementById(`onb-pill-${n}`);
    if (pill) {
      pill.classList.toggle('active', n === onbPasoActual);
      pill.classList.toggle('done', n < onbPasoActual);
      pill.setAttribute('aria-current', n === onbPasoActual ? 'step' : 'false');
      const numEl = pill.querySelector('.onb-step-num');
      if (numEl) numEl.textContent = n < onbPasoActual ? '✓' : String(n);
    }
  }

  document.getElementById('btn-onb-anterior')?.classList.toggle('hidden', onbPasoActual === 1);
  document.getElementById('btn-onb-omitir-paso2')?.classList.toggle('hidden', onbPasoActual !== 2);
  document.getElementById('btn-onb-siguiente')?.classList.toggle('hidden', onbPasoActual === TOTAL_PASOS);
  document.getElementById('btn-onb-finalizar')?.classList.toggle('hidden', onbPasoActual !== TOTAL_PASOS);

  if (onbPasoActual === TOTAL_PASOS) {
    renderizarResumenFinalOnb();
  }

  document.getElementById('onboarding-overlay')?.scrollTo({ top: 0, behavior: 'smooth' });
}

function capturarMecanicoPendienteSilencioso() {
  const mecPendiente = getValorElemento('onb-mec-nombre').trim();
  if (mecPendiente.length < 2) return;
  if (!onbMecanicosLista.some((m) => m.nombre.toLowerCase() === mecPendiente.toLowerCase())) {
    const rawCom = getValorElemento('onb-mec-comision').trim();
    onbMecanicosLista.push({
      nombre: mecPendiente,
      especialidad: getValorElemento('onb-mec-especialidad').trim(),
      porcentaje_comision: rawCom !== '' ? Math.min(100, Math.max(0, parseFloat(rawCom) || 0)) : 0
    });
    setValorElemento('onb-mec-nombre', '');
    setValorElemento('onb-mec-especialidad', '');
    setValorElemento('onb-mec-comision', '');
    renderizarMecanicosOnb();
    actualizarVistaPreviaOnb();
    guardarBorradorOnboarding();
  }
}

function validarPasoOnboarding(paso) {
  if (paso === 1) {
    const nombre = getValorElemento('onb-nombre').trim();
    if (nombre.length < 2) {
      onbPasoActual = 1;
      actualizarPasoOnboardingUI();
      marcarErrorCampo('onb-nombre', 'onb-err-nombre', 'Escribe el nombre comercial de tu taller (mínimo 2 caracteres).');
      mostrarToast('Ingresa el nombre comercial de tu taller para continuar.', 'warning');
      document.getElementById('onb-nombre')?.focus();
      return false;
    }
    marcarErrorCampo('onb-nombre', 'onb-err-nombre', '');
  }

  if (paso === 2) {
    const tel = getValorElemento('onb-telefono').trim();
    if (tel && !esTelefonoOpcionalValido(tel)) {
      onbPasoActual = 2;
      actualizarPasoOnboardingUI();
      marcarErrorCampo('onb-telefono', 'onb-err-telefono', 'Ingresa un teléfono válido de al menos 10 dígitos, o déjalo vacío.');
      mostrarToast('Revisa el teléfono del taller (debe tener 10 dígitos o quedar vacío).', 'warning');
      document.getElementById('onb-telefono')?.focus();
      return false;
    }
    marcarErrorCampo('onb-telefono', 'onb-err-telefono', '');

    const rfc = getValorElemento('onb-rfc').trim().toUpperCase().replace(/[^A-ZÑ&0-9]/g, '');
    if (rfc && (rfc.length < 12 || rfc.length > 13)) {
      onbPasoActual = 2;
      actualizarPasoOnboardingUI();
      marcarErrorCampo('onb-rfc', 'onb-err-rfc', 'El RFC debe tener 12 caracteres (empresa) o 13 (persona física), o dejarse vacío.');
      mostrarToast('Revisa el formato del RFC (12 o 13 caracteres).', 'warning');
      document.getElementById('onb-rfc')?.focus();
      return false;
    }
    marcarErrorCampo('onb-rfc', 'onb-err-rfc', '');

    const cp = getValorElemento('onb-cp-fiscal').trim().replace(/\D/g, '');
    if (cp && cp.length !== 5) {
      onbPasoActual = 2;
      actualizarPasoOnboardingUI();
      marcarErrorCampo('onb-cp-fiscal', 'onb-err-cp', 'El Código Postal fiscal en México debe tener exactamente 5 dígitos.');
      mostrarToast('El Código Postal debe tener 5 dígitos (o dejarse vacío).', 'warning');
      document.getElementById('onb-cp-fiscal')?.focus();
      return false;
    }
    marcarErrorCampo('onb-cp-fiscal', 'onb-err-cp', '');

    const gmaps = getValorElemento('onb-google-maps').trim();
    if (gmaps && !/^https?:\/\/[^\s"'<>]+$/i.test(gmaps)) {
      onbPasoActual = 2;
      actualizarPasoOnboardingUI();
      marcarErrorCampo('onb-google-maps', 'onb-err-gmaps', 'El enlace debe iniciar con https:// o http:// (o dejarse vacío).');
      mostrarToast('El enlace de Google Maps debe iniciar con https://.', 'warning');
      document.getElementById('onb-google-maps')?.focus();
      return false;
    }
    marcarErrorCampo('onb-google-maps', 'onb-err-gmaps', '');
  }

  if (paso === 3) {
    capturarMecanicoPendienteSilencioso();
    if (onbMecanicosLista.length === 0) {
      onbPasoActual = 3;
      actualizarPasoOnboardingUI();
      marcarErrorCampo(
        'onb-mec-nombre',
        'onb-err-mecanicos',
        'Agrega al menos 1 mecánico (escribe su nombre y presiona "+ Agregar") para continuar.'
      );
      mostrarToast('Registra al menos un mecánico para continuar.', 'warning');
      document.getElementById('onb-mec-nombre')?.focus();
      return false;
    }
    marcarErrorCampo('onb-mec-nombre', 'onb-err-mecanicos', '');
  }

  return true;
}

export function irAPasoOnboarding(pasoDestino) {
  const destino = Math.min(TOTAL_PASOS, Math.max(1, Number(pasoDestino) || 1));
  if (destino === onbPasoActual) return;

  if (destino < onbPasoActual) {
    onbPasoActual = destino;
    actualizarPasoOnboardingUI();
    guardarBorradorOnboarding();
    return;
  }

  for (let p = onbPasoActual; p < destino; p++) {
    if (!validarPasoOnboarding(p)) return;
  }
  onbPasoActual = destino;
  actualizarPasoOnboardingUI();
  guardarBorradorOnboarding();
}

export function avanzarPasoOnboarding() {
  if (!validarPasoOnboarding(onbPasoActual)) return;
  if (onbPasoActual < TOTAL_PASOS) {
    onbPasoActual += 1;
    actualizarPasoOnboardingUI();
    guardarBorradorOnboarding();
  }
}

export function omitirPaso2Onboarding() {
  // Si el usuario dejó algún campo inválido a medias, validamos primero; si todo está vacío o válido, salta limpio al Paso 3
  if (!validarPasoOnboarding(2)) return;
  onbPasoActual = 3;
  actualizarPasoOnboardingUI();
  guardarBorradorOnboarding();
}

export function retrocederPasoOnboarding() {
  if (onbPasoActual > 1) {
    onbPasoActual -= 1;
    actualizarPasoOnboardingUI();
    guardarBorradorOnboarding();
  }
}

export function agregarMecanicoOnboarding() {
  const nombre = getValorElemento('onb-mec-nombre').trim();
  const especialidad = getValorElemento('onb-mec-especialidad').trim();
  const rawCom = getValorElemento('onb-mec-comision').trim();
  const comision = rawCom !== '' ? Math.min(100, Math.max(0, parseFloat(rawCom) || 0)) : 0;

  if (nombre.length < 2) {
    marcarErrorCampo('onb-mec-nombre', 'onb-err-mecanicos', 'Escribe el nombre del mecánico (mínimo 2 caracteres).');
    document.getElementById('onb-mec-nombre')?.focus();
    return;
  }
  if (onbMecanicosLista.some((m) => m.nombre.toLowerCase() === nombre.toLowerCase())) {
    marcarErrorCampo('onb-mec-nombre', 'onb-err-mecanicos', `"${nombre}" ya está en tu lista de mecánicos.`);
    return;
  }

  marcarErrorCampo('onb-mec-nombre', 'onb-err-mecanicos', '');
  onbMecanicosLista.push({ nombre, especialidad, porcentaje_comision: comision });
  setValorElemento('onb-mec-nombre', '');
  setValorElemento('onb-mec-especialidad', '');
  setValorElemento('onb-mec-comision', '');
  renderizarMecanicosOnb();
  actualizarVistaPreviaOnb();
  guardarBorradorOnboarding();
  document.getElementById('onb-mec-nombre')?.focus();
}

export function eliminarMecanicoOnboarding(idx) {
  onbMecanicosLista.splice(Number(idx), 1);
  renderizarMecanicosOnb();
  actualizarVistaPreviaOnb();
  guardarBorradorOnboarding();
}

function renderizarMecanicosOnb() {
  const cont = document.getElementById('onb-lista-mecanicos');
  const badge = document.getElementById('onb-mecs-contador');
  const comDefault = Math.min(100, Math.max(0, parseFloat(getValorElemento('onb-comision-default')) || 0));

  if (badge) {
    if (onbMecanicosLista.length > 0) {
      badge.className = 'onb-ok-tag';
      badge.textContent = `✓ ${onbMecanicosLista.length} ${onbMecanicosLista.length === 1 ? 'mecánico listo' : 'mecánicos listos'}`;
    } else {
      badge.className = 'onb-req-tag';
      badge.textContent = 'Falta al menos 1 mecánico';
    }
  }

  if (!cont) return;
  if (onbMecanicosLista.length === 0) {
    cont.innerHTML =
      '<div class="onb-mec-empty">👨‍🔧 Aún no has agregado mecánicos. Escribe un nombre arriba y pulsa <strong>+ Agregar</strong>.</div>';
    return;
  }

  cont.innerHTML = onbMecanicosLista
    .map((m, idx) => {
      const iniciales = calcularMonograma(m.nombre);
      const comLabel =
        Number(m.porcentaje_comision) > 0
          ? `<span class="plate-pill">${Number(m.porcentaje_comision)}% propio</span>`
          : comDefault > 0
            ? `<span class="plate-pill">${comDefault}% del taller</span>`
            : '<span class="plate-pill">0% com.</span>';
      return `
        <div class="onb-mec-card">
          <div class="onb-mec-info">
            <span class="onb-mec-avatar" aria-hidden="true">${escapeHtml(iniciales)}</span>
            <div>
              <strong>${escapeHtml(m.nombre)}</strong>
              ${m.especialidad ? `<span style="color: var(--text-muted); font-size: 0.8rem;"> · ${escapeHtml(m.especialidad)}</span>` : ''}
              <div style="margin-top: 3px;">${comLabel}</div>
            </div>
          </div>
          <button type="button" class="ref-item-btn-del" data-action="onb-del-mecanico" data-index="${idx}">Quitar</button>
        </div>
      `;
    })
    .join('');
}

export function togglePaqueteOnboarding(idx, checked) {
  const pkg = onbPaquetesEstado[Number(idx)];
  if (!pkg) return;
  pkg.seleccionado = Boolean(checked);
  const card = document.querySelector(`.onb-pkg-card[data-pkg-index="${idx}"]`);
  card?.classList.toggle('selected', pkg.seleccionado);
  actualizarContadorPaquetesOnb();
  actualizarVistaPreviaOnb();
  guardarBorradorOnboarding();
}

export function actualizarPrecioPaqueteOnboarding(idx, valor) {
  const pkg = onbPaquetesEstado[Number(idx)];
  if (!pkg) return;
  pkg.costo_mano_obra = Math.max(0, parseFloat(valor) || 0);
  guardarBorradorOnboarding();
}

export function seleccionarTodosPaquetesOnboarding(marcar) {
  onbPaquetesEstado.forEach((p) => {
    p.seleccionado = Boolean(marcar);
  });
  renderizarPaquetesSugeridosOnb();
  actualizarVistaPreviaOnb();
  guardarBorradorOnboarding();
}

function actualizarContadorPaquetesOnb() {
  const el = document.getElementById('onb-pkgs-contador');
  if (!el) return;
  const activos = onbPaquetesEstado.filter((p) => p.seleccionado).length;
  el.textContent = `${activos} de ${onbPaquetesEstado.length} seleccionados`;
}

function renderizarPaquetesSugeridosOnb() {
  const cont = document.getElementById('onb-lista-paquetes');
  actualizarContadorPaquetesOnb();
  if (!cont) return;

  cont.innerHTML = onbPaquetesEstado
    .map((p, idx) => {
      const remPartes = [];
      if (Number(p.proximo_meses) > 0) remPartes.push(`+${Number(p.proximo_meses)} meses`);
      if (Number(p.proximo_km_delta) > 0) remPartes.push(`+${Number(p.proximo_km_delta).toLocaleString('es-MX')} km`);
      const remTexto = remPartes.length > 0 ? `🔔 Recordatorio: ${remPartes.join(' / ')}` : '⚡ Servicio puntual';

      return `
        <div class="onb-pkg-card ${p.seleccionado ? 'selected' : ''}" data-pkg-index="${idx}">
          <label class="checkbox-inline" style="margin: 0; align-items: flex-start; cursor: pointer;">
            <input type="checkbox" class="js-onb-pkg-chk" data-index="${idx}" ${p.seleccionado ? 'checked' : ''}>
            <span style="flex: 1;">
              <strong>${escapeHtml(p.icono || '🔧')} ${escapeHtml(p.nombre)}</strong>
              <small style="display: block; color: var(--text-muted); margin-top: 3px; line-height: 1.4;">${escapeHtml(p.trabajo_realizado)}</small>
            </span>
          </label>
          <div class="onb-pkg-meta">
            <span class="onb-pkg-rem">${escapeHtml(remTexto)}</span>
            <label class="onb-pkg-price-wrap">
              <span>M. Obra $</span>
              <input type="number" class="js-onb-pkg-precio" data-index="${idx}" min="0" step="10" value="${Number(p.costo_mano_obra) || 0}" aria-label="Costo mano de obra ${escapeHtml(p.nombre)}">
            </label>
          </div>
        </div>
      `;
    })
    .join('');
}

function renderizarResumenFinalOnb() {
  const cont = document.getElementById('onb-resumen-final');
  if (!cont) return;

  const nombre = getValorElemento('onb-nombre').trim();
  const subtitulo = getValorElemento('onb-subtitulo').trim() || 'Mecánica General y Servicio Automotriz';
  const tema = normalizarTema(getValorElemento('onb-tema', 'slate'));
  const tieneLogo = Boolean(getValorElemento('onb-logo-url').trim());

  const telefono = getValorElemento('onb-telefono').trim();
  const direccion = getValorElemento('onb-direccion').trim();
  const rfc = getValorElemento('onb-rfc').trim().toUpperCase();
  const cp = getValorElemento('onb-cp-fiscal').trim();
  const razon = getValorElemento('onb-razon-social').trim();
  const gmaps = getValorElemento('onb-google-maps').trim();

  const comDefault = Math.min(100, Math.max(0, parseFloat(getValorElemento('onb-comision-default')) || 0));
  const paquetesActivos = onbPaquetesEstado.filter((p) => p.seleccionado);

  const contactoLineas = [];
  if (telefono) contactoLineas.push(`<div><strong>Teléfono:</strong> ${escapeHtml(telefono)}</div>`);
  if (direccion) contactoLineas.push(`<div><strong>Dirección:</strong> ${escapeHtml(direccion)}</div>`);
  if (rfc) contactoLineas.push(`<div><strong>RFC:</strong> ${escapeHtml(rfc)}${cp ? ` · CP ${escapeHtml(cp)}` : ''}</div>`);
  if (razon) contactoLineas.push(`<div><strong>Razón Social:</strong> ${escapeHtml(razon)}</div>`);
  if (gmaps) contactoLineas.push('<div><strong>Google Maps:</strong> ✅ Enlace de reseñas configurado</div>');

  const mecsHtml = onbMecanicosLista
    .map((m) => {
      const pctEf = Number(m.porcentaje_comision) > 0 ? Number(m.porcentaje_comision) : comDefault;
      return `<div>• <strong>${escapeHtml(m.nombre)}</strong>${m.especialidad ? ` (${escapeHtml(m.especialidad)})` : ''} — ${pctEf}% com.</div>`;
    })
    .join('');

  const pkgsHtml =
    paquetesActivos.length > 0
      ? paquetesActivos
          .map(
            (p) =>
              `<div>• <strong>${escapeHtml(p.nombre)}</strong> — ${formatearMoneda(p.costo_mano_obra)} M. Obra</div>`
          )
          .join('')
      : '<div class="onb-summary-muted">Sin paquetes precargados (podrás crearlos cuando quieras en Paquetes de Servicio).</div>';

  cont.innerHTML = `
    <div class="onb-summary-card">
      <div class="onb-summary-head">
        <strong>🏪 1. Identidad y Tema</strong>
        <button type="button" class="btn btn-secondary btn-sm" data-action="onb-ir-paso" data-paso="1">✏️ Editar</button>
      </div>
      <div class="onb-summary-body">
        <div><strong>Taller:</strong> ${escapeHtml(nombre)}</div>
        <div><strong>Eslogan:</strong> ${escapeHtml(subtitulo)}</div>
        <div><strong>Logotipo:</strong> ${tieneLogo ? '✅ Subido y aplicado' : 'Sin logo (se usará nombre comercial)'}</div>
        <div><strong>Tema visual:</strong> ${escapeHtml(ETIQUETAS_TEMA[tema] || tema)}</div>
      </div>
    </div>

    <div class="onb-summary-card">
      <div class="onb-summary-head">
        <strong>📞 2. Contacto y Fiscales</strong>
        <button type="button" class="btn btn-secondary btn-sm" data-action="onb-ir-paso" data-paso="2">✏️ Editar</button>
      </div>
      <div class="onb-summary-body">
        ${contactoLineas.length > 0 ? contactoLineas.join('') : '<div class="onb-summary-muted">Omitido por ahora — podrás llenarlo después en ⚙️ Configuración Taller.</div>'}
      </div>
    </div>

    <div class="onb-summary-card">
      <div class="onb-summary-head">
        <strong>👨‍🔧 3. Equipo y Comisiones (${onbMecanicosLista.length})</strong>
        <button type="button" class="btn btn-secondary btn-sm" data-action="onb-ir-paso" data-paso="3">✏️ Editar</button>
      </div>
      <div class="onb-summary-body">
        <div style="margin-bottom: 4px;"><strong>Comisión default taller:</strong> ${comDefault}% sobre Mano de Obra</div>
        ${mecsHtml}
      </div>
    </div>

    <div class="onb-summary-card">
      <div class="onb-summary-head">
        <strong>📦 4. Paquetes Precargados (${paquetesActivos.length})</strong>
        <button type="button" class="btn btn-secondary btn-sm" data-action="onb-ir-paso" data-paso="3">✏️ Editar</button>
      </div>
      <div class="onb-summary-body">${pkgsHtml}</div>
    </div>
  `;
}

export async function finalizarOnboarding(e) {
  e.preventDefault();

  // Evita envío prematuro al pulsar Enter en Pasos 1, 2 o 3: avanza de forma guiada
  if (onbPasoActual < TOTAL_PASOS) {
    avanzarPasoOnboarding();
    return;
  }

  if (!validarPasoOnboarding(1) || !validarPasoOnboarding(2) || !validarPasoOnboarding(3)) {
    return;
  }

  const paquetesSeleccionados = onbPaquetesEstado
    .filter((p) => p.seleccionado)
    .map((p) => ({
      codigo: p.codigo,
      nombre: p.nombre,
      descripcion_diagnostico: p.descripcion_diagnostico,
      trabajo_realizado: p.trabajo_realizado,
      costo_mano_obra: Math.max(0, Number(p.costo_mano_obra) || 0),
      proximo_meses: Number(p.proximo_meses) || 0,
      proximo_km_delta: Number(p.proximo_km_delta) || 0,
      proximo_motivo: p.proximo_motivo || ''
    }));

  const payload = {
    nombre_taller: getValorElemento('onb-nombre').trim(),
    subtitulo: getValorElemento('onb-subtitulo').trim(),
    logo_url: getValorElemento('onb-logo-url').trim(),
    logo_public_id: getValorElemento('onb-logo-public-id').trim(),
    tema_default: normalizarTema(getValorElemento('onb-tema', 'slate')),
    comision_mecanico_default: Math.min(100, Math.max(0, parseFloat(getValorElemento('onb-comision-default')) || 0)),
    telefono: getValorElemento('onb-telefono').trim(),
    direccion: getValorElemento('onb-direccion').trim(),
    rfc: getValorElemento('onb-rfc').trim().toUpperCase(),
    razon_social: getValorElemento('onb-razon-social').trim(),
    regimen_fiscal: getValorElemento('onb-regimen-fiscal').trim(),
    codigo_postal_fiscal: getValorElemento('onb-cp-fiscal').trim().replace(/\D/g, ''),
    google_maps_review_url: getValorElemento('onb-google-maps').trim(),
    mecanicos: onbMecanicosLista,
    paquetes: paquetesSeleccionados
  };

  const btn = document.getElementById('btn-onb-finalizar');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Preparando tu taller...';
  }

  try {
    const res = await fetchSeguro('/api/onboarding/completar', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      mostrarToast(data.error || 'No se pudo completar la configuración.', 'error', 5000);
      return;
    }

    onbLogoSubidoEnSesionPublicId = '';
    limpiarBorradorOnboarding();
    state.onboardingCompletado = true;
    if (data.config) {
      aplicarBrandingTaller(data.config);
      aplicarTema(data.config.tema_default, true);
    }

    document.getElementById('onboarding-overlay')?.classList.add('hidden');
    mostrarToast(data.message || '¡Tu taller está configurado y listo para operar!', 'success', 5000);

    if (typeof onOnboardingCompletadoCb === 'function') {
      onOnboardingCompletadoCb();
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error(err);
      mostrarToast('Error de conexión al guardar la configuración inicial. Intenta de nuevo.', 'error', 5000);
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '🚀 Finalizar y Abrir Mi Taller';
    }
  }
}
