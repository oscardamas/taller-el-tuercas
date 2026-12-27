import { state } from './state.js';
import { fetchSeguro } from './api.js';
import {
  leerJsonSeguro,
  formatearMoneda,
  getValorElemento,
  setValorElemento,
  escapeHtml
} from './utils.js';
import { cerrarModales, confirmarAccion, mostrarToast, renderizarBarraPaginacion } from './ui.js';

const INVENTARIO_POR_PAGINA = 20;

let onRefaccionesActualizadasCb = null;

export function registrarOnRefaccionesActualizadas(fn) {
  onRefaccionesActualizadasCb = fn;
}

function esAdmin() {
  return state.rolUsuario === 'admin';
}

export async function cargarInventario(renderizar = false) {
  try {
    const res = await fetchSeguro('/api/inventario');
    if (!res.ok) return;
    const data = await leerJsonSeguro(res);
    state.inventarioGlobal = Array.isArray(data) ? data : [];

    const bajos = state.inventarioGlobal.filter(
      p => Number(p.cantidad) <= Number(p.stock_minimo || 0)
    ).length;
    const tileBadge = document.getElementById('tile-contador-stock-bajo');
    if (tileBadge) {
      tileBadge.innerText = bajos;
      tileBadge.classList.toggle('hidden', bajos === 0);
    }
    const navBadge = document.getElementById('nav-contador-stock-bajo');
    if (navBadge) {
      navBadge.innerText = bajos;
      navBadge.classList.toggle('hidden', bajos === 0);
    }
    const dashStockEl = document.getElementById('dash-kpi-stock');
    if (dashStockEl) dashStockEl.innerText = bajos;

    poblarSelectorInventarioOrden();

    if (renderizar || state.vistaActual === 'vista-inventario') {
      renderizarVistaInventario();
    }
  } catch (err) {
    console.error('Error cargando inventario:', err);
  }
}

export function renderizarVistaInventario() {
  const admin = esAdmin();
  document.getElementById('btn-nuevo-producto-inv')?.classList.toggle('hidden', !admin);
  document.getElementById('inv-nota-solo-lectura')?.classList.toggle('hidden', admin);

  const kpisEl = document.getElementById('inv-kpis');
  if (kpisEl) {
    const totalProductos = state.inventarioGlobal.length;
    const totalUnidades = state.inventarioGlobal.reduce((acc, p) => acc + (Number(p.cantidad) || 0), 0);
    const valorTotal = state.inventarioGlobal.reduce(
      (acc, p) => acc + (Number(p.precio) || 0) * (Number(p.cantidad) || 0),
      0
    );
    const stockBajo = state.inventarioGlobal.filter(
      p => Number(p.cantidad) > 0 && Number(p.cantidad) <= Number(p.stock_minimo || 0)
    ).length;
    const agotados = state.inventarioGlobal.filter(p => Number(p.cantidad) <= 0).length;

    kpisEl.innerHTML = `
      <div class="kpi-card" style="border-top-color: #14b8a6;">
        <div class="kpi-label">Productos Registrados</div>
        <div class="kpi-value">${totalProductos}</div>
        <div class="kpi-sub">En catálogo del taller</div>
      </div>
      <div class="kpi-card" style="border-top-color: #3b82f6;">
        <div class="kpi-label">Unidades en Stock</div>
        <div class="kpi-value">${totalUnidades.toLocaleString('es-MX')}</div>
        <div class="kpi-sub">Piezas disponibles</div>
      </div>
      <div class="kpi-card" style="border-top-color: #10b981;">
        <div class="kpi-label">Valor del Inventario</div>
        <div class="kpi-value" style="color: var(--kpi-green);">${formatearMoneda(valorTotal)}</div>
        <div class="kpi-sub">Precio × Existencias</div>
      </div>
      <div class="kpi-card" style="border-top-color: ${agotados > 0 ? '#ef4444' : '#f59e0b'};">
        <div class="kpi-label">Alertas de Stock</div>
        <div class="kpi-value" style="color: ${agotados > 0 ? 'var(--kpi-red)' : 'var(--kpi-amber)'};">${stockBajo + agotados}</div>
        <div class="kpi-sub">${agotados} agotado(s) · ${stockBajo} bajo mínimo</div>
      </div>
    `;
  }
  renderizarTablaInventario();
}

