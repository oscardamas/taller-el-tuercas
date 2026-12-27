import { state, DOMINIO_TALLER } from './state.js';

export function obtenerNombreTaller() {
  return String(state.configTallerGlobal.nombre_taller || 'Tu Taller Mecánico').trim() || 'Tu Taller Mecánico';
}

export function obtenerSubtituloTaller() {
  const dominio = String(state.configTallerGlobal.dominio_app || DOMINIO_TALLER).trim();
  return String(
    state.configTallerGlobal.subtitulo ||
      `SISTEMA DE ADMINISTRACIÓN AUTOMOTRIZ — ${dominio.toUpperCase()}`
  ).trim();
}

export function obtenerContactoTallerLinea() {
  const partes = [];
  if (state.configTallerGlobal.telefono) partes.push(`Tel: ${state.configTallerGlobal.telefono}`);
  if (state.configTallerGlobal.direccion) partes.push(state.configTallerGlobal.direccion);
  return partes.join('  |  ');
}

export function obtenerDatosFiscalesTallerLinea() {
  const cfg = state.configTallerGlobal || {};
  const partes = [];
  if (cfg.razon_social) partes.push(cfg.razon_social);
  if (cfg.rfc) partes.push(`RFC: ${cfg.rfc}`);
  if (cfg.regimen_fiscal) partes.push(`Regimen: ${cfg.regimen_fiscal}`);
  if (cfg.codigo_postal_fiscal) partes.push(`CP: ${cfg.codigo_postal_fiscal}`);
  return partes.join('  |  ');
}

export function tieneTelefonoValidoWA(telefonoRaw) {
  return String(telefonoRaw || '').replace(/\D/g, '').length >= 7;
}

export function obtenerFechaLocalISO(fechaBase = new Date()) {
  const anio = fechaBase.getFullYear();
  const mes = String(fechaBase.getMonth() + 1).padStart(2, '0');
  const dia = String(fechaBase.getDate()).padStart(2, '0');
  return `${anio}-${mes}-${dia}`;
}

// Suma meses evitando el desbordamiento de fin de mes (ej. 31 ene + 1 mes = 28/29 feb)
export function sumarMesesFechaISO(fechaBaseStr, meses) {
  let anio;
  let mesIdx;
  let dia;

  if (fechaBaseStr && /^\d{4}-\d{2}-\d{2}$/.test(fechaBaseStr)) {
    const [y, m, d] = fechaBaseStr.split('-').map(Number);
    anio = y;
    mesIdx = m - 1;
    dia = d;
  } else {
    const hoy = new Date();
    anio = hoy.getFullYear();
    mesIdx = hoy.getMonth();
    dia = hoy.getDate();
  }

  const totalMeses = mesIdx + Number(meses || 0);
  const anioDestino = anio + Math.floor(totalMeses / 12);
  const mesDestino = ((totalMeses % 12) + 12) % 12;
  const ultimoDiaMes = new Date(anioDestino, mesDestino + 1, 0).getDate();
  const diaFinal = Math.min(dia, ultimoDiaMes);

  return `${anioDestino}-${String(mesDestino + 1).padStart(2, '0')}-${String(diaFinal).padStart(2, '0')}`;
}

export function esUrlImagenSegura(url) {
  const limpia = String(url || '').trim();
  return (
    /^https?:\/\/[^\s"'<>]+$/i.test(limpia) ||
    /^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=]+$/i.test(limpia)
  );
}

export function ordenarPorFechaReciente(lista) {
  if (!Array.isArray(lista)) return [];
  return [...lista].sort((a, b) => {
    const fechaA = String(a.fecha || '');
    const fechaB = String(b.fecha || '');
    if (fechaB !== fechaA) {
      return fechaB.localeCompare(fechaA);
    }
    const idA = Number(a.id || a.servicio_id || 0);
    const idB = Number(b.id || b.servicio_id || 0);
    return idB - idA;
  });
}

