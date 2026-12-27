const express = require('express');
const { METODOS_PAGO_VALIDOS } = require('../config/env');
const { queryDB, execDB, withTransaction } = require('../db');
const { verificarToken, verificarTaller, verificarAdmin } = require('../middleware/auth');
const {
  obtenerFechaLocalISO,
  esFechaISOSimple,
  parseNumeroNoNegativo,
  calcularTotalesOrden
} = require('../utils/validators');
const { registrarAuditoria } = require('../services/audit.service');

const router = express.Router();

function calcularResumenPagos(servicio, pagosRows) {
  const tot = calcularTotalesOrden(servicio);
  const totalOrden = tot.total_orden;
  const totalPagado = Number(
    pagosRows.reduce((acc, p) => acc + (Number(p.monto) || 0), 0).toFixed(2)
  );
  const saldoPendiente = Number(Math.max(0, totalOrden - totalPagado).toFixed(2));

  let estadoPago = 'Pendiente';
  if (totalOrden <= 0 || saldoPendiente <= 0.009) {
    estadoPago = 'Pagado';
  } else if (totalPagado > 0) {
    estadoPago = 'Parcial';
  }

  return {
    estado_orden: servicio.estado || 'En Proceso',
    costo_piezas: tot.costo_piezas,
    costo_mano_obra: tot.costo_mano_obra,
    subtotal_bruto: tot.subtotal_bruto,
    descuento: tot.descuento,
    subtotal_neto: tot.subtotal_neto,
    aplicar_iva: tot.aplicar_iva,
    tasa_iva: tot.tasa_iva,
    monto_iva: tot.monto_iva,
    total_orden: totalOrden,
    total_pagado: totalPagado,
    saldo_pendiente: saldoPendiente,
    estado_pago: estadoPago
  };
}

// Listar pagos / anticipos y desglose fiscal (IVA / Descuento) de una orden del taller actual
router.get('/api/servicios/:id/pagos', verificarToken, verificarTaller, async (req, res) => {
  const srvId = parseInt(req.params.id, 10);
  if (Number.isNaN(srvId)) {
    return res.status(400).json({ error: 'ID de orden inválido.' });
  }

  try {
    const srvs = await queryDB(
      'SELECT id, costo_piezas, costo_mano_obra, descuento, aplicar_iva, tasa_iva, monto_iva, estado FROM servicios WHERE id = $1 AND taller_id = $2',
      [srvId, req.tallerId]
    );
    if (srvs.length === 0) {
      return res.status(404).json({ error: 'Orden de servicio no encontrada.' });
    }

    const pagos = await queryDB(
      'SELECT id, servicio_id, fecha, monto, metodo_pago, referencia, notas, registrado_por, fecha_creacion FROM pagos_servicio WHERE servicio_id = $1 AND taller_id = $2 ORDER BY fecha DESC, id DESC',
      [srvId, req.tallerId]
    );

    const pagosLimpios = pagos.map(p => ({ ...p, monto: Number(p.monto) || 0 }));
    res.json({
      servicio_id: srvId,
      ...calcularResumenPagos(srvs[0], pagosLimpios),
      pagos: pagosLimpios
    });
  } catch (err) {
    console.error('Error en GET /api/servicios/:id/pagos:', err.message);
    res.status(500).json({ error: 'Error al consultar los pagos de la orden.' });
  }
});

