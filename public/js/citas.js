import { state } from './state.js';
import { fetchSeguro } from './api.js';
import {
  obtenerFechaLocalISO,
  obtenerNombreTaller,
  formatearTelefonoWhatsApp,
  esTelefonoValidoFrontend,
  getValorElemento,
  setValorElemento,
  leerJsonSeguro,
  escapeHtml,
  debounce
} from './utils.js';
import { cerrarModales, confirmarAccion, mostrarToast, renderizarBarraPaginacion } from './ui.js';
import { poblarSelectMecanicoFormulario } from './mecanicos.js';
import { cargarExpedienteCompleto, abrirHistorialVehiculo, abrirModalVehiculo } from './clientes.js';
import { abrirModalServicio } from './servicios.js';

const CITAS_POR_PAGINA = 12;

let citasListSeq = 0;
let citasSearchSeq = 0;

function sumarDiasFechaISO(fechaIso, dias) {
  const [y, m, d] = fechaIso.split('-').map(Number);
  const dt = new Date(y, m - 1, d + dias);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function obtenerHoraSugerida() {
  const ahora = new Date();
  let h = ahora.getHours() + 1;
  if (h < 9 || h > 18) h = 10;
  return `${String(h).padStart(2, '0')}:00`;
}

function claseEstadoCita(estado) {
  switch (estado) {
    case 'Cumplida':
      return 'cita-cumplida';
    case 'No cumplida':
      return 'cita-no-cumplida';
    default:
      return 'cita-programada';
  }
}

function badgeEstadoCita(estado) {
  switch (estado) {
    case 'Cumplida':
      return '<span class="badge badge-Completado">✅ Cumplida</span>';
    case 'No cumplida':
      return '<span class="badge badge-danger">❌ No cumplida</span>';
    default:
      return '<span class="badge badge-En-Proceso">🕒 Programada</span>';
  }
}

function generarEnlaceWhatsAppCita(cita) {
  const tel = formatearTelefonoWhatsApp(cita.cliente_telefono);
  if (!tel) return '';
  const taller = obtenerNombreTaller();
  const autoTxt = cita.vehiculo_desc
    ? ` para su ${cita.vehiculo_desc}${cita.placas ? ` (${cita.placas})` : ''}`
    : '';
  let msg = '';
  if (cita.estado === 'No cumplida') {
    msg = `Hola ${cita.cliente_nombre}, le saludamos de ${taller}. Notamos que no pudo asistir a su cita del ${cita.fecha} a las ${cita.hora}${autoTxt}. ¿Desea que reagendemos un nuevo horario para atenderle?`;
  } else if (cita.estado === 'Cumplida') {
    msg = `Hola ${cita.cliente_nombre}, gracias por asistir a su cita en ${taller}${autoTxt}. Quedamos a sus órdenes para cualquier duda sobre su servicio.`;
  } else {
    msg = `Hola ${cita.cliente_nombre}, le confirmamos su cita en ${taller} el día ${cita.fecha} a las ${cita.hora}${autoTxt}. Motivo: ${cita.motivo}. ¡Le esperamos!`;
  }
  return `https://wa.me/${tel}?text=${encodeURIComponent(msg)}`;
}

function actualizarBadgesCitas(conteos) {
  const c = conteos || {};
  const programadas = Number(c.programadas ?? c.activas) || 0;
  const navBadge = document.getElementById('nav-contador-citas');
  const tileBadge = document.getElementById('tile-contador-citas');

  if (navBadge) {
    navBadge.textContent = programadas;
    navBadge.classList.toggle('hidden', programadas === 0);
  }
  if (tileBadge) {
    tileBadge.textContent = programadas;
    tileBadge.classList.toggle('hidden', programadas === 0);
  }

  const mapKpis = {
    'cita-kpi-pendientes': programadas,
    'cita-kpi-cumplidas': Number(c.cumplidas) || 0,
    'cita-kpi-no-cumplidas': Number(c.no_cumplidas) || 0,
    'cita-tab-count-todas': Number(c.total) || 0,
    'cita-tab-count-programadas': programadas,
    'cita-tab-count-cumplidas': Number(c.cumplidas) || 0,
    'cita-tab-count-no-cumplidas': Number(c.no_cumplidas) || 0
  };

  Object.entries(mapKpis).forEach(([id, val]) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  });
}

function actualizarChipsRangoCitas(rango) {
  document.querySelectorAll('#citas-chips-rango [data-rango]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.rango === rango);
  });
}

function actualizarTabsEstadoCitas(estado) {
  document.querySelectorAll('#citas-tabs-estado [data-estado]').forEach((btn) => {
    const activa = btn.dataset.estado === estado;
    btn.classList.toggle('active', activa);
    btn.setAttribute('aria-selected', activa ? 'true' : 'false');
  });
}

