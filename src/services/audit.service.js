const { queryDB } = require('../db');

function extraerIp(req) {
  if (!req) return '';
  const fwd = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  return String(fwd || req.ip || req.socket?.remoteAddress || '').slice(0, 64);
}

// Registra evento inmutable en audit_logs (sin interrumpir la operación principal si falla)
async function registrarAuditoria({
  req = null,
  usuario = '',
  rol = '',
  accion = '',
  entidad = '',
  entidad_id = '',
  detalle = ''
} = {}) {
  const userFinal = String(usuario || req?.usuario?.username || 'sistema').trim().slice(0, 100);
  const rolFinal = String(rol || req?.usuario?.rol || '').trim().slice(0, 30);
  const accionFinal = String(accion || '').trim().slice(0, 80);
  const entidadFinal = String(entidad || '').trim().slice(0, 60);
  const entidadIdFinal = String(entidad_id ?? '').trim().slice(0, 60);
  const detalleFinal = String(detalle || '').trim().slice(0, 1200);
  const ipFinal = extraerIp(req);

  if (!accionFinal) return;

  console.log(
    `[AUDIT] ${accionFinal} | ${entidadFinal}${entidadIdFinal ? '#' + entidadIdFinal : ''} | ${userFinal}${detalleFinal ? ' | ' + detalleFinal : ''}`
  );

  try {
    await queryDB(
      `INSERT INTO audit_logs (usuario, rol, accion, entidad, entidad_id, detalle, ip)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [userFinal, rolFinal, accionFinal, entidadFinal, entidadIdFinal, detalleFinal, ipFinal]
    );
  } catch (err) {
    console.warn('Aviso escribiendo audit_logs:', err.message);
  }
}

module.exports = { registrarAuditoria };
