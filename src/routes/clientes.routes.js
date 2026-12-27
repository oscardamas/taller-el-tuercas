const express = require('express');
const { usePostgres, queryDB, execDB, withTransaction } = require('../db');
const { verificarToken, verificarTaller, verificarAdmin } = require('../middleware/auth');
const {
  extraerMapaCantidadesInventario,
  combinarMapasInventario,
  extraerPublicIdsEvidencias,
  normalizarRFC,
  validarRFCFiscal,
  validarCodigoPostalFiscal,
  normalizarDigitosTelefono,
  esTelefonoValido,
  SQL_TELEFONO_NORMALIZADO,
  escaparLike,
  parseEnteroNoNegativo,
  parseNumeroNoNegativo,
  calcularTotalesOrden
} = require('../utils/validators');
const { ajustarStockInventarioTx } = require('../services/inventory.service');
const { destruirEvidenciasEnLote } = require('../services/cloudinary.service');
const { registrarAuditoria } = require('../services/audit.service');

const router = express.Router();

// Buscador omnicanal aislado por taller_id
router.get('/api/clientes/buscar', verificarToken, verificarTaller, async (req, res) => {
  const termino = String(req.query.q || req.query.telefono || '').trim();
  const soloFlotillas = req.query.flotilla === '1' || req.query.flotilla === 'true';

  if (!termino && !soloFlotillas) {
    return res.status(400).json({ error: 'Ingresa un teléfono, nombre, RFC, placas, VIN o modelo para buscar.' });
  }

  try {
    let clientes = [];
    if (termino) {
      const patron = `%${escaparLike(termino)}%`;
      const terminoCompacto = termino.replace(/[\s-]+/g, '');
      const patronCompacto = `%${escaparLike(terminoCompacto || termino)}%`;
      const extraWhere = soloFlotillas ? 'AND COALESCE(c.es_flotilla, 0) = 1' : '';
      clientes = await queryDB(
        `SELECT DISTINCT c.id, c.nombre, c.telefono, c.email, c.notas, c.fecha_registro,
                c.rfc, c.razon_social, c.regimen_fiscal, c.codigo_postal_fiscal, c.uso_cfdi,
                c.es_flotilla, c.empresa_contacto, c.limite_credito, c.dias_credito
         FROM clientes c
         LEFT JOIN vehiculos v ON v.cliente_id = c.id AND v.taller_id = c.taller_id
         WHERE c.taller_id = $1
           AND (
              LOWER(COALESCE(c.telefono, '')) LIKE LOWER($2) ESCAPE '!'
              OR LOWER(COALESCE(c.nombre, '')) LIKE LOWER($2) ESCAPE '!'
              OR LOWER(COALESCE(c.email, '')) LIKE LOWER($2) ESCAPE '!'
              OR LOWER(COALESCE(c.rfc, '')) LIKE LOWER($2) ESCAPE '!'
              OR LOWER(COALESCE(c.razon_social, '')) LIKE LOWER($2) ESCAPE '!'
              OR LOWER(COALESCE(c.empresa_contacto, '')) LIKE LOWER($2) ESCAPE '!'
              OR LOWER(COALESCE(v.placas, '')) LIKE LOWER($2) ESCAPE '!'
              OR REPLACE(REPLACE(LOWER(COALESCE(v.placas, '')), '-', ''), ' ', '') LIKE LOWER($3) ESCAPE '!'
              OR LOWER(COALESCE(v.vin, '')) LIKE LOWER($2) ESCAPE '!'
              OR LOWER(COALESCE(v.marca, '') || ' ' || COALESCE(v.modelo, '')) LIKE LOWER($2) ESCAPE '!'
           )
           ${extraWhere}
         ORDER BY c.id DESC
         LIMIT 25`,
        [req.tallerId, patron, patronCompacto]
      );
    } else {
      clientes = await queryDB(
        `SELECT c.id, c.nombre, c.telefono, c.email, c.notas, c.fecha_registro,
                c.rfc, c.razon_social, c.regimen_fiscal, c.codigo_postal_fiscal, c.uso_cfdi,
                c.es_flotilla, c.empresa_contacto, c.limite_credito, c.dias_credito
         FROM clientes c
         WHERE c.taller_id = $1 AND COALESCE(c.es_flotilla, 0) = 1
         ORDER BY c.nombre ASC
         LIMIT 50`,
        [req.tallerId]
      );
    }

    if (clientes.length === 0) {
      return res.json([]);
    }

    const clienteIds = clientes.map(c => Number(c.id));
    let vehiculos = [];
    if (usePostgres) {
      vehiculos = await queryDB(
        'SELECT id, cliente_id, marca, modelo, anio, placas, kilometraje, vin, motor FROM vehiculos WHERE taller_id = $1 AND cliente_id = ANY($2::int[]) ORDER BY id DESC',
        [req.tallerId, clienteIds]
      );
    } else {
      const placeholders = clienteIds.map(() => '?').join(',');
      vehiculos = await queryDB(
        `SELECT id, cliente_id, marca, modelo, anio, placas, kilometraje, vin, motor FROM vehiculos WHERE taller_id = ? AND cliente_id IN (${placeholders}) ORDER BY id DESC`,
        [req.tallerId, ...clienteIds]
      );
    }

    const resultados = clientes.map(c => ({
      ...c,
      es_flotilla: Number(c.es_flotilla) === 1 ? 1 : 0,
      limite_credito: Number(c.limite_credito) || 0,
      dias_credito: Number(c.dias_credito) || 0,
      vehiculos: vehiculos.filter(v => Number(v.cliente_id) === Number(c.id))
    }));

    res.json(resultados);
  } catch (err) {
    console.error('Error en búsqueda omnicanal:', err.message);
    res.status(500).json({ error: 'Error al buscar clientes y vehículos.' });
  }
});

