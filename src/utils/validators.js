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

function sumarMesesAFechaLocalISO(meses) {
  const fecha = new Date();
  const diaOriginal = fecha.getDate();
  fecha.setMonth(fecha.getMonth() + Number(meses || 0));
  if (fecha.getDate() !== diaOriginal) {
    fecha.setDate(0);
  }
  return obtenerFechaLocalISO(fecha);
}

function esTelefonoValido(telefono) {
  const digitos = String(telefono || '').replace(/\D/g, '');
  if (digitos.length < 10 || digitos.length > 15) return false;
  if (/^(\d)\1+$/.test(digitos)) return false;
  return true;
}

const TASAS_IVA_VALIDAS = [16, 8];

function normalizarTasaIva(valor) {
  const num = Number(valor);
  if (TASAS_IVA_VALIDAS.includes(num)) return num;
  return 16;
}

function calcularTotalesOrden({
  costo_piezas = 0,
  costo_mano_obra = 0,
  descuento = 0,
  aplicar_iva = 0,
  tasa_iva = 16
} = {}) {
  const piezas = Math.max(0, Number(costo_piezas) || 0);
  const obra = Math.max(0, Number(costo_mano_obra) || 0);
  const subtotalBruto = Number((piezas + obra).toFixed(2));
  const descRaw = Math.max(0, Number(descuento) || 0);
  const descAplicado = Number(Math.min(subtotalBruto, descRaw).toFixed(2));
  const subtotalNeto = Number(Math.max(0, subtotalBruto - descAplicado).toFixed(2));
  const conIva = aplicar_iva === true || Number(aplicar_iva) === 1 || String(aplicar_iva) === '1' ? 1 : 0;
  const tasa = normalizarTasaIva(tasa_iva);
  const montoIva = conIva ? Number(((subtotalNeto * tasa) / 100).toFixed(2)) : 0;
  const totalOrden = Number((subtotalNeto + montoIva).toFixed(2));

  return {
    costo_piezas: Number(piezas.toFixed(2)),
    costo_mano_obra: Number(obra.toFixed(2)),
    subtotal_bruto: subtotalBruto,
    descuento: descAplicado,
    subtotal_neto: subtotalNeto,
    aplicar_iva: conIva,
    tasa_iva: tasa,
    monto_iva: montoIva,
    total_orden: totalOrden
  };
}

function esFechaISOSimple(valor) {
  const txt = String(valor || '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(txt);
  if (!match) return false;
  const anio = Number(match[1]);
  const mes = Number(match[2]);
  const dia = Number(match[3]);
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return false;
  const dt = new Date(Date.UTC(anio, mes - 1, dia));
  return (
    dt.getUTCFullYear() === anio &&
    dt.getUTCMonth() === mes - 1 &&
    dt.getUTCDate() === dia
  );
}

const MAX_DATA_URL_CHARS = 700000;

function esUrlImagenSegura(url) {
  if (!url) return true;
  const limpia = String(url).trim();
  if (/^https?:\/\/[^\s"'<>]+$/i.test(limpia)) {
    return limpia.length <= 2048;
  }
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=]+$/i.test(limpia)) {
    return limpia.length <= MAX_DATA_URL_CHARS;
  }
  return false;
}

function validarPrefijoPublicIdTenant(limpio, prefijoBase, tallerId = null) {
  if (!limpio || limpio.includes('..') || !limpio.startsWith(prefijoBase)) {
    return false;
  }
  const resto = limpio.slice(prefijoBase.length);
  if (!/^[a-zA-Z0-9_/-]+$/.test(resto)) return false;

  if (tallerId !== null && tallerId !== undefined) {
    const tid = parseInt(tallerId, 10);
    if (Number.isNaN(tid) || tid <= 0) return false;
    const prefijoTenant = `taller_${tid}/`;
    if (resto.startsWith(prefijoTenant)) {
      return resto.length > prefijoTenant.length;
    }
    // Compatibilidad retroactiva solo para Taller #1 (archivos previos a v2.5 sin subcarpeta taller_N/)
    if (tid === 1 && !/^taller_\d+\//i.test(resto)) {
      return true;
    }
    return false;
  }

  return true;
}

function esPublicIdEvidenciaValido(publicId, tallerId = null) {
  return validarPrefijoPublicIdTenant(String(publicId || '').trim(), PREFIJO_EVIDENCIAS_CLOUDINARY, tallerId);
}

