const express = require('express');
const { queryDB, execDB } = require('../db');
const { verificarToken, verificarTaller, verificarAdmin } = require('../middleware/auth');
const {
  sanitizarRefaccionesLista,
  calcularCostoPiezasDesdeRefacciones,
  parseEnteroNoNegativo,
  parseNumeroNoNegativo
} = require('../utils/validators');
const { registrarAuditoria } = require('../services/audit.service');

const router = express.Router();

// Consulta de paquetes reutilizables del taller actual
router.get('/api/paquetes', verificarToken, verificarTaller, async (req, res) => {
  try {
    const rows = await queryDB(
      'SELECT id, nombre, descripcion_diagnostico, trabajo_realizado, costo_mano_obra, refacciones, proximo_meses, proximo_km_delta, proximo_motivo, fecha_actualizacion FROM paquetes_servicio WHERE taller_id = $1 ORDER BY nombre ASC, id DESC',
      [req.tallerId]
    );
    res.json(
      rows.map(r => {
        const refs = sanitizarRefaccionesLista(r.refacciones, 100);
        const costoPiezas = calcularCostoPiezasDesdeRefacciones(refs, 0);
        const manoObra = Number(r.costo_mano_obra) || 0;
        return {
          ...r,
          refacciones: refs,
          costo_piezas_estimado: costoPiezas,
          costo_mano_obra: manoObra,
          total_estimado: Number((costoPiezas + manoObra).toFixed(2)),
          proximo_meses: Number(r.proximo_meses) || 0,
          proximo_km_delta: Number(r.proximo_km_delta) || 0
        };
      })
    );
  } catch (err) {
    console.error('Error en GET /api/paquetes:', err.message);
    res.status(500).json({ error: 'Error al consultar los paquetes de servicio.' });
  }
});

function extraerPaquete(body = {}) {
  const refaccionesLista = sanitizarRefaccionesLista(body.refacciones, 100);
  return {
    nombre: String(body.nombre || '').trim().slice(0, 150),
    descripcion_diagnostico: String(body.descripcion_diagnostico || '').trim().slice(0, 1000),
    trabajo_realizado: String(body.trabajo_realizado || '').trim().slice(0, 1000),
    costo_mano_obra: parseNumeroNoNegativo(body.costo_mano_obra, 0),
    refacciones: JSON.stringify(refaccionesLista),
    proximo_meses: parseEnteroNoNegativo(body.proximo_meses, 0),
    proximo_km_delta: parseEnteroNoNegativo(body.proximo_km_delta, 0),
    proximo_motivo: String(body.proximo_motivo || '').trim().slice(0, 200)
  };
}

router.post('/api/paquetes', verificarToken, verificarAdmin, async (req, res) => {
  const p = extraerPaquete(req.body);
  if (!p.nombre) {
    return res.status(400).json({ error: 'El nombre del paquete de servicio es obligatorio.' });
  }

  try {
    const rows = await queryDB(
      `INSERT INTO paquetes_servicio (taller_id, nombre, descripcion_diagnostico, trabajo_realizado, costo_mano_obra, refacciones, proximo_meses, proximo_km_delta, proximo_motivo)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        req.tallerId,
        p.nombre,
        p.descripcion_diagnostico,
        p.trabajo_realizado,
        p.costo_mano_obra,
        p.refacciones,
        p.proximo_meses,
        p.proximo_km_delta,
        p.proximo_motivo
      ]
    );
    await registrarAuditoria({
      req,
      accion: 'PAQUETE_CREADO',
      entidad: 'paquetes',
      entidad_id: rows[0]?.id,
      detalle: `Paquete "${p.nombre}" creado.`
    });
    res.json({ id: rows[0]?.id, message: 'Paquete de servicio creado correctamente.' });
  } catch (err) {
    console.error('Error en POST /api/paquetes:', err.message);
    res.status(500).json({ error: 'Error al guardar el paquete de servicio.' });
  }
});

router.put('/api/paquetes/:id', verificarToken, verificarAdmin, async (req, res) => {
  const pkgId = parseInt(req.params.id, 10);
  const p = extraerPaquete(req.body);
  if (Number.isNaN(pkgId) || !p.nombre) {
    return res.status(400).json({ error: 'Datos del paquete de servicio inválidos.' });
  }

  try {
    const result = await execDB(
      `UPDATE paquetes_servicio
       SET nombre = $1, descripcion_diagnostico = $2, trabajo_realizado = $3,
           costo_mano_obra = $4, refacciones = $5, proximo_meses = $6,
           proximo_km_delta = $7, proximo_motivo = $8, fecha_actualizacion = CURRENT_TIMESTAMP
       WHERE id = $9 AND taller_id = $10`,
      [
        p.nombre,
        p.descripcion_diagnostico,
        p.trabajo_realizado,
        p.costo_mano_obra,
        p.refacciones,
        p.proximo_meses,
        p.proximo_km_delta,
        p.proximo_motivo,
        pkgId,
        req.tallerId
      ]
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Paquete de servicio no encontrado.' });
    }
    await registrarAuditoria({
      req,
      accion: 'PAQUETE_EDITADO',
      entidad: 'paquetes',
      entidad_id: pkgId,
      detalle: `Paquete #${pkgId} ("${p.nombre}") actualizado.`
    });
    res.json({ message: 'Paquete de servicio actualizado.' });
  } catch (err) {
    console.error('Error en PUT /api/paquetes/:id:', err.message);
    res.status(500).json({ error: 'Error al actualizar el paquete de servicio.' });
  }
});

router.delete('/api/paquetes/:id', verificarToken, verificarAdmin, async (req, res) => {
  const pkgId = parseInt(req.params.id, 10);
  if (Number.isNaN(pkgId)) {
    return res.status(400).json({ error: 'ID de paquete inválido.' });
  }

  try {
    const result = await execDB('DELETE FROM paquetes_servicio WHERE id = $1 AND taller_id = $2', [
      pkgId,
      req.tallerId
    ]);
    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Paquete de servicio no encontrado.' });
    }
    await registrarAuditoria({
      req,
      accion: 'PAQUETE_ELIMINADO',
      entidad: 'paquetes',
      entidad_id: pkgId,
      detalle: `Paquete #${pkgId} eliminado.`
    });
    res.json({ message: 'Paquete de servicio eliminado.' });
  } catch (err) {
    console.error('Error en DELETE /api/paquetes/:id:', err.message);
    res.status(500).json({ error: 'Error al eliminar el paquete de servicio.' });
  }
});

module.exports = router;
