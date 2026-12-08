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

const router = express.Router();

router.post('/api/login', loginLimiter, async (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');

  if (!username || !password) {
    return res.status(400).json({ error: 'Ingresa usuario y contraseña.' });
  }

  try {
    const users = await queryDB('SELECT * FROM usuarios WHERE username = $1', [username]);
    if (users.length === 0) return res.status(401).json({ error: 'Credenciales incorrectas.' });

    const user = users[0];
    const passwordValida = await bcrypt.compare(password, user.password);
    if (!passwordValida) return res.status(401).json({ error: 'Credenciales incorrectas.' });

    const token = firmarTokenUsuario(user);
    res.json({ token, username: user.username, rol: user.rol });
  } catch (err) {
    console.error('Error en /api/login:', err.message);
    res.status(500).json({ error: 'Error interno al iniciar sesión.' });
  }
});

// Verifica sesión y devuelve perfil real desde la BD (evita confiar en localStorage.taller_rol)
router.get('/api/auth/me', verificarToken, (req, res) => {
  res.json({
    id: req.usuario.id,
    username: req.usuario.username,
    rol: req.usuario.rol
  });
});

router.get('/api/usuarios', verificarToken, verificarAdmin, async (req, res) => {
  try {
    const users = await queryDB('SELECT id, username, rol FROM usuarios ORDER BY id DESC');
    res.json(users);
  } catch (err) {
    console.error('Error en GET /api/usuarios:', err.message);
    res.status(500).json({ error: 'Error al obtener la lista de usuarios.' });
  }
});

router.post('/api/usuarios', verificarToken, verificarAdmin, async (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const rol = ['admin', 'empleado'].includes(req.body.rol) ? req.body.rol : 'empleado';

  if (username.length < 3 || username.length > 50) {
    return res.status(400).json({ error: 'El usuario debe tener entre 3 y 50 caracteres.' });
  }
  if (password.length < 6 || password.length > 100) {
    return res.status(400).json({ error: 'La contraseña debe tener entre 6 y 100 caracteres.' });
  }

  try {
    const hash = await bcrypt.hash(password, 10);
    await queryDB('INSERT INTO usuarios (username, password, rol) VALUES ($1, $2, $3)', [username, hash, rol]);
    console.log(`[AUDIT] Usuario "${username}" (${rol}) creado por ${req.usuario.username}.`);
    res.json({ message: 'Usuario creado exitosamente.' });
  } catch (err) {
    console.error('Error en POST /api/usuarios:', err.message);
    res.status(400).json({ error: 'El nombre de usuario ya existe o los datos son inválidos.' });
  }
});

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
    const users = await queryDB('SELECT id, username, rol, password FROM usuarios WHERE id = $1', [Number(req.usuario.id)]);
    if (users.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }

    const user = users[0];
    const valida = await bcrypt.compare(passwordActual, user.password);
    if (!valida) {
      return res.status(400).json({ error: 'La contraseña actual es incorrecta.' });
    }

    const nuevoHash = await bcrypt.hash(passwordNueva, 10);
    await queryDB('UPDATE usuarios SET password = $1 WHERE id = $2', [nuevoHash, Number(user.id)]);

    // Se emite un nuevo token para la sesión actual; todas las sesiones previas quedan revocadas al cambiar el hash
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

router.put('/api/usuarios/:id/password', verificarToken, verificarAdmin, async (req, res) => {
  const targetId = parseInt(req.params.id, 10);
  const passwordNueva = String(req.body.password_nueva || '');

  if (Number.isNaN(targetId)) {
    return res.status(400).json({ error: 'ID de usuario inválido.' });
  }
  if (passwordNueva.length < 6 || passwordNueva.length > 100) {
    return res.status(400).json({ error: 'La nueva contraseña debe tener entre 6 y 100 caracteres.' });
  }

  try {
    const users = await queryDB('SELECT id, username, rol FROM usuarios WHERE id = $1', [targetId]);
    if (users.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }
    const targetUser = users[0];
    const nuevoHash = await bcrypt.hash(passwordNueva, 10);
    await queryDB('UPDATE usuarios SET password = $1 WHERE id = $2', [nuevoHash, targetId]);

    console.log(`[AUDIT] Contraseña de "${targetUser.username}" restablecida por ${req.usuario.username}.`);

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

router.delete('/api/usuarios/:id', verificarToken, verificarAdmin, async (req, res) => {
  const targetId = parseInt(req.params.id, 10);
  if (Number.isNaN(targetId)) return res.status(400).json({ error: 'ID de usuario inválido.' });

  try {
    if (targetId === Number(req.usuario.id)) {
      return res.status(400).json({ error: 'No puedes borrar tu propio usuario.' });
    }
    const resDel = await execDB('DELETE FROM usuarios WHERE id = $1', [targetId]);
    if (resDel.rowCount === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }
    console.log(`[AUDIT] Usuario #${targetId} eliminado por ${req.usuario.username}.`);
    res.json({ message: 'Usuario eliminado y sesiones revocadas.' });
  } catch (err) {
    console.error('Error en DELETE /api/usuarios:', err.message);
    res.status(500).json({ error: 'Error al eliminar el usuario.' });
  }
});

module.exports = router;
