// main.js - Bootstrap modular (ES Modules, cero handlers inline, compatible con CSP estricta)
import { state } from './state.js';
import {
  inicializarTema,
  cambiarTema,
  abrirLightbox,
  cerrarLightbox,
  cerrarModales,
  registrarHookCierreModales,
  inicializarInteraccionesModales
} from './ui.js';
import { registrarOnUnauthorized } from './api.js';
import {
  navegarA,
  volverVistaAnterior,
  registrarHandlersVista
} from './navigation.js';
import {
  cargarConfiguracionPublica,
  abrirModalConfigTaller,
  quitarLogoFormulario,
  subirLogoTaller,
  guardarConfigTaller,
  limpiarLogoTemporalSiNoGuardado,
  cargarEstadoInfraestructura
} from './branding.js';
import {
  verificarSesionActiva,
  iniciarSesion,
  cerrarSesion,
  abrirModalUsuarios,
  abrirModalCambiarPassword,
  abrirModalResetPassword,
  confirmarResetPasswordUsuario,
  cambiarPasswordPropia,
  crearUsuario,
  eliminarUsuario
} from './auth.js';
import {
  cargarAlertasMantenimiento,
  renderizarAlertasMantenimiento,
  marcarAvisoEnviado
} from './alertas.js';
import {
  cargarInventario,
  renderizarTablaInventario,
  abrirModalProductoInventario,
  editarProductoInventarioPorId,
  guardarProductoInventario,
  ajustarCantidadRapidaInventario,
  eliminarProductoInventario,
  agregarRefaccionDesdeInventario,
  actualizarAvisoStockModal,
  registrarOnRefaccionesActualizadas
} from './inventario.js';
import { cargarListaMecanicos } from './mecanicos.js';
import {
  abrirModalServicio,
  guardarServicio,
  aprobarCotizacion,
  eliminarServicioPorId,
  agregarRefaccionDinamica,
  eliminarRefaccionDinamica,
  renderizarRefaccionesFormulario,
  calcularTotalesFormulario,
  establecerFechaProxima,
  subirEvidenciasSeleccionadas,
  eliminarEvidenciaTemporal,
  limpiarEvidenciasTemporalesSiCancelado,
  registrarCallbacksServicio
} from './servicios.js';
import {
  buscarClienteOmnicanal,
  cargarExpedienteCompleto,
  recargarClienteYVistaActual,
  abrirHistorialVehiculo,
  irDirectoAHistorialVehiculo,
  buscarServicioEnGlobal,
  descargarNotaPDFPorId,
  imprimirNotaPorId,
  descargarHistorialActualPDF,
  crearCliente,
  abrirModalEditarCliente,
  guardarEdicionCliente,
  eliminarClienteActual,
  abrirModalVehiculo,
  editarVehiculoActual,
  guardarVehiculo,
  eliminarVehiculoActual
} from './clientes.js';
import {
  inicializarDragDropPatio,
  cargarPatioCompleto,
  cambiarModoPatio,
  seleccionarEstadoDesdeContador,
  aplicarFiltrosPatio,
  avanzarEstadoPatio,
  filtrarPorEstado,
  cambiarPaginaEstado
} from './patio.js';
import {
  aplicarRangoReporte,
  marcarRangoPersonalizado,
  togglePanelFiltrosReporte,
  cambiarTabReporte,
  cargarReporteFinanciero,
  filtrarOrdenesReporteLocal,
  cambiarLimiteReporteOrdenes,
  cambiarPaginaReporteOrdenes,
  exportarReporteCSV
} from './reportes.js';
import { descargarReporteFinancieroPDF } from './pdf.js';

// Aplicar tema de inmediato para evitar parpadeos al cargar
inicializarTema();

// Conectar callbacks entre módulos (sin dependencias circulares)
registrarOnUnauthorized(cerrarSesion);
registrarOnRefaccionesActualizadas(renderizarRefaccionesFormulario);
registrarCallbacksServicio({
  recargarClienteActual: recargarClienteYVistaActual,
  recargarPatio: cargarPatioCompleto
});
registrarHookCierreModales(() => {
  limpiarEvidenciasTemporalesSiCancelado();
  limpiarLogoTemporalSiNoGuardado();
});

