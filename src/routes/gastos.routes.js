const express = require('express');
const { METODOS_PAGO_VALIDOS, CATEGORIAS_GASTO_VALIDAS } = require('../config/env');
const { queryDB, execDB } = require('../db');
const { verificarToken, verificarAdmin } = require('../middleware/auth');
const {
  obtenerFechaLocalISO,
  esFechaISOSimple,
  parseNumeroNoNegativo,
  escaparLike
} = require('../utils/validators');

const router = express.Router();

// Catálogo ligero de órdenes recientes y vehículos para vincular gastos en 1 clic
router.get('/api/gastos/referencias', verificarToken, async (req, res) => {
  try {
    const [ordenes, vehiculos] = await Promise.all([
      queryDB(
        `SELECT s.id AS servicio_id, s.fecha, s.estado, s.diagnostico,
                v.id AS vehiculo_id, v.marca, v.modelo, v.anio, v.placas,
                c.id AS cliente_id, c.nombre AS cliente_nombre
         FROM servicios s
         JOIN vehiculos v ON s.vehiculo_id = v.id
         JOIN clientes c ON v.cliente_id = c.id
         ORDER BY s.id DESC
         LIMIT 120`
      ),
      queryDB(
        `SELECT v.id AS vehiculo_id, v.marca, v.modelo, v.anio, v.placas,
                c.id AS cliente_id, c.nombre AS cliente_nombre
         FROM vehiculos v
         JOIN clientes c ON v.cliente_id = c.id
         ORDER BY v.id DESC
         LIMIT 200`
      )
    ]);

    res.json({
      categorias: CATEGORIAS_GASTO_VALIDAS,
      metodos_pago: METODOS_PAGO_VALIDOS,
      ordenes,
      vehiculos
    });
  } catch (err) {
    console.error('Error cargando referencias de gastos:', err.message);
    res.status(500).json({ error: 'Error al cargar órdenes y vehículos de referencia.' });
  }
});

// Listado de gastos del taller con filtros por fecha, categoría, método, tipo y búsqueda
router.get('/api/gastos', verificarToken, async (req, res) => {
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

  const condiciones = [];
  const params = [];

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

  const whereSQL = condiciones.length > 0 ? `WHERE ${condiciones.join(' AND ')}` : '';

  try {
    const rows = await queryDB(
      `SELECT g.id, g.fecha, g.categoria, g.concepto, g.motivo, g.monto, g.metodo_pago,
              g.proveedor, g.comprobante, g.servicio_id, g.vehiculo_id, g.vehiculo_referencia,
              g.responsable, g.registrado_por, g.editado_por, g.fecha_registro,
              s.estado AS servicio_estado, s.diagnostico AS servicio_diagnostico,
              v.marca AS vehiculo_marca, v.modelo AS vehiculo_modelo, v.anio AS vehiculo_anio, v.placas AS vehiculo_placas,
              c.id AS cliente_id, c.nombre AS cliente_nombre
       FROM gastos_taller g
       LEFT JOIN servicios s ON g.servicio_id = s.id
       LEFT JOIN vehiculos v ON COALESCE(g.vehiculo_id, s.vehiculo_id) = v.id
       LEFT JOIN clientes c ON v.cliente_id = c.id
       ${whereSQL}
       ORDER BY g.fecha DESC, g.id DESC
       LIMIT 1000`,
      params
    );

    let totalGastado = 0;
    let totalVinculados = 0;
    let cantidadVinculados = 0;
    let totalGenerales = 0;
    let cantidadGenerales = 0;
    const porCategoriaMap = {};

    const items = rows.map(r => {
      const monto = Number((Number(r.monto) || 0).toFixed(2));
      const esVinculado = Boolean(r.servicio_id || r.vehiculo_id || String(r.vehiculo_referencia || '').trim());
      totalGastado += monto;
      if (esVinculado) {
        totalVinculados += monto;
        cantidadVinculados += 1;
      } else {
        totalGenerales += monto;
        cantidadGenerales += 1;
      }

      const cat = r.categoria || 'Administrativo y Otros';
      if (!porCategoriaMap[cat]) {
        porCategoriaMap[cat] = { categoria: cat, cantidad: 0, total: 0 };
      }
      porCategoriaMap[cat].cantidad += 1;
      porCategoriaMap[cat].total += monto;

      return {
        ...r,
        monto,
        es_vinculado: esVinculado
      };
    });

    const cantidad = items.length;
    const ticketPromedio = cantidad > 0 ? totalGastado / cantidad : 0;

    res.json({
      items,
      resumen: {
        total_gastado: Number(totalGastado.toFixed(2)),
        cantidad,
        ticket_promedio: Number(ticketPromedio.toFixed(2)),
        total_vinculados: Number(totalVinculados.toFixed(2)),
        cantidad_vinculados: cantidadVinculados,
        total_generales: Number(totalGenerales.toFixed(2)),
        cantidad_generales: cantidadGenerales
      },
      por_categoria: Object.values(porCategoriaMap)
        .sort((a, b) => b.total - a.total)
        .map(c => ({ ...c, total: Number(c.total.toFixed(2)) }))
    });
  } catch (err) {
    console.error('Error listando gastos del taller:', err.message);
    res.status(500).json({ error: 'Error al consultar los gastos del taller.' });
  }
});

