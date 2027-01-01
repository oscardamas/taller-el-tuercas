import { getValorElemento, setValorElemento, leerJsonSeguro, escapeHtml } from './utils.js';
import { mostrarToast } from './ui.js';
import { cambiarModoLogin } from './auth.js';

const STORAGE_KEY_TOKEN = 'taller_susc_token';
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USERNAME_REGEX = /^[a-zA-Z0-9._-]+$/;

let planesCache = [];
let suscTokenActual = '';
let suscEstadoActual = null;
let suscPollTimer = null;
let suscVerificando = false;

function limpiarParametroUrlSuscripcion() {
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('suscripcion') || url.searchParams.has('pago')) {
      url.searchParams.delete('suscripcion');
      url.searchParams.delete('pago');
      window.history.replaceState({}, document.title, url.pathname + (url.search ? url.search : '') + url.hash);
    }
  } catch (e) {}
}

export function detenerPollingSuscripcion() {
  if (suscPollTimer) {
    clearInterval(suscPollTimer);
    suscPollTimer = null;
  }
}

export function actualizarBotonRetomarSuscripcion() {
  const btn = document.getElementById('btn-retomar-suscripcion');
  if (!btn) return;
  const saved = String(localStorage.getItem(STORAGE_KEY_TOKEN) || '').trim();
  btn.classList.toggle('hidden', !saved);
}

function mostrarPasoSuscripcion(paso) {
  const pasos = ['planes', 'esperando', 'activar', 'exito'];
  pasos.forEach((p) => {
    document.getElementById(`susc-step-${p}`)?.classList.toggle('hidden', p !== paso);
  });

  // Indicador visual de progreso en cabecera del modal
  const mapaNum = { planes: 1, esperando: 2, activar: 3, exito: 4 };
  const numActual = mapaNum[paso] || 1;
  document.querySelectorAll('#susc-progress-steps .susc-step-pill').forEach((el) => {
    const n = Number(el.dataset.stepNum || 0);
    el.classList.toggle('active', n === numActual);
    el.classList.toggle('done', n < numActual);
  });
}

function renderizarTarjetasPlanes(planes, conektaDisponible) {
  const grid = document.getElementById('susc-planes-grid');
  const aviso = document.getElementById('susc-pasarela-aviso');
  if (!grid) return;

  if (aviso) {
    if (!conektaDisponible) {
      aviso.innerHTML =
        '⚠️ <strong>Pasarela Conekta pendiente de configuración:</strong> Los enlaces de pago aún no están activos. Contacta al administrador para completar tu alta.';
      aviso.classList.remove('hidden');
    } else {
      aviso.classList.add('hidden');
      aviso.innerHTML = '';
    }
  }

  grid.innerHTML = planes
    .map((p) => {
      const esAnual = p.codigo === 'anual';
      const precioGrande = Number(p.precio_mensual_equivalente || p.precio_mxn).toLocaleString('es-MX', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      });
      const totalAnual = Number(p.precio_mxn || 0).toLocaleString('es-MX', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      });
      const beneficiosHtml = (Array.isArray(p.beneficios) ? p.beneficios : [])
        .map((b) => `<li><span class="susc-check">✓</span><span>${escapeHtml(b)}</span></li>`)
        .join('');

      return `
        <article class="susc-plan-card ${esAnual ? 'susc-plan-destacado' : ''}">
          <div class="susc-plan-top">
            <span class="susc-plan-badge ${esAnual ? 'susc-badge-popular' : ''}">${escapeHtml(p.badge || p.nombre)}</span>
            <h4 class="susc-plan-title">${escapeHtml(p.nombre)}</h4>
            <p class="susc-plan-desc">${escapeHtml(p.descripcion || '')}</p>
          </div>

          <div class="susc-plan-price-box">
            <div class="susc-plan-price">
              <span class="susc-currency">$</span>
              <span class="susc-amount">${precioGrande}</span>
              <span class="susc-period">MXN / mes</span>
            </div>
            <div class="susc-plan-billing">
              ${
                esAnual
                  ? `Pago anual de <strong>$${totalAnual} MXN</strong> · <strong>Ahorras $${Number(p.ahorro_mxn || 1800).toLocaleString('es-MX')} MXN</strong>`
                  : 'Cobro mensual · Cancela o cambia de plan cuando quieras'
              }
            </div>
          </div>

          <ul class="susc-benefits-list">${beneficiosHtml}</ul>

          <div class="susc-plan-cta-wrap">
            <button type="button"
              class="btn ${esAnual ? 'btn-approve' : ''} susc-btn-pagar"
              data-action="susc-elegir-plan"
              data-plan="${escapeHtml(p.codigo)}"
              ${p.disponible ? '' : 'disabled'}>
              ${p.disponible ? `💳 Pagar ${escapeHtml(p.nombre)} con Conekta` : 'No disponible aún'}
            </button>
            <div class="susc-methods-note">Tarjeta crédito/débito · SPEI · OXXO Pay · Activación automática</div>
          </div>
        </article>
      `;
    })
    .join('');
}

