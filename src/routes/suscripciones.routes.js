const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const { queryDB, execDB, withTransaction } = require('../db');
const {
  APP_BASE_URL,
  CONFIG_DEFAULT,
  PLANES_SUSCRIPCION,
  CONEKTA_LINK_MENSUAL,
  CONEKTA_LINK_ANUAL
} = require('../config/env');
const {
  suscripcionInitLimiter,
  suscripcionEstadoLimiter,
  suscripcionActivarLimiter
} = require('../middleware/auth');
const { cifrarPasswordVault } = require('../utils/crypto');
const {
  obtenerFechaLocalISO,
  sumarMesesAFechaLocalISO,
  esTelefonoValido
} = require('../utils/validators');
const {
  conektaApiConfigurada,
  conektaWebhookKeyConfigurada,
  validarUrlPagoConekta,
  verificarFirmaWebhookConekta,
  crearLinkPagoConekta,
  consultarOrdenConekta,
  verificarPagoCheckoutEnConekta,
  extraerMetodoPagoDeOrden,
  extraerDatosCompradorDeOrden
} = require('../services/conekta.service');
const { registrarAuditoria } = require('../services/audit.service');

const USERNAME_REGEX = /^[a-zA-Z0-9._-]+$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const TOKEN_REGEX = /^[a-f0-9]{24,80}$/i;