export function normalizarClaseEstado(estado) {
  return String(estado || 'En Proceso')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '-');
}

export function formatearMoneda(monto) {
  return `$${(Number(monto) || 0).toLocaleString('es-MX', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}

export function formatearMonedaCorta(monto) {
  const num = Number(monto) || 0;
  if (Math.abs(num) >= 1000000) return `$${(num / 1000000).toFixed(2)}M`;
  if (Math.abs(num) >= 10000) return `$${(num / 1000).toFixed(1)}k`;
  return `$${num.toLocaleString('es-MX', { maximumFractionDigits: 0 })}`;
}

export function setValorElemento(id, valor) {
  const el = document.getElementById(id);
  if (el) el.value = valor;
}

export function getValorElemento(id, defecto = '') {
  const el = document.getElementById(id);
  return el ? el.value : defecto;
}

export function parseJsonListaSegura(raw) {
  if (!raw) return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

export function parseRefacciones(raw) {
  return parseJsonListaSegura(raw);
}

export function parseEvidencias(raw) {
  return parseJsonListaSegura(raw);
}

export async function leerJsonSeguro(res) {
  const texto = await res.text();
  try {
    return texto ? JSON.parse(texto) : {};
  } catch (e) {
    return {
      error: `El servidor respondió de forma inesperada (Código HTTP ${res.status}). Intenta de nuevo.`
    };
  }
}

export function escapeHtml(text) {
  if (text === null || text === undefined) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function debounce(fn, esperaMs = 250) {
  let timer = null;
  return (...args) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => fn(...args), esperaMs);
  };
}

export function esTelefonoValidoFrontend(telefonoRaw) {
  const digitos = String(telefonoRaw || '').replace(/\D/g, '');
  return digitos.length >= 10 && digitos.length <= 15 && !/^(\d)\1+$/.test(digitos);
}

const RFCS_GENERICOS_SAT_FE = new Set(['XAXX010101000', 'XEXX010101000']);

export function validarRFCFiscalFrontend(rfcRaw) {
  const texto = String(rfcRaw || '').trim();
  if (!texto) return { valido: true, rfc: '' };
  const rfc = texto.toUpperCase().replace(/[^A-ZÑ&0-9]/g, '').slice(0, 15);
  if (RFCS_GENERICOS_SAT_FE.has(rfc)) {
    return {
      valido: false,
      rfc,
      error: 'No se permite capturar un RFC genérico del SAT (XAXX010101000 / XEXX010101000). Ingresa el RFC real o déjalo vacío.'
    };
  }
  const m = /^([A-ZÑ&]{3,4})(\d{2})(\d{2})(\d{2})([A-Z0-9]{3})$/.exec(rfc);
  if (!m || /^([A-ZÑ&])\1+$/.test(m[1])) {
    return {
      valido: false,
      rfc,
      error: 'RFC inválido. Usa el formato oficial SAT de 12 (empresa) o 13 caracteres (persona física), o déjalo vacío.'
    };
  }
  const yy = Number(m[2]);
  const mm = Number(m[3]);
  const dd = Number(m[4]);
  const maxDia = mm >= 1 && mm <= 12 ? new Date(Date.UTC(2000 + yy, mm, 0)).getUTCDate() : 0;
  if (mm < 1 || mm > 12 || dd < 1 || dd > maxDia) {
    return {
      valido: false,
      rfc,
      error: 'La fecha dentro del RFC no es válida. Verifica el formato oficial del SAT o déjalo vacío.'
    };
  }
  return { valido: true, rfc };
}

export function validarCodigoPostalFiscalFrontend(cpRaw) {
  const texto = String(cpRaw || '').trim();
  if (!texto) return { valido: true, cp: '' };
  if (!/^\d{5}$/.test(texto)) {
    return {
      valido: false,
      cp: texto.replace(/\D/g, '').slice(0, 5),
      error: 'El Código Postal fiscal debe tener 5 dígitos válidos de México (entre 01000 y 99999; no se permite 00000).'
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

export function calcularTotalesOrdenFrontend(s = {}) {
  const piezas = Math.max(0, Number(s.costo_piezas) || 0);
  const obra = Math.max(0, Number(s.costo_mano_obra) || 0);
  const subtotalBruto = Number((piezas + obra).toFixed(2));
  const descRaw = Math.max(0, Number(s.descuento) || 0);
  const descuento = Number(Math.min(subtotalBruto, descRaw).toFixed(2));
  const subtotalNeto = Number(Math.max(0, subtotalBruto - descuento).toFixed(2));
  const aplicarIva = s.aplicar_iva === true || Number(s.aplicar_iva) === 1 || String(s.aplicar_iva) === '1' ? 1 : 0;
  const tasaIva = Number(s.tasa_iva) === 8 ? 8 : 16;
  const montoIva =
    aplicarIva
      ? s.monto_iva !== undefined && s.monto_iva !== null && Number(s.monto_iva) >= 0
        ? Number(Number(s.monto_iva).toFixed(2))
        : Number(((subtotalNeto * tasaIva) / 100).toFixed(2))
      : 0;
  const totalOrden = Number((subtotalNeto + montoIva).toFixed(2));
  return {
    costo_piezas: Number(piezas.toFixed(2)),
    costo_mano_obra: Number(obra.toFixed(2)),
    subtotal_bruto: subtotalBruto,
    descuento,
    subtotal_neto: subtotalNeto,
    aplicar_iva: aplicarIva,
    tasa_iva: tasaIva,
    monto_iva: montoIva,
    total_orden: totalOrden
  };
}

export function formatearTelefonoWhatsApp(telefonoRaw) {
  const codigoPais = String(state.configTallerGlobal.codigo_pais_whatsapp || '52').replace(/\D/g, '') || '52';
  const soloNumeros = String(telefonoRaw || '').replace(/\D/g, '');
  return soloNumeros.length === 10 ? `${codigoPais}${soloNumeros}` : soloNumeros;
}

export function generarEnlaceWhatsApp(alerta) {
  const telefonoFinal = formatearTelefonoWhatsApp(alerta.cliente_telefono);

  const servicioDetalle = alerta.proximo_motivo
    ? `su servicio de *${alerta.proximo_motivo}*`
    : 'su servicio de mantenimiento preventivo';

  const kmDetalle =
    Number(alerta.proximo_servicio_km) > 0
      ? ` (o al alcanzar los ${Number(alerta.proximo_servicio_km).toLocaleString()} km)`
      : '';

  const mensaje = `Hola *${alerta.cliente_nombre}*, te saludamos de *${obtenerNombreTaller()}* 🔧. Te recordamos que tu *${alerta.marca} ${alerta.modelo}* (Placas: *${alerta.placas}*) tiene programado ${servicioDetalle} para la fecha *${alerta.proximo_servicio_fecha}*${kmDetalle}. ¿Gustas que te agendemos una cita?`;

  return `https://wa.me/${telefonoFinal}?text=${encodeURIComponent(mensaje)}`;
}

