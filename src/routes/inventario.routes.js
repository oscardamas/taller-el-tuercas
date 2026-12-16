const express = require('express');
const { queryDB, execDB, withTransaction } = require('../db');
const { verificarToken, verificarTaller, verificarAdmin } = require('../middleware/auth');
const { parseEnteroNoNegativo, parseNumeroNoNegativo } = require('../utils/validators');
const { registrarAuditoria } = require('../services/audit.service');

const router = express.Router();

// Lectura abierta a cualquier sesión activa del taller
router.get('/api/inventario', verificarToken, verificarTaller, async (req, res) => {
  try {
    const rows = await queryDB(
      'SELECT id, codigo, nombre, categoria, precio, cantidad, stock_minimo, fecha_actualizacion FROM inventario WHERE taller_id = $1 ORDER BY nombre ASC, id DESC',
      [req.tallerId]
    );
    res.json(
      rows.map(r => ({
        ...r,
        precio: Number(r.precio) || 0,
        cantidad: Number(r.cantidad) || 0,
        stock_minimo: Number(r.stock_minimo) || 0
      }))
    );
  } catch (err) {
    console.error('Error en GET /api/inventario:', err.message);
    res.status(500).json({ error: 'Error al consultar el inventario.' });
  }
});

// Alta de producto (solo admin del taller)
router.post('/api/inventario', verificarToken, verificarAdmin, async (req, res) => {
  const codigo = String(req.body.codigo || '').trim().toUpperCase().slice(0, 60);
  const nombre = String(req.body.nombre || '').trim().slice(0, 180);
  const categoria = String(req.body.categoria || 'General').trim().slice(0, 80) || 'General';
  const precio = Math.max(0, Number((parseFloat(req.body.precio) || 0).toFixed(2)));
  const cantidad = parseEnteroNoNegativo(req.body.cantidad, 0);
  const stock_minimo = parseEnteroNoNegativo(req.body.stock_minimo, 3);

  if (!nombre) {
    return res.status(400).json({ error: 'El nombre del producto es obligatorio.' });
  }

  try {
    if (codigo) {
      const dup = await queryDB(
        'SELECT id FROM inventario WHERE taller_id = $1 AND LOWER(codigo) = LOWER($2) LIMIT 1',
        [req.tallerId, codigo]
      );
      if (dup.length > 0) {
        return res.status(400).json({ error: `Ya existe un producto con el código "${codigo}".` });
      }
    }

    const rows = await queryDB(
      `INSERT INTO inventario (taller_id, codigo, nombre, categoria, precio, cantidad, stock_minimo)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [req.tallerId, codigo, nombre, categoria, precio, cantidad, stock_minimo]
    );
    await registrarAuditoria({
      req,
      accion: 'INVENTARIO_ALTA',
      entidad: 'inventario',
      entidad_id: rows[0]?.id,
      detalle: `Alta "${nombre}" (cant: ${cantidad}, precio: $${precio.toFixed(2)}).`
    });
    res.json({ id: rows[0]?.id, message: 'Producto agregado al inventario.' });
  } catch (err) {
    console.error('Error en POST /api/inventario:', err.message);
    res.status(500).json({ error: 'Error al guardar el producto en inventario.' });
  }
});

// Edición de producto (solo admin del taller)
router.put('/api/inventario/:id', verificarToken, verificarAdmin, async (req, res) => {
  const prodId = parseInt(req.params.id, 10);
  const codigo = String(req.body.codigo || '').trim().toUpperCase().slice(0, 60);
  const nombre = String(req.body.nombre || '').trim().slice(0, 180);
  const categoria = String(req.body.categoria || 'General').trim().slice(0, 80) || 'General';
  const precio = parseNumeroNoNegativo(req.body.precio, 0);
  const cantidad = parseEnteroNoNegativo(req.body.cantidad, 0);
  const stock_minimo = parseEnteroNoNegativo(req.body.stock_minimo, 3);

  if (Number.isNaN(prodId) || !nombre) {
    return res.status(400).json({ error: 'Datos del producto inválidos.' });
  }

  try {
    await withTransaction(async (tx) => {
      const selSql = tx.usePostgres
        ? 'SELECT id FROM inventario WHERE id = $1 AND taller_id = $2 FOR UPDATE'
        : 'SELECT id FROM inventario WHERE id = $1 AND taller_id = $2';
      const existe = await tx.query(selSql, [prodId, req.tallerId]);
      if (existe.length === 0) {
        const err = new Error('Producto no encontrado.');
        err.statusCode = 404;
        throw err;
      }
      if (codigo) {
        const dup = await tx.query(
          'SELECT id FROM inventario WHERE taller_id = $1 AND LOWER(codigo) = LOWER($2) AND id != $3 LIMIT 1',
          [req.tallerId, codigo, prodId]
        );
        if (dup.length > 0) {
          const err = new Error(`El código "${codigo}" ya pertenece a otro producto.`);
          err.statusCode = 400;
          throw err;
        }
      }

      await tx.exec(
        `UPDATE inventario
         SET codigo = $1, nombre = $2, categoria = $3, precio = $4, cantidad = $5,
             stock_minimo = $6, fecha_actualizacion = CURRENT_TIMESTAMP
         WHERE id = $7 AND taller_id = $8`,
        [codigo, nombre, categoria, precio, cantidad, stock_minimo, prodId, req.tallerId]
      );
    });
    await registrarAuditoria({
      req,
      accion: 'INVENTARIO_EDITADO',
      entidad: 'inventario',
      entidad_id: prodId,
      detalle: `Producto #${prodId} ("${nombre}", cant: ${cantidad}, precio: $${precio.toFixed(2)}) editado.`
    });
    res.json({ message: 'Producto actualizado correctamente.' });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.message });
    console.error('Error en PUT /api/inventario/:id:', err.message);
    res.status(500).json({ error: 'Error al actualizar el producto.' });
  }
});

