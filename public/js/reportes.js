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
import { mostrarToast, renderizarBarraPaginacion } from './ui.js';
import {
  descargarReporteComisionesMecanicoPDF,
  imprimirReporteComisionesMecanico
} from './pdf.js';

let reporteReqSeq = 0;
let reporteQueryEnVuelo = '';
let comisionMecanicoFiltro = 'todos';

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

export async function cargarReporteFinanciero(forzar = false) {
  const desde = getValorElemento('rep-desde');
  const hasta = getValorElemento('rep-hasta');
  const estado = getValorElemento('rep-estado', 'todos');
  const mecanico = getValorElemento('rep-mecanico', 'todos');

  if (desde && hasta && desde > hasta) {
    mostrarToast('La fecha "Desde" no puede ser mayor que la fecha "Hasta".', 'warning');
    return;
  }

  const params = new URLSearchParams();
  if (desde) params.append('desde', desde);
  if (hasta) params.append('hasta', hasta);
  if (estado) params.append('estado', estado);
  if (mecanico && mecanico !== 'todos') params.append('mecanico', mecanico);
  const queryKey = params.toString();

  // Evita doble disparo idéntico (ej. al cambiar fecha y pulsar "Aplicar Fechas" de inmediato)
  if (!forzar && reporteQueryEnVuelo && reporteQueryEnVuelo === queryKey) {
    return;
  }

  const seq = ++reporteReqSeq;
  reporteQueryEnVuelo = queryKey;

  const kpisEl = document.getElementById('rep-kpis');
  const resumenEl = document.getElementById('rep-resumen-filtro');
  const tieneReportePrevio = Boolean(state.reporteActualGlobal);

  if (kpisEl) {
    if (tieneReportePrevio) {
      kpisEl.style.opacity = '0.6';
    } else {
      kpisEl.innerHTML = '<p style="color: var(--text-muted);">Calculando estadísticas...</p>';
    }
  }
  if (resumenEl && tieneReportePrevio) {
    resumenEl.innerText = 'Actualizando estadísticas...';
  }

  const restaurarErrorReporte = (mensajeError) => {
    if (tieneReportePrevio && state.reporteActualGlobal) {
      actualizarResumenFiltroReporte(state.reporteActualGlobal.filtros || {});
      return;
    }
    if (kpisEl) {
      kpisEl.innerHTML = `
        <div style="grid-column: 1 / -1; padding: 12px 14px; border-radius: 10px; border: 1px solid var(--border); background: var(--bg-soft); color: var(--kpi-red); font-size: 0.88rem; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;">
          <span>⚠️ ${escapeHtml(mensajeError || 'No se pudo cargar el reporte financiero.')}</span>
          <button type="button" class="btn btn-secondary btn-sm" data-action="rep-reintentar">🔄 Reintentar</button>
        </div>
      `;
    }
  };

  try {
    const res = await fetchSeguro(`/api/reportes/financiero?${queryKey}`);
    const data = await leerJsonSeguro(res);
    if (seq !== reporteReqSeq) return;
    if (!res.ok) {
      mostrarToast(data.error || 'No se pudo cargar el reporte.', 'error');
      restaurarErrorReporte(data.error);
      return;
    }
    state.reporteActualGlobal = data;
    renderizarReporteFinanciero(data);
  } catch (err) {
    if (seq !== reporteReqSeq) return;
    console.error('Error cargando reporte:', err);
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      mostrarToast('Error de conexión al cargar el reporte financiero.', 'error');
    }
    restaurarErrorReporte(
      err.message === 'Sin permisos'
        ? 'Solo el administrador del taller puede consultar los reportes financieros.'
        : 'Error de conexión al cargar las estadísticas.'
    );
  } finally {
    if (seq === reporteReqSeq) {
      reporteQueryEnVuelo = '';
      if (kpisEl) kpisEl.style.opacity = '';
    }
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

  const kpisCont = document.getElementById('rep-kpis');
  if (kpisCont) {
    kpisCont.style.opacity = '';
    kpisCont.innerHTML = `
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
  }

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
  const estadoCont = document.getElementById('rep-por-estado');
  if (estadoCont) {
    estadoCont.innerHTML = `
    <table class="data-table">
      <thead><tr><th>Estado</th><th class="num-col">Cant.</th><th>Proporción</th><th class="num-col">Monto</th></tr></thead>
      <tbody>${estadosHtml}</tbody>
    </table>
  `;
  }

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
    comResumenEl.innerText = `💰 Total comisiones acumuladas en el periodo: ${formatearMoneda(r.total_comisiones)}  (tasa default del taller: ${Number(r.comision_default_pct || 0)}% sobre mano de obra; editable en ⚙️ Configuración Taller o por orden).`;
  }

  // Sincronizar fechas y selector de mecánicos dentro de la pestaña "Mecánicos y Comisiones"
  const f = data.filtros || {};
  setValorElemento('rep-com-desde', f.desde || '');
  setValorElemento('rep-com-hasta', f.hasta || '');
  poblarSelectorComisionMecanico(data);
  renderizarSeccionComisionesMecanico();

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
  const usrCont = document.getElementById('rep-por-usuario');
  if (usrCont) {
    usrCont.innerHTML = usuariosRows
      ? `<table class="data-table"><thead><tr><th>Usuario</th><th class="num-col">Órd.</th><th class="num-col">Total</th><th>Participación</th></tr></thead><tbody>${usuariosRows}</tbody></table>`
      : '<p style="color: var(--text-muted); font-size: 0.85rem;">Sin órdenes en este periodo.</p>';
  }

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
  const refCont = document.getElementById('rep-top-refacciones');
  if (refCont) {
    refCont.innerHTML = refRows
      ? `<table class="data-table"><thead><tr><th>Refacción</th><th class="num-col">Cant.</th><th class="num-col">Importe</th></tr></thead><tbody>${refRows}</tbody></table>`
      : '<p style="color: var(--text-muted); font-size: 0.85rem;">No hay refacciones desglosadas en este periodo.</p>';
  }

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

// --- SECCIÓN MECÁNICOS Y COMISIONES (SIN REFACCIONES, CON FILTRO E IMPRESIÓN POR MECÁNICO) ---
function poblarSelectorComisionMecanico(data) {
  const sel = document.getElementById('rep-com-mecanico');
  if (!sel) return;
  const filtroGlobal = data?.filtros?.mecanico || 'todos';
  const nombres = new Map();
  (data?.por_mecanico || []).forEach((m) => {
    const n = String(m.mecanico || '').trim();
    if (n && !nombres.has(n.toLowerCase())) nombres.set(n.toLowerCase(), n);
  });
  (state.listaMecanicosGlobal || []).forEach((nRaw) => {
    const n = String(nRaw || '').trim();
    if (n && !nombres.has(n.toLowerCase())) nombres.set(n.toLowerCase(), n);
  });

  const previo =
    filtroGlobal && filtroGlobal !== 'todos'
      ? filtroGlobal === '__SIN_ASIGNAR__'
        ? 'Sin asignar'
        : filtroGlobal
      : comisionMecanicoFiltro || 'todos';

  sel.innerHTML =
    '<option value="todos">Todos los mecánicos</option>' +
    Array.from(nombres.values())
      .map((nombre) => `<option value="${escapeHtml(nombre)}">👨‍🔧 ${escapeHtml(nombre)}</option>`)
      .join('');

  const optMatch = Array.from(sel.options).find(
    (opt) => opt.value.toLowerCase() === String(previo).toLowerCase()
  );
  sel.value = optMatch ? optMatch.value : 'todos';
  comisionMecanicoFiltro = sel.value;
}

function obtenerDatosComisionFiltrados(mecanicoForzado = null) {
  const data = state.reporteActualGlobal;
  if (!data) return null;
  const f = data.filtros || {};
  const mecanicoSel =
    mecanicoForzado !== null && mecanicoForzado !== undefined
      ? String(mecanicoForzado)
      : comisionMecanicoFiltro || getValorElemento('rep-com-mecanico', 'todos') || 'todos';

  const esIndividual = Boolean(mecanicoSel && mecanicoSel !== 'todos');
  const mecLower = mecanicoSel.trim().toLowerCase();

  const resumenMecanicos = (data.por_mecanico || []).filter((m) => {
    if (!esIndividual) return true;
    return String(m.mecanico || '').trim().toLowerCase() === mecLower;
  });

  const estadoFiltro = f.estado || 'todos';
  const ordenes = (data.ordenes || []).filter((o) => {
    if (estadoFiltro !== 'Cotización' && o.estado === 'Cotización') return false;
    if (!esIndividual) return true;
    return String(o.mecanico_asignado || 'Sin asignar').trim().toLowerCase() === mecLower;
  });

  return {
    mecanico: esIndividual ? mecanicoSel : 'todos',
    desde: f.desde || '',
    hasta: f.hasta || '',
    estado: estadoFiltro,
    resumenMecanicos,
    ordenes
  };
}

function renderizarSeccionComisionesMecanico() {
  const data = state.reporteActualGlobal;
  if (!data) return;
  const info = obtenerDatosComisionFiltrados();
  if (!info) return;

  const contPorMecanico = document.getElementById('rep-por-mecanico');
  const contDesglose = document.getElementById('rep-comisiones-desglose');
  const tituloDesg = document.getElementById('rep-comisiones-desglose-titulo');
  const subDesg = document.getElementById('rep-comisiones-desglose-sub');

  const esIndividual = info.mecanico !== 'todos';

  // Tabla 1: Productividad y Comisiones por Mecánico (SIN columna Refacciones)
  if (contPorMecanico) {
    const mecanicosRows = info.resumenMecanicos
      .map((m) => {
        const obra = Number(m.mano_obra) || 0;
        const com = Number(m.comision_total) || 0;
        const pctProm = obra > 0 ? `${((com / obra) * 100).toFixed(1)}%` : '0.0%';
        const nombreEsc = escapeHtml(m.mecanico);
        return `
          <tr>
            <td class="nowrap-cell">👨‍🔧 <strong>${nombreEsc}</strong></td>
            <td class="num-col">${Number(m.ordenes) || 0}</td>
            <td class="num-col">${formatearMoneda(obra)}</td>
            <td class="num-col" style="color: var(--text-muted);">${pctProm}</td>
            <td class="num-col"><strong style="color: var(--kpi-indigo);">${formatearMoneda(com)}</strong></td>
            <td class="nowrap-cell">
              <div style="display: flex; gap: 5px; justify-content: flex-end;">
                <button type="button" class="btn btn-secondary btn-sm" data-action="com-ver-mecanico" data-mecanico="${nombreEsc}" title="Ver desglose de este mecánico">📋</button>
                <button type="button" class="btn btn-secondary btn-sm" data-action="com-imprimir-mecanico" data-mecanico="${nombreEsc}" title="Imprimir recibo de comisión de ${nombreEsc}">🖨️</button>
                <button type="button" class="btn btn-approve btn-sm" data-action="com-pdf-mecanico" data-mecanico="${nombreEsc}" title="Descargar PDF de comisión de ${nombreEsc}">📄</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');

    contPorMecanico.innerHTML = mecanicosRows
      ? `<table class="data-table"><thead><tr><th>Mecánico</th><th class="num-col">Órd.</th><th class="num-col">M. Obra</th><th class="num-col">% Prom.</th><th class="num-col">Comisión</th><th class="num-col">Recibo</th></tr></thead><tbody>${mecanicosRows}</tbody></table>`
      : '<p style="color: var(--text-muted); font-size: 0.85rem;">Sin órdenes asignadas para el mecánico y periodo seleccionados.</p>';
  }

  // Tabla 2: Desglose Orden por Orden para entregar al mecánico (SIN refacciones)
  const periodoTxt = `${info.desde || 'Inicio'} a ${info.hasta || 'Hoy'}`;
  const totalObra = info.ordenes.reduce((acc, o) => acc + (Number(o.costo_mano_obra) || 0), 0);
  const totalCom = info.ordenes.reduce((acc, o) => acc + (Number(o.comision_monto) || 0), 0);
  const defaultPct = Number(data?.resumen?.comision_default_pct || 0);

  const comResumenEl = document.getElementById('rep-comisiones-resumen');
  if (comResumenEl) {
    comResumenEl.innerText = esIndividual
      ? `💰 Comisión acumulada para ${info.mecanico} (${periodoTxt}): ${formatearMoneda(totalCom)} sobre ${formatearMoneda(totalObra)} de mano de obra (${info.ordenes.length} orden(es); sin refacciones · tasa default taller: ${defaultPct}%).`
      : `💰 Total comisiones acumuladas en el periodo (${periodoTxt}): ${formatearMoneda(totalCom)} sobre ${formatearMoneda(totalObra)} de mano de obra (sin refacciones · tasa default del taller: ${defaultPct}%; editable en ⚙️ Configuración Taller o por orden).`;
  }

  if (tituloDesg) {
    tituloDesg.textContent = esIndividual
      ? `Desglose de Comisión — ${info.mecanico}`
      : 'Desglose de Órdenes para Pago de Comisión (Todos los Mecánicos)';
  }
  if (subDesg) {
    subDesg.textContent = `Periodo: ${periodoTxt} · ${info.ordenes.length} orden(es) · Base Mano de Obra: ${formatearMoneda(totalObra)} · Comisión a pagar: ${formatearMoneda(totalCom)}`;
  }

  if (contDesglose) {
    if (info.ordenes.length === 0) {
      contDesglose.innerHTML =
        '<p style="color: var(--text-muted); font-size: 0.85rem; padding: 8px 0;">No hay órdenes con comisión en este rango de fechas para el filtro seleccionado.</p>';
      return;
    }

    const filas = info.ordenes
      .map(
        (o) => `
        <tr>
          <td class="nowrap-cell">${escapeHtml(o.fecha)}</td>
          <td class="nowrap-cell"><strong>#${Number(o.servicio_id)}</strong></td>
          <td class="nowrap-cell"><span class="badge badge-${normalizarClaseEstado(o.estado)}">${escapeHtml(o.estado)}</span></td>
          ${esIndividual ? '' : `<td class="nowrap-cell">👨‍🔧 ${escapeHtml(o.mecanico_asignado || 'Sin asignar')}</td>`}
          <td>${escapeHtml(o.vehiculo)} <small class="plate-pill">${escapeHtml(o.placas)}</small></td>
          <td>${escapeHtml(o.diagnostico || '')}</td>
          <td class="num-col">${formatearMoneda(o.costo_mano_obra || 0)}</td>
          <td class="num-col" style="color: var(--text-muted);">${Number(o.comision_pct || 0).toFixed(1)}%</td>
          <td class="num-col"><strong style="color: var(--kpi-indigo);">${formatearMoneda(o.comision_monto || 0)}</strong></td>
        </tr>
      `
      )
      .join('');

    const colSpanBase = esIndividual ? 5 : 6;
    contDesglose.innerHTML = `
      <table class="data-table">
        <thead>
          <tr>
            <th>Fecha</th>
            <th>Folio</th>
            <th>Estado</th>
            ${esIndividual ? '' : '<th>Mecánico</th>'}
            <th>Vehículo / Placas</th>
            <th>Trabajo / Motivo</th>
            <th class="num-col">Mano de Obra</th>
            <th class="num-col">% Com.</th>
            <th class="num-col">Comisión</th>
          </tr>
        </thead>
        <tbody>${filas}</tbody>
        <tfoot>
          <tr style="font-weight: 700; background: var(--bg-subtle);">
            <td colspan="${colSpanBase}">TOTAL A PAGAR (${info.ordenes.length} orden(es) · Periodo ${escapeHtml(periodoTxt)})</td>
            <td class="num-col">${formatearMoneda(totalObra)}</td>
            <td class="num-col">${totalObra > 0 ? `${((totalCom / totalObra) * 100).toFixed(1)}%` : '0.0%'}</td>
            <td class="num-col" style="color: var(--kpi-indigo); font-size: 0.96rem;">${formatearMoneda(totalCom)}</td>
          </tr>
        </tfoot>
      </table>
    `;
  }
}