function crearSlug(texto) {
  return String(texto || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

function parsearTimestampDbMs(val) {
  if (val instanceof Date) return val.getTime();
  const txt = String(val || '').trim();
  if (!txt) return NaN;
  if (txt.includes('T') || txt.endsWith('Z') || /[+-]\d{2}:?\d{2}$/.test(txt)) {
    return new Date(txt).getTime();
  }
  return new Date(txt.replace(' ', 'T') + 'Z').getTime();
}

function obtenerBaseUrlPublica(req) {
  if (process.env.APP_BASE_URL && String(process.env.APP_BASE_URL).trim()) {
    return String(process.env.APP_BASE_URL).trim().replace(/\/+$/, '');
  }
  const host = req?.get?.('host');
  if (host && !host.includes('127.0.0.1') && !host.includes('localhost')) {
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
    return `${String(proto).split(',')[0].trim()}://${host}`;
  }
  return APP_BASE_URL;
}

async function obtenerLinksEstaticosConekta() {
  let linkMensualDb = '';
  let linkAnualDb = '';
  try {
    const rows = await queryDB(
      `SELECT clave, valor FROM plataforma_config WHERE clave IN ('conekta_link_mensual', 'conekta_link_anual')`
    );
    for (const r of rows) {
      if (r.clave === 'conekta_link_mensual') linkMensualDb = String(r.valor || '').trim();
      if (r.clave === 'conekta_link_anual') linkAnualDb = String(r.valor || '').trim();
    }
  } catch (e) {}

  const envMensual = String(process.env.CONEKTA_LINK_MENSUAL || CONEKTA_LINK_MENSUAL || '').trim();
  const envAnual = String(process.env.CONEKTA_LINK_ANUAL || CONEKTA_LINK_ANUAL || '').trim();

  const mensual = validarUrlPagoConekta(linkMensualDb || envMensual) || '';
  const anual = validarUrlPagoConekta(linkAnualDb || envAnual) || '';
  return { mensual, anual };
}

function resolverPlanPorCodigo(codigo) {
  const key = String(codigo || '').trim().toLowerCase();
  return PLANES_SUSCRIPCION[key] || null;
}

function inferirPlanDesdeOrdenConekta(order) {
  const metaPlan = resolverPlanPorCodigo(order?.metadata?.plan_codigo);
  if (metaPlan) return metaPlan;

  const amount = Number(order?.amount || 0);
  if (amount === PLANES_SUSCRIPCION.anual.monto_centavos) return PLANES_SUSCRIPCION.anual;
  if (amount === PLANES_SUSCRIPCION.mensual.monto_centavos) return PLANES_SUSCRIPCION.mensual;

  const items = Array.isArray(order?.line_items?.data) ? order.line_items.data : [];
  const nombres = items.map((i) => String(i.name || '').toLowerCase()).join(' ');
  if (nombres.includes('anual') || nombres.includes('12 mes') || amount >= 400000) {
    return PLANES_SUSCRIPCION.anual;
  }
  return PLANES_SUSCRIPCION.mensual;
}

function formatearRespuestaEstadoPublico(row) {
  const plan = resolverPlanPorCodigo(row.plan_codigo);
  return {
    token: row.token_publico,
    estado: row.estado,
    plan_codigo: row.plan_codigo,
    plan_nombre: row.plan_nombre || plan?.nombre || row.plan_codigo,
    monto_mxn: Number(row.monto_mxn) || plan?.precio_mxn || 0,
    cobro_detalle: plan?.cobro_detalle || '',
    modo_checkout: row.modo_checkout || 'api',
    checkout_url: row.checkout_url || '',
    conekta_order_id: row.conekta_order_id || '',
    metodo_pago: row.metodo_pago_conekta || '',
    comprador_nombre: row.comprador_nombre || '',
    comprador_telefono: row.comprador_telefono || '',
    comprador_email: row.comprador_email || '',
    usuario_admin: row.usuario_admin || '',
    taller_id: row.taller_id ? Number(row.taller_id) : null,
    fecha_pago: row.fecha_pago || '',
    fecha_activacion: row.fecha_activacion || ''
  };
}

/**
 * Handler del Webhook oficial de Conekta (requiere raw body Buffer montado antes de express.json()).
 * Eventos soportados: order.paid, checkout.paid, order.expired, order.declined, order.canceled, checkout.expired.
 */
async function manejarWebhookConekta(req, res) {
  const rawBuffer = Buffer.isBuffer(req.body)
    ? req.body
    : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}), 'utf8');

  let evento;
  try {
    evento = JSON.parse(rawBuffer.toString('utf8'));
  } catch (e) {
    return res.status(400).json({ error: 'Payload JSON inválido en webhook Conekta.' });
  }

  const tipoEvento = String(evento?.type || '').trim().toLowerCase();
  const eventId = String(evento?.id || '').trim().slice(0, 120);
  const objeto = evento?.data?.object || {};

  const tieneWebhookKey = conektaWebhookKeyConfigurada();
  const tieneApiKey = conektaApiConfigurada();
  const digestHeader = req.headers['digest'] || req.headers['x-conekta-signature'] || '';

  // Verificación criptográfica RSA-SHA256 obligatoria cuando CONEKTA_WEBHOOK_PUBLIC_KEY está configurada
  let firmaVerificada = false;
  if (tieneWebhookKey) {
    firmaVerificada = verificarFirmaWebhookConekta(rawBuffer, digestHeader);
    if (!firmaVerificada) {
      console.warn('Webhook Conekta rechazado: firma DIGEST inválida.');
      return res.status(401).json({ error: 'Firma de webhook Conekta inválida.' });
    }
  } else if (!tieneApiKey) {
    console.warn('Webhook Conekta rechazado: configura CONEKTA_WEBHOOK_PUBLIC_KEY o CONEKTA_PRIVATE_KEY.');
    return res.status(401).json({ error: 'Webhook Conekta no verificado (faltan claves de configuración).' });
  }

  // Ignorar silenciosamente eventos no relevantes (confirmando 200 para que Conekta no reintente)
  const eventosPago = new Set(['order.paid', 'checkout.paid']);
  const eventosFallo = new Set(['order.expired', 'order.declined', 'order.canceled', 'checkout.expired']);
  if (!eventosPago.has(tipoEvento) && !eventosFallo.has(tipoEvento)) {
    return res.status(200).json({ ok: true, ignorado: true, tipo: tipoEvento });
  }

  try {
    // Manejo de expiración / rechazo (solo afecta registros aún pendientes)
    if (eventosFallo.has(tipoEvento)) {
      const tokenMeta = String(objeto?.metadata?.suscripcion_token || '').trim();
      const checkoutId = String(
        tipoEvento === 'checkout.expired'
          ? objeto?.id || ''
          : objeto?.channel?.checkout_request_id || objeto?.checkout?.id || ''
      ).trim();
      const orderId = String(tipoEvento.startsWith('order.') ? objeto?.id || '' : '').trim();

      let match = null;
      if (tokenMeta && TOKEN_REGEX.test(tokenMeta)) {
        const rows = await queryDB('SELECT id, estado FROM suscripciones_pagos WHERE token_publico = $1 LIMIT 1', [
          tokenMeta
        ]);
        match = rows[0] || null;
      }
      if (!match && checkoutId) {
        const rows = await queryDB('SELECT id, estado FROM suscripciones_pagos WHERE conekta_checkout_id = $1 LIMIT 1', [
          checkoutId
        ]);
        match = rows[0] || null;
      }
      if (!match && orderId) {
        const rows = await queryDB('SELECT id, estado FROM suscripciones_pagos WHERE conekta_order_id = $1 LIMIT 1', [
          orderId
        ]);
        match = rows[0] || null;
      }

      if (match && match.estado === 'pendiente') {
        const nuevoEstado = tipoEvento.includes('declined') ? 'fallido' : 'expirado';
        await execDB('UPDATE suscripciones_pagos SET estado = $1, conekta_event_id = $2 WHERE id = $3', [
          nuevoEstado,
          eventId,
          Number(match.id)
        ]);
      }
      return res.status(200).json({ ok: true, tipo: tipoEvento });
    }

    // Eventos de pago aprobado (order.paid / checkout.paid)
    let orderObj = tipoEvento === 'order.paid' ? objeto : null;
    let checkoutId = String(
      tipoEvento === 'checkout.paid'
        ? objeto?.id || ''
        : objeto?.channel?.checkout_request_id || objeto?.checkout?.id || ''
    ).trim();
    let orderId = String(
      tipoEvento === 'order.paid'
        ? objeto?.id || ''
        : objeto?.order_id || objeto?.orders?.[0]?.id || ''
    ).trim();

    // Si no había CONEKTA_WEBHOOK_PUBLIC_KEY, validamos obligatoriamente contra la API de Conekta antes de aprobar
    if (!firmaVerificada) {
      if (orderId) {
        const ordenReal = await consultarOrdenConekta(orderId);
        if (!ordenReal || String(ordenReal.payment_status || '').toLowerCase() !== 'paid') {
          return res.status(401).json({ error: 'No se pudo confirmar el pago contra la API de Conekta.' });
        }
        orderObj = ordenReal;
        checkoutId = checkoutId || String(ordenReal?.channel?.checkout_request_id || ordenReal?.checkout?.id || '').trim();
      } else if (checkoutId) {
        const verif = await verificarPagoCheckoutEnConekta(checkoutId);
        if (!verif.pagado) {
          return res.status(401).json({ error: 'El checkout no aparece como pagado en la API de Conekta.' });
        }
        orderId = verif.order_id || '';
      } else {
        return res.status(401).json({ error: 'Webhook sin firma ni referencia verificable en Conekta.' });
      }
    }

    const tokenMeta = String(
      orderObj?.metadata?.suscripcion_token || objeto?.order_template?.metadata?.suscripcion_token || ''
    ).trim();
    const comprador = orderObj
      ? extraerDatosCompradorDeOrden(orderObj)
      : extraerDatosCompradorDeOrden({ customer_info: objeto?.customer_info || {} });
    const metodoPago = orderObj ? extraerMetodoPagoDeOrden(orderObj) : 'Conekta';
    const ahoraIso = new Date().toISOString();

    // 1. Buscar suscripción existente de forma determinista
    let registro = null;
    if (tokenMeta && TOKEN_REGEX.test(tokenMeta)) {
      const rows = await queryDB('SELECT * FROM suscripciones_pagos WHERE token_publico = $1 LIMIT 1', [tokenMeta]);
      registro = rows[0] || null;
    }
    if (!registro && checkoutId) {
      const rows = await queryDB('SELECT * FROM suscripciones_pagos WHERE conekta_checkout_id = $1 LIMIT 1', [
        checkoutId
      ]);
      registro = rows[0] || null;
    }
    if (!registro && orderId) {
      const rows = await queryDB('SELECT * FROM suscripciones_pagos WHERE conekta_order_id = $1 LIMIT 1', [orderId]);
      registro = rows[0] || null;
    }

    // 2. Fallback inteligente para Links de Pago Estáticos: si hay exactamente 1 intento pendiente reciente del mismo plan
    const planInferido = inferirPlanDesdeOrdenConekta(orderObj || objeto);
    if (!registro && planInferido) {
      const candidatos = await queryDB(
        `SELECT * FROM suscripciones_pagos
         WHERE estado = 'pendiente' AND modo_checkout = 'link_estatico' AND plan_codigo = $1
         ORDER BY id DESC LIMIT 2`,
        [planInferido.codigo]
      );
      if (candidatos.length === 1) {
        const creadoMs = parsearTimestampDbMs(candidatos[0].fecha_creacion);
        if (!Number.isNaN(creadoMs) && Date.now() - creadoMs <= 90 * 60 * 1000) {
          registro = candidatos[0];
        }
      }
    }

    // Validación financiera defensiva de moneda (MXN) y monto mínimo en centavos
    const monedaOrden = String(orderObj?.currency || objeto?.currency || 'MXN').trim().toUpperCase();
    const montoOrdenCentavos =
      orderObj?.amount !== undefined && orderObj?.amount !== null
        ? Number(orderObj.amount)
        : objeto?.amount !== undefined && objeto?.amount !== null
          ? Number(objeto.amount)
          : null;

    if (monedaOrden && monedaOrden !== 'MXN') {
      await registrarAuditoria({
        req,
        taller_id: null,
        usuario: 'conekta_webhook',
        rol: 'sistema',
        accion: 'CONEKTA_PAGO_MONEDA_INVALIDA',
        entidad: 'suscripcion',
        entidad_id: registro?.id || orderId || '',
        detalle: `Webhook Conekta ignorado por moneda no soportada (${monedaOrden}, orden ${orderId || 'N/A'}).`
      });
      return res.status(200).json({ ok: false, motivo: 'moneda_invalida' });
    }

    if (registro) {
      if (registro.estado === 'pagado' || registro.estado === 'activado') {
        // Si el polling marcó primero con referencia provisional (chk_...) o sin datos de comprador, enriquecer silenciosamente
        const orderActual = String(registro.conekta_order_id || '');
        const necesitaOrderReal = Boolean(orderId) && !orderId.startsWith('chk_') && (!orderActual || orderActual.startsWith('chk_'));
        const necesitaComprador =
          (!registro.comprador_nombre && Boolean(comprador.nombre)) ||
          (!registro.comprador_telefono && Boolean(comprador.telefono)) ||
          (!registro.comprador_email && Boolean(comprador.email));
        const necesitaMetodo =
          (!registro.metodo_pago_conekta || registro.metodo_pago_conekta === 'Conekta') &&
          Boolean(metodoPago) &&
          metodoPago !== 'Conekta';

        if (necesitaOrderReal || necesitaComprador || necesitaMetodo) {
          await execDB(
            `UPDATE suscripciones_pagos
             SET conekta_order_id = CASE WHEN $1 != '' AND (conekta_order_id = '' OR conekta_order_id LIKE 'chk_%') THEN $1 ELSE conekta_order_id END,
                 conekta_event_id = COALESCE(NULLIF($2, ''), conekta_event_id),
                 metodo_pago_conekta = CASE WHEN $3 != '' AND $3 != 'Conekta' THEN $3 ELSE metodo_pago_conekta END,
                 comprador_nombre = COALESCE(NULLIF(comprador_nombre, ''), $4),
                 comprador_telefono = COALESCE(NULLIF(comprador_telefono, ''), $5),
                 comprador_email = COALESCE(NULLIF(comprador_email, ''), $6)
             WHERE id = $7`,
            [
              necesitaOrderReal ? orderId : '',
              eventId,
              metodoPago,
              comprador.nombre,
              comprador.telefono,
              comprador.email,
              Number(registro.id)
            ]
          );
          if (necesitaOrderReal && registro.taller_id) {
            await execDB(
              `UPDATE talleres
               SET conekta_order_id = $1
               WHERE id = $2 AND (COALESCE(conekta_order_id, '') = '' OR conekta_order_id LIKE 'chk_%')`,
              [orderId, Number(registro.taller_id)]
            );
          }
          return res.status(200).json({ ok: true, idempotente: true, enriquecido: true, estado: registro.estado });
        }
        return res.status(200).json({ ok: true, idempotente: true, estado: registro.estado });
      }

      const montoEsperado = Number(registro.monto_centavos || 0);
      if (montoOrdenCentavos !== null && !Number.isNaN(montoOrdenCentavos) && montoEsperado > 0 && montoOrdenCentavos < montoEsperado) {
        await registrarAuditoria({
          req,
          taller_id: null,
          usuario: 'conekta_webhook',
          rol: 'sistema',
          accion: 'CONEKTA_PAGO_MONTO_INSUFICIENTE',
          entidad: 'suscripcion',
          entidad_id: registro.id,
          detalle: `Pago rechazado por monto insuficiente en suscripción #${registro.id}: recibido $${(montoOrdenCentavos / 100).toFixed(2)} MXN, esperado $${(montoEsperado / 100).toFixed(2)} MXN (orden ${orderId || 'N/A'}).`
        });
        return res.status(200).json({ ok: false, motivo: 'monto_insuficiente' });
      }

      await execDB(
        `UPDATE suscripciones_pagos
         SET estado = 'pagado',
             conekta_checkout_id = COALESCE(NULLIF($1, ''), conekta_checkout_id),
             conekta_order_id = COALESCE(NULLIF($2, ''), conekta_order_id),
             conekta_event_id = COALESCE(NULLIF($3, ''), conekta_event_id),
             metodo_pago_conekta = COALESCE(NULLIF($4, ''), metodo_pago_conekta),
             comprador_nombre = COALESCE(NULLIF($5, ''), comprador_nombre),
             comprador_telefono = COALESCE(NULLIF($6, ''), comprador_telefono),
             comprador_email = COALESCE(NULLIF($7, ''), comprador_email),
             fecha_pago = $8
         WHERE id = $9`,
        [
          checkoutId,
          orderId,
          eventId,
          metodoPago,
          comprador.nombre,
          comprador.telefono,
          comprador.email,
          ahoraIso,
          Number(registro.id)
        ]
      );

      await registrarAuditoria({
        req,
        taller_id: null,
        usuario: 'conekta_webhook',
        rol: 'sistema',
        accion: 'CONEKTA_PAGO_APROBADO',
        entidad: 'suscripcion',
        entidad_id: registro.id,
        detalle: `Pago aprobado vía Conekta (${registro.plan_nombre}, $${Number(registro.monto_mxn).toFixed(2)} MXN${orderId ? `, orden ${orderId}` : ''}). Listo para crear cuenta.`
      });

      return res.status(200).json({ ok: true, estado: 'pagado', suscripcion_id: Number(registro.id) });
    }

    // 3. Pago recibido de un Link de Pago estático sin sesión previa -> validar monto mínimo antes de emitir activación
    const montoCentavos = Number(orderObj?.amount || planInferido.monto_centavos);
    if (montoOrdenCentavos !== null && !Number.isNaN(montoOrdenCentavos) && montoOrdenCentavos < PLANES_SUSCRIPCION.mensual.monto_centavos) {
      await registrarAuditoria({
        req,
        taller_id: null,
        usuario: 'conekta_webhook',
        rol: 'sistema',
        accion: 'CONEKTA_PAGO_MONTO_INSUFICIENTE',
        entidad: 'suscripcion',
        entidad_id: orderId || '',
        detalle: `Pago por link estático ignorado por monto menor al plan mínimo: $${(montoOrdenCentavos / 100).toFixed(2)} MXN (orden ${orderId || 'N/A'}).`
      });
      return res.status(200).json({ ok: false, motivo: 'monto_insuficiente' });
    }
    const nuevoToken = crypto.randomBytes(24).toString('hex');
    const montoMxn = Number((montoCentavos / 100).toFixed(2));
    const ins = await queryDB(
      `INSERT INTO suscripciones_pagos
       (token_publico, plan_codigo, plan_nombre, monto_mxn, monto_centavos, estado, modo_checkout,
        conekta_checkout_id, conekta_order_id, conekta_event_id, metodo_pago_conekta,
        comprador_nombre, comprador_telefono, comprador_email, fecha_pago)
       VALUES ($1, $2, $3, $4, $5, 'pagado', 'link_estatico', $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING id`,
      [
        nuevoToken,
        planInferido.codigo,
        planInferido.nombre,
        montoMxn,
        montoCentavos,
        checkoutId,
        orderId,
        eventId,
        metodoPago,
        comprador.nombre,
        comprador.telefono,
        comprador.email,
        ahoraIso
      ]
    );

    await registrarAuditoria({
      req,
      taller_id: null,
      usuario: 'conekta_webhook',
      rol: 'sistema',
      accion: 'CONEKTA_PAGO_ESTATICO_APROBADO',
      entidad: 'suscripcion',
      entidad_id: ins[0]?.id,
      detalle: `Pago recibido por Link Estático Conekta (${planInferido.nombre}, $${montoMxn.toFixed(2)} MXN${orderId ? `, orden ${orderId}` : ''}). Enlace de activación generado en Super-Panel.`
    });

    res.status(200).json({ ok: true, estado: 'pagado', suscripcion_id: ins[0]?.id });
  } catch (err) {
    console.error('Error procesando webhook Conekta:', err.message);
    res.status(500).json({ error: 'Error interno procesando webhook de Conekta.' });
  }
}

