import { state } from './state.js';
import { fetchSeguro } from './api.js';
import {
  formatearMoneda,
  getValorElemento,
  setValorElemento,
  leerJsonSeguro,
  escapeHtml
} from './utils.js';
import { cerrarModales, confirmarAccion, mostrarToast } from './ui.js';

function esAdmin() {
  return state.rolUsuario === 'admin';
}

export async function cargarPaquetes(renderizar = false) {
  try {
    const res = await fetchSeguro('/api/paquetes');
    if (!res.ok) return;
    const data = await leerJsonSeguro(res);
    state.paquetesGlobal = Array.isArray(data) ? data : [];
    const dashPkgEl = document.getElementById('dash-kpi-paquetes');
    if (dashPkgEl) dashPkgEl.innerText = state.paquetesGlobal.length;
    poblarSelectorPaquetesOrden();
    if (renderizar || state.vistaActual === 'vista-paquetes') {
      renderizarVistaPaquetes();
    }
  } catch (err) {
    console.error('Error cargando paquetes:', err);
  }
}

export function poblarSelectorPaquetesOrden() {
  const select = document.getElementById('srv-paquete-select');
  if (!select) return;
  const opciones = state.paquetesGlobal
    .map(
      p =>
        `<option value="${Number(p.id)}">${escapeHtml(p.nombre)} — ${formatearMoneda(p.total_estimado)} (${(p.refacciones || []).length} ref.)</option>`
    )
    .join('');
  select.innerHTML = `<option value="">-- Selecciona un paquete prearmado --</option>${opciones}`;
}

export function poblarSelectorInvPaquete() {
  const select = document.getElementById('pkg-inv-producto');
  if (!select) return;
  const opciones = state.inventarioGlobal
    .map(p => {
      const sku = p.codigo ? `[${p.codigo}] ` : '';
      return `<option value="${Number(p.id)}">${escapeHtml(sku + p.nombre)} — ${formatearMoneda(p.precio)}</option>`;
    })
    .join('');
  select.innerHTML = `<option value="">-- Agregar producto del inventario --</option>${opciones}`;
}

export function renderizarVistaPaquetes() {
  const admin = esAdmin();
  document.getElementById('btn-nuevo-paquete')?.classList.toggle('hidden', !admin);
  document.getElementById('pkg-nota-solo-lectura')?.classList.toggle('hidden', admin);

  const cont = document.getElementById('paquetes-lista-contenedor');
  if (!cont) return;

  if (!Array.isArray(state.paquetesGlobal) || state.paquetesGlobal.length === 0) {
    cont.innerHTML = `<p style="color: var(--text-muted); font-size: 0.9rem; padding: 10px 0;">Aún no hay paquetes de servicio configurados.${admin ? ' Haz clic en <strong>"➕ Nuevo Paquete"</strong> para crear el primero (ej. Afinación Menor).' : ''}</p>`;
    return;
  }

  cont.innerHTML = state.paquetesGlobal
    .map(p => {
      const refs = Array.isArray(p.refacciones) ? p.refacciones : [];
      const refsResumen =
        refs.length > 0
          ? refs
              .map(r => `${r.producto_id ? '📦' : '🔧'} ${escapeHtml(r.descripcion)}${Number(r.cantidad) > 1 ? ` (×${Number(r.cantidad)})` : ''}`)
              .join(' · ')
          : 'Sin refacciones fijas';

      const recTxt =
        Number(p.proximo_meses) > 0 || Number(p.proximo_km_delta) > 0
          ? `🔔 Recordatorio automático: ${Number(p.proximo_meses) > 0 ? `+${p.proximo_meses} meses` : ''}${Number(p.proximo_meses) > 0 && Number(p.proximo_km_delta) > 0 ? ' / ' : ''}${Number(p.proximo_km_delta) > 0 ? `+${Number(p.proximo_km_delta).toLocaleString()} km` : ''}${p.proximo_motivo ? ` (${escapeHtml(p.proximo_motivo)})` : ''}`
          : '';

      return `
        <div class="vehicle-card" style="margin-top: 0;">
          <div class="vehicle-header">
            <h4 style="margin: 0; color: var(--text-strong);">🧰 ${escapeHtml(p.nombre)}</h4>
            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
              <span class="badge badge-Completado">Total est.: ${formatearMoneda(p.total_estimado)}</span>
              ${
                admin
                  ? `<button type="button" class="btn btn-secondary btn-sm" data-action="editar-paquete" data-paquete-id="${Number(p.id)}">✏️ Editar</button>
                     <button type="button" class="btn btn-danger btn-sm" data-action="eliminar-paquete" data-paquete-id="${Number(p.id)}" title="Eliminar paquete">🗑️</button>`
                  : ''
              }
            </div>
          </div>
          ${p.descripcion_diagnostico ? `<p style="margin: 6px 0 4px 0; font-size: 0.88rem;"><strong>Motivo:</strong> ${escapeHtml(p.descripcion_diagnostico)}</p>` : ''}
          <p style="margin: 4px 0; font-size: 0.84rem; color: var(--text-muted);"><strong>Refacciones (${formatearMoneda(p.costo_piezas_estimado)}):</strong> ${refsResumen}</p>
          <p style="margin: 4px 0; font-size: 0.84rem; color: var(--text-muted);"><strong>Mano de Obra:</strong> ${formatearMoneda(p.costo_mano_obra)} ${recTxt ? ` | ${recTxt}` : ''}</p>
        </div>
      `;
    })
    .join('');
}

