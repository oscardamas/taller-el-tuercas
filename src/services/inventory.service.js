// Ajuste de stock atómico y transaccional aislado por taller_id (evita stock negativo y cruce entre talleres)
async function ajustarStockInventarioTx(tx, mapaAnterior, mapaNuevo, tallerId) {
  const tId = parseInt(tallerId, 10);
  if (Number.isNaN(tId) || tId <= 0) {
    const err = new Error('Identificador de taller inválido para ajuste de inventario.');
    err.statusCode = 400;
    throw err;
  }
  const ids = Array.from(new Set([...mapaAnterior.keys(), ...mapaNuevo.keys()])).sort((a, b) => a - b);
  if (ids.length === 0) return;

  const cambios = [];
  for (const prodId of ids) {
    const prevQty = mapaAnterior.get(prodId)?.cantidad || 0;
    const newQty = mapaNuevo.get(prodId)?.cantidad || 0;
    const delta = newQty - prevQty;
    if (delta === 0) continue;
    const nombreFallback =
      mapaNuevo.get(prodId)?.descripcion ||
      mapaAnterior.get(prodId)?.descripcion ||
      `Producto #${prodId}`;
    cambios.push({ prodId, delta, nombreFallback });
  }

  if (cambios.length === 0) return;

  // Bloqueo de filas en orden determinístico (PostgreSQL FOR UPDATE) y validación previa
  for (const cambio of cambios) {
    const selectSql = tx.usePostgres
      ? 'SELECT id, nombre, cantidad FROM inventario WHERE id = $1 AND taller_id = $2 FOR UPDATE'
      : 'SELECT id, nombre, cantidad FROM inventario WHERE id = $1 AND taller_id = $2';

    const rows = await tx.query(selectSql, [cambio.prodId, tId]);

    if (cambio.delta > 0) {
      if (rows.length === 0) {
        const err = new Error(`El producto "${cambio.nombreFallback}" ya no existe en el inventario.`);
        err.statusCode = 400;
        throw err;
      }
      const disponible = Number(rows[0].cantidad) || 0;
      if (disponible < cambio.delta) {
        const err = new Error(
          `Stock insuficiente para "${rows[0].nombre}": disponible ${disponible}, requerido ${cambio.delta}.`
        );
        err.statusCode = 400;
        throw err;
      }
    }
  }

  // Aplicación atómica de descuentos (con guardia cantidad >= delta) y devoluciones
  for (const cambio of cambios) {
    if (cambio.delta > 0) {
      const res = await tx.exec(
        'UPDATE inventario SET cantidad = cantidad - $1, fecha_actualizacion = CURRENT_TIMESTAMP WHERE id = $2 AND taller_id = $3 AND cantidad >= $4',
        [cambio.delta, cambio.prodId, tId, cambio.delta]
      );
      if (res.rowCount === 0) {
        const err = new Error(
          `Stock insuficiente para "${cambio.nombreFallback}" por actualización simultánea. Reintenta.`
        );
        err.statusCode = 409;
        throw err;
      }
    } else if (cambio.delta < 0) {
      // Si el producto ya fue eliminado del catálogo, ignorar devolución sin fallar
      await tx.exec(
        'UPDATE inventario SET cantidad = cantidad + $1, fecha_actualizacion = CURRENT_TIMESTAMP WHERE id = $2 AND taller_id = $3',
        [Math.abs(cambio.delta), cambio.prodId, tId]
      );
    }
  }
}

// Validación previa de stock para Cotizaciones (verifica sin descontar que las cantidades existan en almacén)
async function validarStockDisponibleSinDescontarTx(tx, mapaAnterior, mapaNuevo, tallerId) {
  const tId = parseInt(tallerId, 10);
  if (Number.isNaN(tId) || tId <= 0) return;
  const ids = Array.from(mapaNuevo.keys()).sort((a, b) => a - b);
  for (const prodId of ids) {
    const requerido = mapaNuevo.get(prodId)?.cantidad || 0;
    if (requerido <= 0) continue;
    const yaApartado = mapaAnterior.get(prodId)?.cantidad || 0;
    const rows = await tx.query(
      'SELECT id, nombre, cantidad FROM inventario WHERE id = $1 AND taller_id = $2',
      [prodId, tId]
    );
    if (rows.length === 0) {
      const nombreFb = mapaNuevo.get(prodId)?.descripcion || `Producto #${prodId}`;
      const err = new Error(`El producto "${nombreFb}" ya no existe en el inventario.`);
      err.statusCode = 400;
      throw err;
    }
    const stockReal = Number(rows[0].cantidad) || 0;
    const disponibleEfectivo = stockReal + yaApartado;
    if (requerido > disponibleEfectivo) {
      const err = new Error(
        `Stock insuficiente para "${rows[0].nombre}": disponible ${disponibleEfectivo}, solicitado ${requerido}. Ajusta la cantidad o reabastece el inventario.`
      );
      err.statusCode = 400;
      throw err;
    }
  }
}

module.exports = {
  ajustarStockInventarioTx,
  validarStockDisponibleSinDescontarTx
};