const router = express.Router();

// Catálogo público de planes y estado de pasarela Conekta
router.get('/api/suscripciones/planes', async (req, res) => {
  try {
    const apiActiva = conektaApiConfigurada();
    const linksEstaticos = await obtenerLinksEstaticosConekta();

    const planes = [PLANES_SUSCRIPCION.mensual, PLANES_SUSCRIPCION.anual].map((p) => {
      const linkEstatico = p.codigo === 'anual' ? linksEstaticos.anual : linksEstaticos.mensual;
      return {
        ...p,
        disponible: apiActiva || Boolean(linkEstatico),
        modo_checkout: apiActiva ? 'api' : linkEstatico ? 'link_estatico' : 'no_configurado'
      };
    });

    res.json({
      planes,
      conekta_api_activa: apiActiva,
      conekta_disponible: planes.some((p) => p.disponible)
    });
  } catch (err) {
    console.error('Error en GET /api/suscripciones/planes:', err.message);
    res.status(500).json({ error: 'No se pudieron cargar los planes de suscripción.' });
  }
});

// Iniciar suscripción y generar/obtener Link de Pago de Conekta
router.post('/api/suscripciones/iniciar', suscripcionInitLimiter, async (req, res) => {
  const plan = resolverPlanPorCodigo(req.body.plan_codigo);
  if (!plan) {
    return res.status(400).json({ error: 'Selecciona un plan válido (Plan Mensual o Plan Anual).' });
  }

  const compradorNombre = String(req.body.comprador_nombre || '').trim().slice(0, 160);
  const compradorTelefono = String(req.body.comprador_telefono || '').trim().slice(0, 40);
  const compradorEmail = String(req.body.comprador_email || '').trim().toLowerCase().slice(0, 160);

  try {
    const apiActiva = conektaApiConfigurada();
    const linksEstaticos = await obtenerLinksEstaticosConekta();
    const linkEstaticoPlan = plan.codigo === 'anual' ? linksEstaticos.anual : linksEstaticos.mensual;

    if (!apiActiva && !linkEstaticoPlan) {
      return res.status(503).json({
        error:
          'Los enlaces de pago de Conekta aún no han sido configurados por el administrador. Intenta más tarde o solicita asistencia.'
      });
    }

    // Conekta Direct API exige customer_info (nombre, teléfono 10 dígitos y correo) para emitir el Link de Pago y comprobante
    if (apiActiva) {
      if (compradorNombre.length < 3) {
        return res.status(400).json({ error: 'Ingresa tu nombre completo (mínimo 3 caracteres) para generar el enlace de pago.' });
      }
      if (!esTelefonoValido(compradorTelefono)) {
        return res.status(400).json({ error: 'Ingresa un teléfono válido de 10 dígitos para tu comprobante de Conekta.' });
      }
      if (!EMAIL_REGEX.test(compradorEmail)) {
        return res.status(400).json({ error: 'Ingresa un correo electrónico válido para recibir tu recibo de Conekta.' });
      }
    }

    const tokenPublico = crypto.randomBytes(24).toString('hex');
    let checkoutUrl = '';
    let checkoutId = '';
    let modoCheckout = 'link_estatico';

    if (apiActiva) {
      const baseUrl = obtenerBaseUrlPublica(req);
      const ck = await crearLinkPagoConekta({
        plan,
        tokenPublico,
        baseUrl,
        customerInfo: {
          name: compradorNombre,
          email: compradorEmail,
          phone: compradorTelefono
        }
      });
      checkoutUrl = ck.checkout_url;
      checkoutId = ck.checkout_id;
      modoCheckout = 'api';
    } else {
      checkoutUrl = linkEstaticoPlan;
      modoCheckout = 'link_estatico';
    }

    await queryDB(
      `INSERT INTO suscripciones_pagos
       (token_publico, plan_codigo, plan_nombre, monto_mxn, monto_centavos, estado, modo_checkout,
        conekta_checkout_id, checkout_url, comprador_nombre, comprador_telefono, comprador_email)
       VALUES ($1, $2, $3, $4, $5, 'pendiente', $6, $7, $8, $9, $10, $11)`,
      [
        tokenPublico,
        plan.codigo,
        plan.nombre,
        plan.precio_mxn,
        plan.monto_centavos,
        modoCheckout,
        checkoutId,
        checkoutUrl,
        compradorNombre,
        compradorTelefono,
        compradorEmail
      ]
    );

    res.status(201).json({
      token: tokenPublico,
      estado: 'pendiente',
      plan_codigo: plan.codigo,
      plan_nombre: plan.nombre,
      monto_mxn: plan.precio_mxn,
      cobro_detalle: plan.cobro_detalle,
      modo_checkout: modoCheckout,
      checkout_url: checkoutUrl,
      comprador_nombre: compradorNombre,
      comprador_telefono: compradorTelefono,
      comprador_email: compradorEmail
    });
  } catch (err) {
    console.error('Error en POST /api/suscripciones/iniciar:', err.message);
    res.status(err.statusCode || 500).json({
      error: err.message || 'No se pudo generar el enlace de pago de Conekta en este momento.'
    });
  }
});

