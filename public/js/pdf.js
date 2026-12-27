import { state, DOMINIO_TALLER } from './state.js';
import {
  obtenerNombreTaller,
  obtenerSubtituloTaller,
  obtenerContactoTallerLinea,
  obtenerDatosFiscalesTallerLinea,
  obtenerFechaLocalISO,
  ordenarPorFechaReciente,
  formatearMoneda,
  calcularTotalesOrdenFrontend,
  parseRefacciones,
  parseEvidencias,
  esUrlImagenSegura,
  escapeHtml
} from './utils.js';
import { confirmarAccion, mostrarToast } from './ui.js';

async function confirmarYGuardarPDF(doc, { titulo = 'Descargar PDF', descripcion = '', nombreArchivo = 'Documento.pdf' } = {}) {
  const confirmado = await confirmarAccion({
    titulo: `📄 ${titulo}`,
    mensaje: `${descripcion ? `${descripcion}\n` : ''}Archivo: ${nombreArchivo}\n\n¿Deseas descargar este PDF ahora?`,
    textoConfirmar: '⬇ Descargar PDF'
  });
  if (!confirmado) return false;
  doc.save(nombreArchivo);
  mostrarToast(`PDF "${nombreArchivo}" descargado correctamente.`, 'success', 4500);
  return true;
}

