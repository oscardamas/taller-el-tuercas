import { state } from './state.js';
import { fetchSeguro } from './api.js';
import {
  obtenerFechaLocalISO,
  formatearMoneda,
  getValorElemento,
  setValorElemento,
  leerJsonSeguro,
  escapeHtml,
  escapeCSV,
  debounce
} from './utils.js';
import { cerrarModales, confirmarAccion, mostrarToast, renderizarBarraPaginacion } from './ui.js';

let gastosReqSeq = 0;
const GASTOS_POR_PAGINA = 20;

function esAdmin() {
  return state.rolUsuario === 'admin';
}

function actualizarChipsRangoGastos(rango) {
  document.querySelectorAll('#gastos-chips-rango .btn-chip').forEach(btn => {
    btn.classList.toggle('active', Boolean(rango) && btn.dataset.rango === rango);
  });
}

export function marcarRangoGastosPersonalizado() {
  state.gastosRangoActivo = 'personalizado';
  actualizarChipsRangoGastos(null);
}

export function aplicarRangoGastos(tipo) {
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

  state.gastosRangoActivo = tipo;
  actualizarChipsRangoGastos(tipo);
  setValorElemento('gasto-filtro-desde', desde);
  setValorElemento('gasto-filtro-hasta', hasta);
  cargarGastos();
}

export async function cargarReferenciasGastos() {
  try {
    const res = await fetchSeguro('/api/gastos/referencias');
    if (!res.ok) return;
    const data = await leerJsonSeguro(res);
    state.gastosReferenciasGlobal = {
      ordenes: Array.isArray(data.ordenes) ? data.ordenes : [],
      vehiculos: Array.isArray(data.vehiculos) ? data.vehiculos : []
    };
    poblarSelectoresReferenciasGasto();
  } catch (err) {
    console.error('Error cargando referencias de gastos:', err);
  }
}

function poblarSelectoresReferenciasGasto() {
  const selOrden = document.getElementById('gasto-servicio-id');
  const selVeh = document.getElementById('gasto-vehiculo-id');

  if (selOrden) {
    const valPrev = selOrden.value;
    const opts = state.gastosReferenciasGlobal.ordenes
      .map(o => {
        const diagCorto = String(o.diagnostico || '').slice(0, 42);
        return `<option value="${Number(o.servicio_id)}" data-vehiculo-id="${Number(o.vehiculo_id)}">#${Number(o.servicio_id)} · ${escapeHtml(o.placas)} · ${escapeHtml(o.marca)} ${escapeHtml(o.modelo)} (${escapeHtml(o.estado)}) — ${escapeHtml(diagCorto)}</option>`;
      })
      .join('');
    selOrden.innerHTML = `<option value="">-- Sin orden (gasto general o solo vehículo) --</option>${opts}`;
    if (valPrev) selOrden.value = valPrev;
  }

  if (selVeh) {
    const valPrev = selVeh.value;
    const opts = state.gastosReferenciasGlobal.vehiculos
      .map(
        v =>
          `<option value="${Number(v.vehiculo_id)}">${escapeHtml(v.placas)} · ${escapeHtml(v.marca)} ${escapeHtml(v.modelo)} (${Number(v.anio)}) — ${escapeHtml(v.cliente_nombre)}</option>`
      )
      .join('');
    selVeh.innerHTML = `<option value="">-- Sin vehículo específico (gasto general) --</option>${opts}`;
    if (valPrev) selVeh.value = valPrev;
  }
}

export function sincronizarVehiculoDesdeOrdenGasto() {
  const selOrden = document.getElementById('gasto-servicio-id');
  const selVeh = document.getElementById('gasto-vehiculo-id');
  if (!selOrden || !selVeh) return;
  const opt = selOrden.selectedOptions?.[0];
  const vehId = opt?.dataset?.vehiculoId || '';
  if (vehId) {
    selVeh.value = vehId;
  }
}