export async function cargarPlanesSuscripcion() {
  const grid = document.getElementById('susc-planes-grid');
  if (grid && planesCache.length === 0) {
    grid.innerHTML = '<p style="color: var(--text-muted); padding: 14px 0;">Cargando planes disponibles...</p>';
  }
  try {
    const res = await fetch('/api/suscripciones/planes', { cache: 'no-store' });
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      if (grid) grid.innerHTML = `<p style="color: var(--kpi-red);">${escapeHtml(data.error || 'Error cargando planes.')}</p>`;
      return;
    }
    planesCache = Array.isArray(data.planes) ? data.planes : [];
    renderizarTarjetasPlanes(planesCache, Boolean(data.conekta_disponible));
  } catch (err) {
    console.error('Error cargando planes:', err);
    if (grid) grid.innerHTML = '<p style="color: var(--kpi-red);">No se pudo conectar con el servidor.</p>';
  }
}

export async function abrirModalSuscripcion(opciones = {}) {
  const modal = document.getElementById('modal-suscripcion');
  if (!modal) return;
  modal.classList.remove('hidden');

  if (opciones.retomarToken) {
    suscTokenActual = String(opciones.retomarToken).trim();
    await consultarYActualizarEstadoSuscripcion(true);
    return;
  }

  detenerPollingSuscripcion();
  mostrarPasoSuscripcion('planes');
  await cargarPlanesSuscripcion();
}

export function cerrarModalSuscripcion() {
  detenerPollingSuscripcion();
  document.getElementById('modal-suscripcion')?.classList.add('hidden');
  actualizarBotonRetomarSuscripcion();
}

export function volverASeleccionPlanes() {
  detenerPollingSuscripcion();
  mostrarPasoSuscripcion('planes');
  cargarPlanesSuscripcion();
}

function pintarVistaEsperandoPago(info) {
  const lblPlan = document.getElementById('susc-wait-plan-nombre');
  const lblMonto = document.getElementById('susc-wait-monto');
  const linkAbrir = document.getElementById('susc-wait-link-conekta');
  const estadoTexto = document.getElementById('susc-wait-status-text');
  const notaEstatico = document.getElementById('susc-wait-nota-estatico');

  if (lblPlan) lblPlan.textContent = info.plan_nombre || 'Plan seleccionado';
  if (lblMonto) {
    lblMonto.textContent = `$${Number(info.monto_mxn || 0).toLocaleString('es-MX', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })} MXN`;
  }
  if (linkAbrir) {
    if (info.checkout_url) {
      linkAbrir.href = info.checkout_url;
      linkAbrir.classList.remove('hidden');
    } else {
      linkAbrir.classList.add('hidden');
    }
  }
  if (estadoTexto) {
    estadoTexto.textContent =
      info.estado === 'expirado'
        ? 'El enlace de pago anterior expiró. Puedes seleccionar nuevamente tu plan para generar uno nuevo.'
        : info.estado === 'fallido'
          ? 'El pago fue rechazado por el banco o cancelado. Puedes reintentar con otro método de pago.'
          : 'Verificando confirmación de pago con Conekta automáticamente cada 4 segundos...';
  }
  if (notaEstatico) {
    notaEstatico.classList.toggle('hidden', info.modo_checkout !== 'link_estatico');
  }
}

