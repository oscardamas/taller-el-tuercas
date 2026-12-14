import { state } from './state.js';
import { fetchSeguro } from './api.js';
import { leerJsonSeguro, escapeHtml } from './utils.js';

export async function cargarListaMecanicos() {
  try {
    const res = await fetchSeguro('/api/mecanicos/lista');
    if (!res.ok) return;
    const lista = await leerJsonSeguro(res);
    state.listaMecanicosGlobal = Array.isArray(lista) ? lista : [];

    const datalist = document.getElementById('datalist-mecanicos');
    if (datalist) {
      datalist.innerHTML = state.listaMecanicosGlobal
        .map(nombre => `<option value="${escapeHtml(nombre)}"></option>`)
        .join('');
    }

    const selRepMecanico = document.getElementById('rep-mecanico');
    if (selRepMecanico) {
      const seleccionPrevia = selRepMecanico.value || 'todos';
      selRepMecanico.innerHTML = `
        <option value="todos">Todos los mecánicos</option>
        <option value="__SIN_ASIGNAR__">Sin asignar</option>
        ${state.listaMecanicosGlobal
          .map(nombre => `<option value="${escapeHtml(nombre)}">${escapeHtml(nombre)}</option>`)
          .join('')}
      `;
      const existe = Array.from(selRepMecanico.options).some(opt => opt.value === seleccionPrevia);
      selRepMecanico.value = existe ? seleccionPrevia : 'todos';
    }

    const selPatioMecanico = document.getElementById('patio-filtro-mecanico');
    if (selPatioMecanico) {
      const seleccionPreviaPatio = selPatioMecanico.value || 'todos';
      selPatioMecanico.innerHTML = `
        <option value="todos">👨‍🔧 Todos los mecánicos</option>
        <option value="__SIN_ASIGNAR__">Sin asignar</option>
        ${state.listaMecanicosGlobal
          .map(nombre => `<option value="${escapeHtml(nombre)}">👨‍🔧 ${escapeHtml(nombre)}</option>`)
          .join('')}
      `;
      const existePatio = Array.from(selPatioMecanico.options).some(opt => opt.value === seleccionPreviaPatio);
      selPatioMecanico.value = existePatio ? seleccionPreviaPatio : 'todos';
    }

    const selCitaMecanico = document.getElementById('cita-filtro-mecanico');
    if (selCitaMecanico) {
      const seleccionPreviaCita = selCitaMecanico.value || 'todos';
      selCitaMecanico.innerHTML = `
        <option value="todos">Todos los mecánicos</option>
        <option value="__SIN_ASIGNAR__">Sin asignar</option>
        ${state.listaMecanicosGlobal
          .map(nombre => `<option value="${escapeHtml(nombre)}">${escapeHtml(nombre)}</option>`)
          .join('')}
      `;
      const existeCita = Array.from(selCitaMecanico.options).some(opt => opt.value === seleccionPreviaCita);
      selCitaMecanico.value = existeCita ? seleccionPreviaCita : 'todos';
    }
  } catch (e) {}
}
