import { state } from './state.js';
import { fetchSeguro } from './api.js';
import {
  obtenerFechaLocalISO,
  parseInspeccionDVI,
  contarResumenDVI,
  generarEnlaceWhatsAppDVI,
  getValorElemento,
  setValorElemento,
  leerJsonSeguro,
  escapeHtml
} from './utils.js';
import { mostrarToast } from './ui.js';
import { descargarInspeccionDVIPDF } from './pdf.js';

export const PUNTOS_DVI_PLANTILLA = [
  // Frenos y Llantas
  { id: 'balatas_del', categoria: 'Frenos y Llantas', nombre: 'Balatas / Pastillas delanteras' },
  { id: 'balatas_tras', categoria: 'Frenos y Llantas', nombre: 'Balatas / Zapatas traseras' },
  { id: 'discos_tambores', categoria: 'Frenos y Llantas', nombre: 'Discos / Tambores de freno' },
  { id: 'llantas_dibujo', categoria: 'Frenos y Llantas', nombre: 'Llantas (vida útil y presión)' },
  { id: 'liquido_frenos', categoria: 'Frenos y Llantas', nombre: 'Nivel y estado líquido de frenos' },
  // Motor y Fluidos
  { id: 'aceite_motor', categoria: 'Motor y Fluidos', nombre: 'Aceite de motor (nivel y condición)' },
  { id: 'anticongelante', categoria: 'Motor y Fluidos', nombre: 'Anticongelante / Radiador' },
  { id: 'bandas_mangueras', categoria: 'Motor y Fluidos', nombre: 'Bandas y mangueras de motor' },
  { id: 'filtro_aire', categoria: 'Motor y Fluidos', nombre: 'Filtro de aire / Cabina' },
  { id: 'fugas_motor', categoria: 'Motor y Fluidos', nombre: 'Fugas de aceite o fluidos' },
  // Suspensión y Dirección
  { id: 'amortiguadores', categoria: 'Suspensión y Dirección', nombre: 'Amortiguadores y bases' },
  { id: 'rotulas_terminales', categoria: 'Suspensión y Dirección', nombre: 'Rótulas, terminales y bujes' },
  { id: 'direccion_fluido', categoria: 'Suspensión y Dirección', nombre: 'Dirección hidráulica / Eléctrica' },
  { id: 'escape_soportes', categoria: 'Suspensión y Dirección', nombre: 'Sistema de escape y soportes' },
  // Eléctrico y Visibilidad
  { id: 'bateria_carga', categoria: 'Eléctrico y Visibilidad', nombre: 'Batería y alternador (carga)' },
  { id: 'luces_exteriores', categoria: 'Eléctrico y Visibilidad', nombre: 'Faros, direccionales y stops' },
  { id: 'limpiaparabrisas', categoria: 'Eléctrico y Visibilidad', nombre: 'Plumas limpiaparabrisas y chisgueteros' },
  { id: 'aire_acondicionado', categoria: 'Eléctrico y Visibilidad', nombre: 'Aire acondicionado / Calefacción' }
];

let contextoDviActual = null; // { servicio, vehiculo, cliente }
let onDviGuardadoCb = null;

export function registrarOnDviGuardado(fn) {
  onDviGuardadoCb = fn;
}

function construirPuntosDVIIniciales(dviGuardado) {
  const mapaExistente = new Map();
  if (dviGuardado && Array.isArray(dviGuardado.puntos)) {
    dviGuardado.puntos.forEach(p => mapaExistente.set(p.id, p));
  }
  return PUNTOS_DVI_PLANTILLA.map(tpl => {
    const prev = mapaExistente.get(tpl.id);
    return {
      id: tpl.id,
      categoria: tpl.categoria,
      nombre: tpl.nombre,
      estado: prev?.estado || 'na',
      nota: prev?.nota || ''
    };
  });
}