export function aplicarRangoCitas(rango) {
  const hoy = obtenerFechaLocalISO();
  let desde = '';
  let hasta = '';

  if (rango === 'hoy') {
    desde = hoy;
    hasta = hoy;
  } else if (rango === '7dias') {
    desde = hoy;
    hasta = sumarDiasFechaISO(hoy, 7);
  } else if (rango === 'mes') {
    const [y, m] = hoy.split('-').map(Number);
    const ultimoDia = new Date(y, m, 0).getDate();
    desde = `${y}-${String(m).padStart(2, '0')}-01`;
    hasta = `${y}-${String(m).padStart(2, '0')}-${String(ultimoDia).padStart(2, '0')}`;
  } else {
    rango = 'todas';
  }

  state.citasRangoActivo = rango;
  setValorElemento('cita-filtro-desde', desde);
  setValorElemento('cita-filtro-hasta', hasta);
  actualizarChipsRangoCitas(rango);
  cargarCitas();
}

export function marcarRangoCitasPersonalizado() {
  state.citasRangoActivo = null;
  actualizarChipsRangoCitas(null);
}

export function cambiarEstadoTabCitas(estado) {
  state.citasEstadoTab = estado || 'todas';
  actualizarTabsEstadoCitas(state.citasEstadoTab);
  cargarCitas();
}

export async function cargarCitas(mostrarLoading = true) {
  const seq = ++citasListSeq;
  const cont = document.getElementById('citas-lista-contenedor');
  if (mostrarLoading && cont) {
    cont.innerHTML = '<p style="color: var(--text-muted); padding: 14px 0;">Cargando agenda de citas...</p>';
  }

  try {
    const params = new URLSearchParams();
    params.set('estado', state.citasEstadoTab || 'todas');
    const desde = getValorElemento('cita-filtro-desde');
    const hasta = getValorElemento('cita-filtro-hasta');
    const mecanico = getValorElemento('cita-filtro-mecanico') || 'todos';
    const q = getValorElemento('cita-filtro-buscar').trim();

    if (desde) params.set('desde', desde);
    if (hasta) params.set('hasta', hasta);
    if (mecanico && mecanico !== 'todos') params.set('mecanico', mecanico);
    if (q) params.set('q', q);

    const res = await fetchSeguro(`/api/citas?${params.toString()}`);
    if (seq !== citasListSeq) return;
    if (!res.ok) {
      const err = await leerJsonSeguro(res);
      if (cont) cont.innerHTML = `<p style="color: var(--kpi-red);">${escapeHtml(err.error || 'Error cargando citas.')}</p>`;
      return;
    }

    const data = await leerJsonSeguro(res);
    if (seq !== citasListSeq) return;
    state.citasGlobal = Array.isArray(data.items) ? data.items : [];
    state.citasConteosGlobal = data.conteos || {};
    state.citasPagina = 1;
    actualizarBadgesCitas(state.citasConteosGlobal);
    actualizarTabsEstadoCitas(state.citasEstadoTab || 'todas');
    renderizarListadoCitas();
  } catch (err) {
    if (seq !== citasListSeq) return;
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error cargando citas:', err);
      if (cont) cont.innerHTML = '<p style="color: var(--kpi-red);">Error de conexión al cargar la agenda de citas.</p>';
    }
  }
}

export const cargarCitasDebounced = debounce(() => cargarCitas(false), 260);

