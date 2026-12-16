import { state } from './state.js';

let vistaHandlers = {};

const META_VISTAS = {
  'vista-menu': {
    titulo: 'Panel Principal',
    subtitulo: 'Resumen operativo y acceso rápido a todos los módulos del taller'
  },
  'vista-estados': {
    titulo: 'Control de Patio y Cotizaciones',
    subtitulo: 'Tablero Kanban, saldos, inspecciones DVI y avance de órdenes'
  },
  'vista-citas': {
    titulo: 'Agenda de Citas',
    subtitulo: 'Programación de citas para clientes nuevos o existentes, asistencia y reagendado'
  },
  'vista-buscar': {
    titulo: 'Clientes y Vehículos',
    subtitulo: 'Búsqueda omnicanal por teléfono, nombre, RFC, placas, VIN o modelo'
  },
  'vista-registrar': {
    titulo: 'Registrar Nuevo Cliente',
    subtitulo: 'Alta de cliente particular o cuenta corporativa con datos fiscales CFDI'
  },
  'vista-flotillas': {
    titulo: 'Flotillas y Empresas',
    subtitulo: 'Cuentas corporativas, líneas de crédito, saldos y estados de cuenta PDF'
  },
  'vista-radar': {
    titulo: 'Radar Preventivo y Post-Servicio',
    subtitulo: 'Seguimiento de mantenimientos próximos y solicitud de reseñas en Google Maps'
  },
  'vista-inventario': {
    titulo: 'Administración de Inventarios',
    subtitulo: 'Control de catálogo, precios unitarios y alertas automáticas de stock'
  },
  'vista-paquetes': {
    titulo: 'Paquetes de Servicio',
    subtitulo: 'Plantillas reutilizables de refacciones y mano de obra aplicables en 1 clic'
  },
  'vista-gastos': {
    titulo: 'Gastos y Egresos del Taller',
    subtitulo: 'Control de gastos generales, compras urgentes y costos vinculados a órdenes o vehículos'
  },
  'vista-reportes': {
    titulo: 'Reportes Financieros y Comisiones',
    subtitulo: 'Facturación, flujo de caja por método de pago, gastos y productividad'
  },
  'vista-auditoria': {
    titulo: 'Auditoría y Respaldo de Datos',
    subtitulo: 'Bitácora persistente de acciones críticas y descarga de respaldo completo en JSON'
  },
  'vista-expediente': {
    titulo: 'Expediente del Cliente',
    subtitulo: 'Datos fiscales, estado de cuenta y parque vehicular asociado'
  },
  'vista-vehiculo-historial': {
    titulo: 'Historial del Vehículo',
    subtitulo: 'Órdenes de servicio, inspecciones DVI, pagos parciales y comprobantes'
  }
};

export function registrarHandlersVista(handlers) {
  vistaHandlers = { ...vistaHandlers, ...handlers };
}

function actualizarNavegacionActiva(vistaDestino) {
  const vistaSidebar =
    vistaDestino === 'vista-expediente' || vistaDestino === 'vista-vehiculo-historial'
      ? 'vista-buscar'
      : vistaDestino;

  document.querySelectorAll('.sidebar-nav .nav-item[data-vista]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.vista === vistaSidebar);
  });

  const meta = META_VISTAS[vistaDestino] || META_VISTAS['vista-menu'];
  const tituloEl = document.getElementById('topbar-vista-titulo');
  const subEl = document.getElementById('topbar-vista-subtitulo');
  if (tituloEl) tituloEl.textContent = meta.titulo;
  if (subEl) subEl.textContent = meta.subtitulo;
}

export function navegarA(vistaDestino) {
  const todasLasVistas = document.querySelectorAll('.app-view');
  todasLasVistas.forEach(v => v.classList.add('hidden'));

  const destinoEl = document.getElementById(vistaDestino);
  if (!destinoEl) {
    document.getElementById('vista-menu')?.classList.remove('hidden');
    state.vistaActual = 'vista-menu';
    actualizarNavegacionActiva('vista-menu');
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
  actualizarNavegacionActiva(vistaDestino);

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
