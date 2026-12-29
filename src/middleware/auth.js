const jwt = require('jsonwebtoken');
const { SECRET_KEY } = require('../config/env');
const { queryDB } = require('../db');
const { generarHuellaPassword } = require('../utils/validators');

let rateLimit = null;
try {
  rateLimit = require('express-rate-limit');
} catch (e) {
  console.warn('Aviso: express-rate-limit no instalado, continuando sin él.');
}

// Solo cuenta intentos fallidos de autenticación (401/400), no respuestas 2xx ni 403 (taller bloqueado o pestaña equivocada)
const loginLimiter = rateLimit
  ? rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 5,
      skipSuccessfulRequests: true,
      requestWasSuccessful: (_req, res) => res.statusCode < 400 || res.statusCode === 403,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Demasiados intentos fallidos. Por seguridad, espera 15 minutos.' }
    })
  : (req, res, next) => next();

const passwordLimiter = rateLimit
  ? rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 10,
      skipSuccessfulRequests: true,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Demasiados intentos fallidos de cambio de contraseña. Espera 15 minutos.' }
    })
  : (req, res, next) => next();

const uploadLimiter = rateLimit
  ? rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 40,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Demasiadas subidas de archivos en poco tiempo. Espera unos minutos.' }
    })
  : (req, res, next) => next();

const vinLimiter = rateLimit
  ? rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 45,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Demasiadas consultas al decodificador VIN. Espera unos minutos.' }
    })
  : (req, res, next) => next();

const suscripcionInitLimiter = rateLimit
  ? rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 25,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Demasiados intentos de creación de enlace de pago. Espera unos minutos.' }
    })
  : (req, res, next) => next();

const suscripcionEstadoLimiter = rateLimit
  ? rateLimit({
      windowMs: 5 * 60 * 1000,
      max: 120,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Demasiadas consultas de verificación de pago. Espera un momento.' }
    })
  : (req, res, next) => next();

const suscripcionActivarLimiter = rateLimit
  ? rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 15,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Demasiados intentos de activación de cuenta. Espera unos minutos.' }
    })
  : (req, res, next) => next();

function firmarTokenUsuario(user) {
  return jwt.sign(
    {
      id: Number(user.id),
      username: user.username,
      rol: user.rol,
      taller_id: user.taller_id ? Number(user.taller_id) : null,
      pv: generarHuellaPassword(user.password)
    },
    SECRET_KEY,
    { expiresIn: '12h' }
  );
}