function renderizarListadoCitas() {
  const cont = document.getElementById('citas-lista-contenedor');
  if (!cont) return;

  const lista = state.citasGlobal || [];
  if (lista.length === 0) {
    renderizarBarraPaginacion('citas-paginacion', { totalItems: 0 });
    const etiquetaEstado =
      state.citasEstadoTab === 'Cumplida'
        ? 'citas cumplidas'
        : state.citasEstadoTab === 'No cumplida'
          ? 'citas no cumplidas'
          : state.citasEstadoTab === 'Programada'
            ? 'citas programadas'
            : 'citas registradas';
    cont.innerHTML = `
      <div class="cita-empty-state">
        <p style="margin: 0 0 8px 0; font-weight: 600; color: var(--text-strong);">No hay ${etiquetaEstado} para los filtros seleccionados.</p>
        <p style="margin: 0; font-size: 0.84rem; color: var(--text-muted);">Usa el botón <strong>+ Agendar Cita</strong> para programar una nueva cita (cliente existente o nuevo).</p>
      </div>
    `;
    return;
  }

  const totalPaginas = Math.max(1, Math.ceil(lista.length / CITAS_POR_PAGINA));
  const pag = Math.max(1, Math.min(state.citasPagina || 1, totalPaginas));
  state.citasPagina = pag;
  const inicioIdx = (pag - 1) * CITAS_POR_PAGINA;
  const paginaItems = lista.slice(inicioIdx, inicioIdx + CITAS_POR_PAGINA);

  const esAdmin = state.rolUsuario === 'admin';
  const hoy = obtenerFechaLocalISO();

  cont.innerHTML = `<div class="citas-grid">${paginaItems
    .map((c) => {
      const id = Number(c.id);
      const clsEstado = claseEstadoCita(c.estado);
      const badge = badgeEstadoCita(c.estado);
      const esHoy = c.fecha === hoy;
      const esVencidaActiva = c.estado === 'Programada' && c.fecha < hoy;
      const urlWa = generarEnlaceWhatsAppCita(c);
      const vecesReag = Number(c.veces_reagendada) || 0;
      const badgeReagendada =
        vecesReag > 0
          ? `<span class="badge badge-flotilla" title="Cita reagendada ${vecesReag} vez/veces">🔄 Reagendada ×${vecesReag}${c.fecha_anterior ? ` (antes ${escapeHtml(c.fecha_anterior)} ${escapeHtml(c.hora_anterior || '')})` : ''}</span>`
          : '';
      const badgeTiempo = esHoy
        ? '<span class="stay-pill stay-fresh">HOY</span>'
        : esVencidaActiva
          ? '<span class="stay-pill stay-urgent">Fecha pasada</span>'
          : '';

      const btnCrearOrden =
        c.cliente_id && (c.estado === 'Programada' || c.estado === 'Cumplida')
          ? `<button type="button" class="btn btn-sm" data-action="cita-convertir-orden" data-cita-id="${id}" title="Abrir Nueva Orden prellenada con los datos de esta cita">🔧 Crear Orden</button>`
          : '';
      const btnCumplida =
        c.estado === 'Programada'
          ? `<button type="button" class="btn btn-sm btn-approve" data-action="cita-cambiar-estado" data-cita-id="${id}" data-nuevo-estado="Cumplida">✅ Cumplida</button>`
          : '';
      const btnNoCumplida =
        c.estado === 'Programada'
          ? `<button type="button" class="btn btn-sm btn-danger" data-action="cita-cambiar-estado" data-cita-id="${id}" data-nuevo-estado="No cumplida">❌ No cumplida</button>`
          : '';
      const btnReagendar =
        c.estado === 'No cumplida' || c.estado === 'Programada'
          ? `<button type="button" class="btn btn-sm ${c.estado === 'No cumplida' ? 'btn-reagendar-destacado' : 'btn-secondary'}" data-action="cita-reagendar" data-cita-id="${id}">📅 Reagendar</button>`
          : '';
      const btnExpediente = c.cliente_id
        ? `<button type="button" class="btn btn-secondary btn-sm" data-action="ver-expediente" data-cliente-id="${Number(c.cliente_id)}">📂 Expediente</button>`
        : '';

      return `
        <article class="cita-card ${clsEstado}">
          <div class="cita-card-head">
            <div class="cita-datetime-group">
              <span class="cita-date-pill">📅 ${escapeHtml(c.fecha)}</span>
              <span class="cita-time-pill">🕒 ${escapeHtml(c.hora)}</span>
              ${badgeTiempo}
            </div>
            <div class="cita-badges-group">
              ${badge}
              ${badgeReagendada}
            </div>
          </div>

          <div class="cita-card-body">
            <div class="cita-client-row">
              <strong>${Number(c.es_flotilla) === 1 ? '🏢' : '👤'} ${escapeHtml(c.cliente_nombre)}</strong>
              <span class="cita-phone">📞 ${escapeHtml(c.cliente_telefono)}</span>
              ${c.placas ? `<span class="plate-pill">${escapeHtml(c.placas)}</span>` : ''}
              ${c.vehiculo_desc ? `<span class="cita-veh">🚘 ${escapeHtml(c.vehiculo_desc)}</span>` : ''}
            </div>
            <p class="cita-motivo"><strong>Servicio / Motivo:</strong> ${escapeHtml(c.motivo)}</p>
            <div class="cita-meta-row">
              ${c.mecanico_asignado ? `<span class="mechanic-pill">👨‍🔧 ${escapeHtml(c.mecanico_asignado)}</span>` : '<span style="color: var(--text-muted); font-size: 0.76rem;">Mecánico sin asignar</span>'}
              <span style="color: var(--text-muted); font-size: 0.76rem;">Folio Cita #${id} · Registró: ${escapeHtml(c.creado_por || 'Sistema')}${c.editado_por ? ` · Editó: ${escapeHtml(c.editado_por)}` : ''}</span>
            </div>
            ${c.notas ? `<p class="cita-notas">📝 ${escapeHtml(c.notas)}</p>` : ''}
          </div>

          <div class="cita-card-actions">
            ${btnCrearOrden}
            ${btnCumplida}
            ${btnNoCumplida}
            ${btnReagendar}
            ${urlWa ? `<a href="${urlWa}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-whatsapp">💬 WhatsApp</a>` : ''}
            ${btnExpediente}
            <button type="button" class="btn btn-secondary btn-sm" data-action="editar-cita" data-cita-id="${id}">✏️ Editar</button>
            ${esAdmin ? `<button type="button" class="btn btn-danger btn-sm" title="Eliminar cita (Admin)" data-action="eliminar-cita" data-cita-id="${id}">🗑️</button>` : ''}
          </div>
        </article>
      `;
    })
    .join('')}</div>`;

  renderizarBarraPaginacion('citas-paginacion', {
    paginaActual: pag,
    totalPaginas,
    totalItems: lista.length,
    inicio: inicioIdx + 1,
    fin: Math.min(lista.length, inicioIdx + paginaItems.length),
    dataAction: 'citas-pagina',
    etiqueta: 'citas'
  });
}

