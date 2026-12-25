// Validación y normalización de mecánico contra el catálogo oficial del taller (`mecanicos`)

/**
 * Valida que el mecánico asignado pertenezca al catálogo activo del taller.
 * - Vacío -> '' (Sin asignar).
 * - Coincidencia (case-insensitive) en `mecanicos` activos -> devuelve el nombre canónico exacto.
 * - En edición (`mecanicoPrevio`), si conserva sin cambios un nombre histórico / dado de baja -> se permite conservarlo.
 * - Cualquier otro texto libre -> lanza error HTTP 400 pidiendo darlo de alta en Configuración del Taller.
 */
async function validarMecanicoCatalogoTx(queryFn, { tallerId, mecanicoInput, mecanicoPrevio = '' }) {
  const limpio = String(mecanicoInput || '').trim().slice(0, 120);
  if (!limpio) return '';

  const rows = await queryFn(
    `SELECT nombre
     FROM mecanicos
     WHERE taller_id = $1 AND activo = 1 AND LOWER(TRIM(nombre)) = LOWER($2)
     LIMIT 1`,
    [tallerId, limpio]
  );

  if (rows.length > 0) {
    return String(rows[0].nombre || '').trim();
  }

  const previoLimpio = String(mecanicoPrevio || '').trim();
  if (previoLimpio && previoLimpio.toLowerCase() === limpio.toLowerCase()) {
    return previoLimpio;
  }

  const err = new Error(
    `El mecánico "${limpio}" no está registrado en el catálogo activo del taller. Agrégalo primero en Configuración del Taller.`
  );
  err.statusCode = 400;
  throw err;
}

module.exports = {
  validarMecanicoCatalogoTx
};
