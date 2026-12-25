import { state } from './state.js';
import { fetchSeguro } from './api.js';
import { leerJsonSeguro, escapeHtml } from './utils.js';

/**
 * Pobla un <select> de asignación de mecánico en formularios (Órdenes / Citas)
 * exclusivamente desde el catálogo oficial de Configuración del Taller.
 * Si se está editando un registro histórico cuyo mecánico ya fue dado de baja,
 * conserva esa opción marcada como "(histórico / baja)" sin crear mecánicos nuevos.
 */
export function poblarSelectMecanicoFormulario(selectId, valorActual = '', hintId = '') {
  const sel = document.getElementById(selectId);
  if (!sel) return;

  const lista = Array.isArray(state.listaMecanicosGlobal) ? state.listaMecanicosGlobal : [];
  const actualLimpio = String(valorActual || '').trim();
  const actualLower = actualLimpio.toLowerCase();

  let valorCanonico = '';
  const opciones = ['<option value="">-- Sin asignar --</option>'];

  lista.forEach((nombre) => {
    const limpio = String(nombre || '').trim();
    if (!limpio) return;
    if (actualLower && limpio.toLowerCase() === actualLower) {
      valorCanonico = limpio;
    }
    opciones.push(`<option value="${escapeHtml(limpio)}">👨‍🔧 ${escapeHtml(limpio)}</option>`);
  });

  if (actualLimpio && !valorCanonico) {
    opciones.push(
      `<option value="${escapeHtml(actualLimpio)}">👨‍🔧 ${escapeHtml(actualLimpio)} (histórico / baja)</option>`
    );
    valorCanonico = actualLimpio;
  }

  sel.innerHTML = opciones.join('');
  sel.value = valorCanonico;

  if (hintId) {
    const hintEl = document.getElementById(hintId);
    if (hintEl) {
      hintEl.textContent =
        lista.length === 0
          ? 'Sin mecánicos registrados aún. Agrégalos en ⚙️ Configuración del Taller.'
          : 'Solo mecánicos del catálogo en ⚙️ Configuración del Taller.';
    }
  }
}

export async function cargarListaMecanicos() {
  try {
    const res = await fetchSeguro('/api/mecanicos/lista');
    if (!res.ok) return;
    const lista = await leerJsonSeguro(res);
    state.listaMecanicosGlobal = Array.isArray(lista) ? lista : [];

    // Datalist informativo únicamente para "Responsable" en Gastos del Taller
    const datalist = document.getElementById('datalist-mecanicos');
    if (datalist) {
      datalist.innerHTML = state.listaMecanicosGlobal
        .map((nombre) => `<option value="${escapeHtml(nombre)}"></option>`)
        .join('');
    }

    // Menús desplegables estrictos en formularios de Órdenes y Citas
    poblarSelectMecanicoFormulario(
      'srv-mecanico',
      document.getElementById('srv-mecanico')?.value || '',
      'srv-mecanico-hint'
    );
    poblarSelectMecanicoFormulario('cita-mecanico', document.getElementById('cita-mecanico')?.value || '');
    poblarSelectMecanicoFormulario('reagendar-mecanico', document.getElementById('reagendar-mecanico')?.value || '');

    const selRepMecanico = document.getElementById('rep-mecanico');
    if (selRepMecanico) {
      const seleccionPrevia = selRepMecanico.value || 'todos';
      selRepMecanico.innerHTML = `
        <option value="todos">Todos los mecánicos</option>
        <option value="__SIN_ASIGNAR__">Sin asignar</option>
        ${state.listaMecanicosGlobal
          .map((nombre) => `<option value="${escapeHtml(nombre)}">${escapeHtml(nombre)}</option>`)
          .join('')}
      `;
      const existe = Array.from(selRepMecanico.options).some((opt) => opt.value === seleccionPrevia);
      selRepMecanico.value = existe ? seleccionPrevia : 'todos';
    }

    const selPatioMecanico = document.getElementById('patio-filtro-mecanico');
    if (selPatioMecanico) {
      const seleccionPreviaPatio = selPatioMecanico.value || 'todos';
      selPatioMecanico.innerHTML = `
        <option value="todos">👨‍🔧 Todos los mecánicos</option>
        <option value="__SIN_ASIGNAR__">Sin asignar</option>
        ${state.listaMecanicosGlobal
          .map((nombre) => `<option value="${escapeHtml(nombre)}">👨‍🔧 ${escapeHtml(nombre)}</option>`)
          .join('')}
      `;
      const existePatio = Array.from(selPatioMecanico.options).some((opt) => opt.value === seleccionPreviaPatio);
      selPatioMecanico.value = existePatio ? seleccionPreviaPatio : 'todos';
    }

    const selCitaMecanico = document.getElementById('cita-filtro-mecanico');
    if (selCitaMecanico) {
      const seleccionPreviaCita = selCitaMecanico.value || 'todos';
      selCitaMecanico.innerHTML = `
        <option value="todos">Todos los mecánicos</option>
        <option value="__SIN_ASIGNAR__">Sin asignar</option>
        ${state.listaMecanicosGlobal
          .map((nombre) => `<option value="${escapeHtml(nombre)}">${escapeHtml(nombre)}</option>`)
          .join('')}
      `;
      const existeCita = Array.from(selCitaMecanico.options).some((opt) => opt.value === seleccionPreviaCita);
      selCitaMecanico.value = existeCita ? seleccionPreviaCita : 'todos';
    }
  } catch (e) {}
}
