import { state } from './state.js';
import { fetchSeguro } from './api.js';
import {
  obtenerFechaLocalISO,
  formatearMoneda,
  getValorElemento,
  setValorElemento,
  leerJsonSeguro,
  escapeHtml
} from './utils.js';
import { confirmarAccion, mostrarToast } from './ui.js';

let onPagosActualizadosCb = null;
let pagosReqSeq = 0;

export function registrarOnPagosActualizados(fn) {
  onPagosActualizadosCb = fn;
}

export async function abrirModalPagos(servicioId) {
  const id = Number(servicioId);
  if (!id) return;

  state.pagosOrdenActual = null;
  document.getElementById('modal-pagos-titulo').innerText = `💳 Pagos y Anticipos — Orden #${id}`;
  setValorElemento('pago-servicio-id', id);
  setValorElemento('pago-fecha', obtenerFechaLocalISO());
  setValorElemento('pago-monto', '');
  setValorElemento('pago-metodo', 'Efectivo');
  setValorElemento('pago-referencia', '');
  setValorElemento('pago-notas', '');

  const kpiEl = document.getElementById('pagos-resumen-kpi');
  if (kpiEl) {
    kpiEl.innerHTML = '<p style="color: var(--text-muted); font-size: 0.85rem; grid-column: 1 / -1;">Cargando saldo actual...</p>';
  }
  const btnLiquidar = document.getElementById('btn-pago-liquidar');
  const btnGuardar = document.getElementById('btn-guardar-pago');
  if (btnLiquidar) btnLiquidar.disabled = true;
  if (btnGuardar) btnGuardar.disabled = true;

  const modal = document.getElementById('modal-pagos');
  modal?.classList.remove('hidden');
  const content = modal?.querySelector('.modal-content');
  if (content) content.scrollTop = 0;

  await cargarPagosDeOrden(id);
}

async function cargarPagosDeOrden(servicioId) {
  const seq = ++pagosReqSeq;
  const listaEl = document.getElementById('lista-pagos-orden');
  const btnGuardar = document.getElementById('btn-guardar-pago');
  if (listaEl) listaEl.innerHTML = '<p style="color: var(--text-muted);">Cargando pagos...</p>';

  try {
    const res = await fetchSeguro(`/api/servicios/${Number(servicioId)}/pagos`);
    const data = await leerJsonSeguro(res);
    if (seq !== pagosReqSeq) return;
    if (!res.ok) {
      mostrarToast(data.error || 'No se pudieron cargar los pagos.', 'error');
      return;
    }
    state.pagosOrdenActual = data;
    renderizarModalPagos(data);
    if (btnGuardar) btnGuardar.disabled = false;
  } catch (err) {
    console.error('Error cargando pagos:', err);
  }
}

