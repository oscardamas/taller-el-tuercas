const express = require('express');
const {
  ESTADOS_VALIDOS,
  ESTADOS_DESCUENTAN_STOCK,
  PREFIJO_EVIDENCIAS_CLOUDINARY
} = require('../config/env');
const {
  queryDB,
  execDB,
  withTransaction,
  actualizarKilometrajeVehiculoSiMayor
} = require('../db');
const { verificarToken, verificarTaller, verificarAdmin, uploadLimiter } = require('../middleware/auth');
const { uploadMiddleware, validarImagenReal } = require('../middleware/upload');
const {
  obtenerFechaLocalISO,
  sumarDiasAFechaLocalISO,
  esFechaISOSimple,
  esPublicIdEvidenciaValido,
  sanitizarRefaccionesLista,
  calcularCostoPiezasDesdeRefacciones,
  extraerMapaCantidadesInventario,
  sanitizarEvidencias,
  extraerPublicIdsEvidencias,
  sanitizarInspeccionDVI,
  calcularSegundosTotalesServicio,
  escaparLike,
  parseEnteroNoNegativo,
  parseNumeroNoNegativo
} = require('../utils/validators');
const { ajustarStockInventarioTx } = require('../services/inventory.service');
const {
  cloudinaryConfigurado,
  subirBufferACloudinary,
  destruirPublicIdSeguro,
  destruirEvidenciasEnLote
} = require('../services/cloudinary.service');
const { registrarAuditoria } = require('../services/audit.service');

const router = express.Router();

// Expresión SQL segura (PostgreSQL y SQLite) para contar evidencias sin transferir blobs Base64
const SQL_EVIDENCIAS_COUNT = `(LENGTH(COALESCE(s.evidencias, '')) - LENGTH(REPLACE(COALESCE(s.evidencias, ''), '"url":"', ''))) / 7`;
const SQL_TOTAL_PAGADO = `COALESCE((SELECT SUM(p.monto) FROM pagos_servicio p WHERE p.servicio_id = s.id AND p.taller_id = s.taller_id), 0)`;
const SQL_TIENE_DVI = `CASE WHEN s.inspeccion_dvi IS NOT NULL AND TRIM(s.inspeccion_dvi) != '' THEN 1 ELSE 0 END`;

// Sugerencias de mecánicos del taller actual (catálogo mecanicos + órdenes + usuarios del taller)
router.get('/api/mecanicos/lista', verificarToken, verificarTaller, async (req, res) => {
  try {
    const [mecsCat, mecsSrv, users] = await Promise.all([
      queryDB(
        `SELECT nombre FROM mecanicos WHERE taller_id = $1 AND activo = 1 ORDER BY nombre ASC`,
        [req.tallerId]
      ),
      queryDB(
        `SELECT DISTINCT mecanico_asignado AS nombre FROM servicios WHERE taller_id = $1 AND mecanico_asignado IS NOT NULL AND TRIM(mecanico_asignado) != '' ORDER BY mecanico_asignado ASC`,
        [req.tallerId]
      ),
      queryDB(
        `SELECT username AS nombre FROM usuarios WHERE taller_id = $1 AND rol != 'superadmin' AND COALESCE(activo, 1) = 1 ORDER BY username ASC`,
        [req.tallerId]
      )
    ]);

    const mapa = new Map();
    [...mecsCat, ...mecsSrv, ...users].forEach(item => {
      const n = String(item.nombre || '').trim();
      if (n && !mapa.has(n.toLowerCase())) {
        mapa.set(n.toLowerCase(), n);
      }
    });

    res.json(Array.from(mapa.values()));
  } catch (err) {
    res.json([]);
  }
});

// Subida de evidencias fotográficas (aisladas por carpeta taller_id)
router.post('/api/evidencias/upload', verificarToken, verificarTaller, uploadLimiter, (req, res) => {
  if (!uploadMiddleware) {
    return res.status(500).json({ error: 'Módulo de subida (multer) no instalado. Ejecuta npm install.' });
  }

  uploadMiddleware.single('imagen')(req, res, async (err) => {
    if (err) {
      return res.status(400).json({ error: 'No se pudo procesar la imagen enviada (verifica formato y tamaño máximo 8 MB).' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'No se recibió ninguna imagen.' });
    }

    const validacion = validarImagenReal(req.file);
    if (!validacion.valida) {
      return res.status(400).json({ error: validacion.error });
    }

    const tipo = String(req.body.tipo || 'Recepción').trim().slice(0, 40);
    const descripcion = String(req.body.descripcion || '').trim().slice(0, 150);

    try {
      if (cloudinaryConfigurado) {
        const resultado = await subirBufferACloudinary(req.file.buffer, {
          folder: `${PREFIJO_EVIDENCIAS_CLOUDINARY.replace(/\/$/, '')}/taller_${req.tallerId}`,
          maxWidth: 1280
        });

        return res.json({
          url: resultado.secure_url,
          public_id: resultado.public_id,
          tipo,
          descripcion,
          fecha: obtenerFechaLocalISO(),
          almacenamiento: 'cloudinary'
        });
      }

      if (req.file.size > 450 * 1024) {
        return res.status(400).json({
          error: 'La imagen es demasiado grande para el modo temporal. Configura Cloudinary en Render para subir fotos sin límite de peso.'
        });
      }

      const dataUrl = `data:${validacion.mimeReal};base64,${req.file.buffer.toString('base64')}`;
      return res.json({
        url: dataUrl,
        public_id: null,
        tipo,
        descripcion,
        fecha: obtenerFechaLocalISO(),
        almacenamiento: 'temporal'
      });
    } catch (uploadErr) {
      console.error('Error subiendo evidencia:', uploadErr.message);
      res.status(500).json({ error: 'No se pudo subir la fotografía al servidor.' });
    }
  });
});

// Eliminación controlada de evidencia en Cloudinary (bloquea IDOR entre talleres y sobre órdenes entregadas)
router.post('/api/evidencias/eliminar', verificarToken, verificarTaller, async (req, res) => {
  const publicId = String(req.body.public_id || '').trim();
  if (!publicId) {
    return res.json({ message: 'Eliminación local lista.' });
  }
  if (!esPublicIdEvidenciaValido(publicId, req.tallerId)) {
    return res.status(403).json({ error: 'ID de evidencia no permitido para este taller.' });
  }

  try {
    const patron = `%${escaparLike(publicId)}%`;
    const refs = await queryDB(
      `SELECT id, taller_id, estado FROM servicios WHERE evidencias LIKE $1 ESCAPE '!' LIMIT 5`,
      [patron]
    );

    if (refs.length > 0) {
      if (refs.some((r) => Number(r.taller_id) !== Number(req.tallerId))) {
        return res.status(403).json({ error: 'No tienes permiso sobre esta evidencia.' });
      }
      const esAdmin = req.usuario?.rol === 'admin';
      if (!esAdmin) {
        return res.status(403).json({
          error: 'Solo un administrador puede eliminar evidencias ya guardadas en una orden.'
        });
      }
      if (refs.some((r) => r.estado === 'Entregado')) {
        return res.status(409).json({
          error: 'No se puede eliminar directamente la evidencia de una orden entregada.'
        });
      }
    }

    if (!cloudinaryConfigurado) {
      return res.json({ message: 'Eliminación local lista.' });
    }
    const borrado = await destruirPublicIdSeguro(publicId, 'evidencia', req.tallerId);
    res.json({
      message: borrado
        ? 'Imagen eliminada de la nube.'
        : 'No se pudo borrar en nube, pero se desvinculará de la orden.'
    });
  } catch (err) {
    console.error('Error validando eliminación de evidencia:', err.message);
    res.status(500).json({ error: 'No se pudo procesar la eliminación de la evidencia.' });
  }
});