// Ajuste atómico de stock relativo (+/- delta, solo admin del taller)
router.patch('/api/inventario/:id/stock', verificarToken, verificarAdmin, async (req, res) => {
  const prodId = parseInt(req.params.id, 10);
  const delta = parseInt(req.body.delta, 10);

  if (Number.isNaN(prodId) || Number.isNaN(delta) || delta === 0 || Math.abs(delta) > 10000) {
    return res.status(400).json({ error: 'Parámetros de ajuste de stock inválidos.' });
  }

  try {
    const prod = await withTransaction(async (tx) => {
      const upd = await tx.exec(
        `UPDATE inventario
         SET cantidad = CASE WHEN cantidad + $1 < 0 THEN 0 ELSE cantidad + $1 END,
             fecha_actualizacion = CURRENT_TIMESTAMP
         WHERE id = $2 AND taller_id = $3`,
        [delta, prodId, req.tallerId]
      );
      if (upd.rowCount === 0) {
        const err = new Error('Producto no encontrado.');
        err.statusCode = 404;
        throw err;
      }
      const rows = await tx.query(
        'SELECT id, nombre, cantidad FROM inventario WHERE id = $1 AND taller_id = $2',
        [prodId, req.tallerId]
      );
      return rows[0];
    });
    await registrarAuditoria({
      req,
      accion: 'INVENTARIO_STOCK',
      entidad: 'inventario',
      entidad_id: prodId,
      detalle: `Stock producto #${prodId} ("${prod?.nombre}") delta ${delta > 0 ? '+' : ''}${delta} -> ${prod?.cantidad}.`
    });
    res.json({
      id: prodId,
      cantidad: Number(prod?.cantidad) || 0,
      message: 'Existencia actualizada.'
    });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.message });
    console.error('Error en PATCH /api/inventario/:id/stock:', err.message);
    res.status(500).json({ error: 'Error al ajustar el stock del producto.' });
  }
});

// Eliminación de producto (solo admin del taller)
router.delete('/api/inventario/:id', verificarToken, verificarAdmin, async (req, res) => {
  const prodId = parseInt(req.params.id, 10);
  if (Number.isNaN(prodId)) {
    return res.status(400).json({ error: 'ID de producto inválido.' });
  }

  try {
    const existe = await queryDB(
      'SELECT id, nombre FROM inventario WHERE id = $1 AND taller_id = $2',
      [prodId, req.tallerId]
    );
    if (existe.length === 0) {
      return res.status(404).json({ error: 'Producto no encontrado.' });
    }
    await execDB('DELETE FROM inventario WHERE id = $1 AND taller_id = $2', [prodId, req.tallerId]);
    await registrarAuditoria({
      req,
      accion: 'INVENTARIO_ELIMINADO',
      entidad: 'inventario',
      entidad_id: prodId,
      detalle: `Producto #${prodId} ("${existe[0].nombre}") eliminado.`
    });
    res.json({ message: 'Producto eliminado del inventario.' });
  } catch (err) {
    console.error('Error en DELETE /api/inventario/:id:', err.message);
    res.status(500).json({ error: 'Error al eliminar el producto.' });
  }
});

module.exports = router;