export function generarEnlaceWhatsAppCotizacion(servicio, cliente, vehiculo) {
  const telefonoFinal = formatearTelefonoWhatsApp(cliente.telefono);
  const refs = parseRefacciones(servicio.refacciones);
  const tot = calcularTotalesOrdenFrontend(servicio);
  const total = tot.total_orden.toFixed(2);

  let desglose = '';
  if (refs.length > 0) {
    desglose = refs
      .map(r => {
        const qtyTxt = Number(r.cantidad) > 1 ? ` (x${Number(r.cantidad)})` : '';
        return `• ${r.descripcion}${qtyTxt}: $${Number(r.precio).toFixed(2)}`;
      })
      .join('\n');
  } else if (Number(servicio.costo_piezas) > 0) {
    desglose = `• Refacciones: $${Number(servicio.costo_piezas).toFixed(2)}`;
  }

  const lineaDesc = tot.descuento > 0 ? `🏷️ *Descuento:* -$${tot.descuento.toFixed(2)}\n` : '';
  const lineaIva = tot.aplicar_iva ? `🧾 *IVA (${tot.tasa_iva}%):* $${tot.monto_iva.toFixed(2)}\n` : '';

  const mensaje =
    `Hola *${cliente.nombre}*, te enviamos la cotización de *${obtenerNombreTaller()}* 🔧\n\n` +
    `🚗 *Vehículo:* ${vehiculo.marca || ''} ${vehiculo.modelo || ''} (${vehiculo.anio || ''}) — Placas: *${vehiculo.placas || 'N/A'}*\n` +
    `📋 *Motivo:* ${servicio.diagnostico}\n\n` +
    (desglose ? `*Refacciones:*\n${desglose}\n` : '') +
    `🛠️ *Mano de Obra:* $${Number(servicio.costo_mano_obra).toFixed(2)}\n` +
    lineaDesc +
    lineaIva +
    `💰 *TOTAL ESTIMADO: $${total} MXN*\n\n` +
    `¿Autorizas que iniciemos con el trabajo?`;

  return `https://wa.me/${telefonoFinal}?text=${encodeURIComponent(mensaje)}`;
}