function renderizarRefaccionesPaqueteModal() {
  const cont = document.getElementById('pkg-lista-refacciones');
  if (!cont) return;
  const lista = Array.isArray(state.paqueteRefaccionesTemp) ? state.paqueteRefaccionesTemp : [];
  if (lista.length === 0) {
    cont.innerHTML = '<p style="font-size: 0.8rem; color: var(--text-muted);">Sin refacciones agregadas en este paquete.</p>';
    return;
  }

  cont.innerHTML = lista
    .map((item, idx) => {
      const esInv = Number(item.producto_id) > 0;
      const cant = Math.max(1, parseInt(item.cantidad, 10) || 1);
      return `
        <div class="ref-item">
          <span>${esInv ? '📦' : '🔧'} <strong>${escapeHtml(item.descripcion)}</strong> ${esInv ? `<small style="color: var(--text-muted);">× ${cant} (Inventario)</small>` : ''}</span>
          <div>
            <strong>${formatearMoneda(item.precio)}</strong>
            <button type="button" class="ref-item-btn-del" data-action="pkg-eliminar-ref" data-index="${idx}">❌</button>
          </div>
        </div>
      `;
    })
    .join('');
}

export function abrirModalPaquete(paquete = null) {
  if (!esAdmin()) {
    mostrarToast('Solo los administradores pueden crear o editar paquetes.', 'warning');
    return;
  }

  document.getElementById('form-paquete')?.reset();
  poblarSelectorInvPaquete();
  state.paqueteRefaccionesTemp = [];

  if (paquete) {
    document.getElementById('modal-pkg-titulo').innerText = '✏️ Editar Paquete de Servicio';
    setValorElemento('pkg-id', paquete.id);
    setValorElemento('pkg-nombre', paquete.nombre || '');
    setValorElemento('pkg-diagnostico', paquete.descripcion_diagnostico || '');
    setValorElemento('pkg-trabajo', paquete.trabajo_realizado || '');
    setValorElemento('pkg-mano-obra', Number(paquete.costo_mano_obra) || 0);
    setValorElemento('pkg-proximo-meses', Number(paquete.proximo_meses) || 0);
    setValorElemento('pkg-proximo-km', Number(paquete.proximo_km_delta) || 0);
    setValorElemento('pkg-proximo-motivo', paquete.proximo_motivo || '');
    state.paqueteRefaccionesTemp = Array.isArray(paquete.refacciones)
      ? paquete.refacciones.map(r => ({ ...r }))
      : [];
  } else {
    document.getElementById('modal-pkg-titulo').innerText = '🧰 Nuevo Paquete de Servicio';
    setValorElemento('pkg-id', '');
    setValorElemento('pkg-mano-obra', 0);
    setValorElemento('pkg-proximo-meses', 6);
    setValorElemento('pkg-proximo-km', 10000);
  }

  renderizarRefaccionesPaqueteModal();
  document.getElementById('modal-paquete')?.classList.remove('hidden');
  setTimeout(() => document.getElementById('pkg-nombre')?.focus(), 40);
}

export function editarPaquetePorId(id) {
  const pkg = state.paquetesGlobal.find(p => Number(p.id) === Number(id));
  if (pkg) abrirModalPaquete(pkg);
}