export function cambiarPaginaCitas(nuevaPagina) {
  state.citasPagina = Math.max(1, parseInt(nuevaPagina, 10) || 1);
  renderizarListadoCitas();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// Conversión directa en 1 clic: Cita -> Nueva Orden prellenada
export async function convertirCitaAOrden(citaId) {
  const cita = (state.citasGlobal || []).find((c) => Number(c.id) === Number(citaId));
  if (!cita) {
    mostrarToast('Cita no encontrada.', 'warning');
    return;
  }
  if (!cita.cliente_id) {
    mostrarToast('Esta cita no tiene un cliente vinculado.', 'warning');
    return;
  }

  await cargarExpedienteCompleto(cita.cliente_id, false);
  const vehiculos = Array.isArray(state.clienteDataGlobal?.vehiculos) ? state.clienteDataGlobal.vehiculos : [];

  let vehObjetivo = null;
  if (cita.vehiculo_id) {
    vehObjetivo = vehiculos.find((v) => Number(v.id) === Number(cita.vehiculo_id)) || null;
  }
  if (!vehObjetivo && cita.placas) {
    const plLower = String(cita.placas).trim().toLowerCase();
    vehObjetivo = vehiculos.find((v) => String(v.placas || '').trim().toLowerCase() === plLower) || null;
  }
  if (!vehObjetivo && vehiculos.length === 1) {
    vehObjetivo = vehiculos[0];
  }

  if (vehObjetivo) {
    abrirHistorialVehiculo(vehObjetivo.id);
    abrirModalServicio(vehObjetivo.id, null, {
      citaId: Number(cita.id),
      diagnostico: cita.motivo || '',
      trabajo_realizado: cita.notas ? `Notas de cita #${cita.id}: ${cita.notas}` : '',
      mecanico_asignado: cita.mecanico_asignado || ''
    });
    return;
  }

  // Si el cliente no tiene vehículo registrado o tiene varios sin especificar, lo llevamos al expediente con guía clara
  await cargarExpedienteCompleto(cita.cliente_id, true);
  if (vehiculos.length === 0) {
    mostrarToast(
      `El cliente "${cita.cliente_nombre}" aún no tiene vehículo registrado. Regístralo primero para generar la orden.`,
      'info',
      5000
    );
    abrirModalVehiculo();
    if (cita.placas) setValorElemento('veh-placas', cita.placas);
  } else {
    mostrarToast(
      'Selecciona el vehículo del cliente en su expediente para crear la orden desde esta cita.',
      'info',
      4500
    );
  }
}

// --- MODAL AGENDAR / EDITAR CITA ---
export function cambiarTipoClienteCita(tipo) {
  const modo = tipo === 'nuevo' ? 'nuevo' : 'existente';
  setValorElemento('cita-tipo-cliente', modo);

  document.querySelectorAll('#cita-tipo-selector [data-tipo]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tipo === modo);
  });

  document.getElementById('cita-bloque-existente')?.classList.toggle('hidden', modo !== 'existente');
  document.getElementById('cita-bloque-nuevo')?.classList.toggle('hidden', modo !== 'nuevo');
  document.getElementById('cita-vehiculo-manual-row')?.classList.toggle('hidden', modo === 'nuevo');

  const inputNombre = document.getElementById('cita-nuevo-nombre');
  const inputTel = document.getElementById('cita-nuevo-telefono');
  if (inputNombre) inputNombre.required = modo === 'nuevo';
  if (inputTel) inputTel.required = modo === 'nuevo';

  if (modo === 'existente') {
    setTimeout(() => document.getElementById('cita-buscar-cliente')?.focus(), 40);
  } else {
    setTimeout(() => document.getElementById('cita-nuevo-nombre')?.focus(), 40);
  }
}

