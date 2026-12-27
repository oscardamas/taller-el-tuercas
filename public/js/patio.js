import {
  state,
  ESTADOS_PATIO_KANBAN,
  ESTADOS_PATIO_TODOS,
  ESTADO_FILTRO_LIMIT
} from './state.js';
import { fetchSeguro } from './api.js';
import {
  obtenerFechaLocalISO,
  ordenarPorFechaReciente,
  normalizarClaseEstado,
  formatearMoneda,
  calcularTotalesOrdenFrontend,
  getValorElemento,
  setValorElemento,
  parseEvidencias,
  leerJsonSeguro,
  escapeHtml,
  debounce,
  generarEnlaceWhatsAppCotizacion,
  generarEnlaceWhatsAppListo,
  tieneTelefonoValidoWA
} from './utils.js';
import { confirmarAccion, mostrarToast, renderizarBarraPaginacion } from './ui.js';
import { cargarInventario } from './inventario.js';
import { cargarPostServicio } from './alertas.js';

let patioTableroSeq = 0;
let patioListaSeq = 0;
let patioListaActual = [];

function buscarOrdenPatioPorId(servicioId) {
  const idNum = Number(servicioId);
  return (
    (state.patioActivosGlobal || []).find((it) => Number(it.servicio_id) === idNum) ||
    (patioListaActual || []).find((it) => Number(it.servicio_id) === idNum) ||
    null
  );
}

function calcularDiasEnPatio(fechaStr) {
  const limpia = String(fechaStr || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(limpia)) return 0;
  const hoyStr = obtenerFechaLocalISO();
  const fIngreso = new Date(limpia + 'T00:00:00');
  const fHoy = new Date(hoyStr + 'T00:00:00');
  return Math.max(0, Math.round((fHoy - fIngreso) / (1000 * 60 * 60 * 24)));
}

function renderBadgeEstanciaPatio(fechaStr, estado) {
  if (estado === 'Entregado') return '';
  const dias = calcularDiasEnPatio(fechaStr);
  if (dias === 0) return '<span class="stay-pill stay-fresh" title="Ingresó hoy">⏱️ Hoy</span>';
  if (dias <= 2) return `<span class="stay-pill stay-fresh" title="${dias} día(s) en taller">⏱️ ${dias}d</span>`;
  if (dias <= 6) return `<span class="stay-pill stay-warn" title="${dias} días en taller">⚠️ ${dias} días</span>`;
  return `<span class="stay-pill stay-urgent" title="Atención: ${dias} días en taller">🔴 ${dias} días</span>`;
}

function obtenerAccionSiguienteEstado(estado) {
  if (estado === 'Cotización') return { siguiente: 'En Proceso', etiqueta: '✅ Aprobar', clase: 'btn-approve' };
  if (estado === 'En Proceso') return { siguiente: 'Completado', etiqueta: '✔ Terminar', clase: 'btn-approve' };
  if (estado === 'Completado') return { siguiente: 'Entregado', etiqueta: '🚗 Entregar', clase: 'btn-secondary' };
  return null;
}

export function inicializarDragDropPatio() {
  const wrap = document.getElementById('patio-kanban-wrap');
  if (!wrap) return;

  wrap.addEventListener('dragstart', (e) => {
    const card = e.target.closest('.kanban-card');
    if (!card) return;
    state.patioDragServicioId = Number(card.dataset.servicioId);
    state.patioDragEstadoOrigen = card.dataset.estadoActual || '';
    card.classList.add('dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(state.patioDragServicioId));
    }
  });

  wrap.addEventListener('dragend', (e) => {
    const card = e.target.closest('.kanban-card');
    if (card) card.classList.remove('dragging');
    wrap.querySelectorAll('.kanban-col.kanban-col-dragover').forEach(col =>
      col.classList.remove('kanban-col-dragover')
    );
    state.patioDragServicioId = null;
    state.patioDragEstadoOrigen = null;
  });

  wrap.addEventListener('dragover', (e) => {
    const col = e.target.closest('.kanban-col');
    if (!col) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    col.classList.add('kanban-col-dragover');
  });

  wrap.addEventListener('dragleave', (e) => {
    const col = e.target.closest('.kanban-col');
    if (!col) return;
    if (!col.contains(e.relatedTarget)) {
      col.classList.remove('kanban-col-dragover');
    }
  });

  wrap.addEventListener('drop', (e) => {
    const col = e.target.closest('.kanban-col');
    if (!col) return;
    e.preventDefault();
    col.classList.remove('kanban-col-dragover');
    const estadoDestino = col.dataset.estado;
    const srvId = state.patioDragServicioId || Number(e.dataTransfer?.getData('text/plain'));
    if (srvId && estadoDestino && estadoDestino !== state.patioDragEstadoOrigen) {
      avanzarEstadoPatio(srvId, estadoDestino, false);
    }
  });
}

