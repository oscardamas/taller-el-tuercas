import { state } from './state.js';
import { fetchSeguro } from './api.js';
import {
  ordenarPorFechaReciente,
  normalizarClaseEstado,
  formatearMoneda,
  calcularTotalesOrdenFrontend,
  parseEvidencias,
  parseInspeccionDVI,
  contarResumenDVI,
  esUrlImagenSegura,
  getValorElemento,
  setValorElemento,
  leerJsonSeguro,
  escapeHtml,
  generarEnlaceWhatsAppCotizacion,
  tieneTelefonoValidoWA,
  validarRFCFiscalFrontend,
  validarCodigoPostalFiscalFrontend,
  debounce
} from './utils.js';
import { cerrarModales, confirmarAccion, mostrarToast } from './ui.js';
import { navegarA } from './navigation.js';
import { cargarFlotillas } from './flotillas.js';
import { cargarAlertasMantenimiento, cargarPostServicio } from './alertas.js';
import { cargarInventario } from './inventario.js';
import {
  descargarNotaPDF,
  descargarHistorialVehiculoPDF,
  descargarEstadoCuentaClientePDF,
  imprimirNotaClasica
} from './pdf.js';

export function buscarServicioEnGlobal(servicioId) {
  if (!state.clienteDataGlobal || !Array.isArray(state.clienteDataGlobal.vehiculos)) return null;
  for (const v of state.clienteDataGlobal.vehiculos) {
    const servicio = (v.servicios || []).find(s => Number(s.id) === Number(servicioId));
    if (servicio) return { servicio, vehiculo: v };
  }
  return null;
}

export function buscarVehiculoEnGlobal(vehiculoId) {
  if (!state.clienteDataGlobal || !Array.isArray(state.clienteDataGlobal.vehiculos)) return null;
  return state.clienteDataGlobal.vehiculos.find(v => Number(v.id) === Number(vehiculoId)) || null;
}

export function descargarNotaPDFPorId(servicioId) {
  const found = buscarServicioEnGlobal(servicioId);
  if (found) descargarNotaPDF(found.servicio, found.vehiculo);
}

export function imprimirNotaPorId(servicioId) {
  const found = buscarServicioEnGlobal(servicioId);
  if (found) imprimirNotaClasica(found.servicio);
}

export function descargarHistorialActualPDF() {
  const veh = buscarVehiculoEnGlobal(state.vehiculoSeleccionadoId);
  if (veh) descargarHistorialVehiculoPDF(veh);
}

export function descargarEstadoCuentaActualPDF() {
  if (state.clienteDataGlobal) {
    descargarEstadoCuentaClientePDF(state.clienteDataGlobal);
  }
}

let busquedaClienteSeq = 0;
let topbarSearchSeq = 0;

function normalizarClaveBusqueda(txt) {
  return String(txt || '').toLowerCase().replace(/[\s-]+/g, '').trim();
}

export function ocultarSugerenciasGlobal() {
  const drop = document.getElementById('topbar-search-dropdown');
  if (drop) {
    drop.classList.add('hidden');
    drop.innerHTML = '';
  }
}

async function ejecutarSugerenciasGlobal() {
  const input = document.getElementById('topbar-quick-search');
  const drop = document.getElementById('topbar-search-dropdown');
  if (!input || !drop) return;

  const q = input.value.trim();
  if (q.length < 2) {
    ocultarSugerenciasGlobal();
    return;
  }

  const seq = ++topbarSearchSeq;
  drop.classList.remove('hidden');
  drop.innerHTML = '<div class="topbar-search-empty">Buscando coincidencias...</div>';

  try {
    const res = await fetchSeguro(`/api/clientes/buscar?q=${encodeURIComponent(q)}`);
    if (seq !== topbarSearchSeq) return;
    if (!res.ok) {
      ocultarSugerenciasGlobal();
      return;
    }
    const clientes = await leerJsonSeguro(res);
    if (seq !== topbarSearchSeq) return;

    const lista = Array.isArray(clientes) ? clientes : [];
    if (lista.length === 0) {
      drop.innerHTML = `<div class="topbar-search-empty">Sin coincidencias para "${escapeHtml(q)}".</div>`;
      return;
    }

    const claveQ = normalizarClaveBusqueda(q);
    const itemsHtml = lista
      .slice(0, 6)
      .map((c) => {
        const vehs = Array.isArray(c.vehiculos) ? c.vehiculos : [];
        const vehsHtml = vehs
          .slice(0, 4)
          .map((v) => {
            const plNorm = normalizarClaveBusqueda(v.placas);
            const vinNorm = normalizarClaveBusqueda(v.vin);
            const esMatch =
              Boolean(claveQ) &&
              ((plNorm && plNorm.includes(claveQ)) ||
                (vinNorm && vinNorm.includes(claveQ)) ||
                `${v.marca || ''} ${v.modelo || ''}`.toLowerCase().includes(q.toLowerCase()));
            return `<button type="button" class="topbar-search-veh ${esMatch ? 'is-match' : ''}" data-action="topbar-ir-vehiculo" data-cliente-id="${Number(c.id)}" data-vehiculo-id="${Number(v.id)}">🚘 ${escapeHtml(v.marca)} ${escapeHtml(v.modelo)} · <strong>${escapeHtml(v.placas)}</strong>${esMatch ? ' ✓' : ''}</button>`;
          })
          .join('');

        return `
          <div class="topbar-search-group">
            <button type="button" class="topbar-search-client" data-action="topbar-ir-cliente" data-cliente-id="${Number(c.id)}">
              <span><strong>${Number(c.es_flotilla) === 1 ? '🏢 ' : '👤 '}${escapeHtml(c.nombre)}</strong></span>
              <span class="topbar-search-sub">📞 ${escapeHtml(c.telefono)}${c.rfc ? ` · ${escapeHtml(c.rfc)}` : ''}</span>
            </button>
            ${vehsHtml ? `<div class="topbar-search-vehs">${vehsHtml}</div>` : ''}
          </div>
        `;
      })
      .join('');

    drop.innerHTML = `
      ${itemsHtml}
      <button type="button" class="topbar-search-all" data-action="topbar-ver-todos">🔍 Ver todos los resultados de "${escapeHtml(q)}"</button>
    `;
  } catch (err) {
    if (seq === topbarSearchSeq) ocultarSugerenciasGlobal();
  }
}