export function renderizarTablaInventario() {
  const cont = document.getElementById('inv-tabla-contenedor');
  if (!cont) return;

  const admin = esAdmin();
  const termino = getValorElemento('inv-buscar').trim().toLowerCase();
  const filtroStock = getValorElemento('inv-filtro-stock', 'todos');

  const filtrados = state.inventarioGlobal.filter(p => {
    const qty = Number(p.cantidad) || 0;
    const min = Number(p.stock_minimo) || 0;
    if (filtroStock === 'agotado' && qty > 0) return false;
    if (filtroStock === 'bajo' && !(qty > 0 && qty <= min)) return false;
    if (filtroStock === 'disponible' && qty <= min) return false;

    if (termino) {
      const texto = `${p.codigo || ''} ${p.nombre || ''} ${p.categoria || ''}`.toLowerCase();
      if (!texto.includes(termino)) return false;
    }
    return true;
  });

  if (filtrados.length === 0) {
    renderizarBarraPaginacion('inv-paginacion', { totalItems: 0 });
    cont.innerHTML =
      state.inventarioGlobal.length === 0
        ? `<p style="color: var(--text-muted); font-size: 0.9rem; padding: 12px 0;">Aún no hay productos en el inventario.${admin ? ' Haz clic en <strong>"➕ Nuevo Producto"</strong> para agregar el primero.' : ''}</p>`
        : '<p style="color: var(--text-muted); font-size: 0.9rem; padding: 12px 0;">No se encontraron productos con ese criterio de búsqueda.</p>';
    return;
  }

  const totalPaginas = Math.max(1, Math.ceil(filtrados.length / INVENTARIO_POR_PAGINA));
  const pag = Math.max(1, Math.min(state.invPagina || 1, totalPaginas));
  state.invPagina = pag;
  const inicioIdx = (pag - 1) * INVENTARIO_POR_PAGINA;
  const paginaItems = filtrados.slice(inicioIdx, inicioIdx + INVENTARIO_POR_PAGINA);

  const rowsHtml = paginaItems
    .map(p => {
      const qty = Number(p.cantidad) || 0;
      const min = Number(p.stock_minimo) || 0;
      const precio = Number(p.precio) || 0;
      const valorLinea = qty * precio;

      let badgeStock = `<span class="badge badge-Completado">${qty} disp.</span>`;
      if (qty <= 0) {
        badgeStock = '<span class="badge badge-danger">0 · Agotado</span>';
      } else if (qty <= min) {
        badgeStock = `<span class="badge badge-warning">${qty} · Bajo</span>`;
      }

      const celdaStock = admin
        ? `<div class="stock-adjust-group">
             <button type="button" class="btn-stock-step js-inv-step" data-inv-id="${Number(p.id)}" data-delta="-1" title="Restar 1" ${qty <= 0 ? 'disabled' : ''}>−</button>
             ${badgeStock}
             <button type="button" class="btn-stock-step js-inv-step" data-inv-id="${Number(p.id)}" data-delta="1" title="Sumar 1">+</button>
           </div>`
        : badgeStock;

      const celdaAcciones = admin
        ? `<td class="nowrap-cell">
             <div style="display: flex; gap: 6px;">
               <button type="button" class="btn btn-secondary btn-sm js-inv-edit" data-inv-id="${Number(p.id)}">✏️ Editar</button>
               <button type="button" class="btn btn-danger btn-sm js-inv-del" data-inv-id="${Number(p.id)}" title="Eliminar producto">🗑️</button>
             </div>
           </td>`
        : '';

      return `
        <tr>
          <td class="nowrap-cell">${p.codigo ? `<span class="plate-pill">${escapeHtml(p.codigo)}</span>` : '<span style="color: var(--text-muted);">—</span>'}</td>
          <td><strong>${escapeHtml(p.nombre)}</strong></td>
          <td class="nowrap-cell"><span style="font-size: 0.82rem; color: var(--text-muted);">${escapeHtml(p.categoria || 'General')}</span></td>
          <td class="num-col">${formatearMoneda(precio)}</td>
          <td class="nowrap-cell">${celdaStock}</td>
          <td class="num-col"><strong>${formatearMoneda(valorLinea)}</strong></td>
          ${celdaAcciones}
        </tr>
      `;
    })
    .join('');

  cont.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>Código</th>
          <th>Producto</th>
          <th>Categoría</th>
          <th class="num-col">Precio Unit.</th>
          <th>Stock</th>
          <th class="num-col">Valor Total</th>
          ${admin ? '<th>Acciones</th>' : ''}
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  `;

  renderizarBarraPaginacion('inv-paginacion', {
    paginaActual: pag,
    totalPaginas,
    totalItems: filtrados.length,
    inicio: inicioIdx + 1,
    fin: Math.min(filtrados.length, inicioIdx + paginaItems.length),
    dataAction: 'inv-pagina',
    etiqueta: 'productos'
  });
}

export function cambiarPaginaInventario(nuevaPagina) {
  state.invPagina = Math.max(1, parseInt(nuevaPagina, 10) || 1);
  renderizarTablaInventario();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

export function abrirModalProductoInventario(producto = null) {
  if (!esAdmin()) {
    mostrarToast('Solo los administradores pueden modificar el inventario.', 'warning');
    return;
  }

  const form = document.getElementById('form-producto-inventario');
  if (form) form.reset();

  if (producto) {
    document.getElementById('modal-inv-titulo').innerText = '✏️ Editar Producto de Inventario';
    setValorElemento('inv-id', producto.id);
    setValorElemento('inv-nombre', producto.nombre || '');
    setValorElemento('inv-codigo', producto.codigo || '');
    setValorElemento('inv-categoria', producto.categoria || 'General');
    setValorElemento('inv-precio', Number(producto.precio) || 0);
    setValorElemento('inv-cantidad', Number(producto.cantidad) || 0);
    setValorElemento('inv-stock-minimo', producto.stock_minimo !== undefined ? Number(producto.stock_minimo) : 3);
  } else {
    document.getElementById('modal-inv-titulo').innerText = '📦 Nuevo Producto de Inventario';
    setValorElemento('inv-id', '');
    setValorElemento('inv-categoria', 'General');
    setValorElemento('inv-stock-minimo', 3);
  }

  document.getElementById('modal-producto-inventario')?.classList.remove('hidden');
  setTimeout(() => document.getElementById('inv-nombre')?.focus(), 50);
}

export function editarProductoInventarioPorId(id) {
  const prod = state.inventarioGlobal.find(p => Number(p.id) === Number(id));
  if (prod) abrirModalProductoInventario(prod);
}

export async function guardarProductoInventario(e) {
  e.preventDefault();
  const btnGuardar = document.getElementById('btn-guardar-producto-inv');
  const prodId = getValorElemento('inv-id').trim();
  const stockMinRaw = parseInt(getValorElemento('inv-stock-minimo'), 10);
  const payload = {
    nombre: getValorElemento('inv-nombre').trim(),
    codigo: getValorElemento('inv-codigo').trim(),
    categoria: getValorElemento('inv-categoria').trim() || 'General',
    precio: Math.max(0, parseFloat(getValorElemento('inv-precio')) || 0),
    cantidad: Math.max(0, parseInt(getValorElemento('inv-cantidad'), 10) || 0),
    stock_minimo: Number.isNaN(stockMinRaw) ? 3 : Math.max(0, stockMinRaw)
  };

  if (!payload.nombre) {
    mostrarToast('El nombre del producto es obligatorio.', 'warning');
    return;
  }

  if (btnGuardar) {
    btnGuardar.disabled = true;
    btnGuardar.innerText = 'Guardando...';
  }

  try {
    const method = prodId ? 'PUT' : 'POST';
    const url = prodId ? `/api/inventario/${Number(prodId)}` : '/api/inventario';
    const res = await fetchSeguro(url, { method, body: JSON.stringify(payload) });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      cerrarModales();
      await cargarInventario(true);
      mostrarToast(data.message || 'Producto guardado.', 'success');
    } else {
      mostrarToast(data.error || 'No se pudo guardar el producto.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error guardando producto:', err);
      mostrarToast('Error de conexión al guardar el producto.', 'error');
    }
  } finally {
    if (btnGuardar) {
      btnGuardar.disabled = false;
      btnGuardar.innerText = '💾 Guardar Producto';
    }
  }
}

// Usa endpoint atómico PATCH /api/inventario/:id/stock para evitar condiciones de carrera en clics rápidos
export async function ajustarCantidadRapidaInventario(id, delta) {
  if (!esAdmin()) return;
  const prod = state.inventarioGlobal.find(p => Number(p.id) === Number(id));
  if (!prod) return;
  if (Number(delta) < 0 && Number(prod.cantidad) <= 0) return;

  try {
    const res = await fetchSeguro(`/api/inventario/${Number(id)}/stock`, {
      method: 'PATCH',
      body: JSON.stringify({ delta: Number(delta) })
    });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      await cargarInventario(true);
    } else {
      mostrarToast(data.error || 'No se pudo ajustar el stock.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error ajustando stock rápido:', err);
      mostrarToast('Error de conexión al ajustar stock.', 'error');
    }
  }
}

export async function eliminarProductoInventario(id) {
  if (!esAdmin()) return;
  const prod = state.inventarioGlobal.find(p => Number(p.id) === Number(id));
  const nombre = prod ? prod.nombre : `#${id}`;

  const confirmado = await confirmarAccion({
    titulo: 'Eliminar producto de inventario',
    mensaje: `¿Seguro que deseas eliminar "${nombre}" del catálogo de inventario? Las órdenes históricas conservarán su texto y costo.`,
    textoConfirmar: 'Sí, eliminar',
    peligroso: true
  });
  if (!confirmado) return;

  try {
    const res = await fetchSeguro(`/api/inventario/${Number(id)}`, { method: 'DELETE' });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      await cargarInventario(true);
      mostrarToast(data.message || 'Producto eliminado.', 'success');
    } else {
      mostrarToast(data.error || 'No se pudo eliminar el producto.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error eliminando producto:', err);
      mostrarToast('Error de conexión al eliminar el producto.', 'error');
    }
  }
}

