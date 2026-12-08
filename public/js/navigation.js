import { state } from './state.js';

let vistaHandlers = {};

export function registrarHandlersVista(handlers) {
  vistaHandlers = { ...vistaHandlers, ...handlers };
}

export function navegarA(vistaDestino) {
  const todasLasVistas = document.querySelectorAll('.app-view');
  todasLasVistas.forEach(v => v.classList.add('hidden'));

  const destinoEl = document.getElementById(vistaDestino);
  if (!destinoEl) {
    document.getElementById('vista-menu')?.classList.remove('hidden');
    state.vistaActual = 'vista-menu';
    return;
  }

  if (state.vistaActual !== vistaDestino) {
    if (vistaDestino === 'vista-expediente' && state.vistaActual !== 'vista-vehiculo-historial') {
      state.vistaAnterior = state.vistaActual;
    } else if (vistaDestino !== 'vista-expediente' && vistaDestino !== 'vista-vehiculo-historial') {
      state.vistaAnterior = state.vistaActual;
    }
    state.vistaActual = vistaDestino;
  }

  destinoEl.classList.remove('hidden');

  const mainCont = document.getElementById('main-container');
  if (mainCont) {
    const esAncha =
      vistaDestino === 'vista-reportes' ||
      vistaDestino === 'vista-estados' ||
      vistaDestino === 'vista-inventario' ||
      vistaDestino === 'vista-flotillas' ||
      vistaDestino === 'vista-paquetes';
    mainCont.classList.toggle('container-wide', esAncha);
  }

  const btnHomeTop = document.getElementById('btn-home-top');
  if (btnHomeTop) {
    btnHomeTop.classList.toggle('hidden', vistaDestino === 'vista-menu');
  }

  const handler = vistaHandlers[vistaDestino];
  if (typeof handler === 'function') {
    handler();
  }

  window.scrollTo({ top: 0, behavior: 'smooth' });
}

export function volverVistaAnterior() {
  if (
    state.vistaAnterior &&
    state.vistaAnterior !== 'vista-expediente' &&
    state.vistaAnterior !== 'vista-vehiculo-historial'
  ) {
    navegarA(state.vistaAnterior);
  } else {
    navegarA('vista-menu');
  }
}