function pintarFormularioActivacion(info) {
  const badgePlan = document.getElementById('susc-act-plan-badge');
  const refOrden = document.getElementById('susc-act-order-ref');

  if (badgePlan) {
    badgePlan.textContent = `${info.plan_nombre || 'Suscripción'} · $${Number(info.monto_mxn || 0).toLocaleString('es-MX', { minimumFractionDigits: 2 })} MXN`;
  }
  if (refOrden) {
    refOrden.textContent = info.conekta_order_id
      ? `Referencia Conekta: ${info.conekta_order_id}${info.metodo_pago ? ` (${info.metodo_pago})` : ''}`
      : 'Pago verificado y aprobado';
  }

  // Prellenar datos del comprador si Conekta los devolvió (sin pisar si el usuario ya escribió)
  if (!getValorElemento('susc-act-nombre') && info.comprador_nombre) {
    setValorElemento('susc-act-nombre', info.comprador_nombre);
  }
  if (!getValorElemento('susc-act-telefono') && info.comprador_telefono) {
    setValorElemento('susc-act-telefono', info.comprador_telefono);
  }
  if (!getValorElemento('susc-act-correo') && info.comprador_email) {
    setValorElemento('susc-act-correo', info.comprador_email);
  }

  setTimeout(() => document.getElementById('susc-act-nombre')?.focus(), 60);
}

function iniciarPollingSuscripcion() {
  detenerPollingSuscripcion();
  suscPollTimer = setInterval(() => {
    const modal = document.getElementById('modal-suscripcion');
    if (!modal || modal.classList.contains('hidden')) {
      detenerPollingSuscripcion();
      return;
    }
    consultarYActualizarEstadoSuscripcion(false);
  }, 4000);
}

export async function iniciarPagoPlanConekta(planCodigo, triggerBtn = null) {
  const comprador_nombre = getValorElemento('susc-pre-nombre').trim();
  const comprador_telefono = getValorElemento('susc-pre-telefono').trim();
  const comprador_email = getValorElemento('susc-pre-correo').trim().toLowerCase();

  if (comprador_nombre.length < 3) {
    mostrarToast('Ingresa tu nombre completo (mínimo 3 caracteres) para generar el enlace de pago.', 'warning');
    document.getElementById('susc-pre-nombre')?.focus();
    return;
  }
  const telDigitos = comprador_telefono.replace(/\D/g, '');
  if (telDigitos.length < 10 || telDigitos.length > 15 || /^(\d)\1+$/.test(telDigitos)) {
    mostrarToast('Ingresa un número de teléfono válido de 10 dígitos para tu comprobante Conekta.', 'warning');
    document.getElementById('susc-pre-telefono')?.focus();
    return;
  }
  if (!EMAIL_REGEX.test(comprador_email)) {
    mostrarToast('Ingresa un correo electrónico válido para tu comprobante Conekta.', 'warning');
    document.getElementById('susc-pre-correo')?.focus();
    return;
  }

  const btns = document.querySelectorAll('.susc-btn-pagar');
  btns.forEach((b) => {
    b.disabled = true;
  });
  const txtOriginal = triggerBtn ? triggerBtn.textContent : '';
  if (triggerBtn) triggerBtn.textContent = 'Generando enlace seguro Conekta...';

  try {
    const res = await fetch('/api/suscripciones/iniciar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        plan_codigo: planCodigo,
        comprador_nombre,
        comprador_telefono,
        comprador_email
      })
    });
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      mostrarToast(data.error || 'No se pudo generar el enlace de pago Conekta.', 'error', 5000);
      return;
    }

    suscTokenActual = data.token;
    suscEstadoActual = data;
    localStorage.setItem(STORAGE_KEY_TOKEN, suscTokenActual);
    actualizarBotonRetomarSuscripcion();

    pintarVistaEsperandoPago(data);
    mostrarPasoSuscripcion('esperando');
    iniciarPollingSuscripcion();

    // Abrir pasarela segura de Conekta en nueva pestaña (con botón de respaldo visible en pantalla)
    if (data.checkout_url) {
      const win = window.open(data.checkout_url, '_blank', 'noopener,noreferrer');
      if (!win) {
        mostrarToast(
          'Tu navegador bloqueó la ventana emergente. Haz clic en "Abrir Enlace de Pago Conekta".',
          'info',
          5000
        );
      } else {
        mostrarToast(
          'Enlace de pago Conekta abierto. En cuanto se apruebe tu pago aparecerá el formulario para crear tu cuenta.',
          'success',
          5000
        );
      }
    }
  } catch (err) {
    console.error('Error iniciando suscripción Conekta:', err);
    mostrarToast('Error de conexión al generar el enlace de pago.', 'error');
  } finally {
    btns.forEach((b) => {
      b.disabled = false;
    });
    if (triggerBtn && txtOriginal) triggerBtn.textContent = txtOriginal;
  }
}

