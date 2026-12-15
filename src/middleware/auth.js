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

// Solo cuenta intentos fallidos (skipSuccessfulRequests: true) para no bloquear talleres con Wi-Fi compartido
const loginLimiter = rateLimit
  ? rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 5,
      skipSuccessfulRequests: true,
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

function firmarTokenUsuario(user) {
  return jwt.sign(
    {
      id: Number(user.id),
      username: user.username,
      rol: user.rol,
      pv: generarHuellaPassword(user.password)
    },
    SECRET_KEY,
    { expiresIn: '12h' }
  );
}

// Verifica JWT + existencia activa del usuario + revocación inmediata si cambió su contraseña (sin alterar esquema BD)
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

    const users = await queryDB('SELECT id, username, rol, password FROM usuarios WHERE id = $1', [userId]);
    if (users.length === 0) {
      return res.status(401).json({ error: 'Tu usuario ya no está activo. Inicia sesión nuevamente.' });
    }

    const user = users[0];
    if (!decoded.pv || decoded.pv !== generarHuellaPassword(user.password)) {
      return res.status(401).json({ error: 'Tu contraseña fue actualizada. Inicia sesión nuevamente.' });
    }

    req.usuario = {
      id: Number(user.id),
      username: user.username,
      rol: user.rol
    };
    next();
  } catch (err) {
    console.error('Error validando sesión activa:', err.message);
    return res.status(500).json({ error: 'Error interno al validar sesión.' });
  }
};

const verificarAdmin = (req, res, next) => {
  if (!req.usuario || req.usuario.rol !== 'admin') {
    return res.status(403).json({ error: 'No tienes permisos de Administrador.' });
  }
  next();
};

module.exports = {
  loginLimiter,
  passwordLimiter,
  uploadLimiter,
  vinLimiter,
  firmarTokenUsuario,
  verificarToken,
  verificarAdmin
};