export async function cargarPatioCompleto() {
  const seq = ++patioTableroSeq;
  try {
    const res = await fetchSeguro('/api/servicios/patio/tablero');
    const data = await leerJsonSeguro(res);
    if (seq !== patioTableroSeq) return;
    if (!res.ok) {
      console.error('Error cargando tablero de patio:', data.error);
      return;
    }

    state.patioConteosGlobal = data.conteos || {};
    state.patioMontosGlobal = data.montos || {};
    state.patioActivosGlobal = Array.isArray(data.activos) ? data.activos : [];

    renderizarContadoresPatio();
    actualizarVisibilidadModoPatio();

    if (state.patioModoActual === 'kanban') {
      renderizarTableroKanban();
    } else {
      const sel = getValorElemento('select-filtro-estado') || 'En Proceso';
      setValorElemento('select-filtro-estado', sel);
      await filtrarPorEstado(sel, state.estadoFiltroPagina);
    }
  } catch (err) {
    console.error('Error en cargarPatioCompleto:', err);
  }
}

export function renderizarContadoresPatio() {
  let totalActivos = 0;
  let montoActivos = 0;

  ESTADOS_PATIO_TODOS.forEach(est => {
    const cls = normalizarClaseEstado(est);
    const cant = Number(state.patioConteosGlobal[est]) || 0;
    const monto = Number(state.patioMontosGlobal[est]) || 0;
    const countEl = document.getElementById(`patio-count-${cls}`);
    const montoEl = document.getElementById(`patio-monto-${cls}`);
    if (countEl) countEl.innerText = cant;
    if (montoEl) montoEl.innerText = formatearMoneda(monto);
    if (est !== 'Entregado') {
      totalActivos += cant;
      montoActivos += monto;
    }
  });

  const subEl = document.getElementById('patio-resumen-activo');
  if (subEl) {
    subEl.innerText = `${totalActivos} vehículo(s) activo(s) en patio · ${formatearMoneda(montoActivos)} en curso`;
  }

  const navPatioBadge = document.getElementById('nav-contador-patio');
  if (navPatioBadge) {
    navPatioBadge.innerText = totalActivos;
    navPatioBadge.classList.toggle('hidden', totalActivos === 0);
  }
  const dashPatioEl = document.getElementById('dash-kpi-patio');
  if (dashPatioEl) dashPatioEl.innerText = totalActivos;
  const dashPatioSub = document.getElementById('dash-kpi-patio-sub');
  if (dashPatioSub) dashPatioSub.innerText = `${formatearMoneda(montoActivos)} en proceso`;

  const estadoSel = getValorElemento('select-filtro-estado');
  document.querySelectorAll('#patio-contadores .patio-stat-card').forEach(btn => {
    const activo = state.patioModoActual === 'lista' && btn.dataset.estado === estadoSel;
    btn.classList.toggle('active', activo);
  });
}

function actualizarVisibilidadModoPatio() {
  const esKanban = state.patioModoActual === 'kanban';
  document.getElementById('btn-patio-modo-kanban')?.classList.toggle('active', esKanban);
  document.getElementById('btn-patio-modo-lista')?.classList.toggle('active', !esKanban);
  document.getElementById('patio-kanban-wrap')?.classList.toggle('hidden', !esKanban);
  document.getElementById('patio-lista-wrap')?.classList.toggle('hidden', esKanban);
  renderizarContadoresPatio();
}

export function cambiarModoPatio(modo) {
  state.patioModoActual = modo === 'lista' ? 'lista' : 'kanban';
  actualizarVisibilidadModoPatio();
  if (state.patioModoActual === 'kanban') {
    renderizarTableroKanban();
  } else {
    const sel = getValorElemento('select-filtro-estado') || 'En Proceso';
    setValorElemento('select-filtro-estado', sel);
    filtrarPorEstado(sel, 1);
  }
}

export function seleccionarEstadoDesdeContador(estado) {
  setValorElemento('select-filtro-estado', estado);
  state.patioModoActual = 'lista';
  actualizarVisibilidadModoPatio();
  filtrarPorEstado(estado, 1);
}