// Agregar / quitar IVA (16% o 8%) y ajustar descuento directamente desde la pantalla de Pagos y Anticipos
router.put('/api/servicios/:id/fiscal', verificarToken, verificarTaller, async (req, res) => {
  const srvId = parseInt(req.params.id, 10);
  if (Number.isNaN(srvId)) {
    return res.status(400).json({ error: 'ID de orden inválido.' });
  }

  const esAdmin = req.usuario?.rol === 'admin';
  const editadoPor = req.usuario?.username || 'usuario';

  try {
    const resultado = await withTransaction(async (tx) => {
      const selectSql = tx.usePostgres
        ? 'SELECT id, costo_piezas, costo_mano_obra, descuento, aplicar_iva, tasa_iva, monto_iva, estado FROM servicios WHERE id = $1 AND taller_id = $2 FOR UPDATE'
        : 'SELECT id, costo_piezas, costo_mano_obra, descuento, aplicar_iva, tasa_iva, monto_iva, estado FROM servicios WHERE id = $1 AND taller_id = $2';

      const srvs = await tx.query(selectSql, [srvId, req.tallerId]);
      if (srvs.length === 0) {
        const err = new Error('Orden de servicio no encontrada.');
        err.statusCode = 404;
        throw err;
      }
      const actual = srvs[0];

      if (actual.estado === 'Entregado' && !esAdmin) {
        const err = new Error('Solo un administrador puede modificar IVA o descuento en una orden ya entregada.');
        err.statusCode = 403;
        throw err;
      }

      const nuevoAplicarIva =
        req.body.aplicar_iva !== undefined ? req.body.aplicar_iva : actual.aplicar_iva;
      const nuevaTasaIva =
        req.body.tasa_iva !== undefined ? req.body.tasa_iva : actual.tasa_iva;
      const nuevoDescuento =
        req.body.descuento !== undefined
          ? parseNumeroNoNegativo(req.body.descuento, 0)
          : Number(actual.descuento) || 0;

      const tot = calcularTotalesOrden({
        costo_piezas: actual.costo_piezas,
        costo_mano_obra: actual.costo_mano_obra,
        descuento: nuevoDescuento,
        aplicar_iva: nuevoAplicarIva,
        tasa_iva: nuevaTasaIva
      });

      const pagosRows = await tx.query(
        'SELECT id, servicio_id, fecha, monto, metodo_pago, referencia, notas, registrado_por, fecha_creacion FROM pagos_servicio WHERE servicio_id = $1 AND taller_id = $2 ORDER BY fecha DESC, id DESC',
        [srvId, req.tallerId]
      );
      const pagosLimpios = pagosRows.map(p => ({ ...p, monto: Number(p.monto) || 0 }));
      const totalPagado = Number(pagosLimpios.reduce((acc, p) => acc + p.monto, 0).toFixed(2));

      if (totalPagado > 0 && tot.total_orden < totalPagado - 0.009) {
        const err = new Error(
          `El nuevo total ($${tot.total_orden.toFixed(2)}) no puede ser menor al importe ya pagado ($${totalPagado.toFixed(2)}). Elimina o ajusta primero los pagos.`
        );
        err.statusCode = 400;
        throw err;
      }

      await tx.exec(
        `UPDATE servicios
         SET descuento = $1, aplicar_iva = $2, tasa_iva = $3, monto_iva = $4, editado_por = $5
         WHERE id = $6 AND taller_id = $7`,
        [tot.descuento, tot.aplicar_iva, tot.tasa_iva, tot.monto_iva, editadoPor, srvId, req.tallerId]
      );

      return {
        servicio_id: srvId,
        ...calcularResumenPagos(
          {
            ...actual,
            descuento: tot.descuento,
            aplicar_iva: tot.aplicar_iva,
            tasa_iva: tot.tasa_iva,
            monto_iva: tot.monto_iva
          },
          pagosLimpios
        ),
        pagos: pagosLimpios
      };
    });

    await registrarAuditoria({
      req,
      accion: 'ORDEN_FISCAL_ACTUALIZADA',
      entidad: 'servicios',
      entidad_id: srvId,
      detalle: `Orden #${srvId}: Descuento $${resultado.descuento.toFixed(2)} · IVA ${resultado.aplicar_iva ? `${resultado.tasa_iva}% ($${resultado.monto_iva.toFixed(2)})` : 'No'} · Total $${resultado.total_orden.toFixed(2)}.`
    });

    res.json({
      message: resultado.aplicar_iva
        ? `IVA (${resultado.tasa_iva}%) aplicado. Nuevo total: $${resultado.total_orden.toFixed(2)}.`
        : `Totales actualizados (sin IVA). Nuevo total: $${resultado.total_orden.toFixed(2)}.`,
      ...resultado
    });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Error en PUT /api/servicios/:id/fiscal:', err.message);
    res.status(500).json({ error: 'No se pudo actualizar el IVA o descuento de la orden.' });
  }
});