export function generarEnlaceWhatsAppListo(item) {
  const telefonoFinal = formatearTelefonoWhatsApp(item.cliente_telefono);
  const tot = calcularTotalesOrdenFrontend(item);
  const total = tot.total_orden.toFixed(2);
  const mensaje =
    `Hola *${item.cliente_nombre}*, te avisamos de *${obtenerNombreTaller()}* 🚗✅\n\n` +
    `Tu *${item.marca || ''} ${item.modelo || ''} (${item.anio || ''})* con placas *${item.placas || 'N/A'}* ya está *listo para recoger*.\n` +
    `💰 *Total del servicio:* $${Number(total).toLocaleString('es-MX', { minimumFractionDigits: 2 })} MXN${tot.aplicar_iva ? ` (IVA ${tot.tasa_iva}% incluido)` : ''}\n\n` +
    `¡Te esperamos en el taller!`;
  return `https://wa.me/${telefonoFinal}?text=${encodeURIComponent(mensaje)}`;
}

export function generarEnlaceWhatsAppPostServicio(item) {
  const telefonoFinal = formatearTelefonoWhatsApp(item.cliente_telefono);
  const reviewUrl = String(state.configTallerGlobal.google_maps_review_url || '').trim();
  const bloqueResena = reviewUrl
    ? `\n\n⭐ Si quedaste satisfecho con nuestra atención, nos ayudarías muchísimo dejando una breve reseña en Google Maps:\n${reviewUrl}`
    : '';

  const mensaje =
    `Hola *${item.cliente_nombre}*, te saludamos de *${obtenerNombreTaller()}* 🔧😊\n\n` +
    `Queremos asegurarnos de que tu *${item.marca || ''} ${item.modelo || ''}* (${item.placas || 'N/A'}) esté funcionando al 100% después del servicio que realizamos.\n` +
    `¿Cómo lo has sentido en estos días? Estamos a tus órdenes para cualquier duda.${bloqueResena}`;

  return `https://wa.me/${telefonoFinal}?text=${encodeURIComponent(mensaje)}`;
}

export function parseInspeccionDVI(raw) {
  if (!raw) return null;
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (e) {
    return null;
  }
}

export function contarResumenDVI(dvi) {
  const res = { verde: 0, amarillo: 0, rojo: 0, na: 0, total: 0 };
  if (!dvi || !Array.isArray(dvi.puntos)) return res;
  dvi.puntos.forEach(p => {
    const est = p?.estado || 'na';
    if (est === 'verde') res.verde += 1;
    else if (est === 'amarillo') res.amarillo += 1;
    else if (est === 'rojo') res.rojo += 1;
    else res.na += 1;
  });
  res.total = res.verde + res.amarillo + res.rojo;
  return res;
}