function filtrarYOrdenarItemsKanban(lista) {
  const termino = getValorElemento('patio-buscar').trim().toLowerCase();
  const mecFiltro = getValorElemento('patio-filtro-mecanico', 'todos');
  const orden = getValorElemento('patio-orden', 'recientes');

  let filtrados = (Array.isArray(lista) ? lista : []).filter(item => {
    if (mecFiltro === '__SIN_ASIGNAR__') {
      if (String(item.mecanico_asignado || '').trim() !== '') return false;
    } else if (mecFiltro && mecFiltro !== 'todos') {
      if (String(item.mecanico_asignado || '').trim().toLowerCase() !== mecFiltro.toLowerCase()) return false;
    }

    if (termino) {
      const texto = `#${item.servicio_id} ${item.placas || ''} ${item.marca || ''} ${item.modelo || ''} ${item.anio || ''} ${item.cliente_nombre || ''} ${item.cliente_telefono || ''} ${item.diagnostico || ''} ${item.mecanico_asignado || ''}`.toLowerCase();
      if (!texto.includes(termino)) return false;
    }
    return true;
  });

  if (orden === 'antiguos') {
    filtrados = [...filtrados].sort((a, b) => {
      const fA = String(a.fecha || '');
      const fB = String(b.fecha || '');
      if (fA !== fB) return fA.localeCompare(fB);
      return Number(a.servicio_id || 0) - Number(b.servicio_id || 0);
    });
  } else if (orden === 'monto') {
    filtrados = [...filtrados].sort((a, b) => {
      const tA = calcularTotalesOrdenFrontend(a).total_orden;
      const tB = calcularTotalesOrdenFrontend(b).total_orden;
      return tB - tA;
    });
  } else {
    filtrados = ordenarPorFechaReciente(filtrados);
  }

  return filtrados;
}

const recargarListaDebounced = debounce(() => {
  const sel = getValorElemento('select-filtro-estado') || 'En Proceso';
  filtrarPorEstado(sel, 1);
}, 260);

export function aplicarFiltrosPatio(desdeTexto = false) {
  if (state.patioModoActual === 'kanban') {
    renderizarTableroKanban();
  } else if (desdeTexto) {
    recargarListaDebounced();
  } else {
    const sel = getValorElemento('select-filtro-estado') || 'En Proceso';
    filtrarPorEstado(sel, 1);
  }
}

