import { fetchSeguro } from './api.js';
import {
  getValorElemento,
  leerJsonSeguro,
  escapeHtml,
  debounce,
  obtenerFechaLocalISO
} from './utils.js';
import { mostrarToast, renderizarBarraPaginacion } from './ui.js';
import { state } from './state.js';

let auditReqSeq = 0;
let auditItemsCache = [];
const AUDITORIA_POR_PAGINA = 25;

function formatearFechaAuditoria(raw) {
  const txt = String(raw || '').trim();
  if (!txt) return '—';
  const dt = new Date(txt.includes('T') ? txt : txt.replace(' ', 'T') + 'Z');
  if (Number.isNaN(dt.getTime())) return txt;
  return dt.toLocaleString('es-MX', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function claseBadgeAccion(accion) {
  const a = String(accion || '').toUpperCase();
  if (a.includes('ELIMINAD') || a.includes('BORR')) return 'badge-danger';
  if (a.includes('RESPALDO') || a.includes('PAGO') || a.includes('LOGIN')) return 'badge-Completado';
  if (a.includes('PASSWORD') || a.includes('CONFIG') || a.includes('STOCK')) return 'badge-warning';
  return 'badge-En-Proceso';
}

export async function cargarAuditoria() {
  const seq = ++auditReqSeq;
  const cont = document.getElementById('auditoria-tabla-contenedor');
  const countEl = document.getElementById('auditoria-resumen-count');
  if (!cont) return;

  const entidad = getValorElemento('audit-filtro-entidad', 'todas');
  const q = getValorElemento('audit-filtro-buscar').trim();

  const params = new URLSearchParams();
  params.set('limit', '150');
  if (entidad && entidad !== 'todas') params.set('entidad', entidad);
  if (q) params.set('q', q);

  cont.innerHTML = '<p style="color: var(--text-muted); padding: 10px 0;">Cargando bitácora de auditoría...</p>';

  try {
    const res = await fetchSeguro(`/api/admin/auditoria?${params.toString()}`);
    const data = await leerJsonSeguro(res);
    if (seq !== auditReqSeq) return;

    if (!res.ok) {
      cont.innerHTML = `<p style="color: var(--kpi-red); padding: 10px 0;">${escapeHtml(data.error || 'No se pudo cargar la bitácora.')}</p>`;
      return;
    }

    const items = Array.isArray(data.items) ? data.items : [];
    auditItemsCache = items;
    state.auditoriaPagina = 1;
    if (countEl) {
      countEl.textContent = `${items.length} evento(s) encontrados`;
    }
    renderizarTablaAuditoria();
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error cargando auditoría:', err);
      cont.innerHTML = '<p style="color: var(--text-muted); padding: 10px 0;">Error al cargar la bitácora de auditoría.</p>';
    }
  }
}

function renderizarTablaAuditoria() {
  const cont = document.getElementById('auditoria-tabla-contenedor');
  if (!cont) return;
  const items = auditItemsCache || [];

  if (items.length === 0) {
    renderizarBarraPaginacion('auditoria-paginacion', { totalItems: 0 });
    cont.innerHTML =
      '<p style="color: var(--text-muted); font-size: 0.9rem; padding: 12px 0;">No hay eventos registrados con los filtros seleccionados.</p>';
    return;
  }

  const totalPaginas = Math.max(1, Math.ceil(items.length / AUDITORIA_POR_PAGINA));
  const pag = Math.max(1, Math.min(state.auditoriaPagina || 1, totalPaginas));
  state.auditoriaPagina = pag;
  const inicioIdx = (pag - 1) * AUDITORIA_POR_PAGINA;
  const paginaItems = items.slice(inicioIdx, inicioIdx + AUDITORIA_POR_PAGINA);

  const filas = paginaItems
    .map(
      (ev) => `
        <tr>
          <td class="nowrap-cell">${escapeHtml(formatearFechaAuditoria(ev.fecha))}</td>
          <td class="nowrap-cell"><strong>${escapeHtml(ev.usuario || 'sistema')}</strong></td>
          <td class="nowrap-cell"><span class="plate-pill">${escapeHtml(ev.rol || '—')}</span></td>
          <td class="nowrap-cell"><span class="badge ${claseBadgeAccion(ev.accion)}">${escapeHtml(ev.accion)}</span></td>
          <td class="nowrap-cell">${escapeHtml(ev.entidad || '—')}${ev.entidad_id ? ` <small style="color: var(--text-muted);">#${escapeHtml(ev.entidad_id)}</small>` : ''}</td>
          <td>${escapeHtml(ev.detalle || '—')}</td>
          <td class="nowrap-cell" style="color: var(--text-muted); font-size: 0.8rem;">${escapeHtml(ev.ip || '—')}</td>
        </tr>
      `
    )
    .join('');

  cont.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>Fecha / Hora</th>
          <th>Usuario</th>
          <th>Rol</th>
          <th>Acción</th>
          <th>Módulo</th>
          <th>Detalle</th>
          <th>IP</th>
        </tr>
      </thead>
      <tbody>${filas}</tbody>
    </table>
  `;

  renderizarBarraPaginacion('auditoria-paginacion', {
    paginaActual: pag,
    totalPaginas,
    totalItems: items.length,
    inicio: inicioIdx + 1,
    fin: Math.min(items.length, inicioIdx + paginaItems.length),
    dataAction: 'auditoria-pagina',
    etiqueta: 'eventos'
  });
}

export function cambiarPaginaAuditoria(nuevaPagina) {
  state.auditoriaPagina = Math.max(1, parseInt(nuevaPagina, 10) || 1);
  renderizarTablaAuditoria();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

export const cargarAuditoriaDebounced = debounce(() => {
  cargarAuditoria();
}, 260);

export async function descargarRespaldoJSON() {
  const btn = document.getElementById('btn-descargar-respaldo');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Generando respaldo...';
  }

  try {
    const res = await fetchSeguro('/api/admin/respaldo');
    if (!res.ok) {
      const errData = await leerJsonSeguro(res);
      mostrarToast(errData.error || 'No se pudo generar el respaldo JSON.', 'error');
      return;
    }

    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Respaldo_Taller_${obtenerFechaLocalISO()}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    mostrarToast('Respaldo JSON descargado correctamente (sin hashes de contraseñas).', 'success', 3500);
    cargarAuditoria();
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error descargando respaldo:', err);
      mostrarToast('Error de conexión al descargar el respaldo.', 'error');
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '⬇ Descargar Respaldo Completo (JSON)';
    }
  }
}