// Consultar estado de pago de una suscripción (con verificación activa en vivo contra Conekta API si aún figura pendiente)
router.get('/api/suscripciones/estado/:token', suscripcionEstadoLimiter, async (req, res) => {
  const token = String(req.params.token || '').trim();
  if (!TOKEN_REGEX.test(token)) {
    return res.status(400).json({ error: 'Token de suscripción inválido.' });
  }

  try {
    const rows = await queryDB('SELECT * FROM suscripciones_pagos WHERE token_publico = $1 LIMIT 1', [token]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'No se encontró una suscripción con este identificador.' });
    }

    let reg = rows[0];

    // Verificación activa en Conekta API cuando sigue pendiente y tiene checkout_id (respaldo instantáneo al Webhook)
    if (reg.estado === 'pendiente' && reg.conekta_checkout_id && conektaApiConfigurada()) {
      const verif = await verificarPagoCheckoutEnConekta(reg.conekta_checkout_id);
      if (verif.pagado) {
        const ahoraIso = new Date().toISOString();
        await execDB(
          `UPDATE suscripciones_pagos
           SET estado = 'pagado',
               conekta_order_id = COALESCE(NULLIF($1, ''), conekta_order_id),
               metodo_pago_conekta = COALESCE(NULLIF($2, ''), metodo_pago_conekta),
               comprador_nombre = COALESCE(NULLIF($3, ''), comprador_nombre),
               comprador_telefono = COALESCE(NULLIF($4, ''), comprador_telefono),
               comprador_email = COALESCE(NULLIF($5, ''), comprador_email),
               fecha_pago = $6
           WHERE id = $7 AND estado = 'pendiente'`,
          [
            verif.order_id || '',
            verif.metodo_pago || 'Conekta',
            verif.comprador?.nombre || '',
            verif.comprador?.telefono || '',
            verif.comprador?.email || '',
            ahoraIso,
            Number(reg.id)
          ]
        );
        const recargada = await queryDB('SELECT * FROM suscripciones_pagos WHERE id = $1 LIMIT 1', [Number(reg.id)]);
        if (recargada.length > 0) reg = recargada[0];

        await registrarAuditoria({
          req,
          taller_id: null,
          usuario: 'conekta_api',
          rol: 'sistema',
          accion: 'CONEKTA_PAGO_VERIFICADO',
          entidad: 'suscripcion',
          entidad_id: reg.id,
          detalle: `Pago confirmado vía consulta directa Conekta API (${reg.plan_nombre}${verif.order_id ? `, orden ${verif.order_id}` : ''}).`
        });
      } else if (verif.expirado) {
        await execDB(`UPDATE suscripciones_pagos SET estado = 'expirado' WHERE id = $1 AND estado = 'pendiente'`, [
          Number(reg.id)
        ]);
        reg.estado = 'expirado';
      }
    }

    res.json(formatearRespuestaEstadoPublico(reg));
  } catch (err) {
    console.error('Error en GET /api/suscripciones/estado:', err.message);
    res.status(500).json({ error: 'No se pudo consultar el estado del pago.' });
  }
});