// Garantiza que usuarios no-admin usen el precio oficial del catálogo de inventario de su taller
async function aplicarPreciosAutoritativosInventarioTx(tx, refaccionesLista, esAdmin, tallerId) {
  if (esAdmin || !Array.isArray(refaccionesLista) || refaccionesLista.length === 0) {
    return refaccionesLista;
  }

  const invIds = [
    ...new Set(
      refaccionesLista
        .map((item) => parseInt(item.producto_id, 10))
        .filter((id) => !Number.isNaN(id) && id > 0)
    )
  ];
  if (invIds.length === 0) return refaccionesLista;

  const preciosMap = new Map();
  for (const invId of invIds) {
    const rows = await tx.query('SELECT id, precio FROM inventario WHERE id = $1 AND taller_id = $2', [
      invId,
      tallerId
    ]);
    if (rows.length > 0) {
      preciosMap.set(Number(rows[0].id), Number(rows[0].precio) || 0);
    }
  }

  return refaccionesLista.map((item) => {
    const invId = parseInt(item.producto_id, 10);
    if (!Number.isNaN(invId) && preciosMap.has(invId)) {
      const precioUnit = preciosMap.get(invId);
      const cantidad = Math.max(1, parseInt(item.cantidad, 10) || 1);
      return {
        ...item,
        precio_unitario: Number(precioUnit.toFixed(2)),
        precio: Number((precioUnit * cantidad).toFixed(2))
      };
    }
    return item;
  });
}

// Interpreta comisión por orden: vacío = 0 (heredar mecánico/default), '0' explícito = -1 (sin comisión), >0 = % personalizado
function parseComisionOrden(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return 0;
  const n = parseFloat(raw);
  if (Number.isNaN(n)) return 0;
  if (n <= 0) return -1;
  return Number(Math.min(100, n).toFixed(2));
}

// Crear orden de servicio / cotización (transaccional + aislado a req.tallerId)
router.post('/api/servicios', verificarToken, verificarTaller, async (req, res) => {
  const esAdmin = req.usuario?.rol === 'admin';
  const vehiculo_id = parseInt(req.body.vehiculo_id, 10);
  const fechaRaw = String(req.body.fecha || '').trim();
  const fecha = fechaRaw ? fechaRaw : obtenerFechaLocalISO();
  const diagnostico = String(req.body.diagnostico || '').trim().slice(0, 1000);
  const trabajo_realizado = String(req.body.trabajo_realizado || '').trim().slice(0, 2000);
  const refaccionesEntrada = sanitizarRefaccionesLista(req.body.refacciones, 100);
  const costo_mano_obra = parseNumeroNoNegativo(req.body.costo_mano_obra, 0);
  const estado = ESTADOS_VALIDOS.includes(req.body.estado) ? req.body.estado : 'Cotización';
  const evidencias = sanitizarEvidencias(req.body.evidencias, 20, req.tallerId);
  const kilometraje_ingreso = parseEnteroNoNegativo(req.body.kilometraje_ingreso, 0);
  const mecanico_asignado = String(req.body.mecanico_asignado || '').trim().slice(0, 120);
  const porcentaje_comision = esAdmin ? parseComisionOrden(req.body.porcentaje_comision) : 0;
  const inspeccion_dvi = req.body.inspeccion_dvi ? sanitizarInspeccionDVI(req.body.inspeccion_dvi) : '';
  const fecha_entrega = estado === 'Entregado' ? obtenerFechaLocalISO() : '';
  const creado_por = req.usuario?.username || 'usuario';

  const proximo_servicio_fecha = String(req.body.proximo_servicio_fecha || '').trim().slice(0, 20);
  const proximo_servicio_km = parseEnteroNoNegativo(req.body.proximo_servicio_km, 0);
  const proximo_motivo = String(req.body.proximo_motivo || '').trim().slice(0, 300);

  if (Number.isNaN(vehiculo_id)) {
    return res.status(400).json({ error: 'No se identificó el vehículo para esta orden.' });
  }
  if (!esFechaISOSimple(fecha)) {
    return res.status(400).json({ error: 'La fecha de la orden no es válida (usa AAAA-MM-DD).' });
  }
  if (proximo_servicio_fecha && !esFechaISOSimple(proximo_servicio_fecha)) {
    return res.status(400).json({ error: 'La fecha del próximo mantenimiento no es válida (usa AAAA-MM-DD).' });
  }
  if (!diagnostico) {
    return res.status(400).json({ error: 'El motivo de ingreso / falla es obligatorio.' });
  }

  const debeDescontar = ESTADOS_DESCUENTAN_STOCK.has(estado);

  try {
    const nuevaOrdenId = await withTransaction(async (tx) => {
      const vehs = await tx.query('SELECT id FROM vehiculos WHERE id = $1 AND taller_id = $2', [
        vehiculo_id,
        req.tallerId
      ]);
      if (vehs.length === 0) {
        const err = new Error('El vehículo seleccionado no existe en tu taller.');
        err.statusCode = 404;
        throw err;
      }

      // Bloquear nueva orden si el mismo vehículo ya tiene otra orden por pagar (saldo pendiente > $0.00)
      const ordenesPrevias = await tx.query(
        `SELECT s.id, s.estado,
                (COALESCE(s.costo_piezas, 0) + COALESCE(s.costo_mano_obra, 0)) AS total_orden,
                COALESCE((SELECT SUM(p.monto) FROM pagos_servicio p WHERE p.servicio_id = s.id AND p.taller_id = s.taller_id), 0) AS total_pagado
         FROM servicios s
         WHERE s.taller_id = $1 AND s.vehiculo_id = $2 AND s.estado != 'Cotización'
         ORDER BY s.id DESC`,
        [req.tallerId, vehiculo_id]
      );
      const ordenConSaldo = ordenesPrevias.find((o) => {
        const totalO = Number((Number(o.total_orden) || 0).toFixed(2));
        const pagadoO = Number((Number(o.total_pagado) || 0).toFixed(2));
        return totalO - pagadoO > 0.009;
      });
      if (ordenConSaldo) {
        const saldoPend = Number(
          ((Number(ordenConSaldo.total_orden) || 0) - (Number(ordenConSaldo.total_pagado) || 0)).toFixed(2)
        );
        const err = new Error(
          `No se puede crear una nueva orden para este vehículo porque la orden #${ordenConSaldo.id} (${ordenConSaldo.estado}) tiene un saldo pendiente por pagar de $${saldoPend.toFixed(2)}. Liquida primero esa orden.`
        );
        err.statusCode = 400;
        throw err;
      }

      const refaccionesLista = await aplicarPreciosAutoritativosInventarioTx(tx, refaccionesEntrada, esAdmin, req.tallerId);
      const refacciones = JSON.stringify(refaccionesLista);
      const costo_piezas = calcularCostoPiezasDesdeRefacciones(refaccionesLista, req.body.costo_piezas);
      const mapaNuevo = debeDescontar ? extraerMapaCantidadesInventario(refaccionesLista) : new Map();

      if (mapaNuevo.size > 0) {
        await ajustarStockInventarioTx(tx, new Map(), mapaNuevo, req.tallerId);
      }

      const stock_descontado = debeDescontar ? 1 : 0;
      const rows = await tx.query(
        `INSERT INTO servicios (taller_id, vehiculo_id, fecha, diagnostico, trabajo_realizado, costo_piezas, costo_mano_obra, estado, refacciones, creado_por, proximo_servicio_fecha, proximo_servicio_km, proximo_motivo, aviso_enviado, kilometraje_ingreso, evidencias, mecanico_asignado, stock_descontado, inspeccion_dvi, porcentaje_comision, fecha_entrega, seguimiento_enviado)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 0, $14, $15, $16, $17, $18, $19, $20, 0)`,
        [
          req.tallerId,
          vehiculo_id,
          fecha,
          diagnostico,
          trabajo_realizado,
          costo_piezas,
          costo_mano_obra,
          estado,
          refacciones,
          creado_por,
          proximo_servicio_fecha,
          proximo_servicio_km,
          proximo_motivo,
          kilometraje_ingreso,
          evidencias,
          mecanico_asignado,
          stock_descontado,
          inspeccion_dvi,
          porcentaje_comision,
          fecha_entrega
        ]
      );

      await actualizarKilometrajeVehiculoSiMayor(vehiculo_id, kilometraje_ingreso, tx, req.tallerId);
      return rows[0]?.id;
    });

    res.json({ id: nuevaOrdenId, message: 'Orden registrada.' });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Error registrando orden:', err.message);
    res.status(500).json({ error: 'Error interno al guardar la orden de servicio.' });
  }
});