export async function consultarYActualizarEstadoSuscripcion(manual = false) {
  const token = String(suscTokenActual || localStorage.getItem(STORAGE_KEY_TOKEN) || '').trim();
  if (!token || suscVerificando) return;

  suscVerificando = true;
  const btnManual = document.getElementById('btn-susc-verificar-ahora');
  if (manual && btnManual) {
    btnManual.disabled = true;
    btnManual.textContent = 'Verificando con Conekta...';
  }

  try {
    const res = await fetch(`/api/suscripciones/estado/${encodeURIComponent(token)}`, { cache: 'no-store' });
    const data = await leerJsonSeguro(res);

    if (!res.ok) {
      if (res.status === 404) {
        localStorage.removeItem(STORAGE_KEY_TOKEN);
        suscTokenActual = '';
        actualizarBotonRetomarSuscripcion();
        detenerPollingSuscripcion();
        mostrarPasoSuscripcion('planes');
        await cargarPlanesSuscripcion();
      }
      if (manual) {
        mostrarToast(data.error || 'No se pudo consultar el estado del pago.', 'warning');
      }
      return;
    }

    suscTokenActual = data.token || token;
    suscEstadoActual = data;

    if (data.estado === 'pagado') {
      detenerPollingSuscripcion();
      pintarFormularioActivacion(data);
      mostrarPasoSuscripcion('activar');
      mostrarToast('¡Pago aprobado por Conekta! Ahora crea tu cuenta de administrador.', 'success', 5500);
      return;
    }

    if (data.estado === 'activado') {
      detenerPollingSuscripcion();
      localStorage.removeItem(STORAGE_KEY_TOKEN);
      limpiarParametroUrlSuscripcion();
      actualizarBotonRetomarSuscripcion();
      pintarVistaExito({
        username: data.usuario_admin || '',
        plan_nombre: data.plan_nombre || 'Plan Activo',
        suscripcion_fin: ''
      });
      mostrarPasoSuscripcion('exito');
      return;
    }

    pintarVistaEsperandoPago(data);
    mostrarPasoSuscripcion('esperando');
    if (data.estado === 'pendiente') {
      iniciarPollingSuscripcion();
      if (manual) {
        mostrarToast(
          'Tu pago aún aparece pendiente en Conekta. Si pagaste por SPEI u OXXO puede tardar unos segundos en reflejarse.',
          'info',
          4500
        );
      }
    } else {
      detenerPollingSuscripcion();
      if (manual) {
        mostrarToast('El enlace de pago expiró o fue rechazado. Selecciona tu plan nuevamente.', 'warning', 4500);
      }
    }
  } catch (err) {
    console.error('Error consultando estado suscripción:', err);
    if (manual) {
      mostrarToast('No se pudo conectar con el servidor para verificar el pago.', 'error');
    }
  } finally {
    suscVerificando = false;
    if (btnManual) {
      btnManual.disabled = false;
      btnManual.textContent = '🔄 Ya realicé mi pago, verificar ahora';
    }
  }
}

function pintarVistaExito({ username, plan_nombre, suscripcion_fin }) {
  const lblUser = document.getElementById('susc-ok-username');
  const lblPlan = document.getElementById('susc-ok-plan');
  const lblVig = document.getElementById('susc-ok-vigencia');

  if (lblUser) lblUser.textContent = username || 'tu_usuario';
  if (lblPlan) lblPlan.textContent = plan_nombre || 'Suscripción Activa';
  if (lblVig) {
    lblVig.textContent = suscripcion_fin ? `Vigencia activa hasta: ${suscripcion_fin}` : 'Taller activo e independiente';
  }
  const btnLogin = document.getElementById('btn-susc-ir-login');
  if (btnLogin) btnLogin.dataset.username = username || '';
}