export async function cargarGastos() {
  const seq = ++gastosReqSeq;
  const tablaCont = document.getElementById('gastos-tabla-contenedor');
  const params = new URLSearchParams();

  const desde = getValorElemento('gasto-filtro-desde');
  const hasta = getValorElemento('gasto-filtro-hasta');
  const categoria = getValorElemento('gasto-filtro-categoria', 'todas');
  const metodo = getValorElemento('gasto-filtro-metodo', 'todos');
  const tipo = getValorElemento('gasto-filtro-tipo', 'todos');
  const q = getValorElemento('gasto-filtro-buscar').trim();

  if (desde) params.set('desde', desde);
  if (hasta) params.set('hasta', hasta);
  if (categoria && categoria !== 'todas') params.set('categoria', categoria);
  if (metodo && metodo !== 'todos') params.set('metodo', metodo);
  if (tipo && tipo !== 'todos') params.set('tipo', tipo);
  if (q) params.set('q', q);

  try {
    const res = await fetchSeguro(`/api/gastos?${params.toString()}`);
    const data = await leerJsonSeguro(res);
    if (seq !== gastosReqSeq) return;
    if (!res.ok) {
      mostrarToast(data.error || 'No se pudieron cargar los gastos.', 'error');
      return;
    }

    state.gastosGlobal = Array.isArray(data.items) ? data.items : [];
    state.gastosResumenGlobal = data.resumen || null;
    state.gastosPagina = 1;
    renderizarVistaGastos(data.resumen || {}, Array.isArray(data.por_categoria) ? data.por_categoria : []);
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error cargando gastos:', err);
      if (tablaCont) {
        tablaCont.innerHTML = '<p style="color: var(--text-muted); padding: 10px 0;">Error al cargar los gastos del taller.</p>';
      }
    }
  }
}

export const cargarGastosDebounced = debounce(() => {
  cargarGastos();
}, 260);

function renderizarVistaGastos(resumen, porCategoria) {
  const kpisEl = document.getElementById('gastos-kpis');
  const catEl = document.getElementById('gastos-por-categoria');
  const tablaCont = document.getElementById('gastos-tabla-contenedor');
  const admin = esAdmin();

  if (kpisEl) {
    const total = Number(resumen.total_gastado) || 0;
    const cant = Number(resumen.cantidad) || 0;
    const prom = Number(resumen.ticket_promedio) || 0;
    const totVinc = Number(resumen.total_vinculados) || 0;
    const cantVinc = Number(resumen.cantidad_vinculados) || 0;
    const totGen = Number(resumen.total_generales) || 0;
    const cantGen = Number(resumen.cantidad_generales) || 0;

    kpisEl.innerHTML = `
      <div class="kpi-card" style="border-top-color: #ef4444;">
        <div class="kpi-label">Total Gastado</div>
        <div class="kpi-value" style="color: var(--kpi-red);">${formatearMoneda(total)}</div>
        <div class="kpi-sub">${cant} registro(s) en el periodo</div>
      </div>
      <div class="kpi-card" style="border-top-color: #f59e0b;">
        <div class="kpi-label">Gasto Promedio</div>
        <div class="kpi-value">${formatearMoneda(prom)}</div>
        <div class="kpi-sub">Promedio por movimiento</div>
      </div>
      <div class="kpi-card" style="border-top-color: #3b82f6;">
        <div class="kpi-label">Vinculados a Orden / Auto</div>
        <div class="kpi-value">${formatearMoneda(totVinc)}</div>
        <div class="kpi-sub">${cantVinc} gasto(s) directos</div>
      </div>
      <div class="kpi-card" style="border-top-color: #8b5cf6;">
        <div class="kpi-label">Gastos Generales Taller</div>
        <div class="kpi-value">${formatearMoneda(totGen)}</div>
        <div class="kpi-sub">${cantGen} gasto(s) operativos</div>
      </div>
    `;
  }

  if (catEl) {
    if (!porCategoria || porCategoria.length === 0) {
      catEl.classList.add('hidden');
      catEl.innerHTML = '';
    } else {
      catEl.classList.remove('hidden');
      const totalBase = Number(resumen.total_gastado) || 1;
      catEl.innerHTML = `
        <div class="gastos-cat-strip">
          ${porCategoria
            .map(c => {
              const pct = Math.round(((Number(c.total) || 0) / totalBase) * 100);
              return `
                <div class="gasto-cat-chip">
                  <span class="gasto-cat-name">${escapeHtml(c.categoria)}</span>
                  <strong>${formatearMoneda(c.total)}</strong>
                  <span class="gasto-cat-meta">${c.cantidad} · ${pct}%</span>
                </div>
              `;
            })
            .join('')}
        </div>
      `;
    }
  }

  if (!tablaCont) return;
  renderizarTablaGastos();
}

