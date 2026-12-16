import { state } from './state.js';
import { fetchSeguro } from './api.js';
import {
  obtenerFechaLocalISO,
  formatearMoneda,
  formatearMonedaCorta,
  normalizarClaseEstado,
  getValorElemento,
  setValorElemento,
  leerJsonSeguro,
  escapeHtml,
  escapeCSV
} from './utils.js';
import { mostrarToast } from './ui.js';

let reporteReqSeq = 0;

const ETIQUETAS_RANGO_REPORTE = {
  hoy: 'Hoy',
  '7dias': 'Últimos 7 días',
  mes: 'Este Mes',
  mes_anterior: 'Mes Pasado',
  anio: 'Este Año',
  todo: 'Todo el Historial'
};

function actualizarChipsRangoActivo(rango) {
  document.querySelectorAll('#rep-chips-rango .btn-chip').forEach(btn => {
    btn.classList.toggle('active', Boolean(rango) && btn.dataset.rango === rango);
  });
}

export function marcarRangoPersonalizado() {
  state.reporteRangoActivo = 'personalizado';
  actualizarChipsRangoActivo(null);
}

export function togglePanelFiltrosReporte() {
  const panel = document.getElementById('rep-filtros-panel');
  const btn = document.getElementById('btn-toggle-filtros');
  if (!panel) return;
  const oculto = panel.classList.toggle('hidden');
  if (btn) {
    btn.innerText = oculto ? '🎛️ Mostrar Filtros' : '🎛️ Ocultar Filtros';
  }
}

export function cambiarTabReporte(tab) {
  const tabsValidas = ['resumen', 'equipo', 'ordenes'];
  state.reporteTabActiva = tabsValidas.includes(tab) ? tab : 'resumen';

  document.querySelectorAll('#vista-reportes .report-tab-btn').forEach(btn => {
    const activa = btn.dataset.tab === state.reporteTabActiva;
    btn.classList.toggle('active', activa);
    btn.setAttribute('aria-selected', activa ? 'true' : 'false');
  });
  tabsValidas.forEach(t => {
    const el = document.getElementById(`rep-tab-${t}`);
    if (el) el.classList.toggle('hidden', t !== state.reporteTabActiva);
  });
}

function actualizarResumenFiltroReporte(filtros = {}) {
  const el = document.getElementById('rep-resumen-filtro');
  if (!el) return;

  let textoPeriodo = ETIQUETAS_RANGO_REPORTE[state.reporteRangoActivo] || '';
  if (!textoPeriodo) {
    if (filtros.desde || filtros.hasta) {
      textoPeriodo = `${filtros.desde || 'Inicio'} a ${filtros.hasta || 'Hoy'}`;
    } else {
      textoPeriodo = 'Todo el Historial';
    }
  }

  const textoEstado =
    !filtros.estado || filtros.estado === 'todos' ? 'Todos los estados' : `Estado: ${filtros.estado}`;

  let textoMecanico = 'Todos los mecánicos';
  if (filtros.mecanico === '__SIN_ASIGNAR__') {
    textoMecanico = 'Mecánico: Sin asignar';
  } else if (filtros.mecanico && filtros.mecanico !== 'todos') {
    textoMecanico = `Mecánico: ${filtros.mecanico}`;
  }

  el.innerText = `Mostrando: ${textoPeriodo} · ${textoEstado} · ${textoMecanico}`;
}