async function validarLiquidacionParaEntregaTx(tx, { srvId, vehiculoId, tallerId, estadoActual, estadoNuevo, costoTotal }) {
  if (estadoNuevo !== 'Entregado' || estadoActual === 'Entregado') return;
  const totalOrden = Number((Number(costoTotal) || 0).toFixed(2));
  if (totalOrden <= 0.009) return;

  const cliRows = await tx.query(
    `SELECT COALESCE(c.es_flotilla, 0) AS es_flotilla
     FROM vehiculos v
     JOIN clientes c ON c.id = v.cliente_id
     WHERE v.id = $1 AND v.taller_id = $2`,
    [vehiculoId, tallerId]
  );
  if (Number(cliRows[0]?.es_flotilla) === 1) return;

  const pagosRows = await tx.query(
    'SELECT COALESCE(SUM(monto), 0) AS total_pagado FROM pagos_servicio WHERE servicio_id = $1 AND taller_id = $2',
    [srvId, tallerId]
  );
  const totalPagado = Number((Number(pagosRows[0]?.total_pagado) || 0).toFixed(2));
  const saldoPendiente = Number((totalOrden - totalPagado).toFixed(2));
  if (saldoPendiente > 0.009) {
    const err = new Error(
      `No puedes pasar esta orden a Entregado porque el cliente tiene un saldo pendiente de $${saldoPendiente.toFixed(2)}. Liquida el pago primero (solo Flotillas / Empresas pueden entregarse con saldo pendiente).`
    );
    err.statusCode = 400;
    throw err;
  }
}

