const express = require('express');
const { METODOS_PAGO_VALIDOS, CATEGORIAS_GASTO_VALIDAS, CATEGORIAS_GASTO_SOLO_ADMIN } = require('../config/env');
const { queryDB, execDB } = require('../db');
const { verificarToken, verificarTaller, verificarAdmin } = require('../middleware/auth');
const {
  obtenerFechaLocalISO,
  esFechaISOSimple,
  parseNumeroNoNegativo,
  escaparLike
} = require('../utils/validators');
const { registrarAuditoria } = require('../services/audit.service');

const router = express.Router();

// Catálogo ligero de órdenes recientes y vehículos del taller actual
router.get('/api/gastos/referencias', verificarToken, verificarTaller, async (req, res) => {
  try {
    const [ordenes, vehiculos] = await Promise.all([
      queryDB(
        `SELECT s.id AS servicio_id, s.fecha, s.estado, s.diagnostico,
                v.id AS vehiculo_id, v.marca, v.modelo, v.anio, v.placas,
                c.id AS cliente_id, c.nombre AS cliente_nombre
         FROM servicios s
         JOIN vehiculos v ON s.vehiculo_id = v.id
         JOIN clientes c ON v.cliente_id = c.id
         WHERE s.taller_id = $1
         ORDER BY s.id DESC
         LIMIT 120`,
        [req.tallerId]
      ),
      queryDB(
        `SELECT v.id AS vehiculo_id, v.marca, v.modelo, v.anio, v.placas,
                c.id AS cliente_id, c.nombre AS cliente_nombre
         FROM vehiculos v
         JOIN clientes c ON v.cliente_id = c.id
         WHERE v.taller_id = $1
         ORDER BY v.id DESC
         LIMIT 200`,
        [req.tallerId]
      )
    ]);

    const esAdmin = req.usuario?.rol === 'admin';
    const categoriasDisponibles = esAdmin
      ? CATEGORIAS_GASTO_VALIDAS
      : CATEGORIAS_GASTO_VALIDAS.filter((c) => !CATEGORIAS_GASTO_SOLO_ADMIN.has(c));

    res.json({
      categorias: categoriasDisponibles,
      metodos_pago: METODOS_PAGO_VALIDOS,
      ordenes,
      vehiculos
    });
  } catch (err) {
    console.error('Error cargando referencias de gastos:', err.message);
    res.status(500).json({ error: 'Error al cargar órdenes y vehículos de referencia.' });
  }
});

