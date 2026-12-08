import { state } from './state.js';
import { fetchSeguro } from './api.js';
import {
  leerJsonSeguro,
  getValorElemento,
  escapeHtml,
  generarEnlaceWhatsApp
} from './utils.js';
import { mostrarToast } from './ui.js';

function calcularDiasDiferencia(fechaObjetivoStr) {
  const hoy = new Date();
  hoy.setHours(0, 0, 0, 0);
  const objetivo = new Date(fechaObjetivoStr + 'T00:00:00');
  const diffMs = objetivo - hoy;
  return Math.round(diffMs / (1000 * 60 * 60 * 24));
}

export async function cargarAlertasMantenimiento() {
  const contenedor = document.getElementById('contenedor-alertas');
  try {
    const res = await fetchSeguro('/api/alertas/mantenimiento');
    if (!res.ok) return;
    const data = await leerJsonSeguro(res);
    state.alertasMantenimientoGlobal = Array.isArray(data) ? data : [];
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
  const contadorEl = document.getElementById('contador-alertas');
  const tileContadorEl = document.getElementById('tile-contador-alertas');

  const pendientesCount = state.alertasMantenimientoGlobal.filter(a => Number(a.aviso_enviado) === 0).length;
  if (contadorEl) contadorEl.innerText = pendientesCount;
  if (tileContadorEl) tileContadorEl.innerText = pendientesCount;

  if (!contenedor) return;

  const listaFiltrada =
    filtro === 'pendientes'
      ? state.alertasMantenimientoGlobal.filter(a => Number(a.aviso_enviado) === 0)
      : state.alertasMantenimientoGlobal;

  if (listaFiltrada.length === 0) {
    contenedor.innerHTML =
      '<p style="color: var(--text-muted); font-size: 0.9rem;">✅ No hay recordatorios de mantenimiento pendientes por enviar en este momento.</p>';
    return;
  }

  contenedor.innerHTML = listaFiltrada
    .map(alerta => {
      const dias = calcularDiasDiferencia(alerta.proximo_servicio_fecha);
      const yaAvisado = Number(alerta.aviso_enviado) === 1;
      const urlWhatsApp = generarEnlaceWhatsApp(alerta);

      let etiquetaTiempo = '';
      let claseTarjeta = 'alert-card';

      if (dias < 0) {
        etiquetaTiempo = `🔴 Vencido hace ${Math.abs(dias)} día(s)`;
        claseTarjeta += ' alert-vencida';
      } else if (dias === 0) {
        etiquetaTiempo = '🔴 ¡Toca HOY!';
        claseTarjeta += ' alert-vencida';
      } else {
        etiquetaTiempo = `🟡 Próximo en ${dias} día(s)`;
        claseTarjeta += ' alert-proxima';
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
              <a href="${urlWhatsApp}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-whatsapp" data-action="marcar-aviso" data-servicio-id="${Number(alerta.servicio_id)}" data-enviado="true">💬 Enviar WhatsApp</a>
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