export const buscarSugerenciasGlobalDebounced = debounce(ejecutarSugerenciasGlobal, 220);

export async function buscarClienteOmnicanal() {
  const seq = ++busquedaClienteSeq;
  const termino = getValorElemento('input-buscar-telefono').trim();
  const contenedor = document.getElementById('resultados-busqueda');
  if (!contenedor) return;
  contenedor.innerHTML = '';

  if (!termino) return;

  try {
    const res = await fetchSeguro(`/api/clientes/buscar?q=${encodeURIComponent(termino)}`);
    const clientes = await leerJsonSeguro(res);
    if (seq !== busquedaClienteSeq) return;

    if (!Array.isArray(clientes) || clientes.length === 0) {
      contenedor.innerHTML =
        '<p style="color: var(--text-muted); font-size: 0.9rem;">No se encontraron clientes ni vehículos con ese criterio.</p>';
      return;
    }

    if (clientes.length === 1 && (!clientes[0].vehiculos || clientes[0].vehiculos.length <= 1)) {
      cargarExpedienteCompleto(clientes[0].id, true);
      contenedor.innerHTML = '';
      return;
    }

    contenedor.innerHTML = clientes
      .map(c => {
        const badgeFlotilla = Number(c.es_flotilla) === 1 ? '<span class="badge badge-flotilla" style="margin-left: 6px;">🏢 FLOTILLA</span>' : '';
        const badgeRfc = c.rfc ? `<small style="color: var(--text-muted); margin-left: 6px;">RFC: ${escapeHtml(c.rfc)}</small>` : '';
        const vehsHtml =
          (c.vehiculos || []).length > 0
            ? `<div class="result-veh-chips">${c.vehiculos
                .map(
                  v => `
              <button type="button" class="veh-chip-btn" data-action="ir-historial-vehiculo" data-cliente-id="${Number(c.id)}" data-vehiculo-id="${Number(v.id)}">
                🚘 ${escapeHtml(v.marca)} ${escapeHtml(v.modelo)} (${Number(v.anio)}) · <strong>${escapeHtml(v.placas)}</strong>
              </button>
            `
                )
                .join('')}</div>`
            : '<div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 4px;">Sin vehículos registrados</div>';

        return `
          <div class="result-item" data-action="ver-expediente" data-cliente-id="${Number(c.id)}">
            <div><strong>👤 ${escapeHtml(c.nombre)}</strong> — 📞 ${escapeHtml(c.telefono)} ${badgeFlotilla}${badgeRfc} ${c.email ? `<small style="color: var(--text-muted);">(${escapeHtml(c.email)})</small>` : ''}</div>
            ${vehsHtml}
          </div>
        `;
      })
      .join('');
  } catch (error) {
    console.error('Error al buscar:', error);
  }
}

let expedienteSeq = 0;

