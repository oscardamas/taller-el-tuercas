const express = require('express');
const { queryDB, execDB, withTransaction } = require('../db');
const { verificarToken, verificarTaller, verificarAdmin, vinLimiter } = require('../middleware/auth');
const {
  extraerMapaCantidadesInventario,
  combinarMapasInventario,
  extraerPublicIdsEvidencias,
  esVinValido,
  parseEnteroNoNegativo
} = require('../utils/validators');
const { ajustarStockInventarioTx } = require('../services/inventory.service');
const { destruirEvidenciasEnLote } = require('../services/cloudinary.service');
const { registrarAuditoria } = require('../services/audit.service');

const router = express.Router();

// Decodificador automático de VIN vía API pública gratuita de NHTSA
router.get('/api/vehiculos/decodificar-vin/:vin', verificarToken, verificarTaller, vinLimiter, async (req, res) => {
  const vin = String(req.params.vin || '').trim().toUpperCase();
  if (!vin || vin.length !== 17 || !esVinValido(vin)) {
    return res.status(400).json({
      error: 'El VIN debe tener exactamente 17 caracteres alfanuméricos válidos (sin letras I, O ni Q).'
    });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    const url = `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValuesExtended/${encodeURIComponent(vin)}?format=json`;
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) {
      return res.status(502).json({ error: 'El servicio de decodificación VIN no respondió correctamente.' });
    }

    const payload = await resp.json();
    const row = Array.isArray(payload?.Results) ? payload.Results[0] : null;
    if (!row) {
      return res.status(404).json({ error: 'No se encontraron datos para ese VIN.' });
    }

    const marca = String(row.Make || '').trim();
    const modelo = String(row.Model || '').trim();
    const anioNum = parseInt(row.ModelYear, 10);
    const anio = !Number.isNaN(anioNum) && anioNum >= 1900 && anioNum <= 2100 ? anioNum : null;

    const motorPartes = [];
    const dispL = String(row.DisplacementL || '').trim();
    const cyls = String(row.EngineCylinders || '').trim();
    const fuel = String(row.FuelTypePrimary || '').trim();
    const dispNum = parseFloat(dispL);
    if (dispL && Number.isFinite(dispNum) && dispNum > 0) motorPartes.push(`${dispNum.toFixed(1)}L`);
    if (cyls) motorPartes.push(`${cyls} Cil.`);
    if (fuel) motorPartes.push(fuel);
    const motor = motorPartes.join(' · ').slice(0, 100);

    if (!marca && !modelo && !anio) {
      return res.status(404).json({ error: 'No se pudo identificar marca/modelo para ese VIN. Verifica los 17 caracteres.' });
    }

    res.json({
      vin,
      marca: marca.slice(0, 100),
      modelo: modelo.slice(0, 100),
      anio,
      motor,
      combustible: fuel.slice(0, 60),
      tipo_vehiculo: String(row.VehicleType || '').trim().slice(0, 80)
    });
  } catch (err) {
    if (err.name === 'AbortError') {
      return res.status(504).json({ error: 'Tiempo de espera agotado al consultar el decodificador VIN.' });
    }
    console.error('Error decodificando VIN:', err.message);
    res.status(502).json({ error: 'No se pudo conectar con el servicio de decodificación VIN.' });
  } finally {
    clearTimeout(timeout);
  }
});

router.post('/api/vehiculos', verificarToken, verificarTaller, async (req, res) => {
  const cliente_id = parseInt(req.body.cliente_id, 10);
  const marca = String(req.body.marca || '').trim().slice(0, 100);
  const modelo = String(req.body.modelo || '').trim().slice(0, 100);
  const anio = parseInt(req.body.anio, 10);
  const placas = String(req.body.placas || '').trim().toUpperCase().slice(0, 50);
  const kilometraje = parseEnteroNoNegativo(req.body.kilometraje, 0);
  const vin = String(req.body.vin || '').trim().toUpperCase().slice(0, 25);
  const motor = String(req.body.motor || '').trim().slice(0, 100);

  if (Number.isNaN(cliente_id) || !marca || !modelo || Number.isNaN(anio) || !placas) {
    return res.status(400).json({ error: 'Todos los campos marcados con * son obligatorios.' });
  }
  if (anio < 1900 || anio > 2100) {
    return res.status(400).json({ error: 'El año del vehículo debe estar entre 1900 y 2100.' });
  }
  if (vin && !esVinValido(vin)) {
    return res.status(400).json({ error: 'El VIN debe tener 17 caracteres alfanuméricos válidos (sin I, O ni Q) o dejarse vacío.' });
  }

  try {
    const clienteRows = await queryDB('SELECT id FROM clientes WHERE id = $1 AND taller_id = $2', [
      cliente_id,
      req.tallerId
    ]);
    if (clienteRows.length === 0) {
      return res.status(404).json({ error: 'El cliente seleccionado no existe en tu taller.' });
    }

    const dupPlaca = await queryDB(
      'SELECT id FROM vehiculos WHERE taller_id = $1 AND UPPER(placas) = UPPER($2) LIMIT 1',
      [req.tallerId, placas]
    );
    if (dupPlaca.length > 0) {
      return res.status(400).json({ error: 'Esas placas ya están registradas en tu taller.' });
    }

    const rows = await queryDB(
      'INSERT INTO vehiculos (taller_id, cliente_id, marca, modelo, anio, placas, kilometraje, vin, motor) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
      [req.tallerId, cliente_id, marca, modelo, anio, placas, kilometraje, vin, motor]
    );
    res.json({ id: rows[0]?.id, message: 'Vehículo registrado.' });
  } catch (err) {
    console.error('Error registrando vehículo:', err.message);
    if (err.message.toLowerCase().includes('unique')) {
      return res.status(400).json({ error: 'Esas placas ya están registradas en tu taller.' });
    }
    res.status(500).json({ error: 'Error al registrar el vehículo.' });
  }
});

