const crypto = require('crypto');
const {
  ZONA_HORARIA_TALLER,
  PREFIJO_EVIDENCIAS_CLOUDINARY,
  PREFIJO_LOGOS_CLOUDINARY
} = require('../config/env');

function obtenerFechaLocalISO(fechaBase = new Date()) {
  try {
    const partes = new Intl.DateTimeFormat('en-CA', {
      timeZone: ZONA_HORARIA_TALLER,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(fechaBase);
    const anio = partes.find(p => p.type === 'year')?.value;
    const mes = partes.find(p => p.type === 'month')?.value;
    const dia = partes.find(p => p.type === 'day')?.value;
    if (anio && mes && dia) return `${anio}-${mes}-${dia}`;
  } catch (e) {}
  const y = fechaBase.getFullYear();
  const m = String(fechaBase.getMonth() + 1).padStart(2, '0');
  const d = String(fechaBase.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function sumarDiasAFechaLocalISO(dias) {
  const fecha = new Date();
  fecha.setDate(fecha.getDate() + dias);
  return obtenerFechaLocalISO(fecha);
}

function esFechaISOSimple(valor) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(valor || '').trim());
}

function esUrlImagenSegura(url) {
  if (!url) return true;
  const limpia = String(url).trim();
  return (
    /^https?:\/\/[^\s"'<>]+$/i.test(limpia) ||
    /^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=]+$/i.test(limpia)
  );
}

function esPublicIdEvidenciaValido(publicId) {
  const limpio = String(publicId || '').trim();
  if (!limpio || limpio.includes('..') || !limpio.startsWith(PREFIJO_EVIDENCIAS_CLOUDINARY)) {
    return false;
  }
  return /^tutallermecanicomx\/evidencias\/[a-zA-Z0-9_/-]+$/.test(limpio);
}

function esPublicIdLogoValido(publicId) {
  const limpio = String(publicId || '').trim();
  if (!limpio || limpio.includes('..') || !limpio.startsWith(PREFIJO_LOGOS_CLOUDINARY)) {
    return false;
  }
  return /^tutallermecanicomx\/logos\/[a-zA-Z0-9_/-]+$/.test(limpio);
}

// Validación real por magic bytes para evitar suplantación de MIME type
function detectarTipoImagenPorBytes(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WEBP: "RIFF" .... "WEBP"
  if (
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }

  return null;
}

function generarHuellaPassword(passwordHash) {
  return crypto
    .createHash('sha256')
    .update(String(passwordHash || ''))
    .digest('hex')
    .slice(0, 16);
}

function sanitizarRefaccionesLista(raw, maxItems = 100) {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    const limpias = [];
    for (const item of parsed.slice(0, maxItems)) {
      if (!item || typeof item !== 'object') continue;
      const descripcion = String(item.descripcion || '').trim().slice(0, 150);
      if (!descripcion) continue;
      const prodId = parseInt(item.producto_id, 10);
      if (!Number.isNaN(prodId) && prodId > 0) {
        const cantidad = Math.max(1, parseInt(item.cantidad, 10) || 1);
        const precioRaw = Math.max(0, parseFloat(item.precio) || 0);
        const precioUnitario =
          item.precio_unitario !== undefined
            ? Math.max(0, parseFloat(item.precio_unitario) || 0)
            : Number((precioRaw / cantidad).toFixed(2));
        limpias.push({
          producto_id: prodId,
          descripcion,
          cantidad,
          precio_unitario: Number(precioUnitario.toFixed(2)),
          precio: Number((precioUnitario * cantidad).toFixed(2))
        });
      } else {
        const precio = Math.max(0, parseFloat(item.precio) || 0);
        limpias.push({
          descripcion,
          precio: Number(precio.toFixed(2))
        });
      }
    }
    return limpias;
  } catch (e) {
    return [];
  }
}

function sanitizarRefacciones(raw, maxItems = 100) {
  return JSON.stringify(sanitizarRefaccionesLista(raw, maxItems));
}

function calcularCostoPiezasDesdeRefacciones(refaccionesLista, fallbackCosto = 0) {
  if (Array.isArray(refaccionesLista) && refaccionesLista.length > 0) {
    const suma = refaccionesLista.reduce((acc, item) => acc + (Math.max(0, Number(item.precio) || 0)), 0);
    return Number(suma.toFixed(2));
  }
  return Number(Math.max(0, parseFloat(fallbackCosto) || 0).toFixed(2));
}

function extraerMapaCantidadesInventario(raw) {
  const mapa = new Map();
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return mapa;
    parsed.forEach(item => {
      if (!item || typeof item !== 'object') return;
      const prodId = parseInt(item.producto_id, 10);
      if (Number.isNaN(prodId) || prodId <= 0) return;
      const cantidad = Math.max(1, parseInt(item.cantidad, 10) || 1);
      const prev = mapa.get(prodId) || {
        cantidad: 0,
        descripcion: String(item.descripcion || `Producto #${prodId}`)
      };
      prev.cantidad += cantidad;
      mapa.set(prodId, prev);
    });
  } catch (e) {}
  return mapa;
}

function combinarMapasInventario(mapas) {
  const combinado = new Map();
  for (const mapa of mapas) {
    for (const [prodId, info] of mapa.entries()) {
      const prev = combinado.get(prodId) || { cantidad: 0, descripcion: info.descripcion };
      prev.cantidad += info.cantidad;
      combinado.set(prodId, prev);
    }
  }
  return combinado;
}

function sanitizarEvidencias(raw, maxItems = 20) {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return '[]';
    const limpias = [];
    for (const item of parsed.slice(0, maxItems)) {
      if (!item || typeof item !== 'object') continue;
      const url = String(item.url || '').trim();
      if (!url || !esUrlImagenSegura(url)) continue;
      const publicIdRaw = item.public_id ? String(item.public_id).trim() : null;
      const public_id = publicIdRaw && esPublicIdEvidenciaValido(publicIdRaw) ? publicIdRaw : null;
      limpias.push({
        url,
        public_id,
        tipo: String(item.tipo || 'Recepción').trim().slice(0, 40),
        descripcion: String(item.descripcion || '').trim().slice(0, 150),
        fecha: String(item.fecha || obtenerFechaLocalISO()).trim().slice(0, 20)
      });
    }
    return JSON.stringify(limpias);
  } catch (e) {
    return '[]';
  }
}

function extraerPublicIdsEvidencias(raw) {
  const ids = [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return ids;
    for (const item of parsed) {
      const pid = String(item?.public_id || '').trim();
      if (pid && esPublicIdEvidenciaValido(pid)) {
        ids.push(pid);
      }
    }
  } catch (e) {}
  return ids;
}

function parseEnteroNoNegativo(valor, defecto = 0) {
  if (valor === undefined || valor === null || String(valor).trim() === '') {
    return defecto;
  }
  const n = parseInt(valor, 10);
  if (Number.isNaN(n)) return defecto;
  return Math.max(0, n);
}

module.exports = {
  obtenerFechaLocalISO,
  sumarDiasAFechaLocalISO,
  esFechaISOSimple,
  esUrlImagenSegura,
  esPublicIdEvidenciaValido,
  esPublicIdLogoValido,
  detectarTipoImagenPorBytes,
  generarHuellaPassword,
  sanitizarRefaccionesLista,
  sanitizarRefacciones,
  calcularCostoPiezasDesdeRefacciones,
  extraerMapaCantidadesInventario,
  combinarMapasInventario,
  sanitizarEvidencias,
  extraerPublicIdsEvidencias,
  parseEnteroNoNegativo
};
