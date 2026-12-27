import { state } from './state.js';
import { fetchSeguro } from './api.js';
import { formatearMoneda, leerJsonSeguro, escapeHtml } from './utils.js';
import { navegarA } from './navigation.js';
import { renderizarBarraPaginacion, mostrarToast } from './ui.js';

const FLOTILLAS_POR_PAGINA = 12;
let flotillasReqSeq = 0;

export async function cargarFlotillas() {
  const seq = ++flotillasReqSeq;
  const cont = document.getElementById('flotillas-lista-contenedor');
  const kpisEl = document.getElementById('flotillas-kpis');
  const tieneCachePrevia = Array.isArray(state.flotillasGlobal) && state.flotillasGlobal.length > 0;

  if (!tieneCachePrevia && cont) {
    cont.innerHTML = '<p style="color: var(--text-muted); font-size: 0.9rem; padding: 10px 0;">Cargando cuentas de flotilla...</p>';
  }
  if (kpisEl) kpisEl.style.opacity = '0.65';

  try {
    const res = await fetchSeguro('/api/clientes/flotillas');
    const data = await leerJsonSeguro(res);
    if (seq !== flotillasReqSeq) return;
    if (!res.ok) {
      mostrarToast(data.error || 'No se pudieron cargar las cuentas de flotilla.', 'error');
      if (!tieneCachePrevia && cont) {
        cont.innerHTML = `
          <div style="padding: 12px 0; color: var(--kpi-red); font-size: 0.9rem;">
            No se pudieron cargar las cuentas de flotilla.
            <button type="button" class="btn btn-secondary btn-sm" style="margin-left: 8px;" data-action="flotillas-reintentar">🔄 Reintentar</button>
          </div>
        `;
      }
      return;
    }
    state.flotillasGlobal = Array.isArray(data) ? data : [];
    renderizarVistaFlotillas();
  } catch (err) {
    if (seq !== flotillasReqSeq) return;
    console.error('Error cargando flotillas:', err);
    if (!tieneCachePrevia && cont) {
      cont.innerHTML = `
        <div style="padding: 12px 0; color: var(--kpi-red); font-size: 0.9rem;">
          Error de conexión al cargar las cuentas de flotilla.
          <button type="button" class="btn btn-secondary btn-sm" style="margin-left: 8px;" data-action="flotillas-reintentar">🔄 Reintentar</button>
        </div>
      `;
    }
  } finally {
    if (seq === flotillasReqSeq && kpisEl) {
      kpisEl.style.opacity = '';
    }
  }
}

