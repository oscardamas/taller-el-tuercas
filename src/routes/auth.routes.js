const express = require('express');
const bcrypt = require('bcrypt');
const { queryDB, execDB } = require('../db');
const {
  loginLimiter,
  passwordLimiter,
  firmarTokenUsuario,
  verificarToken,
  verificarAdmin
} = require('../middleware/auth');
const { cifrarPasswordVault, necesitaRecifradoVault } = require('../utils/crypto');
const { registrarAuditoria } = require('../services/audit.service');

const USERNAME_REGEX = /^[a-zA-Z0-9._-]+$/;
// Hash bcrypt válido para mitigación de enumeración de usuarios por timing
const DUMMY_BCRYPT_HASH = '$2b$10$CwTycUXWue0Thq9StjUM0uJ8u1q7o6u1rG7x1wJ0F8uK3H3x8fG1a';

const router = express.Router();

router.post('/api/login', loginLimiter, async (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const modo = String(req.body.modo || 'taller').trim().toLowerCase();

  if (!username || !password) {
    return res.status(400).json({ error: 'Ingresa usuario y contraseña.' });
  }

  try {
    const users = await queryDB(
      `SELECT u.*, t.id AS taller_existe, t.nombre AS taller_nombre, t.activo AS taller_activo,
              t.onboarding_completado, t.motivo_bloqueo
       FROM usuarios u
       LEFT JOIN talleres t ON t.id = u.taller_id
       WHERE LOWER(u.username) = LOWER($1)
       LIMIT 1`,
      [username]
    );
    if (users.length === 0) {
      await bcrypt.compare(password, DUMMY_BCRYPT_HASH).catch(() => {});
      return res.status(401).json({ error: 'Credenciales incorrectas.' });
    }

    const user = users[0];
    const passwordValida = await bcrypt.compare(password, user.password);
    if (!passwordValida) return res.status(401).json({ error: 'Credenciales incorrectas.' });

    if (Number(user.activo) === 0) {
      return res.status(403).json({
        error: 'Tu usuario ha sido suspendido por el administrador.',
        codigo: 'USUARIO_BLOQUEADO'
      });
    }

    const esSuper = user.rol === 'superadmin';
    if (modo === 'superadmin' && !esSuper) {
      return res.status(403).json({
        error: 'Esta cuenta pertenece a un taller y no tiene permisos de Administración del Sistema.'
      });
    }
    if (modo === 'taller' && esSuper) {
      return res.status(403).json({
        error: 'Esta cuenta es de Administración del Sistema. Cambia a la pestaña de Administración del Sistema para ingresar.'
      });
    }

    if (!esSuper) {
      if (!user.taller_id || !user.taller_existe) {
        return res.status(403).json({ error: 'El taller asignado a esta cuenta ya no está disponible.' });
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
      // Si el usuario legado no tenía bóveda cifrada o cambió la clave de bóveda, auto-reparar al iniciar sesión
      if (necesitaRecifradoVault(user.password_enc)) {
        const enc = cifrarPasswordVault(password);
        if (enc) {
          execDB('UPDATE usuarios SET password_enc = $1 WHERE id = $2', [enc, Number(user.id)]).catch(() => {});
        }
      }
    }

    const token = firmarTokenUsuario(user);
    registrarAuditoria({
      req,
      taller_id: esSuper ? null : Number(user.taller_id),
      usuario: user.username,
      rol: user.rol,
      accion: 'LOGIN_OK',
      entidad: 'sesion',
      detalle: esSuper
        ? 'Inicio de sesión en Administración del Sistema.'
        : `Inicio de sesión exitoso en taller "${user.taller_nombre}".`
    });

    res.json({
      token,
      username: user.username,
      rol: user.rol,
      taller_id: esSuper ? null : Number(user.taller_id),
      taller_nombre: esSuper ? 'Administración del Sistema' : String(user.taller_nombre || ''),
      onboarding_completado: esSuper ? true : Number(user.onboarding_completado) === 1,
      es_principal: Number(user.es_principal) === 1
    });
  } catch (err) {
    console.error('Error en /api/login:', err.message);
    res.status(500).json({ error: 'Error interno al iniciar sesión.' });
  }
});

// Verifica sesión y devuelve perfil real + estado de taller/onboarding desde BD
router.get('/api/auth/me', verificarToken, (req, res) => {
  res.json({
    id: req.usuario.id,
    username: req.usuario.username,
    rol: req.usuario.rol,
    taller_id: req.usuario.taller_id,
    taller_nombre: req.usuario.taller_nombre,
    onboarding_completado: req.usuario.onboarding_completado,
    es_principal: req.usuario.es_principal
  });
});

// Listado de usuarios del taller actual (solo admin del taller, nunca muestra superadmin ni otros talleres)
router.get('/api/usuarios', verificarToken, verificarAdmin, async (req, res) => {
  try {
    const users = await queryDB(
      `SELECT id, username, rol, es_principal, activo
       FROM usuarios
       WHERE taller_id = $1 AND rol != 'superadmin'
       ORDER BY es_principal DESC, id DESC`,
      [req.tallerId]
    );
    const miId = Number(req.usuario.id);
    const respuesta = users.map((u) => ({
      id: Number(u.id),
      username: u.username,
      rol: u.rol,
      es_principal: Number(u.es_principal) === 1 ? 1 : 0,
      activo: Number(u.activo) !== 0 ? 1 : 0,
      es_tu_usuario: Number(u.id) === miId
    }));
    res.json(respuesta);
  } catch (err) {
    console.error('Error en GET /api/usuarios:', err.message);
    res.status(500).json({ error: 'Error al obtener la lista de usuarios.' });
  }
});

// Crear usuario asistente o co-administrador dentro del taller actual
router.post('/api/usuarios', verificarToken, verificarAdmin, async (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const rol = ['admin', 'empleado'].includes(req.body.rol) ? req.body.rol : 'empleado';

  if (username.length < 3 || username.length > 40 || !USERNAME_REGEX.test(username)) {
    return res.status(400).json({
      error: 'El usuario debe tener entre 3 y 40 caracteres y solo puede contener letras, números, punto, guion o guion bajo.'
    });
  }
  if (password.length < 6 || password.length > 100) {
    return res.status(400).json({ error: 'La contraseña debe tener entre 6 y 100 caracteres.' });
  }

  try {
    const dup = await queryDB('SELECT id FROM usuarios WHERE LOWER(username) = LOWER($1) LIMIT 1', [username]);
    if (dup.length > 0) {
      return res.status(400).json({ error: 'Ese nombre de usuario ya existe en el sistema. Elige otro.' });
    }
    const hash = await bcrypt.hash(password, 10);
    const passEnc = cifrarPasswordVault(password);
    await queryDB(
      `INSERT INTO usuarios (taller_id, username, password, rol, es_principal, activo, password_enc)
       VALUES ($1, $2, $3, $4, 0, 1, $5)`,
      [req.tallerId, username, hash, rol, passEnc]
    );
    await registrarAuditoria({
      req,
      accion: 'USUARIO_CREADO',
      entidad: 'usuario',
      detalle: `Usuario "${username}" (${rol}) creado en taller #${req.tallerId}.`
    });
    res.json({ message: 'Usuario creado exitosamente.' });
  } catch (err) {
    console.error('Error en POST /api/usuarios:', err.message);
    res.status(400).json({ error: 'El nombre de usuario ya existe o los datos son inválidos.' });
  }
});

// Cambio de contraseña propia (funciona para admin, empleado y superadmin; actualiza bóveda para soporte superadmin)
router.put('/api/usuarios/cambiar-password', verificarToken, passwordLimiter, async (req, res) => {
  const passwordActual = String(req.body.password_actual || '');
  const passwordNueva = String(req.body.password_nueva || '');

  if (!passwordActual || !passwordNueva) {
    return res.status(400).json({ error: 'Debes ingresar tu contraseña actual y la nueva contraseña.' });
  }
  if (passwordNueva.length < 6 || passwordNueva.length > 100) {
    return res.status(400).json({ error: 'La nueva contraseña debe tener entre 6 y 100 caracteres.' });
  }
  if (passwordActual === passwordNueva) {
    return res.status(400).json({ error: 'La nueva contraseña debe ser diferente a la actual.' });
  }

  try {
    const users = await queryDB(
      'SELECT id, username, rol, taller_id, password FROM usuarios WHERE id = $1',
      [Number(req.usuario.id)]
    );
    if (users.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }

    const user = users[0];
    const valida = await bcrypt.compare(passwordActual, user.password);
    if (!valida) {
      return res.status(400).json({ error: 'La contraseña actual es incorrecta.' });
    }

    const nuevoHash = await bcrypt.hash(passwordNueva, 10);
    const nuevaEnc = user.rol === 'superadmin' ? '' : cifrarPasswordVault(passwordNueva);
    await queryDB('UPDATE usuarios SET password = $1, password_enc = $2 WHERE id = $3', [
      nuevoHash,
      nuevaEnc,
      Number(user.id)
    ]);

    await registrarAuditoria({
      req,
      accion: 'PASSWORD_ACTUALIZADA',
      entidad: 'usuario',
      entidad_id: user.id,
      detalle: 'El usuario actualizó su propia contraseña.'
    });

    const nuevoToken = firmarTokenUsuario({ ...user, password: nuevoHash });
    res.json({
      message: 'Contraseña actualizada correctamente. Las sesiones anteriores en otros dispositivos fueron cerradas.',
      token: nuevoToken
    });
  } catch (err) {
    console.error('Error en PUT /api/usuarios/cambiar-password:', err.message);
    res.status(500).json({ error: 'Error al actualizar la contraseña.' });
  }
});

// Restablecer contraseña de un usuario del mismo taller (solo admin del taller; protege al admin principal y exige password_actual si es propia cuenta)
router.put('/api/usuarios/:id/password', verificarToken, verificarAdmin, passwordLimiter, async (req, res) => {
  const targetId = parseInt(req.params.id, 10);
  const passwordNueva = String(req.body.password_nueva || '');
  const passwordActual = String(req.body.password_actual || '');

  if (Number.isNaN(targetId)) {
    return res.status(400).json({ error: 'ID de usuario inválido.' });
  }
  if (passwordNueva.length < 6 || passwordNueva.length > 100) {
    return res.status(400).json({ error: 'La nueva contraseña debe tener entre 6 y 100 caracteres.' });
  }

  try {
    const users = await queryDB(
      `SELECT id, username, rol, taller_id, es_principal, password FROM usuarios WHERE id = $1 AND taller_id = $2 AND rol != 'superadmin'`,
      [targetId, req.tallerId]
    );
    if (users.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado en tu taller.' });
    }
    const targetUser = users[0];

    // Impide que un co-admin tome la cuenta del administrador principal
    if (Number(targetUser.es_principal) === 1 && !req.usuario.es_principal) {
      return res.status(403).json({
        error: 'Solo el administrador principal o el Super-Admin pueden cambiar esta contraseña.'
      });
    }

    // Si el usuario intenta cambiar su propia contraseña por esta ruta, exigir contraseña actual
    if (targetId === Number(req.usuario.id)) {
      if (!passwordActual) {
        return res.status(400).json({
          error: 'Para cambiar tu propia contraseña debes proporcionar tu contraseña actual.'
        });
      }
      const valida = await bcrypt.compare(passwordActual, targetUser.password);
      if (!valida) {
        return res.status(400).json({ error: 'La contraseña actual es incorrecta.' });
      }
    }

    const nuevoHash = await bcrypt.hash(passwordNueva, 10);
    const nuevaEnc = cifrarPasswordVault(passwordNueva);
    await queryDB('UPDATE usuarios SET password = $1, password_enc = $2 WHERE id = $3 AND taller_id = $4', [
      nuevoHash,
      nuevaEnc,
      targetId,
      req.tallerId
    ]);

    await registrarAuditoria({
      req,
      accion: 'PASSWORD_RESTABLECIDA',
      entidad: 'usuario',
      entidad_id: targetId,
      detalle: `Contraseña de "${targetUser.username}" restablecida.`
    });

    const respuesta = { message: 'Contraseña del usuario restablecida correctamente.' };
    if (targetId === Number(req.usuario.id)) {
      respuesta.token = firmarTokenUsuario({ ...targetUser, password: nuevoHash });
    }
    res.json(respuesta);
  } catch (err) {
    console.error('Error en PUT /api/usuarios/:id/password:', err.message);
    res.status(500).json({ error: 'Error al restablecer la contraseña del usuario.' });
  }
});

// Eliminar usuario del mismo taller (solo admin del taller; protege cuenta propia, admin principal y último admin activo)
router.delete('/api/usuarios/:id', verificarToken, verificarAdmin, async (req, res) => {
  const targetId = parseInt(req.params.id, 10);
  if (Number.isNaN(targetId)) return res.status(400).json({ error: 'ID de usuario inválido.' });

  try {
    if (targetId === Number(req.usuario.id)) {
      return res.status(400).json({ error: 'No puedes borrar tu propio usuario.' });
    }
    const targetRows = await queryDB(
      `SELECT id, username, rol, es_principal, activo FROM usuarios WHERE id = $1 AND taller_id = $2 AND rol != 'superadmin'`,
      [targetId, req.tallerId]
    );
    if (targetRows.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado en tu taller.' });
    }
    const objetivo = targetRows[0];
    if (Number(objetivo.es_principal) === 1) {
      return res.status(403).json({
        error: 'No puedes eliminar al administrador principal asignado por el administrador del sistema.'
      });
    }
    if (objetivo.rol === 'admin' && Number(objetivo.activo) !== 0) {
      const otrosAdmins = await queryDB(
        `SELECT id FROM usuarios
         WHERE taller_id = $1 AND rol = 'admin' AND COALESCE(activo, 1) = 1 AND id != $2
         LIMIT 1`,
        [req.tallerId, targetId]
      );
      if (otrosAdmins.length === 0) {
        return res.status(400).json({
          error: 'No puedes eliminar al único administrador activo del taller.'
        });
      }
    }

    await execDB('DELETE FROM usuarios WHERE id = $1 AND taller_id = $2', [targetId, req.tallerId]);
    await registrarAuditoria({
      req,
      accion: 'USUARIO_ELIMINADO',
      entidad: 'usuario',
      entidad_id: targetId,
      detalle: `Usuario "${objetivo.username}" (#${targetId}) eliminado.`
    });
    res.json({ message: 'Usuario eliminado y sesiones revocadas.' });
  } catch (err) {
    console.error('Error en DELETE /api/usuarios:', err.message);
    res.status(500).json({ error: 'Error al eliminar el usuario.' });
  }
});

module.exports = router;
