const express = require('express');
const { queryDB, execDB, withTransaction } = require('../db');
const { verificarToken, verificarAdmin } = require('../middleware/auth');
const {
  extraerMapaCantidadesInventario,
  combinarMapasInventario,
  extraerPublicIdsEvidencias,
  parseEnteroNoNegativo
} = require('../utils/validators');
const { ajustarStockInventarioTx } = require('../services/inventory.service');
const { destruirEvidenciasEnLote } = require('../services/cloudinary.service');

const router = express.Router();

router.post('/api/vehiculos', verificarToken, async (req, res) => {
  const cliente_id = parseInt(req.body.cliente_id, 10);
  const marca = String(req.body.marca || '').trim().slice(0, 100);
  const modelo = String(req.body.modelo || '').trim().slice(0, 100);
  const anio = parseInt(req.body.anio, 10);
  const placas = String(req.body.placas || '').trim().toUpperCase().slice(0, 50);
  const kilometraje = parseEnteroNoNegativo(req.body.kilometraje, 0);

  if (Number.isNaN(cliente_id) || !marca || !modelo || Number.isNaN(anio) || !placas) {
    return res.status(400).json({ error: 'Todos los campos marcados con * son obligatorios.' });
  }
  if (anio < 1900 || anio > 2100) {
    return res.status(400).json({ error: 'El año del vehículo debe estar entre 1900 y 2100.' });
  }

  try {
    const clienteRows = await queryDB('SELECT id FROM clientes WHERE id = $1', [cliente_id]);
    if (clienteRows.length === 0) {
      return res.status(404).json({ error: 'El cliente seleccionado no existe.' });
    }

    const rows = await queryDB(
      'INSERT INTO vehiculos (cliente_id, marca, modelo, anio, placas, kilometraje) VALUES ($1, $2, $3, $4, $5, $6)',
      [cliente_id, marca, modelo, anio, placas, kilometraje]
    );
    res.json({ id: rows[0]?.id, message: 'Vehículo registrado.' });
  } catch (err) {
    console.error('Error registrando vehículo:', err.message);
    if (err.message.toLowerCase().includes('unique')) {
      return res.status(400).json({ error: 'Esas placas ya están registradas en el sistema.' });
    }
    res.status(500).json({ error: 'Error al registrar el vehículo.' });
  }
});

router.put('/api/vehiculos/:id', verificarToken, async (req, res) => {
  const vehId = parseInt(req.params.id, 10);
  const marca = String(req.body.marca || '').trim().slice(0, 100);
  const modelo = String(req.body.modelo || '').trim().slice(0, 100);
  const anio = parseInt(req.body.anio, 10);
  const placas = String(req.body.placas || '').trim().toUpperCase().slice(0, 50);
  const kilometraje = parseEnteroNoNegativo(req.body.kilometraje, 0);

  if (Number.isNaN(vehId) || !marca || !modelo || Number.isNaN(anio) || !placas) {
    return res.status(400).json({ error: 'Datos del vehículo inválidos.' });
  }
  if (anio < 1900 || anio > 2100) {
    return res.status(400).json({ error: 'El año del vehículo debe estar entre 1900 y 2100.' });
  }

  try {
    const result = await execDB(
      'UPDATE vehiculos SET marca = $1, modelo = $2, anio = $3, placas = $4, kilometraje = $5 WHERE id = $6',
      [marca, modelo, anio, placas, kilometraje, vehId]
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Vehículo no encontrado.' });
    }
    res.json({ message: 'Vehículo actualizado.' });
  } catch (err) {
    console.error('Error actualizando vehículo:', err.message);
    if (err.message.toLowerCase().includes('unique')) {
      return res.status(400).json({ error: 'Esas placas ya están registradas en otro vehículo.' });
    }
    res.status(500).json({ error: 'Error al actualizar el vehículo.' });
  }
});

// Eliminar vehículo (solo admin, con devolución transaccional de stock y limpieza de evidencias)
router.delete('/api/vehiculos/:id', verificarToken, verificarAdmin, async (req, res) => {
  const vehId = parseInt(req.params.id, 10);
  if (Number.isNaN(vehId)) {
    return res.status(400).json({ error: 'ID de vehículo inválido.' });
  }

  try {
    const { publicIdsLimpiar, placas } = await withTransaction(async (tx) => {
      const vehRows = await tx.query('SELECT id, placas FROM vehiculos WHERE id = $1', [vehId]);
      if (vehRows.length === 0) {
        const err = new Error('Vehículo no encontrado.');
        err.statusCode = 404;
        throw err;
      }

      const servicios = await tx.query(
        'SELECT id, refacciones, evidencias, stock_descontado FROM servicios WHERE vehiculo_id = $1',
        [vehId]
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

      await tx.exec('DELETE FROM vehiculos WHERE id = $1', [vehId]);
      return { publicIdsLimpiar: publicIds, placas: vehRows[0].placas };
    });

    destruirEvidenciasEnLote(publicIdsLimpiar).catch(() => {});
    console.log(`[AUDIT] Vehículo #${vehId} (${placas}) eliminado por ${req.usuario.username}.`);
    res.json({ message: 'Vehículo y su historial eliminados correctamente.' });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Error eliminando vehículo:', err.message);
    res.status(500).json({ error: 'Error al eliminar el vehículo.' });
  }
});

module.exports = router;