export async function cargarExpedienteCompleto(clienteId, navegarAlExpediente = true) {
  if (!clienteId) return;
  const seq = ++expedienteSeq;
  state.clienteActualId = Number(clienteId);
  try {
    const res = await fetchSeguro(`/api/clientes/${Number(clienteId)}/completo`);
    const data = await leerJsonSeguro(res);
    if (seq !== expedienteSeq) return;
    if (!res.ok) {
      mostrarToast(data.error || 'No se pudo cargar el expediente.', 'error');
      return;
    }
    state.clienteDataGlobal = data;

    const esFlotilla = Number(data.es_flotilla) === 1;
    document.getElementById('exp-nombre').innerText = `${esFlotilla ? '🏢' : '👤'} ${data.nombre}`;
    document.getElementById('exp-badge-flotilla')?.classList.toggle('hidden', !esFlotilla);
    document.getElementById('btn-eliminar-cliente')?.classList.toggle('hidden', state.rolUsuario !== 'admin');

    const partesDetalles = [
      `<p><strong>Teléfono:</strong> ${escapeHtml(data.telefono)}</p>`,
      `<p><strong>Email:</strong> ${escapeHtml(data.email || 'No registrado')}</p>`,
      `<p><strong>Notas:</strong> ${escapeHtml(data.notas || 'Sin observaciones')}</p>`
    ];
    if (esFlotilla) {
      partesDetalles.push(
        `<p><strong>Contacto Flotilla:</strong> ${escapeHtml(data.empresa_contacto || 'No especificado')}</p>`
      );
      if (Number(data.limite_credito) > 0) {
        partesDetalles.push(
          `<p><strong>Crédito Autorizado:</strong> ${formatearMoneda(data.limite_credito)} (${Number(data.dias_credito) || 0} días)</p>`
        );
      }
    }
    if (data.rfc || data.razon_social) {
      partesDetalles.push(
        `<p><strong>🧾 RFC / Razón Social:</strong> ${escapeHtml(data.rfc || '—')}${data.razon_social ? ` · ${escapeHtml(data.razon_social)}` : ''}</p>`
      );
    }
    if (data.regimen_fiscal || data.uso_cfdi || data.codigo_postal_fiscal) {
      partesDetalles.push(
        `<p><strong>Datos CFDI:</strong> ${escapeHtml(data.regimen_fiscal || '—')}${data.uso_cfdi ? ` | Uso: ${escapeHtml(data.uso_cfdi)}` : ''}${data.codigo_postal_fiscal ? ` | CP: ${escapeHtml(data.codigo_postal_fiscal)}` : ''}</p>`
      );
    }
    document.getElementById('exp-datos').innerHTML = partesDetalles.join('');

    // Resumen financiero de cuenta (especialmente útil para flotillas y clientes con pagos parciales)
    const resumen = data.resumen_cuenta || { total_facturado: 0, total_pagado: 0, saldo_pendiente: 0 };
    const resumenEl = document.getElementById('exp-resumen-cuenta');
    if (resumenEl) {
      if (esFlotilla || resumen.total_facturado > 0) {
        resumenEl.classList.remove('hidden');
        const limite = Number(data.limite_credito) || 0;
        const excedido = limite > 0 && resumen.saldo_pendiente > limite;
        resumenEl.innerHTML = `
          <div class="kpi-card" style="border-top-color: #3b82f6;">
            <div class="kpi-label">Total Facturado</div>
            <div class="kpi-value">${formatearMoneda(resumen.total_facturado)}</div>
            <div class="kpi-sub">${(data.vehiculos || []).length} vehículo(s)</div>
          </div>
          <div class="kpi-card" style="border-top-color: #10b981;">
            <div class="kpi-label">Total Pagado</div>
            <div class="kpi-value" style="color: var(--kpi-green);">${formatearMoneda(resumen.total_pagado)}</div>
            <div class="kpi-sub">Abonos aplicados</div>
          </div>
          <div class="kpi-card" style="border-top-color: ${excedido ? '#ef4444' : resumen.saldo_pendiente > 0 ? '#f59e0b' : '#10b981'};">
            <div class="kpi-label">Saldo Pendiente</div>
            <div class="kpi-value" style="color: ${excedido ? 'var(--kpi-red)' : resumen.saldo_pendiente > 0 ? 'var(--kpi-amber)' : 'var(--kpi-green)'};">${formatearMoneda(resumen.saldo_pendiente)}</div>
            <div class="kpi-sub">${excedido ? '⚠️ Supera límite de crédito' : limite > 0 ? `Límite: ${formatearMoneda(limite)}` : 'Cuenta del cliente'}</div>
          </div>
        `;
      } else {
        resumenEl.classList.add('hidden');
        resumenEl.innerHTML = '';
      }
    }

    const contVehiculos = document.getElementById('exp-vehiculos');
    contVehiculos.innerHTML = '';

    if (!data.vehiculos || data.vehiculos.length === 0) {
      contVehiculos.innerHTML =
        '<p style="color: var(--text-muted); margin-top: 6px;">Sin vehículos registrados. Haz clic en "➕ Registrar Vehículo" para agregar el primero.</p>';
    } else {
      contVehiculos.innerHTML = data.vehiculos
        .map(v => {
          const serviciosOrdenados = ordenarPorFechaReciente(v.servicios || []);
          const totalOrdenes = serviciosOrdenados.length;
          const ultimaFecha = totalOrdenes > 0 ? serviciosOrdenados[0].fecha : 'Sin servicios';

          return `
            <div class="vehicle-row" data-action="abrir-historial-vehiculo" data-vehiculo-id="${Number(v.id)}">
              <div class="vehicle-row-main">
                <div class="vehicle-row-title">
                  🚘 ${escapeHtml(v.marca)} ${escapeHtml(v.modelo)} (${Number(v.anio)})
                  <span class="plate-pill" style="margin-left: 8px;">${escapeHtml(v.placas)}</span>
                </div>
                <div class="vehicle-row-meta">
                  <span>🛣️ Kilometraje: <strong>${v.kilometraje ? Number(v.kilometraje).toLocaleString() : 0} km</strong></span>
                  <span>📅 Última orden: <strong>${escapeHtml(ultimaFecha)}</strong></span>
                  ${v.motor ? `<span>⚙️ ${escapeHtml(v.motor)}</span>` : ''}
                  ${v.vin ? `<span>🔢 VIN: <code>${escapeHtml(v.vin)}</code></span>` : ''}
                </div>
              </div>
              <div class="vehicle-row-actions">
                <span class="orders-count-pill">${totalOrdenes} ${totalOrdenes === 1 ? 'orden' : 'órdenes'}</span>
                <button type="button" class="btn btn-sm" data-action="abrir-historial-vehiculo" data-vehiculo-id="${Number(v.id)}">📂 Ver Historial ➔</button>
              </div>
            </div>
          `;
        })
        .join('');
    }

    if (navegarAlExpediente) {
      navegarA('vista-expediente');
    }
  } catch (err) {
    console.error(err);
  }
}