// Editar orden de servicio / cotización (aislado a req.tallerId)
router.put('/api/servicios/:id', verificarToken, verificarTaller, async (req, res) => {
  const esAdmin = req.usuario?.rol === 'admin';
  const srvId = parseInt(req.params.id, 10);
  const fechaRaw = String(req.body.fecha || '').trim();
  const fecha = fechaRaw ? fechaRaw : obtenerFechaLocalISO();
  const diagnostico = String(req.body.diagnostico || '').trim().slice(0, 1000);
  const trabajo_realizado = String(req.body.trabajo_realizado || '').trim().slice(0, 2000);
  const refaccionesEntrada = sanitizarRefaccionesLista(req.body.refacciones, 100);
  const costo_mano_obra = parseNumeroNoNegativo(req.body.costo_mano_obra, 0);
  const estado = ESTADOS_VALIDOS.includes(req.body.estado) ? req.body.estado : 'Cotización';
  const evidencias = sanitizarEvidencias(req.body.evidencias, 20, req.tallerId);
  const kilometraje_ingreso = parseEnteroNoNegativo(req.body.kilometraje_ingreso, 0);
  const mecanico_asignado = String(req.body.mecanico_asignado || '').trim().slice(0, 120);
  const editado_por = req.usuario?.username || 'usuario';

  const proximo_servicio_fecha = String(req.body.proximo_servicio_fecha || '').trim().slice(0, 20);
  const proximo_servicio_km = parseEnteroNoNegativo(req.body.proximo_servicio_km, 0);
  const proximo_motivo = String(req.body.proximo_motivo || '').trim().slice(0, 300);

  if (Number.isNaN(srvId)) {
    return res.status(400).json({ error: 'ID de orden inválido.' });
  }
  if (!esFechaISOSimple(fecha)) {
    return res.status(400).json({ error: 'La fecha de la orden no es válida (usa AAAA-MM-DD).' });
  }
  if (proximo_servicio_fecha && !esFechaISOSimple(proximo_servicio_fecha)) {
    return res.status(400).json({ error: 'La fecha del próximo mantenimiento no es válida (usa AAAA-MM-DD).' });
  }
  if (!diagnostico) {
    return res.status(400).json({ error: 'El motivo de ingreso / falla es obligatorio.' });
  }

  try {
    const publicIdsRemovidos = await withTransaction(async (tx) => {
      const selectSql = tx.usePostgres
        ? 'SELECT id, vehiculo_id, estado, refacciones, evidencias, stock_descontado, tiempo_inicio, tiempo_segundos, porcentaje_comision, fecha_entrega FROM servicios WHERE id = $1 AND taller_id = $2 FOR UPDATE'
        : 'SELECT id, vehiculo_id, estado, refacciones, evidencias, stock_descontado, tiempo_inicio, tiempo_segundos, porcentaje_comision, fecha_entrega FROM servicios WHERE id = $1 AND taller_id = $2';

      const existentes = await tx.query(selectSql, [srvId, req.tallerId]);
      if (existentes.length === 0) {
        const err = new Error('Orden de servicio no encontrada.');
        err.statusCode = 404;
        throw err;
      }

      const ordenActual = existentes[0];

      if (ordenActual.estado === 'Entregado' && !esAdmin) {
        const err = new Error('Solo un administrador puede modificar o revertir una orden ya entregada.');
        err.statusCode = 403;
        throw err;
      }

      // Impide que un empleado elimine evidencias ya guardadas enviando una lista reducida en PUT
      if (!esAdmin) {
        const parseListaEv = (raw) => {
          try {
            const p = typeof raw === 'string' ? JSON.parse(raw) : raw;
            return Array.isArray(p) ? p : [];
          } catch (e) {
            return [];
          }
        };
        const prevEvs = parseListaEv(ordenActual.evidencias);
        const newEvs = parseListaEv(evidencias);
        const newKeys = new Set(newEvs.map((ev) => String(ev?.public_id || ev?.url || '').trim()).filter(Boolean));
        const eliminoAlguna = prevEvs.some((ev) => {
          const k = String(ev?.public_id || ev?.url || '').trim();
          return k && !newKeys.has(k);
        });
        if (eliminoAlguna) {
          const err = new Error('Solo un administrador puede eliminar evidencias ya guardadas en una orden.');
          err.statusCode = 403;
          throw err;
        }
      }

      const refaccionesLista = await aplicarPreciosAutoritativosInventarioTx(tx, refaccionesEntrada, esAdmin, req.tallerId);
      const refacciones = JSON.stringify(refaccionesLista);
      const costo_piezas = calcularCostoPiezasDesdeRefacciones(refaccionesLista, req.body.costo_piezas);

      // Verificar pagos ya registrados para impedir bajar el total por debajo de lo cobrado o volver a Cotización
      const pagosSumRows = await tx.query(
        'SELECT COALESCE(SUM(monto), 0) AS total_pagado FROM pagos_servicio WHERE servicio_id = $1 AND taller_id = $2',
        [srvId, req.tallerId]
      );
      const totalPagado = Number((Number(pagosSumRows[0]?.total_pagado) || 0).toFixed(2));
      const nuevoTotal = Number((costo_piezas + costo_mano_obra).toFixed(2));

      if (totalPagado > 0 && estado === 'Cotización') {
        const err = new Error(
          `No puedes cambiar a Cotización la orden #${srvId} porque tiene $${totalPagado.toFixed(2)} en pagos registrados. Elimina primero los pagos en 💳 Pagos.`
        );
        err.statusCode = 400;
        throw err;
      }
      if (totalPagado > 0 && nuevoTotal < totalPagado - 0.009) {
        const err = new Error(
          `El nuevo total ($${nuevoTotal.toFixed(2)}) no puede ser menor al importe ya pagado ($${totalPagado.toFixed(2)}). Ajusta o elimina primero los pagos.`
        );
        err.statusCode = 400;
        throw err;
      }

      await validarLiquidacionParaEntregaTx(tx, {
        srvId,
        vehiculoId: ordenActual.vehiculo_id,
        tallerId: req.tallerId,
        estadoActual: ordenActual.estado,
        estadoNuevo: estado,
        costoTotal: nuevoTotal
      });

      const porcentaje_comision = esAdmin
        ? parseComisionOrden(req.body.porcentaje_comision)
        : Number(ordenActual.porcentaje_comision) || 0;

      const anteriorDescontado = Number(ordenActual.stock_descontado) === 1;
      const nuevoDescontado = ESTADOS_DESCUENTAN_STOCK.has(estado);

      const mapaAnterior = anteriorDescontado
        ? extraerMapaCantidadesInventario(ordenActual.refacciones)
        : new Map();
      const mapaNuevo = nuevoDescontado
        ? extraerMapaCantidadesInventario(refaccionesLista)
        : new Map();

      await ajustarStockInventarioTx(tx, mapaAnterior, mapaNuevo, req.tallerId);

      let tiempoInicioNuevo = String(ordenActual.tiempo_inicio || '').trim();
      let tiempoSegundosNuevo = Math.max(0, parseInt(ordenActual.tiempo_segundos, 10) || 0);
      if ((estado === 'Completado' || estado === 'Entregado') && tiempoInicioNuevo) {
        tiempoSegundosNuevo = calcularSegundosTotalesServicio(ordenActual);
        tiempoInicioNuevo = '';
      }

      let fechaEntregaNueva = String(ordenActual.fecha_entrega || '').trim();
      if (estado === 'Entregado') {
        if (!fechaEntregaNueva) fechaEntregaNueva = obtenerFechaLocalISO();
      } else {
        fechaEntregaNueva = '';
      }

      await tx.exec(
        `UPDATE servicios
         SET fecha = $1, diagnostico = $2, trabajo_realizado = $3, costo_piezas = $4, costo_mano_obra = $5,
             estado = $6, refacciones = $7, editado_por = $8, proximo_servicio_fecha = $9,
             proximo_servicio_km = $10, proximo_motivo = $11, kilometraje_ingreso = $12,
             evidencias = $13, mecanico_asignado = $14, stock_descontado = $15,
             porcentaje_comision = $16, tiempo_inicio = $17, tiempo_segundos = $18, fecha_entrega = $19
         WHERE id = $20 AND taller_id = $21`,
        [
          fecha,
          diagnostico,
          trabajo_realizado,
          costo_piezas,
          costo_mano_obra,
          estado,
          refacciones,
          editado_por,
          proximo_servicio_fecha,
          proximo_servicio_km,
          proximo_motivo,
          kilometraje_ingreso,
          evidencias,
          mecanico_asignado,
          nuevoDescontado ? 1 : 0,
          porcentaje_comision,
          tiempoInicioNuevo,
          tiempoSegundosNuevo,
          fechaEntregaNueva,
          srvId,
          req.tallerId
        ]
      );

      await actualizarKilometrajeVehiculoSiMayor(Number(ordenActual.vehiculo_id), kilometraje_ingreso, tx, req.tallerId);

      const idsAntes = extraerPublicIdsEvidencias(ordenActual.evidencias, req.tallerId);
      const idsDespues = new Set(extraerPublicIdsEvidencias(evidencias, req.tallerId));
      const candidatos = idsAntes.filter((id) => !idsDespues.has(id));
      const segurosParaBorrar = [];
      for (const pid of candidatos) {
        const patron = `%${escaparLike(pid)}%`;
        const otrasRefs = await tx.query(
          `SELECT id FROM servicios WHERE taller_id = $1 AND id != $2 AND evidencias LIKE $3 ESCAPE '!' LIMIT 1`,
          [req.tallerId, srvId, patron]
        );
        if (otrasRefs.length === 0) segurosParaBorrar.push(pid);
      }
      return segurosParaBorrar;
    });

    if (publicIdsRemovidos.length > 0) {
      destruirEvidenciasEnLote(publicIdsRemovidos, req.tallerId).catch(() => {});
    }

    await registrarAuditoria({
      req,
      accion: 'ORDEN_EDITADA',
      entidad: 'servicios',
      entidad_id: srvId,
      detalle: `Orden #${srvId} actualizada · Estado: ${estado} · Mano de obra: $${costo_mano_obra.toFixed(2)}`
    });

    res.json({ message: 'Servicio actualizado.' });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Error actualizando orden:', err.message);
    res.status(500).json({ error: 'Error interno al actualizar la orden de servicio.' });
  }
});

