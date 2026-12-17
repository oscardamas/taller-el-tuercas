const express = require('express');
const bcrypt = require('bcrypt');
const { queryDB, execDB, withTransaction } = require('../db');
const { verificarToken, verificarSuperAdmin } = require('../middleware/auth');
const { normalizarTema, CONFIG_DEFAULT } = require('../config/env');
const { cifrarPasswordVault, descifrarPasswordVault } = require('../utils/crypto');
const { extraerPublicIdsEvidencias, escaparLike } = require('../utils/validators');
const { destruirEvidenciasEnLote, destruirPublicIdSeguro } = require('../services/cloudinary.service');
const { registrarAuditoria } = require('../services/audit.service');

const USERNAME_REGEX = /^[a-zA-Z0-9._-]+$/;

const router = express.Router();

function crearSlug(texto) {
  return String(texto || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

// Resumen global de plataforma y listado de talleres (solo Super-Admin)
router.get('/api/superadmin/resumen', verificarToken, verificarSuperAdmin, async (req, res) => {
  try {
    const talleres = await queryDB(
      `SELECT t.id, t.nombre, t.slug, t.activo, t.onboarding_completado, t.notas, t.motivo_bloqueo, t.fecha_creacion,
              (SELECT COUNT(*) FROM usuarios u WHERE u.taller_id = t.id AND u.rol != 'superadmin') AS total_usuarios,
              (SELECT COUNT(*) FROM clientes c WHERE c.taller_id = t.id) AS total_clientes,
              (SELECT COUNT(*) FROM vehiculos v WHERE v.taller_id = t.id) AS total_vehiculos,
              (SELECT COUNT(*) FROM servicios s WHERE s.taller_id = t.id) AS total_ordenes,
              (SELECT u.username FROM usuarios u WHERE u.taller_id = t.id AND u.rol = 'admin' ORDER BY u.es_principal DESC, u.id ASC LIMIT 1) AS admin_principal
       FROM talleres t
       ORDER BY t.id ASC`
    );

    const items = talleres.map((t) => ({
      id: Number(t.id),
      nombre: t.nombre,
      slug: t.slug || '',
      activo: Number(t.activo) === 1,
      onboarding_completado: Number(t.onboarding_completado) === 1,
      notas: t.notas || '',
      motivo_bloqueo: t.motivo_bloqueo || '',
      fecha_creacion: t.fecha_creacion,
      total_usuarios: Number(t.total_usuarios) || 0,
      total_clientes: Number(t.total_clientes) || 0,
      total_vehiculos: Number(t.total_vehiculos) || 0,
      total_ordenes: Number(t.total_ordenes) || 0,
      admin_principal: t.admin_principal || ''
    }));

    const kpis = {
      total_talleres: items.length,
      talleres_activos: items.filter((t) => t.activo).length,
      talleres_bloqueados: items.filter((t) => !t.activo).length,
      total_usuarios: items.reduce((a, t) => a + t.total_usuarios, 0),
      total_clientes: items.reduce((a, t) => a + t.total_clientes, 0),
      total_ordenes: items.reduce((a, t) => a + t.total_ordenes, 0)
    };

    res.json({ kpis, talleres: items });
  } catch (err) {
    console.error('Error en GET /api/superadmin/resumen:', err.message);
    res.status(500).json({ error: 'Error al consultar el panel de talleres.' });
  }
});

// Crear taller nuevo con su usuario administrador principal aislado
router.post('/api/superadmin/talleres', verificarToken, verificarSuperAdmin, async (req, res) => {
  const nombre = String(req.body.nombre || '').trim().slice(0, 150);
  const notas = String(req.body.notas || '').trim().slice(0, 600);
  const adminUsername = String(req.body.admin_username || '').trim();
  const adminPassword = String(req.body.admin_password || '');
  const temaDefault = normalizarTema(req.body.tema_default);

  if (!nombre || nombre.length < 2) {
    return res.status(400).json({ error: 'Ingresa el nombre del nuevo taller (mínimo 2 caracteres).' });
  }
  if (adminUsername.length < 3 || adminUsername.length > 40 || !USERNAME_REGEX.test(adminUsername)) {
    return res.status(400).json({
      error: 'El usuario administrador debe tener entre 3 y 40 caracteres (letras, números, punto, guion o guion bajo).'
    });
  }
  if (adminPassword.length < 6 || adminPassword.length > 100) {
    return res.status(400).json({ error: 'La contraseña del administrador debe tener entre 6 y 100 caracteres.' });
  }

  try {
    const hash = await bcrypt.hash(adminPassword, 10);
    const passEnc = cifrarPasswordVault(adminPassword);
    const slug = crearSlug(nombre);

    const creado = await withTransaction(async (tx) => {
      const dupUser = await tx.query('SELECT id FROM usuarios WHERE LOWER(username) = LOWER($1) LIMIT 1', [
        adminUsername
      ]);
      if (dupUser.length > 0) {
        const err = new Error(`El nombre de usuario "${adminUsername}" ya está en uso. Elige otro.`);
        err.statusCode = 409;
        throw err;
      }

      const insTaller = await tx.query(
        `INSERT INTO talleres (nombre, slug, activo, onboarding_completado, notas)
         VALUES ($1, $2, 1, 0, $3) RETURNING id`,
        [nombre, slug, notas]
      );
      const tallerId = Number(insTaller[0]?.id);

      await tx.query(
        `INSERT INTO configuracion (id, taller_id, nombre_taller, subtitulo, tema_default)
         VALUES ($1, $2, $3, $4, $5)`,
        [tallerId, tallerId, nombre, CONFIG_DEFAULT.subtitulo, temaDefault]
      );

      const insAdmin = await tx.query(
        `INSERT INTO usuarios (taller_id, username, password, rol, es_principal, activo, password_enc)
         VALUES ($1, $2, $3, 'admin', 1, 1, $4) RETURNING id`,
        [tallerId, adminUsername, hash, passEnc]
      );

      return {
        taller_id: tallerId,
        admin_id: Number(insAdmin[0]?.id)
      };
    });

    await registrarAuditoria({
      req,
      taller_id: null,
      accion: 'TALLER_CREADO',
      entidad: 'talleres',
      entidad_id: creado.taller_id,
      detalle: `Taller #${creado.taller_id} "${nombre}" creado con administrador principal "${adminUsername}".`
    });

    res.status(201).json({
      id: creado.taller_id,
      admin_id: creado.admin_id,
      nombre,
      admin_username: adminUsername,
      message: `Taller "${nombre}" creado correctamente. En su primer acceso se abrirá el asistente de configuración.`
    });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Error creando taller:', err.message);
    res.status(500).json({ error: 'No se pudo crear el taller.' });
  }
});

// Editar metadatos de un taller (nombre, notas)
router.put('/api/superadmin/talleres/:id', verificarToken, verificarSuperAdmin, async (req, res) => {
  const tallerId = parseInt(req.params.id, 10);
  const nombre = String(req.body.nombre || '').trim().slice(0, 150);
  const notas = String(req.body.notas ?? '').trim().slice(0, 600);

  if (Number.isNaN(tallerId) || tallerId <= 0 || nombre.length < 2) {
    return res.status(400).json({ error: 'Datos del taller inválidos.' });
  }

  try {
    const upd = await execDB('UPDATE talleres SET nombre = $1, slug = $2, notas = $3 WHERE id = $4', [
      nombre,
      crearSlug(nombre),
      notas,
      tallerId
    ]);
    if (upd.rowCount === 0) {
      return res.status(404).json({ error: 'Taller no encontrado.' });
    }
    await execDB('UPDATE configuracion SET nombre_taller = $1 WHERE taller_id = $2', [nombre, tallerId]);

    await registrarAuditoria({
      req,
      taller_id: null,
      accion: 'TALLER_EDITADO',
      entidad: 'talleres',
      entidad_id: tallerId,
      detalle: `Taller #${tallerId} actualizado ("${nombre}").`
    });

    res.json({ message: 'Datos del taller actualizados.' });
  } catch (err) {
    console.error('Error editando taller:', err.message);
    res.status(500).json({ error: 'No se pudo actualizar el taller.' });
  }
});

// Bloquear o desbloquear acceso a un taller (cierre inmediato de sesiones activas)
router.put('/api/superadmin/talleres/:id/estado', verificarToken, verificarSuperAdmin, async (req, res) => {
  const tallerId = parseInt(req.params.id, 10);
  if (Number.isNaN(tallerId) || tallerId <= 0) {
    return res.status(400).json({ error: 'ID de taller inválido.' });
  }

  const activo = req.body.activo === true || req.body.activo === 1 || req.body.activo === '1' ? 1 : 0;
  const motivoBloqueo = activo === 1 ? '' : String(req.body.motivo_bloqueo || '').trim().slice(0, 300);

  try {
    const rows = await queryDB('SELECT id, nombre FROM talleres WHERE id = $1', [tallerId]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Taller no encontrado.' });
    }

    await execDB('UPDATE talleres SET activo = $1, motivo_bloqueo = $2 WHERE id = $3', [
      activo,
      motivoBloqueo,
      tallerId
    ]);

    await registrarAuditoria({
      req,
      taller_id: null,
      accion: activo === 1 ? 'TALLER_DESBLOQUEADO' : 'TALLER_BLOQUEADO',
      entidad: 'talleres',
      entidad_id: tallerId,
      detalle:
        activo === 1
          ? `Acceso restaurado al taller #${tallerId} ("${rows[0].nombre}").`
          : `Acceso bloqueado al taller #${tallerId} ("${rows[0].nombre}")${motivoBloqueo ? ` · Motivo: ${motivoBloqueo}` : ''}.`
    });

    res.json({
      id: tallerId,
      activo: activo === 1,
      message: activo === 1 ? 'Acceso al taller habilitado correctamente.' : 'Acceso al taller bloqueado de inmediato.'
    });
  } catch (err) {
    console.error('Error cambiando estado de taller:', err.message);
    res.status(500).json({ error: 'No se pudo cambiar el estado del taller.' });
  }
});

// Eliminar un taller y TODOS sus datos aislados + limpieza Cloudinary
router.delete('/api/superadmin/talleres/:id', verificarToken, verificarSuperAdmin, async (req, res) => {
  const tallerId = parseInt(req.params.id, 10);
  if (Number.isNaN(tallerId) || tallerId <= 0) {
    return res.status(400).json({ error: 'ID de taller inválido.' });
  }

  try {
    const { nombreEliminado, evidenciasLimpiar, logoLimpiar } = await withTransaction(async (tx) => {
      const tRows = await tx.query('SELECT id, nombre FROM talleres WHERE id = $1', [tallerId]);
      if (tRows.length === 0) {
        const err = new Error('Taller no encontrado.');
        err.statusCode = 404;
        throw err;
      }

      const srvs = await tx.query('SELECT evidencias FROM servicios WHERE taller_id = $1', [tallerId]);
      const cfgs = await tx.query('SELECT logo_public_id FROM configuracion WHERE taller_id = $1', [tallerId]);

      const publicIds = [];
      for (const s of srvs) {
        publicIds.push(...extraerPublicIdsEvidencias(s.evidencias, tallerId));
      }
      const logoPid = cfgs[0]?.logo_public_id ? String(cfgs[0].logo_public_id).trim() : '';

      // Eliminación en orden seguro de llaves foráneas
      await tx.exec('DELETE FROM pagos_servicio WHERE taller_id = $1', [tallerId]);
      await tx.exec('DELETE FROM gastos_taller WHERE taller_id = $1', [tallerId]);
      await tx.exec('DELETE FROM citas WHERE taller_id = $1', [tallerId]);
      await tx.exec('DELETE FROM servicios WHERE taller_id = $1', [tallerId]);
      await tx.exec('DELETE FROM vehiculos WHERE taller_id = $1', [tallerId]);
      await tx.exec('DELETE FROM clientes WHERE taller_id = $1', [tallerId]);
      await tx.exec('DELETE FROM inventario WHERE taller_id = $1', [tallerId]);
      await tx.exec('DELETE FROM paquetes_servicio WHERE taller_id = $1', [tallerId]);
      await tx.exec('DELETE FROM mecanicos WHERE taller_id = $1', [tallerId]);
      await tx.exec(`DELETE FROM usuarios WHERE taller_id = $1 AND rol != 'superadmin'`, [tallerId]);
      await tx.exec('DELETE FROM configuracion WHERE taller_id = $1', [tallerId]);
      await tx.exec('DELETE FROM audit_logs WHERE taller_id = $1', [tallerId]);
      await tx.exec('DELETE FROM talleres WHERE id = $1', [tallerId]);

      return {
        nombreEliminado: tRows[0].nombre,
        evidenciasLimpiar: publicIds,
        logoLimpiar: logoPid
      };
    });

    if (evidenciasLimpiar.length > 0) {
      destruirEvidenciasEnLote(evidenciasLimpiar, tallerId).catch(() => {});
    }
    if (logoLimpiar) {
      destruirPublicIdSeguro(logoLimpiar, 'logo', tallerId).catch(() => {});
    }

    await registrarAuditoria({
      req,
      taller_id: null,
      accion: 'TALLER_ELIMINADO',
      entidad: 'talleres',
      entidad_id: tallerId,
      detalle: `Taller #${tallerId} ("${nombreEliminado}") y toda su base de datos individual fueron eliminados.`
    });

    res.json({ message: `Taller "${nombreEliminado}" eliminado permanentemente.` });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Error eliminando taller:', err.message);
    res.status(500).json({ error: 'No se pudo eliminar el taller.' });
  }
});

// Listar usuarios de un taller específico (sin exponer contraseñas en claro en lote; consulta bajo demanda auditada)
router.get('/api/superadmin/talleres/:id/usuarios', verificarToken, verificarSuperAdmin, async (req, res) => {
  const tallerId = parseInt(req.params.id, 10);
  if (Number.isNaN(tallerId) || tallerId <= 0) {
    return res.status(400).json({ error: 'ID de taller inválido.' });
  }

  try {
    const tRows = await queryDB('SELECT id, nombre, activo FROM talleres WHERE id = $1', [tallerId]);
    if (tRows.length === 0) {
      return res.status(404).json({ error: 'Taller no encontrado.' });
    }

    const users = await queryDB(
      `SELECT id, taller_id, username, rol, es_principal, activo, password_enc
       FROM usuarios
       WHERE taller_id = $1 AND rol != 'superadmin'
       ORDER BY es_principal DESC, id ASC`,
      [tallerId]
    );

    res.set('Cache-Control', 'no-store');
    res.json({
      taller: {
        id: Number(tRows[0].id),
        nombre: tRows[0].nombre,
        activo: Number(tRows[0].activo) === 1
      },
      usuarios: users.map((u) => ({
        id: Number(u.id),
        taller_id: Number(u.taller_id),
        username: u.username,
        rol: u.rol,
        es_principal: Number(u.es_principal) === 1,
        activo: Number(u.activo) !== 0,
        tiene_password_vault: Boolean(descifrarPasswordVault(u.password_enc))
      }))
    });
  } catch (err) {
    console.error('Error listando usuarios de taller:', err.message);
    res.status(500).json({ error: 'No se pudieron consultar los usuarios del taller.' });
  }
});

// Revelar contraseña de un usuario de taller bajo demanda (solo Super-Admin, no-store y auditado)
router.post('/api/superadmin/usuarios/:id/revelar-password', verificarToken, verificarSuperAdmin, async (req, res) => {
  const userId = parseInt(req.params.id, 10);
  if (Number.isNaN(userId) || userId <= 0) {
    return res.status(400).json({ error: 'ID de usuario inválido.' });
  }

  try {
    const rows = await queryDB(
      `SELECT id, taller_id, username, password_enc FROM usuarios WHERE id = $1 AND rol != 'superadmin'`,
      [userId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Usuario de taller no encontrado.' });
    }
    const u = rows[0];
    const passwordVisible = descifrarPasswordVault(u.password_enc);

    await registrarAuditoria({
      req,
      taller_id: null,
      accion: 'SA_PASSWORD_CONSULTADA',
      entidad: 'usuario',
      entidad_id: userId,
      detalle: `Super-Admin consultó la contraseña de "${u.username}" (taller #${u.taller_id}).`
    });

    res.set('Cache-Control', 'no-store');
    res.json({
      id: Number(u.id),
      username: u.username,
      password_visible: passwordVisible
    });
  } catch (err) {
    console.error('Error revelando contraseña desde superadmin:', err.message);
    res.status(500).json({ error: 'No se pudo consultar la contraseña del usuario.' });
  }
});

// Crear usuario en un taller específico desde el Super-Panel
router.post('/api/superadmin/talleres/:id/usuarios', verificarToken, verificarSuperAdmin, async (req, res) => {
  const tallerId = parseInt(req.params.id, 10);
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const rol = ['admin', 'empleado'].includes(req.body.rol) ? req.body.rol : 'empleado';
  const esPrincipal = req.body.es_principal === true || req.body.es_principal === 1 ? 1 : 0;
  const activo =
    req.body.activo !== undefined
      ? req.body.activo === true || req.body.activo === 1 || req.body.activo === '1'
        ? 1
        : 0
      : 1;

  if (Number.isNaN(tallerId) || tallerId <= 0) {
    return res.status(400).json({ error: 'ID de taller inválido.' });
  }
  if (username.length < 3 || username.length > 40 || !USERNAME_REGEX.test(username)) {
    return res.status(400).json({
      error: 'El usuario debe tener entre 3 y 40 caracteres (letras, números, punto, guion o guion bajo).'
    });
  }
  if (password.length < 6 || password.length > 100) {
    return res.status(400).json({ error: 'La contraseña debe tener entre 6 y 100 caracteres.' });
  }

  try {
    const tRows = await queryDB('SELECT id, nombre FROM talleres WHERE id = $1', [tallerId]);
    if (tRows.length === 0) {
      return res.status(404).json({ error: 'Taller no encontrado.' });
    }

    const dup = await queryDB('SELECT id FROM usuarios WHERE LOWER(username) = LOWER($1) LIMIT 1', [username]);
    if (dup.length > 0) {
      return res.status(409).json({ error: `El usuario "${username}" ya existe en el sistema.` });
    }

    const hash = await bcrypt.hash(password, 10);
    const passEnc = cifrarPasswordVault(password);
    const ins = await queryDB(
      `INSERT INTO usuarios (taller_id, username, password, rol, es_principal, activo, password_enc)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [tallerId, username, hash, rol, rol === 'admin' ? esPrincipal : 0, activo, passEnc]
    );

    await registrarAuditoria({
      req,
      taller_id: null,
      accion: 'SA_USUARIO_CREADO',
      entidad: 'usuario',
      entidad_id: ins[0]?.id,
      detalle: `Super-Admin creó usuario "${username}" (${rol}) en taller #${tallerId} ("${tRows[0].nombre}").`
    });

    res.status(201).json({
      id: ins[0]?.id,
      message: `Usuario "${username}" creado en "${tRows[0].nombre}".`
    });
  } catch (err) {
    console.error('Error creando usuario desde superadmin:', err.message);
    res.status(500).json({ error: 'No se pudo crear el usuario.' });
  }
});

// Editar cualquier usuario de taller desde el Super-Panel (usuario, rol, estado, contraseña)
router.put('/api/superadmin/usuarios/:id', verificarToken, verificarSuperAdmin, async (req, res) => {
  const userId = parseInt(req.params.id, 10);
  if (Number.isNaN(userId) || userId <= 0) {
    return res.status(400).json({ error: 'ID de usuario inválido.' });
  }

  try {
    const rows = await queryDB(`SELECT * FROM usuarios WHERE id = $1 AND rol != 'superadmin'`, [userId]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Usuario de taller no encontrado.' });
    }
    const actual = rows[0];

    const username = req.body.username !== undefined ? String(req.body.username || '').trim() : actual.username;
    const rol = ['admin', 'empleado'].includes(req.body.rol) ? req.body.rol : actual.rol;
    const activo =
      req.body.activo !== undefined
        ? req.body.activo === true || req.body.activo === 1 || req.body.activo === '1'
          ? 1
          : 0
        : Number(actual.activo) !== 0
          ? 1
          : 0;
    const esPrincipal =
      req.body.es_principal !== undefined
        ? req.body.es_principal === true || req.body.es_principal === 1
          ? 1
          : 0
        : Number(actual.es_principal) === 1
          ? 1
          : 0;
    const nuevaPassword = req.body.password !== undefined ? String(req.body.password || '') : '';

    if (username.length < 3 || username.length > 40 || !USERNAME_REGEX.test(username)) {
      return res.status(400).json({
        error: 'El usuario debe tener entre 3 y 40 caracteres (letras, números, punto, guion o guion bajo).'
      });
    }
    if (nuevaPassword && (nuevaPassword.length < 6 || nuevaPassword.length > 100)) {
      return res.status(400).json({ error: 'La contraseña debe tener entre 6 y 100 caracteres.' });
    }

    const dup = await queryDB('SELECT id FROM usuarios WHERE LOWER(username) = LOWER($1) AND id != $2 LIMIT 1', [
      username,
      userId
    ]);
    if (dup.length > 0) {
      return res.status(409).json({ error: `El nombre de usuario "${username}" ya pertenece a otra cuenta.` });
    }

    // Evitar dejar al taller sin ningún administrador activo
    const eraAdminActivo = actual.rol === 'admin' && Number(actual.activo) !== 0;
    const seguiraAdminActivo = rol === 'admin' && activo === 1;
    if (eraAdminActivo && !seguiraAdminActivo) {
      const otrosAdmins = await queryDB(
        `SELECT id FROM usuarios WHERE taller_id = $1 AND rol = 'admin' AND COALESCE(activo, 1) = 1 AND id != $2 LIMIT 1`,
        [actual.taller_id, userId]
      );
      if (otrosAdmins.length === 0) {
        return res.status(400).json({
          error: 'No puedes suspender ni quitar permisos al único administrador activo de este taller.'
        });
      }
    }

    let hashFinal = actual.password;
    let encFinal = actual.password_enc || '';
    if (nuevaPassword) {
      hashFinal = await bcrypt.hash(nuevaPassword, 10);
      encFinal = cifrarPasswordVault(nuevaPassword);
    }

    await execDB(
      `UPDATE usuarios
       SET username = $1, rol = $2, activo = $3, es_principal = $4, password = $5, password_enc = $6
       WHERE id = $7`,
      [username, rol, activo, rol === 'admin' ? esPrincipal : 0, hashFinal, encFinal, userId]
    );

    await registrarAuditoria({
      req,
      taller_id: null,
      accion: 'SA_USUARIO_EDITADO',
      entidad: 'usuario',
      entidad_id: userId,
      detalle: `Super-Admin editó usuario #${userId} ("${username}", ${rol}, ${activo ? 'activo' : 'suspendido'}${nuevaPassword ? ', nueva clave' : ''}).`
    });

    res.json({ message: 'Usuario actualizado correctamente.' });
  } catch (err) {
    console.error('Error editando usuario desde superadmin:', err.message);
    res.status(500).json({ error: 'No se pudo actualizar el usuario.' });
  }
});

// Eliminar usuario de un taller desde el Super-Panel
router.delete('/api/superadmin/usuarios/:id', verificarToken, verificarSuperAdmin, async (req, res) => {
  const userId = parseInt(req.params.id, 10);
  if (Number.isNaN(userId) || userId <= 0) {
    return res.status(400).json({ error: 'ID de usuario inválido.' });
  }

  try {
    const rows = await queryDB(
      `SELECT id, username, taller_id, rol, activo FROM usuarios WHERE id = $1 AND rol != 'superadmin'`,
      [userId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }

    if (rows[0].rol === 'admin' && Number(rows[0].activo) !== 0) {
      const otrosAdmins = await queryDB(
        `SELECT id FROM usuarios WHERE taller_id = $1 AND rol = 'admin' AND COALESCE(activo, 1) = 1 AND id != $2 LIMIT 1`,
        [rows[0].taller_id, userId]
      );
      if (otrosAdmins.length === 0) {
        return res.status(400).json({
          error: 'No puedes eliminar al único administrador activo de este taller. Crea otro admin o elimina el taller completo.'
        });
      }
    }

    await execDB('DELETE FROM usuarios WHERE id = $1', [userId]);
    await registrarAuditoria({
      req,
      taller_id: null,
      accion: 'SA_USUARIO_ELIMINADO',
      entidad: 'usuario',
      entidad_id: userId,
      detalle: `Super-Admin eliminó usuario "${rows[0].username}" del taller #${rows[0].taller_id}.`
    });

    res.json({ message: 'Usuario eliminado correctamente.' });
  } catch (err) {
    console.error('Error eliminando usuario desde superadmin:', err.message);
    res.status(500).json({ error: 'No se pudo eliminar el usuario.' });
  }
});

// Bitácora global del sistema para el Super-Admin
router.get('/api/superadmin/auditoria', verificarToken, verificarSuperAdmin, async (req, res) => {
  const q = String(req.query.q || '').trim();
  const limitRaw = parseInt(req.query.limit, 10);
  const limit = !Number.isNaN(limitRaw) && limitRaw > 0 ? Math.min(250, limitRaw) : 120;

  const conds = [];
  const params = [];
  if (q) {
    const patron = `%${escaparLike(q)}%`;
    params.push(patron);
    const idx = params.length;
    conds.push(
      `(LOWER(a.usuario) LIKE LOWER($${idx}) ESCAPE '!' OR LOWER(a.accion) LIKE LOWER($${idx}) ESCAPE '!' OR LOWER(a.detalle) LIKE LOWER($${idx}) ESCAPE '!' OR LOWER(COALESCE(t.nombre, '')) LIKE LOWER($${idx}) ESCAPE '!')`
    );
  }
  const whereSQL = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  params.push(limit);

  try {
    const rows = await queryDB(
      `SELECT a.id, a.taller_id, t.nombre AS taller_nombre, a.fecha, a.usuario, a.rol, a.accion, a.entidad, a.entidad_id, a.detalle, a.ip
       FROM audit_logs a
       LEFT JOIN talleres t ON t.id = a.taller_id
       ${whereSQL}
       ORDER BY a.id DESC
       LIMIT $${params.length}`,
      params
    );
    res.json({ items: rows });
  } catch (err) {
    console.error('Error en GET /api/superadmin/auditoria:', err.message);
    res.status(500).json({ error: 'Error al consultar la bitácora global.' });
  }
});

module.exports = router;