function renderizarTablaGastos() {
  const tablaCont = document.getElementById('gastos-tabla-contenedor');
  if (!tablaCont) return;
  const admin = esAdmin();

  if (!state.gastosGlobal || state.gastosGlobal.length === 0) {
    renderizarBarraPaginacion('gastos-paginacion', { totalItems: 0 });
    tablaCont.innerHTML =
      '<p style="color: var(--text-muted); font-size: 0.9rem; padding: 14px 0;">No hay gastos registrados con los filtros seleccionados. Haz clic en <strong>"+ Registrar Gasto"</strong> para agregar el primero.</p>';
    return;
  }

  const totalPaginas = Math.max(1, Math.ceil(state.gastosGlobal.length / GASTOS_POR_PAGINA));
  const pag = Math.max(1, Math.min(state.gastosPagina || 1, totalPaginas));
  state.gastosPagina = pag;
  const inicioIdx = (pag - 1) * GASTOS_POR_PAGINA;
  const paginaItems = state.gastosGlobal.slice(inicioIdx, inicioIdx + GASTOS_POR_PAGINA);

  const filas = paginaItems
    .map(g => {
      const ordenTag = g.servicio_id
        ? `<span class="badge badge-En-Proceso">Orden #${Number(g.servicio_id)}</span>`
        : '';

      let autoTag = '';
      if (g.vehiculo_placas) {
        const autoTxt = `${escapeHtml(g.vehiculo_placas)} · ${escapeHtml(g.vehiculo_marca || '')} ${escapeHtml(g.vehiculo_modelo || '')}`;
        autoTag =
          g.cliente_id && g.vehiculo_id
            ? `<button type="button" class="veh-chip-btn" style="margin-top: 4px;" data-action="ir-historial-vehiculo" data-cliente-id="${Number(g.cliente_id)}" data-vehiculo-id="${Number(g.vehiculo_id)}">🚘 ${autoTxt}</button>`
            : `<span class="plate-pill" style="margin-top: 4px;">${autoTxt}</span>`;
      } else if (g.vehiculo_referencia) {
        autoTag = `<span class="mechanic-pill" style="margin-top: 4px;">🚘 ${escapeHtml(g.vehiculo_referencia)}</span>`;
      }

      const vinculacionHtml =
        ordenTag || autoTag
          ? `<div style="display: flex; flex-direction: column; align-items: flex-start; gap: 3px;">${ordenTag}${autoTag}</div>`
          : '<span class="badge badge-Entregado">Gasto General</span>';

      const provHtml = [
        g.proveedor ? `<strong>${escapeHtml(g.proveedor)}</strong>` : '',
        g.comprobante ? `<span style="color: var(--text-muted); font-size: 0.76rem;">Ref: ${escapeHtml(g.comprobante)}</span>` : ''
      ]
        .filter(Boolean)
        .join('<br>');

      const respHtml = [
        g.responsable ? `<span>${escapeHtml(g.responsable)}</span>` : '',
        g.registrado_por ? `<span style="color: var(--text-muted); font-size: 0.74rem;">Reg: ${escapeHtml(g.registrado_por)}</span>` : ''
      ]
        .filter(Boolean)
        .join('<br>');

      const accionesHtml = admin
        ? `<div style="display: flex; gap: 5px; justify-content: flex-end;">
             <button type="button" class="btn btn-secondary btn-sm" data-action="editar-gasto" data-gasto-id="${Number(g.id)}" title="Editar gasto">Editar</button>
             <button type="button" class="btn btn-danger btn-sm" data-action="eliminar-gasto" data-gasto-id="${Number(g.id)}" title="Eliminar gasto">✕</button>
           </div>`
        : '<span style="color: var(--text-muted); font-size: 0.75rem;">Solo Admin</span>';

      return `
        <tr>
          <td class="nowrap-cell">${escapeHtml(g.fecha)}</td>
          <td><span class="badge badge-warning">${escapeHtml(g.categoria)}</span></td>
          <td style="min-width: 240px;">
            <div style="font-weight: 600; color: var(--text-strong);">${escapeHtml(g.concepto)}</div>
            <div style="font-size: 0.78rem; color: var(--text-muted); margin-top: 2px; line-height: 1.35;">${escapeHtml(g.motivo)}</div>
          </td>
          <td>${vinculacionHtml}</td>
          <td>${provHtml || '<span style="color: var(--text-muted);">—</span>'}</td>
          <td class="nowrap-cell">${escapeHtml(g.metodo_pago || 'Efectivo')}</td>
          <td>${respHtml || '<span style="color: var(--text-muted);">—</span>'}</td>
          <td class="num-col" style="font-weight: 700; color: var(--kpi-red);">${formatearMoneda(g.monto)}</td>
          <td class="nowrap-cell">${accionesHtml}</td>
        </tr>
      `;
    })
    .join('');

  tablaCont.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>Fecha</th>
          <th>Categoría</th>
          <th>Concepto y Motivo</th>
          <th>Orden / Vehículo</th>
          <th>Proveedor / Folio</th>
          <th>Método</th>
          <th>Responsable</th>
          <th class="num-col">Monto</th>
          <th class="num-col">Acciones</th>
        </tr>
      </thead>
      <tbody>${filas}</tbody>
    </table>
  `;

  renderizarBarraPaginacion('gastos-paginacion', {
    paginaActual: pag,
    totalPaginas,
    totalItems: state.gastosGlobal.length,
    inicio: inicioIdx + 1,
    fin: Math.min(state.gastosGlobal.length, inicioIdx + paginaItems.length),
    dataAction: 'gastos-pagina',
    etiqueta: 'gastos'
  });
}

export function cambiarPaginaGastos(nuevaPagina) {
  state.gastosPagina = Math.max(1, parseInt(nuevaPagina, 10) || 1);
  renderizarTablaGastos();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

export async function abrirModalGasto(gasto = null) {
  await cargarReferenciasGastos();
  document.getElementById('form-gasto')?.reset();

  if (gasto) {
    document.getElementById('modal-gasto-titulo').innerText = `Editar Gasto #${Number(gasto.id)}`;
    setValorElemento('gasto-id', gasto.id);
    setValorElemento('gasto-fecha', gasto.fecha || obtenerFechaLocalISO());
    setValorElemento('gasto-categoria', gasto.categoria || 'Administrativo y Otros');
    setValorElemento('gasto-monto', gasto.monto ?? '');
    setValorElemento('gasto-metodo', gasto.metodo_pago || 'Efectivo');
    setValorElemento('gasto-concepto', gasto.concepto || '');
    setValorElemento('gasto-motivo', gasto.motivo || '');
    setValorElemento('gasto-proveedor', gasto.proveedor || '');
    setValorElemento('gasto-comprobante', gasto.comprobante || '');
    setValorElemento('gasto-servicio-id', gasto.servicio_id || '');
    setValorElemento('gasto-vehiculo-id', gasto.vehiculo_id || '');
    setValorElemento('gasto-vehiculo-ref', gasto.vehiculo_referencia || '');
    setValorElemento('gasto-responsable', gasto.responsable || '');
  } else {
    document.getElementById('modal-gasto-titulo').innerText = 'Registrar Gasto del Taller';
    setValorElemento('gasto-id', '');
    setValorElemento('gasto-fecha', obtenerFechaLocalISO());
    setValorElemento('gasto-categoria', 'Refacciones Externas');
    setValorElemento('gasto-metodo', 'Efectivo');
    setValorElemento('gasto-responsable', state.usuarioActual || '');
  }

  document.getElementById('modal-gasto')?.classList.remove('hidden');
  setTimeout(() => document.getElementById('gasto-concepto')?.focus(), 50);
}