export function aplicarRangoReporte(tipo) {
  const hoy = new Date();
  const fmt = (d) => obtenerFechaLocalISO(d);
  let desde = '';
  let hasta = fmt(hoy);

  if (tipo === 'hoy') {
    desde = fmt(hoy);
  } else if (tipo === '7dias') {
    const d = new Date(hoy);
    d.setDate(d.getDate() - 6);
    desde = fmt(d);
  } else if (tipo === 'mes') {
    desde = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-01`;
  } else if (tipo === 'mes_anterior') {
    const primeroAnterior = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1);
    const ultimoAnterior = new Date(hoy.getFullYear(), hoy.getMonth(), 0);
    desde = fmt(primeroAnterior);
    hasta = fmt(ultimoAnterior);
  } else if (tipo === 'anio') {
    desde = `${hoy.getFullYear()}-01-01`;
  } else if (tipo === 'todo') {
    desde = '';
    hasta = '';
  }

  state.reporteRangoActivo = tipo;
  actualizarChipsRangoActivo(tipo);
  setValorElemento('rep-desde', desde);
  setValorElemento('rep-hasta', hasta);
  cargarReporteFinanciero();
}

export async function cargarReporteFinanciero() {
  const seq = ++reporteReqSeq;
  const desde = getValorElemento('rep-desde');
  const hasta = getValorElemento('rep-hasta');
  const estado = getValorElemento('rep-estado', 'todos');
  const mecanico = getValorElemento('rep-mecanico', 'todos');

  const kpisEl = document.getElementById('rep-kpis');
  if (kpisEl) kpisEl.innerHTML = '<p style="color: var(--text-muted);">Calculando estadísticas...</p>';

  const params = new URLSearchParams();
  if (desde) params.append('desde', desde);
  if (hasta) params.append('hasta', hasta);
  if (estado) params.append('estado', estado);
  if (mecanico && mecanico !== 'todos') params.append('mecanico', mecanico);

  try {
    const res = await fetchSeguro(`/api/reportes/financiero?${params.toString()}`);
    const data = await leerJsonSeguro(res);
    if (seq !== reporteReqSeq) return;
    if (!res.ok) {
      mostrarToast(data.error || 'No se pudo cargar el reporte.', 'error');
      return;
    }
    state.reporteActualGlobal = data;
    renderizarReporteFinanciero(data);
  } catch (err) {
    console.error('Error cargando reporte:', err);
  }
}

function renderizarGraficaTendencia(tendencia) {
  const cont = document.getElementById('rep-grafica-tendencia');
  const subEl = document.getElementById('rep-tendencia-sub');
  if (!cont) return;

  const puntos = tendencia && Array.isArray(tendencia.puntos) ? tendencia.puntos : [];
  const granularidad = tendencia?.granularidad === 'mes' ? 'mes' : 'dia';

  if (subEl) {
    subEl.innerText =
      puntos.length > 0
        ? granularidad === 'mes'
          ? `Agrupado por mes (${puntos.length} periodos) · Azul: Mano de Obra · Ámbar: Refacciones`
          : `Agrupado por día (${puntos.length} días con actividad) · Azul: Mano de Obra · Ámbar: Refacciones`
        : '';
  }

  if (puntos.length === 0) {
    cont.innerHTML =
      '<p style="color: var(--text-muted); font-size: 0.85rem; padding: 8px 0;">Sin ingresos contabilizados en este periodo para graficar.</p>';
    return;
  }

  const maxTotal = Math.max(...puntos.map(p => Number(p.total) || 0), 1);

  const barrasHtml = puntos
    .map(p => {
      const total = Number(p.total) || 0;
      const piezas = Number(p.piezas) || 0;
      const obra = Number(p.mano_obra) || 0;
      const pctTotal = Math.max(4, Math.round((total / maxTotal) * 100));
      const pctPiezas = total > 0 ? Math.round((piezas / total) * pctTotal) : 0;
      const pctObra = Math.max(0, pctTotal - pctPiezas);
      const tooltip = `${p.etiqueta} (${p.ordenes} ord.) — Total: ${formatearMoneda(total)} | M. Obra: ${formatearMoneda(obra)} | Refacciones: ${formatearMoneda(piezas)}`;

      return `
        <div class="trend-bar-col" title="${escapeHtml(tooltip)}">
          <span class="trend-bar-val">${escapeHtml(formatearMonedaCorta(total))}</span>
          <div class="trend-bar-track">
            ${pctPiezas > 0 ? `<div class="trend-bar-stack-piezas" style="height: ${pctPiezas}%;"></div>` : ''}
            ${pctObra > 0 ? `<div class="trend-bar-stack-obra" style="height: ${pctObra}%;"></div>` : ''}
          </div>
          <span class="trend-bar-label">${escapeHtml(p.etiqueta)}</span>
          <span class="trend-bar-orders">${p.ordenes} ord.</span>
        </div>
      `;
    })
    .join('');

  cont.innerHTML = `<div class="trend-chart-wrap"><div class="trend-chart">${barrasHtml}</div></div>`;
}

function renderizarReporteFinanciero(data) {
  const r = data.resumen || {};
  const totalIngresos = Number(r.total_ingresos) || 0;
  const pctObra = totalIngresos > 0 ? ((Number(r.total_mano_obra) || 0) / totalIngresos) * 100 : 0;
  const pctPiezas = totalIngresos > 0 ? ((Number(r.total_piezas) || 0) / totalIngresos) * 100 : 0;

  actualizarResumenFiltroReporte(data.filtros || {});

  const tabCountEl = document.getElementById('rep-tab-count-ordenes');
  if (tabCountEl) tabCountEl.innerText = Array.isArray(data.ordenes) ? data.ordenes.length : 0;

  document.getElementById('rep-kpis').innerHTML = `
    <div class="kpi-card" style="border-top-color: #10b981;">
      <div class="kpi-label">Ingresos Facturados</div>
      <div class="kpi-value" style="color: var(--kpi-green);">${formatearMoneda(r.total_ingresos)}</div>
      <div class="kpi-sub">${r.total_ordenes || 0} órdenes · Ticket ${formatearMoneda(r.ticket_promedio)}</div>
    </div>
    <div class="kpi-card" style="border-top-color: #14b8a6;">
      <div class="kpi-label">Cobrado en Caja</div>
      <div class="kpi-value" style="color: var(--kpi-green);">${formatearMoneda(r.total_cobrado)}</div>
      <div class="kpi-sub">Saldo por cobrar: ${formatearMoneda(r.saldo_por_cobrar)}</div>
    </div>
    <div class="kpi-card" style="border-top-color: #3b82f6;">
      <div class="kpi-label">Mano de Obra</div>
      <div class="kpi-value">${formatearMoneda(r.total_mano_obra)}</div>
      <div class="kpi-sub">${pctObra.toFixed(1)}% del total facturado</div>
    </div>
    <div class="kpi-card" style="border-top-color: #f59e0b;">
      <div class="kpi-label">Refacciones</div>
      <div class="kpi-value">${formatearMoneda(r.total_piezas)}</div>
      <div class="kpi-sub">${pctPiezas.toFixed(1)}% del total</div>
    </div>
    <div class="kpi-card" style="border-top-color: #6366f1;">
      <div class="kpi-label">Comisiones Mecánicos</div>
      <div class="kpi-value">${formatearMoneda(r.total_comisiones)}</div>
      <div class="kpi-sub">Default taller: ${Number(r.comision_default_pct || 0)}% M. Obra</div>
    </div>
    <div class="kpi-card" style="border-top-color: #a855f7;">
      <div class="kpi-label">Cotizaciones Abiertas</div>
      <div class="kpi-value" style="color: var(--kpi-purple);">${formatearMoneda(r.cotizaciones_monto)}</div>
      <div class="kpi-sub">${r.cotizaciones_cantidad || 0} presupuesto(s) en espera</div>
    </div>
    <div class="kpi-card" style="border-top-color: #ef4444;">
      <div class="kpi-label">Gastos del Taller</div>
      <div class="kpi-value" style="color: var(--kpi-red);">${formatearMoneda(r.total_gastos)}</div>
      <div class="kpi-sub">${r.cantidad_gastos || 0} egreso(s) en periodo</div>
    </div>
    <div class="kpi-card" style="border-top-color: ${(Number(r.utilidad_neta_caja) || 0) >= 0 ? '#059669' : '#dc2626'};">
      <div class="kpi-label">Utilidad Neta (Caja)</div>
      <div class="kpi-value" style="color: ${(Number(r.utilidad_neta_caja) || 0) >= 0 ? 'var(--kpi-green)' : 'var(--kpi-red)'};">${formatearMoneda(r.utilidad_neta_caja)}</div>
      <div class="kpi-sub">Cobrado − Gastos · Op: ${formatearMoneda(r.utilidad_operativa)}</div>
    </div>
  `;

  if (r.detalle_truncado) {
    mostrarToast(
      `Se contabilizaron todas las ${r.total_registros_filtrados} órdenes en los totales; la tabla muestra las 5,000 más recientes. Usa un rango de fechas para ver el detalle completo.`,
      'info',
      6000
    );
  }

  const compEl = document.getElementById('rep-composicion-bar');
  if (compEl) {
    if (totalIngresos > 0) {
      const segObraHtml =
        pctObra > 0
          ? `<div class="composition-seg-obra" style="width: ${pctObra.toFixed(2)}%;" title="Mano de Obra: ${formatearMoneda(r.total_mano_obra)} (${pctObra.toFixed(1)}%)">${pctObra >= 12 ? `${pctObra.toFixed(1)}%` : ''}</div>`
          : '';
      const segPiezasHtml =
        pctPiezas > 0
          ? `<div class="composition-seg-piezas" style="width: ${pctPiezas.toFixed(2)}%;" title="Refacciones: ${formatearMoneda(r.total_piezas)} (${pctPiezas.toFixed(1)}%)">${pctPiezas >= 12 ? `${pctPiezas.toFixed(1)}%` : ''}</div>`
          : '';

      compEl.classList.remove('hidden');
      compEl.innerHTML = `
        <div class="composition-header">
          <div>
            <strong>⚖️ Composición de Ingresos Facturados</strong>
            <span class="composition-sub">Distribución entre Mano de Obra y Refacciones del periodo</span>
          </div>
          <span class="composition-total">Total Facturado: <strong>${formatearMoneda(totalIngresos)}</strong> (100%)</span>
        </div>
        <div class="composition-track" role="img" aria-label="Mano de Obra ${pctObra.toFixed(1)} por ciento, Refacciones ${pctPiezas.toFixed(1)} por ciento">
          ${segObraHtml}
          ${segPiezasHtml}
        </div>
        <div class="composition-breakdown">
          <div class="composition-item composition-item-obra">
            <div class="composition-item-top">
              <span><span class="legend-dot" style="background: #3b82f6;"></span><strong>Mano de Obra</strong></span>
              <span class="composition-pct" style="color: #3b82f6;">${pctObra.toFixed(1)}%</span>
            </div>
            <div class="composition-amount">${formatearMoneda(r.total_mano_obra)}</div>
          </div>
          <div class="composition-item composition-item-piezas">
            <div class="composition-item-top">
              <span><span class="legend-dot" style="background: #f59e0b;"></span><strong>Refacciones</strong></span>
              <span class="composition-pct" style="color: #f59e0b;">${pctPiezas.toFixed(1)}%</span>
            </div>
            <div class="composition-amount">${formatearMoneda(r.total_piezas)}</div>
          </div>
        </div>
      `;
    } else {
      compEl.classList.add('hidden');
      compEl.innerHTML = '';
    }
  }

  renderizarGraficaTendencia(data.tendencia);

  const maxEstadoTotal = Math.max(...(data.por_estado || []).map(e => Number(e.total) || 0), 1);
  const estadosHtml = (data.por_estado || [])
    .map(e => {
      const pct = Math.round(((Number(e.total) || 0) / maxEstadoTotal) * 100);
      return `
        <tr>
          <td class="nowrap-cell"><span class="badge badge-${normalizarClaseEstado(e.estado)}">${escapeHtml(e.estado)}</span></td>
          <td class="num-col">${e.cantidad}</td>
          <td>
            <div class="mini-bar-wrap">
              <div class="mini-bar-track"><div class="mini-bar-fill" style="width: ${pct}%;"></div></div>
            </div>
          </td>
          <td class="num-col"><strong>${formatearMoneda(e.total)}</strong></td>
        </tr>
      `;
    })
    .join('');
  document.getElementById('rep-por-estado').innerHTML = `
    <table class="data-table">
      <thead><tr><th>Estado</th><th class="num-col">Cant.</th><th>Proporción</th><th class="num-col">Monto</th></tr></thead>
      <tbody>${estadosHtml}</tbody>
    </table>
  `;

  // Cobros por Método de Pago (Corte de Caja)
  const contMetodos = document.getElementById('rep-por-metodo-pago');
  if (contMetodos) {
    const metodos = Array.isArray(data.por_metodo_pago) ? data.por_metodo_pago : [];
    const maxMet = Math.max(...metodos.map(m => Number(m.total) || 0), 1);
    const iconosMet = { Efectivo: '💵', Tarjeta: '💳', Transferencia: '🏦', Otro: '📝' };
    const metRows = metodos
      .map(m => {
        const pct = Math.round(((Number(m.total) || 0) / maxMet) * 100);
        return `
          <tr>
            <td class="nowrap-cell">${iconosMet[m.metodo_pago] || '💵'} <strong>${escapeHtml(m.metodo_pago)}</strong></td>
            <td class="num-col">${m.cantidad}</td>
            <td>
              <div class="mini-bar-wrap">
                <div class="mini-bar-track"><div class="mini-bar-fill" style="width: ${pct}%; background: #10b981;"></div></div>
              </div>
            </td>
            <td class="num-col"><strong>${formatearMoneda(m.total)}</strong></td>
          </tr>
        `;
      })
      .join('');
    contMetodos.innerHTML = `
      <table class="data-table">
        <thead><tr><th>Método</th><th class="num-col">Pagos</th><th>Proporción</th><th class="num-col">Cobrado</th></tr></thead>
        <tbody>${metRows}</tbody>
      </table>
    `;
  }

  const comResumenEl = document.getElementById('rep-comisiones-resumen');
  if (comResumenEl) {
    comResumenEl.innerText = `💰 Total comisiones acumuladas: ${formatearMoneda(r.total_comisiones)}  (tasa default del taller: ${Number(r.comision_default_pct || 0)}% sobre mano de obra; editable en ⚙️ Taller o por orden).`;
  }

  const mecanicosRows = (data.por_mecanico || [])
    .map(m => {
      const pct = totalIngresos > 0 ? ((Number(m.total) || 0) / totalIngresos) * 100 : 0;
      return `
        <tr>
          <td class="nowrap-cell">👨‍🔧 <strong>${escapeHtml(m.mecanico)}</strong></td>
          <td class="num-col">${m.ordenes}</td>
          <td class="num-col">${formatearMoneda(m.mano_obra)}</td>
          <td class="num-col">${formatearMoneda(m.piezas)}</td>
          <td class="num-col"><strong style="color: var(--kpi-indigo);">${formatearMoneda(m.comision_total)}</strong></td>
          <td class="num-col"><strong>${formatearMoneda(m.total)}</strong> <small style="color: var(--text-muted);">(${pct.toFixed(0)}%)</small></td>
        </tr>
      `;
    })
    .join('');
  const contPorMecanico = document.getElementById('rep-por-mecanico');
  if (contPorMecanico) {
    contPorMecanico.innerHTML = mecanicosRows
      ? `<table class="data-table"><thead><tr><th>Mecánico</th><th class="num-col">Órd.</th><th class="num-col">M. Obra</th><th class="num-col">Refacciones</th><th class="num-col">Comisión</th><th class="num-col">Total Gen.</th></tr></thead><tbody>${mecanicosRows}</tbody></table>`
      : '<p style="color: var(--text-muted); font-size: 0.85rem;">Sin órdenes asignadas en este periodo.</p>';
  }

  const usuariosRows = (data.por_usuario || [])
    .map(u => {
      const pct = totalIngresos > 0 ? ((Number(u.total) || 0) / totalIngresos) * 100 : 0;
      return `
        <tr>
          <td class="nowrap-cell">👤 <strong>${escapeHtml(u.usuario)}</strong></td>
          <td class="num-col">${u.ordenes}</td>
          <td class="num-col"><strong>${formatearMoneda(u.total)}</strong></td>
          <td>
            <div class="mini-bar-wrap">
              <span style="font-size: 0.74rem; color: var(--text-muted);">${pct.toFixed(1)}%</span>
              <div class="mini-bar-track"><div class="mini-bar-fill" style="width: ${Math.min(100, Math.round(pct))}%;"></div></div>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');
  document.getElementById('rep-por-usuario').innerHTML = usuariosRows
    ? `<table class="data-table"><thead><tr><th>Usuario</th><th class="num-col">Órd.</th><th class="num-col">Total</th><th>Participación</th></tr></thead><tbody>${usuariosRows}</tbody></table>`
    : '<p style="color: var(--text-muted); font-size: 0.85rem;">Sin órdenes en este periodo.</p>';

  const maxRefTotal = Math.max(...(data.top_refacciones || []).map(rf => Number(rf.total) || 0), 1);
  const refRows = (data.top_refacciones || [])
    .map((rf, idx) => {
      const pct = Math.round(((Number(rf.total) || 0) / maxRefTotal) * 100);
      return `
        <tr>
          <td>
            <div class="mini-bar-wrap">
              <span><strong>${idx + 1}.</strong> ${escapeHtml(rf.descripcion)}</span>
              <div class="mini-bar-track"><div class="mini-bar-fill" style="width: ${pct}%; background: #f59e0b;"></div></div>
            </div>
          </td>
          <td class="num-col">${rf.cantidad}</td>
          <td class="num-col"><strong>${formatearMoneda(rf.total)}</strong></td>
        </tr>
      `;
    })
    .join('');
  document.getElementById('rep-top-refacciones').innerHTML = refRows
    ? `<table class="data-table"><thead><tr><th>Refacción</th><th class="num-col">Cant.</th><th class="num-col">Importe</th></tr></thead><tbody>${refRows}</tbody></table>`
    : '<p style="color: var(--text-muted); font-size: 0.85rem;">No hay refacciones desglosadas en este periodo.</p>';

  state.reporteBusquedaTexto = '';
  setValorElemento('rep-buscar-orden', '');
  state.reporteOrdenesPagina = 1;
  renderizarTablaOrdenesReporte();
  cambiarTabReporte(state.reporteTabActiva);
}

export function filtrarOrdenesReporteLocal() {
  state.reporteBusquedaTexto = getValorElemento('rep-buscar-orden').trim().toLowerCase();
  state.reporteOrdenesPagina = 1;
  renderizarTablaOrdenesReporte();
}

export function cambiarLimiteReporteOrdenes(nuevoLimite) {
  const lim = parseInt(nuevoLimite, 10);
  state.reporteOrdenesLimite = [25, 50, 100].includes(lim) ? lim : 25;
  state.reporteOrdenesPagina = 1;
  renderizarTablaOrdenesReporte();
}

export function cambiarPaginaReporteOrdenes(nuevaPagina) {
  state.reporteOrdenesPagina = Math.max(1, Number(nuevaPagina) || 1);
  renderizarTablaOrdenesReporte();
}

export function renderizarTablaOrdenesReporte() {
  const tablaCont = document.getElementById('rep-tabla-ordenes');
  const pagCont = document.getElementById('rep-paginacion-ordenes');
  const coincEl = document.getElementById('rep-ordenes-coincidencias');
  if (!tablaCont) return;

  const todasOrdenes =
    state.reporteActualGlobal && Array.isArray(state.reporteActualGlobal.ordenes)
      ? state.reporteActualGlobal.ordenes
      : [];

  const termino = state.reporteBusquedaTexto;
  const ordenesFiltradas = termino
    ? todasOrdenes.filter(o => {
        const texto = `#${o.servicio_id} ${o.fecha} ${o.estado} ${o.cliente_nombre} ${o.cliente_telefono} ${o.vehiculo} ${o.placas} ${o.mecanico_asignado} ${o.diagnostico}`.toLowerCase();
        return texto.includes(termino);
      })
    : todasOrdenes;

  if (coincEl) {
    coincEl.innerText = termino
      ? `${ordenesFiltradas.length} de ${todasOrdenes.length} coincidencias`
      : `${todasOrdenes.length} orden(es)`;
  }

  if (ordenesFiltradas.length === 0) {
    tablaCont.innerHTML = termino
      ? `<p style="color: var(--text-muted); font-size: 0.85rem;">No hay órdenes que coincidan con "${escapeHtml(termino)}".</p>`
      : '<p style="color: var(--text-muted); font-size: 0.85rem;">No se encontraron órdenes para los filtros seleccionados.</p>';
    if (pagCont) pagCont.innerHTML = '';
    return;
  }

  const total = ordenesFiltradas.length;
  const totalPages = Math.max(1, Math.ceil(total / state.reporteOrdenesLimite));
  if (state.reporteOrdenesPagina > totalPages) state.reporteOrdenesPagina = totalPages;

  const inicioIdx = (state.reporteOrdenesPagina - 1) * state.reporteOrdenesLimite;
  const finIdx = Math.min(total, inicioIdx + state.reporteOrdenesLimite);
  const paginaOrdenes = ordenesFiltradas.slice(inicioIdx, finIdx);

  const ordenRows = paginaOrdenes
    .map(
      o => `
      <tr>
        <td class="nowrap-cell">${escapeHtml(o.fecha)}</td>
        <td class="nowrap-cell"><strong>#${Number(o.servicio_id)}</strong></td>
        <td class="nowrap-cell"><span class="badge badge-${normalizarClaseEstado(o.estado)}">${escapeHtml(o.estado)}</span></td>
        <td>${o.es_flotilla ? '🏢 ' : ''}${escapeHtml(o.cliente_nombre)}</td>
        <td>${escapeHtml(o.vehiculo)} <small class="plate-pill">${escapeHtml(o.placas)}</small></td>
        <td class="nowrap-cell">${escapeHtml(o.mecanico_asignado || 'Sin asignar')}</td>
        <td class="num-col">${formatearMoneda(o.costo_piezas)}</td>
        <td class="num-col">${formatearMoneda(o.costo_mano_obra)}</td>
        <td class="num-col"><strong>${formatearMoneda(o.total)}</strong></td>
        <td class="num-col" style="color: var(--kpi-green);">${formatearMoneda(o.total_pagado || 0)}</td>
        <td class="nowrap-cell"><button type="button" class="btn btn-secondary btn-sm" data-action="ir-historial-vehiculo" data-cliente-id="${Number(o.cliente_id)}" data-vehiculo-id="${Number(o.vehiculo_id)}">Abrir</button></td>
      </tr>
    `
    )
    .join('');

  tablaCont.innerHTML = `
    <table class="data-table">
      <thead><tr><th>Fecha</th><th>Folio</th><th>Estado</th><th>Cliente</th><th>Vehículo</th><th>Mecánico</th><th class="num-col">Piezas</th><th class="num-col">M. Obra</th><th class="num-col">Total</th><th class="num-col">Pagado</th><th></th></tr></thead>
      <tbody>${ordenRows}</tbody>
    </table>
  `;

  if (pagCont) {
    pagCont.innerHTML = `
      <span class="pagination-info">Mostrando <strong>${inicioIdx + 1}–${finIdx}</strong> de <strong>${total}</strong> órdenes (Página ${state.reporteOrdenesPagina} de ${totalPages})</span>
      ${
        totalPages > 1
          ? `<div class="pagination-actions">
               <button type="button" class="btn btn-secondary btn-sm" ${state.reporteOrdenesPagina <= 1 ? 'disabled' : ''} data-action="rep-pagina" data-pagina="${state.reporteOrdenesPagina - 1}">⬅ Anterior</button>
               <button type="button" class="btn btn-secondary btn-sm" ${state.reporteOrdenesPagina >= totalPages ? 'disabled' : ''} data-action="rep-pagina" data-pagina="${state.reporteOrdenesPagina + 1}">Siguiente ➡</button>
             </div>`
          : ''
      }
    `;
  }
}

export function exportarReporteCSV() {
  if (!state.reporteActualGlobal || !Array.isArray(state.reporteActualGlobal.ordenes)) {
    mostrarToast('Primero genera un reporte.', 'warning');
    return;
  }

  const encabezados = [
    'Fecha',
    'Folio',
    'Estado',
    'Cliente',
    'Telefono',
    'Vehiculo',
    'Placas',
    'Mecanico',
    'Diagnostico',
    'Piezas',
    'Mano de Obra',
    'Total',
    'Pagado',
    'Saldo Pendiente',
    'Registrado Por'
  ];
  const lineas = [encabezados.map(escapeCSV).join(',')];

  state.reporteActualGlobal.ordenes.forEach(o => {
    lineas.push(
      [
        o.fecha,
        o.servicio_id,
        o.estado,
        o.cliente_nombre,
        o.cliente_telefono,
        o.vehiculo,
        o.placas,
        o.mecanico_asignado || 'Sin asignar',
        o.diagnostico,
        o.costo_piezas.toFixed(2),
        o.costo_mano_obra.toFixed(2),
        o.total.toFixed(2),
        (Number(o.total_pagado) || 0).toFixed(2),
        (Number(o.saldo_pendiente) || 0).toFixed(2),
        o.creado_por
      ]
        .map(escapeCSV)
        .join(',')
    );
  });

  const blob = new Blob(['\uFEFF' + lineas.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  const f = state.reporteActualGlobal.filtros || {};
  link.download = `Reporte_Taller_${f.desde || 'todo'}_a_${f.hasta || 'hoy'}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}
