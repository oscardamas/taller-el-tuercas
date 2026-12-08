const express = require('express');
const { ESTADOS_VALIDOS, ESTADOS_DESCUENTAN_STOCK } = require('../config/env');
const {
  queryDB,
  execDB,
  withTransaction,
  actualizarKilometrajeVehiculoSiMayor
} = require('../db');
const { verificarToken, verificarAdmin } = require('../middleware/auth');
const { uploadMiddleware, validarImagenReal } = require('../middleware/upload');
const {
  obtenerFechaLocalISO,
  sumarDiasAFechaLocalISO,
  esPublicIdEvidenciaValido,
  sanitizarRefaccionesLista,
  calcularCostoPiezasDesdeRefacciones,
  extraerMapaCantidadesInventario,
  sanitizarEvidencias,
  extraerPublicIdsEvidencias,
  parseEnteroNoNegativo
} = require('../utils/validators');
const { ajustarStockInventarioTx } = require('../services/inventory.service');
const {
  cloudinaryConfigurado,
  subirBufferACloudinary,
  destruirPublicIdSeguro,
  destruirEvidenciasEnLote
} = require('../services/cloudinary.service');

const router = express.Router();

// Expresión SQL segura (PostgreSQL y SQLite) para contar evidencias sin transferir blobs Base64
const SQL_EVIDENCIAS_COUNT = `(LENGTH(COALESCE(s.evidencias, '')) - LENGTH(REPLACE(COALESCE(s.evidencias, ''), '"url":"', ''))) / 7`;

