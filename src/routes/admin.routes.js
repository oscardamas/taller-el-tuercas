const express = require('express');
const { queryDB } = require('../db');
const { verificarToken, verificarAdmin } = require('../middleware/auth');
const { escaparLike, obtenerFechaLocalISO } = require('../utils/validators');
const { APP_BRAND_NAME } = require('../config/env');
const { registrarAuditoria } = require('../services/audit.service');
const pkg = require('../../package.json');

const router = express.Router();

// Consulta de bitácora de auditoría (solo administrador)
router.get('/api/admin/auditoria', verificarToken, verificarAdmin, async (req, res) => {
  const entidad = String(req.query.entidad || 'todas').trim();
  const q = String(req.query.q || '').trim();
  const limitRaw = parseInt(req.query.limit, 10);
  const limit = !Number.isNaN(limitRaw) && limitRaw > 0 ? Math.min(250, limitRaw) : 100;

  const conds = [];
  const params = [];

  if (entidad && entidad !== 'todas') {
    params.push(entidad);
    conds.push(`LOWER(entidad) = LOWER($${params.length})`);
  }
  if (q) {
    const patron = `%${escaparLike(q)}%`;
    params.push(patron);
    const idx = params.length;
    conds.push(
      `(LOWER(usuario) LIKE LOWER($${idx}) ESCAPE '!' OR LOWER(accion) LIKE LOWER($${idx}) ESCAPE '!' OR LOWER(entidad) LIKE LOWER($${idx}) ESCAPE '!' OR LOWER(detalle) LIKE LOWER($${idx}) ESCAPE '!' OR LOWER(entidad_id) LIKE LOWER($${idx}) ESCAPE '!')`
    );
  }

  const whereSQL = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  params.push(limit);

  try {
    const rows = await queryDB(
      `SELECT id, fecha, usuario, rol, accion, entidad, entidad_id, detalle, ip
       FROM audit_logs
       ${whereSQL}
       ORDER BY id DESC
       LIMIT $${params.length}`,
      params
    );
    res.json({ items: rows });
  } catch (err) {
    console.error('Error consultando auditoría:', err.message);
    res.status(500).json({ error: 'Error al consultar la bitácora de auditoría.' });
  }
});

// Descarga de respaldo completo JSON del taller (solo admin, excluye hashes de contraseñas)
router.get('/api/admin/respaldo', verificarToken, verificarAdmin, async (req, res) => {
  try {
    const [
      configuracion,
      usuarios,
      clientes,
      vehiculos,
      servicios,
      pagos_servicio,
      gastos_taller,
      citas,
      inventario,
      paquetes_servicio
    ] = await Promise.all([
      queryDB('SELECT * FROM configuracion'),
      queryDB('SELECT id, username, rol FROM usuarios ORDER BY id ASC'),
      queryDB('SELECT * FROM clientes ORDER BY id ASC'),
      queryDB('SELECT * FROM vehiculos ORDER BY id ASC'),
      queryDB('SELECT * FROM servicios ORDER BY id ASC'),
      queryDB('SELECT * FROM pagos_servicio ORDER BY id ASC'),
      queryDB('SELECT * FROM gastos_taller ORDER BY id ASC'),
      queryDB('SELECT * FROM citas ORDER BY id ASC'),
      queryDB('SELECT * FROM inventario ORDER BY id ASC'),
      queryDB('SELECT * FROM paquetes_servicio ORDER BY id ASC')
    ]);

    const fecha = obtenerFechaLocalISO();
    const payload = {
      sistema: APP_BRAND_NAME,
      version: pkg.version || '2.4.0',
      generado_en: new Date().toISOString(),
      generado_por: req.usuario.username,
      conteos: {
        clientes: clientes.length,
        vehiculos: vehiculos.length,
        servicios: servicios.length,
        pagos_servicio: pagos_servicio.length,
        gastos_taller: gastos_taller.length,
        citas: citas.length,
        inventario: inventario.length,
        paquetes_servicio: paquetes_servicio.length,
        usuarios: usuarios.length
      },
      datos: {
        configuracion,
        usuarios,
        clientes,
        vehiculos,
        servicios,
        pagos_servicio,
        gastos_taller,
        citas,
        inventario,
        paquetes_servicio
      }
    };

    await registrarAuditoria({
      req,
      accion: 'RESPALDO_DESCARGADO',
      entidad: 'sistema',
      detalle: `Respaldo JSON generado (${clientes.length} clientes, ${servicios.length} órdenes, ${citas.length} citas, ${gastos_taller.length} gastos).`
    });

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="Respaldo_Taller_${fecha}.json"`);
    res.send(JSON.stringify(payload, null, 2));
  } catch (err) {
    console.error('Error generando respaldo JSON:', err.message);
    res.status(500).json({ error: 'No se pudo generar el respaldo del sistema.' });
  }
});

module.exports = router;