export async function avanzarEstadoPatio(servicioId, nuevoEstado, pedirConfirmacion = true) {
  const orden = buscarOrdenPatioPorId(servicioId);
  const totalOrden = orden ? calcularTotalesOrdenFrontend(orden).total_orden : 0;
  const pagadoOrden = orden ? Number(orden.total_pagado) || 0 : 0;
  const saldoOrden = Math.max(0, Number((totalOrden - pagadoOrden).toFixed(2)));
  const esEntregaFlotillaConSaldo =
    nuevoEstado === 'Entregado' && Boolean(orden?.es_flotilla) && saldoOrden > 0.009;

  if (esEntregaFlotillaConSaldo) {
    const limiteCred = Number(orden?.limite_credito) || 0;
    const diasCred = Number(orden?.dias_credito) || 0;
    const saldoAcumBase = Number(orden?.saldo_total_flotilla) || 0;
    const saldoTotalFlotilla = Number(
      (orden?.estado === 'Cotización' ? saldoAcumBase + saldoOrden : Math.max(saldoAcumBase, saldoOrden)).toFixed(2)
    );
    const excedeLimite = limiteCred > 0 && saldoTotalFlotilla > limiteCred + 0.009;
    const exceso = Number(Math.max(0, saldoTotalFlotilla - limiteCred).toFixed(2));
    const plazoTxt = diasCred > 0 ? ` · ${diasCred} días` : '';

    const okCredito = excedeLimite
      ? await confirmarAccion({
          titulo: '⚠️ Límite de Crédito Excedido — Entrega de Flotilla',
          mensaje: `ATENCIÓN: La flotilla "${orden.cliente_nombre || 'Empresa'}" excede su límite de crédito autorizado.\n\n• Saldo de esta orden #${Number(servicioId)}: ${formatearMoneda(saldoOrden)} (Total: ${formatearMoneda(totalOrden)} · Abonado: ${formatearMoneda(pagadoOrden)})\n• Saldo total acumulado de la flotilla: ${formatearMoneda(saldoTotalFlotilla)}\n• Límite de crédito autorizado: ${formatearMoneda(limiteCred)}${plazoTxt}\n• Exceso sobre el límite: +${formatearMoneda(exceso)}\n\nPuedes cancelar para registrar un abono antes de entregar, o confirmar si autorizas entregar el vehículo excediendo el límite.`,
          textoConfirmar: 'Autorizar entrega excediendo crédito',
          peligroso: true
        })
      : await confirmarAccion({
          titulo: '🏢 Entregar Flotilla a Crédito',
          mensaje: `La orden #${Number(servicioId)} pertenece a la flotilla "${orden.cliente_nombre || 'Empresa'}" y tiene un saldo pendiente de ${formatearMoneda(saldoOrden)} (Total: ${formatearMoneda(totalOrden)} · Abonado: ${formatearMoneda(pagadoOrden)}).${limiteCred > 0 ? `\nSaldo acumulado de flotilla: ${formatearMoneda(saldoTotalFlotilla)} de ${formatearMoneda(limiteCred)} autorizados${plazoTxt}.` : ''}\nEl vehículo se entregará a crédito corporativo y el adeudo permanecerá en su estado de cuenta. ¿Confirmas la entrega a crédito?`,
          textoConfirmar: 'Sí, entregar a crédito'
        });
    if (!okCredito) return;
  } else if (pedirConfirmacion) {
    const ok = await confirmarAccion({
      titulo: 'Cambiar estado de orden',
      mensaje: `¿Confirmas cambiar la orden #${Number(servicioId)} al estado "${nuevoEstado}"?`,
      textoConfirmar: 'Sí, cambiar estado'
    });
    if (!ok) return;
  }

  try {
    const res = await fetchSeguro(`/api/servicios/${Number(servicioId)}/estado`, {
      method: 'PUT',
      body: JSON.stringify({ estado: nuevoEstado })
    });
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      mostrarToast(data.error || 'No se pudo actualizar el estado.', 'error');
      return;
    }
    mostrarToast(data.message || `Orden #${Number(servicioId)} movida a ${nuevoEstado}.`, 'success', 2800);
    await cargarPatioCompleto();
    cargarInventario(false);
    cargarPostServicio();
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error actualizando estado en patio:', err);
      mostrarToast('Error de conexión al cambiar el estado.', 'error');
    }
  }
}