registrarHandlersVista({
  'vista-radar': () => cargarAlertasMantenimiento(),
  'vista-buscar': () => setTimeout(() => document.getElementById('input-buscar-telefono')?.focus(), 80),
  'vista-registrar': () => setTimeout(() => document.getElementById('cli-nombre')?.focus(), 80),
  'vista-estados': () => {
    cargarListaMecanicos();
    cargarPatioCompleto();
  },
  'vista-inventario': () => cargarInventario(true),
  'vista-reportes': () => {
    cargarEstadoInfraestructura();
    cargarListaMecanicos();
    if (!state.reporteRangoActivo) {
      aplicarRangoReporte('mes');
    } else {
      cargarReporteFinanciero();
    }
  }
});

document.addEventListener('DOMContentLoaded', () => {
  inicializarTema();
  inicializarInteraccionesModales();
  cargarConfiguracionPublica();
  inicializarDragDropPatio();
  verificarSesionActiva();

  // --- SELECTORES DE TEMA ---
  document.getElementById('select-tema-login')?.addEventListener('change', (e) => cambiarTema(e.target.value));
  document.getElementById('select-tema-app')?.addEventListener('change', (e) => cambiarTema(e.target.value));

  // --- FORMULARIOS ---
  document.getElementById('form-login')?.addEventListener('submit', iniciarSesion);
  document.getElementById('form-config-taller')?.addEventListener('submit', guardarConfigTaller);
  document.getElementById('form-cambiar-password')?.addEventListener('submit', cambiarPasswordPropia);
  document.getElementById('form-reset-password')?.addEventListener('submit', confirmarResetPasswordUsuario);
  document.getElementById('form-nuevo-usuario')?.addEventListener('submit', crearUsuario);
  document.getElementById('form-producto-inventario')?.addEventListener('submit', guardarProductoInventario);
  document.getElementById('form-cliente')?.addEventListener('submit', crearCliente);
  document.getElementById('form-edit-cliente')?.addEventListener('submit', guardarEdicionCliente);
  document.getElementById('form-vehiculo')?.addEventListener('submit', guardarVehiculo);
  document.getElementById('form-servicio')?.addEventListener('submit', guardarServicio);

  // --- BOTONES FIJOS DE BARRA Y MODALES ---
  document.getElementById('btn-logout')?.addEventListener('click', cerrarSesion);
  document.getElementById('btn-admin-usuarios')?.addEventListener('click', abrirModalUsuarios);
  document.getElementById('btn-admin-config')?.addEventListener('click', abrirModalConfigTaller);
  document.getElementById('btn-cambiar-password')?.addEventListener('click', abrirModalCambiarPassword);
  document.getElementById('btn-subir-logo')?.addEventListener('click', subirLogoTaller);
  document.getElementById('btn-quitar-logo')?.addEventListener('click', quitarLogoFormulario);

  // --- BÚSQUEDA OMNICANAL ---
  document.getElementById('btn-buscar')?.addEventListener('click', buscarClienteOmnicanal);
  document.getElementById('input-buscar-telefono')?.addEventListener('keyup', (e) => {
    if (e.key === 'Enter') buscarClienteOmnicanal();
  });

  // --- EXPEDIENTE Y VEHÍCULO ---
  document.getElementById('btn-editar-cliente')?.addEventListener('click', abrirModalEditarCliente);
  document.getElementById('btn-eliminar-cliente')?.addEventListener('click', eliminarClienteActual);
  document.getElementById('btn-nuevo-vehiculo')?.addEventListener('click', () => abrirModalVehiculo());
  document.getElementById('btn-hist-editar-auto')?.addEventListener('click', editarVehiculoActual);
  document.getElementById('btn-hist-eliminar-auto')?.addEventListener('click', eliminarVehiculoActual);
  document.getElementById('btn-hist-pdf-historial')?.addEventListener('click', descargarHistorialActualPDF);
  document.getElementById('btn-hist-nueva-orden')?.addEventListener('click', () => {
    if (state.vehiculoSeleccionadoId) abrirModalServicio(state.vehiculoSeleccionadoId);
  });

  // --- MODAL SERVICIO: REFACCIONES, COSTOS Y EVIDENCIAS ---
  document.getElementById('btn-agregar-refaccion')?.addEventListener('click', agregarRefaccionDinamica);
  document.getElementById('btn-agregar-ref-inventario')?.addEventListener('click', agregarRefaccionDesdeInventario);
  document.getElementById('ref-inv-cantidad')?.addEventListener('keyup', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      agregarRefaccionDesdeInventario();
    }
  });
  document.getElementById('ref-precio')?.addEventListener('keyup', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      agregarRefaccionDinamica();
    }
  });
  document.getElementById('srv-costo-obra')?.addEventListener('input', calcularTotalesFormulario);
  document.getElementById('srv-estado')?.addEventListener('change', actualizarAvisoStockModal);
  document.getElementById('btn-subir-evidencia')?.addEventListener('click', subirEvidenciasSeleccionadas);

  // --- RADAR DE MANTENIMIENTO ---
  document.getElementById('filtro-alertas-tipo')?.addEventListener('change', renderizarAlertasMantenimiento);
  document.getElementById('btn-actualizar-alertas')?.addEventListener('click', cargarAlertasMantenimiento);

  // --- PATIO (KANBAN / LISTA) ---
  document.getElementById('btn-patio-modo-kanban')?.addEventListener('click', () => cambiarModoPatio('kanban'));
  document.getElementById('btn-patio-modo-lista')?.addEventListener('click', () => cambiarModoPatio('lista'));
  document.getElementById('btn-actualizar-patio')?.addEventListener('click', cargarPatioCompleto);
  document.getElementById('btn-volver-kanban')?.addEventListener('click', () => cambiarModoPatio('kanban'));
  document.getElementById('patio-buscar')?.addEventListener('input', () => aplicarFiltrosPatio(true));
  document.getElementById('patio-filtro-mecanico')?.addEventListener('change', () => aplicarFiltrosPatio(false));
  document.getElementById('patio-orden')?.addEventListener('change', () => aplicarFiltrosPatio(false));
  document.getElementById('select-filtro-estado')?.addEventListener('change', (e) => filtrarPorEstado(e.target.value, 1));

  // --- INVENTARIO ---
  document.getElementById('btn-nuevo-producto-inv')?.addEventListener('click', () => abrirModalProductoInventario());
  document.getElementById('btn-actualizar-inv')?.addEventListener('click', () => cargarInventario(true));
  document.getElementById('inv-buscar')?.addEventListener('input', renderizarTablaInventario);
  document.getElementById('inv-filtro-stock')?.addEventListener('change', renderizarTablaInventario);
  document.getElementById('inv-tabla-contenedor')?.addEventListener('click', (e) => {
    const btnEdit = e.target.closest('.js-inv-edit');
    if (btnEdit) {
      editarProductoInventarioPorId(Number(btnEdit.dataset.invId));
      return;
    }
    const btnDel = e.target.closest('.js-inv-del');
    if (btnDel) {
      eliminarProductoInventario(Number(btnDel.dataset.invId));
      return;
    }
    const btnStep = e.target.closest('.js-inv-step');
    if (btnStep) {
      ajustarCantidadRapidaInventario(Number(btnStep.dataset.invId), Number(btnStep.dataset.delta));
    }
  });

  // --- REPORTES ---
  document.getElementById('btn-toggle-filtros')?.addEventListener('click', togglePanelFiltrosReporte);
  document.getElementById('btn-reporte-pdf')?.addEventListener('click', descargarReporteFinancieroPDF);
  document.getElementById('btn-reporte-csv')?.addEventListener('click', exportarReporteCSV);
  document.getElementById('btn-generar-reporte')?.addEventListener('click', cargarReporteFinanciero);
  document.getElementById('rep-desde')?.addEventListener('change', marcarRangoPersonalizado);
  document.getElementById('rep-hasta')?.addEventListener('change', marcarRangoPersonalizado);
  document.getElementById('rep-buscar-orden')?.addEventListener('input', filtrarOrdenesReporteLocal);
  document.getElementById('rep-limite-pagina')?.addEventListener('change', (e) => cambiarLimiteReporteOrdenes(e.target.value));

  // --- USUARIOS (DELEGACIÓN) ---
  document.getElementById('lista-usuarios')?.addEventListener('click', (e) => {
    const btnReset = e.target.closest('.js-btn-reset-pass');
    if (btnReset) {
      abrirModalResetPassword(Number(btnReset.dataset.userId), btnReset.dataset.username || '');
      return;
    }
    const btnDel = e.target.closest('.js-btn-del-user');
    if (btnDel) {
      eliminarUsuario(Number(btnDel.dataset.userId), btnDel.dataset.username || '');
    }
  });

  // --- DELEGACIÓN GLOBAL DE ACCIONES (CERO HANDLERS INLINE) ---
  document.addEventListener('click', (e) => {
    // 1. Visor Lightbox
    const lightboxTrigger = e.target.closest('.js-lightbox-trigger');
    if (lightboxTrigger) {
      const url = lightboxTrigger.dataset.lightboxUrl || '';
      const caption = lightboxTrigger.dataset.lightboxCaption || '';
      if (url) abrirLightbox(url, caption);
      return;
    }

    // 2. Enlaces dentro de tarjetas (evita disparar clic de la tarjeta padre)
    const stopEl = e.target.closest('[data-stop-propagation="true"]');
    if (stopEl && stopEl.tagName === 'A') {
      e.stopPropagation();
      return;
    }

    // 3. Acciones declarativas data-action
    const actionEl = e.target.closest('[data-action]');
    if (!actionEl) return;

    const action = actionEl.dataset.action;
    if (actionEl.dataset.stopPropagation === 'true') {
      e.stopPropagation();
    }

    switch (action) {
      case 'navegar':
        navegarA(actionEl.dataset.vista);
        break;
      case 'volver-anterior':
        volverVistaAnterior();
        break;
      case 'abrir-modal-usuarios':
        abrirModalUsuarios();
        break;
      case 'abrir-modal-config':
        abrirModalConfigTaller();
        break;
      case 'cerrar-modales':
        cerrarModales({ cancelado: true });
        break;
      case 'cerrar-reset-password':
        document.getElementById('modal-reset-password')?.classList.add('hidden');
        break;
      case 'cerrar-lightbox':
        cerrarLightbox();
        break;
      case 'ver-expediente': {
        const clienteId = Number(actionEl.dataset.clienteId);
        if (clienteId) {
          cargarExpedienteCompleto(clienteId, true);
          const busq = document.getElementById('resultados-busqueda');
          if (busq) busq.innerHTML = '';
        }
        break;
      }
      case 'abrir-historial-vehiculo': {
        const vehId = Number(actionEl.dataset.vehiculoId);
        if (vehId) abrirHistorialVehiculo(vehId);
        break;
      }
      case 'ir-historial-vehiculo': {
        const cliId = Number(actionEl.dataset.clienteId);
        const vehId = Number(actionEl.dataset.vehiculoId);
        if (cliId && vehId) irDirectoAHistorialVehiculo(cliId, vehId);
        break;
      }
      case 'editar-servicio': {
        const found = buscarServicioEnGlobal(Number(actionEl.dataset.servicioId));
        if (found) abrirModalServicio(null, found.servicio);
        break;
      }
      case 'aprobar-cotizacion':
        aprobarCotizacion(Number(actionEl.dataset.servicioId), false);
        break;
      case 'eliminar-servicio':
        eliminarServicioPorId(Number(actionEl.dataset.servicioId));
        break;
      case 'descargar-nota-pdf':
        descargarNotaPDFPorId(Number(actionEl.dataset.servicioId));
        break;
      case 'imprimir-nota':
        imprimirNotaPorId(Number(actionEl.dataset.servicioId));
        break;
      case 'eliminar-refaccion':
        eliminarRefaccionDinamica(Number(actionEl.dataset.index));
        break;
      case 'eliminar-evidencia':
        eliminarEvidenciaTemporal(Number(actionEl.dataset.index));
        break;
      case 'fecha-proxima':
        establecerFechaProxima(Number(actionEl.dataset.meses));
        break;
      case 'marcar-aviso':
        marcarAvisoEnviado(
          Number(actionEl.dataset.servicioId),
          actionEl.dataset.enviado === 'true'
        );
        break;
      case 'patio-contador-estado':
        seleccionarEstadoDesdeContador(actionEl.dataset.estado);
        break;
      case 'avanzar-estado-patio':
        avanzarEstadoPatio(
          Number(actionEl.dataset.servicioId),
          actionEl.dataset.nuevoEstado,
          true
        );
        break;
      case 'patio-pagina':
        cambiarPaginaEstado(Number(actionEl.dataset.pagina));
        break;
      case 'rep-rango':
        aplicarRangoReporte(actionEl.dataset.rango);
        break;
      case 'rep-tab':
        cambiarTabReporte(actionEl.dataset.tab);
        break;
      case 'rep-pagina':
        cambiarPaginaReporteOrdenes(Number(actionEl.dataset.pagina));
        break;
      default:
        break;
    }
  });
});