export async function activarCuentaSuscripcion(e) {
  e.preventDefault();
  const token = String(suscTokenActual || localStorage.getItem(STORAGE_KEY_TOKEN) || '').trim();
  const nombre_completo = getValorElemento('susc-act-nombre').trim();
  const telefono = getValorElemento('susc-act-telefono').trim();
  const correo = getValorElemento('susc-act-correo').trim().toLowerCase();
  const username = getValorElemento('susc-act-username').trim();
  const password = getValorElemento('susc-act-password');
  const passwordConfirm = getValorElemento('susc-act-password-confirm');

  if (nombre_completo.length < 3) {
    mostrarToast('Ingresa tu nombre completo (mínimo 3 caracteres).', 'warning');
    document.getElementById('susc-act-nombre')?.focus();
    return;
  }
  const telDigitos = telefono.replace(/\D/g, '');
  if (telDigitos.length < 10 || telDigitos.length > 15 || /^(\d)\1+$/.test(telDigitos)) {
    mostrarToast('Ingresa un número de teléfono válido de 10 dígitos.', 'warning');
    document.getElementById('susc-act-telefono')?.focus();
    return;
  }
  if (!EMAIL_REGEX.test(correo)) {
    mostrarToast('Ingresa un correo electrónico válido.', 'warning');
    document.getElementById('susc-act-correo')?.focus();
    return;
  }
  if (username.length < 3 || username.length > 40 || !USERNAME_REGEX.test(username)) {
    mostrarToast(
      'El usuario debe tener entre 3 y 40 caracteres (solo letras, números, punto, guion o guion bajo).',
      'warning'
    );
    document.getElementById('susc-act-username')?.focus();
    return;
  }
  if (password.length < 6 || password.length > 100) {
    mostrarToast('La contraseña debe tener al menos 6 caracteres.', 'warning');
    document.getElementById('susc-act-password')?.focus();
    return;
  }
  if (password !== passwordConfirm) {
    mostrarToast('La confirmación de contraseña no coincide.', 'warning');
    document.getElementById('susc-act-password-confirm')?.focus();
    return;
  }

  const btn = document.getElementById('btn-susc-activar-submit');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Creando tu taller y cuenta...';
  }

  try {
    const res = await fetch('/api/suscripciones/activar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token,
        nombre_completo,
        telefono,
        correo,
        username,
        password
      })
    });
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      mostrarToast(data.error || 'No se pudo completar el registro de tu cuenta.', 'error', 5000);
      return;
    }

    localStorage.removeItem(STORAGE_KEY_TOKEN);
    suscTokenActual = '';
    limpiarParametroUrlSuscripcion();
    actualizarBotonRetomarSuscripcion();
    document.getElementById('form-susc-activar')?.reset();

    pintarVistaExito({
      username: data.username || username,
      plan_nombre: data.plan_nombre || suscEstadoActual?.plan_nombre || 'Plan Activo',
      suscripcion_fin: data.suscripcion_fin || ''
    });
    mostrarPasoSuscripcion('exito');
    mostrarToast(data.message || '¡Tu taller está listo! Inicia sesión para configurar.', 'success', 5500);
  } catch (err) {
    console.error('Error activando cuenta de suscripción:', err);
    mostrarToast('Error de conexión al crear tu cuenta.', 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '🚀 Crear Mi Cuenta y Activar Taller';
    }
  }
}

export function irALoginDesdeSuscripcion(username = '') {
  cerrarModalSuscripcion();
  cambiarModoLogin('taller');
  const userEl = document.getElementById('login-user');
  const passEl = document.getElementById('login-pass');
  if (userEl && username) {
    userEl.value = username;
  }
  if (passEl) {
    passEl.readOnly = false;
    passEl.value = '';
    setTimeout(() => passEl.focus(), 60);
  }
}

export async function inicializarFlujoSuscripcionUrl() {
  actualizarBotonRetomarSuscripcion();
  try {
    const params = new URLSearchParams(window.location.search);
    const tokenUrl = String(params.get('suscripcion') || '').trim();
    if (tokenUrl && /^[a-f0-9]{24,80}$/i.test(tokenUrl)) {
      localStorage.setItem(STORAGE_KEY_TOKEN, tokenUrl);
      actualizarBotonRetomarSuscripcion();
      await abrirModalSuscripcion({ retomarToken: tokenUrl });
    }
  } catch (e) {}
}
