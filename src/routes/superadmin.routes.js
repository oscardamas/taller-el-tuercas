const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const { usePostgres, queryDB, execDB, withTransaction } = require('../db');
const { verificarToken, verificarSuperAdmin } = require('../middleware/auth');
const {
  normalizarTema,
  CONFIG_DEFAULT,
  ZONA_HORARIA_TALLER,
  APP_BASE_URL,
  PLANES_SUSCRIPCION
} = require('../config/env');
const { cifrarPasswordVault, descifrarPasswordVault } = require('../utils/crypto');
const {
  extraerPublicIdsEvidencias,
  escaparLike,
  esFechaISOSimple,
  obtenerFechaLocalISO,
  sumarMesesAFechaLocalISO
} = require('../utils/validators');
const { destruirEvidenciasEnLote, destruirPublicIdSeguro } = require('../services/cloudinary.service');
const {
  conektaApiConfigurada,
  conektaWebhookKeyConfigurada,
  validarUrlPagoConekta,
  probarConexionConekta
} = require('../services/conekta.service');
const { obtenerLinksEstaticosConekta } = require('./suscripciones.routes');
const { registrarAuditoria } = require('../services/audit.service');

const USERNAME_REGEX = /^[a-zA-Z0-9._-]+$/;
const MANUAL_SUPERADMIN_PDF_PATH = path.join(
  __dirname,
  '..',
  '..',
  'docs_private',
  'Manual_Operativo_SuperPanel_MultiTaller.pdf'
);

function obtenerInicioUtcDeFechaLocal(fechaIso, timeZone = ZONA_HORARIA_TALLER) {
  const [y, m, d] = fechaIso.split('-').map(Number);
  const aproxUtcMs = Date.UTC(y, m - 1, d, 12, 0, 0);
  try {
    const partes = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    }).formatToParts(new Date(aproxUtcMs));
    const get = (t) => Number(partes.find((p) => p.type === t)?.value || 0);
    const localAsUtcMs = Date.UTC(
      get('year'),
      get('month') - 1,
      get('day'),
      get('hour') % 24,
      get('minute'),
      get('second')
    );
    const offsetMs = localAsUtcMs - aproxUtcMs;
    const inicioUtc = new Date(Date.UTC(y, m - 1, d, 0, 0, 0) - offsetMs);
    return inicioUtc.toISOString().slice(0, 19).replace('T', ' ');
  } catch (e) {
    return `${fechaIso} 00:00:00`;
  }
}