// Cambio rápido de estado (aislado a req.tallerId)
router.put('/api/servicios/:id/estado', verificarToken, verificarTaller, async (req, res) => {
  const esAdmin = req.usuario?.rol === 'admin';
  const srvId = parseInt(req.params.id, 10);
  const estado = String(req.body.estado || '').trim();
  const editado_por = req.usuario?.username || 'usuario';

  if (Number.isNaN(srvId) || !ESTADOS_VALIDOS.includes(estado)) {
    return res.status(400).json({ error: 'ID de orden o estado inválido.' });
  }

  try {
    const nuevoDescontado = ESTADOS_DESCUENTAN_STOCK.has(estado);

    await withTransaction(async (tx) => {
      const selectSql = tx.usePostgres
        ? 'SELECT id, vehiculo_id, estado, costo_piezas, costo_mano_obra, refacciones, stock_descontado, tiempo_inicio, tiempo_segundos, fecha_entrega FROM servicios WHERE id = $1 AND taller_id = $2 FOR UPDATE'
        : 'SELECT id, vehiculo_id, estado, costo_piezas, costo_mano_obra, refacciones, stock_descontado, tiempo_inicio, tiempo_segundos, fecha_entrega FROM servicios WHERE id = $1 AND taller_id = $2';

      const existentes = await tx.query(selectSql, [srvId, req.tallerId]);
      if (existentes.length === 0) {
        const err = new Error('Orden de servicio no encontrada.');
        err.statusCode = 404;
        throw err;
      }

      const ordenActual = existentes[0];
      if (ordenActual.estado === 'Entregado' && !esAdmin) {
        const err = new Error('Solo un administrador puede cambiar el estado de una orden ya entregada.');
        err.statusCode = 403;
        throw err;
      }

      if (estado === 'Cotización') {
        const pagosSumRows = await tx.query(
          'SELECT COALESCE(SUM(monto), 0) AS total_pagado FROM pagos_servicio WHERE servicio_id = $1 AND taller_id = $2',
          [srvId, req.tallerId]
        );
        const pagosTot = Number((Number(pagosSumRows[0]?.total_pagado) || 0).toFixed(2));
        if (pagosTot > 0) {
          const err = new Error(
            `No puedes regresar a Cotización la orden #${srvId} porque tiene $${pagosTot.toFixed(2)} en pagos registrados. Elimina primero los pagos en 💳 Pagos.`
          );
          err.statusCode = 400;
          throw err;
        }
      }

      const costoTotalOrden = Number(((Number(ordenActual.costo_piezas) || 0) + (Number(ordenActual.costo_mano_obra) || 0)).toFixed(2));
      await validarLiquidacionParaEntregaTx(tx, {
        srvId,
        vehiculoId: ordenActual.vehiculo_id,
        tallerId: req.tallerId,
        estadoActual: ordenActual.estado,
        estadoNuevo: estado,
        costoTotal: costoTotalOrden
      });

      const anteriorDescontado = Number(ordenActual.stock_descontado) === 1;

      if (anteriorDescontado !== nuevoDescontado) {
        const mapaAnterior = anteriorDescontado
          ? extraerMapaCantidadesInventario(ordenActual.refacciones)
          : new Map();
        const mapaNuevo = nuevoDescontado
          ? extraerMapaCantidadesInventario(ordenActual.refacciones)
          : new Map();
        await ajustarStockInventarioTx(tx, mapaAnterior, mapaNuevo, req.tallerId);
      }

      let tiempoInicioNuevo = String(ordenActual.tiempo_inicio || '').trim();
      let tiempoSegundosNuevo = Math.max(0, parseInt(ordenActual.tiempo_segundos, 10) || 0);
      if ((estado === 'Completado' || estado === 'Entregado') && tiempoInicioNuevo) {
        tiempoSegundosNuevo = calcularSegundosTotalesServicio(ordenActual);
        tiempoInicioNuevo = '';
      }

      let fechaEntregaNueva = String(ordenActual.fecha_entrega || '').trim();
      if (estado === 'Entregado') {
        if (!fechaEntregaNueva) fechaEntregaNueva = obtenerFechaLocalISO();
      } else {
        fechaEntregaNueva = '';
      }

      await tx.exec(
        'UPDATE servicios SET estado = $1, editado_por = $2, stock_descontado = $3, tiempo_inicio = $4, tiempo_segundos = $5, fecha_entrega = $6 WHERE id = $7 AND taller_id = $8',
        [estado, editado_por, nuevoDescontado ? 1 : 0, tiempoInicioNuevo, tiempoSegundosNuevo, fechaEntregaNueva, srvId, req.tallerId]
      );
    });

    await registrarAuditoria({
      req,
      accion: 'ORDEN_ESTADO',
      entidad: 'servicios',
      entidad_id: srvId,
      detalle: `Orden #${srvId} cambió a estado "${estado}".`
    });

    res.json({
      message: `Estado actualizado a ${estado}.`,
      stock_descontado: nuevoDescontado ? 1 : 0
    });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Error cambiando estado rápido:', err.message);
    res.status(500).json({ error: 'Error al cambiar el estado de la orden.' });
  }
});