function leerEstadoFormularioDVI() {
  return {
    fecha: state.dviActual?.fecha || obtenerFechaLocalISO(),
    inspector: state.dviActual?.inspector || state.usuarioActual || 'taller',
    nivel_combustible: getValorElemento('dvi-combustible'),
    testigos_tablero: getValorElemento('dvi-testigos').trim(),
    accesorios: {
      llanta_refaccion: Boolean(document.getElementById('dvi-acc-refaccion')?.checked),
      gato_llave: Boolean(document.getElementById('dvi-acc-gato')?.checked),
      birlo_seguridad: Boolean(document.getElementById('dvi-acc-birlo')?.checked),
      tapetes: Boolean(document.getElementById('dvi-acc-tapetes')?.checked),
      estereo_pantalla: Boolean(document.getElementById('dvi-acc-estereo')?.checked),
      tarjeta_circulacion: Boolean(document.getElementById('dvi-acc-tarjeta')?.checked)
    },
    observaciones_generales: getValorElemento('dvi-observaciones').trim(),
    puntos: Array.isArray(state.dviActual?.puntos) ? state.dviActual.puntos : []
  };
}

function actualizarResumenYEnlaceDVI() {
  const dvi = leerEstadoFormularioDVI();
  const c = contarResumenDVI(dvi);
  const resEl = document.getElementById('dvi-resumen-semaforo');
  if (resEl) {
    resEl.innerHTML = `
      <span class="badge badge-Completado">🟢 ${c.verde}</span>
      <span class="badge badge-warning">🟡 ${c.amarillo}</span>
      <span class="badge badge-danger">🔴 ${c.rojo}</span>
    `;
  }

  const btnWa = document.getElementById('btn-dvi-whatsapp');
  if (btnWa && contextoDviActual) {
    btnWa.href = generarEnlaceWhatsAppDVI(
      dvi,
      contextoDviActual.servicio,
      contextoDviActual.cliente,
      contextoDviActual.vehiculo
    );
  }
}

function renderizarChecklistDVI() {
  const cont = document.getElementById('dvi-checklist-contenedor');
  if (!cont || !state.dviActual) return;

  const porCategoria = new Map();
  state.dviActual.puntos.forEach(p => {
    if (!porCategoria.has(p.categoria)) porCategoria.set(p.categoria, []);
    porCategoria.get(p.categoria).push(p);
  });

  cont.innerHTML = Array.from(porCategoria.entries())
    .map(([cat, puntos]) => {
      const filas = puntos
        .map(p => {
          const est = p.estado || 'na';
          return `
            <div class="dvi-item-row" data-dvi-id="${escapeHtml(p.id)}">
              <div class="dvi-item-name">${escapeHtml(p.nombre)}</div>
              <div class="dvi-status-group" role="group" aria-label="${escapeHtml(p.nombre)}">
                <button type="button" class="dvi-btn ${est === 'verde' ? 'active-verde' : ''}" data-action="dvi-estado" data-punto-id="${escapeHtml(p.id)}" data-estado="verde" title="En buen estado">🟢 Bien</button>
                <button type="button" class="dvi-btn ${est === 'amarillo' ? 'active-amarillo' : ''}" data-action="dvi-estado" data-punto-id="${escapeHtml(p.id)}" data-estado="amarillo" title="Vigilar / Próximo servicio">🟡 Vigilar</button>
                <button type="button" class="dvi-btn ${est === 'rojo' ? 'active-rojo' : ''}" data-action="dvi-estado" data-punto-id="${escapeHtml(p.id)}" data-estado="rojo" title="Atención urgente">🔴 Urgente</button>
                <button type="button" class="dvi-btn ${est === 'na' ? 'active-na' : ''}" data-action="dvi-estado" data-punto-id="${escapeHtml(p.id)}" data-estado="na" title="No aplica">N/A</button>
              </div>
              <input type="text" id="dvi-nota-${escapeHtml(p.id)}" name="dvi_nota_${escapeHtml(p.id)}" aria-label="Nota para ${escapeHtml(p.nombre)}" class="dvi-note-input js-dvi-note" data-punto-id="${escapeHtml(p.id)}" maxlength="200" value="${escapeHtml(p.nota || '')}" placeholder="Nota (ej. 3mm restantes)">
            </div>
          `;
        })
        .join('');

      return `
        <div class="dvi-cat-group">
          <div class="dvi-cat-title">${escapeHtml(cat)}</div>
          ${filas}
        </div>
      `;
    })
    .join('');

  actualizarResumenYEnlaceDVI();
}