function sumarUnDiaISO(fechaIso) {
  const [y, m, d] = fechaIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + 1));
  return dt.toISOString().slice(0, 10);
}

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
    const [talleres, pendActivarRows] = await Promise.all([
      queryDB(
        `SELECT t.id, t.nombre, t.slug, t.activo, t.onboarding_completado, t.notas, t.motivo_bloqueo, t.fecha_creacion,
                t.plan_codigo, t.plan_nombre, t.plan_monto, t.suscripcion_estado, t.suscripcion_inicio, t.suscripcion_fin,
                t.titular_nombre, t.titular_telefono, t.titular_email, t.conekta_order_id,
                (SELECT COUNT(*) FROM usuarios u WHERE u.taller_id = t.id AND u.rol != 'superadmin') AS total_usuarios,
                (SELECT COUNT(*) FROM clientes c WHERE c.taller_id = t.id) AS total_clientes,
                (SELECT COUNT(*) FROM vehiculos v WHERE v.taller_id = t.id) AS total_vehiculos,
                (SELECT COUNT(*) FROM servicios s WHERE s.taller_id = t.id) AS total_ordenes,
                (SELECT u.username FROM usuarios u WHERE u.taller_id = t.id AND u.rol = 'admin' ORDER BY u.es_principal DESC, u.id ASC LIMIT 1) AS admin_principal
         FROM talleres t
         ORDER BY t.id ASC`
      ),
      queryDB(`SELECT COUNT(*) AS total FROM suscripciones_pagos WHERE estado = 'pagado'`).catch(() => [{ total: 0 }])
    ]);

    const items = talleres.map((t) => ({
      id: Number(t.id),
      nombre: t.nombre,
      slug: t.slug || '',
      activo: Number(t.activo) === 1,
      onboarding_completado: Number(t.onboarding_completado) === 1,
      notas: t.notas || '',
      motivo_bloqueo: t.motivo_bloqueo || '',
      fecha_creacion: t.fecha_creacion,
      plan_codigo: t.plan_codigo || 'manual',
      plan_nombre: t.plan_nombre || '',
      plan_monto: Number(t.plan_monto) || 0,
      suscripcion_estado: t.suscripcion_estado || 'activa',
      suscripcion_inicio: t.suscripcion_inicio || '',
      suscripcion_fin: t.suscripcion_fin || '',
      titular_nombre: t.titular_nombre || '',
      titular_telefono: t.titular_telefono || '',
      titular_email: t.titular_email || '',
      conekta_order_id: t.conekta_order_id || '',
      total_usuarios: Number(t.total_usuarios) || 0,
      total_clientes: Number(t.total_clientes) || 0,
      total_vehiculos: Number(t.total_vehiculos) || 0,
      total_ordenes: Number(t.total_ordenes) || 0,
      admin_principal: t.admin_principal || ''
    }));

    const planMensualCount = items.filter((t) => t.plan_codigo === 'mensual').length;
    const planAnualCount = items.filter((t) => t.plan_codigo === 'anual').length;
    const kpis = {
      total_talleres: items.length,
      talleres_activos: items.filter((t) => t.activo).length,
      talleres_bloqueados: items.filter((t) => !t.activo).length,
      total_usuarios: items.reduce((a, t) => a + t.total_usuarios, 0),
      total_clientes: items.reduce((a, t) => a + t.total_clientes, 0),
      total_ordenes: items.reduce((a, t) => a + t.total_ordenes, 0),
      suscripciones_pagadas: planMensualCount + planAnualCount,
      plan_mensual_count: planMensualCount,
      plan_anual_count: planAnualCount,
      pagos_por_activar: Number(pendActivarRows[0]?.total || 0)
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
  const planCodigoRaw = String(req.body.plan_codigo || 'manual').trim().toLowerCase();
  const planCodigo = ['mensual', 'anual', 'prueba', 'manual'].includes(planCodigoRaw) ? planCodigoRaw : 'manual';
  const planMeta = PLANES_SUSCRIPCION[planCodigo] || null;
  const planNombre = planMeta
    ? planMeta.nombre
    : planCodigo === 'prueba'
      ? 'Prueba Gratuita 7 Días'
      : 'Asignación Manual';
  const planMonto = planMeta ? planMeta.precio_mxn : 0;
  const fechaInicio = obtenerFechaLocalISO();
  const fechaFin = planMeta ? sumarMesesAFechaLocalISO(planMeta.duracion_meses) : '';
  const titularNombre = String(req.body.titular_nombre || '').trim().slice(0, 160);
  const titularTelefono = String(req.body.titular_telefono || '').trim().slice(0, 50);
  const titularEmail = String(req.body.titular_email || '').trim().toLowerCase().slice(0, 160);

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
        `INSERT INTO talleres (nombre, slug, activo, onboarding_completado, notas,
                               plan_codigo, plan_nombre, plan_monto, suscripcion_estado, suscripcion_inicio, suscripcion_fin,
                               titular_nombre, titular_telefono, titular_email)
         VALUES ($1, $2, 1, 0, $3, $4, $5, $6, 'activa', $7, $8, $9, $10, $11) RETURNING id`,
        [
          nombre,
          slug,
          notas,
          planCodigo,
          planNombre,
          planMonto,
          fechaInicio,
          fechaFin,
          titularNombre,
          titularTelefono,
          titularEmail
        ]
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

// Editar metadatos de un taller (nombre, notas, plan, titular)
router.put('/api/superadmin/talleres/:id', verificarToken, verificarSuperAdmin, async (req, res) => {
  const tallerId = parseInt(req.params.id, 10);
  const nombre = String(req.body.nombre || '').trim().slice(0, 150);
  const notas = String(req.body.notas ?? '').trim().slice(0, 600);

  if (Number.isNaN(tallerId) || tallerId <= 0 || nombre.length < 2) {
    return res.status(400).json({ error: 'Datos del taller inválidos.' });
  }

  try {
    const prevRows = await queryDB(
      `SELECT id, plan_codigo, plan_nombre, plan_monto, titular_nombre, titular_telefono, titular_email, suscripcion_fin
       FROM talleres WHERE id = $1`,
      [tallerId]
    );
    if (prevRows.length === 0) {
      return res.status(404).json({ error: 'Taller no encontrado.' });
    }
    const prev = prevRows[0];

    let planCodigo = prev.plan_codigo || 'manual';
    let planNombre = prev.plan_nombre || '';
    let planMonto = Number(prev.plan_monto) || 0;
    let suscripcionFin = prev.suscripcion_fin || '';

    if (req.body.plan_codigo !== undefined) {
      const pc = String(req.body.plan_codigo || 'manual').trim().toLowerCase();
      if (['mensual', 'anual', 'prueba', 'manual'].includes(pc)) {
        planCodigo = pc;
        const planMeta = PLANES_SUSCRIPCION[pc] || null;
        planNombre = planMeta
          ? planMeta.nombre
          : pc === 'prueba'
            ? 'Prueba Gratuita 7 Días'
            : 'Asignación Manual';
        planMonto = planMeta ? planMeta.precio_mxn : 0;
        if (pc !== prev.plan_codigo && planMeta) {
          suscripcionFin = sumarMesesAFechaLocalISO(planMeta.duracion_meses);
        }
      }
    }
    if (req.body.suscripcion_fin !== undefined) {
      const finTxt = String(req.body.suscripcion_fin || '').trim();
      if (!finTxt || esFechaISOSimple(finTxt)) {
        suscripcionFin = finTxt;
      }
    }

    const titularNombre =
      req.body.titular_nombre !== undefined
        ? String(req.body.titular_nombre || '').trim().slice(0, 160)
        : prev.titular_nombre || '';
    const titularTelefono =
      req.body.titular_telefono !== undefined
        ? String(req.body.titular_telefono || '').trim().slice(0, 50)
        : prev.titular_telefono || '';
    const titularEmail =
      req.body.titular_email !== undefined
        ? String(req.body.titular_email || '').trim().toLowerCase().slice(0, 160)
        : prev.titular_email || '';

    await execDB(
      `UPDATE talleres
       SET nombre = $1, slug = $2, notas = $3,
           plan_codigo = $4, plan_nombre = $5, plan_monto = $6, suscripcion_fin = $7,
           titular_nombre = $8, titular_telefono = $9, titular_email = $10
       WHERE id = $11`,
      [
        nombre,
        crearSlug(nombre),
        notas,
        planCodigo,
        planNombre,
        planMonto,
        suscripcionFin,
        titularNombre,
        titularTelefono,
        titularEmail,
        tallerId
      ]
    );
    await execDB('UPDATE configuracion SET nombre_taller = $1 WHERE taller_id = $2', [nombre, tallerId]);

    await registrarAuditoria({
      req,
      taller_id: null,
      accion: 'TALLER_EDITADO',
      entidad: 'talleres',
      entidad_id: tallerId,
      detalle: `Taller #${tallerId} actualizado ("${nombre}", plan: ${planNombre || planCodigo}).`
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
      await tx.exec('UPDATE suscripciones_pagos SET taller_id = NULL WHERE taller_id = $1', [tallerId]);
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

// Bitácora global del sistema para el Super-Admin (paginada en servidor + filtro por rango de fechas, taller y texto)
router.get('/api/superadmin/auditoria', verificarToken, verificarSuperAdmin, async (req, res) => {
  const q = String(req.query.q || '').trim();
  const desde = String(req.query.desde || '').trim();
  const hasta = String(req.query.hasta || '').trim();
  const tallerIdRaw = String(req.query.taller_id || '').trim();

  if (desde && !esFechaISOSimple(desde)) {
    return res.status(400).json({ error: 'La fecha "Desde" no es válida (usa AAAA-MM-DD).' });
  }
  if (hasta && !esFechaISOSimple(hasta)) {
    return res.status(400).json({ error: 'La fecha "Hasta" no es válida (usa AAAA-MM-DD).' });
  }
  if (desde && hasta && desde > hasta) {
    return res.status(400).json({ error: 'La fecha "Desde" no puede ser mayor que la fecha "Hasta".' });
  }

  const pageRaw = parseInt(req.query.page, 10);
  const page = !Number.isNaN(pageRaw) && pageRaw > 0 ? pageRaw : 1;
  const limitRaw = parseInt(req.query.limit, 10);
  const limit = !Number.isNaN(limitRaw) && limitRaw > 0 ? Math.min(100, limitRaw) : 25;

  const conds = [];
  const params = [];

  if (q) {
    const patron = `%${escaparLike(q)}%`;
    params.push(patron);
    const idx = params.length;
    conds.push(
      `(LOWER(COALESCE(a.usuario, '')) LIKE LOWER($${idx}) ESCAPE '!' OR LOWER(COALESCE(a.accion, '')) LIKE LOWER($${idx}) ESCAPE '!' OR LOWER(COALESCE(a.detalle, '')) LIKE LOWER($${idx}) ESCAPE '!' OR LOWER(COALESCE(a.ip, '')) LIKE LOWER($${idx}) ESCAPE '!' OR LOWER(COALESCE(t.nombre, '')) LIKE LOWER($${idx}) ESCAPE '!')`
    );
  }

  if (tallerIdRaw === 'sistema') {
    conds.push('a.taller_id IS NULL');
  } else if (tallerIdRaw && tallerIdRaw !== 'todos') {
    const tid = parseInt(tallerIdRaw, 10);
    if (!Number.isNaN(tid) && tid > 0) {
      params.push(tid);
      conds.push(`a.taller_id = $${params.length}`);
    }
  }

  if (desde) {
    const desdeUtc = obtenerInicioUtcDeFechaLocal(desde);
    params.push(desdeUtc);
    conds.push(usePostgres ? `a.fecha >= $${params.length}::timestamp` : `a.fecha >= $${params.length}`);
  }

  if (hasta) {
    const siguienteDia = sumarUnDiaISO(hasta);
    const hastaExclusivoUtc = obtenerInicioUtcDeFechaLocal(siguienteDia);
    params.push(hastaExclusivoUtc);
    conds.push(usePostgres ? `a.fecha < $${params.length}::timestamp` : `a.fecha < $${params.length}`);
  }

  const whereSQL = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';

  try {
    const countRows = await queryDB(
      `SELECT COUNT(*) AS total
       FROM audit_logs a
       LEFT JOIN talleres t ON t.id = a.taller_id
       ${whereSQL}`,
      params
    );
    const total = Number(countRows[0]?.total || 0);
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const pageEfectiva = Math.min(page, totalPages);
    const offset = (pageEfectiva - 1) * limit;

    const limitIdx = params.length + 1;
    const offsetIdx = params.length + 2;
    const rows = await queryDB(
      `SELECT a.id, a.taller_id, t.nombre AS taller_nombre, a.fecha, a.usuario, a.rol, a.accion, a.entidad, a.entidad_id, a.detalle, a.ip
       FROM audit_logs a
       LEFT JOIN talleres t ON t.id = a.taller_id
       ${whereSQL}
       ORDER BY a.id DESC
       LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      [...params, limit, offset]
    );

    res.json({
      items: rows,
      paginacion: {
        page: pageEfectiva,
        limit,
        total,
        total_pages: totalPages
      },
      filtros: {
        desde,
        hasta,
        q,
        taller_id: tallerIdRaw || 'todos'
      }
    });
  } catch (err) {
    console.error('Error en GET /api/superadmin/auditoria:', err.message);
    res.status(500).json({ error: 'Error al consultar la bitácora global.' });
  }
});

// =========================================================================
// SUSCRIPCIONES AUTOMÁTICAS Y PASARELA CONEKTA (SOLO SUPER-ADMIN)
// =========================================================================
router.get('/api/superadmin/suscripciones', verificarToken, verificarSuperAdmin, async (req, res) => {
  try {
    const [pagos, linksEstaticos] = await Promise.all([
      queryDB(
        `SELECT s.*, t.nombre AS taller_nombre, t.activo AS taller_activo
         FROM suscripciones_pagos s
         LEFT JOIN talleres t ON t.id = s.taller_id
         ORDER BY s.id DESC
         LIMIT 200`
      ),
      obtenerLinksEstaticosConekta()
    ]);

    const apiActiva = conektaApiConfigurada();
    const webhookKeyActiva = conektaWebhookKeyConfigurada();
    const baseUrl = String(process.env.APP_BASE_URL || APP_BASE_URL).replace(/\/+$/, '');

    res.json({
      conekta: {
        api_key_configurada: apiActiva,
        webhook_key_configurada: webhookKeyActiva,
        webhook_url: `${baseUrl}/api/webhooks/conekta`,
        app_base_url: baseUrl,
        link_mensual: linksEstaticos.mensual,
        link_anual: linksEstaticos.anual,
        modo_activo: apiActiva
          ? 'api'
          : linksEstaticos.mensual || linksEstaticos.anual
            ? 'link_estatico'
            : 'no_configurado'
      },
      planes: [PLANES_SUSCRIPCION.mensual, PLANES_SUSCRIPCION.anual],
      suscripciones: pagos.map((p) => ({
        id: Number(p.id),
        token_publico: p.token_publico,
        plan_codigo: p.plan_codigo,
        plan_nombre: p.plan_nombre,
        monto_mxn: Number(p.monto_mxn) || 0,
        estado: p.estado,
        modo_checkout: p.modo_checkout || 'api',
        conekta_checkout_id: p.conekta_checkout_id || '',
        conekta_order_id: p.conekta_order_id || '',
        metodo_pago_conekta: p.metodo_pago_conekta || '',
        comprador_nombre: p.comprador_nombre || '',
        comprador_telefono: p.comprador_telefono || '',
        comprador_email: p.comprador_email || '',
        taller_id: p.taller_id ? Number(p.taller_id) : null,
        taller_nombre: p.taller_nombre || '',
        taller_activo: p.taller_activo !== null && p.taller_activo !== undefined ? Number(p.taller_activo) === 1 : null,
        usuario_admin: p.usuario_admin || '',
        fecha_pago: p.fecha_pago || '',
        fecha_activacion: p.fecha_activacion || '',
        fecha_creacion: p.fecha_creacion,
        enlace_activacion: `${baseUrl}/?suscripcion=${encodeURIComponent(p.token_publico)}`
      }))
    });
  } catch (err) {
    console.error('Error en GET /api/superadmin/suscripciones:', err.message);
    res.status(500).json({ error: 'No se pudieron consultar las suscripciones y pagos Conekta.' });
  }
});

// Guardar / actualizar Links de Pago estáticos opcionales de Conekta (las llaves secretas API siempre van en variables de entorno)
router.put('/api/superadmin/conekta-config', verificarToken, verificarSuperAdmin, async (req, res) => {
  const rawMensual = String(req.body.link_mensual || '').trim();
  const rawAnual = String(req.body.link_anual || '').trim();

  const linkMensual = rawMensual ? validarUrlPagoConekta(rawMensual) : '';
  const linkAnual = rawAnual ? validarUrlPagoConekta(rawAnual) : '';

  if (rawMensual && !linkMensual) {
    return res.status(400).json({ error: 'El Link de Pago Mensual debe ser una URL válida con https://.' });
  }
  if (rawAnual && !linkAnual) {
    return res.status(400).json({ error: 'El Link de Pago Anual debe ser una URL válida con https://.' });
  }

  try {
    const pares = [
      ['conekta_link_mensual', linkMensual],
      ['conekta_link_anual', linkAnual]
    ];
    for (const [clave, valor] of pares) {
      if (usePostgres) {
        await execDB(
          `INSERT INTO plataforma_config (clave, valor, actualizado_en)
           VALUES ($1, $2, CURRENT_TIMESTAMP)
           ON CONFLICT (clave) DO UPDATE
           SET valor = EXCLUDED.valor, actualizado_en = CURRENT_TIMESTAMP
           RETURNING clave`,
          [clave, valor]
        );
      } else {
        await execDB(
          `INSERT INTO plataforma_config (clave, valor, actualizado_en)
           VALUES ($1, $2, CURRENT_TIMESTAMP)
           ON CONFLICT(clave) DO UPDATE
           SET valor = excluded.valor, actualizado_en = CURRENT_TIMESTAMP`,
          [clave, valor]
        );
      }
    }

    await registrarAuditoria({
      req,
      taller_id: null,
      accion: 'SA_CONEKTA_CONFIG_ACTUALIZADA',
      entidad: 'plataforma_config',
      detalle: `Enlaces de pago Conekta actualizados (Mensual: ${linkMensual ? 'configurado' : 'vacío'}, Anual: ${linkAnual ? 'configurado' : 'vacío'}).`
    });

    res.json({
      message: 'Enlaces de pago Conekta guardados correctamente.',
      link_mensual: linkMensual,
      link_anual: linkAnual
    });
  } catch (err) {
    console.error('Error en PUT /api/superadmin/conekta-config:', err.message);
    res.status(500).json({ error: 'No se pudieron guardar los enlaces de Conekta.' });
  }
});

// Probar conexión real contra Conekta API con CONEKTA_PRIVATE_KEY (diagnóstico en vivo para Super-Admin)
router.post('/api/superadmin/conekta-probar', verificarToken, verificarSuperAdmin, async (req, res) => {
  try {
    const resultado = await probarConexionConekta();
    await registrarAuditoria({
      req,
      taller_id: null,
      accion: 'SA_CONEKTA_PRUEBA',
      entidad: 'plataforma_config',
      detalle: `Diagnóstico API Conekta: ${resultado.ok ? 'OK' : 'ERROR'} — ${resultado.detalle}`
    });
    res.status(resultado.ok ? 200 : 502).json(resultado);
  } catch (err) {
    console.error('Error en POST /api/superadmin/conekta-probar:', err.message);
    res.status(500).json({
      ok: false,
      detalle: 'Error interno al ejecutar el diagnóstico de Conekta.'
    });
  }
});

// Aprobar manualmente un pago pendiente (respaldo para OXXO/SPEI o enlaces estáticos sin webhook)
router.post('/api/superadmin/suscripciones/:id/confirmar-pago', verificarToken, verificarSuperAdmin, async (req, res) => {
  const suscId = parseInt(req.params.id, 10);
  if (Number.isNaN(suscId) || suscId <= 0) {
    return res.status(400).json({ error: 'ID de suscripción inválido.' });
  }
  const orderRef = String(req.body.conekta_order_id || '').trim().slice(0, 120);
  const metodo = String(req.body.metodo_pago || 'Conekta (Verificado)').trim().slice(0, 60);

  try {
    const rows = await queryDB('SELECT * FROM suscripciones_pagos WHERE id = $1 LIMIT 1', [suscId]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Registro de suscripción no encontrado.' });
    }
    const reg = rows[0];
    if (reg.estado === 'activado') {
      return res.status(409).json({ error: 'Esta suscripción ya fue activada.' });
    }

    const ahoraIso = new Date().toISOString();
    await execDB(
      `UPDATE suscripciones_pagos
       SET estado = 'pagado',
           conekta_order_id = COALESCE(NULLIF($1, ''), conekta_order_id),
           metodo_pago_conekta = COALESCE(NULLIF($2, ''), metodo_pago_conekta),
           fecha_pago = COALESCE(NULLIF(fecha_pago, ''), $3)
       WHERE id = $4`,
      [orderRef, metodo, ahoraIso, suscId]
    );

    await registrarAuditoria({
      req,
      taller_id: null,
      accion: 'SA_PAGO_SUSCRIPCION_CONFIRMADO',
      entidad: 'suscripcion',
      entidad_id: suscId,
      detalle: `Super-Admin confirmó manualmente el pago #${suscId} (${reg.plan_nombre}${orderRef ? `, ref: ${orderRef}` : ''}).`
    });

    const baseUrl = String(process.env.APP_BASE_URL || APP_BASE_URL).replace(/\/+$/, '');
    res.json({
      ok: true,
      message: 'Pago marcado como aprobado. El cliente ya puede crear su cuenta automáticamente.',
      enlace_activacion: `${baseUrl}/?suscripcion=${encodeURIComponent(reg.token_publico)}`
    });
  } catch (err) {
    console.error('Error confirmando pago manual:', err.message);
    res.status(500).json({ error: 'No se pudo confirmar el pago.' });
  }
});

// Generar enlace directo de activación prepagado (para pagos recibidos por enlace externo / transferencia)
router.post('/api/superadmin/suscripciones/crear-invitacion', verificarToken, verificarSuperAdmin, async (req, res) => {
  const planKey = String(req.body.plan_codigo || '').trim().toLowerCase();
  const plan = PLANES_SUSCRIPCION[planKey];
  if (!plan) {
    return res.status(400).json({ error: 'Selecciona un plan válido (mensual o anual).' });
  }

  const nombre = String(req.body.comprador_nombre || '').trim().slice(0, 160);
  const telefono = String(req.body.comprador_telefono || '').trim().slice(0, 50);
  const email = String(req.body.comprador_email || '').trim().toLowerCase().slice(0, 160);
  const orderRef = String(req.body.conekta_order_id || '').trim().slice(0, 120);

  try {
    const tokenPublico = crypto.randomBytes(24).toString('hex');
    const ahoraIso = new Date().toISOString();
    const ins = await queryDB(
      `INSERT INTO suscripciones_pagos
       (token_publico, plan_codigo, plan_nombre, monto_mxn, monto_centavos, estado, modo_checkout,
        conekta_order_id, metodo_pago_conekta, comprador_nombre, comprador_telefono, comprador_email, fecha_pago)
       VALUES ($1, $2, $3, $4, $5, 'pagado', 'manual', $6, 'Conekta / Verificado', $7, $8, $9, $10)
       RETURNING id`,
      [
        tokenPublico,
        plan.codigo,
        plan.nombre,
        plan.precio_mxn,
        plan.monto_centavos,
        orderRef,
        nombre,
        telefono,
        email,
        ahoraIso
      ]
    );

    await registrarAuditoria({
      req,
      taller_id: null,
      accion: 'SA_ENLACE_ACTIVACION_CREADO',
      entidad: 'suscripcion',
      entidad_id: ins[0]?.id,
      detalle: `Super-Admin generó enlace de activación pagado (${plan.nombre}${nombre ? ` · ${nombre}` : ''}${orderRef ? ` · ref ${orderRef}` : ''}).`
    });

    const baseUrl = String(process.env.APP_BASE_URL || APP_BASE_URL).replace(/\/+$/, '');
    res.status(201).json({
      id: ins[0]?.id,
      token_publico: tokenPublico,
      enlace_activacion: `${baseUrl}/?suscripcion=${encodeURIComponent(tokenPublico)}`,
      message: 'Enlace de activación listo para compartir al cliente.'
    });
  } catch (err) {
    console.error('Error creando enlace de activación:', err.message);
    res.status(500).json({ error: 'No se pudo generar el enlace de activación.' });
  }
});

// Descarga protegida del Manual Operativo exclusivo del Super-Panel (solo Super-Admin autenticado; no accesible a talleres)
router.get('/api/superadmin/manual-pdf', verificarToken, verificarSuperAdmin, (req, res) => {
  if (!fs.existsSync(MANUAL_SUPERADMIN_PDF_PATH)) {
    return res.status(404).json({ error: 'El Manual Operativo del Super-Panel no se encuentra disponible.' });
  }
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'inline; filename="Manual_Operativo_SuperPanel_MultiTaller.pdf"');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(MANUAL_SUPERADMIN_PDF_PATH);
});

module.exports = router;