export function generarEnlaceWhatsAppDVI(dvi, servicio, cliente, vehiculo) {
  const telefonoFinal = formatearTelefonoWhatsApp(cliente?.telefono || '');
  const puntos = Array.isArray(dvi?.puntos) ? dvi.puntos : [];
  const rojos = puntos.filter(p => p.estado === 'rojo');
  const amarillos = puntos.filter(p => p.estado === 'amarillo');
  const verdes = puntos.filter(p => p.estado === 'verde');

  const fmtLista = (arr) =>
    arr.map(p => `• ${p.nombre}${p.nota ? `: ${p.nota}` : ''}`).join('\n');

  let cuerpo =
    `Hola *${cliente?.nombre || 'Cliente'}*, te compartimos el resumen de la *Inspección Digital Multipunto* de *${obtenerNombreTaller()}* 🩺🔧\n\n` +
    `🚘 *Vehículo:* ${vehiculo?.marca || ''} ${vehiculo?.modelo || ''} (${vehiculo?.anio || ''}) · Placas: *${vehiculo?.placas || 'N/A'}*\n` +
    `📋 *Orden:* #${Number(servicio?.id || 0)}\n`;

  if (rojos.length > 0) {
    cuerpo += `\n🔴 *Atención Urgente (${rojos.length}):*\n${fmtLista(rojos)}\n`;
  }
  if (amarillos.length > 0) {
    cuerpo += `\n🟡 *Vigilar / Próximo Servicio (${amarillos.length}):*\n${fmtLista(amarillos)}\n`;
  }
  if (verdes.length > 0) {
    cuerpo += `\n🟢 *Puntos en Buen Estado:* ${verdes.length} revisados OK\n`;
  }
  if (dvi?.observaciones_generales) {
    cuerpo += `\n📝 *Observaciones:* ${dvi.observaciones_generales}\n`;
  }
  cuerpo += `\n¿Gustas que te coticemos alguno de los puntos recomendados?`;

  return `https://wa.me/${telefonoFinal}?text=${encodeURIComponent(cuerpo)}`;
}

export function escapeCSV(valor) {
  let texto = String(valor ?? '').replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t\r]/.test(texto)) {
    texto = `'${texto}`;
  }
  return `"${texto.replace(/"/g, '""')}"`;
}

export function comprimirImagenArchivo(file, maxAncho = 1200, calidad = 0.76, { preservarTransparencia = false } = {}) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer el archivo de imagen.'));
    reader.onload = (ev) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Archivo de imagen dañado o no soportado.'));
      img.onload = () => {
        let ancho = img.width;
        let alto = img.height;
        if (ancho > maxAncho) {
          alto = Math.round((alto * maxAncho) / ancho);
          ancho = maxAncho;
        }
        const canvas = document.createElement('canvas');
        canvas.width = ancho;
        canvas.height = alto;
        const ctx = canvas.getContext('2d');
        const esConAlfa =
          preservarTransparencia && (file.type === 'image/png' || file.type === 'image/webp');
        if (!esConAlfa) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, ancho, alto);
        }
        ctx.drawImage(img, 0, 0, ancho, alto);

        const mimeSalida = esConAlfa ? 'image/webp' : 'image/jpeg';
        canvas.toBlob(
          (blob) => {
            if (!blob && esConAlfa) {
              canvas.toBlob(
                (pngBlob) => {
                  if (!pngBlob) reject(new Error('Error comprimiendo imagen.'));
                  else resolve(pngBlob);
                },
                'image/png'
              );
              return;
            }
            if (!blob) reject(new Error('Error comprimiendo imagen.'));
            else resolve(blob);
          },
          mimeSalida,
          calidad
        );
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  });
}