function esPublicIdLogoValido(publicId, tallerId = null) {
  return validarPrefijoPublicIdTenant(String(publicId || '').trim(), PREFIJO_LOGOS_CLOUDINARY, tallerId);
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
        const cantidad = Math.min(100000, Math.max(1, parseInt(item.cantidad, 10) || 1));
        const precioRaw = Math.min(99999999.99, Math.max(0, parseFloat(item.precio) || 0));
        const precioUnitario =
          item.precio_unitario !== undefined
            ? Math.min(99999999.99, Math.max(0, parseFloat(item.precio_unitario) || 0))
            : Number((precioRaw / cantidad).toFixed(2));
        limpias.push({
          producto_id: prodId,
          descripcion,
          cantidad,
          precio_unitario: Number(precioUnitario.toFixed(2)),
          precio: Number(Math.min(99999999.99, precioUnitario * cantidad).toFixed(2))
        });
      } else {
        const precio = Math.min(99999999.99, Math.max(0, parseFloat(item.precio) || 0));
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
    return Number(Math.min(99999999.99, suma).toFixed(2));
  }
  return Number(Math.min(99999999.99, Math.max(0, parseFloat(fallbackCosto) || 0)).toFixed(2));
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

function sanitizarEvidencias(raw, maxItems = 20, tallerId = null) {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return '[]';
    const limpias = [];
    for (const item of parsed.slice(0, maxItems)) {
      if (!item || typeof item !== 'object') continue;
      const url = String(item.url || '').trim();
      if (!url || !esUrlImagenSegura(url)) continue;
      const publicIdRaw = item.public_id ? String(item.public_id).trim() : null;
      const public_id = publicIdRaw && esPublicIdEvidenciaValido(publicIdRaw, tallerId) ? publicIdRaw : null;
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

function extraerPublicIdsEvidencias(raw, tallerId = null) {
  const ids = [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return ids;
    for (const item of parsed) {
      const pid = String(item?.public_id || '').trim();
      if (pid && esPublicIdEvidenciaValido(pid, tallerId)) {
        ids.push(pid);
      }
    }
  } catch (e) {}
  return ids;
}

function parseEnteroNoNegativo(valor, defecto = 0, maxVal = 2000000000) {
  if (valor === undefined || valor === null || String(valor).trim() === '') {
    return defecto;
  }
  const n = parseInt(valor, 10);
  if (Number.isNaN(n)) return defecto;
  return Math.min(maxVal, Math.max(0, n));
}

function parseNumeroNoNegativo(valor, defecto = 0, maxVal = 99999999.99) {
  if (valor === undefined || valor === null || String(valor).trim() === '') {
    return defecto;
  }
  const n = parseFloat(valor);
  if (Number.isNaN(n)) return defecto;
  return Number(Math.min(maxVal, Math.max(0, n)).toFixed(2));
}

function esUrlHttpSegura(url) {
  if (!url) return true;
  const limpia = String(url).trim();
  return /^https?:\/\/[^\s"'<>]+$/i.test(limpia);
}

function esVinValido(vin) {
  const limpio = String(vin || '').trim().toUpperCase();
  if (!limpio) return true;
  return /^[A-HJ-NPR-Z0-9]{17}$/.test(limpio);
}

function normalizarRFC(rfc) {
  return String(rfc || '').trim().toUpperCase().replace(/[^A-ZÑ&0-9]/g, '').slice(0, 15);
}

const RFCS_GENERICOS_SAT = new Set(['XAXX010101000', 'XEXX010101000']);

function esFechaRfcValida(yyStr, mmStr, ddStr) {
  const yy = Number(yyStr);
  const mm = Number(mmStr);
  const dd = Number(ddStr);
  if (Number.isNaN(yy) || Number.isNaN(mm) || Number.isNaN(dd)) return false;
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return false;
  // Año bisiesto conservador: 2000 + yy permite 29 de febrero en años múltiplos de 4
  const anioRef = 2000 + yy;
  const maxDia = new Date(Date.UTC(anioRef, mm, 0)).getUTCDate();
  return dd <= maxDia;
}

function validarRFCFiscal(rfcRaw) {
  const texto = String(rfcRaw || '').trim();
  if (!texto) return { valido: true, rfc: '' };
  const rfc = normalizarRFC(texto);
  if (RFCS_GENERICOS_SAT.has(rfc)) {
    return {
      valido: false,
      rfc,
      error: 'No se permite capturar un RFC genérico del SAT (XAXX010101000 / XEXX010101000). Ingresa el RFC real del contribuyente o déjalo vacío.'
    };
  }
  const match = /^([A-ZÑ&]{3,4})(\d{2})(\d{2})(\d{2})([A-Z0-9]{3})$/.exec(rfc);
  if (!match || /^([A-ZÑ&])\1+$/.test(match[1]) || !esFechaRfcValida(match[2], match[3], match[4])) {
    return {
      valido: false,
      rfc,
      error: 'RFC inválido. Debe seguir el formato oficial del SAT: 12 caracteres (Persona Moral) o 13 (Persona Física) con fecha válida (o dejarse vacío).'
    };
  }
  return { valido: true, rfc };
}

function validarCodigoPostalFiscal(cpRaw) {
  const texto = String(cpRaw || '').trim();
  if (!texto) return { valido: true, cp: '' };
  if (!/^\d{5}$/.test(texto)) {
    return {
      valido: false,
      cp: texto.replace(/\D/g, '').slice(0, 10),
      error: 'El Código Postal fiscal debe tener exactamente 5 dígitos válidos de México (entre 01000 y 99999; no se permite 00000).'
    };
  }
  const num = Number(texto);
  if (num < 1000 || num > 99999) {
    return {
      valido: false,
      cp: texto,
      error: 'El Código Postal fiscal no es válido en México (debe estar entre 01000 y 99999; no se permite 00000).'
    };
  }
  return { valido: true, cp: texto };
}

function normalizarDigitosTelefono(telefono) {
  return String(telefono || '').replace(/\D/g, '');
}

const SQL_TELEFONO_NORMALIZADO = `REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(telefono, ''), ' ', ''), '-', ''), '(', ''), ')', ''), '+', ''), '.', ''), '/', '')`;

const ESTADOS_DVI_VALIDOS = new Set(['verde', 'amarillo', 'rojo', 'na']);

function sanitizarInspeccionDVI(raw) {
  if (!raw) return '';
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!parsed || typeof parsed !== 'object') return '';

    const nivelCombustible = String(parsed.nivel_combustible || '').trim().slice(0, 20);
    const testigosTablero = String(parsed.testigos_tablero || '').trim().slice(0, 250);
    const observacionesGenerales = String(parsed.observaciones_generales || '').trim().slice(0, 600);
    const fecha = String(parsed.fecha || obtenerFechaLocalISO()).trim().slice(0, 20);
    const inspector = String(parsed.inspector || '').trim().slice(0, 100);

    const accesoriosIn = parsed.accesorios && typeof parsed.accesorios === 'object' ? parsed.accesorios : {};
    const accesorios = {
      llanta_refaccion: Boolean(accesoriosIn.llanta_refaccion),
      gato_llave: Boolean(accesoriosIn.gato_llave),
      birlo_seguridad: Boolean(accesoriosIn.birlo_seguridad),
      tapetes: Boolean(accesoriosIn.tapetes),
      estereo_pantalla: Boolean(accesoriosIn.estereo_pantalla),
      tarjeta_circulacion: Boolean(accesoriosIn.tarjeta_circulacion)
    };

    const puntosIn = Array.isArray(parsed.puntos) ? parsed.puntos : [];
    const puntos = [];
    for (const p of puntosIn.slice(0, 60)) {
      if (!p || typeof p !== 'object') continue;
      const id = String(p.id || '').trim().slice(0, 50);
      const nombre = String(p.nombre || '').trim().slice(0, 100);
      if (!id || !nombre) continue;
      const categoria = String(p.categoria || 'General').trim().slice(0, 60);
      const estado = ESTADOS_DVI_VALIDOS.has(p.estado) ? p.estado : 'na';
      const nota = String(p.nota || '').trim().slice(0, 200);
      puntos.push({ id, categoria, nombre, estado, nota });
    }

    return JSON.stringify({
      fecha,
      inspector,
      nivel_combustible: nivelCombustible,
      testigos_tablero: testigosTablero,
      accesorios,
      observaciones_generales: observacionesGenerales,
      puntos
    });
  } catch (e) {
    return '';
  }
}

function calcularSegundosTotalesServicio(servicio, ahoraMs = Date.now()) {
  let total = Math.max(0, parseInt(servicio?.tiempo_segundos, 10) || 0);
  const inicio = String(servicio?.tiempo_inicio || '').trim();
  if (inicio) {
    const msInicio = Date.parse(inicio);
    if (!Number.isNaN(msInicio) && ahoraMs > msInicio) {
      total += Math.floor((ahoraMs - msInicio) / 1000);
    }
  }
  return total;
}

function escaparLike(texto) {
  return String(texto || '').replace(/[!%_]/g, '!$&');
}

module.exports = {
  obtenerFechaLocalISO,
  sumarDiasAFechaLocalISO,
  sumarMesesAFechaLocalISO,
  esFechaISOSimple,
  esTelefonoValido,
  TASAS_IVA_VALIDAS,
  normalizarTasaIva,
  calcularTotalesOrden,
  esUrlImagenSegura,
  esUrlHttpSegura,
  esPublicIdEvidenciaValido,
  esPublicIdLogoValido,
  esVinValido,
  normalizarRFC,
  validarRFCFiscal,
  validarCodigoPostalFiscal,
  normalizarDigitosTelefono,
  SQL_TELEFONO_NORMALIZADO,
  detectarTipoImagenPorBytes,
  generarHuellaPassword,
  sanitizarRefaccionesLista,
  sanitizarRefacciones,
  calcularCostoPiezasDesdeRefacciones,
  extraerMapaCantidadesInventario,
  combinarMapasInventario,
  sanitizarEvidencias,
  extraerPublicIdsEvidencias,
  sanitizarInspeccionDVI,
  calcularSegundosTotalesServicio,
  escaparLike,
  parseEnteroNoNegativo,
  parseNumeroNoNegativo
};
