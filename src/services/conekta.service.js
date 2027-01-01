const crypto = require('crypto');
const {
  APP_DOMAIN,
  APP_BASE_URL,
  APP_BRAND_NAME,
  CONEKTA_PRIVATE_KEY,
  CONEKTA_WEBHOOK_PUBLIC_KEY,
  CONEKTA_API_VERSION,
  CONEKTA_PAYMENT_METHODS
} = require('../config/env');

const CONEKTA_API_BASE = 'https://api.conekta.io';

function obtenerPrivateKeyConekta() {
  return String(process.env.CONEKTA_PRIVATE_KEY || CONEKTA_PRIVATE_KEY || '').trim();
}

function obtenerWebhookPublicKeyConekta() {
  return String(process.env.CONEKTA_WEBHOOK_PUBLIC_KEY || CONEKTA_WEBHOOK_PUBLIC_KEY || '').trim();
}

function obtenerApiVersionConekta() {
  return String(process.env.CONEKTA_API_VERSION || CONEKTA_API_VERSION || '2.2.0').trim() || '2.2.0';
}

function conektaApiConfigurada() {
  return Boolean(obtenerPrivateKeyConekta());
}

function conektaWebhookKeyConfigurada() {
  return Boolean(obtenerWebhookPublicKeyConekta());
}

function construirHeadersConekta(privateKey = obtenerPrivateKeyConekta()) {
  return {
    Accept: `application/vnd.conekta-v${obtenerApiVersionConekta()}+json`,
    'Content-Type': 'application/json',
    Authorization: `Bearer ${privateKey}`,
    'Accept-Language': 'es'
  };
}