// Listado de gastos del taller actual
router.get('/api/gastos', verificarToken, verificarTaller, async (req, res) => {
  const desde = String(req.query.desde || '').trim();
  const hasta = String(req.query.hasta || '').trim();
  const categoria = String(req.query.categoria || 'todas').trim();
  const metodo = String(req.query.metodo || 'todos').trim();
  const tipo = String(req.query.tipo || 'todos').trim().toLowerCase();
  const termino = String(req.query.q || '').trim();

  if (desde && !esFechaISOSimple(desde)) {
    return res.status(400).json({ error: 'Fecha "desde" inválida. Usa formato AAAA-MM-DD.' });
  }
  if (hasta && !esFechaISOSimple(hasta)) {
    return res.status(400).json({ error: 'Fecha "hasta" inválida. Usa formato AAAA-MM-DD.' });
  }

  const esAdmin = req.usuario?.rol === 'admin';
  const condiciones = ['g.taller_id = $1'];
  const params = [req.tallerId];

  if (!esAdmin) {
    params.push(req.usuario?.username || '');
    condiciones.push(`g.registrado_por = $${params.length}`);
    condiciones.push(`g.categoria NOT IN ('Nómina y Comisiones', 'Servicios y Renta')`);
  }

  if (desde) {
    params.push(desde);
    condiciones.push(`g.fecha >= $${params.length}`);
  }
  if (hasta) {
    params.push(hasta);
    condiciones.push(`g.fecha <= $${params.length}`);
  }
  if (categoria && categoria !== 'todas') {
    params.push(categoria);
    condiciones.push(`g.categoria = $${params.length}`);
  }
  if (metodo && metodo !== 'todos') {
    params.push(metodo);
    condiciones.push(`g.metodo_pago = $${params.length}`);
  }
  if (tipo === 'vinculados') {
    condiciones.push(`(g.servicio_id IS NOT NULL OR g.vehiculo_id IS NOT NULL OR TRIM(COALESCE(g.vehiculo_referencia, '')) != '')`);
  } else if (tipo === 'generales') {
    condiciones.push(`(g.servicio_id IS NULL AND g.vehiculo_id IS NULL AND TRIM(COALESCE(g.vehiculo_referencia, '')) = '')`);
  }
  if (termino) {
    const patron = `%${escaparLike(termino)}%`;
    params.push(patron);
    const idx = params.length;
    condiciones.push(`(
      LOWER(COALESCE(g.concepto, '')) LIKE LOWER($${idx}) ESCAPE '!'
      OR LOWER(COALESCE(g.motivo, '')) LIKE LOWER($${idx}) ESCAPE '!'
      OR LOWER(COALESCE(g.categoria, '')) LIKE LOWER($${idx}) ESCAPE '!'
      OR LOWER(COALESCE(g.proveedor, '')) LIKE LOWER($${idx}) ESCAPE '!'
      OR LOWER(COALESCE(g.comprobante, '')) LIKE LOWER($${idx}) ESCAPE '!'
      OR LOWER(COALESCE(g.responsable, '')) LIKE LOWER($${idx}) ESCAPE '!'
      OR LOWER(COALESCE(g.vehiculo_referencia, '')) LIKE LOWER($${idx}) ESCAPE '!'
      OR LOWER('#' || COALESCE(CAST(g.servicio_id AS TEXT), '')) LIKE LOWER($${idx}) ESCAPE '!'
      OR LOWER(COALESCE(v.placas, '')) LIKE LOWER($${idx}) ESCAPE '!'
      OR LOWER(COALESCE(v.marca, '') || ' ' || COALESCE(v.modelo, '')) LIKE LOWER($${idx}) ESCAPE '!'
      OR LOWER(COALESCE(c.nombre, '')) LIKE LOWER($${idx}) ESCAPE '!'
    )`);
  }

  const whereSQL = `WHERE ${condiciones.join(' AND ')}`;

  try {
    const [rows, resumenRows, catRows] = await Promise.all([
      queryDB(
        `SELECT g.id, g.fecha, g.categoria, g.concepto, g.motivo, g.monto, g.metodo_pago,
                g.proveedor, g.comprobante, g.servicio_id, g.vehiculo_id, g.vehiculo_referencia,
                g.responsable, g.registrado_por, g.editado_por, g.fecha_registro,
                s.estado AS servicio_estado, s.diagnostico AS servicio_diagnostico,
                v.marca AS vehiculo_marca, v.modelo AS vehiculo_modelo, v.anio AS vehiculo_anio, v.placas AS vehiculo_placas,
                c.id AS cliente_id, c.nombre AS cliente_nombre
         FROM gastos_taller g
         LEFT JOIN servicios s ON g.servicio_id = s.id AND s.taller_id = g.taller_id
         LEFT JOIN vehiculos v ON COALESCE(g.vehiculo_id, s.vehiculo_id) = v.id AND v.taller_id = g.taller_id
         LEFT JOIN clientes c ON v.cliente_id = c.id AND c.taller_id = g.taller_id
         ${whereSQL}
         ORDER BY g.fecha DESC, g.id DESC
         LIMIT 1000`,
        params
      ),
      queryDB(
        `SELECT COUNT(*) AS cantidad,
                COALESCE(SUM(g.monto), 0) AS total_gastado,
                COALESCE(SUM(CASE WHEN g.servicio_id IS NOT NULL OR g.vehiculo_id IS NOT NULL OR TRIM(COALESCE(g.vehiculo_referencia, '')) != '' THEN g.monto ELSE 0 END), 0) AS total_vinculados,
                COALESCE(SUM(CASE WHEN g.servicio_id IS NOT NULL OR g.vehiculo_id IS NOT NULL OR TRIM(COALESCE(g.vehiculo_referencia, '')) != '' THEN 1 ELSE 0 END), 0) AS cantidad_vinculados,
                COALESCE(SUM(CASE WHEN g.servicio_id IS NULL AND g.vehiculo_id IS NULL AND TRIM(COALESCE(g.vehiculo_referencia, '')) = '' THEN g.monto ELSE 0 END), 0) AS total_generales,
                COALESCE(SUM(CASE WHEN g.servicio_id IS NULL AND g.vehiculo_id IS NULL AND TRIM(COALESCE(g.vehiculo_referencia, '')) = '' THEN 1 ELSE 0 END), 0) AS cantidad_generales
         FROM gastos_taller g
         LEFT JOIN servicios s ON g.servicio_id = s.id AND s.taller_id = g.taller_id
         LEFT JOIN vehiculos v ON COALESCE(g.vehiculo_id, s.vehiculo_id) = v.id AND v.taller_id = g.taller_id
         LEFT JOIN clientes c ON v.cliente_id = c.id AND c.taller_id = g.taller_id
         ${whereSQL}`,
        params
      ),
      queryDB(
        `SELECT COALESCE(NULLIF(TRIM(g.categoria), ''), 'Administrativo y Otros') AS categoria,
                COUNT(*) AS cantidad,
                COALESCE(SUM(g.monto), 0) AS total
         FROM gastos_taller g
         LEFT JOIN servicios s ON g.servicio_id = s.id AND s.taller_id = g.taller_id
         LEFT JOIN vehiculos v ON COALESCE(g.vehiculo_id, s.vehiculo_id) = v.id AND v.taller_id = g.taller_id
         LEFT JOIN clientes c ON v.cliente_id = c.id AND c.taller_id = g.taller_id
         ${whereSQL}
         GROUP BY COALESCE(NULLIF(TRIM(g.categoria), ''), 'Administrativo y Otros')
         ORDER BY total DESC`,
        params
      )
    ]);

    const items = rows.map(r => {
      const monto = Number((Number(r.monto) || 0).toFixed(2));
      const esVinculado = Boolean(r.servicio_id || r.vehiculo_id || String(r.vehiculo_referencia || '').trim());
      return {
        ...r,
        monto,
        es_vinculado: esVinculado
      };
    });

    const agg = resumenRows[0] || {};
    const cantidadTotal = Number(agg.cantidad) || 0;
    const totalGastado = Number((Number(agg.total_gastado) || 0).toFixed(2));
    const ticketPromedio = cantidadTotal > 0 ? totalGastado / cantidadTotal : 0;

    res.json({
      items,
      truncado: cantidadTotal > items.length,
      resumen: {
        total_gastado: totalGastado,
        cantidad: cantidadTotal,
        ticket_promedio: Number(ticketPromedio.toFixed(2)),
        total_vinculados: Number((Number(agg.total_vinculados) || 0).toFixed(2)),
        cantidad_vinculados: Number(agg.cantidad_vinculados) || 0,
        total_generales: Number((Number(agg.total_generales) || 0).toFixed(2)),
        cantidad_generales: Number(agg.cantidad_generales) || 0
      },
      por_categoria: catRows.map(c => ({
        categoria: c.categoria,
        cantidad: Number(c.cantidad) || 0,
        total: Number((Number(c.total) || 0).toFixed(2))
      }))
    });
  } catch (err) {
    console.error('Error listando gastos del taller:', err.message);
    res.status(500).json({ error: 'Error al consultar los gastos del taller.' });
  }
});