// Guardar Inspección Digital Multipunto (DVI) de una orden del taller actual
router.put('/api/servicios/:id/dvi', verificarToken, verificarTaller, async (req, res) => {
  const srvId = parseInt(req.params.id, 10);
  if (Number.isNaN(srvId)) {
    return res.status(400).json({ error: 'ID de orden inválido.' });
  }

  const payload = req.body.inspeccion_dvi !== undefined ? req.body.inspeccion_dvi : req.body;
  const dviSanitizado = sanitizarInspeccionDVI({
    ...(typeof payload === 'string' ? (() => { try { return JSON.parse(payload); } catch (e) { return {}; } })() : payload),
    inspector: payload?.inspector || req.usuario?.username || 'taller'
  });

  if (!dviSanitizado) {
    return res.status(400).json({ error: 'Datos de inspección digital inválidos.' });
  }

  try {
    const esAdmin = req.usuario?.rol === 'admin';
    const existentes = await queryDB('SELECT id, estado FROM servicios WHERE id = $1 AND taller_id = $2', [
      srvId,
      req.tallerId
    ]);
    if (existentes.length === 0) {
      return res.status(404).json({ error: 'Orden de servicio no encontrada.' });
    }
    if (existentes[0].estado === 'Entregado' && !esAdmin) {
      return res.status(403).json({
        error: 'Solo un administrador puede modificar la inspección de una orden ya entregada.'
      });
    }

    await execDB(
      'UPDATE servicios SET inspeccion_dvi = $1, editado_por = $2 WHERE id = $3 AND taller_id = $4',
      [dviSanitizado, req.usuario?.username || 'usuario', srvId, req.tallerId]
    );
    res.json({
      message: 'Inspección digital multipunto guardada.',
      inspeccion_dvi: JSON.parse(dviSanitizado)
    });
  } catch (err) {
    console.error('Error guardando DVI:', err.message);
    res.status(500).json({ error: 'Error al guardar la inspección digital.' });
  }
});

// Endpoint retirado: la función de cronómetro de mecánicos fue deshabilitada en v2.4 (las columnas se conservan por compatibilidad DB)
router.put('/api/servicios/:id/tiempo', verificarToken, (req, res) => {
  return res.status(410).json({
    error: 'La función de cronómetro de mecánicos fue retirada del sistema.'
  });
});

// Eliminar orden de servicio (solo admin; devuelve stock si fue descontado y limpia fotos en Cloudinary)
router.delete('/api/servicios/:id', verificarToken, verificarAdmin, async (req, res) => {
  const srvId = parseInt(req.params.id, 10);
  if (Number.isNaN(srvId)) {
    return res.status(400).json({ error: 'ID de orden inválido.' });
  }

  try {
    const publicIdsLimpiar = await withTransaction(async (tx) => {
      const selectSql = tx.usePostgres
        ? 'SELECT id, refacciones, evidencias, stock_descontado FROM servicios WHERE id = $1 AND taller_id = $2 FOR UPDATE'
        : 'SELECT id, refacciones, evidencias, stock_descontado FROM servicios WHERE id = $1 AND taller_id = $2';

      const existentes = await tx.query(selectSql, [srvId, req.tallerId]);
      if (existentes.length === 0) {
        const err = new Error('Orden de servicio no encontrada.');
        err.statusCode = 404;
        throw err;
      }

      const orden = existentes[0];
      if (Number(orden.stock_descontado) === 1) {
        const mapaDevolver = extraerMapaCantidadesInventario(orden.refacciones);
        if (mapaDevolver.size > 0) {
          await ajustarStockInventarioTx(tx, mapaDevolver, new Map(), req.tallerId);
        }
      }

      // Limpieza explícita de pagos y desvinculación de gastos antes de eliminar la orden (sin depender solo de FK CASCADE)
      await tx.exec('DELETE FROM pagos_servicio WHERE servicio_id = $1 AND taller_id = $2', [srvId, req.tallerId]);
      await tx.exec('UPDATE gastos_taller SET servicio_id = NULL WHERE servicio_id = $1 AND taller_id = $2', [
        srvId,
        req.tallerId
      ]);
      await tx.exec('DELETE FROM servicios WHERE id = $1 AND taller_id = $2', [srvId, req.tallerId]);
      return extraerPublicIdsEvidencias(orden.evidencias, req.tallerId);
    });

    destruirEvidenciasEnLote(publicIdsLimpiar, req.tallerId).catch(() => {});
    await registrarAuditoria({
      req,
      accion: 'ORDEN_ELIMINADA',
      entidad: 'servicios',
      entidad_id: srvId,
      detalle: `Orden #${srvId} eliminada permanentemente.`
    });
    res.json({ message: 'Orden eliminada correctamente.' });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Error eliminando orden:', err.message);
    res.status(500).json({ error: 'Error al eliminar la orden.' });
  }
});

// Alertas de mantenimiento preventivo del taller actual
router.get('/api/alertas/mantenimiento', verificarToken, verificarTaller, async (req, res) => {
  const DIAS_ANTICIPACION_DEFAULT = 45;
  const rawDias = String(req.query.dias || '').trim().toLowerCase();
  const mostrarTodos = rawDias === 'todos' || rawDias === 'all';

  let filtroFechaSQL = '';
  const params = [req.tallerId];
  if (!mostrarTodos) {
    const parsed = parseInt(rawDias, 10);
    const dias =
      !Number.isNaN(parsed) && parsed >= 0 && parsed <= 3650
        ? parsed
        : DIAS_ANTICIPACION_DEFAULT;
    const fechaLimite = sumarDiasAFechaLocalISO(dias);
    params.push(fechaLimite);
    filtroFechaSQL = 'AND s.proximo_servicio_fecha <= $2';
  }

  try {
    const rows = await queryDB(
      `SELECT s.id AS servicio_id, s.fecha AS ultimo_servicio_fecha, s.diagnostico,
              s.proximo_servicio_fecha, s.proximo_servicio_km, s.proximo_motivo, s.aviso_enviado,
              v.id AS vehiculo_id, v.marca, v.modelo, v.anio, v.placas, v.kilometraje,
              c.id AS cliente_id, c.nombre AS cliente_nombre, c.telefono AS cliente_telefono
       FROM servicios s
       JOIN vehiculos v ON s.vehiculo_id = v.id
       JOIN clientes c ON v.cliente_id = c.id
       WHERE s.taller_id = $1
         AND s.proximo_servicio_fecha IS NOT NULL
         AND TRIM(s.proximo_servicio_fecha) != ''
         ${filtroFechaSQL}
         AND s.estado != 'Cotización'
         AND NOT EXISTS (
           SELECT 1
           FROM servicios s2
           WHERE s2.taller_id = s.taller_id
             AND s2.vehiculo_id = s.vehiculo_id
             AND s2.id != s.id
             AND s2.estado != 'Cotización'
             AND (s2.fecha > s.fecha OR (s2.fecha = s.fecha AND s2.id > s.id))
             AND (
               s2.fecha >= s.proximo_servicio_fecha
               OR (
                 s2.proximo_servicio_fecha IS NOT NULL
                 AND TRIM(s2.proximo_servicio_fecha) != ''
                 AND s2.proximo_servicio_fecha > s.proximo_servicio_fecha
               )
             )
         )
       ORDER BY s.aviso_enviado ASC, s.proximo_servicio_fecha ASC`,
      params
    );
    res.json(rows);
  } catch (err) {
    console.error('Error obteniendo alertas:', err.message);
    res.status(500).json({ error: 'Error al consultar las alertas de mantenimiento.' });
  }
});