// Registrar anticipo o abono parcial (transaccional y aislado por taller_id)
router.post('/api/servicios/:id/pagos', verificarToken, verificarTaller, async (req, res) => {
  const srvId = parseInt(req.params.id, 10);
  const monto = parseNumeroNoNegativo(req.body.monto, 0);
  const metodo_pago = METODOS_PAGO_VALIDOS.includes(req.body.metodo_pago) ? req.body.metodo_pago : 'Efectivo';
  const fechaRaw = String(req.body.fecha || '').trim();
  const fecha = fechaRaw ? fechaRaw : obtenerFechaLocalISO();
  const referencia = String(req.body.referencia || '').trim().slice(0, 120);
  const notas = String(req.body.notas || '').trim().slice(0, 400);
  const registrado_por = req.usuario?.username || 'usuario';

  if (Number.isNaN(srvId)) {
    return res.status(400).json({ error: 'ID de orden inválido.' });
  }
  if (!esFechaISOSimple(fecha)) {
    return res.status(400).json({ error: 'La fecha del pago no es válida (usa AAAA-MM-DD).' });
  }
  if (monto <= 0) {
    return res.status(400).json({ error: 'El monto del pago debe ser mayor a $0.00.' });
  }

  try {
    const resultado = await withTransaction(async (tx) => {
      const selectSql = tx.usePostgres
        ? 'SELECT id, costo_piezas, costo_mano_obra, descuento, aplicar_iva, tasa_iva, monto_iva, estado FROM servicios WHERE id = $1 AND taller_id = $2 FOR UPDATE'
        : 'SELECT id, costo_piezas, costo_mano_obra, descuento, aplicar_iva, tasa_iva, monto_iva, estado FROM servicios WHERE id = $1 AND taller_id = $2';

      const srvs = await tx.query(selectSql, [srvId, req.tallerId]);
      if (srvs.length === 0) {
        const err = new Error('Orden de servicio no encontrada.');
        err.statusCode = 404;
        throw err;
      }

      if (srvs[0].estado === 'Cotización' || srvs[0].estado === 'Cancelado') {
        const err = new Error('No se pueden registrar pagos en una Cotización. Aprueba primero la orden a "En Proceso".');
        err.statusCode = 400;
        throw err;
      }

      const pagosPrev = await tx.query(
        'SELECT monto FROM pagos_servicio WHERE servicio_id = $1 AND taller_id = $2',
        [srvId, req.tallerId]
      );
      const resumenPrev = calcularResumenPagos(srvs[0], pagosPrev);

      if (resumenPrev.total_orden <= 0) {
        const err = new Error('No se pueden registrar pagos en una orden con total $0.00.');
        err.statusCode = 400;
        throw err;
      }
      if (monto > resumenPrev.saldo_pendiente + 0.001) {
        const err = new Error(
          `El monto ($${monto.toFixed(2)}) supera el saldo pendiente actual ($${resumenPrev.saldo_pendiente.toFixed(2)}).`
        );
        err.statusCode = 400;
        throw err;
      }

      const ins = await tx.query(
        `INSERT INTO pagos_servicio (taller_id, servicio_id, fecha, monto, metodo_pago, referencia, notas, registrado_por)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [req.tallerId, srvId, fecha, monto, metodo_pago, referencia, notas, registrado_por]
      );

      const pagosFinales = await tx.query(
        'SELECT id, servicio_id, fecha, monto, metodo_pago, referencia, notas, registrado_por, fecha_creacion FROM pagos_servicio WHERE servicio_id = $1 AND taller_id = $2 ORDER BY fecha DESC, id DESC',
        [srvId, req.tallerId]
      );
      const pagosLimpios = pagosFinales.map(p => ({ ...p, monto: Number(p.monto) || 0 }));

      return {
        pago_id: ins[0]?.id,
        ...calcularResumenPagos(srvs[0], pagosLimpios),
        pagos: pagosLimpios
      };
    });

    await registrarAuditoria({
      req,
      accion: 'PAGO_REGISTRADO',
      entidad: 'pagos',
      entidad_id: resultado.pago_id,
      detalle: `Pago de $${monto.toFixed(2)} (${metodo_pago}) en orden #${srvId}.`
    });
    res.json({
      message: 'Pago registrado correctamente.',
      ...resultado
    });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Error en POST /api/servicios/:id/pagos:', err.message);
    res.status(500).json({ error: 'Error al registrar el pago.' });
  }
});

// Eliminar pago erróneo (solo admin del taller)
router.delete('/api/pagos/:id', verificarToken, verificarAdmin, async (req, res) => {
  const pagoId = parseInt(req.params.id, 10);
  if (Number.isNaN(pagoId)) {
    return res.status(400).json({ error: 'ID de pago inválido.' });
  }

  try {
    const existentes = await queryDB(
      'SELECT id, servicio_id, monto, metodo_pago FROM pagos_servicio WHERE id = $1 AND taller_id = $2',
      [pagoId, req.tallerId]
    );
    if (existentes.length === 0) {
      return res.status(404).json({ error: 'Pago no encontrado.' });
    }
    await execDB('DELETE FROM pagos_servicio WHERE id = $1 AND taller_id = $2', [pagoId, req.tallerId]);
    await registrarAuditoria({
      req,
      accion: 'PAGO_ELIMINADO',
      entidad: 'pagos',
      entidad_id: pagoId,
      detalle: `Pago #${pagoId} ($${Number(existentes[0].monto).toFixed(2)} ${existentes[0].metodo_pago}, orden #${existentes[0].servicio_id}) eliminado.`
    });
    res.json({ message: 'Pago eliminado correctamente.' });
  } catch (err) {
    console.error('Error en DELETE /api/pagos/:id:', err.message);
    res.status(500).json({ error: 'Error al eliminar el pago.' });
  }
});

module.exports = router;
