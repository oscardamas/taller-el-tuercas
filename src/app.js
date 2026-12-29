const express = require('express');
const path = require('path');
const { ES_PRODUCCION, TRUST_PROXY_HOPS } = require('./config/env');
const { verificarConexionDB, usePostgres } = require('./db');

const configRoutes = require('./routes/config.routes');
const authRoutes = require('./routes/auth.routes');
const adminRoutes = require('./routes/admin.routes');
const superadminRoutes = require('./routes/superadmin.routes');
const onboardingRoutes = require('./routes/onboarding.routes');
const { router: suscripcionesRoutes, manejarWebhookConekta } = require('./routes/suscripciones.routes');
const clientesRoutes = require('./routes/clientes.routes');
const vehiculosRoutes = require('./routes/vehiculos.routes');
const inventarioRoutes = require('./routes/inventario.routes');
const paquetesRoutes = require('./routes/paquetes.routes');
const pagosRoutes = require('./routes/pagos.routes');
const gastosRoutes = require('./routes/gastos.routes');
const citasRoutes = require('./routes/citas.routes');
const serviciosRoutes = require('./routes/servicios.routes');
const reportesRoutes = require('./routes/reportes.routes');

let helmet = null;
try {
  helmet = require('helmet');
} catch (e) {
  console.warn('Aviso: helmet no instalado, continuando sin él.');
}

function crearApp() {
  const app = express();

  // Proxy inverso configurable (ej. Render = 1, Cloudflare + Render = 2)
  app.set('trust proxy', TRUST_PROXY_HOPS);

  if (helmet) {
    const cspDirectives = {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", 'https://cdn.jsdelivr.net'],
      scriptSrcAttr: ["'none'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
      connectSrc: ["'self'", 'https:'],
      fontSrc: ["'self'", 'data:'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"]
    };

    if (!ES_PRODUCCION) {
      cspDirectives.upgradeInsecureRequests = null;
    }

    app.use(
      helmet({
        contentSecurityPolicy: {
          directives: cspDirectives
        }
      })
    );
  }

  // Webhook oficial de Conekta: captura body crudo (Buffer) ANTES de express.json() para verificar firma RSA-SHA256 DIGEST
  app.post(
    '/api/webhooks/conekta',
    express.raw({ type: ['application/json', 'application/*+json'], limit: '1mb' }),
    manejarWebhookConekta
  );

  // Límite estricto por defecto (1 MB) y ampliado (5 MB) solo donde hay evidencias/logos Base64
  app.use('/api/servicios', express.json({ limit: '5mb' }));
  app.use('/api/config/taller', express.json({ limit: '5mb' }));
  app.use('/api/onboarding/completar', express.json({ limit: '5mb' }));
  app.use(express.json({ limit: '1mb' }));

  // Healthcheck público para Render / monitoreo (verifica conectividad real de BD)
  const handleHealth = async (req, res) => {
    try {
      await verificarConexionDB();
      res.status(200).json(
        ES_PRODUCCION
          ? { status: 'ok' }
          : {
              status: 'ok',
              db: usePostgres ? 'postgresql' : 'sqlite',
              uptime: Math.round(process.uptime())
            }
      );
    } catch (err) {
      console.error('Error en healthcheck:', err.message);
      res.status(503).json({
        status: 'error',
        error: 'Base de datos no disponible'
      });
    }
  };
  app.get('/health', handleHealth);
  app.get('/api/health', handleHealth);

  // Archivos estáticos del frontend y documentación operativa (Manual PDF)
  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.use('/docs', express.static(path.join(__dirname, '..', 'docs')));

  // Evita que navegadores o proxies/CDN sirvan respuestas JSON obsoletas en rutas de API
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  // Rutas de API modulares
  app.use(configRoutes);
  app.use(authRoutes);
  app.use(adminRoutes);
  app.use(superadminRoutes);
  app.use(onboardingRoutes);
  app.use(suscripcionesRoutes);
  app.use(clientesRoutes);
  app.use(vehiculosRoutes);
  app.use(inventarioRoutes);
  app.use(paquetesRoutes);
  app.use(pagosRoutes);
  app.use(gastosRoutes);
  app.use(citasRoutes);
  app.use(serviciosRoutes);
  app.use(reportesRoutes);

  // 404 explícito para rutas /api/* no encontradas
  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Ruta de API no encontrada.' });
  });

  // Manejador global de errores (incluye JSON malformado o payload excedido)
  app.use((err, req, res, next) => {
    if (err && err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'El contenido enviado supera el límite máximo permitido para esta operación.' });
    }
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'El cuerpo JSON de la solicitud no es válido.' });
    }
    console.error('Error no controlado en servidor:', err);
    res.status(500).json({ error: 'Error interno del servidor.' });
  });

  return app;
}

module.exports = { crearApp };