// Listado dedicado de Clientes Corporativos / Flotillas del taller actual
router.get('/api/clientes/flotillas', verificarToken, verificarTaller, async (req, res) => {
  try {
    const flotillas = await queryDB(
      `SELECT c.id, c.nombre, c.telefono, c.email, c.rfc, c.razon_social,
              c.empresa_contacto, c.limite_credito, c.dias_credito,
              (SELECT COUNT(*) FROM vehiculos v WHERE v.cliente_id = c.id AND v.taller_id = c.taller_id) AS total_vehiculos,
              (SELECT COUNT(*) FROM servicios s JOIN vehiculos v ON s.vehiculo_id = v.id WHERE v.cliente_id = c.id AND s.taller_id = c.taller_id AND s.estado IN ('Cotización', 'En Proceso', 'Completado')) AS ordenes_activas
       FROM clientes c
       WHERE c.taller_id = $1 AND COALESCE(c.es_flotilla, 0) = 1
       ORDER BY c.nombre ASC`,
      [req.tallerId]
    );

    if (flotillas.length === 0) return res.json([]);

    const flotillaIds = flotillas.map((f) => Number(f.id));
    const SQL_TOTAL_ORDEN = `(CASE WHEN (COALESCE(s.costo_piezas, 0) + COALESCE(s.costo_mano_obra, 0) - COALESCE(s.descuento, 0)) > 0 THEN (COALESCE(s.costo_piezas, 0) + COALESCE(s.costo_mano_obra, 0) - COALESCE(s.descuento, 0)) ELSE 0 END + COALESCE(s.monto_iva, 0))`;
    let ordenesFlotillas = [];
    if (usePostgres) {
      ordenesFlotillas = await queryDB(
        `SELECT v.cliente_id, s.id,
                ${SQL_TOTAL_ORDEN} AS total_orden,
                COALESCE((SELECT SUM(p.monto) FROM pagos_servicio p WHERE p.servicio_id = s.id AND p.taller_id = s.taller_id), 0) AS total_pagado
         FROM servicios s
         JOIN vehiculos v ON s.vehiculo_id = v.id
         WHERE s.taller_id = $1 AND v.cliente_id = ANY($2::int[]) AND s.estado != 'Cotización'`,
        [req.tallerId, flotillaIds]
      );
    } else {
      const ph = flotillaIds.map(() => '?').join(',');
      ordenesFlotillas = await queryDB(
        `SELECT v.cliente_id, s.id,
                ${SQL_TOTAL_ORDEN} AS total_orden,
                COALESCE((SELECT SUM(p.monto) FROM pagos_servicio p WHERE p.servicio_id = s.id AND p.taller_id = s.taller_id), 0) AS total_pagado
         FROM servicios s
         JOIN vehiculos v ON s.vehiculo_id = v.id
         WHERE s.taller_id = ? AND v.cliente_id IN (${ph}) AND s.estado != 'Cotización'`,
        [req.tallerId, ...flotillaIds]
      );
    }

    const resumenPorCliente = new Map();
    ordenesFlotillas.forEach((o) => {
      const cid = Number(o.cliente_id);
      const tot = Number(o.total_orden) || 0;
      const pag = Math.min(tot, Number(o.total_pagado) || 0);
      const acc = resumenPorCliente.get(cid) || { facturado: 0, pagado: 0 };
      acc.facturado += tot;
      acc.pagado += pag;
      resumenPorCliente.set(cid, acc);
    });

    res.json(
      flotillas.map((f) => {
        const acc = resumenPorCliente.get(Number(f.id)) || { facturado: 0, pagado: 0 };
        const facturado = Number(acc.facturado.toFixed(2));
        const pagado = Number(acc.pagado.toFixed(2));
        const saldo = Number(Math.max(0, facturado - pagado).toFixed(2));
        return {
          ...f,
          total_vehiculos: Number(f.total_vehiculos) || 0,
          ordenes_activas: Number(f.ordenes_activas) || 0,
          limite_credito: Number(f.limite_credito) || 0,
          dias_credito: Number(f.dias_credito) || 0,
          total_facturado: facturado,
          total_pagado: pagado,
          saldo_pendiente: saldo
        };
      })
    );
  } catch (err) {
    console.error('Error listando flotillas:', err.message);
    res.status(500).json({ error: 'Error al consultar las cuentas de flotilla.' });
  }
});