// Sugerencias de mecánicos (autocompletado en órdenes y filtros)
router.get('/api/mecanicos/lista', verificarToken, async (req, res) => {
  try {
    const [mecsSrv, users] = await Promise.all([
      queryDB(
        `SELECT DISTINCT mecanico_asignado AS nombre FROM servicios WHERE mecanico_asignado IS NOT NULL AND TRIM(mecanico_asignado) != '' ORDER BY mecanico_asignado ASC`
      ),
      queryDB(`SELECT username AS nombre FROM usuarios ORDER BY username ASC`)
    ]);

    const mapa = new Map();
    [...mecsSrv, ...users].forEach(item => {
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

// Subida de evidencias fotográficas (con validación real de magic bytes)
router.post('/api/evidencias/upload', verificarToken, (req, res) => {
  if (!uploadMiddleware) {
    return res.status(500).json({ error: 'Módulo de subida (multer) no instalado. Ejecuta npm install.' });
  }

  uploadMiddleware.single('imagen')(req, res, async (err) => {
    if (err) {
      return res.status(400).json({ error: err.message || 'Error al procesar la imagen.' });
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
          folder: 'tutallermecanicomx/evidencias',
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

// Eliminación controlada de evidencia en Cloudinary (invocada al guardar borrados o cancelar subidas temporales)
router.post('/api/evidencias/eliminar', verificarToken, async (req, res) => {
  const publicId = String(req.body.public_id || '').trim();
  if (!publicId) {
    return res.json({ message: 'Eliminación local lista.' });
  }
  if (!esPublicIdEvidenciaValido(publicId)) {
    return res.status(400).json({ error: 'ID de evidencia no permitido.' });
  }
  if (!cloudinaryConfigurado) {
    return res.json({ message: 'Eliminación local lista.' });
  }
  const borrado = await destruirPublicIdSeguro(publicId, 'evidencia');
  res.json({
    message: borrado
      ? 'Imagen eliminada de la nube.'
      : 'No se pudo borrar en nube, pero se desvinculará de la orden.'
  });
});

// Crear orden de servicio / cotización (transaccional + recálculo de costo_piezas en servidor)
router.post('/api/servicios', verificarToken, async (req, res) => {
  const vehiculo_id = parseInt(req.body.vehiculo_id, 10);
  const fecha = String(req.body.fecha || obtenerFechaLocalISO()).trim().slice(0, 50);
  const diagnostico = String(req.body.diagnostico || '').trim();
  const trabajo_realizado = String(req.body.trabajo_realizado || '').trim();
  const refaccionesLista = sanitizarRefaccionesLista(req.body.refacciones, 100);
  const refacciones = JSON.stringify(refaccionesLista);
  const costo_piezas = calcularCostoPiezasDesdeRefacciones(refaccionesLista, req.body.costo_piezas);
  const costo_mano_obra = Number(Math.max(0, parseFloat(req.body.costo_mano_obra) || 0).toFixed(2));
  const estado = ESTADOS_VALIDOS.includes(req.body.estado) ? req.body.estado : 'En Proceso';
  const evidencias = sanitizarEvidencias(req.body.evidencias, 20);
  const kilometraje_ingreso = parseEnteroNoNegativo(req.body.kilometraje_ingreso, 0);
  const mecanico_asignado = String(req.body.mecanico_asignado || '').trim().slice(0, 120);
  const creado_por = req.usuario?.username || 'usuario';

  const proximo_servicio_fecha = String(req.body.proximo_servicio_fecha || '').trim().slice(0, 50);
  const proximo_servicio_km = parseEnteroNoNegativo(req.body.proximo_servicio_km, 0);
  const proximo_motivo = String(req.body.proximo_motivo || '').trim();

  if (Number.isNaN(vehiculo_id)) {
    return res.status(400).json({ error: 'No se identificó el vehículo para esta orden.' });
  }
  if (!diagnostico) {
    return res.status(400).json({ error: 'El motivo de ingreso / falla es obligatorio.' });
  }

  const debeDescontar = ESTADOS_DESCUENTAN_STOCK.has(estado);
  const mapaNuevo = debeDescontar ? extraerMapaCantidadesInventario(refaccionesLista) : new Map();

  try {
    const nuevaOrdenId = await withTransaction(async (tx) => {
      const vehs = await tx.query('SELECT id FROM vehiculos WHERE id = $1', [vehiculo_id]);
      if (vehs.length === 0) {
        const err = new Error('El vehículo seleccionado no existe.');
        err.statusCode = 404;
        throw err;
      }

      if (mapaNuevo.size > 0) {
        await ajustarStockInventarioTx(tx, new Map(), mapaNuevo);
      }

      const stock_descontado = debeDescontar ? 1 : 0;
      const rows = await tx.query(
        `INSERT INTO servicios (vehiculo_id, fecha, diagnostico, trabajo_realizado, costo_piezas, costo_mano_obra, estado, refacciones, creado_por, proximo_servicio_fecha, proximo_servicio_km, proximo_motivo, aviso_enviado, kilometraje_ingreso, evidencias, mecanico_asignado, stock_descontado)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 0, $13, $14, $15, $16)`,
        [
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
          stock_descontado
        ]
      );

      await actualizarKilometrajeVehiculoSiMayor(vehiculo_id, kilometraje_ingreso, tx);
      return rows[0]?.id;
    });

    res.json({ id: nuevaOrdenId, message: 'Orden registrada.' });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Error registrando orden:', err.message);
    res.status(500).json({ error: `Error al guardar la orden (${err.code || 'DB'}).` });
  }
});

// Editar orden de servicio / cotización (transaccional + bloqueo de fila + recálculo de costo_piezas)
router.put('/api/servicios/:id', verificarToken, async (req, res) => {
  const srvId = parseInt(req.params.id, 10);
  const fecha = String(req.body.fecha || obtenerFechaLocalISO()).trim().slice(0, 50);
  const diagnostico = String(req.body.diagnostico || '').trim();
  const trabajo_realizado = String(req.body.trabajo_realizado || '').trim();
  const refaccionesLista = sanitizarRefaccionesLista(req.body.refacciones, 100);
  const refacciones = JSON.stringify(refaccionesLista);
  const costo_piezas = calcularCostoPiezasDesdeRefacciones(refaccionesLista, req.body.costo_piezas);
  const costo_mano_obra = Number(Math.max(0, parseFloat(req.body.costo_mano_obra) || 0).toFixed(2));
  const estado = ESTADOS_VALIDOS.includes(req.body.estado) ? req.body.estado : 'En Proceso';
  const evidencias = sanitizarEvidencias(req.body.evidencias, 20);
  const kilometraje_ingreso = parseEnteroNoNegativo(req.body.kilometraje_ingreso, 0);
  const mecanico_asignado = String(req.body.mecanico_asignado || '').trim().slice(0, 120);
  const editado_por = req.usuario?.username || 'usuario';

  const proximo_servicio_fecha = String(req.body.proximo_servicio_fecha || '').trim().slice(0, 50);
  const proximo_servicio_km = parseEnteroNoNegativo(req.body.proximo_servicio_km, 0);
  const proximo_motivo = String(req.body.proximo_motivo || '').trim();

  if (Number.isNaN(srvId)) {
    return res.status(400).json({ error: 'ID de orden inválido.' });
  }
  if (!diagnostico) {
    return res.status(400).json({ error: 'El motivo de ingreso / falla es obligatorio.' });
  }

  try {
    await withTransaction(async (tx) => {
      const selectSql = tx.usePostgres
        ? 'SELECT id, vehiculo_id, estado, refacciones, stock_descontado FROM servicios WHERE id = $1 FOR UPDATE'
        : 'SELECT id, vehiculo_id, estado, refacciones, stock_descontado FROM servicios WHERE id = $1';

      const existentes = await tx.query(selectSql, [srvId]);
      if (existentes.length === 0) {
        const err = new Error('Orden de servicio no encontrada.');
        err.statusCode = 404;
        throw err;
      }

      const ordenActual = existentes[0];
      const anteriorDescontado = Number(ordenActual.stock_descontado) === 1;
      const nuevoDescontado = ESTADOS_DESCUENTAN_STOCK.has(estado);

      const mapaAnterior = anteriorDescontado
        ? extraerMapaCantidadesInventario(ordenActual.refacciones)
        : new Map();
      const mapaNuevo = nuevoDescontado
        ? extraerMapaCantidadesInventario(refaccionesLista)
        : new Map();

      await ajustarStockInventarioTx(tx, mapaAnterior, mapaNuevo);

      await tx.exec(
        `UPDATE servicios
         SET fecha = $1, diagnostico = $2, trabajo_realizado = $3, costo_piezas = $4, costo_mano_obra = $5,
             estado = $6, refacciones = $7, editado_por = $8, proximo_servicio_fecha = $9,
             proximo_servicio_km = $10, proximo_motivo = $11, kilometraje_ingreso = $12,
             evidencias = $13, mecanico_asignado = $14, stock_descontado = $15
         WHERE id = $16`,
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
          srvId
        ]
      );

      // Usa siempre el vehiculo_id real de la orden en BD
      await actualizarKilometrajeVehiculoSiMayor(Number(ordenActual.vehiculo_id), kilometraje_ingreso, tx);
    });

    res.json({ message: 'Servicio actualizado.' });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Error actualizando orden:', err.message);
    res.status(500).json({ error: `Error al actualizar la orden (${err.code || 'DB'}).` });
  }
});

// Cambio rápido de estado (transaccional + descuento/devolución automática de stock)
router.put('/api/servicios/:id/estado', verificarToken, async (req, res) => {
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
        ? 'SELECT id, estado, refacciones, stock_descontado FROM servicios WHERE id = $1 FOR UPDATE'
        : 'SELECT id, estado, refacciones, stock_descontado FROM servicios WHERE id = $1';

      const existentes = await tx.query(selectSql, [srvId]);
      if (existentes.length === 0) {
        const err = new Error('Orden de servicio no encontrada.');
        err.statusCode = 404;
        throw err;
      }

      const ordenActual = existentes[0];
      const anteriorDescontado = Number(ordenActual.stock_descontado) === 1;

      if (anteriorDescontado !== nuevoDescontado) {
        const mapaAnterior = anteriorDescontado
          ? extraerMapaCantidadesInventario(ordenActual.refacciones)
          : new Map();
        const mapaNuevo = nuevoDescontado
          ? extraerMapaCantidadesInventario(ordenActual.refacciones)
          : new Map();
        await ajustarStockInventarioTx(tx, mapaAnterior, mapaNuevo);
      }

      await tx.exec(
        'UPDATE servicios SET estado = $1, editado_por = $2, stock_descontado = $3 WHERE id = $4',
        [estado, editado_por, nuevoDescontado ? 1 : 0, srvId]
      );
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

// Eliminar orden de servicio (solo admin; devuelve stock si fue descontado y limpia fotos en Cloudinary)
router.delete('/api/servicios/:id', verificarToken, verificarAdmin, async (req, res) => {
  const srvId = parseInt(req.params.id, 10);
  if (Number.isNaN(srvId)) {
    return res.status(400).json({ error: 'ID de orden inválido.' });
  }

  try {
    const publicIdsLimpiar = await withTransaction(async (tx) => {
      const selectSql = tx.usePostgres
        ? 'SELECT id, refacciones, evidencias, stock_descontado FROM servicios WHERE id = $1 FOR UPDATE'
        : 'SELECT id, refacciones, evidencias, stock_descontado FROM servicios WHERE id = $1';

      const existentes = await tx.query(selectSql, [srvId]);
      if (existentes.length === 0) {
        const err = new Error('Orden de servicio no encontrada.');
        err.statusCode = 404;
        throw err;
      }

      const orden = existentes[0];
      if (Number(orden.stock_descontado) === 1) {
        const mapaDevolver = extraerMapaCantidadesInventario(orden.refacciones);
        if (mapaDevolver.size > 0) {
          await ajustarStockInventarioTx(tx, mapaDevolver, new Map());
        }
      }

      await tx.exec('DELETE FROM servicios WHERE id = $1', [srvId]);
      return extraerPublicIdsEvidencias(orden.evidencias);
    });

    destruirEvidenciasEnLote(publicIdsLimpiar).catch(() => {});
    console.log(`[AUDIT] Orden #${srvId} eliminada por ${req.usuario.username}.`);
    res.json({ message: 'Orden eliminada correctamente.' });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Error eliminando orden:', err.message);
    res.status(500).json({ error: 'Error al eliminar la orden.' });
  }
});

// Alertas de mantenimiento (excluye Cotizaciones y recordatorios ya superados por visitas posteriores)
router.get('/api/alertas/mantenimiento', verificarToken, async (req, res) => {
  const DIAS_ANTICIPACION = 15;
  const fechaLimite = sumarDiasAFechaLocalISO(DIAS_ANTICIPACION);

  try {
    const rows = await queryDB(
      `SELECT s.id AS servicio_id, s.fecha AS ultimo_servicio_fecha, s.diagnostico,
              s.proximo_servicio_fecha, s.proximo_servicio_km, s.proximo_motivo, s.aviso_enviado,
              v.id AS vehiculo_id, v.marca, v.modelo, v.anio, v.placas, v.kilometraje,
              c.id AS cliente_id, c.nombre AS cliente_nombre, c.telefono AS cliente_telefono
       FROM servicios s
       JOIN vehiculos v ON s.vehiculo_id = v.id
       JOIN clientes c ON v.cliente_id = c.id
       WHERE s.proximo_servicio_fecha IS NOT NULL
         AND TRIM(s.proximo_servicio_fecha) != ''
         AND s.proximo_servicio_fecha <= $1
         AND s.estado != 'Cotización'
         AND NOT EXISTS (
           SELECT 1
           FROM servicios s2
           WHERE s2.vehiculo_id = s.vehiculo_id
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
      [fechaLimite]
    );
    res.json(rows);
  } catch (err) {
    console.error('Error obteniendo alertas:', err.message);
    res.status(500).json({ error: 'Error al consultar las alertas de mantenimiento.' });
  }
});

router.put('/api/servicios/:id/aviso-enviado', verificarToken, async (req, res) => {
  const srvId = parseInt(req.params.id, 10);
  const enviado = req.body.enviado ? 1 : 0;
  if (Number.isNaN(srvId)) return res.status(400).json({ error: 'ID de servicio inválido.' });

  try {
    const result = await execDB('UPDATE servicios SET aviso_enviado = $1 WHERE id = $2', [enviado, srvId]);
    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Servicio no encontrado.' });
    }
    res.json({ message: 'Estado de recordatorio actualizado.' });
  } catch (err) {
    console.error('Error marcando aviso:', err.message);
    res.status(500).json({ error: 'Error al actualizar el estado del aviso.' });
  }
});

// Tablero visual de patio (conteos + órdenes activas SIN transferir columna evidencias/Base64)
router.get('/api/servicios/patio/tablero', verificarToken, async (req, res) => {
  try {
    const [resumenRows, activosRows] = await Promise.all([
      queryDB(
        `SELECT s.estado,
                COUNT(*) AS cantidad,
                COALESCE(SUM(COALESCE(s.costo_piezas, 0) + COALESCE(s.costo_mano_obra, 0)), 0) AS total
         FROM servicios s
         JOIN vehiculos v ON s.vehiculo_id = v.id
         JOIN clientes c ON v.cliente_id = c.id
         GROUP BY s.estado`
      ),
      queryDB(
        `SELECT s.id AS servicio_id, s.fecha, s.diagnostico, s.trabajo_realizado, s.costo_piezas, s.costo_mano_obra,
                s.estado, s.refacciones, s.creado_por, s.editado_por, s.kilometraje_ingreso, s.mecanico_asignado,
                ${SQL_EVIDENCIAS_COUNT} AS evidencias_count,
                v.id AS vehiculo_id, v.marca, v.modelo, v.anio, v.placas, v.kilometraje,
                c.id AS cliente_id, c.nombre AS cliente_nombre, c.telefono AS cliente_telefono
         FROM servicios s
         JOIN vehiculos v ON s.vehiculo_id = v.id
         JOIN clientes c ON v.cliente_id = c.id
         WHERE s.estado IN ('Cotización', 'En Proceso', 'Completado')
         ORDER BY s.fecha DESC, s.id DESC`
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
      evidencias_count: Math.max(0, Number(row.evidencias_count) || 0)
    }));

    res.json({ conteos, montos, activos });
  } catch (err) {
    console.error('Error cargando tablero de patio:', err.message);
    res.status(500).json({ error: 'Error al consultar el tablero de patio.' });
  }
});

// Control de patio en Vista Lista (con búsqueda, filtro de mecánico, ordenamiento y paginación en BD)
router.get('/api/servicios/estado/:estado', verificarToken, async (req, res) => {
  const estado = req.params.estado;
  if (!ESTADOS_VALIDOS.includes(estado)) {
    return res.status(400).json({ error: 'Estado de servicio no válido.' });
  }

  const usarPaginacion = req.query.page !== undefined || req.query.limit !== undefined;
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
  const offset = (page - 1) * limit;

  const termino = String(req.query.q || '').trim().replace(/[%_]/g, '');
  const mecanicoFiltro = String(req.query.mecanico || 'todos').trim();
  const orden = String(req.query.orden || 'recientes').trim();

  const condiciones = ['s.estado = $1'];
  const params = [estado];

  if (mecanicoFiltro && mecanicoFiltro !== 'todos') {
    if (mecanicoFiltro === '__SIN_ASIGNAR__') {
      condiciones.push(`(s.mecanico_asignado IS NULL OR TRIM(s.mecanico_asignado) = '')`);
    } else {
      params.push(mecanicoFiltro.toLowerCase());
      condiciones.push(`LOWER(TRIM(COALESCE(s.mecanico_asignado, ''))) = $${params.length}`);
    }
  }

  if (termino) {
    const patron = `%${termino}%`;
    params.push(patron);
    const idx = params.length;
    condiciones.push(`(
      LOWER('#' || CAST(s.id AS TEXT)) LIKE LOWER($${idx})
      OR LOWER(COALESCE(v.placas, '')) LIKE LOWER($${idx})
      OR LOWER(COALESCE(v.marca, '') || ' ' || COALESCE(v.modelo, '') || ' ' || COALESCE(CAST(v.anio AS TEXT), '')) LIKE LOWER($${idx})
      OR LOWER(COALESCE(c.nombre, '')) LIKE LOWER($${idx})
      OR LOWER(COALESCE(c.telefono, '')) LIKE LOWER($${idx})
      OR LOWER(COALESCE(s.diagnostico, '')) LIKE LOWER($${idx})
      OR LOWER(COALESCE(s.mecanico_asignado, '')) LIKE LOWER($${idx})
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
           ${SQL_EVIDENCIAS_COUNT} AS evidencias_count,
           v.id AS vehiculo_id, v.marca, v.modelo, v.anio, v.placas, v.kilometraje,
           c.id AS cliente_id, c.nombre AS cliente_nombre, c.telefono AS cliente_telefono
    FROM servicios s
    JOIN vehiculos v ON s.vehiculo_id = v.id
    JOIN clientes c ON v.cliente_id = c.id
    ${whereSQL}
    ${orderBySql}`;

  const mapearFilas = (rows) =>
    rows.map(row => ({
      ...row,
      evidencias_count: Math.max(0, Number(row.evidencias_count) || 0)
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

    const rows = await queryDB(baseSelect, params);
    res.json(mapearFilas(rows));
  } catch (err) {
    console.error('Error filtrando por estado:', err.message);
    res.status(500).json({ error: 'Error al consultar órdenes por estado.' });
  }
});

module.exports = router;