export function poblarSelectorInventarioOrden() {
  const select = document.getElementById('ref-inv-producto');
  if (!select) return;

  const valorPrevio = select.value;
  const opciones = state.inventarioGlobal
    .map(p => {
      const stockBD = Number(p.cantidad) || 0;
      const reservadoPorEstaOrden = state.servicioEditandoStockOriginal.get(Number(p.id)) || 0;
      const stockEfectivo = stockBD + reservadoPorEstaOrden;
      const skuTxt = p.codigo ? `[${p.codigo}] ` : '';
      let stockTxt = '';
      if (reservadoPorEstaOrden > 0) {
        stockTxt = `Almacén: ${stockBD} · En orden: ${reservadoPorEstaOrden} · Máx: ${stockEfectivo}`;
      } else {
        stockTxt = stockBD > 0 ? `Stock: ${stockBD} disp.` : 'AGOTADO';
      }
      return `<option value="${Number(p.id)}" ${stockEfectivo <= 0 ? 'disabled' : ''}>${escapeHtml(skuTxt + p.nombre)} — ${formatearMoneda(p.precio)} (${stockTxt})</option>`;
    })
    .join('');

  select.innerHTML = `<option value="">-- Selecciona un producto del inventario --</option>${opciones}`;
  if (valorPrevio) select.value = valorPrevio;
  actualizarLimiteCantidadInventario();
}