export async function recargarClienteYVistaActual() {
  if (!state.clienteActualId) return;
  const estabaEnHistorial =
    state.vistaActual === 'vista-vehiculo-historial' && state.vehiculoSeleccionadoId;
  await cargarExpedienteCompleto(state.clienteActualId, !estabaEnHistorial);
  if (estabaEnHistorial) {
    abrirHistorialVehiculo(state.vehiculoSeleccionadoId);
  }
}

export function abrirHistorialVehiculo(vehiculoId) {
  const vehiculo = buscarVehiculoEnGlobal(vehiculoId);
  if (!vehiculo) return;

  state.vehiculoSeleccionadoId = Number(vehiculo.id);

  document.getElementById('veh-hist-titulo').innerText = `🚘 ${vehiculo.marca} ${vehiculo.modelo} (${Number(vehiculo.anio)})`;
  document.getElementById('btn-hist-eliminar-auto')?.classList.toggle('hidden', state.rolUsuario !== 'admin');
  document.getElementById('veh-hist-detalles').innerHTML = `
    <strong>Placas:</strong> <span class="plate-pill">${escapeHtml(vehiculo.placas)}</span> &nbsp;|&nbsp;
    <strong>Kilometraje Actual:</strong> ${vehiculo.kilometraje ? Number(vehiculo.kilometraje).toLocaleString() : 0} km
    ${vehiculo.motor ? ` &nbsp;|&nbsp; <strong>Motor:</strong> ${escapeHtml(vehiculo.motor)}` : ''}
    ${vehiculo.vin ? ` &nbsp;|&nbsp; <strong>VIN:</strong> <code>${escapeHtml(vehiculo.vin)}</code>` : ''}
    &nbsp;|&nbsp; <strong>Propietario:</strong> ${escapeHtml(state.clienteDataGlobal.nombre)} (📞 ${escapeHtml(state.clienteDataGlobal.telefono)})
  `;

  const serviciosOrdenados = ordenarPorFechaReciente(vehiculo.servicios || []);
  document.getElementById('veh-hist-servicios').innerHTML = renderizarServicios(serviciosOrdenados, vehiculo);

  navegarA('vista-vehiculo-historial');
}

export async function irDirectoAHistorialVehiculo(clienteId, vehiculoId) {
  await cargarExpedienteCompleto(clienteId, false);
  abrirHistorialVehiculo(vehiculoId);
}