router.put('/api/vehiculos/:id', verificarToken, verificarTaller, async (req, res) => {
  const vehId = parseInt(req.params.id, 10);
  const marca = String(req.body.marca || '').trim().slice(0, 100);
  const modelo = String(req.body.modelo || '').trim().slice(0, 100);
  const anio = parseInt(req.body.anio, 10);
  const placas = String(req.body.placas || '').trim().toUpperCase().slice(0, 50);
  const kilometraje = parseEnteroNoNegativo(req.body.kilometraje, 0);
  const vin = String(req.body.vin || '').trim().toUpperCase().slice(0, 25);
  const motor = String(req.body.motor || '').trim().slice(0, 100);

  if (Number.isNaN(vehId) || !marca || !modelo || Number.isNaN(anio) || !placas) {
    return res.status(400).json({ error: 'Datos del vehículo inválidos.' });
  }
  if (anio < 1900 || anio > 2100) {
    return res.status(400).json({ error: 'El año del vehículo debe estar entre 1900 y 2100.' });
  }
  if (vin && !esVinValido(vin)) {
    return res.status(400).json({ error: 'El VIN debe tener 17 caracteres alfanuméricos válidos (sin I, O ni Q) o dejarse vacío.' });
  }

  try {
    const dupPlaca = await queryDB(
      'SELECT id FROM vehiculos WHERE taller_id = $1 AND UPPER(placas) = UPPER($2) AND id != $3 LIMIT 1',
      [req.tallerId, placas, vehId]
    );
    if (dupPlaca.length > 0) {
      return res.status(400).json({ error: 'Esas placas ya están registradas en otro vehículo de tu taller.' });
    }

    const result = await execDB(
      'UPDATE vehiculos SET marca = $1, modelo = $2, anio = $3, placas = $4, kilometraje = $5, vin = $6, motor = $7 WHERE id = $8 AND taller_id = $9',
      [marca, modelo, anio, placas, kilometraje, vin, motor, vehId, req.tallerId]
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

// Eliminar vehículo (solo admin del taller, con devolución transaccional de stock y limpieza de evidencias)
router.delete('/api/vehiculos/:id', verificarToken, verificarAdmin, async (req, res) => {
  const vehId = parseInt(req.params.id, 10);
  if (Number.isNaN(vehId)) {
    return res.status(400).json({ error: 'ID de vehículo inválido.' });
  }

  try {
    const { publicIdsLimpiar, placas } = await withTransaction(async (tx) => {
      const vehRows = await tx.query('SELECT id, placas FROM vehiculos WHERE id = $1 AND taller_id = $2', [
        vehId,
        req.tallerId
      ]);
      if (vehRows.length === 0) {
        const err = new Error('Vehículo no encontrado.');
        err.statusCode = 404;
        throw err;
      }

      const servicios = await tx.query(
        'SELECT id, refacciones, evidencias, stock_descontado FROM servicios WHERE vehiculo_id = $1 AND taller_id = $2',
        [vehId, req.tallerId]
      );

      const mapasDevolver = [];
      const publicIds = [];
      for (const s of servicios) {
        if (Number(s.stock_descontado) === 1) {
          mapasDevolver.push(extraerMapaCantidadesInventario(s.refacciones));
        }
        publicIds.push(...extraerPublicIdsEvidencias(s.evidencias, req.tallerId));
      }

      const mapaTotal = combinarMapasInventario(mapasDevolver);
      if (mapaTotal.size > 0) {
        await ajustarStockInventarioTx(tx, mapaTotal, new Map(), req.tallerId);
      }

      await tx.exec('DELETE FROM vehiculos WHERE id = $1 AND taller_id = $2', [vehId, req.tallerId]);
      return { publicIdsLimpiar: publicIds, placas: vehRows[0].placas };
    });

    destruirEvidenciasEnLote(publicIdsLimpiar, req.tallerId).catch(() => {});
    await registrarAuditoria({
      req,
      accion: 'VEHICULO_ELIMINADO',
      entidad: 'vehiculos',
      entidad_id: vehId,
      detalle: `Vehículo #${vehId} (${placas}) eliminado junto con su historial.`
    });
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