export function renderizarTableroKanban() {
  const filtrados = filtrarYOrdenarItemsKanban(state.patioActivosGlobal);

  ESTADOS_PATIO_KANBAN.forEach(estado => {
    const cls = normalizarClaseEstado(estado);
    const bodyEl = document.getElementById(`kanban-col-${cls}`);
    const badgeEl = document.getElementById(`kanban-badge-${cls}`);
    const subEl = document.getElementById(`kanban-sub-${cls}`);
    if (!bodyEl) return;

    const itemsCol = filtrados.filter(item => item.estado === estado);
    const totalCol = itemsCol.reduce(
      (acc, it) => acc + calcularTotalesOrdenFrontend(it).total_orden,
      0
    );

    if (badgeEl) badgeEl.innerText = itemsCol.length;
    if (subEl) subEl.innerText = formatearMoneda(totalCol);

    if (itemsCol.length === 0) {
      bodyEl.innerHTML =
        '<div class="kanban-empty">Sin vehículos en esta etapa<br><small>Arrastra una tarjeta aquí</small></div>';
      return;
    }

    bodyEl.innerHTML = itemsCol
      .map(item => {
        const total = calcularTotalesOrdenFrontend(item).total_orden;
        const pagado = Number(item.total_pagado) || 0;
        const saldo = Math.max(0, total - pagado);
        const mecanicoTexto = String(item.mecanico_asignado || '').trim();
        const evidenciasCount =
          typeof item.evidencias_count === 'number'
            ? item.evidencias_count
            : parseEvidencias(item.evidencias).length;
        const badgeEstancia = renderBadgeEstanciaPatio(item.fecha, item.estado);
        const accionSig = obtenerAccionSiguienteEstado(item.estado);

        let pagoMini = '';
        if (item.estado !== 'Cotización' && total > 0) {
          pagoMini =
            saldo <= 0.009
              ? '<span style="color: var(--kpi-green); font-size: 0.72rem; font-weight: 700;">💵 Pagado</span>'
              : pagado > 0
                ? `<span style="color: var(--kpi-amber); font-size: 0.72rem; font-weight: 700;">Resta ${formatearMoneda(saldo)}</span>`
                : item.estado === 'Completado'
                  ? `<span style="color: var(--danger-text, #ef4444); font-size: 0.72rem; font-weight: 700;">Por pagar ${formatearMoneda(saldo)}</span>`
                  : '';
        }

        let btnWhatsApp = '';
        const telWaOk = tieneTelefonoValidoWA(item.cliente_telefono);
        if (item.estado === 'Cotización' && telWaOk) {
          const urlCot = generarEnlaceWhatsAppCotizacion(
            item,
            { nombre: item.cliente_nombre, telefono: item.cliente_telefono },
            { marca: item.marca, modelo: item.modelo, anio: item.anio, placas: item.placas }
          );
          btnWhatsApp = `<a href="${urlCot}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-whatsapp" title="Enviar cotización por WhatsApp" data-stop-propagation="true">💬 Cotiz.</a>`;
        } else if (item.estado === 'Completado' && telWaOk) {
          const urlListo = generarEnlaceWhatsAppListo(item);
          btnWhatsApp = `<a href="${urlListo}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-whatsapp" title="Avisar al cliente que su auto está listo" data-stop-propagation="true">💬 Auto listo</a>`;
        }

        const bloqueadoPorSaldo =
          item.estado === 'Completado' && !item.es_flotilla && saldo > 0.009;
        const entregaCreditoFlotilla =
          item.estado === 'Completado' && Boolean(item.es_flotilla) && saldo > 0.009;
        const limiteCredCard = Number(item.limite_credito) || 0;
        const saldoFlotCard = Number(item.saldo_total_flotilla) || saldo;
        const excedeCreditoCard = entregaCreditoFlotilla && limiteCredCard > 0 && saldoFlotCard > limiteCredCard + 0.009;

        const btnSiguiente = bloqueadoPorSaldo
          ? `<button type="button" class="btn btn-sm btn-secondary" data-action="abrir-pagos" data-servicio-id="${Number(item.servicio_id)}" data-stop-propagation="true" title="Liquida el saldo pendiente (${formatearMoneda(saldo)}) antes de pasar a Entregado. Solo Flotillas / Empresas pueden entregarse con saldo pendiente.">🔒 Liquidar saldo</button>`
          : accionSig
            ? `<button type="button" class="btn btn-sm ${excedeCreditoCard ? 'btn-danger' : accionSig.clase}" data-action="avanzar-estado-patio" data-servicio-id="${Number(item.servicio_id)}" data-nuevo-estado="${escapeHtml(accionSig.siguiente)}" data-stop-propagation="true" ${entregaCreditoFlotilla ? `title="${excedeCreditoCard ? `Atención: excede límite de crédito (${formatearMoneda(saldoFlotCard)} / ${formatearMoneda(limiteCredCard)})` : `Entrega corporativa a crédito con saldo pendiente de ${formatearMoneda(saldo)}`}"` : ''}>${excedeCreditoCard ? '⚠️ Entregar (Excede crédito)' : entregaCreditoFlotilla ? '🚗 Entregar (Crédito)' : accionSig.etiqueta}</button>`
            : '';

        return `
          <article class="kanban-card" draggable="true" data-servicio-id="${Number(item.servicio_id)}" data-estado-actual="${escapeHtml(item.estado)}" data-action="ir-historial-vehiculo" data-cliente-id="${Number(item.cliente_id)}" data-vehiculo-id="${Number(item.vehiculo_id)}">
            <div class="kanban-card-top">
              <span class="plate-badge-real">${escapeHtml(item.placas)}</span>
              ${badgeEstancia}
            </div>
            <div class="kanban-car-title">${escapeHtml(item.marca)} ${escapeHtml(item.modelo)} <small style="color: var(--text-muted); font-weight: 500;">(${Number(item.anio)})</small></div>
            <div class="kanban-car-client">
              <span>${item.es_flotilla ? '🏢' : '👤'} ${escapeHtml(item.cliente_nombre)}</span>
              <span>#${Number(item.servicio_id)}</span>
            </div>
            <div class="kanban-car-diag" title="${escapeHtml(item.diagnostico)}">${escapeHtml(item.diagnostico)}</div>
            <div class="kanban-car-meta">
              <div style="display: flex; align-items: center; gap: 5px; flex-wrap: wrap;">
                ${mecanicoTexto ? `<span class="mechanic-pill">👨‍🔧 ${escapeHtml(mecanicoTexto)}</span>` : '<span style="color: var(--text-muted); font-size: 0.74rem;">Sin mecánico</span>'}
                ${evidenciasCount > 0 ? `<span style="font-size: 0.74rem; color: var(--text-muted);">📸 ${evidenciasCount}</span>` : ''}
                ${item.tiene_dvi ? '<span style="font-size: 0.72rem; color: var(--kpi-green); font-weight: 700;">🩺 DVI</span>' : ''}
              </div>
              <div style="text-align: right;">
                <span class="kanban-car-total">${formatearMoneda(total)}</span>
                ${pagoMini ? `<div>${pagoMini}</div>` : ''}
              </div>
            </div>
            <div class="kanban-card-actions">
              ${btnSiguiente}
              <button type="button" class="btn btn-secondary btn-sm" style="flex: 0 0 auto;" title="Pagos y anticipos" data-action="abrir-pagos" data-servicio-id="${Number(item.servicio_id)}" data-stop-propagation="true">💳</button>
              ${btnWhatsApp}
              <button type="button" class="btn btn-secondary btn-sm" style="flex: 0 0 auto;" title="Abrir expediente del cliente" data-action="ver-expediente" data-cliente-id="${Number(item.cliente_id)}" data-stop-propagation="true">📂</button>
            </div>
          </article>
        `;
      })
      .join('');
  });
}

