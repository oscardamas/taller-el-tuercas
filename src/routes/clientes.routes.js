const express = require('express');
const { usePostgres, queryDB, execDB, withTransaction } = require('../db');
const { verificarToken, verificarAdmin } = require('../middleware/auth');
const {
  extraerMapaCantidadesInventario,
  combinarMapasInventario,
  extraerPublicIdsEvidencias
} = require('../utils/validators');
const { ajustarStockInventarioTx } = require('../services/inventory.service');
const { destruirEvidenciasEnLote } = require('../services/cloudinary.service');

const router = express.Router();

// Buscador omnicanal (teléfono, nombre, email, placas, marca/modelo)
router.get('/api/clientes/buscar', verificarToken, async (req, res) => {
  const termino = String(req.query.q || req.query.telefono || '').trim().replace(/[%_]/g, '');
  if (!termino) {
    return res.status(400).json({ error: 'Ingresa un teléfono, nombre, placas o modelo para buscar.' });
  }

  const patron = `%${termino}%`;

  try {
    const clientes = await queryDB(
      `SELECT DISTINCT c.id, c.nombre, c.telefono, c.email, c.notas, c.fecha_registro
       FROM clientes c
       LEFT JOIN vehiculos v ON v.cliente_id = c.id
       WHERE LOWER(COALESCE(c.telefono, '')) LIKE LOWER($1)
          OR LOWER(COALESCE(c.nombre, '')) LIKE LOWER($1)
          OR LOWER(COALESCE(c.email, '')) LIKE LOWER($1)
          OR LOWER(COALESCE(v.placas, '')) LIKE LOWER($1)
          OR LOWER(COALESCE(v.marca, '') || ' ' || COALESCE(v.modelo, '')) LIKE LOWER($1)
       ORDER BY c.id DESC
       LIMIT 25`,
      [patron]
    );

    if (clientes.length === 0) {
      return res.json([]);
    }

    const clienteIds = clientes.map(c => Number(c.id));
    let vehiculos = [];
    if (usePostgres) {
      vehiculos = await queryDB(
        'SELECT id, cliente_id, marca, modelo, anio, placas, kilometraje FROM vehiculos WHERE cliente_id = ANY($1::int[]) ORDER BY id DESC',
        [clienteIds]
      );
    } else {
      const placeholders = clienteIds.map(() => '?').join(',');
      vehiculos = await queryDB(
        `SELECT id, cliente_id, marca, modelo, anio, placas, kilometraje FROM vehiculos WHERE cliente_id IN (${placeholders}) ORDER BY id DESC`,
        clienteIds
      );
    }

    const resultados = clientes.map(c => ({
      ...c,
      vehiculos: vehiculos.filter(v => Number(v.cliente_id) === Number(c.id))
    }));

    res.json(resultados);
  } catch (err) {
    console.error('Error en búsqueda omnicanal:', err.message);
    res.status(500).json({ error: 'Error al buscar clientes y vehículos.' });
  }
});

router.get('/api/clientes/:id/completo', verificarToken, async (req, res) => {
  const clienteId = parseInt(req.params.id, 10);
  if (Number.isNaN(clienteId)) return res.status(400).json({ error: 'ID de cliente inválido.' });

  try {
    const clientes = await queryDB('SELECT * FROM clientes WHERE id = $1', [clienteId]);
    if (clientes.length === 0) return res.status(404).json({ error: 'Cliente no encontrado.' });
    const cliente = clientes[0];

    const vehiculos = await queryDB('SELECT * FROM vehiculos WHERE cliente_id = $1 ORDER BY id DESC', [clienteId]);
    if (vehiculos.length === 0) return res.json({ ...cliente, vehiculos: [] });

    const vehiculoIds = vehiculos.map(v => Number(v.id));
    let servicios = [];
    if (usePostgres) {
      servicios = await queryDB(
        'SELECT * FROM servicios WHERE vehiculo_id = ANY($1::int[]) ORDER BY fecha DESC, id DESC',
        [vehiculoIds]
      );
    } else {
      const placeholders = vehiculoIds.map(() => '?').join(',');
      servicios = await queryDB(
        `SELECT * FROM servicios WHERE vehiculo_id IN (${placeholders}) ORDER BY fecha DESC, id DESC`,
        vehiculoIds
      );
    }

    const vehiculosConServicios = vehiculos.map(v => ({
      ...v,
      servicios: servicios.filter(s => Number(s.vehiculo_id) === Number(v.id))
    }));
    res.json({ ...cliente, vehiculos: vehiculosConServicios });
  } catch (err) {
    console.error('Error en expediente:', err.message);
    res.status(500).json({ error: 'Error al cargar el expediente del cliente.' });
  }
});