function renderizarModalPagos(data) {
  const kpiEl = document.getElementById('pagos-resumen-kpi');
  const listaEl = document.getElementById('lista-pagos-orden');
  const btnLiquidar = document.getElementById('btn-pago-liquidar');
  const saldo = Number(data.saldo_pendiente) || 0;

  if (btnLiquidar) {
    btnLiquidar.disabled = saldo <= 0.009;
  }

  // Sincronizar controles de IVA y Descuento directamente dentro de Pagos y Anticipos
  const chkIva = document.getElementById('pago-aplicar-iva');
  const selTasa = document.getElementById('pago-tasa-iva');
  const inpDesc = document.getElementById('pago-descuento');
  const btnFiscal = document.getElementById('btn-aplicar-fiscal-pago');
  const desgloseEl = document.getElementById('pagos-desglose-subtotal');

  const bloqueadoPorEntregado = data.estado_orden === 'Entregado' && state.rolUsuario !== 'admin';
  if (chkIva) {
    chkIva.checked = Number(data.aplicar_iva) === 1;
    chkIva.disabled = bloqueadoPorEntregado;
  }
  if (selTasa) {
    selTasa.value = Number(data.tasa_iva) === 8 ? '8' : '16';
    selTasa.disabled = bloqueadoPorEntregado;
  }
  if (inpDesc) {
    inpDesc.value = Number(data.descuento) > 0 ? Number(data.descuento).toFixed(2) : '0';
    inpDesc.disabled = bloqueadoPorEntregado;
  }
  if (btnFiscal) {
    btnFiscal.disabled = bloqueadoPorEntregado;
  }
  if (desgloseEl) {
    const partes = [`Subtotal: ${formatearMoneda(data.subtotal_bruto || 0)}`];
    if (Number(data.descuento) > 0) partes.push(`Desc: -${formatearMoneda(data.descuento)}`);
    if (Number(data.aplicar_iva) === 1) partes.push(`IVA (${Number(data.tasa_iva) || 16}%): +${formatearMoneda(data.monto_iva || 0)}`);
    desgloseEl.textContent = partes.join(' · ');
  }

  if (kpiEl) {
    const subTotalTag =
      Number(data.aplicar_iva) === 1
        ? `Incluye IVA ${Number(data.tasa_iva) || 16}% (${formatearMoneda(data.monto_iva)})`
        : Number(data.descuento) > 0
          ? `Desc. aplicado: -${formatearMoneda(data.descuento)}`
          : 'Sin IVA agregado';
    kpiEl.innerHTML = `
      <div class="kpi-card" style="border-top-color: #3b82f6;">
        <div class="kpi-label">Total Orden</div>
        <div class="kpi-value">${formatearMoneda(data.total_orden)}</div>
        <div class="kpi-sub">${subTotalTag}</div>
      </div>
      <div class="kpi-card" style="border-top-color: #10b981;">
        <div class="kpi-label">Total Abonado</div>
        <div class="kpi-value" style="color: var(--kpi-green);">${formatearMoneda(data.total_pagado)}</div>
      </div>
      <div class="kpi-card" style="border-top-color: ${saldo > 0 ? '#f59e0b' : '#10b981'};">
        <div class="kpi-label">Saldo Pendiente</div>
        <div class="kpi-value" style="color: ${saldo > 0 ? 'var(--kpi-amber)' : 'var(--kpi-green)'};">${formatearMoneda(saldo)}</div>
      </div>
    `;
  }

  if (!listaEl) return;
  const pagos = Array.isArray(data.pagos) ? data.pagos : [];
  if (pagos.length === 0) {
    listaEl.innerHTML =
      '<p style="color: var(--text-muted); font-size: 0.85rem;">Aún no hay anticipos ni pagos registrados en esta orden.</p>';
    return;
  }

  const esAdmin = state.rolUsuario === 'admin';
  const iconosMetodo = {
    Efectivo: '💵',
    Tarjeta: '💳',
    Transferencia: '🏦',
    Otro: '📝'
  };

  listaEl.innerHTML = pagos
    .map(p => {
      const icono = iconosMetodo[p.metodo_pago] || '💵';
      return `
        <div class="result-item" style="cursor: default; display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap;">
          <div>
            <strong>${icono} ${formatearMoneda(p.monto)}</strong>
            <span class="badge badge-Completado" style="margin-left: 6px;">${escapeHtml(p.metodo_pago)}</span>
            <span style="font-size: 0.8rem; color: var(--text-muted); margin-left: 6px;">📅 ${escapeHtml(p.fecha)}</span>
            <div style="font-size: 0.78rem; color: var(--text-muted); margin-top: 3px;">
              ${p.referencia ? `Ref: <strong>${escapeHtml(p.referencia)}</strong> · ` : ''}
              ${p.notas ? `${escapeHtml(p.notas)} · ` : ''}
              Por: ${escapeHtml(p.registrado_por || 'usuario')}
            </div>
          </div>
          ${
            esAdmin
              ? `<button type="button" class="btn btn-danger btn-sm" data-action="eliminar-pago" data-pago-id="${Number(p.id)}" title="Eliminar pago (Admin)">🗑️</button>`
              : ''
          }
        </div>
      `;
    })
    .join('');
}

export function liquidarSaldoPago() {
  const saldo = Number(state.pagosOrdenActual?.saldo_pendiente) || 0;
  if (saldo > 0) {
    setValorElemento('pago-monto', saldo.toFixed(2));
    document.getElementById('pago-monto')?.focus();
  }
}