export async function filtrarComisionesPorMecanico() {
  comisionMecanicoFiltro = getValorElemento('rep-com-mecanico', 'todos') || 'todos';
  const filtroGlobal = state.reporteActualGlobal?.filtros?.mecanico || 'todos';
  if (filtroGlobal && filtroGlobal !== 'todos') {
    const globalLabel = filtroGlobal === '__SIN_ASIGNAR__' ? 'Sin asignar' : filtroGlobal;
    if (comisionMecanicoFiltro === 'todos' || comisionMecanicoFiltro.toLowerCase() !== globalLabel.toLowerCase()) {
      setValorElemento('rep-mecanico', 'todos');
      await cargarReporteFinanciero();
      return;
    }
  }
  renderizarSeccionComisionesMecanico();
}

export function seleccionarMecanicoComision(nombre) {
  const sel = document.getElementById('rep-com-mecanico');
  if (sel) {
    const match = Array.from(sel.options).find(
      (opt) => opt.value.toLowerCase() === String(nombre || '').trim().toLowerCase()
    );
    if (match) sel.value = match.value;
  }
  comisionMecanicoFiltro = sel ? sel.value : String(nombre || 'todos');
  renderizarSeccionComisionesMecanico();
  document.getElementById('rep-comisiones-desglose-titulo')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export async function aplicarFechasComisiones() {
  const desde = getValorElemento('rep-com-desde').trim();
  const hasta = getValorElemento('rep-com-hasta').trim();
  if (desde && hasta && desde > hasta) {
    mostrarToast('La fecha "Desde" no puede ser mayor que la fecha "Hasta".', 'warning');
    return;
  }
  setValorElemento('rep-desde', desde);
  setValorElemento('rep-hasta', hasta);
  marcarRangoPersonalizado();
  await cargarReporteFinanciero();
}

export function imprimirComisionMecanico(mecanicoForzado = null) {
  const info = obtenerDatosComisionFiltrados(mecanicoForzado);
  if (!info) {
    mostrarToast('Primero genera un reporte financiero.', 'warning');
    return;
  }
  imprimirReporteComisionesMecanico(info);
}

export async function descargarComisionMecanicoPDF(mecanicoForzado = null) {
  const f = state.reporteActualGlobal?.filtros || {};
  const desdeInput = getValorElemento('rep-com-desde').trim();
  const hastaInput = getValorElemento('rep-com-hasta').trim();
  if ((desdeInput || '') !== (f.desde || '') || (hastaInput || '') !== (f.hasta || '')) {
    if (desdeInput && hastaInput && desdeInput > hastaInput) {
      mostrarToast('La fecha "Desde" no puede ser mayor que la fecha "Hasta".', 'warning');
      return;
    }
    await aplicarFechasComisiones();
  }
  const info = obtenerDatosComisionFiltrados(mecanicoForzado);
  if (!info) {
    mostrarToast('Primero genera un reporte financiero.', 'warning');
    return;
  }
  await descargarReporteComisionesMecanicoPDF(info);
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
        <td class="num-col"><strong>${formatearMoneda(o.total)}</strong>${Number(o.aplicar_iva) === 1 ? `<div style="font-size: 0.7rem; color: var(--text-muted);">IVA ${Number(o.tasa_iva) || 16}%</div>` : ''}</td>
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
    renderizarBarraPaginacion('rep-paginacion-ordenes', {
      paginaActual: state.reporteOrdenesPagina,
      totalPaginas: totalPages,
      totalItems: total,
      inicio: inicioIdx + 1,
      fin: finIdx,
      dataAction: 'rep-pagina',
      etiqueta: 'órdenes'
    });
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
    'Descuento',
    'IVA',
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
        (Number(o.descuento) || 0).toFixed(2),
        (Number(o.monto_iva) || 0).toFixed(2),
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
  const archivoCsv = `Reporte_Taller_${f.desde || 'todo'}_a_${f.hasta || 'hoy'}.csv`;
  link.download = archivoCsv;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  mostrarToast(`Archivo CSV "${archivoCsv}" descargado correctamente.`, 'success', 3000);
}