export function abrirModalCita(citaEditar = null) {
  const form = document.getElementById('form-cita');
  form?.reset();
  state.citaBusquedaResultados = [];
  state.citaClienteSeleccionado = null;

  const tituloEl = document.getElementById('modal-cita-titulo');
  const tipoWrap = document.getElementById('cita-tipo-selector-wrap');
  const bloqueExistente = document.getElementById('cita-bloque-existente');
  const bloqueNuevo = document.getElementById('cita-bloque-nuevo');
  const bloqueEditarCli = document.getElementById('cita-bloque-editar-cliente');
  const resultadosEl = document.getElementById('cita-resultados-clientes');
  const cardSel = document.getElementById('cita-cliente-seleccionado-card');

  if (resultadosEl) resultadosEl.innerHTML = '';
  if (cardSel) {
    cardSel.innerHTML = '';
    cardSel.classList.add('hidden');
  }

  const selVeh = document.getElementById('cita-vehiculo-select');
  if (selVeh) {
    selVeh.innerHTML = '<option value="">-- Selecciona un vehículo o captura abajo --</option>';
  }

  if (citaEditar) {
    if (tituloEl) tituloEl.textContent = `✏️ Editar Cita #${Number(citaEditar.id)}`;
    setValorElemento('cita-edit-id', Number(citaEditar.id));
    setValorElemento('cita-cliente-id', citaEditar.cliente_id || '');
    setValorElemento('cita-tipo-cliente', 'existente');

    tipoWrap?.classList.add('hidden');
    bloqueExistente?.classList.add('hidden');
    bloqueNuevo?.classList.add('hidden');
    document.getElementById('cita-vehiculo-manual-row')?.classList.remove('hidden');
    if (bloqueEditarCli) {
      bloqueEditarCli.classList.remove('hidden');
      bloqueEditarCli.innerHTML = `
        <strong>👤 ${escapeHtml(citaEditar.cliente_nombre)}</strong>
        <span style="color: var(--text-muted);"> · 📞 ${escapeHtml(citaEditar.cliente_telefono)}</span>
      `;
    }

    const inputNombre = document.getElementById('cita-nuevo-nombre');
    const inputTel = document.getElementById('cita-nuevo-telefono');
    if (inputNombre) inputNombre.required = false;
    if (inputTel) inputTel.required = false;

    setValorElemento('cita-fecha', citaEditar.fecha || obtenerFechaLocalISO());
    setValorElemento('cita-hora', citaEditar.hora || '10:00');
    setValorElemento('cita-estado', citaEditar.estado || 'Programada');
    const formCita = document.getElementById('form-cita');
    if (formCita) {
      formCita.dataset.origFecha = citaEditar.fecha || '';
      formCita.dataset.origHora = citaEditar.hora || '';
      formCita.dataset.origEstado = citaEditar.estado || 'Programada';
    }
    document.getElementById('cita-estado-wrap')?.classList.remove('hidden');
    poblarSelectMecanicoFormulario('cita-mecanico', citaEditar.mecanico_asignado || '');
    setValorElemento('cita-motivo', citaEditar.motivo || '');
    setValorElemento('cita-notas', citaEditar.notas || '');
    setValorElemento('cita-vehiculo-desc', citaEditar.vehiculo_desc || '');
    setValorElemento('cita-placas', citaEditar.placas || '');
  } else {
    if (tituloEl) tituloEl.textContent = '📅 Agendar Nueva Cita';
    setValorElemento('cita-edit-id', '');
    setValorElemento('cita-cliente-id', '');

    tipoWrap?.classList.remove('hidden');
    bloqueEditarCli?.classList.add('hidden');
    document.getElementById('cita-estado-wrap')?.classList.add('hidden');

    setValorElemento('cita-fecha', obtenerFechaLocalISO());
    setValorElemento('cita-hora', obtenerHoraSugerida());
    setValorElemento('cita-estado', 'Programada');
    poblarSelectMecanicoFormulario('cita-mecanico', '');
    cambiarTipoClienteCita('existente');
  }

  const modal = document.getElementById('modal-cita');
  modal?.classList.remove('hidden');
  const content = modal?.querySelector('.modal-content');
  if (content) content.scrollTop = 0;
}

function normalizarClaveVehiculo(txt) {
  return String(txt || '').toLowerCase().replace(/[\s-]+/g, '').trim();
}

function buscarVehiculoCoincidente(vehiculos, terminoRaw) {
  if (!Array.isArray(vehiculos) || vehiculos.length === 0) return null;
  const termino = String(terminoRaw || '').trim().toLowerCase();
  const clave = normalizarClaveVehiculo(terminoRaw);
  if (!clave || clave.length < 2) return null;

  // 1. Coincidencia exacta de placa o VIN
  const exacto = vehiculos.find((v) => {
    const pl = normalizarClaveVehiculo(v.placas);
    const vin = normalizarClaveVehiculo(v.vin);
    return (pl && pl === clave) || (vin && vin === clave);
  });
  if (exacto) return exacto;

  // 2. Coincidencia parcial de placa o VIN
  const parcialPlaca = vehiculos.find((v) => {
    const pl = normalizarClaveVehiculo(v.placas);
    const vin = normalizarClaveVehiculo(v.vin);
    return (pl && pl.includes(clave)) || (vin && vin.includes(clave));
  });
  if (parcialPlaca) return parcialPlaca;

  // 3. Coincidencia por marca / modelo / año
  const porModelo = vehiculos.find((v) =>
    `${v.marca || ''} ${v.modelo || ''} ${v.anio || ''}`.toLowerCase().includes(termino)
  );
  return porModelo || null;
}