export async function aplicarFiscalDesdePagos() {
  const srvId = parseInt(getValorElemento('pago-servicio-id'), 10);
  if (Number.isNaN(srvId)) return;

  const btn = document.getElementById('btn-aplicar-fiscal-pago');
  const aplicar_iva = Boolean(document.getElementById('pago-aplicar-iva')?.checked);
  const tasa_iva = parseFloat(getValorElemento('pago-tasa-iva', '16')) || 16;
  const descuento = Math.max(0, parseFloat(getValorElemento('pago-descuento')) || 0);

  if (btn) {
    btn.disabled = true;
    btn.innerText = 'Aplicando...';
  }

  try {
    const res = await fetchSeguro(`/api/servicios/${srvId}/fiscal`, {
      method: 'PUT',
      body: JSON.stringify({ aplicar_iva, tasa_iva, descuento })
    });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      state.pagosOrdenActual = data;
      renderizarModalPagos(data);
      mostrarToast(data.message || 'IVA y descuento actualizados.', 'success', 3500);
      if (onPagosActualizadosCb) await onPagosActualizadosCb();
    } else {
      mostrarToast(data.error || 'No se pudo actualizar IVA o descuento.', 'error', 4500);
      if (state.pagosOrdenActual) renderizarModalPagos(state.pagosOrdenActual);
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error aplicando IVA/descuento:', err);
      mostrarToast('Error de conexión al actualizar IVA/descuento.', 'error');
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerText = 'Aplicar IVA / Desc.';
    }
  }
}

export async function registrarNuevoPago(e) {
  e.preventDefault();
  const srvId = parseInt(getValorElemento('pago-servicio-id'), 10);
  const btn = document.getElementById('btn-guardar-pago');
  const payload = {
    monto: parseFloat(getValorElemento('pago-monto')) || 0,
    metodo_pago: getValorElemento('pago-metodo', 'Efectivo'),
    fecha: getValorElemento('pago-fecha') || obtenerFechaLocalISO(),
    referencia: getValorElemento('pago-referencia').trim(),
    notas: getValorElemento('pago-notas').trim()
  };

  if (Number.isNaN(srvId) || payload.monto <= 0) {
    mostrarToast('Ingresa un monto de pago válido mayor a $0.00.', 'warning');
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.innerText = 'Registrando...';
  }

  try {
    const res = await fetchSeguro(`/api/servicios/${srvId}/pagos`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      state.pagosOrdenActual = data;
      renderizarModalPagos(data);
      setValorElemento('pago-monto', '');
      setValorElemento('pago-referencia', '');
      setValorElemento('pago-notas', '');
      mostrarToast(data.message || 'Pago registrado.', 'success');
      if (onPagosActualizadosCb) await onPagosActualizadosCb();
    } else {
      mostrarToast(data.error || 'No se pudo registrar el pago.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error registrando pago:', err);
      mostrarToast('Error de conexión al registrar el pago.', 'error');
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerText = '💾 Registrar Pago';
    }
  }
}

export async function eliminarPagoPorId(pagoId) {
  if (state.rolUsuario !== 'admin') return;
  const ok = await confirmarAccion({
    titulo: 'Eliminar pago registrado',
    mensaje: '¿Seguro que deseas eliminar este abono? El saldo pendiente de la orden se actualizará.',
    textoConfirmar: 'Sí, eliminar pago',
    peligroso: true
  });
  if (!ok) return;

  try {
    const res = await fetchSeguro(`/api/pagos/${Number(pagoId)}`, { method: 'DELETE' });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      mostrarToast(data.message || 'Pago eliminado.', 'success');
      const srvId = parseInt(getValorElemento('pago-servicio-id'), 10);
      if (!Number.isNaN(srvId)) {
        await cargarPagosDeOrden(srvId);
      }
      if (onPagosActualizadosCb) await onPagosActualizadosCb();
    } else {
      mostrarToast(data.error || 'No se pudo eliminar el pago.', 'error');
    }
  } catch (err) {
    console.error('Error eliminando pago:', err);
  }
}
