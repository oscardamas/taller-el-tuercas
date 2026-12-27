import { state } from './state.js';
import { fetchSeguro } from './api.js';
import {
  leerJsonSeguro,
  getValorElemento,
  escapeHtml,
  generarEnlaceWhatsApp,
  generarEnlaceWhatsAppPostServicio
} from './utils.js';
import { mostrarToast, renderizarBarraPaginacion } from './ui.js';

const RADAR_POR_PAGINA = 12;

function calcularDiasDiferencia(fechaObjetivoStr) {
  const hoy = new Date();
  hoy.setHours(0, 0, 0, 0);
  const objetivo = new Date(fechaObjetivoStr + 'T00:00:00');
  const diffMs = objetivo - hoy;
  return Math.round(diffMs / (1000 * 60 * 60 * 24));
}

function actualizarBadgeRadarMenu() {
  const pendMant = state.alertasMantenimientoGlobal.filter(a => Number(a.aviso_enviado) === 0).length;
  const pendPost = state.postServicioGlobal.filter(p => Number(p.seguimiento_enviado) === 0).length;
  const totalPend = pendMant + pendPost;

  const contadorEl = document.getElementById('contador-alertas');
  const contadorPostEl = document.getElementById('contador-postservicio');
  const tileContadorEl = document.getElementById('tile-contador-alertas');
  const navContadorEl = document.getElementById('nav-contador-alertas');
  const dashRadarEl = document.getElementById('dash-kpi-radar');

  if (contadorEl) contadorEl.innerText = pendMant;
  if (contadorPostEl) contadorPostEl.innerText = pendPost;
  if (tileContadorEl) tileContadorEl.innerText = totalPend;
  if (navContadorEl) {
    navContadorEl.innerText = totalPend;
    navContadorEl.classList.toggle('hidden', totalPend === 0);
  }
  if (dashRadarEl) dashRadarEl.innerText = totalPend;
}

export function cambiarTabRadar(tab) {
  state.radarTabActiva = tab === 'postservicio' ? 'postservicio' : 'mantenimiento';
  const esPost = state.radarTabActiva === 'postservicio';

  const btnMant = document.getElementById('radar-tab-btn-mantenimiento');
  const btnPost = document.getElementById('radar-tab-btn-postservicio');
  if (btnMant) {
    btnMant.classList.toggle('active', !esPost);
    btnMant.setAttribute('aria-selected', !esPost ? 'true' : 'false');
  }
  if (btnPost) {
    btnPost.classList.toggle('active', esPost);
    btnPost.setAttribute('aria-selected', esPost ? 'true' : 'false');
  }
  document.getElementById('radar-panel-mantenimiento')?.classList.toggle('hidden', esPost);
  document.getElementById('radar-panel-postservicio')?.classList.toggle('hidden', !esPost);

  if (esPost) {
    cargarPostServicio();
  }
}

const ETIQUETAS_RANGO_ALERTAS = {
  '30': 'los próximos 30 días',
  '45': 'los próximos 45 días',
  '90': 'los próximos 3 meses',
  '180': 'los próximos 6 meses',
  todos: 'todos los servicios programados'
};

let alertasMantSeq = 0;
let alertasPostSeq = 0;

export async function cargarAlertasMantenimiento() {
  const seq = ++alertasMantSeq;
  const contenedor = document.getElementById('contenedor-alertas');
  const rango = getValorElemento('filtro-alertas-rango', '45') || '45';
  try {
    const res = await fetchSeguro(`/api/alertas/mantenimiento?dias=${encodeURIComponent(rango)}`);
    if (!res.ok) return;
    const data = await leerJsonSeguro(res);
    if (seq !== alertasMantSeq) return;
    state.alertasMantenimientoGlobal = Array.isArray(data) ? data : [];
    state.radarMantPagina = 1;
    renderizarAlertasMantenimiento();
  } catch (error) {
    console.error('Error cargando alertas:', error);
    if (contenedor) {
      contenedor.innerHTML =
        '<p style="color: var(--text-muted); font-size: 0.9rem;">No se pudieron cargar las alertas.</p>';
    }
  }
}