export function actualizarLimiteCantidadInventario() {
  const selectEl = document.getElementById('ref-inv-producto');
  const cantEl = document.getElementById('ref-inv-cantidad');
  const infoEl = document.getElementById('ref-inv-disponible-info');
  if (!selectEl || !cantEl) return;

  const prodId = parseInt(selectEl.value, 10);
  if (Number.isNaN(prodId) || prodId <= 0) {
    cantEl.removeAttribute('max');
    if (infoEl) infoEl.textContent = '';
    return;
  }

  const prod = state.inventarioGlobal.find(p => Number(p.id) === prodId);
  if (!prod) {
    cantEl.removeAttribute('max');
    if (infoEl) infoEl.textContent = '';
    return;
  }

  const stockBD = Number(prod.cantidad) || 0;
  const reservadoPorEstaOrden = state.servicioEditandoStockOriginal.get(prodId) || 0;
  const stockDisponible = stockBD + reservadoPorEstaOrden;
  const yaEnOrden = (Array.isArray(state.refaccionesTemporales) ? state.refaccionesTemporales : [])
    .filter(r => Number(r.producto_id) === prodId)
    .reduce((acc, r) => acc + Math.max(1, parseInt(r.cantidad, 10) || 1), 0);
  const restante = Math.max(0, stockDisponible - yaEnOrden);

  cantEl.max = String(Math.max(1, restante));
  const actualVal = parseInt(cantEl.value, 10) || 1;
  if (restante > 0 && actualVal > restante) {
    cantEl.value = String(restante);
  }

  if (infoEl) {
    if (restante <= 0) {
      infoEl.textContent = `⚠️ Sin existencias adicionales disponibles para "${prod.nombre}" (Almacén: ${stockBD}${reservadoPorEstaOrden > 0 ? `, ya apartado en esta orden: ${reservadoPorEstaOrden}` : ''}, en lista: ${yaEnOrden}).`;
      infoEl.style.color = 'var(--kpi-red)';
    } else if (reservadoPorEstaOrden > 0) {
      infoEl.textContent = `📦 Almacén libre: ${stockBD} · Ya apartado en esta orden: ${reservadoPorEstaOrden} · Puedes agregar hasta ${restante} más.`;
      infoEl.style.color = 'var(--text-muted)';
    } else {
      infoEl.textContent = `📦 Existencias disponibles: ${stockBD}${yaEnOrden > 0 ? ` · En esta orden: ${yaEnOrden} · Máx. adicional: ${restante}` : ''}.`;
      infoEl.style.color = 'var(--text-muted)';
    }
  }
}