export function editarGastoPorId(gastoId) {
  if (!esAdmin()) {
    mostrarToast('Solo los administradores pueden editar gastos.', 'warning');
    return;
  }
  const found = state.gastosGlobal.find(g => Number(g.id) === Number(gastoId));
  if (found) abrirModalGasto(found);
}

export async function guardarGasto(e) {
  e.preventDefault();
  const id = getValorElemento('gasto-id');
  const btn = document.getElementById('btn-guardar-gasto');

  const payload = {
    fecha: getValorElemento('gasto-fecha') || obtenerFechaLocalISO(),
    categoria: getValorElemento('gasto-categoria'),
    monto: parseFloat(getValorElemento('gasto-monto')) || 0,
    metodo_pago: getValorElemento('gasto-metodo', 'Efectivo'),
    concepto: getValorElemento('gasto-concepto').trim(),
    motivo: getValorElemento('gasto-motivo').trim(),
    proveedor: getValorElemento('gasto-proveedor').trim(),
    comprobante: getValorElemento('gasto-comprobante').trim(),
    servicio_id: getValorElemento('gasto-servicio-id') || null,
    vehiculo_id: getValorElemento('gasto-vehiculo-id') || null,
    vehiculo_referencia: getValorElemento('gasto-vehiculo-ref').trim(),
    responsable: getValorElemento('gasto-responsable').trim()
  };

  if (!payload.concepto) {
    mostrarToast('Escribe el concepto del gasto.', 'warning');
    return;
  }
  if (!payload.motivo) {
    mostrarToast('Explica el motivo por el cual sucedió el gasto.', 'warning');
    return;
  }
  if (payload.monto <= 0) {
    mostrarToast('El monto debe ser mayor a $0.00.', 'warning');
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.innerText = 'Guardando...';
  }

  try {
    const res = await fetchSeguro(id ? `/api/gastos/${Number(id)}` : '/api/gastos', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload)
    });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      cerrarModales();
      mostrarToast(data.message || 'Gasto guardado correctamente.', 'success');
      await cargarGastos();
    } else {
      mostrarToast(data.error || 'No se pudo guardar el gasto.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error guardando gasto:', err);
      mostrarToast('Error de conexión al guardar el gasto.', 'error');
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerText = 'Guardar Gasto';
    }
  }
}