function actualizarVisibilidadFiltroPagoPatio(estado) {
  const esEntregado = estado === 'Entregado';
  const wrap = document.getElementById('patio-filtro-pago-wrap');
  if (!esEntregado) {
    state.patioFiltroPago = 'todos';
  }
  if (wrap) {
    wrap.classList.toggle('hidden', !esEntregado);
    wrap.querySelectorAll('[data-action="patio-filtro-pago"]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.pago === state.patioFiltroPago);
    });
  }
}

export function cambiarFiltroPagoPatio(filtroPago) {
  const permitidos = ['todos', 'por_pagar', 'pagado'];
  state.patioFiltroPago = permitidos.includes(filtroPago) ? filtroPago : 'todos';
  setValorElemento('select-filtro-estado', 'Entregado');
  state.patioModoActual = 'lista';
  actualizarVisibilidadModoPatio();
  filtrarPorEstado('Entregado', 1);
}

// Consulta paginada con búsqueda, filtro de mecánico, estado de pago y ordenamiento directo en la BD
export async function filtrarPorEstado(estado, pagina = 1) {
  const contenedor = document.getElementById('contenedor-estado-servicios');
  const pagCont = document.getElementById('paginacion-estado-servicios');
  if (!contenedor) return;
  contenedor.innerHTML = '';
  if (pagCont) pagCont.innerHTML = '';

  actualizarVisibilidadFiltroPagoPatio(estado);

  if (!estado) {
    state.estadoFiltroPagina = 1;
    contenedor.innerHTML =
      '<p style="color: var(--text-muted); font-size: 0.9rem;">Selecciona un estado para consultar los vehículos.</p>';
    return;
  }

  state.estadoFiltroPagina = Math.max(1, Number(pagina) || 1);
  renderizarContadoresPatio();

  const params = new URLSearchParams();
  params.set('page', String(state.estadoFiltroPagina));
  params.set('limit', String(ESTADO_FILTRO_LIMIT));

  const termino = getValorElemento('patio-buscar').trim();
  const mecanico = getValorElemento('patio-filtro-mecanico', 'todos');
  const orden = getValorElemento('patio-orden', 'recientes');
  if (termino) params.set('q', termino);
  if (mecanico && mecanico !== 'todos') params.set('mecanico', mecanico);
  if (orden) params.set('orden', orden);
  if (estado === 'Entregado' && state.patioFiltroPago && state.patioFiltroPago !== 'todos') {
    params.set('pago', state.patioFiltroPago);
  }

  const seq = ++patioListaSeq;
  try {
    const res = await fetchSeguro(`/api/servicios/estado/${encodeURIComponent(estado)}?${params.toString()}`);
    const data = await leerJsonSeguro(res);
    if (seq !== patioListaSeq) return;

    const esPaginado = data && !Array.isArray(data) && Array.isArray(data.items);
    const items = esPaginado ? data.items : Array.isArray(data) ? data : [];
    const paginacion = esPaginado ? data.paginacion : null;

    if (esPaginado && items.length === 0 && state.estadoFiltroPagina > 1 && paginacion && paginacion.total > 0) {
      return filtrarPorEstado(estado, paginacion.total_pages);
    }

    patioListaActual = items;
    renderizarListaEstadoPatio(items, estado);

    if (pagCont && paginacion && paginacion.total > 0) {
      const inicio = (paginacion.page - 1) * paginacion.limit + 1;
      const fin = Math.min(paginacion.total, paginacion.page * paginacion.limit);
      renderizarBarraPaginacion('paginacion-estado-servicios', {
        paginaActual: paginacion.page,
        totalPaginas: paginacion.total_pages,
        totalItems: paginacion.total,
        inicio,
        fin,
        dataAction: 'patio-pagina',
        etiqueta: 'órdenes'
      });
    }
  } catch (error) {
    console.error(error);
  }
}