router.post('/api/clientes', verificarToken, async (req, res) => {
  const nombre = String(req.body.nombre || '').trim().slice(0, 255);
  const telefono = String(req.body.telefono || '').trim().slice(0, 50);
  const email = String(req.body.email || '').trim().slice(0, 255);
  const notas = String(req.body.notas || '').trim().slice(0, 1000);

  if (!nombre || !telefono) {
    return res.status(400).json({ error: 'El nombre y el teléfono son obligatorios.' });
  }

  try {
    const rows = await queryDB(
      'INSERT INTO clientes (nombre, telefono, email, notas) VALUES ($1, $2, $3, $4)',
      [nombre, telefono, email, notas]
    );
    res.json({ id: rows[0]?.id, message: 'Cliente registrado.' });
  } catch (err) {
    console.error('Error creando cliente:', err.message);
    if (err.message.toLowerCase().includes('unique')) {
      return res.status(400).json({ error: 'Ese número de teléfono ya está registrado.' });
    }
    res.status(500).json({ error: 'Error al registrar el cliente.' });
  }
});

router.put('/api/clientes/:id', verificarToken, async (req, res) => {
  const clienteId = parseInt(req.params.id, 10);
  const nombre = String(req.body.nombre || '').trim().slice(0, 255);
  const telefono = String(req.body.telefono || '').trim().slice(0, 50);
  const email = String(req.body.email || '').trim().slice(0, 255);
  const notas = String(req.body.notas || '').trim().slice(0, 1000);

  if (Number.isNaN(clienteId) || !nombre || !telefono) {
    return res.status(400).json({ error: 'Datos del cliente incompletos o inválidos.' });
  }

  try {
    const result = await execDB(
      'UPDATE clientes SET nombre = $1, telefono = $2, email = $3, notas = $4 WHERE id = $5',
      [nombre, telefono, email, notas, clienteId]
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Cliente no encontrado.' });
    }
    res.json({ message: 'Cliente actualizado.' });
  } catch (err) {
    console.error('Error actualizando cliente:', err.message);
    if (err.message.toLowerCase().includes('unique')) {
      return res.status(400).json({ error: 'Ese número de teléfono ya pertenece a otro cliente.' });
    }
    res.status(500).json({ error: 'Error al actualizar el cliente.' });
  }
});

// Eliminar cliente (solo admin, con devolución transaccional de stock y limpieza de evidencias)
router.delete('/api/clientes/:id', verificarToken, verificarAdmin, async (req, res) => {
  const clienteId = parseInt(req.params.id, 10);
  if (Number.isNaN(clienteId)) {
    return res.status(400).json({ error: 'ID de cliente inválido.' });
  }

  try {
    const { publicIdsLimpiar, nombreEliminado } = await withTransaction(async (tx) => {
      const clientes = await tx.query('SELECT id, nombre FROM clientes WHERE id = $1', [clienteId]);
      if (clientes.length === 0) {
        const err = new Error('Cliente no encontrado.');
        err.statusCode = 404;
        throw err;
      }

      const servicios = await tx.query(
        `SELECT s.id, s.refacciones, s.evidencias, s.stock_descontado
         FROM servicios s
         JOIN vehiculos v ON s.vehiculo_id = v.id
         WHERE v.cliente_id = $1`,
        [clienteId]
      );

      const mapasDevolver = [];
      const publicIds = [];
      for (const s of servicios) {
        if (Number(s.stock_descontado) === 1) {
          mapasDevolver.push(extraerMapaCantidadesInventario(s.refacciones));
        }
        publicIds.push(...extraerPublicIdsEvidencias(s.evidencias));
      }

      const mapaTotal = combinarMapasInventario(mapasDevolver);
      if (mapaTotal.size > 0) {
        await ajustarStockInventarioTx(tx, mapaTotal, new Map());
      }

      await tx.exec('DELETE FROM clientes WHERE id = $1', [clienteId]);
      return { publicIdsLimpiar: publicIds, nombreEliminado: clientes[0].nombre };
    });

    destruirEvidenciasEnLote(publicIdsLimpiar).catch(() => {});
    console.log(`[AUDIT] Cliente #${clienteId} ("${nombreEliminado}") eliminado por ${req.usuario.username}.`);
    res.json({ message: 'Cliente y sus registros asociados eliminados correctamente.' });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Error eliminando cliente:', err.message);
    res.status(500).json({ error: 'Error al eliminar el cliente.' });
  }
});

module.exports = router;