export function abrirModalDVI(servicio, vehiculo, cliente) {
  if (!servicio) return;
  contextoDviActual = { servicio, vehiculo, cliente };
  const guardado = parseInspeccionDVI(servicio.inspeccion_dvi);

  state.dviActual = {
    fecha: guardado?.fecha || obtenerFechaLocalISO(),
    inspector: guardado?.inspector || state.usuarioActual || 'taller',
    puntos: construirPuntosDVIIniciales(guardado)
  };

  setValorElemento('dvi-servicio-id', Number(servicio.id));
  document.getElementById('modal-dvi-titulo').innerText = `🩺 Inspección Digital Multipunto — Orden #${Number(servicio.id)}`;
  const subEl = document.getElementById('dvi-subtitulo-auto');
  if (subEl) {
    subEl.innerText = `${vehiculo?.marca || ''} ${vehiculo?.modelo || ''} (${vehiculo?.anio || ''}) · Placas: ${vehiculo?.placas || 'N/A'} · Cliente: ${cliente?.nombre || ''}`;
  }

  setValorElemento('dvi-combustible', guardado?.nivel_combustible || '');
  setValorElemento('dvi-testigos', guardado?.testigos_tablero || '');
  setValorElemento('dvi-observaciones', guardado?.observaciones_generales || '');

  const acc = guardado?.accesorios || {};
  const setChk = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.checked = Boolean(val);
  };
  setChk('dvi-acc-refaccion', acc.llanta_refaccion);
  setChk('dvi-acc-gato', acc.gato_llave);
  setChk('dvi-acc-birlo', acc.birlo_seguridad);
  setChk('dvi-acc-tapetes', acc.tapetes);
  setChk('dvi-acc-estereo', acc.estereo_pantalla);
  setChk('dvi-acc-tarjeta', acc.tarjeta_circulacion);

  renderizarChecklistDVI();
  document.getElementById('modal-dvi')?.classList.remove('hidden');
}

export function cambiarEstadoPuntoDVI(puntoId, nuevoEstado) {
  if (!state.dviActual) return;
  const punto = state.dviActual.puntos.find(p => p.id === puntoId);
  if (!punto) return;
  punto.estado = nuevoEstado;

  const row = document.querySelector(`.dvi-item-row[data-dvi-id="${puntoId}"]`);
  if (row) {
    row.querySelectorAll('.dvi-btn').forEach(btn => {
      btn.classList.remove('active-verde', 'active-amarillo', 'active-rojo', 'active-na');
      if (btn.dataset.estado === nuevoEstado) {
        btn.classList.add(`active-${nuevoEstado}`);
      }
    });
  }
  actualizarResumenYEnlaceDVI();
}

export function actualizarNotaPuntoDVI(puntoId, texto) {
  if (!state.dviActual) return;
  const punto = state.dviActual.puntos.find(p => p.id === puntoId);
  if (punto) {
    punto.nota = String(texto || '').slice(0, 200);
    actualizarResumenYEnlaceDVI();
  }
}

export function refrescarEnlaceDVI() {
  actualizarResumenYEnlaceDVI();
}

export async function guardarInspeccionDVI(e) {
  e.preventDefault();
  const srvId = parseInt(getValorElemento('dvi-servicio-id'), 10);
  const btn = document.getElementById('btn-guardar-dvi');
  if (Number.isNaN(srvId)) return;

  const payload = leerEstadoFormularioDVI();

  if (btn) {
    btn.disabled = true;
    btn.innerText = 'Guardando...';
  }

  try {
    const res = await fetchSeguro(`/api/servicios/${srvId}/dvi`, {
      method: 'PUT',
      body: JSON.stringify({ inspeccion_dvi: payload })
    });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      if (contextoDviActual?.servicio) {
        contextoDviActual.servicio.inspeccion_dvi = JSON.stringify(payload);
      }
      mostrarToast(data.message || 'Inspección digital guardada.', 'success');
      if (onDviGuardadoCb) await onDviGuardadoCb();
    } else {
      mostrarToast(data.error || 'No se pudo guardar la inspección digital.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error guardando DVI:', err);
      mostrarToast('Error de conexión al guardar la inspección.', 'error');
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerText = '💾 Guardar Inspección';
    }
  }
}

export function descargarDviActualPDF() {
  if (!contextoDviActual) return;
  const dvi = leerEstadoFormularioDVI();
  descargarInspeccionDVIPDF(
    dvi,
    contextoDviActual.servicio,
    contextoDviActual.cliente,
    contextoDviActual.vehiculo
  );
}