// Activar cuenta de taller y usuario administrador tras aprobación del pago en Conekta
router.post('/api/suscripciones/activar', suscripcionActivarLimiter, async (req, res) => {
  const token = String(req.body.token || '').trim();
  const nombreCompleto = String(req.body.nombre_completo || '').trim().slice(0, 160);
  const telefono = String(req.body.telefono || '').trim().slice(0, 40);
  const correo = String(req.body.correo || '').trim().toLowerCase().slice(0, 160);
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');

  if (!TOKEN_REGEX.test(token)) {
    return res.status(400).json({ error: 'Token de suscripción inválido.' });
  }
  if (nombreCompleto.length < 3) {
    return res.status(400).json({ error: 'Ingresa tu nombre completo (mínimo 3 caracteres).' });
  }
  if (!esTelefonoValido(telefono)) {
    return res.status(400).json({ error: 'Ingresa un número de teléfono válido de 10 dígitos.' });
  }
  if (!EMAIL_REGEX.test(correo)) {
    return res.status(400).json({ error: 'Ingresa un correo electrónico válido.' });
  }
  if (username.length < 3 || username.length > 40 || !USERNAME_REGEX.test(username)) {
    return res.status(400).json({
      error: 'El usuario debe tener entre 3 y 40 caracteres (solo letras, números, punto, guion o guion bajo).'
    });
  }
  if (password.length < 6 || password.length > 100) {
    return res.status(400).json({ error: 'La contraseña debe tener entre 6 y 100 caracteres.' });
  }

  try {
    const hash = await bcrypt.hash(password, 10);
    const passEnc = cifrarPasswordVault(password);
    const fechaInicio = obtenerFechaLocalISO();
    const ahoraIso = new Date().toISOString();

    const activado = await withTransaction(async (tx) => {
      const sqlSelect = tx.usePostgres
        ? 'SELECT * FROM suscripciones_pagos WHERE token_publico = $1 FOR UPDATE'
        : 'SELECT * FROM suscripciones_pagos WHERE token_publico = $1 LIMIT 1';
      const rows = await tx.query(sqlSelect, [token]);
      if (rows.length === 0) {
        const err = new Error('No se encontró la suscripción solicitada.');
        err.statusCode = 404;
        throw err;
      }

      const susc = rows[0];
      if (susc.estado === 'activado' || susc.taller_id) {
        const err = new Error('Esta suscripción ya fue activada. Inicia sesión con tu usuario y contraseña.');
        err.statusCode = 409;
        throw err;
      }
      if (susc.estado !== 'pagado') {
        const err = new Error('El pago aún no ha sido aprobado por Conekta. Espera la confirmación para crear tu cuenta.');
        err.statusCode = 402;
        throw err;
      }

      const dupUser = await tx.query('SELECT id FROM usuarios WHERE LOWER(username) = LOWER($1) LIMIT 1', [username]);
      if (dupUser.length > 0) {
        const err = new Error(`El usuario "${username}" ya está registrado. Elige otro nombre de usuario.`);
        err.statusCode = 409;
        throw err;
      }

      const plan = resolverPlanPorCodigo(susc.plan_codigo) || PLANES_SUSCRIPCION.mensual;
      const fechaFin = sumarMesesAFechaLocalISO(plan.duracion_meses);
      const primerNombre = nombreCompleto.split(/\s+/)[0] || nombreCompleto;
      const nombreTallerProvisional = `Taller de ${primerNombre}`.slice(0, 150);
      const notasTaller = `Alta automática Conekta · ${plan.nombre} ($${Number(susc.monto_mxn || plan.precio_mxn).toFixed(2)} MXN)${susc.conekta_order_id ? ` · Orden ${susc.conekta_order_id}` : ''}`;

      const insTaller = await tx.query(
        `INSERT INTO talleres
         (nombre, slug, activo, onboarding_completado, notas,
          plan_codigo, plan_nombre, plan_monto, suscripcion_estado, suscripcion_inicio, suscripcion_fin,
          titular_nombre, titular_telefono, titular_email, conekta_order_id)
         VALUES ($1, $2, 1, 0, $3, $4, $5, $6, 'activa', $7, $8, $9, $10, $11, $12)
         RETURNING id`,
        [
          nombreTallerProvisional,
          crearSlug(nombreTallerProvisional),
          notasTaller,
          plan.codigo,
          plan.nombre,
          Number(susc.monto_mxn || plan.precio_mxn),
          fechaInicio,
          fechaFin,
          nombreCompleto,
          telefono,
          correo,
          String(susc.conekta_order_id || '')
        ]
      );
      const tallerId = Number(insTaller[0]?.id);

      await tx.query(
        `INSERT INTO configuracion (id, taller_id, nombre_taller, subtitulo, telefono, tema_default)
         VALUES ($1, $2, $3, $4, $5, 'slate')`,
        [tallerId, tallerId, nombreTallerProvisional, CONFIG_DEFAULT.subtitulo, telefono]
      );

      await tx.query(
        `INSERT INTO usuarios (taller_id, username, password, rol, es_principal, activo, password_enc)
         VALUES ($1, $2, $3, 'admin', 1, 1, $4)`,
        [tallerId, username, hash, passEnc]
      );

      await tx.exec(
        `UPDATE suscripciones_pagos
         SET estado = 'activado',
             comprador_nombre = $1,
             comprador_telefono = $2,
             comprador_email = $3,
             taller_id = $4,
             usuario_admin = $5,
             fecha_activacion = $6
         WHERE id = $7`,
        [nombreCompleto, telefono, correo, tallerId, username, ahoraIso, Number(susc.id)]
      );

      return {
        taller_id: tallerId,
        plan_codigo: plan.codigo,
        plan_nombre: plan.nombre,
        suscripcion_fin: fechaFin,
        conekta_order_id: String(susc.conekta_order_id || '')
      };
    });

    await registrarAuditoria({
      req,
      taller_id: null,
      usuario: username,
      rol: 'admin',
      accion: 'SUSCRIPCION_TALLER_ACTIVADO',
      entidad: 'talleres',
      entidad_id: activado.taller_id,
      detalle: `Taller #${activado.taller_id} activado automáticamente tras pago Conekta (${activado.plan_nombre}, titular: ${nombreCompleto}, tel: ${telefono}, email: ${correo}, admin: "${username}").`
    });

    res.status(201).json({
      ok: true,
      taller_id: activado.taller_id,
      username,
      plan_codigo: activado.plan_codigo,
      plan_nombre: activado.plan_nombre,
      suscripcion_fin: activado.suscripcion_fin,
      message: `¡Cuenta creada con éxito! Inicia sesión con tu usuario "${username}" para configurar tu taller con el asistente inicial.`
    });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Error en POST /api/suscripciones/activar:', err.message);
    res.status(500).json({ error: 'No se pudo activar tu cuenta en este momento. Intenta de nuevo.' });
  }
});

module.exports = {
  router,
  manejarWebhookConekta,
  obtenerLinksEstaticosConekta
};
