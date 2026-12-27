// Estado centralizado de la aplicación frontend

export const TEMAS_VALIDOS = ['light', 'dark', 'slate'];
export function normalizarTema(tema) {
  return TEMAS_VALIDOS.includes(tema) ? tema : 'slate';
}
export const ESTADOS_PATIO_KANBAN = ['Cotización', 'En Proceso', 'Completado'];
export const ESTADOS_PATIO_TODOS = ['Cotización', 'En Proceso', 'Completado', 'Entregado'];
export const ESTADO_FILTRO_LIMIT = 20;
export const DOMINIO_TALLER = 'tutallermecanicomx.com';

export function crearConfigTallerDefault() {
  return {
    nombre_taller: 'Tu Taller Mecánico',
    subtitulo: 'SISTEMA DE ADMINISTRACIÓN AUTOMOTRIZ',
    telefono: '',
    direccion: '',
    rfc: '',
    razon_social: '',
    regimen_fiscal: '',
    codigo_postal_fiscal: '',
    logo_url: '',
    logo_public_id: '',
    tema_default: 'slate',
    comision_mecanico_default: 0,
    google_maps_review_url: '',
    acceso_directo_nombre: '',
    acceso_directo_url: '',
    codigo_pais_whatsapp: '52',
    dominio_app: DOMINIO_TALLER
  };
}

export const state = {
  token: localStorage.getItem('taller_token'),
  rolUsuario: localStorage.getItem('taller_rol'),
  usuarioActual: '',
  tallerIdActual: null,
  tallerNombreActual: '',
  onboardingCompletado: true,
  loginModo: 'taller',

  clienteActualId: null,
  clienteDataGlobal: null,
  vehiculoSeleccionadoId: null,

  refaccionesTemporales: [],
  evidenciasTemporales: [],
  evidenciasSubidasEnSesion: [],
  evidenciasEliminadasPendientes: [],
  logoSubidoEnSesionPublicId: '',

  alertasMantenimientoGlobal: [],
  postServicioGlobal: [],
  radarTabActiva: 'mantenimiento',

  flotillasGlobal: [],
  paquetesGlobal: [],
  paqueteRefaccionesTemp: [],

  gastosGlobal: [],
  gastosResumenGlobal: null,
  gastosReferenciasGlobal: { ordenes: [], vehiculos: [] },
  gastosRangoActivo: null,

  citasGlobal: [],
  citasConteosGlobal: {
    total: 0,
    programadas: 0,
    activas: 0,
    cumplidas: 0,
    no_cumplidas: 0
  },
  citasEstadoTab: 'todas',
  citasRangoActivo: 'todas',
  citaBusquedaResultados: [],
  citaClienteSeleccionado: null,

  pagosOrdenActual: null,
  dviActual: null,

  reporteActualGlobal: null,
  listaMecanicosGlobal: [],

  estadoFiltroPagina: 1,
  invPagina: 1,
  gastosPagina: 1,
  citasPagina: 1,
  flotillasPagina: 1,
  radarMantPagina: 1,
  radarPostPagina: 1,
  auditoriaPagina: 1,
  citaOrigenOrdenId: null,
  reporteOrdenesPagina: 1,
  reporteOrdenesLimite: 25,
  reporteRangoActivo: null,
  reporteTabActiva: 'resumen',
  reporteBusquedaTexto: '',

  patioModoActual: 'kanban',
  patioFiltroPago: 'todos',
  patioActivosGlobal: [],
  patioConteosGlobal: {},
  patioMontosGlobal: {},
  patioDragServicioId: null,
  patioDragEstadoOrigen: null,

  inventarioGlobal: [],
  servicioEditandoStockOriginal: new Map(),

  infraConfigGlobal: {
    baseDatos: 'Verificando...',
    cloudinaryActivo: false
  },

  configTallerGlobal: crearConfigTallerDefault(),
  iniciandoAltaFlotilla: false,

  vistaActual: 'vista-menu',
  vistaAnterior: 'vista-menu'
};

export function resetearEstadoSesion() {
  state.token = null;
  state.rolUsuario = null;
  state.usuarioActual = '';
  state.tallerIdActual = null;
  state.tallerNombreActual = '';
  state.onboardingCompletado = true;
  state.clienteActualId = null;
  state.clienteDataGlobal = null;
  state.vehiculoSeleccionadoId = null;
  state.refaccionesTemporales = [];
  state.evidenciasTemporales = [];
  state.evidenciasSubidasEnSesion = [];
  state.evidenciasEliminadasPendientes = [];
  state.logoSubidoEnSesionPublicId = '';
  state.alertasMantenimientoGlobal = [];
  state.postServicioGlobal = [];
  state.radarTabActiva = 'mantenimiento';
  state.flotillasGlobal = [];
  state.paquetesGlobal = [];
  state.paqueteRefaccionesTemp = [];
  state.gastosGlobal = [];
  state.gastosResumenGlobal = null;
  state.gastosReferenciasGlobal = { ordenes: [], vehiculos: [] };
  state.gastosRangoActivo = null;
  state.citasGlobal = [];
  state.citasConteosGlobal = {
    total: 0,
    programadas: 0,
    activas: 0,
    cumplidas: 0,
    no_cumplidas: 0
  };
  state.citasEstadoTab = 'todas';
  state.citasRangoActivo = 'todas';
  state.citaBusquedaResultados = [];
  state.citaClienteSeleccionado = null;
  state.pagosOrdenActual = null;
  state.dviActual = null;
  state.reporteActualGlobal = null;
  state.listaMecanicosGlobal = [];
  state.estadoFiltroPagina = 1;
  state.reporteOrdenesPagina = 1;
  state.reporteOrdenesLimite = 25;
  state.reporteRangoActivo = null;
  state.reporteTabActiva = 'resumen';
  state.reporteBusquedaTexto = '';
  state.patioModoActual = 'kanban';
  state.patioFiltroPago = 'todos';
  state.patioActivosGlobal = [];
  state.patioConteosGlobal = {};
  state.patioMontosGlobal = {};
  state.patioDragServicioId = null;
  state.patioDragEstadoOrigen = null;
  state.inventarioGlobal = [];
  state.servicioEditandoStockOriginal = new Map();
  state.infraConfigGlobal = {
    baseDatos: 'Verificando...',
    cloudinaryActivo: false
  };
  state.configTallerGlobal = crearConfigTallerDefault();
  state.iniciandoAltaFlotilla = false;
  state.loginModo = 'taller';
  state.vistaActual = 'vista-menu';
  state.vistaAnterior = 'vista-menu';
  localStorage.removeItem('taller_token');
  localStorage.removeItem('taller_rol');
  localStorage.removeItem('taller_last_id');
}