function renderizarListaEstadoPatio(lista, estado) {
  const contenedor = document.getElementById('contenedor-estado-servicios');
  if (!contenedor) return;

  if (!Array.isArray(lista) || lista.length === 0) {
    contenedor.innerHTML = `<p style="color: var(--text-muted); font-size: 0.9rem;">No hay órdenes en "${escapeHtml(estado || 'este estado')}" que coincidan con los filtros actuales.</p>`;
    return;
  }

  contenedor.innerHTML = lista
    .map(item => {
      const totalNum = calcularTotalesOrdenFrontend(item).total_orden;
      const total = totalNum.toFixed(2);
      const pagado = Number(item.total_pagado) || 0;
      const saldo = Math.max(0, totalNum - pagado);
      const estadoClass = normalizarClaseEstado(item.estado);
      const textoCreador = escapeHtml(item.creado_por || 'Sistema / Anterior');
      const textoEditor = item.editado_por ? ` | ✏️ <strong>Editado por:</strong> ${escapeHtml(item.editado_por)}` : '';
      const esCotizacion = item.estado === 'Cotización';
      const esCompletado = item.estado === 'Completado';
      const esEntregado = item.estado === 'Entregado';
      const estaPagado = totalNum <= 0 || saldo <= 0.009;
      const claseTarjetaPago = esEntregado
        ? estaPagado
          ? 'card-entregado-pagado'
          : 'card-entregado-pendiente'
        : '';
      const badgePagoEntregado = esEntregado
        ? estaPagado
          ? '<span class="badge badge-Completado">✔ Pagado</span>'
          : `<span class="badge badge-danger">● Por pagar (${formatearMoneda(saldo)})</span>`
        : '';
      const evidenciasCount =
        typeof item.evidencias_count === 'number'
          ? item.evidencias_count
          : parseEvidencias(item.evidencias).length;
      const mecanicoTexto = String(item.mecanico_asignado || '').trim();
      const badgeEstancia = renderBadgeEstanciaPatio(item.fecha, item.estado);
      const accionSig = obtenerAccionSiguienteEstado(item.estado);

      const urlWaCot = esCotizacion
        ? generarEnlaceWhatsAppCotizacion(
            item,
            { nombre: item.cliente_nombre, telefono: item.cliente_telefono },
            { marca: item.marca, modelo: item.modelo, anio: item.anio, placas: item.placas }
          )
        : '';
      const urlWaListo = esCompletado ? generarEnlaceWhatsAppListo(item) : '';
      const bloqueadoPorSaldo = esCompletado && !item.es_flotilla && saldo > 0.009;
      const entregaCreditoFlotilla = esCompletado && Boolean(item.es_flotilla) && saldo > 0.009;
      const limiteCredItem = Number(item.limite_credito) || 0;
      const saldoFlotItem = Number(item.saldo_total_flotilla) || saldo;
      const excedeCreditoItem = entregaCreditoFlotilla && limiteCredItem > 0 && saldoFlotItem > limiteCredItem + 0.009;
      const btnAccionLista = bloqueadoPorSaldo
        ? `<button type="button" class="btn btn-sm btn-secondary" data-action="abrir-pagos" data-servicio-id="${Number(item.servicio_id)}" title="Liquida el saldo pendiente (${formatearMoneda(saldo)}) antes de entregar.">🔒 Liquidar saldo</button>`
        : accionSig
          ? `<button type="button" class="btn btn-sm ${excedeCreditoItem ? 'btn-danger' : accionSig.clase}" data-action="avanzar-estado-patio" data-servicio-id="${Number(item.servicio_id)}" data-nuevo-estado="${escapeHtml(accionSig.siguiente)}">${excedeCreditoItem ? '⚠️ Entregar (Excede crédito)' : entregaCreditoFlotilla ? '🚗 Entregar a Crédito ➔ Entregado' : `${accionSig.etiqueta} ➔ ${accionSig.siguiente}`}</button>`
          : '';

      return `
        <div class="vehicle-card ${claseTarjetaPago}" style="margin-bottom: 12px;">
          <div class="vehicle-header">
            <div style="display: flex; align-items: center; flex-wrap: wrap; gap: 8px;">
              <span class="plate-badge-real">${escapeHtml(item.placas)}</span>
              <h4 style="margin: 0;">🚘 ${escapeHtml(item.marca)} ${escapeHtml(item.modelo)} (${Number(item.anio)})</h4>
              ${badgeEstancia}
            </div>
            <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
              ${badgePagoEntregado}
              <span class="badge badge-${estadoClass}">${escapeHtml(item.estado)}</span>
            </div>
          </div>
          <p style="margin: 6px 0 4px 0;"><strong>${item.es_flotilla ? '🏢 Flotilla:' : '👤 Cliente:'}</strong> ${escapeHtml(item.cliente_nombre)} | 📞 <strong>Tel:</strong> ${escapeHtml(item.cliente_telefono)} | <strong>Folio:</strong> #${Number(item.servicio_id)}</p>
          <p style="margin: 4px 0;"><strong>📅 Fecha:</strong> ${escapeHtml(item.fecha)} | <strong>KM:</strong> ${(Number(item.kilometraje_ingreso) || Number(item.kilometraje) || 0).toLocaleString()} km ${mecanicoTexto ? `| <span class="mechanic-pill">👨‍🔧 ${escapeHtml(mecanicoTexto)}</span>` : ''} ${evidenciasCount > 0 ? `| 📸 <strong>${evidenciasCount} foto(s)</strong>` : ''} ${item.tiene_dvi ? '| 🩺 <strong>DVI</strong>' : ''}</p>
          <div class="service-card" style="margin-top: 8px;">
            <p><strong>Diagnóstico / Falla:</strong> ${escapeHtml(item.diagnostico)}</p>
            <p><strong>Observaciones:</strong> ${escapeHtml(item.trabajo_realizado || 'Sin observaciones')}</p>
            <p><strong>Costo Estimado/Total:</strong> $${Number(total).toLocaleString('es-MX', { minimumFractionDigits: 2 })} MXN ${!esCotizacion && totalNum > 0 ? `| <strong>Pagado:</strong> <span class="${estaPagado ? 'text-paid' : ''}">${formatearMoneda(pagado)}</span> | <strong>Saldo:</strong> <span class="${!estaPagado ? 'text-unpaid' : 'text-paid'}">${formatearMoneda(saldo)}</span>` : ''}</p>
            <p style="font-size: 0.78rem; color: var(--text-muted); border-top: 1px dashed var(--border); padding-top: 6px; margin-top: 8px; margin-bottom: 0;">
              📝 <strong>Registrado por:</strong> ${textoCreador}${textoEditor}
            </p>
          </div>
          <div style="display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px;">
            ${btnAccionLista}
            <button type="button" class="btn btn-secondary btn-sm" data-action="abrir-pagos" data-servicio-id="${Number(item.servicio_id)}">💳 Pagos</button>
            ${esCotizacion ? `<a href="${urlWaCot}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-whatsapp">💬 Enviar Cotización WA</a>` : ''}
            ${esCompletado ? `<a href="${urlWaListo}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-whatsapp">💬 Avisar Auto Listo WA</a>` : ''}
            <button type="button" class="btn btn-secondary btn-sm" data-action="ver-expediente" data-cliente-id="${Number(item.cliente_id)}">📂 Ver expediente</button>
            <button type="button" class="btn btn-sm" data-action="ir-historial-vehiculo" data-cliente-id="${Number(item.cliente_id)}" data-vehiculo-id="${Number(item.vehiculo_id)}">🚘 Ver historial del auto</button>
          </div>
        </div>
      `;
    })
    .join('');
}

export function cambiarPaginaEstado(nuevaPagina) {
  const estado = getValorElemento('select-filtro-estado');
  if (!estado) return;
  filtrarPorEstado(estado, nuevaPagina);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