export function renderizarServicios(servicios, vehiculoObj = null) {
  const listaOrdenada = ordenarPorFechaReciente(servicios);
  if (!listaOrdenada || listaOrdenada.length === 0) {
    return '<p style="color: var(--text-muted); font-size: 0.9rem;">No hay órdenes ni cotizaciones registradas para este vehículo. Usa el botón "➕ Nueva Orden / Cotización" para crear la primera.</p>';
  }

  const esAdmin = state.rolUsuario === 'admin';

  return listaOrdenada
    .map(s => {
      const tot = calcularTotalesOrdenFrontend(s);
      const totalNum = tot.total_orden;
      const total = totalNum.toFixed(2);
      const pagadoNum = Number(s.total_pagado) || 0;
      const saldoNum = Math.max(0, totalNum - pagadoNum);
      const estadoClass = normalizarClaseEstado(s.estado);
      const srvId = Number(s.id);
      const esCotizacion = s.estado === 'Cotización';
      const kmIngreso = Number(s.kilometraje_ingreso) || 0;
      const evidencias = parseEvidencias(s.evidencias);

      // Estado de pagos
      let badgePago = '';
      if (!esCotizacion && totalNum > 0) {
        if (saldoNum <= 0.009) {
          badgePago = '<span class="badge badge-Completado">💵 Pagado</span>';
        } else if (pagadoNum > 0) {
          badgePago = `<span class="badge badge-warning">💳 Abono ${formatearMoneda(pagadoNum)} · Resta ${formatearMoneda(saldoNum)}</span>`;
        } else {
          badgePago = `<span class="badge badge-danger">💳 Por cobrar: ${formatearMoneda(saldoNum)}</span>`;
        }
      }

      // Resumen DVI
      const dviObj = parseInspeccionDVI(s.inspeccion_dvi);
      const dviRes = contarResumenDVI(dviObj);
      const badgeDvi =
        dviRes.total > 0
          ? `<span class="badge" style="background: var(--bg-panel); border: 1px solid var(--border); color: var(--text-main);">🩺 DVI: 🔴${dviRes.rojo} 🟡${dviRes.amarillo} 🟢${dviRes.verde}</span>`
          : '';

      const textoCreador = escapeHtml(s.creado_por || 'Sistema / Anterior');
      const textoEditor = s.editado_por ? ` | ✏️ <strong>Editado por:</strong> ${escapeHtml(s.editado_por)}` : '';

      const infoProximo = s.proximo_servicio_fecha
        ? `<p style="color: var(--reminder-title); font-size: 0.85rem;">🔔 <strong>Próximo Mantenimiento:</strong> ${escapeHtml(s.proximo_servicio_fecha)} ${Number(s.proximo_servicio_km) > 0 ? `(${Number(s.proximo_servicio_km).toLocaleString()} km)` : ''} ${s.proximo_motivo ? `— ${escapeHtml(s.proximo_motivo)}` : ''}</p>`
        : '';

      const bloqueEvidencias =
        evidencias.length > 0
          ? `<div class="service-evidencias-strip">
               ${evidencias
                 .filter(evi => esUrlImagenSegura(evi.url))
                 .map(evi => {
                   const captionTexto = `${evi.tipo || 'Evidencia'}${evi.descripcion ? ' — ' + evi.descripcion : ''}`;
                   return `
                     <div class="service-evidencia-mini js-lightbox-trigger" data-lightbox-url="${escapeHtml(evi.url)}" data-lightbox-caption="${escapeHtml(captionTexto)}">
                       <img loading="lazy" crossorigin="anonymous" src="${escapeHtml(evi.url)}" alt="${escapeHtml(evi.tipo || 'Foto')}">
                       <span class="service-evidencia-tag">${escapeHtml(evi.tipo || 'Foto')}</span>
                     </div>
                   `;
                 })
                 .join('')}
             </div>`
          : '';

      const urlWaCot =
        esCotizacion && state.clienteDataGlobal && vehiculoObj && tieneTelefonoValidoWA(state.clienteDataGlobal.telefono)
          ? generarEnlaceWhatsAppCotizacion(s, state.clienteDataGlobal, vehiculoObj)
          : '';
      const mecanicoTexto = String(s.mecanico_asignado || '').trim();

      return `
        <div class="service-card">
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
            <div style="display: flex; align-items: center; flex-wrap: wrap; gap: 6px;">
              <strong>📅 Fecha: ${escapeHtml(s.fecha)}</strong>
              <span style="font-size: 0.8rem; color: var(--text-muted);">#${srvId}</span>
              ${kmIngreso > 0 ? `<span style="font-size: 0.83rem; color: var(--text-muted);">🛣️ ${kmIngreso.toLocaleString()} km</span>` : ''}
              ${mecanicoTexto ? `<span class="mechanic-pill">👨‍🔧 ${escapeHtml(mecanicoTexto)}</span>` : ''}
            </div>
            <div style="display: flex; gap: 6px; align-items: center; flex-wrap: wrap;">
              <span class="badge badge-${estadoClass}">${escapeHtml(s.estado)}</span>
              ${badgePago}
              ${badgeDvi}
              ${esCotizacion ? `<button type="button" class="btn btn-sm btn-approve" data-action="aprobar-cotizacion" data-servicio-id="${srvId}">✅ Aprobar ➔ En Proceso</button>` : ''}
              ${esCotizacion && urlWaCot ? `<a href="${urlWaCot}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-whatsapp">💬 WhatsApp</a>` : ''}
              <button type="button" class="btn btn-secondary btn-sm" data-action="abrir-dvi" data-servicio-id="${srvId}" title="Inspección Digital Multipunto">🩺 DVI</button>
              <button type="button" class="btn btn-secondary btn-sm" data-action="abrir-pagos" data-servicio-id="${srvId}" title="Registrar anticipos o abonos">💳 Pagos</button>
              <button type="button" class="btn btn-secondary btn-sm" data-action="editar-servicio" data-servicio-id="${srvId}">✏️ Editar</button>
              <button type="button" class="btn btn-sm btn-pdf" data-action="descargar-nota-pdf" data-servicio-id="${srvId}">📄 PDF</button>
              <button type="button" class="btn btn-secondary btn-sm" aria-label="Imprimir nota" title="Imprimir directo" data-action="imprimir-nota" data-servicio-id="${srvId}">🖨️</button>
              ${esAdmin ? `<button type="button" class="btn btn-danger btn-sm" aria-label="Eliminar orden" title="Eliminar orden (Admin)" data-action="eliminar-servicio" data-servicio-id="${srvId}">🗑️</button>` : ''}
            </div>
          </div>
          <p><strong>Motivo/Falla:</strong> ${escapeHtml(s.diagnostico)}</p>
          <p><strong>Observaciones:</strong> ${escapeHtml(s.trabajo_realizado || 'Sin comentarios registrados')}</p>
          ${infoProximo}
          ${bloqueEvidencias}
          <p><strong>Desglose:</strong> Piezas: $${Number(s.costo_piezas).toFixed(2)} | Mano de Obra: $${Number(s.costo_mano_obra).toFixed(2)}${tot.descuento > 0 ? ` | Desc: -$${tot.descuento.toFixed(2)}` : ''}${tot.aplicar_iva ? ` | IVA (${tot.tasa_iva}%): +$${tot.monto_iva.toFixed(2)}` : ''} ➔ <strong>Total: $${total}</strong>${pagadoNum > 0 ? ` · <span style="color: var(--kpi-green);">Abonado: ${formatearMoneda(pagadoNum)}</span>` : ''}</p>
          <p style="font-size: 0.78rem; color: var(--text-muted); border-top: 1px dashed var(--border); padding-top: 6px; margin-top: 8px; margin-bottom: 0;">
            📝 <strong>Registrado por:</strong> ${textoCreador}${textoEditor}
          </p>
        </div>
      `;
    })
    .join('');
}