export async function eliminarGastoPorId(gastoId) {
  if (!esAdmin()) return;
  const g = state.gastosGlobal.find(x => Number(x.id) === Number(gastoId));
  const ok = await confirmarAccion({
    titulo: 'Eliminar gasto',
    mensaje: `¿Seguro que deseas eliminar el gasto "${g?.concepto || '#' + gastoId}" (${formatearMoneda(g?.monto || 0)})?`,
    textoConfirmar: 'Sí, eliminar',
    peligroso: true
  });
  if (!ok) return;

  try {
    const res = await fetchSeguro(`/api/gastos/${Number(gastoId)}`, { method: 'DELETE' });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      mostrarToast(data.message || 'Gasto eliminado.', 'success');
      await cargarGastos();
    } else {
      mostrarToast(data.error || 'No se pudo eliminar el gasto.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error eliminando gasto:', err);
      mostrarToast('Error de conexión al eliminar el gasto.', 'error');
    }
  }
}

export function exportarGastosCSV() {
  if (!state.gastosGlobal || state.gastosGlobal.length === 0) {
    mostrarToast('No hay gastos en pantalla para exportar.', 'warning');
    return;
  }

  const encabezados = [
    'ID',
    'Fecha',
    'Categoria',
    'Concepto',
    'Motivo',
    'Monto',
    'Metodo Pago',
    'Proveedor',
    'Comprobante',
    'Orden',
    'Vehiculo',
    'Responsable',
    'Registrado Por'
  ];

  const lineas = [encabezados.map(escapeCSV).join(',')];
  state.gastosGlobal.forEach(g => {
    const vehTxt = g.vehiculo_placas
      ? `${g.vehiculo_placas} ${g.vehiculo_marca || ''} ${g.vehiculo_modelo || ''}`.trim()
      : g.vehiculo_referencia || '';
    lineas.push(
      [
        g.id,
        g.fecha,
        g.categoria,
        g.concepto,
        g.motivo,
        Number(g.monto || 0).toFixed(2),
        g.metodo_pago || 'Efectivo',
        g.proveedor || '',
        g.comprobante || '',
        g.servicio_id ? `#${g.servicio_id}` : '',
        vehTxt,
        g.responsable || '',
        g.registrado_por || ''
      ]
        .map(escapeCSV)
        .join(',')
    );
  });

  const blob = new Blob(['\uFEFF' + lineas.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Gastos_Taller_${obtenerFechaLocalISO()}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