async function ejecutarBusquedaClientesCita() {
  const seq = ++citasSearchSeq;
  const q = getValorElemento('cita-buscar-cliente').trim();
  const cont = document.getElementById('cita-resultados-clientes');
  if (!cont) return;

  if (q.length < 2) {
    state.citaBusquedaResultados = [];
    cont.innerHTML = '';
    return;
  }

  cont.innerHTML = '<div class="cita-search-hint">Buscando clientes...</div>';
  try {
    const res = await fetchSeguro(`/api/clientes/buscar?q=${encodeURIComponent(q)}`);
    if (seq !== citasSearchSeq || state.citaClienteSeleccionado) return;
    if (!res.ok) {
      cont.innerHTML = '';
      return;
    }
    const clientes = await leerJsonSeguro(res);
    if (seq !== citasSearchSeq || state.citaClienteSeleccionado) return;
    state.citaBusquedaResultados = Array.isArray(clientes) ? clientes : [];

    if (state.citaBusquedaResultados.length === 0) {
      cont.innerHTML = `
        <div class="cita-search-empty">
          No se encontró ningún cliente con "${escapeHtml(q)}".
          <button type="button" class="btn btn-sm" style="margin-left: 8px;" data-action="cita-tipo-cliente" data-tipo="nuevo">+ Registrarlo como Cliente Nuevo</button>
        </div>
      `;
      return;
    }

    cont.innerHTML = state.citaBusquedaResultados
      .slice(0, 8)
      .map((cli) => {
        const vehList = Array.isArray(cli.vehiculos) ? cli.vehiculos : [];
        const vehMatch = buscarVehiculoCoincidente(vehList, q);
        const vehIdPref = vehMatch ? Number(vehMatch.id) : '';
        const vehsTexto = vehList
          .map((v) => {
            const label = `${v.marca} ${v.modelo} (${v.placas})`;
            return vehMatch && Number(v.id) === Number(vehMatch.id)
              ? `<strong>${escapeHtml(label)} ✓</strong>`
              : escapeHtml(label);
          })
          .join(', ');

        const chipsVehs =
          vehList.length > 1
            ? `<div style="display: flex; gap: 6px; flex-wrap: wrap; margin-top: 6px;">
                ${vehList
                  .map((v) => {
                    const esMatch = vehMatch && Number(v.id) === Number(vehMatch.id);
                    return `<button type="button" class="btn btn-sm ${esMatch ? '' : 'btn-secondary'}" data-action="cita-seleccionar-cliente" data-cliente-id="${Number(cli.id)}" data-vehiculo-id="${Number(v.id)}" style="font-size: 0.75rem; padding: 3px 8px;">🚘 ${escapeHtml(v.marca)} ${escapeHtml(v.modelo)} · ${escapeHtml(v.placas)}${esMatch ? ' ✓' : ''}</button>`;
                  })
                  .join('')}
               </div>`
            : '';

        return `
          <div class="cita-search-item" style="display: block;">
            <button type="button" style="all: unset; display: block; width: 100%; cursor: pointer;" data-action="cita-seleccionar-cliente" data-cliente-id="${Number(cli.id)}" ${vehIdPref ? `data-vehiculo-id="${vehIdPref}"` : ''}>
              <div>
                <strong>${Number(cli.es_flotilla) === 1 ? '🏢 ' : '👤 '}${escapeHtml(cli.nombre)}</strong>
                <span class="cita-search-tel">📞 ${escapeHtml(cli.telefono)}</span>
              </div>
              <div class="cita-search-vehs">${vehsTexto ? `🚘 ${vehsTexto}` : 'Sin vehículos registrados aún'}</div>
            </button>
            ${chipsVehs}
          </div>
        `;
      })
      .join('');
  } catch (err) {
    cont.innerHTML = '';
  }
}

export const buscarClientesParaCitaDebounced = debounce(ejecutarBusquedaClientesCita, 240);

export function seleccionarClienteParaCita(clienteId, vehiculoIdPreferido = null) {
  const cli = (state.citaBusquedaResultados || []).find((c) => Number(c.id) === Number(clienteId));
  if (!cli) return;

  const terminoBuscado = getValorElemento('cita-buscar-cliente').trim();
  state.citaClienteSeleccionado = cli;
  setValorElemento('cita-cliente-id', Number(cli.id));

  const resEl = document.getElementById('cita-resultados-clientes');
  if (resEl) resEl.innerHTML = '';

  const cardSel = document.getElementById('cita-cliente-seleccionado-card');
  if (cardSel) {
    cardSel.classList.remove('hidden');
    cardSel.innerHTML = `
      <div class="cita-selected-info">
        <div>
          <strong>✅ ${Number(cli.es_flotilla) === 1 ? '🏢 ' : '👤 '}${escapeHtml(cli.nombre)}</strong>
          <div style="font-size: 0.82rem; color: var(--text-muted);">📞 ${escapeHtml(cli.telefono)}${cli.email ? ` · ✉️ ${escapeHtml(cli.email)}` : ''}</div>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" data-action="cita-limpiar-cliente">Cambiar</button>
      </div>
    `;
  }

  const selVeh = document.getElementById('cita-vehiculo-select');
  const vehiculos = Array.isArray(cli.vehiculos) ? cli.vehiculos : [];
  if (selVeh) {
    selVeh.innerHTML =
      '<option value="">-- Sin vehículo específico / Otro --</option>' +
      vehiculos
        .map(
          (v) =>
            `<option value="${Number(v.id)}" data-desc="${escapeHtml(`${v.marca} ${v.modelo} (${v.anio})`)}" data-placas="${escapeHtml(v.placas)}">${escapeHtml(`${v.marca} ${v.modelo} (${v.anio}) — ${v.placas}`)}</option>`
        )
        .join('');

    if (vehiculos.length > 0) {
      let vehObjetivo = null;
      if (vehiculoIdPreferido) {
        vehObjetivo = vehiculos.find((v) => Number(v.id) === Number(vehiculoIdPreferido)) || null;
      }
      if (!vehObjetivo && terminoBuscado) {
        vehObjetivo = buscarVehiculoCoincidente(vehiculos, terminoBuscado);
      }
      if (!vehObjetivo) {
        vehObjetivo = vehiculos[0];
      }
      selVeh.value = String(vehObjetivo.id);
      sincronizarVehiculoCitaSelect();
    } else {
      setValorElemento('cita-vehiculo-desc', '');
      setValorElemento('cita-placas', '');
    }
  }
}