async function validarYNormalizarGasto(body, tallerId) {
  const fechaRaw = String(body.fecha || '').trim();
  const fecha = fechaRaw ? fechaRaw : obtenerFechaLocalISO();
  if (!esFechaISOSimple(fecha)) {
    return { error: 'La fecha del gasto no es válida (usa AAAA-MM-DD).' };
  }

  const categoriaRaw = String(body.categoria || '').trim();
  const categoria = CATEGORIAS_GASTO_VALIDAS.includes(categoriaRaw)
    ? categoriaRaw
    : 'Administrativo y Otros';

  const concepto = String(body.concepto || '').trim().slice(0, 200);
  if (!concepto) {
    return { error: 'El concepto del gasto es obligatorio.' };
  }

  const motivo = String(body.motivo || '').trim().slice(0, 1200);
  if (!motivo) {
    return { error: 'Describe por qué sucedió el gasto (motivo obligatorio).' };
  }

  const monto = parseNumeroNoNegativo(body.monto, 0, 10000000);
  if (monto <= 0) {
    return { error: 'El monto del gasto debe ser mayor a $0.00.' };
  }

  const metodoRaw = String(body.metodo_pago || 'Efectivo').trim();
  const metodo_pago = METODOS_PAGO_VALIDOS.includes(metodoRaw) ? metodoRaw : 'Efectivo';

  const proveedor = String(body.proveedor || '').trim().slice(0, 150);
  const comprobante = String(body.comprobante || '').trim().slice(0, 120);
  const vehiculo_referencia = String(body.vehiculo_referencia || '').trim().slice(0, 160);
  const responsable = String(body.responsable || '').trim().slice(0, 120);

  let servicio_id = null;
  if (body.servicio_id !== undefined && body.servicio_id !== null && String(body.servicio_id).trim() !== '') {
    const parsedSrv = parseInt(body.servicio_id, 10);
    if (Number.isNaN(parsedSrv) || parsedSrv <= 0) {
      return { error: 'La orden de servicio seleccionada no es válida.' };
    }
    servicio_id = parsedSrv;
  }

  let vehiculo_id = null;
  if (body.vehiculo_id !== undefined && body.vehiculo_id !== null && String(body.vehiculo_id).trim() !== '') {
    const parsedVeh = parseInt(body.vehiculo_id, 10);
    if (Number.isNaN(parsedVeh) || parsedVeh <= 0) {
      return { error: 'El vehículo seleccionado no es válido.' };
    }
    vehiculo_id = parsedVeh;
  }

  if (servicio_id) {
    const srvRows = await queryDB('SELECT id, vehiculo_id FROM servicios WHERE id = $1 AND taller_id = $2', [
      servicio_id,
      tallerId
    ]);
    if (srvRows.length === 0) {
      return { error: `La orden de servicio #${servicio_id} no existe en tu taller.` };
    }
    if (srvRows[0].vehiculo_id) {
      const vehOrden = Number(srvRows[0].vehiculo_id);
      if (vehiculo_id && vehiculo_id !== vehOrden) {
        return { error: `El vehículo seleccionado no corresponde a la orden #${servicio_id}.` };
      }
      vehiculo_id = vehOrden;
    }
  }

  if (vehiculo_id) {
    const vehRows = await queryDB('SELECT id FROM vehiculos WHERE id = $1 AND taller_id = $2', [
      vehiculo_id,
      tallerId
    ]);
    if (vehRows.length === 0) {
      return { error: `El vehículo #${vehiculo_id} no existe en tu taller.` };
    }
  }

  return {
    data: {
      fecha,
      categoria,
      concepto,
      motivo,
      monto,
      metodo_pago,
      proveedor,
      comprobante,
      servicio_id,
      vehiculo_id,
      vehiculo_referencia,
      responsable
    }
  };
}