async function validarYNormalizarGasto(body) {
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
    const srvRows = await queryDB('SELECT id, vehiculo_id FROM servicios WHERE id = $1', [servicio_id]);
    if (srvRows.length === 0) {
      return { error: `La orden de servicio #${servicio_id} no existe.` };
    }
    if (!vehiculo_id && srvRows[0].vehiculo_id) {
      vehiculo_id = Number(srvRows[0].vehiculo_id);
    }
  }

  if (vehiculo_id) {
    const vehRows = await queryDB('SELECT id FROM vehiculos WHERE id = $1', [vehiculo_id]);
    if (vehRows.length === 0) {
      return { error: `El vehículo #${vehiculo_id} no existe.` };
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

// Registrar nuevo gasto (admin y empleado con auditoría automática)
router.post('/api/gastos', verificarToken, async (req, res) => {
  try {
    const valid = await validarYNormalizarGasto(req.body || {});
    if (valid.error) {
      return res.status(400).json({ error: valid.error });
    }
    const d = valid.data;
    const registrado_por = req.usuario.username;

    const result = await execDB(
      `INSERT INTO gastos_taller (
         fecha, categoria, concepto, motivo, monto, metodo_pago,
         proveedor, comprobante, servicio_id, vehiculo_id, vehiculo_referencia,
         responsable, registrado_por
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING id`,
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
        registrado_por
      ]
    );

    const id = result.rows?.[0]?.id || result.insertId;
    console.log(`[AUDIT] Gasto #${id} "${d.concepto}" ($${d.monto.toFixed(2)}, ${d.categoria}) registrado por ${registrado_por}.`);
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

// Editar gasto existente (solo admin)
router.put('/api/gastos/:id', verificarToken, verificarAdmin, async (req, res) => {
  const gastoId = parseInt(req.params.id, 10);
  if (Number.isNaN(gastoId) || gastoId <= 0) {
    return res.status(400).json({ error: 'ID de gasto inválido.' });
  }

  try {
    const valid = await validarYNormalizarGasto(req.body || {});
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
       WHERE id = $14`,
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
        gastoId
      ]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Gasto no encontrado.' });
    }

    console.log(`[AUDIT] Gasto #${gastoId} actualizado ($${d.monto.toFixed(2)}) por ${editado_por}.`);
    res.json({ message: 'Gasto actualizado correctamente.', gasto: { id: gastoId, ...d, editado_por } });
  } catch (err) {
    console.error('Error actualizando gasto:', err.message);
    res.status(500).json({ error: 'No se pudo actualizar el gasto.' });
  }
});

// Eliminar gasto (solo admin)
router.delete('/api/gastos/:id', verificarToken, verificarAdmin, async (req, res) => {
  const gastoId = parseInt(req.params.id, 10);
  if (Number.isNaN(gastoId) || gastoId <= 0) {
    return res.status(400).json({ error: 'ID de gasto inválido.' });
  }

  try {
    const result = await execDB('DELETE FROM gastos_taller WHERE id = $1', [gastoId]);
    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Gasto no encontrado.' });
    }
    console.log(`[AUDIT] Gasto #${gastoId} eliminado por ${req.usuario.username}.`);
    res.json({ message: 'Gasto eliminado correctamente.' });
  } catch (err) {
    console.error('Error eliminando gasto:', err.message);
    res.status(500).json({ error: 'No se pudo eliminar el gasto.' });
  }
});

module.exports = router;