export function renderizarAlertasMantenimiento() {
  const contenedor = document.getElementById('contenedor-alertas');
  const filtro = getValorElemento('filtro-alertas-tipo', 'pendientes');
  const rango = getValorElemento('filtro-alertas-rango', '45') || '45';
  actualizarBadgeRadarMenu();

  if (!contenedor) return;

  const listaFiltrada =
    filtro === 'pendientes'
      ? state.alertasMantenimientoGlobal.filter(a => Number(a.aviso_enviado) === 0)
      : state.alertasMantenimientoGlobal;

  if (listaFiltrada.length === 0) {
    renderizarBarraPaginacion('radar-mant-paginacion', { totalItems: 0 });
    const textoRango = ETIQUETAS_RANGO_ALERTAS[rango] || `los próximos ${rango} días`;
    const sugerencia =
      rango === 'todos'
        ? ''
        : ' Puedes ampliar el filtro a 3 meses, 6 meses o "Todos los programados" para ver servicios más lejanos.';
    contenedor.innerHTML = `<p style="color: var(--text-muted); font-size: 0.9rem;">No hay recordatorios de mantenimiento pendientes dentro de ${textoRango}.${sugerencia}</p>`;
    return;
  }

  const totalPaginas = Math.max(1, Math.ceil(listaFiltrada.length / RADAR_POR_PAGINA));
  const pag = Math.max(1, Math.min(state.radarMantPagina || 1, totalPaginas));
  state.radarMantPagina = pag;
  const inicioIdx = (pag - 1) * RADAR_POR_PAGINA;
  const paginaItems = listaFiltrada.slice(inicioIdx, inicioIdx + RADAR_POR_PAGINA);

  contenedor.innerHTML = paginaItems
    .map(alerta => {
      const dias = calcularDiasDiferencia(alerta.proximo_servicio_fecha);
      const yaAvisado = Number(alerta.aviso_enviado) === 1;
      const tieneTelValido = String(alerta.cliente_telefono || '').replace(/\D/g, '').length >= 7;
      const urlWhatsApp = tieneTelValido ? generarEnlaceWhatsApp(alerta) : '';

      let etiquetaTiempo = '';
      let claseTarjeta = 'alert-card';

      if (dias < 0) {
        etiquetaTiempo = `🔴 Vencido hace ${Math.abs(dias)} día(s)`;
        claseTarjeta += ' alert-vencida';
      } else if (dias === 0) {
        etiquetaTiempo = '🔴 ¡Toca HOY!';
        claseTarjeta += ' alert-vencida';
      } else if (dias <= 15) {
        etiquetaTiempo = `🟡 Próximo en ${dias} día(s)`;
        claseTarjeta += ' alert-proxima';
      } else {
        etiquetaTiempo = `📅 Programado en ${dias} día(s)`;
      }

      return `
        <div class="${claseTarjeta}">
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
            <div>
              <strong>🚘 ${escapeHtml(alerta.marca)} ${escapeHtml(alerta.modelo)} (${Number(alerta.anio)}) — Placas: ${escapeHtml(alerta.placas)}</strong>
              <span class="badge" style="margin-left: 8px; background: #1e293b; color: #f8fafc;">${etiquetaTiempo}</span>
              ${yaAvisado ? '<span class="badge badge-Completado" style="margin-left: 6px;">✔ Avisado</span>' : ''}
            </div>
            <div style="display: flex; gap: 8px; flex-wrap: wrap;">
              ${
                urlWhatsApp
                  ? `<a href="${urlWhatsApp}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-whatsapp" data-action="marcar-aviso" data-servicio-id="${Number(alerta.servicio_id)}" data-enviado="true">💬 Enviar WhatsApp</a>`
                  : `<span class="badge badge-warning" title="Agrega un teléfono válido al cliente para enviar WhatsApp">Sin teléfono WA</span>`
              }
              ${
                !yaAvisado
                  ? `<button type="button" class="btn btn-secondary btn-sm" data-action="marcar-aviso" data-servicio-id="${Number(alerta.servicio_id)}" data-enviado="true">✔ Marcar Avisado</button>`
                  : `<button type="button" class="btn btn-secondary btn-sm" data-action="marcar-aviso" data-servicio-id="${Number(alerta.servicio_id)}" data-enviado="false">↩ Reabrir Aviso</button>`
              }
              <button type="button" class="btn btn-secondary btn-sm" data-action="ver-expediente" data-cliente-id="${Number(alerta.cliente_id)}">📂 Ver Expediente</button>
            </div>
          </div>
          <p style="margin: 8px 0 4px 0; font-size: 0.92rem;">
            <strong>👤 Cliente:</strong> ${escapeHtml(alerta.cliente_nombre)} | 📞 <strong>Tel:</strong> ${escapeHtml(alerta.cliente_telefono)} | <strong>Fecha Programada:</strong> ${escapeHtml(alerta.proximo_servicio_fecha)}
            ${Number(alerta.proximo_servicio_km) > 0 ? ` | <strong>Meta KM:</strong> ${Number(alerta.proximo_servicio_km).toLocaleString()} km` : ''}
          </p>
          <p style="margin: 0; font-size: 0.88rem; color: var(--text-muted);">
            <strong>🔧 Servicio Recomendado:</strong> ${escapeHtml(alerta.proximo_motivo || 'Mantenimiento preventivo general')} <em>(Última visita: ${escapeHtml(alerta.ultimo_servicio_fecha)})</em>
          </p>
        </div>
      `;
    })
    .join('');

  renderizarBarraPaginacion('radar-mant-paginacion', {
    paginaActual: pag,
    totalPaginas,
    totalItems: listaFiltrada.length,
    inicio: inicioIdx + 1,
    fin: Math.min(listaFiltrada.length, inicioIdx + paginaItems.length),
    dataAction: 'radar-mant-pagina',
    etiqueta: 'recordatorios'
  });
}