export function renderizarVistaFlotillas() {
  const kpisEl = document.getElementById('flotillas-kpis');
  const cont = document.getElementById('flotillas-lista-contenedor');
  const lista = Array.isArray(state.flotillasGlobal) ? state.flotillasGlobal : [];

  if (kpisEl) {
    const totalEmpresas = lista.length;
    const totalAutos = lista.reduce((a, f) => a + (Number(f.total_vehiculos) || 0), 0);
    const activas = lista.reduce((a, f) => a + (Number(f.ordenes_activas) || 0), 0);
    const saldoTotal = lista.reduce((a, f) => a + (Number(f.saldo_pendiente) || 0), 0);

    kpisEl.innerHTML = `
      <div class="kpi-card" style="border-top-color: #6366f1;">
        <div class="kpi-label">Cuentas de Flotilla</div>
        <div class="kpi-value">${totalEmpresas}</div>
        <div class="kpi-sub">Empresas registradas</div>
      </div>
      <div class="kpi-card" style="border-top-color: #3b82f6;">
        <div class="kpi-label">Unidades en Flotilla</div>
        <div class="kpi-value">${totalAutos}</div>
        <div class="kpi-sub">Vehículos corporativos</div>
      </div>
      <div class="kpi-card" style="border-top-color: #f59e0b;">
        <div class="kpi-label">Órdenes Activas</div>
        <div class="kpi-value">${activas}</div>
        <div class="kpi-sub">En patio o cotización</div>
      </div>
      <div class="kpi-card" style="border-top-color: ${saldoTotal > 0 ? '#ef4444' : '#10b981'};">
        <div class="kpi-label">Saldo por Cobrar</div>
        <div class="kpi-value" style="color: ${saldoTotal > 0 ? 'var(--kpi-red)' : 'var(--kpi-green)'};">${formatearMoneda(saldoTotal)}</div>
        <div class="kpi-sub">Total pendiente en flotillas</div>
      </div>
    `;
  }

  if (!cont) return;

  if (lista.length === 0) {
    renderizarBarraPaginacion('flotillas-paginacion', { totalItems: 0 });
    cont.innerHTML =
      '<p style="color: var(--text-muted); font-size: 0.9rem; padding: 10px 0;">Aún no hay cuentas de flotilla registradas. Presiona <strong>"➕ Nueva Flotilla"</strong> o activa el modo flotilla al editar un cliente.</p>';
    return;
  }

  const totalPaginas = Math.max(1, Math.ceil(lista.length / FLOTILLAS_POR_PAGINA));
  const pag = Math.max(1, Math.min(state.flotillasPagina || 1, totalPaginas));
  state.flotillasPagina = pag;
  const inicioIdx = (pag - 1) * FLOTILLAS_POR_PAGINA;
  const paginaItems = lista.slice(inicioIdx, inicioIdx + FLOTILLAS_POR_PAGINA);

  cont.innerHTML = paginaItems
    .map(f => {
      const limite = Number(f.limite_credito) || 0;
      const saldo = Number(f.saldo_pendiente) || 0;
      const excedido = limite > 0 && saldo > limite;
      const badgeSaldo =
        saldo > 0
          ? `<span class="badge ${excedido ? 'badge-danger' : 'badge-warning'}">Saldo: ${formatearMoneda(saldo)}${excedido ? ' (Excede crédito)' : ''}</span>`
          : '<span class="badge badge-Completado">Al corriente ($0.00)</span>';

      return `
        <div class="vehicle-card" style="margin-top: 0;">
          <div class="vehicle-header">
            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
              <span class="badge badge-flotilla">🏢 FLOTILLA</span>
              <h4 style="margin: 0;">${escapeHtml(f.nombre)}</h4>
              ${f.rfc ? `<span class="plate-pill">RFC: ${escapeHtml(f.rfc)}</span>` : ''}
            </div>
            ${badgeSaldo}
          </div>
          <p style="margin: 8px 0 4px 0; font-size: 0.88rem; color: var(--text-muted);">
            📞 <strong>${escapeHtml(f.telefono)}</strong>
            ${f.empresa_contacto ? ` · 👤 <strong>Contacto:</strong> ${escapeHtml(f.empresa_contacto)}` : ''}
            ${f.razon_social ? ` · 🧾 ${escapeHtml(f.razon_social)}` : ''}
          </p>
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; margin-top: 8px;">
            <div style="display: flex; gap: 12px; flex-wrap: wrap; font-size: 0.84rem;">
              <span>🚗 <strong>${f.total_vehiculos}</strong> unidad(es)</span>
              <span>🔧 <strong>${f.ordenes_activas}</strong> activa(s)</span>
              <span>💰 Facturado: <strong>${formatearMoneda(f.total_facturado)}</strong></span>
              <span>✅ Pagado: <strong>${formatearMoneda(f.total_pagado)}</strong></span>
              ${limite > 0 ? `<span>🏦 Crédito: <strong>${formatearMoneda(limite)}</strong> (${f.dias_credito}d)</span>` : ''}
            </div>
            <button type="button" class="btn btn-sm" data-action="ver-expediente" data-cliente-id="${Number(f.id)}">📂 Abrir Flotilla y Estado de Cuenta</button>
          </div>
        </div>
      `;
    })
    .join('');

  renderizarBarraPaginacion('flotillas-paginacion', {
    paginaActual: pag,
    totalPaginas,
    totalItems: lista.length,
    inicio: inicioIdx + 1,
    fin: Math.min(lista.length, inicioIdx + paginaItems.length),
    dataAction: 'flotillas-pagina',
    etiqueta: 'flotillas'
  });
}

export function cambiarPaginaFlotillas(nuevaPagina) {
  state.flotillasPagina = Math.max(1, parseInt(nuevaPagina, 10) || 1);
  renderizarVistaFlotillas();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

export function iniciarAltaFlotilla() {
  state.iniciandoAltaFlotilla = true;
  navegarA('vista-registrar');
  const details = document.getElementById('cli-flotilla-details');
  if (details) details.open = true;
  const chk = document.getElementById('cli-es-flotilla');
  if (chk) chk.checked = true;
  const fiscalDetails = document.getElementById('cli-fiscal-details');
  if (fiscalDetails) fiscalDetails.open = true;
}