router.put('/api/servicios/:id/aviso-enviado', verificarToken, verificarTaller, async (req, res) => {
  const srvId = parseInt(req.params.id, 10);
  const enviado = req.body.enviado ? 1 : 0;
  if (Number.isNaN(srvId)) return res.status(400).json({ error: 'ID de servicio inválido.' });

  try {
    const result = await execDB('UPDATE servicios SET aviso_enviado = $1 WHERE id = $2 AND taller_id = $3', [
      enviado,
      srvId,
      req.tallerId
    ]);
    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Servicio no encontrado.' });
    }
    res.json({ message: 'Estado de recordatorio actualizado.' });
  } catch (err) {
    console.error('Error marcando aviso:', err.message);
    res.status(500).json({ error: 'Error al actualizar el estado del aviso.' });
  }
});

// Seguimiento post-servicio del taller actual
router.get('/api/alertas/post-servicio', verificarToken, verificarTaller, async (req, res) => {
  const fechaDesde = sumarDiasAFechaLocalISO(-30);
  const fechaHoy = obtenerFechaLocalISO();

  try {
    const rows = await queryDB(
      `SELECT s.id AS servicio_id, s.fecha, s.fecha_entrega, s.diagnostico, s.trabajo_realizado,
              s.mecanico_asignado, s.seguimiento_enviado, s.costo_piezas, s.costo_mano_obra,
              v.id AS vehiculo_id, v.marca, v.modelo, v.anio, v.placas,
              c.id AS cliente_id, c.nombre AS cliente_nombre, c.telefono AS cliente_telefono
       FROM servicios s
       JOIN vehiculos v ON s.vehiculo_id = v.id
       JOIN clientes c ON v.cliente_id = c.id
       WHERE s.taller_id = $1
         AND s.estado = 'Entregado'
         AND (CASE WHEN s.fecha_entrega IS NOT NULL AND TRIM(s.fecha_entrega) != '' THEN s.fecha_entrega ELSE s.fecha END) >= $2
         AND (CASE WHEN s.fecha_entrega IS NOT NULL AND TRIM(s.fecha_entrega) != '' THEN s.fecha_entrega ELSE s.fecha END) <= $3
       ORDER BY COALESCE(s.seguimiento_enviado, 0) ASC,
                (CASE WHEN s.fecha_entrega IS NOT NULL AND TRIM(s.fecha_entrega) != '' THEN s.fecha_entrega ELSE s.fecha END) DESC,
                s.id DESC
       LIMIT 100`,
      [req.tallerId, fechaDesde, fechaHoy]
    );

    res.json(
      rows.map(r => ({
        ...r,
        fecha_entrega_efectiva: (r.fecha_entrega && String(r.fecha_entrega).trim()) || r.fecha,
        seguimiento_enviado: Number(r.seguimiento_enviado) === 1 ? 1 : 0
      }))
    );
  } catch (err) {
    console.error('Error obteniendo seguimientos post-servicio:', err.message);
    res.status(500).json({ error: 'Error al consultar el seguimiento post-servicio.' });
  }
});

router.put('/api/servicios/:id/seguimiento-enviado', verificarToken, verificarTaller, async (req, res) => {
  const srvId = parseInt(req.params.id, 10);
  const enviado = req.body.enviado ? 1 : 0;
  if (Number.isNaN(srvId)) return res.status(400).json({ error: 'ID de servicio inválido.' });

  try {
    const result = await execDB(
      'UPDATE servicios SET seguimiento_enviado = $1 WHERE id = $2 AND taller_id = $3',
      [enviado, srvId, req.tallerId]
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Servicio no encontrado.' });
    }
    res.json({ message: 'Estado de seguimiento actualizado.' });
  } catch (err) {
    console.error('Error marcando seguimiento:', err.message);
    res.status(500).json({ error: 'Error al actualizar el seguimiento post-servicio.' });
  }
});

// Tablero visual de patio del taller actual
router.get('/api/servicios/patio/tablero', verificarToken, verificarTaller, async (req, res) => {
  try {
    const [resumenRows, activosRows] = await Promise.all([
      queryDB(
        `SELECT s.estado,
                COUNT(*) AS cantidad,
                COALESCE(SUM(COALESCE(s.costo_piezas, 0) + COALESCE(s.costo_mano_obra, 0)), 0) AS total
         FROM servicios s
         JOIN vehiculos v ON s.vehiculo_id = v.id
         JOIN clientes c ON v.cliente_id = c.id
         WHERE s.taller_id = $1
         GROUP BY s.estado`,
        [req.tallerId]
      ),
      queryDB(
        `SELECT s.id AS servicio_id, s.fecha, s.diagnostico, s.trabajo_realizado, s.costo_piezas, s.costo_mano_obra,
                s.estado, s.refacciones, s.creado_por, s.editado_por, s.kilometraje_ingreso, s.mecanico_asignado,
                s.tiempo_inicio, s.tiempo_segundos, s.porcentaje_comision,
                ${SQL_EVIDENCIAS_COUNT} AS evidencias_count,
                ${SQL_TOTAL_PAGADO} AS total_pagado,
                ${SQL_TIENE_DVI} AS tiene_dvi,
                v.id AS vehiculo_id, v.marca, v.modelo, v.anio, v.placas, v.kilometraje,
                c.id AS cliente_id, c.nombre AS cliente_nombre, c.telefono AS cliente_telefono, c.es_flotilla
         FROM servicios s
         JOIN vehiculos v ON s.vehiculo_id = v.id
         JOIN clientes c ON v.cliente_id = c.id
         WHERE s.taller_id = $1 AND s.estado IN ('Cotización', 'En Proceso', 'Completado')
         ORDER BY s.fecha DESC, s.id DESC`,
        [req.tallerId]
      )
    ]);

    const conteos = {};
    const montos = {};
    ESTADOS_VALIDOS.forEach(est => {
      conteos[est] = 0;
      montos[est] = 0;
    });

    resumenRows.forEach(row => {
      const est = row.estado;
      if (ESTADOS_VALIDOS.includes(est)) {
        conteos[est] = Number(row.cantidad) || 0;
        montos[est] = Number((Number(row.total) || 0).toFixed(2));
      }
    });

    const activos = activosRows.map(row => ({
      ...row,
      evidencias_count: Math.max(0, Number(row.evidencias_count) || 0),
      total_pagado: Number((Number(row.total_pagado) || 0).toFixed(2)),
      tiene_dvi: Number(row.tiene_dvi) === 1,
      es_flotilla: Number(row.es_flotilla) === 1,
      tiempo_segundos: Math.max(0, Number(row.tiempo_segundos) || 0)
    }));

    res.json({ conteos, montos, activos });
  } catch (err) {
    console.error('Error cargando tablero de patio:', err.message);
    res.status(500).json({ error: 'Error al consultar el tablero de patio.' });
  }
});