router.get('/api/clientes/:id/completo', verificarToken, verificarTaller, async (req, res) => {
  const clienteId = parseInt(req.params.id, 10);
  if (Number.isNaN(clienteId)) return res.status(400).json({ error: 'ID de cliente inválido.' });

  try {
    const clientes = await queryDB('SELECT * FROM clientes WHERE id = $1 AND taller_id = $2', [
      clienteId,
      req.tallerId
    ]);
    if (clientes.length === 0) return res.status(404).json({ error: 'Cliente no encontrado.' });
    const cliente = {
      ...clientes[0],
      es_flotilla: Number(clientes[0].es_flotilla) === 1 ? 1 : 0,
      limite_credito: Number(clientes[0].limite_credito) || 0,
      dias_credito: Number(clientes[0].dias_credito) || 0
    };

    const vehiculos = await queryDB(
      'SELECT * FROM vehiculos WHERE cliente_id = $1 AND taller_id = $2 ORDER BY id DESC',
      [clienteId, req.tallerId]
    );
    if (vehiculos.length === 0) {
      return res.json({
        ...cliente,
        resumen_cuenta: { total_facturado: 0, total_pagado: 0, saldo_pendiente: 0 },
        vehiculos: []
      });
    }

    const vehiculoIds = vehiculos.map(v => Number(v.id));
    let servicios = [];
    const selectServicios = `
      SELECT s.*,
             COALESCE((SELECT SUM(p.monto) FROM pagos_servicio p WHERE p.servicio_id = s.id AND p.taller_id = s.taller_id), 0) AS total_pagado
      FROM servicios s`;

    if (usePostgres) {
      servicios = await queryDB(
        `${selectServicios} WHERE s.taller_id = $1 AND s.vehiculo_id = ANY($2::int[]) ORDER BY s.fecha DESC, s.id DESC`,
        [req.tallerId, vehiculoIds]
      );
    } else {
      const placeholders = vehiculoIds.map(() => '?').join(',');
      servicios = await queryDB(
        `${selectServicios} WHERE s.taller_id = ? AND s.vehiculo_id IN (${placeholders}) ORDER BY s.fecha DESC, s.id DESC`,
        [req.tallerId, ...vehiculoIds]
      );
    }

    let totalFacturado = 0;
    let totalPagadoCuenta = 0;

    const serviciosNormalizados = servicios.map(s => {
      const tot = calcularTotalesOrden(s);
      const totalOrden = tot.total_orden;
      const pagado = Number((Number(s.total_pagado) || 0).toFixed(2));
      const saldo = Number(Math.max(0, totalOrden - pagado).toFixed(2));
      if (s.estado !== 'Cotización') {
        totalFacturado += totalOrden;
        totalPagadoCuenta += Math.min(totalOrden, pagado);
      }
      return {
        ...s,
        descuento: tot.descuento,
        aplicar_iva: tot.aplicar_iva,
        tasa_iva: tot.tasa_iva,
        monto_iva: tot.monto_iva,
        total_orden: totalOrden,
        total_pagado: pagado,
        saldo_pendiente: saldo
      };
    });

    const vehiculosConServicios = vehiculos.map(v => ({
      ...v,
      servicios: serviciosNormalizados.filter(s => Number(s.vehiculo_id) === Number(v.id))
    }));

    res.json({
      ...cliente,
      resumen_cuenta: {
        total_facturado: Number(totalFacturado.toFixed(2)),
        total_pagado: Number(totalPagadoCuenta.toFixed(2)),
        saldo_pendiente: Number(Math.max(0, totalFacturado - totalPagadoCuenta).toFixed(2))
      },
      vehiculos: vehiculosConServicios
    });
  } catch (err) {
    console.error('Error en expediente:', err.message);
    res.status(500).json({ error: 'Error al cargar el expediente del cliente.' });
  }
});