// Registrar nuevo gasto en el taller actual
router.post('/api/gastos', verificarToken, verificarTaller, async (req, res) => {
  try {
    const valid = await validarYNormalizarGasto(req.body || {}, req.tallerId);
    if (valid.error) {
      return res.status(400).json({ error: valid.error });
    }
    const d = valid.data;
    const esAdmin = req.usuario?.rol === 'admin';
    if (!esAdmin && CATEGORIAS_GASTO_SOLO_ADMIN.has(d.categoria)) {
      return res.status(403).json({
        error: `Solo un administrador puede registrar gastos en la categoría "${d.categoria}".`
      });
    }
    const registrado_por = req.usuario.username;

    const result = await execDB(
      `INSERT INTO gastos_taller (
         taller_id, fecha, categoria, concepto, motivo, monto, metodo_pago,
         proveedor, comprobante, servicio_id, vehiculo_id, vehiculo_referencia,
         responsable, registrado_por
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       RETURNING id`,
      [
        req.tallerId,
        d.fecha,
        d.categoria,
        d.concepto,
        d.motivo,
        d.monto,
        d.metodo_pago,
        d.proveedor,
        d.comprobante,
        d.servicio_id,
        d.vehiculo_id,
        d.vehiculo_referencia,
        d.responsable,
        registrado_por
      ]
    );

    const id = result.rows?.[0]?.id || result.insertId;
    await registrarAuditoria({
      req,
      accion: 'GASTO_CREADO',
      entidad: 'gastos',
      entidad_id: id,
      detalle: `Gasto #${id} "${d.concepto}" ($${d.monto.toFixed(2)}, ${d.categoria}).`
    });
    res.json({
      id,
      message: 'Gasto registrado correctamente.',
      gasto: { id, ...d, registrado_por }
    });
  } catch (err) {
    console.error('Error registrando gasto:', err.message);
    res.status(500).json({ error: 'No se pudo registrar el gasto.' });
  }
});