export function sincronizarVehiculoCitaSelect() {
  const selVeh = document.getElementById('cita-vehiculo-select');
  if (!selVeh) return;
  const opt = selVeh.options[selVeh.selectedIndex];
  if (opt && opt.value) {
    setValorElemento('cita-vehiculo-desc', opt.dataset.desc || '');
    setValorElemento('cita-placas', opt.dataset.placas || '');
  } else {
    setValorElemento('cita-vehiculo-desc', '');
    setValorElemento('cita-placas', '');
  }
}

export function sincronizarEstadoSiReagendadaEnEdicion() {
  const editId = parseInt(getValorElemento('cita-edit-id'), 10);
  if (Number.isNaN(editId) || editId <= 0) return;
  const form = document.getElementById('form-cita');
  if (!form || form.dataset.origEstado !== 'No cumplida') return;
  const fechaActual = getValorElemento('cita-fecha').trim();
  const horaActual = getValorElemento('cita-hora').trim();
  const estadoSel = getValorElemento('cita-estado');
  if (
    estadoSel === 'No cumplida' &&
    (fechaActual !== (form.dataset.origFecha || '') || horaActual !== (form.dataset.origHora || ''))
  ) {
    setValorElemento('cita-estado', 'Programada');
  }
}

export function limpiarClienteSeleccionadoCita() {
  state.citaClienteSeleccionado = null;
  setValorElemento('cita-cliente-id', '');
  setValorElemento('cita-buscar-cliente', '');
  setValorElemento('cita-vehiculo-desc', '');
  setValorElemento('cita-placas', '');
  const cardSel = document.getElementById('cita-cliente-seleccionado-card');
  if (cardSel) {
    cardSel.innerHTML = '';
    cardSel.classList.add('hidden');
  }
  const selVeh = document.getElementById('cita-vehiculo-select');
  if (selVeh) selVeh.innerHTML = '<option value="">-- Selecciona un vehículo o captura abajo --</option>';
  document.getElementById('cita-buscar-cliente')?.focus();
}

export async function guardarCita(e) {
  e.preventDefault();
  const editId = parseInt(getValorElemento('cita-edit-id'), 10);
  const tipoCliente = getValorElemento('cita-tipo-cliente') || 'existente';
  const btn = document.getElementById('btn-guardar-cita');

  const payload = {
    fecha: getValorElemento('cita-fecha'),
    hora: getValorElemento('cita-hora'),
    estado: editId ? getValorElemento('cita-estado') || 'Programada' : 'Programada',
    mecanico_asignado: getValorElemento('cita-mecanico').trim(),
    motivo: getValorElemento('cita-motivo').trim(),
    notas: getValorElemento('cita-notas').trim(),
    vehiculo_desc: getValorElemento('cita-vehiculo-desc').trim(),
    placas: getValorElemento('cita-placas').trim().toUpperCase()
  };

  if (!editId) {
    payload.tipo_cliente = tipoCliente;
    if (tipoCliente === 'existente') {
      const cliId = parseInt(getValorElemento('cita-cliente-id'), 10);
      if (Number.isNaN(cliId) || cliId <= 0) {
        mostrarToast('Busca y selecciona un cliente existente, o cambia a "Cliente Nuevo".', 'warning');
        return;
      }
      payload.cliente_id = cliId;
      const vehId = parseInt(getValorElemento('cita-vehiculo-select'), 10);
      if (!Number.isNaN(vehId) && vehId > 0) {
        payload.vehiculo_id = vehId;
      }
    } else {
      payload.cliente_nombre = getValorElemento('cita-nuevo-nombre').trim();
      payload.cliente_telefono = getValorElemento('cita-nuevo-telefono').trim();
      if (!esTelefonoValidoFrontend(payload.cliente_telefono)) {
        mostrarToast('Ingresa un teléfono válido de 10 dígitos (ej. 998 123 4567) para el nuevo cliente.', 'warning', 4500);
        document.getElementById('cita-nuevo-telefono')?.focus();
        return;
      }
      payload.cliente_email = getValorElemento('cita-nuevo-email').trim();
      payload.veh_marca = getValorElemento('cita-nuevo-veh-marca').trim();
      payload.veh_modelo = getValorElemento('cita-nuevo-veh-modelo').trim();
      payload.veh_anio = getValorElemento('cita-nuevo-veh-anio').trim();
      payload.veh_placas = getValorElemento('cita-nuevo-veh-placas').trim().toUpperCase();
    }
  }

  try {
    if (btn) btn.disabled = true;
    const url = editId ? `/api/citas/${editId}` : '/api/citas';
    const method = editId ? 'PUT' : 'POST';

    const res = await fetchSeguro(url, {
      method,
      body: JSON.stringify(payload)
    });
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      mostrarToast(data.error || 'No se pudo guardar la cita.', 'error', 5000);
      return;
    }

    cerrarModales();
    mostrarToast(data.message || 'Cita guardada correctamente.', 'success', 3800);
    if (data.reactivada && state.citasEstadoTab === 'No cumplida') {
      state.citasEstadoTab = 'Programada';
      actualizarTabsEstadoCitas('Programada');
    }
    await cargarCitas();
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error guardando cita:', err);
      mostrarToast('Error de conexión al guardar la cita.', 'error');
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

export async function cambiarEstadoCita(id, nuevoEstado) {
  try {
    const res = await fetchSeguro(`/api/citas/${Number(id)}/estado`, {
      method: 'PUT',
      body: JSON.stringify({ estado: nuevoEstado })
    });
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      mostrarToast(data.error || 'No se pudo actualizar el estado de la cita.', 'error');
      return;
    }
    mostrarToast(data.message || `Cita marcada como ${nuevoEstado}.`, 'success', 2600);
    await cargarCitas(false);
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error actualizando estado de cita:', err);
      mostrarToast('Error de conexión al actualizar el estado.', 'error');
    }
  }
}