// Verifica JWT + usuario activo + taller no bloqueado + revocación inmediata si cambió contraseña
const verificarToken = async (req, res, next) => {
  const authHeader = req.headers['authorization'];
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Acceso denegado. Inicia sesión.' });
  }

  const token = authHeader.split(' ')[1];
  let decoded;
  try {
    decoded = jwt.verify(token, SECRET_KEY);
  } catch (err) {
    return res.status(401).json({ error: 'Sesión expirada o inválida.' });
  }

  try {
    const userId = parseInt(decoded.id, 10);
    if (Number.isNaN(userId)) {
      return res.status(401).json({ error: 'Sesión inválida.' });
    }

    const users = await queryDB(
      `SELECT u.id, u.username, u.rol, u.password, u.taller_id, u.activo, u.es_principal,
              t.id AS taller_existe, t.nombre AS taller_nombre, t.activo AS taller_activo,
              t.onboarding_completado, t.motivo_bloqueo
       FROM usuarios u
       LEFT JOIN talleres t ON t.id = u.taller_id
       WHERE u.id = $1`,
      [userId]
    );
    if (users.length === 0) {
      return res.status(401).json({ error: 'Tu usuario ya no está activo. Inicia sesión nuevamente.' });
    }

    const user = users[0];
    if (Number(user.activo) === 0) {
      return res.status(403).json({
        error: 'Tu cuenta de usuario ha sido suspendida por el administrador.',
        codigo: 'USUARIO_BLOQUEADO'
      });
    }

    if (!decoded.pv || decoded.pv !== generarHuellaPassword(user.password)) {
      return res.status(401).json({ error: 'Tu contraseña fue actualizada. Inicia sesión nuevamente.' });
    }

    const esSuper = user.rol === 'superadmin';
    if (!esSuper) {
      if (!user.taller_id || !user.taller_existe) {
        return res.status(403).json({
          error: 'El taller asignado a tu cuenta ya no existe en el sistema.',
          codigo: 'TALLER_INEXISTENTE'
        });
      }
      if (Number(user.taller_activo) !== 1) {
        const motivo = String(user.motivo_bloqueo || '').trim();
        return res.status(403).json({
          error: motivo
            ? `El acceso de este taller está bloqueado: ${motivo}`
            : 'El acceso de este taller ha sido suspendido por el administrador del sistema.',
          codigo: 'TALLER_BLOQUEADO',
          taller_id: Number(user.taller_id),
          taller_nombre: String(user.taller_nombre || ''),
          motivo_bloqueo: motivo
        });
      }
    }

    req.usuario = {
      id: Number(user.id),
      username: user.username,
      rol: user.rol,
      taller_id: esSuper ? null : Number(user.taller_id),
      es_principal: Number(user.es_principal) === 1,
      taller_nombre: esSuper ? 'Administración del Sistema' : String(user.taller_nombre || ''),
      onboarding_completado: esSuper ? true : Number(user.onboarding_completado) === 1
    };
    req.tallerId = req.usuario.taller_id;
    next();
  } catch (err) {
    console.error('Error validando sesión activa:', err.message);
    return res.status(500).json({ error: 'Error interno al validar sesión.' });
  }
};

// Permite acceso a rutas propias del asistente de configuración inicial (antes de completar onboarding)
const verificarTallerSinOnboarding = (req, res, next) => {
  if (!req.usuario || req.usuario.rol === 'superadmin' || !req.tallerId) {
    return res.status(403).json({ error: 'Esta acción solo está disponible dentro de la sesión de un taller.' });
  }
  next();
};

const verificarAdminSinOnboarding = (req, res, next) => {
  if (!req.usuario || req.usuario.rol !== 'admin' || !req.tallerId) {
    return res.status(403).json({ error: 'No tienes permisos de Administrador del taller.' });
  }
  next();
};

const verificarTaller = (req, res, next) => {
  if (!req.usuario || req.usuario.rol === 'superadmin' || !req.tallerId) {
    return res.status(403).json({ error: 'Esta acción solo está disponible dentro de la sesión de un taller.' });
  }
  if (!req.usuario.onboarding_completado) {
    return res.status(403).json({
      error: 'Debes completar la configuración inicial del taller antes de operar.',
      codigo: 'ONBOARDING_PENDIENTE'
    });
  }
  next();
};

const verificarAdmin = (req, res, next) => {
  if (!req.usuario || req.usuario.rol !== 'admin' || !req.tallerId) {
    return res.status(403).json({ error: 'No tienes permisos de Administrador del taller.' });
  }
  if (!req.usuario.onboarding_completado) {
    return res.status(403).json({
      error: 'Debes completar la configuración inicial del taller antes de operar.',
      codigo: 'ONBOARDING_PENDIENTE'
    });
  }
  next();
};

const verificarSuperAdmin = (req, res, next) => {
  if (!req.usuario || req.usuario.rol !== 'superadmin') {
    return res.status(403).json({ error: 'Acceso exclusivo para el Super-Administrador del sistema.' });
  }
  next();
};

module.exports = {
  loginLimiter,
  passwordLimiter,
  uploadLimiter,
  vinLimiter,
  suscripcionInitLimiter,
  suscripcionEstadoLimiter,
  suscripcionActivarLimiter,
  firmarTokenUsuario,
  verificarToken,
  verificarTallerSinOnboarding,
  verificarAdminSinOnboarding,
  verificarTaller,
  verificarAdmin,
  verificarSuperAdmin
};