export function cambiarPaginaRadarMant(nuevaPagina) {
  state.radarMantPagina = Math.max(1, parseInt(nuevaPagina, 10) || 1);
  renderizarAlertasMantenimiento();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

export async function marcarAvisoEnviado(servicioId, estadoEnviado) {
  try {
    const res = await fetchSeguro(`/api/servicios/${Number(servicioId)}/aviso-enviado`, {
      method: 'PUT',
      body: JSON.stringify({ enviado: Boolean(estadoEnviado) })
    });
    if (res.ok) {
      cargarAlertasMantenimiento();
      mostrarToast(estadoEnviado ? 'Recordatorio marcado como avisado.' : 'Recordatorio reabierto.', 'success', 2500);
    }
  } catch (error) {
    console.error('Error actualizando estado de aviso:', error);
  }
}

// --- SEGUIMIENTO POST-SERVICIO + RESEÑAS EN GOOGLE MAPS ---
export async function cargarPostServicio() {
  const seq = ++alertasPostSeq;
  const cont = document.getElementById('contenedor-postservicio');
  try {
    const res = await fetchSeguro('/api/alertas/post-servicio');
    if (!res.ok) return;
    const data = await leerJsonSeguro(res);
    if (seq !== alertasPostSeq) return;
    state.postServicioGlobal = Array.isArray(data) ? data : [];
    state.radarPostPagina = 1;
    renderizarPostServicio();
  } catch (err) {
    console.error('Error cargando post-servicio:', err);
    if (cont) {
      cont.innerHTML = '<p style="color: var(--text-muted); font-size: 0.9rem;">No se pudo cargar el seguimiento post-servicio.</p>';
    }
  }
}

export function renderizarPostServicio() {
  const cont = document.getElementById('contenedor-postservicio');
  const filtro = getValorElemento('filtro-postservicio-tipo', 'pendientes');
  const avisoLink = document.getElementById('postservicio-aviso-link');
  actualizarBadgeRadarMenu();

  if (avisoLink) {
    const tieneUrl = Boolean(String(state.configTallerGlobal.google_maps_review_url || '').trim());
    avisoLink.classList.toggle('hidden', tieneUrl);
  }

  if (!cont) return;

  const lista =
    filtro === 'pendientes'
      ? state.postServicioGlobal.filter(item => Number(item.seguimiento_enviado) === 0)
      : state.postServicioGlobal;

  if (lista.length === 0) {
    renderizarBarraPaginacion('radar-post-paginacion', { totalItems: 0 });
    cont.innerHTML =
      '<p style="color: var(--text-muted); font-size: 0.9rem;">⭐ No hay seguimientos post-servicio pendientes de los últimos 30 días.</p>';
    return;
  }

  const totalPaginas = Math.max(1, Math.ceil(lista.length / RADAR_POR_PAGINA));
  const pag = Math.max(1, Math.min(state.radarPostPagina || 1, totalPaginas));
  state.radarPostPagina = pag;
  const inicioIdx = (pag - 1) * RADAR_POR_PAGINA;
  const paginaItems = lista.slice(inicioIdx, inicioIdx + RADAR_POR_PAGINA);

  cont.innerHTML = paginaItems
    .map(item => {
      const yaEnviado = Number(item.seguimiento_enviado) === 1;
      const fechaEnt = item.fecha_entrega_efectiva || item.fecha_entrega || item.fecha;
      const diasDesdeEntrega = Math.max(0, -calcularDiasDiferencia(fechaEnt));
      const tieneTelValido = String(item.cliente_telefono || '').replace(/\D/g, '').length >= 7;
      const urlWa = tieneTelValido ? generarEnlaceWhatsAppPostServicio(item) : '';
      const badgeDias =
        diasDesdeEntrega >= 2
          ? `<span class="badge badge-Completado" style="margin-left: 8px;">⭐ Hace ${diasDesdeEntrega} día(s) — Momento ideal</span>`
          : `<span class="badge badge-warning" style="margin-left: 8px;">Entregado ${diasDesdeEntrega === 0 ? 'hoy' : 'ayer'}</span>`;

      return `
        <div class="alert-card ${yaEnviado ? '' : 'alert-proxima'}">
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
            <div>
              <strong>🚘 ${escapeHtml(item.marca)} ${escapeHtml(item.modelo)} (${Number(item.anio)}) — Placas: ${escapeHtml(item.placas)}</strong>
              ${badgeDias}
              ${yaEnviado ? '<span class="badge badge-Completado" style="margin-left: 6px;">✔ Seguimiento enviado</span>' : ''}
            </div>
            <div style="display: flex; gap: 8px; flex-wrap: wrap;">
              ${
                urlWa
                  ? `<a href="${urlWa}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-whatsapp" data-action="marcar-seguimiento" data-servicio-id="${Number(item.servicio_id)}" data-enviado="true">⭐ Pedir Reseña WA</a>`
                  : `<span class="badge badge-warning" title="Agrega un teléfono válido al cliente para enviar WhatsApp">Sin teléfono WA</span>`
              }
              ${
                !yaEnviado
                  ? `<button type="button" class="btn btn-secondary btn-sm" data-action="marcar-seguimiento" data-servicio-id="${Number(item.servicio_id)}" data-enviado="true">✔ Marcar Enviado</button>`
                  : `<button type="button" class="btn btn-secondary btn-sm" data-action="marcar-seguimiento" data-servicio-id="${Number(item.servicio_id)}" data-enviado="false">↩ Reabrir</button>`
              }
              <button type="button" class="btn btn-secondary btn-sm" data-action="ver-expediente" data-cliente-id="${Number(item.cliente_id)}">📂 Expediente</button>
            </div>
          </div>
          <p style="margin: 8px 0 4px 0; font-size: 0.9rem;">
            <strong>👤 Cliente:</strong> ${escapeHtml(item.cliente_nombre)} | 📞 <strong>Tel:</strong> ${escapeHtml(item.cliente_telefono)} | <strong>Entregado:</strong> ${escapeHtml(fechaEnt)} | <strong>Orden:</strong> #${Number(item.servicio_id)}
          </p>
          <p style="margin: 0; font-size: 0.86rem; color: var(--text-muted);">
            <strong>🔧 Trabajo realizado:</strong> ${escapeHtml(item.diagnostico)} ${item.mecanico_asignado ? `· 👨‍🔧 ${escapeHtml(item.mecanico_asignado)}` : ''}
          </p>
        </div>
      `;
    })
    .join('');

  renderizarBarraPaginacion('radar-post-paginacion', {
    paginaActual: pag,
    totalPaginas,
    totalItems: lista.length,
    inicio: inicioIdx + 1,
    fin: Math.min(lista.length, inicioIdx + paginaItems.length),
    dataAction: 'radar-post-pagina',
    etiqueta: 'seguimientos'
  });
}

export function cambiarPaginaRadarPost(nuevaPagina) {
  state.radarPostPagina = Math.max(1, parseInt(nuevaPagina, 10) || 1);
  renderizarPostServicio();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

export async function marcarSeguimientoEnviado(servicioId, estadoEnviado) {
  try {
    const res = await fetchSeguro(`/api/servicios/${Number(servicioId)}/seguimiento-enviado`, {
      method: 'PUT',
      body: JSON.stringify({ enviado: Boolean(estadoEnviado) })
    });
    if (res.ok) {
      cargarPostServicio();
      mostrarToast(
        estadoEnviado ? 'Seguimiento post-servicio marcado como enviado.' : 'Seguimiento reabierto.',
        'success',
        2500
      );
    }
  } catch (err) {
    console.error('Error actualizando seguimiento post-servicio:', err);
  }
}