function extraerCamposCliente(body = {}) {
  return {
    nombre: String(body.nombre || '').trim().slice(0, 255),
    telefono: String(body.telefono || '').trim().slice(0, 50),
    email: String(body.email || '').trim().slice(0, 255),
    notas: String(body.notas || '').trim().slice(0, 1000),
    rfc: normalizarRFC(body.rfc),
    razon_social: String(body.razon_social || '').trim().slice(0, 255),
    regimen_fiscal: String(body.regimen_fiscal || '').trim().slice(0, 120),
    codigo_postal_fiscal: String(body.codigo_postal_fiscal || '').trim().slice(0, 10),
    uso_cfdi: String(body.uso_cfdi || '').trim().slice(0, 80),
    es_flotilla: body.es_flotilla === true || body.es_flotilla === 1 || body.es_flotilla === '1' ? 1 : 0,
    empresa_contacto: String(body.empresa_contacto || '').trim().slice(0, 150),
    limite_credito: parseNumeroNoNegativo(body.limite_credito, 0),
    dias_credito: parseEnteroNoNegativo(body.dias_credito, 0)
  };
}

router.post('/api/clientes', verificarToken, verificarTaller, async (req, res) => {
  const esAdmin = req.usuario?.rol === 'admin';
  const c = extraerCamposCliente(req.body);
  if (!esAdmin) {
    c.es_flotilla = 0;
    c.limite_credito = 0;
    c.dias_credito = 0;
  }

  if (!c.nombre || !c.telefono) {
    return res.status(400).json({ error: 'El nombre y el teléfono son obligatorios.' });
  }
  if (!esTelefonoValido(c.telefono)) {
    return res.status(400).json({
      error: 'Ingresa un teléfono válido de 10 dígitos (ej. 998 123 4567) para que funcionen WhatsApp y los seguimientos.'
    });
  }
  const rfcVal = validarRFCFiscal(c.rfc);
  if (!rfcVal.valido) {
    return res.status(400).json({ error: rfcVal.error });
  }
  c.rfc = rfcVal.rfc;
  const cpVal = validarCodigoPostalFiscal(c.codigo_postal_fiscal);
  if (!cpVal.valido) {
    return res.status(400).json({ error: cpVal.error });
  }
  c.codigo_postal_fiscal = cpVal.cp;

  try {
    const digitosTel = normalizarDigitosTelefono(c.telefono);
    if (digitosTel) {
      const dup = await queryDB(
        `SELECT id, nombre FROM clientes WHERE taller_id = $1 AND ${SQL_TELEFONO_NORMALIZADO} = $2 LIMIT 1`,
        [req.tallerId, digitosTel]
      );
      if (dup.length > 0) {
        return res.status(400).json({
          error: `Ese número de teléfono ya está registrado en tu taller (cliente: ${dup[0].nombre}).`
        });
      }
    }

    const rows = await queryDB(
      `INSERT INTO clientes (taller_id, nombre, telefono, email, notas, rfc, razon_social, regimen_fiscal, codigo_postal_fiscal, uso_cfdi, es_flotilla, empresa_contacto, limite_credito, dias_credito)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        req.tallerId,
        c.nombre,
        c.telefono,
        c.email,
        c.notas,
        c.rfc,
        c.razon_social,
        c.regimen_fiscal,
        c.codigo_postal_fiscal,
        c.uso_cfdi,
        c.es_flotilla,
        c.empresa_contacto,
        c.limite_credito,
        c.dias_credito
      ]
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

router.put('/api/clientes/:id', verificarToken, verificarTaller, async (req, res) => {
  const esAdmin = req.usuario?.rol === 'admin';
  const clienteId = parseInt(req.params.id, 10);
  const c = extraerCamposCliente(req.body);

  if (Number.isNaN(clienteId) || !c.nombre || !c.telefono) {
    return res.status(400).json({ error: 'Datos del cliente incompletos o inválidos.' });
  }
  if (!esTelefonoValido(c.telefono)) {
    return res.status(400).json({
      error: 'Ingresa un teléfono válido de 10 dígitos (ej. 998 123 4567) para que funcionen WhatsApp y los seguimientos.'
    });
  }
  const rfcVal = validarRFCFiscal(c.rfc);
  if (!rfcVal.valido) {
    return res.status(400).json({ error: rfcVal.error });
  }
  c.rfc = rfcVal.rfc;
  const cpVal = validarCodigoPostalFiscal(c.codigo_postal_fiscal);
  if (!cpVal.valido) {
    return res.status(400).json({ error: cpVal.error });
  }
  c.codigo_postal_fiscal = cpVal.cp;

  try {
    const digitosTel = normalizarDigitosTelefono(c.telefono);
    if (digitosTel) {
      const dup = await queryDB(
        `SELECT id, nombre FROM clientes WHERE taller_id = $1 AND ${SQL_TELEFONO_NORMALIZADO} = $2 AND id != $3 LIMIT 1`,
        [req.tallerId, digitosTel, clienteId]
      );
      if (dup.length > 0) {
        return res.status(400).json({
          error: `Ese número de teléfono ya pertenece a otro cliente (${dup[0].nombre}).`
        });
      }
    }

    if (!esAdmin) {
      const prev = await queryDB(
        'SELECT es_flotilla, limite_credito, dias_credito FROM clientes WHERE id = $1 AND taller_id = $2',
        [clienteId, req.tallerId]
      );
      if (prev.length === 0) {
        return res.status(404).json({ error: 'Cliente no encontrado.' });
      }
      c.es_flotilla = Number(prev[0].es_flotilla) === 1 ? 1 : 0;
      c.limite_credito = Number(prev[0].limite_credito) || 0;
      c.dias_credito = Number(prev[0].dias_credito) || 0;
    }

    const result = await execDB(
      `UPDATE clientes
       SET nombre = $1, telefono = $2, email = $3, notas = $4,
           rfc = $5, razon_social = $6, regimen_fiscal = $7, codigo_postal_fiscal = $8, uso_cfdi = $9,
           es_flotilla = $10, empresa_contacto = $11, limite_credito = $12, dias_credito = $13
       WHERE id = $14 AND taller_id = $15`,
      [
        c.nombre,
        c.telefono,
        c.email,
        c.notas,
        c.rfc,
        c.razon_social,
        c.regimen_fiscal,
        c.codigo_postal_fiscal,
        c.uso_cfdi,
        c.es_flotilla,
        c.empresa_contacto,
        c.limite_credito,
        c.dias_credito,
        clienteId,
        req.tallerId
      ]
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

// Eliminar cliente (solo admin del taller, con devolución transaccional de stock y limpieza de evidencias)
router.delete('/api/clientes/:id', verificarToken, verificarAdmin, async (req, res) => {
  const clienteId = parseInt(req.params.id, 10);
  if (Number.isNaN(clienteId)) {
    return res.status(400).json({ error: 'ID de cliente inválido.' });
  }

  try {
    const { publicIdsLimpiar, nombreEliminado } = await withTransaction(async (tx) => {
      const clientes = await tx.query('SELECT id, nombre FROM clientes WHERE id = $1 AND taller_id = $2', [
        clienteId,
        req.tallerId
      ]);
      if (clientes.length === 0) {
        const err = new Error('Cliente no encontrado.');
        err.statusCode = 404;
        throw err;
      }

      const servicios = await tx.query(
        `SELECT s.id, s.refacciones, s.evidencias, s.stock_descontado
         FROM servicios s
         JOIN vehiculos v ON s.vehiculo_id = v.id
         WHERE v.cliente_id = $1 AND s.taller_id = $2`,
        [clienteId, req.tallerId]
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

      await tx.exec('DELETE FROM clientes WHERE id = $1 AND taller_id = $2', [clienteId, req.tallerId]);
      return { publicIdsLimpiar: publicIds, nombreEliminado: clientes[0].nombre };
    });

    destruirEvidenciasEnLote(publicIdsLimpiar, req.tallerId).catch(() => {});
    await registrarAuditoria({
      req,
      accion: 'CLIENTE_ELIMINADO',
      entidad: 'clientes',
      entidad_id: clienteId,
      detalle: `Cliente #${clienteId} ("${nombreEliminado}") y registros asociados eliminados.`
    });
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