// Editar gasto existente del taller actual (solo admin)
router.put('/api/gastos/:id', verificarToken, verificarAdmin, async (req, res) => {
  const gastoId = parseInt(req.params.id, 10);
  if (Number.isNaN(gastoId) || gastoId <= 0) {
    return res.status(400).json({ error: 'ID de gasto inválido.' });
  }

  try {
    const valid = await validarYNormalizarGasto(req.body || {}, req.tallerId);
    if (valid.error) {
      return res.status(400).json({ error: valid.error });
    }
    const d = valid.data;
    const editado_por = req.usuario.username;

    const result = await execDB(
      `UPDATE gastos_taller
       SET fecha = $1, categoria = $2, concepto = $3, motivo = $4, monto = $5,
           metodo_pago = $6, proveedor = $7, comprobante = $8, servicio_id = $9,
           vehiculo_id = $10, vehiculo_referencia = $11, responsable = $12, editado_por = $13
       WHERE id = $14 AND taller_id = $15`,
      [
        d.fecha,
        d.categoria,
        d.concepto,
        d.motivo,
        d.monto,
        d.metodo_pago,
        d.proveedor,
        d.comprobante,
        d.servicio_id,
        d.vehiculo_id,
        d.vehiculo_referencia,
        d.responsable,
        editado_por,
        gastoId,
        req.tallerId
      ]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Gasto no encontrado.' });
    }

    await registrarAuditoria({
      req,
      accion: 'GASTO_EDITADO',
      entidad: 'gastos',
      entidad_id: gastoId,
      detalle: `Gasto #${gastoId} actualizado ("${d.concepto}", $${d.monto.toFixed(2)}).`
    });
    res.json({ message: 'Gasto actualizado correctamente.', gasto: { id: gastoId, ...d, editado_por } });
  } catch (err) {
    console.error('Error actualizando gasto:', err.message);
    res.status(500).json({ error: 'No se pudo actualizar el gasto.' });
  }
});

// Eliminar gasto del taller actual (solo admin)
router.delete('/api/gastos/:id', verificarToken, verificarAdmin, async (req, res) => {
  const gastoId = parseInt(req.params.id, 10);
  if (Number.isNaN(gastoId) || gastoId <= 0) {
    return res.status(400).json({ error: 'ID de gasto inválido.' });
  }

  try {
    const result = await execDB('DELETE FROM gastos_taller WHERE id = $1 AND taller_id = $2', [
      gastoId,
      req.tallerId
    ]);
    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Gasto no encontrado.' });
    }
    await registrarAuditoria({
      req,
      accion: 'GASTO_ELIMINADO',
      entidad: 'gastos',
      entidad_id: gastoId,
      detalle: `Gasto #${gastoId} eliminado.`
    });
    res.json({ message: 'Gasto eliminado correctamente.' });
  } catch (err) {
    console.error('Error eliminando gasto:', err.message);
    res.status(500).json({ error: 'No se pudo eliminar el gasto.' });
  }
});

module.exports = router;