// Limpia caracteres fuera de ISO-8859-1 (em-dash, emojis) que jsPDF Helvetica no puede renderizar
function limpiarTextoPDF(valor) {
  return String(valor ?? '')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function cargarImagenParaPDF(url, timeoutMs = 10000) {
  return new Promise((resolve) => {
    let finalizado = false;
    const done = (val) => {
      if (finalizado) return;
      finalizado = true;
      clearTimeout(timer);
      resolve(val);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const maxW = 700;
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (w > maxW) {
          h = Math.round((h * maxW) / w);
          w = maxW;
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        done({ dataUrl: canvas.toDataURL('image/jpeg', 0.8), ratio: w / (h || 1) });
      } catch (e) {
        done(null);
      }
    };
    img.onerror = () => done(null);
    img.src = url;
  });
}

export async function descargarNotaPDF(servicio, vehiculoObj = null) {
  if (!state.clienteDataGlobal) {
    mostrarToast('No hay información de cliente cargada.', 'warning');
    return;
  }

  if (!window.jspdf || !window.jspdf.jsPDF) {
    imprimirNotaClasica(servicio);
    return;
  }

  const vehiculo =
    vehiculoObj ||
    (state.clienteDataGlobal.vehiculos || []).find(v => Number(v.id) === Number(servicio.vehiculo_id)) ||
    {};
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' });

  const esCotizacion = servicio.estado === 'Cotización';
  const tituloDoc = esCotizacion ? 'COTIZACION DE SERVICIO' : 'NOTA DE SERVICIO AUTOMOTRIZ';
  const totSrv = calcularTotalesOrdenFrontend(servicio);
  const total = totSrv.total_orden.toFixed(2);
  const atendidoPor = servicio.editado_por || servicio.creado_por || 'Personal Autorizado';
  const mecanicoAsignado = String(servicio.mecanico_asignado || '').trim();
  const kmMostrar = Number(servicio.kilometraje_ingreso) || Number(vehiculo.kilometraje) || 0;
  const nombreTaller = limpiarTextoPDF(obtenerNombreTaller().toUpperCase());
  const contactoTaller = limpiarTextoPDF(obtenerContactoTallerLinea());
  const fiscalTaller = limpiarTextoPDF(obtenerDatosFiscalesTallerLinea());
  const subtituloPdf = contactoTaller || limpiarTextoPDF(obtenerSubtituloTaller());

  doc.setFillColor(255, 69, 0);
  doc.rect(0, 0, 216, 4, 'F');

  let textoInicioX = 14;
  if (state.configTallerGlobal.logo_url) {
    const logoLoaded = await cargarImagenParaPDF(state.configTallerGlobal.logo_url);
    if (logoLoaded) {
      const logoH = 14;
      const logoW = Math.min(34, logoH * (logoLoaded.ratio || 1));
      doc.addImage(logoLoaded.dataUrl, 'JPEG', 14, 8, logoW, logoH);
      textoInicioX = 14 + logoW + 4;
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(255, 69, 0);
  doc.text(nombreTaller.slice(0, 34), textoInicioX, 14);

  doc.setFontSize(8.2);
  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'normal');
  doc.text(subtituloPdf.slice(0, 66), textoInicioX, 19);
  if (fiscalTaller) {
    doc.setFontSize(7.5);
    doc.text(fiscalTaller.slice(0, 82), textoInicioX, 23.2);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(tituloDoc, 202, 14, { align: 'right' });
  doc.setFontSize(9.5);
  doc.setTextColor(255, 69, 0);
  doc.text(limpiarTextoPDF(`Folio: #${Number(servicio.id)}  |  Fecha: ${servicio.fecha || ''}`), 202, 20, { align: 'right' });

  const yDiv = fiscalTaller ? 26.5 : 25;
  doc.setDrawColor(226, 232, 240);
  doc.line(14, yDiv, 202, yDiv);

  const yBoxes = yDiv + 3.5;
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(14, yBoxes, 91, 27, 2, 2, 'FD');
  doc.roundedRect(111, yBoxes, 91, 27, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text('DATOS DEL CLIENTE', 18, yBoxes + 6);
  doc.text('DATOS DEL VEHICULO', 115, yBoxes + 6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text(limpiarTextoPDF(`Nombre: ${String(state.clienteDataGlobal.nombre || '').slice(0, 38)}`), 18, yBoxes + 12);
  doc.text(limpiarTextoPDF(`Telefono: ${state.clienteDataGlobal.telefono || 'N/A'}`), 18, yBoxes + 17.5);
  const lineaFiscalCli = state.clienteDataGlobal.rfc
    ? `RFC: ${state.clienteDataGlobal.rfc}`
    : `Email: ${String(state.clienteDataGlobal.email || 'No registrado').slice(0, 38)}`;
  doc.text(limpiarTextoPDF(lineaFiscalCli), 18, yBoxes + 23);

  doc.text(limpiarTextoPDF(`Auto: ${vehiculo.marca || ''} ${vehiculo.modelo || ''} (${vehiculo.anio || ''})`), 115, yBoxes + 12);
  doc.text(
    limpiarTextoPDF(`Placas: ${vehiculo.placas || 'N/A'}${vehiculo.vin ? ' | VIN: ' + String(vehiculo.vin).slice(-8) : ''}`),
    115,
    yBoxes + 17.5
  );
  doc.text(
    limpiarTextoPDF(`KM: ${kmMostrar > 0 ? kmMostrar.toLocaleString() + ' km' : 'N/A'}${vehiculo.motor ? ' | ' + String(vehiculo.motor).slice(0, 22) : ''}`),
    115,
    yBoxes + 23
  );

  let cursorY = yBoxes + 34;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  const lineaEstado = limpiarTextoPDF(
    `Estado: ${servicio.estado}   |   Atendido por: ${atendidoPor}${mecanicoAsignado ? `   |   Mecanico: ${mecanicoAsignado}` : ''}`
  );
  doc.text(lineaEstado, 14, cursorY);
  cursorY += 6;

  doc.setFont('helvetica', 'bold');
  doc.text('Motivo de Ingreso / Falla Reportada:', 14, cursorY);
  cursorY += 4.5;
  doc.setFont('helvetica', 'normal');
  const diagLines = doc.splitTextToSize(limpiarTextoPDF(servicio.diagnostico || 'Sin especificar'), 188);
  doc.text(diagLines, 14, cursorY);
  cursorY += diagLines.length * 4.5 + 3;

  if (servicio.trabajo_realizado) {
    doc.setFont('helvetica', 'bold');
    doc.text('Observaciones / Trabajo Realizado:', 14, cursorY);
    cursorY += 4.5;
    doc.setFont('helvetica', 'normal');
    const trabLines = doc.splitTextToSize(limpiarTextoPDF(servicio.trabajo_realizado), 188);
    doc.text(trabLines, 14, cursorY);
    cursorY += trabLines.length * 4.5 + 4;
  }

  const listaRefacciones = parseRefacciones(servicio.refacciones);
  const filas = [];
  if (listaRefacciones.length > 0) {
    listaRefacciones.forEach(item => {
      const qtyTxt = Number(item.cantidad) > 1 ? ` (x${Number(item.cantidad)})` : '';
      filas.push([limpiarTextoPDF(`Refaccion: ${item.descripcion}${qtyTxt}`), formatearMoneda(item.precio)]);
    });
  } else if (Number(servicio.costo_piezas) > 0) {
    filas.push(['Refacciones y Consumibles (General)', formatearMoneda(servicio.costo_piezas)]);
  }
  filas.push(['Mano de Obra Especializada', formatearMoneda(servicio.costo_mano_obra)]);
  if (totSrv.descuento > 0) {
    filas.push(['Descuento Aplicado', `-${formatearMoneda(totSrv.descuento)}`]);
  }
  if (totSrv.aplicar_iva) {
    filas.push([`IVA (${totSrv.tasa_iva}%)`, formatearMoneda(totSrv.monto_iva)]);
  }

  doc.autoTable({
    startY: cursorY,
    head: [['Concepto / Desglose de Refaccion y Trabajo', 'Importe (MXN)']],
    body: filas,
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], textColor: 255, fontSize: 9 },
    bodyStyles: { fontSize: 8.5, textColor: [30, 41, 59] },
    columnStyles: { 1: { halign: 'right', cellWidth: 38 } },
    margin: { left: 14, right: 14 }
  });

  cursorY = doc.lastAutoTable.finalY + 8;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(255, 69, 0);
  doc.text(`TOTAL: $${Number(total).toLocaleString('es-MX', { minimumFractionDigits: 2 })} MXN`, 202, cursorY, { align: 'right' });
  cursorY += 6;

  const pagadoPdf = Number(servicio.total_pagado) || 0;
  if (pagadoPdf > 0) {
    const saldoPdf = Math.max(0, Number(total) - pagadoPdf);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(51, 65, 85);
    doc.text(
      `Abonado / Pagado: ${formatearMoneda(pagadoPdf)} MXN   |   Saldo Pendiente: ${formatearMoneda(saldoPdf)} MXN`,
      202,
      cursorY,
      { align: 'right' }
    );
    cursorY += 6;
  } else {
    cursorY += 2;
  }

  if (servicio.proximo_servicio_fecha) {
    if (cursorY > 235) {
      doc.addPage();
      cursorY = 20;
    }
    doc.setFillColor(255, 251, 235);
    doc.setDrawColor(245, 158, 11);
    doc.roundedRect(14, cursorY, 188, 16, 2, 2, 'FD');
    doc.setFontSize(8.5);
    doc.setTextColor(146, 64, 14);
    doc.setFont('helvetica', 'bold');
    doc.text(
      limpiarTextoPDF(
        `PROXIMO MANTENIMIENTO RECOMENDADO: ${servicio.proximo_servicio_fecha}${Number(servicio.proximo_servicio_km) > 0 ? '  |  Meta: ' + Number(servicio.proximo_servicio_km).toLocaleString() + ' km' : ''}`
      ),
      18,
      cursorY + 6
    );
    doc.setFont('helvetica', 'normal');
    doc.text(limpiarTextoPDF(`Servicio: ${servicio.proximo_motivo || 'Mantenimiento preventivo general'}`), 18, cursorY + 12);
    cursorY += 22;
  }

  if (cursorY > 240) {
    doc.addPage();
    cursorY = 25;
  }
  cursorY += 14;
  doc.setDrawColor(148, 163, 184);
  doc.line(24, cursorY, 94, cursorY);
  doc.line(122, cursorY, 192, cursorY);
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text('Firma de Conformidad del Cliente', 59, cursorY + 5, { align: 'center' });
  doc.text(limpiarTextoPDF(`Taller / Atendido por: ${atendidoPor}`), 157, cursorY + 5, { align: 'center' });

  const evidencias = parseEvidencias(servicio.evidencias);
  if (evidencias.length > 0) {
    const evidenciasCargadas = [];
    for (let i = 0; i < evidencias.length; i++) {
      const evi = evidencias[i];
      const loaded = await cargarImagenParaPDF(evi.url);
      if (loaded) evidenciasCargadas.push({ evi, loaded });
    }

    if (evidenciasCargadas.length > 0) {
      doc.addPage();
      doc.setFillColor(255, 69, 0);
      doc.rect(0, 0, 216, 4, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.setTextColor(15, 23, 42);
      doc.text(limpiarTextoPDF(`EVIDENCIA FOTOGRAFICA - ORDEN #${Number(servicio.id)}`), 14, 16);

      let xPos = 14;
      let yPos = 24;
      const boxW = 90;
      const boxH = 62;
      const innerW = boxW - 4;
      const innerH = boxH - 4;

      for (const { evi, loaded } of evidenciasCargadas) {
        if (yPos + boxH + 15 > 265) {
          doc.addPage();
          xPos = 14;
          yPos = 20;
        }

        doc.setDrawColor(203, 213, 225);
        doc.roundedRect(xPos, yPos, boxW, boxH + 10, 2, 2, 'D');

        // Preserva relación de aspecto sin distorsionar fotos verticales de celular
        const ratio = loaded.ratio || 1;
        let drawW = innerW;
        let drawH = drawW / ratio;
        if (drawH > innerH) {
          drawH = innerH;
          drawW = drawH * ratio;
        }
        const offsetX = xPos + 2 + (innerW - drawW) / 2;
        const offsetY = yPos + 2 + (innerH - drawH) / 2;
        doc.addImage(loaded.dataUrl, 'JPEG', offsetX, offsetY, drawW, drawH);

        doc.setFontSize(7.5);
        doc.setTextColor(51, 65, 85);
        doc.setFont('helvetica', 'bold');
        doc.text(limpiarTextoPDF(evi.tipo || 'Evidencia'), xPos + 3, yPos + boxH + 3);
        doc.setFont('helvetica', 'normal');
        doc.text(limpiarTextoPDF(evi.descripcion || evi.fecha || '').slice(0, 44), xPos + 3, yPos + boxH + 7.5);

        if (xPos === 14) {
          xPos = 112;
        } else {
          xPos = 14;
          yPos += boxH + 16;
        }
      }
    }
  }

  const prefijo = esCotizacion ? 'Cotizacion' : 'Nota_Servicio';
  const nombreLimpio = String(state.clienteDataGlobal.nombre || 'Cliente').replace(/[^a-zA-Z0-9_-]+/g, '_');
  const archivoNota = `${prefijo}_${Number(servicio.id)}_${nombreLimpio}.pdf`;
  await confirmarYGuardarPDF(doc, {
    titulo: esCotizacion ? `Descargar Cotización #${Number(servicio.id)}` : `Descargar Nota de Servicio #${Number(servicio.id)}`,
    descripcion: `Cliente: ${state.clienteDataGlobal.nombre} · Total: $${Number(total).toLocaleString('es-MX', { minimumFractionDigits: 2 })} MXN`,
    nombreArchivo: archivoNota
  });
}

export async function descargarHistorialVehiculoPDF(vehiculo) {
  if (!state.clienteDataGlobal || !vehiculo) return;
  if (!window.jspdf || !window.jspdf.jsPDF) {
    mostrarToast('La librería PDF aún está cargando. Intenta de nuevo en unos segundos.', 'warning');
    return;
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' });
  const servicios = ordenarPorFechaReciente(vehiculo.servicios || []);
  const nombreTaller = obtenerNombreTaller();
  const contactoTaller = obtenerContactoTallerLinea();

  doc.setFillColor(255, 69, 0);
  doc.rect(0, 0, 216, 4, 'F');

  let textoInicioX = 14;
  if (state.configTallerGlobal.logo_url) {
    const logoLoaded = await cargarImagenParaPDF(state.configTallerGlobal.logo_url);
    if (logoLoaded) {
      const logoH = 13;
      const logoW = Math.min(30, logoH * (logoLoaded.ratio || 1));
      doc.addImage(logoLoaded.dataUrl, 'JPEG', 14, 8, logoW, logoH);
      textoInicioX = 14 + logoW + 4;
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(255, 69, 0);
  doc.text('HISTORIAL CLINICO DE VEHICULO', textoInicioX, 15);

  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'normal');
  doc.text(
    limpiarTextoPDF(
      `${nombreTaller}${contactoTaller ? '  |  ' + contactoTaller : ''}  |  Generado: ${obtenerFechaLocalISO()}`
    ),
    textoInicioX,
    21
  );

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(
    limpiarTextoPDF(
      `Vehiculo: ${vehiculo.marca} ${vehiculo.modelo} (${vehiculo.anio})  |  Placas: ${vehiculo.placas}  |  KM Actual: ${(Number(vehiculo.kilometraje) || 0).toLocaleString()} km`
    ),
    14,
    31
  );
  doc.setFont('helvetica', 'normal');
  doc.text(limpiarTextoPDF(`Propietario: ${state.clienteDataGlobal.nombre}  |  Tel: ${state.clienteDataGlobal.telefono}`), 14, 37);

  let totalInvertido = 0;
  const filas = servicios.map(s => {
    const total = calcularTotalesOrdenFrontend(s).total_orden;
    if (s.estado !== 'Cotización') totalInvertido += total;
    return [
      s.fecha || '',
      `#${s.id}`,
      limpiarTextoPDF(s.estado || ''),
      limpiarTextoPDF(s.mecanico_asignado || '-'),
      Number(s.kilometraje_ingreso) > 0 ? `${Number(s.kilometraje_ingreso).toLocaleString()} km` : '-',
      limpiarTextoPDF(String(s.diagnostico || '').slice(0, 55)),
      formatearMoneda(total)
    ];
  });

  doc.autoTable({
    startY: 43,
    head: [['Fecha', 'Folio', 'Estado', 'Mecanico', 'KM', 'Motivo / Diagnostico', 'Total']],
    body: filas.length > 0 ? filas : [['-', '-', '-', '-', '-', 'Sin servicios registrados', '$0.00']],
    theme: 'striped',
    headStyles: { fillColor: [30, 41, 59], fontSize: 8.5 },
    bodyStyles: { fontSize: 8 },
    columnStyles: { 6: { halign: 'right' } },
    margin: { left: 14, right: 14 }
  });

  let yFin = doc.lastAutoTable.finalY + 8;
  if (yFin > 262) {
    doc.addPage();
    yFin = 20;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(255, 69, 0);
  doc.text(`Total Invertido (sin cotizaciones): ${formatearMoneda(totalInvertido)} MXN`, 202, yFin, { align: 'right' });

  const archivoHist = `Historial_${String(vehiculo.placas || 'Auto').replace(/[^a-zA-Z0-9_-]+/g, '_')}.pdf`;
  await confirmarYGuardarPDF(doc, {
    titulo: `Descargar Historial de ${vehiculo.marca} ${vehiculo.modelo}`,
    descripcion: `Placas: ${vehiculo.placas} · ${servicios.length} orden(es) en historial`,
    nombreArchivo: archivoHist
  });
}

export function imprimirNotaClasica(servicio) {
  if (!state.clienteDataGlobal) {
    mostrarToast('No hay información de cliente cargada.', 'warning');
    return;
  }

  const vehiculo = (state.clienteDataGlobal.vehiculos || []).find(v => Number(v.id) === Number(servicio.vehiculo_id)) || {};
  const totSrv = calcularTotalesOrdenFrontend(servicio);
  const total = totSrv.total_orden.toFixed(2);
  const atendidoPor = escapeHtml(servicio.editado_por || servicio.creado_por || 'Personal Autorizado');
  const mecanicoAsignado = escapeHtml(String(servicio.mecanico_asignado || '').trim());
  const nombreTallerHtml = escapeHtml(obtenerNombreTaller().toUpperCase());
  const contactoTallerHtml = escapeHtml(obtenerContactoTallerLinea());
  const fiscalTallerHtml = escapeHtml(obtenerDatosFiscalesTallerLinea());
  const dominioAppHtml = escapeHtml(state.configTallerGlobal.dominio_app || DOMINIO_TALLER);
  const logoHtml =
    state.configTallerGlobal.logo_url && esUrlImagenSegura(state.configTallerGlobal.logo_url)
      ? `<img src="${escapeHtml(state.configTallerGlobal.logo_url)}" alt="Logo" style="max-height: 68px; max-width: 220px; object-fit: contain; margin-bottom: 8px;"><br>`
      : '';
  const listaRefacciones = parseRefacciones(servicio.refacciones);
  const kmMostrar = Number(servicio.kilometraje_ingreso) || Number(vehiculo.kilometraje) || 0;

  let filasTabla = '';
  if (listaRefacciones.length > 0) {
    listaRefacciones.forEach(item => {
      const qtyTxt = Number(item.cantidad) > 1 ? ` (x${Number(item.cantidad)})` : '';
      filasTabla += `<tr><td>🔧 Refacción: ${escapeHtml(item.descripcion)}${qtyTxt}</td><td style="text-align: right;">$${Number(item.precio).toFixed(2)}</td></tr>`;
    });
  } else if (Number(servicio.costo_piezas) > 0) {
    filasTabla += `<tr><td>🔧 Refacciones y Consumibles (General)</td><td style="text-align: right;">$${Number(servicio.costo_piezas).toFixed(2)}</td></tr>`;
  }
  filasTabla += `<tr><td>🛠️ Mano de Obra Especializada</td><td style="text-align: right;">$${Number(servicio.costo_mano_obra).toFixed(2)}</td></tr>`;
  if (totSrv.descuento > 0) {
    filasTabla += `<tr><td>🏷️ Descuento Aplicado</td><td style="text-align: right;">-$${totSrv.descuento.toFixed(2)}</td></tr>`;
  }
  if (totSrv.aplicar_iva) {
    filasTabla += `<tr><td>🧾 IVA (${totSrv.tasa_iva}%)</td><td style="text-align: right;">$${totSrv.monto_iva.toFixed(2)}</td></tr>`;
  }

  const bloqueProximoServicio = servicio.proximo_servicio_fecha
    ? `<div style="background: #fffbeb; border: 1px solid #f59e0b; padding: 10px; border-radius: 6px; margin-top: 15px; font-size: 13px;">
         <strong>🔔 Recordatorio de Próximo Mantenimiento:</strong> ${escapeHtml(servicio.proximo_servicio_fecha)}
         ${Number(servicio.proximo_servicio_km) > 0 ? ` | <strong>Kilometraje sugerido:</strong> ${Number(servicio.proximo_servicio_km).toLocaleString()} km` : ''}
         ${servicio.proximo_motivo ? `<br><strong>Servicio recomendado:</strong> ${escapeHtml(servicio.proximo_motivo)}` : ''}
       </div>`
    : '';

  const ventanaImpresion = window.open('', '_blank', 'width=800,height=700');
  if (!ventanaImpresion) {
    mostrarToast('El navegador bloqueó la ventana emergente. Usa el botón verde "📄 PDF" para descargar directamente.', 'warning', 5000);
    return;
  }

  // Sin script inline para cumplir con CSP estricta
  const contenidoHTML = `
    <!DOCTYPE html>
    <html lang="es">
    <head>
      <meta charset="UTF-8">
      <title>Nota_de_Servicio_${Number(servicio.id)}_${escapeHtml(state.clienteDataGlobal.nombre).replace(/\s+/g, '_')}</title>
      <style>
        body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; padding: 30px; color: #1e293b; line-height: 1.5; }
        .header { text-align: center; border-bottom: 2px solid #ff4500; padding-bottom: 12px; margin-bottom: 20px; }
        .header h1 { margin: 0; font-size: 24px; color: #ff4500; text-transform: uppercase; }
        .header p { margin: 4px 0 0 0; font-size: 13px; color: #64748b; font-weight: 600; text-transform: uppercase; letter-spacing: 1px; }
        .folio { font-weight: bold; color: #ff4500; font-size: 14px; margin-top: 6px; }
        .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-bottom: 20px; }
        .box { background: #f8fafc; border: 1px solid #e2e8f0; padding: 12px; border-radius: 6px; font-size: 13px; }
        .box-title { font-weight: bold; color: #0f172a; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; margin-bottom: 8px; text-transform: uppercase; font-size: 12px; }
        .box p { margin: 3px 0; }
        .service-details { background: #fff; border: 1px solid #e2e8f0; padding: 15px; border-radius: 6px; margin-bottom: 20px; font-size: 13px; }
        table { width: 100%; border-collapse: collapse; margin-top: 15px; font-size: 13px; }
        th, td { border: 1px solid #cbd5e1; padding: 10px; text-align: left; }
        th { background-color: #f1f5f9; color: #334155; }
        .total-container { text-align: right; margin-top: 20px; font-size: 15px; }
        .total-amount { font-size: 22px; color: #ff4500; font-weight: bold; }
        .footer { margin-top: 40px; text-align: center; font-size: 11px; color: #94a3b8; border-top: 1px solid #e2e8f0; padding-top: 15px; }
      </style>
    </head>
    <body>
      <div class="header">
        ${logoHtml}
        <h1>${logoHtml ? nombreTallerHtml : `⚙️ ${nombreTallerHtml} ⚙️`}</h1>
        <p>${servicio.estado === 'Cotización' ? 'COTIZACION DE SERVICIO AUTOMOTRIZ' : escapeHtml(obtenerSubtituloTaller())}</p>
        ${contactoTallerHtml ? `<p style="font-size: 12px; color: #475569; margin-top: 3px;">${contactoTallerHtml}</p>` : ''}
        ${fiscalTallerHtml ? `<p style="font-size: 11px; color: #64748b; margin-top: 2px; text-transform: none;">${fiscalTallerHtml}</p>` : ''}
        <div class="folio">Orden N°: #${Number(servicio.id)} | Fecha: ${escapeHtml(servicio.fecha)}</div>
      </div>
      <div class="grid">
        <div class="box">
          <div class="box-title">👤 Datos del Cliente</div>
          <p><strong>Nombre:</strong> ${escapeHtml(state.clienteDataGlobal.nombre)}</p>
          <p><strong>Teléfono / WhatsApp:</strong> ${escapeHtml(state.clienteDataGlobal.telefono)}</p>
          <p><strong>Email:</strong> ${escapeHtml(state.clienteDataGlobal.email || 'No registrado')}</p>
        </div>
        <div class="box">
          <div class="box-title">🚗 Datos del Vehículo</div>
          <p><strong>Vehículo:</strong> ${escapeHtml(vehiculo.marca || '')} ${escapeHtml(vehiculo.modelo || '')} (${vehiculo.anio ? Number(vehiculo.anio) : ''})</p>
          <p><strong>Placas / Matrícula:</strong> ${escapeHtml(vehiculo.placas || 'N/A')}</p>
          <p><strong>Kilometraje:</strong> ${kmMostrar > 0 ? kmMostrar.toLocaleString() + ' km' : 'N/A'}</p>
        </div>
      </div>
      <div class="service-details">
        <div class="box-title">📋 Detalle del Servicio</div>
        <p><strong>Motivo de Ingreso / Falla Reportada:</strong> ${escapeHtml(servicio.diagnostico)}</p>
        <p><strong>Comentarios Generales:</strong> ${escapeHtml(servicio.trabajo_realizado || 'Sin observaciones registradas')}</p>
        <p><strong>Estado Actual:</strong> <strong>${escapeHtml(servicio.estado)}</strong> | <strong>Atendido por:</strong> ${atendidoPor}${mecanicoAsignado ? ` | <strong>Mecánico:</strong> ${mecanicoAsignado}` : ''}</p>
      </div>
      <table>
        <thead>
          <tr><th>Concepto / Desglose de Refacción y Trabajo</th><th style="text-align: right; width: 140px;">Importe ($)</th></tr>
        </thead>
        <tbody>${filasTabla}</tbody>
      </table>
      ${bloqueProximoServicio}
      <div class="total-container">
        <p>Total Importe: <span class="total-amount">$${total} MXN</span></p>
      </div>
      <div class="footer">
        <p>Gracias por su confianza. ${escapeHtml(obtenerNombreTaller())}${contactoTallerHtml ? ` — ${contactoTallerHtml}` : ` — ${dominioAppHtml}`}</p>
      </div>
    </body>
    </html>
  `;
  ventanaImpresion.document.write(contenidoHTML);
  ventanaImpresion.document.close();
  ventanaImpresion.focus();

  const dispararImpresion = () => {
    try {
      ventanaImpresion.print();
    } catch (e) {}
  };
  const imgs = Array.from(ventanaImpresion.document.images || []);
  if (imgs.length === 0) {
    setTimeout(dispararImpresion, 200);
  } else {
    let pendientes = imgs.length;
    let impreso = false;
    const terminarUno = () => {
      pendientes -= 1;
      if (pendientes <= 0 && !impreso) {
        impreso = true;
        dispararImpresion();
      }
    };
    imgs.forEach((im) => {
      if (im.complete) terminarUno();
      else {
        im.addEventListener('load', terminarUno, { once: true });
        im.addEventListener('error', terminarUno, { once: true });
      }
    });
    setTimeout(() => {
      if (!impreso) {
        impreso = true;
        dispararImpresion();
      }
    }, 2500);
  }
}

export async function descargarReporteFinancieroPDF() {
  if (!state.reporteActualGlobal) {
    mostrarToast('Primero genera un reporte.', 'warning');
    return;
  }
  if (!window.jspdf || !window.jspdf.jsPDF) {
    mostrarToast('La librería PDF aún está cargando. Intenta nuevamente.', 'warning');
    return;
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'letter' });
  const r = state.reporteActualGlobal.resumen;
  const f = state.reporteActualGlobal.filtros || {};
  const nombreTaller = obtenerNombreTaller().toUpperCase();
  const contactoTaller = obtenerContactoTallerLinea();
  const mecLabel =
    f.mecanico === '__SIN_ASIGNAR__'
      ? 'Sin asignar'
      : f.mecanico && f.mecanico !== 'todos'
        ? f.mecanico
        : 'Todos';

  doc.setFillColor(255, 69, 0);
  doc.rect(0, 0, 280, 4, 'F');

  let textoInicioX = 14;
  if (state.configTallerGlobal.logo_url) {
    const logoLoaded = await cargarImagenParaPDF(state.configTallerGlobal.logo_url);
    if (logoLoaded) {
      const logoH = 12;
      const logoW = Math.min(28, logoH * (logoLoaded.ratio || 1));
      doc.addImage(logoLoaded.dataUrl, 'JPEG', 14, 7.5, logoW, logoH);
      textoInicioX = 14 + logoW + 4;
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(37, 99, 235);
  doc.text(limpiarTextoPDF(`REPORTE FINANCIERO Y OPERATIVO - ${nombreTaller}`), textoInicioX, 14.5);

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text(
    limpiarTextoPDF(
      `Periodo: ${f.desde || 'Inicio'} a ${f.hasta || 'Hoy'}  |  Estado: ${f.estado || 'Todos'}  |  Mecanico: ${mecLabel}${contactoTaller ? '  |  ' + contactoTaller : ''}`
    ),
    textoInicioX,
    20.5
  );

  // Resumen completo de los 8 KPIs financieros
  doc.autoTable({
    startY: 26,
    head: [
      [
        'Ingresos Facturados',
        'Cobrado en Caja',
        'Saldo por Cobrar',
        'Mano de Obra',
        'Refacciones',
        'Comisiones Mecanicos',
        'Gastos del Taller',
        'Utilidad Neta (Caja)'
      ]
    ],
    body: [
      [
        `${formatearMoneda(r.total_ingresos)} (${r.total_ordenes || 0} ord.)`,
        formatearMoneda(r.total_cobrado),
        formatearMoneda(r.saldo_por_cobrar),
        formatearMoneda(r.total_mano_obra),
        formatearMoneda(r.total_piezas),
        formatearMoneda(r.total_comisiones),
        `${formatearMoneda(r.total_gastos)} (${r.cantidad_gastos || 0})`,
        formatearMoneda(r.utilidad_neta_caja)
      ]
    ],
    theme: 'grid',
    headStyles: { fillColor: [15, 23, 42], fontSize: 7.5 },
    bodyStyles: { fontSize: 8, fontStyle: 'bold' },
    margin: { left: 14, right: 14 }
  });

  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text(
    limpiarTextoPDF(
      `Ticket Promedio: ${formatearMoneda(r.ticket_promedio)}   |   Cotizaciones Abiertas: ${r.cotizaciones_cantidad || 0} (${formatearMoneda(r.cotizaciones_monto)})   |   Utilidad Operativa (Facturado - Gastos - Comisiones): ${formatearMoneda(r.utilidad_operativa)}`
    ),
    14,
    doc.lastAutoTable.finalY + 5.5
  );

  // Tabla compacta: Cobros por Método de Pago (Corte de Caja) y Comisiones por Mecánico
  const metodos = (state.reporteActualGlobal.por_metodo_pago || []).filter((m) => Number(m.total) > 0 || Number(m.cantidad) > 0);
  const mecanicos = state.reporteActualGlobal.por_mecanico || [];
  let yDespuesResumen = doc.lastAutoTable.finalY + 9;

  if (metodos.length > 0) {
    doc.autoTable({
      startY: yDespuesResumen,
      head: [['Corte de Caja - Metodo de Pago', 'Cantidad de Pagos', 'Total Cobrado']],
      body: metodos.map((m) => [limpiarTextoPDF(m.metodo_pago), String(m.cantidad || 0), formatearMoneda(m.total)]),
      theme: 'striped',
      headStyles: { fillColor: [5, 150, 105], fontSize: 8 },
      bodyStyles: { fontSize: 7.8 },
      columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right', fontStyle: 'bold' } },
      margin: { left: 14, right: 150 }
    });
    yDespuesResumen = doc.lastAutoTable.finalY + 6;
  }

  if (mecanicos.length > 0) {
    doc.autoTable({
      startY: yDespuesResumen,
      head: [['Mecanico', 'Ordenes', 'Mano de Obra', '% Prom.', 'Comision a Pagar']],
      body: mecanicos.map((m) => {
        const obra = Number(m.mano_obra) || 0;
        const com = Number(m.comision_total) || 0;
        const pctProm = obra > 0 ? `${((com / obra) * 100).toFixed(1)}%` : '0.0%';
        return [
          limpiarTextoPDF(m.mecanico),
          String(m.ordenes || 0),
          formatearMoneda(obra),
          pctProm,
          formatearMoneda(com)
        ];
      }),
      theme: 'striped',
      headStyles: { fillColor: [67, 56, 202], fontSize: 8 },
      bodyStyles: { fontSize: 7.8 },
      columnStyles: {
        1: { halign: 'right' },
        2: { halign: 'right' },
        3: { halign: 'right' },
        4: { halign: 'right', fontStyle: 'bold' }
      },
      margin: { left: 14, right: 14 }
    });
    yDespuesResumen = doc.lastAutoTable.finalY + 7;
  }

  const filas = (state.reporteActualGlobal.ordenes || []).map(o => [
    o.fecha,
    `#${o.servicio_id}`,
    limpiarTextoPDF(o.estado),
    limpiarTextoPDF(o.cliente_nombre),
    limpiarTextoPDF(`${o.vehiculo} (${o.placas})`),
    limpiarTextoPDF(o.mecanico_asignado || 'Sin asignar'),
    formatearMoneda(o.costo_piezas),
    formatearMoneda(o.costo_mano_obra),
    formatearMoneda(o.total),
    formatearMoneda(o.total_pagado || 0),
    formatearMoneda(o.saldo_pendiente || 0)
  ]);

  doc.autoTable({
    startY: yDespuesResumen,
    head: [['Fecha', 'Folio', 'Estado', 'Cliente', 'Vehiculo', 'Mecanico', 'Piezas', 'M. Obra', 'Total', 'Pagado', 'Saldo']],
    body: filas.length > 0 ? filas : [['-', '-', '-', '-', '-', '-', '$0.00', '$0.00', '$0.00', '$0.00', '$0.00']],
    theme: 'striped',
    headStyles: { fillColor: [30, 41, 59], fontSize: 7.8 },
    bodyStyles: { fontSize: 7.3 },
    columnStyles: {
      6: { halign: 'right' },
      7: { halign: 'right' },
      8: { halign: 'right', fontStyle: 'bold' },
      9: { halign: 'right' },
      10: { halign: 'right' }
    },
    margin: { left: 14, right: 14 }
  });

  const archivoRep = `Reporte_Taller_${f.desde || 'todo'}_a_${f.hasta || 'hoy'}.pdf`;
  await confirmarYGuardarPDF(doc, {
    titulo: 'Descargar Reporte Financiero PDF',
    descripcion: `Periodo: ${f.desde || 'Inicio'} a ${f.hasta || 'Hoy'} · Ingresos: ${formatearMoneda(r.total_ingresos)}`,
    nombreArchivo: archivoRep
  });
}

// Estado de Cuenta PDF para Clientes Corporativos / Flotillas (o cualquier cliente)
export async function descargarEstadoCuentaClientePDF(cliente) {
  if (!cliente) return;
  if (!window.jspdf || !window.jspdf.jsPDF) {
    mostrarToast('La librería PDF aún está cargando. Intenta de nuevo en unos segundos.', 'warning');
    return;
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'letter' });
  const nombreTaller = obtenerNombreTaller().toUpperCase();
  const contactoTaller = obtenerContactoTallerLinea();

  doc.setFillColor(99, 102, 241);
  doc.rect(0, 0, 280, 4, 'F');

  let textoInicioX = 14;
  if (state.configTallerGlobal.logo_url) {
    const logoLoaded = await cargarImagenParaPDF(state.configTallerGlobal.logo_url);
    if (logoLoaded) {
      const logoH = 12;
      const logoW = Math.min(28, logoH * (logoLoaded.ratio || 1));
      doc.addImage(logoLoaded.dataUrl, 'JPEG', 14, 7.5, logoW, logoH);
      textoInicioX = 14 + logoW + 4;
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(79, 70, 229);
  doc.text(limpiarTextoPDF(`ESTADO DE CUENTA ${Number(cliente.es_flotilla) === 1 ? 'DE FLOTILLA ' : ''}- ${nombreTaller}`), textoInicioX, 14.5);

  const fiscalTallerEC = limpiarTextoPDF(obtenerDatosFiscalesTallerLinea());
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text(
    limpiarTextoPDF(
      `Fecha de emision: ${obtenerFechaLocalISO()}${contactoTaller ? '  |  ' + contactoTaller : ''}${fiscalTallerEC ? '  |  ' + fiscalTallerEC : ''}`
    ),
    textoInicioX,
    20
  );

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(
    limpiarTextoPDF(
      `Cliente: ${cliente.nombre}${cliente.razon_social ? '  |  Razon Social: ' + cliente.razon_social : ''}${cliente.rfc ? '  |  RFC: ' + cliente.rfc : ''}`
    ),
    14,
    28
  );
  doc.setFont('helvetica', 'normal');
  doc.text(
    limpiarTextoPDF(
      `Tel: ${cliente.telefono || 'N/A'}${cliente.empresa_contacto ? '  |  Contacto: ' + cliente.empresa_contacto : ''}${Number(cliente.limite_credito) > 0 ? '  |  Limite Credito: ' + formatearMoneda(cliente.limite_credito) + ' (' + (cliente.dias_credito || 0) + ' dias)' : ''}`
    ),
    14,
    33.5
  );

  const resumen = cliente.resumen_cuenta || { total_facturado: 0, total_pagado: 0, saldo_pendiente: 0 };
  doc.autoTable({
    startY: 38,
    head: [['Unidades Registradas', 'Total Facturado (sin cotiz.)', 'Total Pagado / Abonado', 'Saldo Pendiente']],
    body: [
      [
        String((cliente.vehiculos || []).length),
        formatearMoneda(resumen.total_facturado),
        formatearMoneda(resumen.total_pagado),
        formatearMoneda(resumen.saldo_pendiente)
      ]
    ],
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], fontSize: 9 },
    bodyStyles: { fontSize: 10, fontStyle: 'bold' },
    margin: { left: 14, right: 14 }
  });

  const filas = [];
  (cliente.vehiculos || []).forEach(v => {
    ordenarPorFechaReciente(v.servicios || []).forEach(s => {
      const total = calcularTotalesOrdenFrontend(s).total_orden;
      const pagado = Number(s.total_pagado) || 0;
      const saldo = Math.max(0, total - pagado);
      filas.push([
        s.fecha || '',
        `#${s.id}`,
        limpiarTextoPDF(`${v.marca} ${v.modelo} (${v.placas})`),
        limpiarTextoPDF(s.estado || ''),
        limpiarTextoPDF(String(s.diagnostico || '').slice(0, 45)),
        formatearMoneda(total),
        formatearMoneda(pagado),
        formatearMoneda(saldo)
      ]);
    });
  });

  doc.autoTable({
    startY: doc.lastAutoTable.finalY + 8,
    head: [['Fecha', 'Folio', 'Vehiculo / Placas', 'Estado', 'Servicio / Motivo', 'Total', 'Pagado', 'Saldo']],
    body: filas.length > 0 ? filas : [['-', '-', '-', '-', 'Sin servicios registrados', '$0.00', '$0.00', '$0.00']],
    theme: 'striped',
    headStyles: { fillColor: [30, 41, 59], fontSize: 8.5 },
    bodyStyles: { fontSize: 8 },
    columnStyles: { 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'right', fontStyle: 'bold' } },
    margin: { left: 14, right: 14 }
  });

  const nombreLimpio = String(cliente.nombre || 'Cliente').replace(/[^a-zA-Z0-9_-]+/g, '_');
  const archivoEC = `Estado_Cuenta_${nombreLimpio}_${obtenerFechaLocalISO()}.pdf`;
  await confirmarYGuardarPDF(doc, {
    titulo: `Descargar Estado de Cuenta — ${cliente.nombre}`,
    descripcion: `Facturado: ${formatearMoneda(resumen.total_facturado)} · Saldo pendiente: ${formatearMoneda(resumen.saldo_pendiente)}`,
    nombreArchivo: archivoEC
  });
}

// Reporte PDF de Inspección Digital Multipunto (DVI tipo Semáforo)
export async function descargarInspeccionDVIPDF(dvi, servicio, cliente, vehiculo) {
  if (!dvi || !servicio) return;
  if (!window.jspdf || !window.jspdf.jsPDF) {
    mostrarToast('La librería PDF aún está cargando. Intenta de nuevo en unos segundos.', 'warning');
    return;
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' });
  const nombreTaller = obtenerNombreTaller().toUpperCase();
  const contactoTaller = obtenerContactoTallerLinea();

  doc.setFillColor(16, 185, 129);
  doc.rect(0, 0, 216, 4, 'F');

  let textoInicioX = 14;
  if (state.configTallerGlobal.logo_url) {
    const logoLoaded = await cargarImagenParaPDF(state.configTallerGlobal.logo_url);
    if (logoLoaded) {
      const logoH = 12;
      const logoW = Math.min(28, logoH * (logoLoaded.ratio || 1));
      doc.addImage(logoLoaded.dataUrl, 'JPEG', 14, 8, logoW, logoH);
      textoInicioX = 14 + logoW + 4;
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text(`INSPECCION DIGITAL MULTIPUNTO (DVI)`, textoInicioX, 14.5);
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 116, 139);
  doc.text(limpiarTextoPDF(`${nombreTaller}${contactoTaller ? '  |  ' + contactoTaller : ''}`), textoInicioX, 20);
  doc.text(limpiarTextoPDF(`Orden #${Number(servicio.id)}  |  Fecha: ${dvi.fecha || obtenerFechaLocalISO()}`), 202, 14.5, { align: 'right' });

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.text(
    limpiarTextoPDF(
      `Vehiculo: ${vehiculo?.marca || ''} ${vehiculo?.modelo || ''} (${vehiculo?.anio || ''})  |  Placas: ${vehiculo?.placas || 'N/A'}`
    ),
    14,
    29
  );
  doc.setFont('helvetica', 'normal');
  const lineaClienteDvi = doc.splitTextToSize(
    limpiarTextoPDF(
      `Cliente: ${cliente?.nombre || ''} (${cliente?.telefono || ''})  |  Combustible: ${dvi.nivel_combustible || 'N/A'}  |  Testigos: ${dvi.testigos_tablero || 'Ninguno'}`
    ),
    188
  );
  doc.text(lineaClienteDvi, 14, 34.5);
  let yAcc = 34.5 + lineaClienteDvi.length * 4.2 + 1.2;

  const acc = dvi.accesorios || {};
  const listaAcc = [];
  if (acc.llanta_refaccion) listaAcc.push('Llanta refaccion');
  if (acc.gato_llave) listaAcc.push('Gato y llave');
  if (acc.birlo_seguridad) listaAcc.push('Birlo seguridad');
  if (acc.tapetes) listaAcc.push('Tapetes');
  if (acc.estereo_pantalla) listaAcc.push('Estereo');
  if (acc.tarjeta_circulacion) listaAcc.push('Tarjeta circulacion');
  const lineaAcc = doc.splitTextToSize(
    `Accesorios recibidos: ${listaAcc.length > 0 ? listaAcc.join(', ') : 'Sin marcar'}`,
    188
  );
  doc.text(lineaAcc, 14, yAcc);
  const yTablaDvi = yAcc + lineaAcc.length * 4.2 + 2;

  const etiquetasEstado = {
    verde: 'BIEN (OK)',
    amarillo: 'VIGILAR / PROXIMO',
    rojo: 'URGENTE',
    na: 'N/A'
  };

  const filas = (dvi.puntos || []).map(p => [
    limpiarTextoPDF(p.categoria || ''),
    limpiarTextoPDF(p.nombre || ''),
    etiquetasEstado[p.estado] || 'N/A',
    limpiarTextoPDF(p.nota || '')
  ]);

  doc.autoTable({
    startY: yTablaDvi,
    head: [['Sistema', 'Punto Revisado', 'Estado', 'Observaciones']],
    body: filas,
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], fontSize: 8.5 },
    bodyStyles: { fontSize: 8 },
    didParseCell: (hookData) => {
      if (hookData.section === 'body' && hookData.column.index === 2) {
        const txt = String(hookData.cell.raw || '');
        if (txt.startsWith('URGENTE')) {
          hookData.cell.styles.textColor = [185, 28, 28];
          hookData.cell.styles.fontStyle = 'bold';
        } else if (txt.startsWith('VIGILAR')) {
          hookData.cell.styles.textColor = [180, 83, 9];
          hookData.cell.styles.fontStyle = 'bold';
        } else if (txt.startsWith('BIEN')) {
          hookData.cell.styles.textColor = [21, 128, 61];
          hookData.cell.styles.fontStyle = 'bold';
        }
      }
    },
    margin: { left: 14, right: 14 }
  });

  if (dvi.observaciones_generales) {
    const lines = doc.splitTextToSize(limpiarTextoPDF(dvi.observaciones_generales), 188);
    let yObs = doc.lastAutoTable.finalY + 8;
    if (yObs + lines.length * 4.5 + 8 > 265) {
      doc.addPage();
      yObs = 20;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text('Observaciones Generales / Trabajos Recomendados:', 14, yObs);
    doc.setFont('helvetica', 'normal');
    doc.text(lines, 14, yObs + 5);
  }

  const archivoDvi = `Inspeccion_DVI_Orden_${Number(servicio.id)}_${String(vehiculo?.placas || 'Auto').replace(/[^a-zA-Z0-9_-]+/g, '_')}.pdf`;
  await confirmarYGuardarPDF(doc, {
    titulo: `Descargar Inspección DVI — Orden #${Number(servicio.id)}`,
    descripcion: `Vehículo: ${vehiculo?.marca || ''} ${vehiculo?.modelo || ''} (${vehiculo?.placas || 'N/A'})`,
    nombreArchivo: archivoDvi
  });
}

// Reporte PDF formal de Comisiones a Pagar por Mecánico (sin monto de refacciones)
export async function descargarReporteComisionesMecanicoPDF({
  mecanico = 'todos',
  desde = '',
  hasta = '',
  estado = 'todos',
  resumenMecanicos = [],
  ordenes = []
} = {}) {
  if (!window.jspdf || !window.jspdf.jsPDF) {
    mostrarToast('La librería PDF aún está cargando. Intenta de nuevo en unos segundos.', 'warning');
    return;
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' });
  const nombreTaller = limpiarTextoPDF(obtenerNombreTaller().toUpperCase());
  const contactoTaller = limpiarTextoPDF(obtenerContactoTallerLinea());
  const esIndividual = Boolean(mecanico && mecanico !== 'todos');
  const etiquetaMec = esIndividual ? limpiarTextoPDF(mecanico) : 'Todos los Mecanicos';
  const periodoTxt = `${desde || 'Inicio'} a ${hasta || 'Hoy'}`;

  const totalOrdenes = ordenes.length;
  const totalManoObra = ordenes.reduce((acc, o) => acc + (Number(o.costo_mano_obra) || 0), 0);
  const totalComision = ordenes.reduce((acc, o) => acc + (Number(o.comision_monto) || 0), 0);

  doc.setFillColor(67, 56, 202);
  doc.rect(0, 0, 216, 4, 'F');

  let textoInicioX = 14;
  if (state.configTallerGlobal.logo_url) {
    const logoLoaded = await cargarImagenParaPDF(state.configTallerGlobal.logo_url);
    if (logoLoaded) {
      const logoH = 13;
      const logoW = Math.min(30, logoH * (logoLoaded.ratio || 1));
      doc.addImage(logoLoaded.dataUrl, 'JPEG', 14, 8, logoW, logoH);
      textoInicioX = 14 + logoW + 4;
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(67, 56, 202);
  doc.text('DESGLOSE DE COMISIONES A PAGAR', textoInicioX, 14);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(limpiarTextoPDF(`${nombreTaller}${contactoTaller ? '  |  ' + contactoTaller : ''}`), textoInicioX, 19.5);
  doc.text(limpiarTextoPDF(`Emitido: ${obtenerFechaLocalISO()}`), 202, 14, { align: 'right' });

  doc.setDrawColor(226, 232, 240);
  doc.line(14, 24, 202, 24);

  // Encabezado del mecánico y periodo
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(14, 27, 188, 17, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text(limpiarTextoPDF(`Mecanico: ${etiquetaMec}`), 18, 34);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text(
    limpiarTextoPDF(`Periodo: ${periodoTxt}   |   Estado incluido: ${estado === 'todos' ? 'Ordenes reales (sin cotizaciones)' : estado}`),
    18,
    40
  );

  // Tarjeta resumen de totales (SIN refacciones)
  doc.autoTable({
    startY: 48,
    head: [['Ordenes Realizadas', 'Base Mano de Obra', '% Promedio', 'Total Comision a Pagar (MXN)']],
    body: [
      [
        String(totalOrdenes),
        formatearMoneda(totalManoObra),
        totalManoObra > 0 ? `${((totalComision / totalManoObra) * 100).toFixed(1)}%` : '0.0%',
        formatearMoneda(totalComision)
      ]
    ],
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], fontSize: 8.5 },
    bodyStyles: { fontSize: 10, fontStyle: 'bold', halign: 'center' },
    columnStyles: { 3: { textColor: [67, 56, 202] } },
    margin: { left: 14, right: 14 }
  });

  let cursorY = doc.lastAutoTable.finalY + 7;

  if (!esIndividual && resumenMecanicos.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text('Resumen por Mecanico', 14, cursorY);
    doc.autoTable({
      startY: cursorY + 3,
      head: [['Mecanico', 'Ordenes', 'Mano de Obra', '% Prom.', 'Comision a Pagar']],
      body: resumenMecanicos.map((m) => {
        const obra = Number(m.mano_obra) || 0;
        const com = Number(m.comision_total) || 0;
        return [
          limpiarTextoPDF(m.mecanico),
          String(m.ordenes || 0),
          formatearMoneda(obra),
          obra > 0 ? `${((com / obra) * 100).toFixed(1)}%` : '0.0%',
          formatearMoneda(com)
        ];
      }),
      theme: 'striped',
      headStyles: { fillColor: [67, 56, 202], fontSize: 8.2 },
      bodyStyles: { fontSize: 8 },
      columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right', fontStyle: 'bold' } },
      margin: { left: 14, right: 14 }
    });
    cursorY = doc.lastAutoTable.finalY + 8;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Desglose de Ordenes del Periodo (Base Mano de Obra)', 14, cursorY);

  const headDetalle = esIndividual
    ? [['Fecha', 'Folio', 'Vehiculo / Placas', 'Trabajo / Motivo', 'M. Obra', '%', 'Comision']]
    : [['Fecha', 'Folio', 'Mecanico', 'Vehiculo / Placas', 'Trabajo / Motivo', 'M. Obra', '%', 'Comision']];

  const bodyDetalle =
    ordenes.length > 0
      ? ordenes.map((o) => {
          const base = [
            o.fecha || '',
            `#${Number(o.servicio_id)}`,
            ...(esIndividual ? [] : [limpiarTextoPDF(o.mecanico_asignado || 'Sin asignar')]),
            limpiarTextoPDF(`${o.vehiculo || ''} (${o.placas || ''})`),
            limpiarTextoPDF(String(o.diagnostico || '').slice(0, 50)),
            formatearMoneda(o.costo_mano_obra || 0),
            `${Number(o.comision_pct || 0).toFixed(1)}%`,
            formatearMoneda(o.comision_monto || 0)
          ];
          return base;
        })
      : [esIndividual ? ['-', '-', '-', 'Sin ordenes en el periodo', '$0.00', '0%', '$0.00'] : ['-', '-', '-', '-', 'Sin ordenes en el periodo', '$0.00', '0%', '$0.00']];

  const colStyles = esIndividual
    ? { 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right', fontStyle: 'bold' } }
    : { 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'right', fontStyle: 'bold' } };

  doc.autoTable({
    startY: cursorY + 3,
    head: headDetalle,
    body: bodyDetalle,
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], fontSize: 7.8 },
    bodyStyles: { fontSize: 7.6, textColor: [30, 41, 59] },
    columnStyles: colStyles,
    margin: { left: 14, right: 14 }
  });

  let yFin = doc.lastAutoTable.finalY + 9;
  if (yFin > 235) {
    doc.addPage();
    yFin = 25;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(67, 56, 202);
  doc.text(`TOTAL COMISION A PAGAR: ${formatearMoneda(totalComision)} MXN`, 202, yFin, { align: 'right' });

  yFin += 20;
  doc.setDrawColor(148, 163, 184);
  doc.line(22, yFin, 94, yFin);
  doc.line(122, yFin, 194, yFin);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(
    esIndividual ? limpiarTextoPDF(`Firma de Recibido - ${etiquetaMec}`) : 'Firma de Conformidad del Mecanico',
    58,
    yFin + 5,
    { align: 'center' }
  );
  doc.text('Autorizo / Administracion del Taller', 158, yFin + 5, { align: 'center' });

  const slugMec = String(esIndividual ? mecanico : 'Todos_Mecanicos').replace(/[^a-zA-Z0-9_-]+/g, '_');
  const archivoCom = `Comision_${slugMec}_${desde || 'inicio'}_a_${hasta || 'hoy'}.pdf`;
  await confirmarYGuardarPDF(doc, {
    titulo: esIndividual ? `Descargar Comisión — ${mecanico}` : 'Descargar Comisiones de Mecánicos',
    descripcion: `Periodo: ${desde || 'Inicio'} a ${hasta || 'Hoy'} · Total comisión: ${formatearMoneda(totalComision)}`,
    nombreArchivo: archivoCom
  });
}

// Impresión directa de Recibo / Desglose de Comisiones por Mecánico (sin refacciones, compatible CSP estricta)
export function imprimirReporteComisionesMecanico({
  mecanico = 'todos',
  desde = '',
  hasta = '',
  estado = 'todos',
  resumenMecanicos = [],
  ordenes = []
} = {}) {
  const esIndividual = Boolean(mecanico && mecanico !== 'todos');
  const etiquetaMec = esIndividual ? escapeHtml(mecanico) : 'Todos los Mecánicos';
  const periodoTxt = escapeHtml(`${desde || 'Inicio'} a ${hasta || 'Hoy'}`);
  const nombreTallerHtml = escapeHtml(obtenerNombreTaller().toUpperCase());
  const contactoTallerHtml = escapeHtml(obtenerContactoTallerLinea());
  const logoHtml =
    state.configTallerGlobal.logo_url && esUrlImagenSegura(state.configTallerGlobal.logo_url)
      ? `<img src="${escapeHtml(state.configTallerGlobal.logo_url)}" alt="Logo" style="max-height: 58px; max-width: 190px; object-fit: contain; margin-bottom: 6px;"><br>`
      : '';

  const totalOrdenes = ordenes.length;
  const totalManoObra = ordenes.reduce((acc, o) => acc + (Number(o.costo_mano_obra) || 0), 0);
  const totalComision = ordenes.reduce((acc, o) => acc + (Number(o.comision_monto) || 0), 0);
  const pctProm = totalManoObra > 0 ? `${((totalComision / totalManoObra) * 100).toFixed(1)}%` : '0.0%';

  const tablaResumenHtml =
    !esIndividual && resumenMecanicos.length > 0
      ? `<h3>Resumen por Mecánico</h3>
         <table>
           <thead><tr><th>Mecánico</th><th class="r">Órdenes</th><th class="r">Mano de Obra</th><th class="r">% Prom.</th><th class="r">Comisión a Pagar</th></tr></thead>
           <tbody>
             ${resumenMecanicos
               .map((m) => {
                 const obra = Number(m.mano_obra) || 0;
                 const com = Number(m.comision_total) || 0;
                 const pct = obra > 0 ? `${((com / obra) * 100).toFixed(1)}%` : '0.0%';
                 return `<tr><td><strong>${escapeHtml(m.mecanico)}</strong></td><td class="r">${Number(m.ordenes) || 0}</td><td class="r">${formatearMoneda(obra)}</td><td class="r">${pct}</td><td class="r"><strong>${formatearMoneda(com)}</strong></td></tr>`;
               })
               .join('')}
           </tbody>
         </table>`
      : '';

  const filasDetalle =
    ordenes.length > 0
      ? ordenes
          .map(
            (o) => `<tr>
              <td>${escapeHtml(o.fecha || '')}</td>
              <td><strong>#${Number(o.servicio_id)}</strong></td>
              ${esIndividual ? '' : `<td>${escapeHtml(o.mecanico_asignado || 'Sin asignar')}</td>`}
              <td>${escapeHtml(`${o.vehiculo || ''} (${o.placas || ''})`)}</td>
              <td>${escapeHtml(o.diagnostico || '')}</td>
              <td class="r">${formatearMoneda(o.costo_mano_obra || 0)}</td>
              <td class="r">${Number(o.comision_pct || 0).toFixed(1)}%</td>
              <td class="r"><strong>${formatearMoneda(o.comision_monto || 0)}</strong></td>
            </tr>`
          )
          .join('')
      : `<tr><td colspan="${esIndividual ? 7 : 8}" style="text-align:center; color:#64748b;">Sin órdenes en el periodo seleccionado.</td></tr>`;

  const ventana = window.open('', '_blank', 'width=880,height=720');
  if (!ventana) {
    mostrarToast('El navegador bloqueó la ventana de impresión. Usa el botón "📄 Descargar PDF".', 'warning', 4500);
    return;
  }

  const html = `<!DOCTYPE html>
  <html lang="es">
  <head>
    <meta charset="UTF-8">
    <title>Desglose_Comision_${escapeHtml(esIndividual ? mecanico : 'Mecanicos')}</title>
    <style>
      body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; padding: 26px; color: #1e293b; font-size: 13px; }
      .header { text-align: center; border-bottom: 2px solid #4338ca; padding-bottom: 10px; margin-bottom: 16px; }
      .header h1 { margin: 0; font-size: 20px; color: #4338ca; }
      .header p { margin: 3px 0 0 0; font-size: 12px; color: #64748b; }
      .meta { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px 14px; margin-bottom: 14px; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
      .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 16px; }
      .kpi { background: #f8fafc; border: 1px solid #cbd5e1; border-top: 3px solid #4338ca; border-radius: 6px; padding: 8px 10px; text-align: center; }
      .kpi span { display: block; font-size: 11px; color: #64748b; text-transform: uppercase; }
      .kpi strong { display: block; font-size: 16px; margin-top: 3px; color: #0f172a; }
      .kpi.highlight strong { color: #4338ca; }
      h3 { margin: 14px 0 6px 0; font-size: 14px; color: #0f172a; }
      table { width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 12px; }
      th, td { border: 1px solid #cbd5e1; padding: 7px 8px; text-align: left; }
      th { background: #1e293b; color: #ffffff; font-size: 11px; }
      .r { text-align: right; white-space: nowrap; }
      .total-final { text-align: right; font-size: 17px; font-weight: 800; color: #4338ca; margin: 12px 0 36px 0; }
      .firmas { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; margin-top: 32px; }
      .firma { border-top: 1px solid #64748b; padding-top: 6px; text-align: center; font-size: 11px; color: #475569; }
      @media print { body { padding: 10px; } }
    </style>
  </head>
  <body>
    <div class="header">
      ${logoHtml}
      <h1>DESGLOSE DE COMISIONES A PAGAR</h1>
      <p><strong>${nombreTallerHtml}</strong>${contactoTallerHtml ? ` — ${contactoTallerHtml}` : ''}</p>
    </div>
    <div class="meta">
      <div><strong>Mecánico:</strong> ${etiquetaMec}</div>
      <div><strong>Periodo:</strong> ${periodoTxt}</div>
      <div><strong>Emitido:</strong> ${escapeHtml(obtenerFechaLocalISO())}</div>
    </div>
    <div class="kpis">
      <div class="kpi"><span>Órdenes</span><strong>${totalOrdenes}</strong></div>
      <div class="kpi"><span>Base Mano de Obra</span><strong>${formatearMoneda(totalManoObra)}</strong></div>
      <div class="kpi"><span>% Promedio</span><strong>${pctProm}</strong></div>
      <div class="kpi highlight"><span>Total Comisión a Pagar</span><strong>${formatearMoneda(totalComision)}</strong></div>
    </div>
    ${tablaResumenHtml}
    <h3>Desglose Orden por Orden (${estado === 'todos' ? 'Órdenes reales, sin cotizaciones' : escapeHtml(estado)})</h3>
    <table>
      <thead>
        <tr>
          <th>Fecha</th>
          <th>Folio</th>
          ${esIndividual ? '' : '<th>Mecánico</th>'}
          <th>Vehículo / Placas</th>
          <th>Trabajo / Motivo</th>
          <th class="r">Mano de Obra</th>
          <th class="r">% Com.</th>
          <th class="r">Comisión</th>
        </tr>
      </thead>
      <tbody>${filasDetalle}</tbody>
    </table>
    <div class="total-final">TOTAL COMISIÓN A PAGAR: ${formatearMoneda(totalComision)} MXN</div>
    <div class="firmas">
      <div class="firma">${esIndividual ? `Firma de Recibido — ${etiquetaMec}` : 'Firma de Conformidad del Mecánico'}</div>
      <div class="firma">Autorizó / Administración del Taller</div>
    </div>
  </body>
  </html>`;

  ventana.document.write(html);
  ventana.document.close();
  ventana.focus();

  const dispararImpresion = () => {
    try {
      ventana.print();
    } catch (e) {}
  };
  const imgs = Array.from(ventana.document.images || []);
  if (imgs.length === 0) {
    setTimeout(dispararImpresion, 200);
  } else {
    let pendientes = imgs.length;
    let impreso = false;
    const terminarUno = () => {
      pendientes -= 1;
      if (pendientes <= 0 && !impreso) {
        impreso = true;
        dispararImpresion();
      }
    };
    imgs.forEach((im) => {
      if (im.complete) terminarUno();
      else {
        im.addEventListener('load', terminarUno, { once: true });
        im.addEventListener('error', terminarUno, { once: true });
      }
    });
    setTimeout(() => {
      if (!impreso) {
        impreso = true;
        dispararImpresion();
      }
    }, 2500);
  }
}