export function agregarRefaccionDesdeInventario() {
  const selectEl = document.getElementById('ref-inv-producto');
  const cantEl = document.getElementById('ref-inv-cantidad');
  const prodId = parseInt(selectEl?.value, 10);
  const cantidadRaw = parseInt(cantEl?.value, 10);

  if (Number.isNaN(prodId) || prodId <= 0) {
    mostrarToast('Selecciona un producto del inventario primero.', 'warning');
    return;
  }
  if (Number.isNaN(cantidadRaw) || cantidadRaw <= 0) {
    mostrarToast('Ingresa una cantidad válida mayor a 0.', 'warning');
    cantEl?.focus();
    return;
  }
  const cantidad = cantidadRaw;

  const prod = state.inventarioGlobal.find(p => Number(p.id) === prodId);
  if (!prod) {
    mostrarToast('Producto no encontrado en el inventario.', 'error');
    return;
  }

  if (!Array.isArray(state.refaccionesTemporales)) state.refaccionesTemporales = [];

  const yaEnOrden = state.refaccionesTemporales
    .filter(r => Number(r.producto_id) === prodId)
    .reduce((acc, r) => acc + Math.max(1, parseInt(r.cantidad, 10) || 1), 0);

  const stockBD = Number(prod.cantidad) || 0;
  const reservadoPorEstaOrden = state.servicioEditandoStockOriginal.get(prodId) || 0;
  const stockDisponible = stockBD + reservadoPorEstaOrden;

  if (stockDisponible <= 0) {
    mostrarToast(
      `No se puede agregar "${prod.nombre}": el producto está AGOTADO (0 en almacén).`,
      'warning',
      5000
    );
    return;
  }

  if (yaEnOrden + cantidad > stockDisponible) {
    const restante = Math.max(0, stockDisponible - yaEnOrden);
    const detalleOrden =
      reservadoPorEstaOrden > 0
        ? ` (Almacén: ${stockBD} + ya apartado en esta orden: ${reservadoPorEstaOrden} = máx. ${stockDisponible})`
        : ` (Stock disponible: ${stockDisponible})`;
    mostrarToast(
      `Stock insuficiente para "${prod.nombre}"${detalleOrden}. ${
        restante > 0
          ? `Ya tienes ${yaEnOrden} en la orden; puedes agregar máximo ${restante} más.`
          : `Ya agregaste el máximo disponible (${stockDisponible}).`
      }`,
      'warning',
      5500
    );
    if (cantEl && restante > 0) {
      cantEl.value = String(restante);
      cantEl.focus();
    }
    return;
  }

  const existente = state.refaccionesTemporales.find(r => Number(r.producto_id) === prodId);
  if (existente) {
    existente.cantidad = Math.max(1, parseInt(existente.cantidad, 10) || 1) + cantidad;
    existente.precio_unitario = Number(prod.precio) || 0;
    existente.precio = Number((existente.cantidad * existente.precio_unitario).toFixed(2));
  } else {
    const unit = Number(prod.precio) || 0;
    state.refaccionesTemporales.push({
      producto_id: prodId,
      descripcion: prod.nombre,
      cantidad,
      precio_unitario: unit,
      precio: Number((unit * cantidad).toFixed(2))
    });
  }

  if (selectEl) selectEl.value = '';
  if (cantEl) {
    cantEl.value = 1;
    cantEl.removeAttribute('max');
  }
  const infoEl = document.getElementById('ref-inv-disponible-info');
  if (infoEl) infoEl.textContent = '';
  if (onRefaccionesActualizadasCb) onRefaccionesActualizadasCb();
}

export function actualizarAvisoStockModal() {
  const avisoEl = document.getElementById('srv-stock-aviso');
  if (!avisoEl) return;

  const tieneInv =
    Array.isArray(state.refaccionesTemporales) &&
    state.refaccionesTemporales.some(r => Number(r.producto_id) > 0);
  if (!tieneInv) {
    avisoEl.classList.add('hidden');
    avisoEl.innerText = '';
    return;
  }

  const estado = getValorElemento('srv-estado', 'En Proceso');
  avisoEl.classList.remove('hidden');
  if (estado === 'Cotización') {
    avisoEl.innerText =
      'ℹ️ En estado "Cotización" no se descuenta el inventario. El stock se descontará automáticamente cuando la orden pase a "En Proceso".';
  } else {
    avisoEl.innerText = `📦 Al guardar en estado "${estado}", el stock de los productos de inventario se descontará/ajustará automáticamente.`;
  }
}