export function agregarRefInvPaquete() {
  const sel = document.getElementById('pkg-inv-producto');
  const cantEl = document.getElementById('pkg-inv-cantidad');
  const prodId = parseInt(sel?.value, 10);
  const cantidad = Math.max(1, parseInt(cantEl?.value, 10) || 1);
  if (Number.isNaN(prodId) || prodId <= 0) {
    mostrarToast('Selecciona un producto del inventario primero.', 'warning');
    return;
  }

  const prod = state.inventarioGlobal.find(p => Number(p.id) === prodId);
  if (!prod) return;

  const existente = state.paqueteRefaccionesTemp.find(r => Number(r.producto_id) === prodId);
  const unit = Number(prod.precio) || 0;
  if (existente) {
    existente.cantidad = (parseInt(existente.cantidad, 10) || 1) + cantidad;
    existente.precio_unitario = unit;
    existente.precio = Number((existente.cantidad * unit).toFixed(2));
  } else {
    state.paqueteRefaccionesTemp.push({
      producto_id: prodId,
      descripcion: prod.nombre,
      cantidad,
      precio_unitario: unit,
      precio: Number((unit * cantidad).toFixed(2))
    });
  }

  if (sel) sel.value = '';
  if (cantEl) cantEl.value = 1;
  renderizarRefaccionesPaqueteModal();
}

export function agregarRefManualPaquete() {
  const nombreEl = document.getElementById('pkg-ref-nombre');
  const precioEl = document.getElementById('pkg-ref-precio');
  const descripcion = nombreEl?.value.trim() || '';
  const precio = Math.max(0, parseFloat(precioEl?.value) || 0);
  if (!descripcion) {
    mostrarToast('Escribe el nombre de la refacción manual.', 'warning');
    return;
  }
  state.paqueteRefaccionesTemp.push({ descripcion, precio });
  if (nombreEl) nombreEl.value = '';
  if (precioEl) precioEl.value = '';
  renderizarRefaccionesPaqueteModal();
}

export function eliminarRefPaquete(index) {
  state.paqueteRefaccionesTemp.splice(index, 1);
  renderizarRefaccionesPaqueteModal();
}

export async function guardarPaquete(e) {
  e.preventDefault();
  const btn = document.getElementById('btn-guardar-paquete');
  const pkgId = getValorElemento('pkg-id').trim();
  const payload = {
    nombre: getValorElemento('pkg-nombre').trim(),
    descripcion_diagnostico: getValorElemento('pkg-diagnostico').trim(),
    trabajo_realizado: getValorElemento('pkg-trabajo').trim(),
    costo_mano_obra: Math.max(0, parseFloat(getValorElemento('pkg-mano-obra')) || 0),
    refacciones: state.paqueteRefaccionesTemp,
    proximo_meses: Math.max(0, parseInt(getValorElemento('pkg-proximo-meses'), 10) || 0),
    proximo_km_delta: Math.max(0, parseInt(getValorElemento('pkg-proximo-km'), 10) || 0),
    proximo_motivo: getValorElemento('pkg-proximo-motivo').trim()
  };

  if (!payload.nombre) {
    mostrarToast('El nombre del paquete es obligatorio.', 'warning');
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.innerText = 'Guardando...';
  }

  try {
    const method = pkgId ? 'PUT' : 'POST';
    const url = pkgId ? `/api/paquetes/${Number(pkgId)}` : '/api/paquetes';
    const res = await fetchSeguro(url, { method, body: JSON.stringify(payload) });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      cerrarModales();
      await cargarPaquetes(true);
      mostrarToast(data.message || 'Paquete guardado.', 'success');
    } else {
      mostrarToast(data.error || 'No se pudo guardar el paquete.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error guardando paquete:', err);
      mostrarToast('Error de conexión al guardar el paquete.', 'error');
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerText = '💾 Guardar Paquete';
    }
  }
}

export async function eliminarPaquetePorId(id) {
  if (!esAdmin()) return;
  const pkg = state.paquetesGlobal.find(p => Number(p.id) === Number(id));
  const ok = await confirmarAccion({
    titulo: 'Eliminar paquete de servicio',
    mensaje: `¿Seguro que deseas eliminar el paquete "${pkg ? pkg.nombre : '#' + id}"?`,
    textoConfirmar: 'Sí, eliminar',
    peligroso: true
  });
  if (!ok) return;

  try {
    const res = await fetchSeguro(`/api/paquetes/${Number(id)}`, { method: 'DELETE' });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      await cargarPaquetes(true);
      mostrarToast(data.message || 'Paquete eliminado.', 'success');
    } else {
      mostrarToast(data.error || 'No se pudo eliminar el paquete.', 'error');
    }
  } catch (err) {
    console.error('Error eliminando paquete:', err);
  }
}