function validarUrlPagoConekta(rawUrl) {
  const txt = String(rawUrl || '').trim();
  if (!txt) return '';
  if (txt.length > 500) return null;
  try {
    const parsed = new URL(txt);
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch (e) {
    return null;
  }
}

function normalizarClavePublicaPem(rawKey) {
  let key = String(rawKey || '').trim();
  if (!key) return '';
  key = key.replace(/\\n/g, '\n').replace(/\r\n/g, '\n').trim();
  if (!key.includes('BEGIN PUBLIC KEY') && !key.includes('BEGIN RSA PUBLIC KEY')) {
    const clean = key.replace(/\s+/g, '');
    const chunks = clean.match(/.{1,64}/g) || [clean];
    key = `-----BEGIN PUBLIC KEY-----\n${chunks.join('\n')}\n-----END PUBLIC KEY-----`;
  }
  return key;
}

/**
 * Verifica la firma criptográfica oficial de Webhooks Conekta (header DIGEST, RSA-SHA256 Base64).
 */
function verificarFirmaWebhookConekta(rawBodyBuffer, digestHeader, publicKeyOverride = null) {
  const pubRaw = publicKeyOverride !== null ? publicKeyOverride : obtenerWebhookPublicKeyConekta();
  const pem = normalizarClavePublicaPem(pubRaw);
  const digest = String(digestHeader || '').trim();
  if (!pem || !digest || !rawBodyBuffer) return false;

  try {
    const payloadBuf = Buffer.isBuffer(rawBodyBuffer) ? rawBodyBuffer : Buffer.from(String(rawBodyBuffer), 'utf8');
    const sigBuf = Buffer.from(digest, 'base64');
    if (sigBuf.length === 0) return false;
    return crypto.verify('sha256', payloadBuf, pem, sigBuf);
  } catch (err) {
    console.warn('Error verificando firma DIGEST de Conekta:', err.message);
    return false;
  }
}

async function fetchConektaJson(endpointPath, options = {}) {
  const privateKey = obtenerPrivateKeyConekta();
  if (!privateKey) {
    const err = new Error('CONEKTA_PRIVATE_KEY no está configurada.');
    err.code = 'CONEKTA_NOT_CONFIGURED';
    throw err;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(`${CONEKTA_API_BASE}${endpointPath}`, {
      ...options,
      headers: {
        ...construirHeadersConekta(privateKey),
        ...(options.headers || {})
      },
      signal: controller.signal
    });
    const text = await res.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch (e) {
      data = { raw: text };
    }
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      const timeoutErr = new Error('Conekta tardó demasiado en responder. Intenta nuevamente en unos segundos.');
      timeoutErr.statusCode = 504;
      timeoutErr.code = 'CONEKTA_TIMEOUT';
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

function extraerMensajeErrorConekta(data) {
  if (!data || typeof data !== 'object') return 'Error de comunicación con Conekta.';
  if (Array.isArray(data.details) && data.details.length > 0) {
    return data.details
      .map((d) => d.message || d.debug_message || '')
      .filter(Boolean)
      .join(' · ');
  }
  return data.message || data.error || 'Conekta rechazó la solicitud de pago.';
}

/**
 * Conekta exige formato estrictamente alfanumérico (letras ASCII, números y espacios) en checkout.name y customer_info.name.
 */
function sanitizarTextoAlfanumericoConekta(texto, maxLen = 80) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function formatearTelefonoConekta(telefono) {
  const digitos = String(telefono || '').replace(/\D/g, '');
  if (digitos.length >= 10) {
    return digitos.slice(-10);
  }
  return digitos;
}

/**
 * Genera un Link de Pago único en Conekta Direct API (POST /checkouts, type: PaymentLink).
 * Documentación: https://developers.conekta.com/docs/generar-link-de-pago-v%C3%ADa-api
 */
async function crearLinkPagoConekta({ plan, tokenPublico, baseUrl = APP_BASE_URL, customerInfo = null }) {
  const cleanBase = String(baseUrl || APP_BASE_URL).replace(/\/+$/, '');
  // Conekta exige expires_at entre 2 y 365 días en el futuro (segundos UNIX)
  const expiresAt = Math.floor(Date.now() / 1000) + 72 * 3600;
  const successUrl = `${cleanBase}/?suscripcion=${encodeURIComponent(tokenPublico)}&pago=ok`;
  const failureUrl = `${cleanBase}/?suscripcion=${encodeURIComponent(tokenPublico)}&pago=error`;

  const brandClean = sanitizarTextoAlfanumericoConekta(APP_BRAND_NAME, 40) || 'Tu Taller Mecanico';
  const planClean = sanitizarTextoAlfanumericoConekta(plan.nombre, 40) || 'Plan Suscripcion';
  const checkoutName = sanitizarTextoAlfanumericoConekta(`${planClean} ${brandClean}`, 80);
  const itemName = sanitizarTextoAlfanumericoConekta(
    `${planClean} ${plan.duracion_meses === 12 ? '12 meses' : '1 mes'} ${brandClean}`,
    100
  );

  const custName = sanitizarTextoAlfanumericoConekta(customerInfo?.name || '', 80);
  const custEmail = String(customerInfo?.email || '').trim().toLowerCase().slice(0, 120);
  const custPhone = formatearTelefonoConekta(customerInfo?.phone || '');

  if (!custName || custName.length < 3 || !custEmail || custPhone.length < 10) {
    const err = new Error('Ingresa tu nombre completo, teléfono de 10 dígitos y correo electrónico para generar tu enlace de pago Conekta.');
    err.statusCode = 400;
    throw err;
  }

  const orderTemplate = {
    currency: 'MXN',
    line_items: [
      {
        name: itemName,
        unit_price: Number(plan.monto_centavos),
        quantity: 1
      }
    ],
    customer_info: {
      name: custName,
      email: custEmail,
      phone: custPhone
    },
    metadata: {
      suscripcion_token: tokenPublico,
      plan_codigo: plan.codigo,
      plataforma: APP_DOMAIN
    }
  };

  const payloadBase = {
    name: checkoutName,
    type: 'PaymentLink',
    recurrent: false,
    expires_at: expiresAt,
    allowed_payment_methods: CONEKTA_PAYMENT_METHODS,
    needs_shipping_contact: false,
    order_template: orderTemplate
  };

  // Intento 1: incluir redirección automática post-pago hacia nuestro sistema
  const payloadConRedirect = {
    ...payloadBase,
    success_url: successUrl,
    failure_url: failureUrl,
    redirection_time: 4
  };

  let resp = await fetchConektaJson('/checkouts', {
    method: 'POST',
    body: JSON.stringify(payloadConRedirect)
  });

  // Fallback limpio si la versión/cuenta de Conekta no admite URLs de redirección en type=PaymentLink
  if (!resp.ok && resp.status === 422) {
    const msgErr = extraerMensajeErrorConekta(resp.data).toLowerCase();
    if (msgErr.includes('success_url') || msgErr.includes('failure_url') || msgErr.includes('redirection')) {
      resp = await fetchConektaJson('/checkouts', {
        method: 'POST',
        body: JSON.stringify(payloadBase)
      });
    }
  }

  if (!resp.ok) {
    const err = new Error(extraerMensajeErrorConekta(resp.data));
    err.statusCode = 502;
    err.conektaStatus = resp.status;
    err.conektaData = resp.data;
    throw err;
  }

  const checkoutId = String(resp.data?.id || '').trim();
  const checkoutUrl = String(resp.data?.url || resp.data?.checkout_url || '').trim();
  if (!checkoutId || !checkoutUrl) {
    throw new Error('Conekta respondió sin URL de pago válida.');
  }

  return {
    checkout_id: checkoutId,
    checkout_url: checkoutUrl,
    expires_at: resp.data?.expires_at || expiresAt,
    raw: resp.data
  };
}

async function consultarCheckoutConekta(checkoutId) {
  const id = String(checkoutId || '').trim();
  if (!id) return null;
  const resp = await fetchConektaJson(`/checkouts/${encodeURIComponent(id)}`, { method: 'GET' });
  if (!resp.ok) return null;
  return resp.data;
}

async function consultarOrdenConekta(orderId) {
  const id = String(orderId || '').trim();
  if (!id) return null;
  const resp = await fetchConektaJson(`/orders/${encodeURIComponent(id)}`, { method: 'GET' });
  if (!resp.ok) return null;
  return resp.data;
}

function extraerMetodoPagoDeOrden(order) {
  const charges = Array.isArray(order?.charges?.data) ? order.charges.data : [];
  const paidCharge = charges.find((c) => String(c.status || '').toLowerCase() === 'paid') || charges[0];
  const pm = paidCharge?.payment_method || {};
  const tipo = String(pm.type || pm.object || '').toLowerCase();
  if (tipo.includes('card') || tipo.includes('credit') || tipo.includes('debit')) return 'Tarjeta';
  if (tipo.includes('spei') || tipo.includes('bank')) return 'SPEI';
  if (tipo.includes('oxxo') || tipo.includes('cash')) return 'OXXO / Efectivo';
  return tipo ? tipo.slice(0, 40) : 'Conekta';
}

function extraerDatosCompradorDeOrden(order) {
  const info = order?.customer_info || {};
  const nombre = String(info.name || '').trim().slice(0, 160);
  const email = String(info.email || '').trim().slice(0, 160);
  const phoneRaw = String(info.phone || '').replace(/\D/g, '');
  const telefono = phoneRaw.length > 10 && phoneRaw.startsWith('52') ? phoneRaw.slice(-10) : phoneRaw.slice(0, 15);
  return { nombre, email, telefono };
}

/**
 * Consulta activamente a Conekta si un checkout ya fue pagado (respaldo en tiempo real además del Webhook).
 */
async function verificarPagoCheckoutEnConekta(checkoutId) {
  if (!conektaApiConfigurada() || !checkoutId) {
    return { pagado: false };
  }

  try {
    const chk = await consultarCheckoutConekta(checkoutId);
    if (!chk) return { pagado: false };

    const status = String(chk.status || '').toLowerCase();
    const paidCount = Number(chk.paid_payments_count || 0);
    const ordersCount = Number(chk.orders_count || 0);

    // Determinar si hay evidencia de pago confirmado en el checkout
    const esPagadoPorCheckout = status === 'paid' || paidCount > 0;

    // Buscar si Conekta devuelve referencia directa de orden
    let orderId = String(chk.order_id || chk.orders?.[0]?.id || chk.orders?.data?.[0]?.id || '').trim();
    let orden = null;

    if (orderId) {
      orden = await consultarOrdenConekta(orderId);
      if (orden && String(orden.payment_status || '').toLowerCase() === 'paid') {
        const comprador = extraerDatosCompradorDeOrden(orden);
        return {
          pagado: true,
          order_id: String(orden.id || orderId),
          metodo_pago: extraerMetodoPagoDeOrden(orden),
          comprador
        };
      }
    }

    if (esPagadoPorCheckout) {
      return {
        pagado: true,
        order_id: orderId || `chk_${checkoutId}`,
        metodo_pago: 'Conekta',
        comprador: { nombre: '', email: '', telefono: '' }
      };
    }

    if (status === 'expired' || status === 'cancelled' || status === 'canceled') {
      return { pagado: false, expirado: true };
    }

    return { pagado: false, orders_count: ordersCount };
  } catch (err) {
    console.warn('Aviso verificando estado de checkout en Conekta:', err.message);
    return { pagado: false };
  }
}

/**
 * Prueba en vivo la conexión con la API de Conekta usando CONEKTA_PRIVATE_KEY (solo Super-Admin).
 */
async function probarConexionConekta() {
  const apiVersion = obtenerApiVersionConekta();
  const webhookKeyEnv = conektaWebhookKeyConfigurada();

  if (!conektaApiConfigurada()) {
    return {
      ok: false,
      status: 0,
      api_version: apiVersion,
      entorno: 'Sin llave API',
      livemode: null,
      webhook_keys_count: 0,
      webhook_key_env_configurada: webhookKeyEnv,
      detalle: 'CONEKTA_PRIVATE_KEY no está configurada en las variables de entorno del servidor.'
    };
  }

  try {
    const [chkResp, whResp] = await Promise.all([
      fetchConektaJson('/checkouts?limit=1', { method: 'GET' }),
      fetchConektaJson('/webhook_keys', { method: 'GET' }).catch(() => ({ ok: false, status: 0, data: {} }))
    ]);

    if (!chkResp.ok) {
      return {
        ok: false,
        status: chkResp.status,
        api_version: apiVersion,
        entorno: 'Error de autenticación',
        livemode: null,
        webhook_keys_count: 0,
        webhook_key_env_configurada: webhookKeyEnv,
        detalle: `Conekta respondió HTTP ${chkResp.status}: ${extraerMensajeErrorConekta(chkResp.data)}`
      };
    }

    const chkLista = Array.isArray(chkResp.data?.data) ? chkResp.data.data : [];
    const whLista = Array.isArray(whResp.data?.data) ? whResp.data.data : [];
    const livemodeDetectado =
      typeof chkLista[0]?.livemode === 'boolean'
        ? chkLista[0].livemode
        : typeof whLista[0]?.livemode === 'boolean'
          ? whLista[0].livemode
          : null;

    const entorno =
      livemodeDetectado === true
        ? 'Producción (Cobros Reales)'
        : livemodeDetectado === false
          ? 'Pruebas (Sandbox)'
          : 'Conectado (API Conekta)';

    return {
      ok: true,
      status: chkResp.status,
      api_version: apiVersion,
      entorno,
      livemode: livemodeDetectado,
      webhook_keys_count: whLista.length,
      webhook_key_env_configurada: webhookKeyEnv,
      detalle: `Conexión exitosa con Conekta API v${apiVersion} (${entorno}). Llaves de webhook en Conekta: ${whLista.length}.`
    };
  } catch (err) {
    return {
      ok: false,
      status: err.statusCode || 502,
      api_version: apiVersion,
      entorno: 'Sin conexión',
      livemode: null,
      webhook_keys_count: 0,
      webhook_key_env_configurada: webhookKeyEnv,
      detalle: err.message || 'No se pudo establecer conexión con api.conekta.io.'
    };
  }
}

module.exports = {
  conektaApiConfigurada,
  conektaWebhookKeyConfigurada,
  validarUrlPagoConekta,
  normalizarClavePublicaPem,
  verificarFirmaWebhookConekta,
  crearLinkPagoConekta,
  consultarCheckoutConekta,
  consultarOrdenConekta,
  verificarPagoCheckoutEnConekta,
  probarConexionConekta,
  sanitizarTextoAlfanumericoConekta,
  extraerMetodoPagoDeOrden,
  extraerDatosCompradorDeOrden
};