// --- CRUD CLIENTES (CON DATOS FISCALES Y FLOTILLA) ---
export async function crearCliente(e) {
  e.preventDefault();
  const btn = document.querySelector('#form-cliente button[type="submit"]');
  if (btn) btn.disabled = true;
  const telefono = getValorElemento('cli-telefono').trim();
  const digitosTel = telefono.replace(/\D/g, '');
  if (digitosTel.length < 10 || digitosTel.length > 15 || /^(\d)\1+$/.test(digitosTel)) {
    mostrarToast('Ingresa un teléfono válido de 10 dígitos (ej. 998 123 4567) para WhatsApp y seguimientos.', 'warning', 4500);
    document.getElementById('cli-telefono')?.focus();
    if (btn) btn.disabled = false;
    return;
  }
  const rfcVal = validarRFCFiscalFrontend(getValorElemento('cli-rfc'));
  if (!rfcVal.valido) {
    mostrarToast(rfcVal.error, 'warning', 5000);
    document.getElementById('cli-rfc')?.focus();
    if (btn) btn.disabled = false;
    return;
  }
  const cpVal = validarCodigoPostalFiscalFrontend(getValorElemento('cli-cp-fiscal'));
  if (!cpVal.valido) {
    mostrarToast(cpVal.error, 'warning', 5000);
    document.getElementById('cli-cp-fiscal')?.focus();
    if (btn) btn.disabled = false;
    return;
  }
  const data = {
    nombre: getValorElemento('cli-nombre').trim(),
    telefono,
    email: getValorElemento('cli-email').trim(),
    notas: getValorElemento('cli-notas').trim(),
    es_flotilla: Boolean(document.getElementById('cli-es-flotilla')?.checked),
    empresa_contacto: getValorElemento('cli-empresa-contacto').trim(),
    limite_credito: Math.max(0, parseFloat(getValorElemento('cli-limite-credito')) || 0),
    dias_credito: Math.max(0, parseInt(getValorElemento('cli-dias-credito'), 10) || 0),
    rfc: rfcVal.rfc,
    razon_social: getValorElemento('cli-razon-social').trim(),
    codigo_postal_fiscal: cpVal.cp,
    regimen_fiscal: getValorElemento('cli-regimen-fiscal').trim(),
    uso_cfdi: getValorElemento('cli-uso-cfdi').trim()
  };
  try {
    const res = await fetchSeguro('/api/clientes', { method: 'POST', body: JSON.stringify(data) });
    const result = await leerJsonSeguro(res);
    if (res.ok) {
      document.getElementById('form-cliente')?.reset();
      mostrarToast('Cliente registrado correctamente.', 'success');
      if (data.es_flotilla) cargarFlotillas();
      cargarExpedienteCompleto(result.id, true);
    } else {
      mostrarToast(result.error || 'Error al registrar cliente.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error(err);
      mostrarToast('Error de conexión al guardar el cliente.', 'error');
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

export function abrirModalEditarCliente() {
  if (!state.clienteDataGlobal) return;
  const c = state.clienteDataGlobal;
  setValorElemento('edit-cli-id', c.id);
  setValorElemento('edit-cli-nombre', c.nombre);
  setValorElemento('edit-cli-telefono', c.telefono);
  setValorElemento('edit-cli-email', c.email || '');
  setValorElemento('edit-cli-notas', c.notas || '');

  const chkFlot = document.getElementById('edit-cli-es-flotilla');
  if (chkFlot) chkFlot.checked = Number(c.es_flotilla) === 1;
  setValorElemento('edit-cli-empresa-contacto', c.empresa_contacto || '');
  setValorElemento('edit-cli-limite-credito', Number(c.limite_credito) || '');
  setValorElemento('edit-cli-dias-credito', Number(c.dias_credito) || '');

  setValorElemento('edit-cli-rfc', c.rfc || '');
  setValorElemento('edit-cli-razon-social', c.razon_social || '');
  setValorElemento('edit-cli-cp-fiscal', c.codigo_postal_fiscal || '');
  setValorElemento('edit-cli-regimen-fiscal', c.regimen_fiscal || '');
  setValorElemento('edit-cli-uso-cfdi', c.uso_cfdi || '');

  const detFlot = document.getElementById('edit-cli-flotilla-details');
  if (detFlot) detFlot.open = Number(c.es_flotilla) === 1;
  const detFisc = document.getElementById('edit-cli-fiscal-details');
  if (detFisc) detFisc.open = Boolean(c.rfc || c.razon_social);

  document.getElementById('modal-cliente')?.classList.remove('hidden');
}

export async function guardarEdicionCliente(e) {
  e.preventDefault();
  const btn = document.querySelector('#form-edit-cliente button[type="submit"]');
  if (btn) btn.disabled = true;
  const id = getValorElemento('edit-cli-id');
  const telefono = getValorElemento('edit-cli-telefono').trim();
  const digitosTel = telefono.replace(/\D/g, '');
  if (digitosTel.length < 10 || digitosTel.length > 15 || /^(\d)\1+$/.test(digitosTel)) {
    mostrarToast('Ingresa un teléfono válido de 10 dígitos (ej. 998 123 4567) para WhatsApp y seguimientos.', 'warning', 4500);
    document.getElementById('edit-cli-telefono')?.focus();
    if (btn) btn.disabled = false;
    return;
  }
  const rfcVal = validarRFCFiscalFrontend(getValorElemento('edit-cli-rfc'));
  if (!rfcVal.valido) {
    mostrarToast(rfcVal.error, 'warning', 5000);
    document.getElementById('edit-cli-rfc')?.focus();
    if (btn) btn.disabled = false;
    return;
  }
  const cpVal = validarCodigoPostalFiscalFrontend(getValorElemento('edit-cli-cp-fiscal'));
  if (!cpVal.valido) {
    mostrarToast(cpVal.error, 'warning', 5000);
    document.getElementById('edit-cli-cp-fiscal')?.focus();
    if (btn) btn.disabled = false;
    return;
  }
  const data = {
    nombre: getValorElemento('edit-cli-nombre').trim(),
    telefono,
    email: getValorElemento('edit-cli-email').trim(),
    notas: getValorElemento('edit-cli-notas').trim(),
    es_flotilla: Boolean(document.getElementById('edit-cli-es-flotilla')?.checked),
    empresa_contacto: getValorElemento('edit-cli-empresa-contacto').trim(),
    limite_credito: Math.max(0, parseFloat(getValorElemento('edit-cli-limite-credito')) || 0),
    dias_credito: Math.max(0, parseInt(getValorElemento('edit-cli-dias-credito'), 10) || 0),
    rfc: rfcVal.rfc,
    razon_social: getValorElemento('edit-cli-razon-social').trim(),
    codigo_postal_fiscal: cpVal.cp,
    regimen_fiscal: getValorElemento('edit-cli-regimen-fiscal').trim(),
    uso_cfdi: getValorElemento('edit-cli-uso-cfdi').trim()
  };
  try {
    const res = await fetchSeguro(`/api/clientes/${Number(id)}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    });
    const result = await leerJsonSeguro(res);
    if (res.ok) {
      cerrarModales();
      mostrarToast('Cliente actualizado.', 'success');
      cargarFlotillas();
      cargarExpedienteCompleto(id, true);
      cargarAlertasMantenimiento();
      cargarPostServicio();
    } else {
      mostrarToast(result.error || 'Error al actualizar cliente.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error(err);
      mostrarToast('Error de conexión al actualizar el cliente.', 'error');
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

export async function eliminarClienteActual() {
  if (state.rolUsuario !== 'admin' || !state.clienteDataGlobal) return;
  const cli = state.clienteDataGlobal;
  const confirmado = await confirmarAccion({
    titulo: 'Eliminar cliente',
    mensaje: `¿Seguro que deseas eliminar a "${cli.nombre}" junto con todos sus vehículos y órdenes? El stock de órdenes activas se devolverá automáticamente al inventario.`,
    textoConfirmar: 'Sí, eliminar cliente',
    peligroso: true
  });
  if (!confirmado) return;

  try {
    const res = await fetchSeguro(`/api/clientes/${Number(cli.id)}`, { method: 'DELETE' });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      state.clienteActualId = null;
      state.clienteDataGlobal = null;
      state.vehiculoSeleccionadoId = null;
      mostrarToast(data.message || 'Cliente eliminado.', 'success');
      cargarAlertasMantenimiento();
      cargarPostServicio();
      cargarInventario(false);
      cargarFlotillas();
      navegarA('vista-menu');
    } else {
      mostrarToast(data.error || 'No se pudo eliminar el cliente.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error eliminando cliente:', err);
      mostrarToast('Error de conexión al eliminar el cliente.', 'error');
    }
  }
}

// --- CRUD VEHÍCULOS + DECODIFICADOR DE VIN ---
export function abrirModalVehiculo(vehiculo = null) {
  document.getElementById('form-vehiculo')?.reset();
  const vinEstado = document.getElementById('veh-vin-estado');
  if (vinEstado) vinEstado.innerText = '';

  if (vehiculo) {
    document.getElementById('modal-veh-titulo').innerText = 'Editar Vehículo';
    setValorElemento('veh-id', vehiculo.id);
    setValorElemento('veh-vin', vehiculo.vin || '');
    setValorElemento('veh-motor', vehiculo.motor || '');
    setValorElemento('veh-marca', vehiculo.marca);
    setValorElemento('veh-modelo', vehiculo.modelo);
    setValorElemento('veh-anio', vehiculo.anio);
    setValorElemento('veh-placas', vehiculo.placas);
    setValorElemento('veh-km', vehiculo.kilometraje);
  } else {
    document.getElementById('modal-veh-titulo').innerText = 'Registrar Vehículo';
    setValorElemento('veh-id', '');
  }
  document.getElementById('modal-vehiculo')?.classList.remove('hidden');
}

export async function decodificarVinFormulario() {
  const vin = getValorElemento('veh-vin').trim().toUpperCase();
  const btn = document.getElementById('btn-decodificar-vin');
  const estadoEl = document.getElementById('veh-vin-estado');

  setValorElemento('veh-vin', vin);
  if (vin.length !== 17) {
    mostrarToast('Ingresa los 17 caracteres completos del VIN para decodificar.', 'warning');
    return;
  }

  if (btn) btn.disabled = true;
  if (estadoEl) estadoEl.innerText = 'Consultando decodificador NHTSA...';

  try {
    const res = await fetchSeguro(`/api/vehiculos/decodificar-vin/${encodeURIComponent(vin)}`);
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      if (estadoEl) estadoEl.innerText = `❌ ${data.error || 'VIN no reconocido'}`;
      mostrarToast(data.error || 'No se pudo decodificar el VIN.', 'error');
      return;
    }

    if (data.marca) setValorElemento('veh-marca', data.marca);
    if (data.modelo) setValorElemento('veh-modelo', data.modelo);
    if (data.anio) setValorElemento('veh-anio', data.anio);
    if (data.motor) setValorElemento('veh-motor', data.motor);

    if (estadoEl) {
      estadoEl.innerText = `✔ Detectado: ${data.marca || ''} ${data.modelo || ''} ${data.anio || ''}${data.motor ? ' (' + data.motor + ')' : ''}`;
    }
    mostrarToast('VIN decodificado y datos autocompletados.', 'success', 3000);
  } catch (err) {
    if (estadoEl) estadoEl.innerText = '❌ Error de conexión al decodificar VIN';
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      mostrarToast('Error de conexión con el decodificador VIN.', 'error');
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

export function editarVehiculoActual() {
  const veh = buscarVehiculoEnGlobal(state.vehiculoSeleccionadoId);
  if (veh) abrirModalVehiculo(veh);
}

export async function guardarVehiculo(e) {
  e.preventDefault();
  const btn = document.querySelector('#form-vehiculo button[type="submit"]');
  if (btn) btn.disabled = true;
  const vehId = getValorElemento('veh-id');
  const data = {
    cliente_id: state.clienteActualId,
    vin: getValorElemento('veh-vin').trim().toUpperCase(),
    motor: getValorElemento('veh-motor').trim(),
    marca: getValorElemento('veh-marca').trim(),
    modelo: getValorElemento('veh-modelo').trim(),
    anio: parseInt(getValorElemento('veh-anio'), 10),
    placas: getValorElemento('veh-placas').trim(),
    kilometraje: parseInt(getValorElemento('veh-km'), 10) || 0
  };

  const method = vehId ? 'PUT' : 'POST';
  const url = vehId ? `/api/vehiculos/${Number(vehId)}` : '/api/vehiculos';

  try {
    const res = await fetchSeguro(url, { method, body: JSON.stringify(data) });
    const result = await leerJsonSeguro(res);
    if (res.ok) {
      cerrarModales();
      mostrarToast(result.message || 'Vehículo guardado.', 'success');
      await recargarClienteYVistaActual();
      cargarAlertasMantenimiento();
      cargarPostServicio();
    } else {
      mostrarToast(result.error || 'Error al guardar vehículo.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error(err);
      mostrarToast('Error de conexión al guardar el vehículo.', 'error');
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

export async function eliminarVehiculoActual() {
  if (state.rolUsuario !== 'admin' || !state.vehiculoSeleccionadoId) return;
  const veh = buscarVehiculoEnGlobal(state.vehiculoSeleccionadoId);
  if (!veh) return;

  const confirmado = await confirmarAccion({
    titulo: 'Eliminar vehículo',
    mensaje: `¿Seguro que deseas eliminar ${veh.marca} ${veh.modelo} (${veh.placas}) y todo su historial de órdenes? El stock descontado se devolverá automáticamente.`,
    textoConfirmar: 'Sí, eliminar vehículo',
    peligroso: true
  });
  if (!confirmado) return;

  try {
    const res = await fetchSeguro(`/api/vehiculos/${Number(veh.id)}`, { method: 'DELETE' });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      state.vehiculoSeleccionadoId = null;
      mostrarToast(data.message || 'Vehículo eliminado.', 'success');
      await cargarExpedienteCompleto(state.clienteActualId, true);
      cargarAlertasMantenimiento();
      cargarPostServicio();
      cargarInventario(false);
    } else {
      mostrarToast(data.error || 'No se pudo eliminar el vehículo.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error eliminando vehículo:', err);
      mostrarToast('Error de conexión al eliminar el vehículo.', 'error');
    }
  }
}