// Control de patio en Vista Lista del taller actual
router.get('/api/servicios/estado/:estado', verificarToken, verificarTaller, async (req, res) => {
  const estado = req.params.estado;
  if (!ESTADOS_VALIDOS.includes(estado)) {
    return res.status(400).json({ error: 'Estado de servicio no válido.' });
  }

  const usarPaginacion = req.query.page !== undefined || req.query.limit !== undefined;
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
  const offset = (page - 1) * limit;

  const termino = String(req.query.q || '').trim();
  const mecanicoFiltro = String(req.query.mecanico || 'todos').trim();
  const orden = String(req.query.orden || 'recientes').trim();
  const filtroPago = String(req.query.pago || 'todos').trim().toLowerCase();

  const condiciones = ['s.taller_id = $1', 's.estado = $2'];
  const params = [req.tallerId, estado];

  if (filtroPago === 'por_pagar' || filtroPago === 'pendiente') {
    condiciones.push(
      `((COALESCE(s.costo_piezas, 0) + COALESCE(s.costo_mano_obra, 0)) > 0 AND (${SQL_TOTAL_PAGADO}) < (COALESCE(s.costo_piezas, 0) + COALESCE(s.costo_mano_obra, 0) - 0.009))`
    );
  } else if (filtroPago === 'pagado' || filtroPago === 'pagados') {
    condiciones.push(
      `((COALESCE(s.costo_piezas, 0) + COALESCE(s.costo_mano_obra, 0)) <= 0 OR (${SQL_TOTAL_PAGADO}) >= (COALESCE(s.costo_piezas, 0) + COALESCE(s.costo_mano_obra, 0) - 0.009))`
    );
  }

  if (mecanicoFiltro && mecanicoFiltro !== 'todos') {
    if (mecanicoFiltro === '__SIN_ASIGNAR__') {
      condiciones.push(`(s.mecanico_asignado IS NULL OR TRIM(s.mecanico_asignado) = '')`);
    } else {
      params.push(mecanicoFiltro.toLowerCase());
      condiciones.push(`LOWER(TRIM(COALESCE(s.mecanico_asignado, ''))) = $${params.length}`);
    }
  }

  if (termino) {
    const patron = `%${escaparLike(termino)}%`;
    params.push(patron);
    const idx = params.length;
    condiciones.push(`(
      LOWER('#' || CAST(s.id AS TEXT)) LIKE LOWER($${idx}) ESCAPE '!'
      OR LOWER(COALESCE(v.placas, '')) LIKE LOWER($${idx}) ESCAPE '!'
      OR LOWER(COALESCE(v.vin, '')) LIKE LOWER($${idx}) ESCAPE '!'
      OR LOWER(COALESCE(v.marca, '') || ' ' || COALESCE(v.modelo, '') || ' ' || COALESCE(CAST(v.anio AS TEXT), '')) LIKE LOWER($${idx}) ESCAPE '!'
      OR LOWER(COALESCE(c.nombre, '')) LIKE LOWER($${idx}) ESCAPE '!'
      OR LOWER(COALESCE(c.telefono, '')) LIKE LOWER($${idx}) ESCAPE '!'
      OR LOWER(COALESCE(s.diagnostico, '')) LIKE LOWER($${idx}) ESCAPE '!'
      OR LOWER(COALESCE(s.mecanico_asignado, '')) LIKE LOWER($${idx}) ESCAPE '!'
    )`);
  }

  let orderBySql = 'ORDER BY s.fecha DESC, s.id DESC';
  if (orden === 'antiguos') {
    orderBySql = 'ORDER BY s.fecha ASC, s.id ASC';
  } else if (orden === 'monto') {
    orderBySql = 'ORDER BY (COALESCE(s.costo_piezas, 0) + COALESCE(s.costo_mano_obra, 0)) DESC, s.id DESC';
  }

  const whereSQL = `WHERE ${condiciones.join(' AND ')}`;
  const baseSelect = `
    SELECT s.id AS servicio_id, s.fecha, s.diagnostico, s.trabajo_realizado, s.costo_piezas, s.costo_mano_obra,
           s.estado, s.refacciones, s.creado_por, s.editado_por, s.kilometraje_ingreso, s.mecanico_asignado,
           s.tiempo_inicio, s.tiempo_segundos, s.porcentaje_comision,
           ${SQL_EVIDENCIAS_COUNT} AS evidencias_count,
           ${SQL_TOTAL_PAGADO} AS total_pagado,
           ${SQL_TIENE_DVI} AS tiene_dvi,
           v.id AS vehiculo_id, v.marca, v.modelo, v.anio, v.placas, v.kilometraje,
           c.id AS cliente_id, c.nombre AS cliente_nombre, c.telefono AS cliente_telefono, c.es_flotilla
    FROM servicios s
    JOIN vehiculos v ON s.vehiculo_id = v.id
    JOIN clientes c ON v.cliente_id = c.id
    ${whereSQL}
    ${orderBySql}`;

  const mapearFilas = (rows) =>
    rows.map(row => ({
      ...row,
      evidencias_count: Math.max(0, Number(row.evidencias_count) || 0),
      total_pagado: Number((Number(row.total_pagado) || 0).toFixed(2)),
      tiene_dvi: Number(row.tiene_dvi) === 1,
      es_flotilla: Number(row.es_flotilla) === 1,
      tiempo_segundos: Math.max(0, Number(row.tiempo_segundos) || 0)
    }));

  try {
    if (usarPaginacion) {
      const limitIdx = params.length + 1;
      const offsetIdx = params.length + 2;
      const [countRows, rows] = await Promise.all([
        queryDB(
          `SELECT COUNT(*) AS total
           FROM servicios s
           JOIN vehiculos v ON s.vehiculo_id = v.id
           JOIN clientes c ON v.cliente_id = c.id
           ${whereSQL}`,
          params
        ),
        queryDB(`${baseSelect} LIMIT $${limitIdx} OFFSET $${offsetIdx}`, [...params, limit, offset])
      ]);

      const total = Number(countRows[0]?.total || 0);
      const total_pages = Math.max(1, Math.ceil(total / limit));

      return res.json({
        items: mapearFilas(rows),
        paginacion: { page, limit, total, total_pages }
      });
    }

    const rows = await queryDB(`${baseSelect} LIMIT 500`, params);
    res.json(mapearFilas(rows));
  } catch (err) {
    console.error('Error filtrando por estado:', err.message);
    res.status(500).json({ error: 'Error al consultar órdenes por estado.' });
  }
});

module.exports = router;