export function editarCitaPorId(id) {
  const cita = (state.citasGlobal || []).find((c) => Number(c.id) === Number(id));
  if (!cita) return;
  abrirModalCita(cita);
}

export function abrirModalReagendarCita(id) {
  const cita = (state.citasGlobal || []).find((c) => Number(c.id) === Number(id));
  if (!cita) return;

  document.getElementById('form-reagendar-cita')?.reset();
  setValorElemento('reagendar-cita-id', Number(cita.id));

  const resumenEl = document.getElementById('reagendar-cita-resumen');
  if (resumenEl) {
    resumenEl.innerHTML = `
      <div><strong>👤 ${escapeHtml(cita.cliente_nombre)}</strong> · 📞 ${escapeHtml(cita.cliente_telefono)}</div>
      <div style="font-size: 0.82rem; color: var(--text-muted); margin-top: 3px;">
        Cita original: <strong>${escapeHtml(cita.fecha)} ${escapeHtml(cita.hora)}</strong> · Estado actual: <strong>${escapeHtml(cita.estado)}</strong>
        ${cita.vehiculo_desc ? ` · 🚘 ${escapeHtml(cita.vehiculo_desc)}` : ''}
      </div>
    `;
  }

  setValorElemento('reagendar-fecha', sumarDiasFechaISO(obtenerFechaLocalISO(), 1));
  setValorElemento('reagendar-hora', cita.hora || '10:00');
  poblarSelectMecanicoFormulario('reagendar-mecanico', cita.mecanico_asignado || '');
  setValorElemento('reagendar-notas', '');

  document.getElementById('modal-reagendar-cita')?.classList.remove('hidden');
}

export async function confirmarReagendarCita(e) {
  e.preventDefault();
  const id = parseInt(getValorElemento('reagendar-cita-id'), 10);
  const btn = document.getElementById('btn-confirmar-reagendar');
  if (Number.isNaN(id)) return;

  const payload = {
    nueva_fecha: getValorElemento('reagendar-fecha'),
    nueva_hora: getValorElemento('reagendar-hora'),
    mecanico_asignado: getValorElemento('reagendar-mecanico').trim(),
    notas: getValorElemento('reagendar-notas').trim()
  };

  try {
    if (btn) btn.disabled = true;
    const res = await fetchSeguro(`/api/citas/${id}/reagendar`, {
      method: 'PUT',
      body: JSON.stringify(payload)
    });
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      mostrarToast(data.error || 'No se pudo reagendar la cita.', 'error');
      return;
    }

    cerrarModales();
    mostrarToast(
      data.message || `Cita #${id} reagendada y activada como Programada.`,
      'success',
      4000
    );
    if (state.citasEstadoTab === 'No cumplida') {
      state.citasEstadoTab = 'Programada';
      actualizarTabsEstadoCitas('Programada');
    }
    await cargarCitas();
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error reagendando cita:', err);
      mostrarToast('Error de conexión al reagendar la cita.', 'error');
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

export async function eliminarCitaPorId(id) {
  const ok = await confirmarAccion({
    titulo: 'Eliminar cita',
    mensaje: '¿Seguro que deseas eliminar esta cita de forma permanente?',
    textoConfirmar: 'Sí, eliminar',
    peligroso: true
  });
  if (!ok) return;

  try {
    const res = await fetchSeguro(`/api/citas/${Number(id)}`, { method: 'DELETE' });
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      mostrarToast(data.error || 'No se pudo eliminar la cita.', 'error');
      return;
    }
    mostrarToast('Cita eliminada correctamente.', 'success');
    await cargarCitas(false);
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error eliminando cita:', err);
      mostrarToast('Error de conexión al eliminar la cita.', 'error');
    }
  }
}
