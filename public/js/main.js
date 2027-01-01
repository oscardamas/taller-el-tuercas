// main.js - Bootstrap modular (ES Modules, cero handlers inline, compatible con CSP estricta)
import { state } from './state.js';
import {
  inicializarTema,
  cambiarTema,
  inicializarSidebar,
  toggleSidebar,
  abrirLightbox,
  cerrarLightbox,
  cerrarModales,
  abrirModalAyuda,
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
  cargarEstadoInfraestructura,
  agregarMecanicoConfig,
  eliminarMecanicoConfig,
  abrirModalAccesoDirecto,
  guardarAccesoDirecto,
  quitarAccesoDirecto
} from './branding.js';
import {
  verificarSesionActiva,
  entrarAlTallerOperativo,
  cambiarModoLogin,
  limpiarAvisoBloqueoLogin,
  desbloquearCampoLogin,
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
  cambiarTabRadar,
  cargarAlertasMantenimiento,
  renderizarAlertasMantenimiento,
  cambiarPaginaRadarMant,
  marcarAvisoEnviado,
  cargarPostServicio,
  renderizarPostServicio,
  cambiarPaginaRadarPost,
  marcarSeguimientoEnviado
} from './alertas.js';
import {
  cargarFlotillas,
  cambiarPaginaFlotillas,
  iniciarAltaFlotilla
} from './flotillas.js';
import {
  cargarPaquetes,
  abrirModalPaquete,
  editarPaquetePorId,
  guardarPaquete,
  eliminarPaquetePorId,
  agregarRefInvPaquete,
  agregarRefManualPaquete,
  eliminarRefPaquete
} from './paquetes.js';
import {
  aplicarRangoGastos,
  marcarRangoGastosPersonalizado,
  cargarGastos,
  cargarGastosDebounced,
  cambiarPaginaGastos,
  abrirModalGasto,
  editarGastoPorId,
  guardarGasto,
  eliminarGastoPorId,
  sincronizarVehiculoDesdeOrdenGasto,
  exportarGastosCSV
} from './gastos.js';
import {
  cargarCitas,
  cargarCitasDebounced,
  aplicarRangoCitas,
  marcarRangoCitasPersonalizado,
  cambiarEstadoTabCitas,
  abrirModalCita,
  cambiarTipoClienteCita,
  buscarClientesParaCitaDebounced,
  seleccionarClienteParaCita,
  sincronizarVehiculoCitaSelect,
  sincronizarEstadoSiReagendadaEnEdicion,
  limpiarClienteSeleccionadoCita,
  guardarCita,
  cambiarEstadoCita,
  convertirCitaAOrden,
  cambiarPaginaCitas,
  editarCitaPorId,
  abrirModalReagendarCita,
  confirmarReagendarCita,
  eliminarCitaPorId
} from './citas.js';
import {
  abrirModalPagos,
  liquidarSaldoPago,
  aplicarFiscalDesdePagos,
  registrarNuevoPago,
  eliminarPagoPorId,
  registrarOnPagosActualizados
} from './pagos.js';
import {
  abrirModalDVI,
  cambiarEstadoPuntoDVI,
  actualizarNotaPuntoDVI,
  refrescarEnlaceDVI,
  guardarInspeccionDVI,
  descargarDviActualPDF,
  registrarOnDviGuardado
} from './dvi.js';
import {
  cargarInventario,
  renderizarTablaInventario,
  cambiarPaginaInventario,
  abrirModalProductoInventario,
  editarProductoInventarioPorId,
  guardarProductoInventario,
  ajustarCantidadRapidaInventario,
  eliminarProductoInventario,
  agregarRefaccionDesdeInventario,
  actualizarLimiteCantidadInventario,
  actualizarAvisoStockModal,
  registrarOnRefaccionesActualizadas
} from './inventario.js';
import { cargarListaMecanicos } from './mecanicos.js';
import {
  abrirModalServicio,
  aplicarPaqueteEnModalOrden,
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
  buscarSugerenciasGlobalDebounced,
  ocultarSugerenciasGlobal,
  cargarExpedienteCompleto,
  recargarClienteYVistaActual,
  abrirHistorialVehiculo,
  irDirectoAHistorialVehiculo,
  buscarServicioEnGlobal,
  descargarNotaPDFPorId,
  imprimirNotaPorId,
  descargarHistorialActualPDF,
  descargarEstadoCuentaActualPDF,
  crearCliente,
  abrirModalEditarCliente,
  guardarEdicionCliente,
  eliminarClienteActual,
  abrirModalVehiculo,
  decodificarVinFormulario,
  editarVehiculoActual,
  guardarVehiculo,
  eliminarVehiculoActual
} from './clientes.js';
import {
  inicializarDragDropPatio,
  cargarPatioCompleto,
  cambiarModoPatio,
  cambiarFiltroPagoPatio,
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
  filtrarComisionesPorMecanico,
  seleccionarMecanicoComision,
  aplicarFechasComisiones,
  imprimirComisionMecanico,
  descargarComisionMecanicoPDF,
  exportarReporteCSV
} from './reportes.js';
import { descargarReporteFinancieroPDF } from './pdf.js';
import {
  cargarAuditoria,
  cargarAuditoriaDebounced,
  cambiarPaginaAuditoria,
  descargarRespaldoJSON
} from './admin.js';
import {
  cargarPanelSuperAdmin,
  cambiarTabSuperAdmin,
  renderizarTablaTalleres,
  abrirModalSaTaller,
  guardarSaTaller,
  abrirModalBloquearTaller,
  confirmarBloquearTaller,
  desbloquearTaller,
  eliminarTallerPorId,
  abrirModalUsuariosTaller,
  toggleVisibilidadPasswordSa,
  copiarPasswordSa,
  limpiarFormularioUsuarioSa,
  cargarUsuarioEnFormularioSa,
  guardarUsuarioSa,
  eliminarUsuarioSa,
  cargarAuditoriaSuperAdmin,
  cargarAuditoriaSuperAdminDebounced,
  aplicarRangoAuditoriaSa,
  marcarRangoAuditoriaSaPersonalizado,
  limpiarFiltrosAuditoriaSa,
  cambiarPaginaAuditoriaSa,
  abrirManualSuperAdminPDF,
  limpiarCachePasswordsSa,
  cargarSuscripcionesSuperAdmin,
  renderizarTablaSuscripcionesSa,
  guardarConfigConektaSa,
  copiarWebhookUrlSa,
  probarConexionConektaSa,
  copiarEnlaceActivacionSa,
  confirmarPagoManualSa,
  abrirModalInvitacionSa,
  crearInvitacionActivacionSa
} from './superadmin.js';
import {
  abrirModalSuscripcion,
  cerrarModalSuscripcion,
  volverASeleccionPlanes,
  iniciarPagoPlanConekta,
  consultarYActualizarEstadoSuscripcion,
  activarCuentaSuscripcion,
  irALoginDesdeSuscripcion,
  inicializarFlujoSuscripcionUrl,
  detenerPollingSuscripcion
} from './suscripciones.js';
import {
  registrarOnOnboardingCompletado,
  iniciarAsistenteOnboarding,
  abrirSelectorLogoOnboarding,
  subirLogoOnboarding,
  quitarLogoOnboarding,
  seleccionarTemaOnboarding,
  seleccionarComisionDefaultOnboarding,
  manejarCambioComisionDefaultOnb,
  aplicarEspecialidadPresetOnb,
  onCampoOnboardingInput,
  irAPasoOnboarding,
  avanzarPasoOnboarding,
  omitirPaso2Onboarding,
  retrocederPasoOnboarding,
  agregarMecanicoOnboarding,
  eliminarMecanicoOnboarding,
  togglePaqueteOnboarding,
  actualizarPrecioPaqueteOnboarding,
  seleccionarTodosPaquetesOnboarding,
  finalizarOnboarding,
  limpiarLogoTemporalOnboarding
} from './onboarding.js';

// Aplicar tema y estado del panel lateral de inmediato para evitar parpadeos al cargar
inicializarTema();
inicializarSidebar();

// Conectar callbacks entre módulos (sin dependencias circulares)
registrarOnUnauthorized(cerrarSesion);
registrarOnOnboardingCompletado(entrarAlTallerOperativo);
registrarOnRefaccionesActualizadas(renderizarRefaccionesFormulario);
registrarCallbacksServicio({
  recargarClienteActual: recargarClienteYVistaActual,
  recargarPatio: cargarPatioCompleto,
  recargarCitas: () => cargarCitas(false)
});
registrarOnPagosActualizados(async () => {
  if (state.vistaActual === 'vista-estados') {
    await cargarPatioCompleto();
  } else if (state.clienteActualId) {
    await recargarClienteYVistaActual();
  }
});
registrarOnDviGuardado(async () => {
  if (state.clienteActualId) {
    await recargarClienteYVistaActual();
  }
});
registrarHookCierreModales(() => {
  limpiarEvidenciasTemporalesSiCancelado();
  limpiarLogoTemporalSiNoGuardado();
  limpiarLogoTemporalOnboarding();
  detenerPollingSuscripcion();
  limpiarCachePasswordsSa();
});

registrarHandlersVista({
  'vista-radar': () => {
    cargarAlertasMantenimiento();
    cargarPostServicio();
  },
  'vista-buscar': () => setTimeout(() => document.getElementById('input-buscar-telefono')?.focus(), 80),
  'vista-registrar': () => {
    if (!state.iniciandoAltaFlotilla) {
      const formCli = document.getElementById('form-cliente');
      if (formCli) formCli.reset();
      const detFlot = document.getElementById('cli-flotilla-details');
      if (detFlot) detFlot.open = false;
      const detFisc = document.getElementById('cli-fiscal-details');
      if (detFisc) detFisc.open = false;
      const chkFlot = document.getElementById('cli-es-flotilla');
      if (chkFlot) chkFlot.checked = false;
    }
    state.iniciandoAltaFlotilla = false;
    setTimeout(() => document.getElementById('cli-nombre')?.focus(), 80);
  },
  'vista-flotillas': () => cargarFlotillas(),
  'vista-paquetes': () => {
    cargarInventario(false);
    cargarPaquetes(true);
  },
  'vista-gastos': () => {
    cargarListaMecanicos();
    if (!state.gastosRangoActivo) {
      aplicarRangoGastos('mes');
    } else {
      cargarGastos();
    }
  },
  'vista-citas': () => {
    cargarListaMecanicos();
    cargarCitas();
  },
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
  },
  'vista-auditoria': () => {
    cargarAuditoria();
  }
});

document.addEventListener('DOMContentLoaded', () => {
  // Evita que la rueda del ratón / scroll del trackpad altere silenciosamente inputs numéricos (ej. $400 -> $399.98)
  document.addEventListener(
    'wheel',
    (e) => {
      const activo = document.activeElement;
      if (activo && activo.tagName === 'INPUT' && activo.type === 'number') {
        activo.blur();
      } else if (e.target && e.target.tagName === 'INPUT' && e.target.type === 'number') {
        e.target.blur();
      }
    },
    { passive: true, capture: true }
  );

  inicializarInteraccionesModales();
  if (!state.token) {
    cargarConfiguracionPublica();
  }
  inicializarDragDropPatio();
  verificarSesionActiva();
  if (!state.token) {
    inicializarFlujoSuscripcionUrl();
  }

  // --- SELECTORES DE TEMA ---
  document.getElementById('select-tema-login')?.addEventListener('change', (e) => cambiarTema(e.target.value));
  document.getElementById('select-tema-app')?.addEventListener('change', (e) => cambiarTema(e.target.value));
  document.getElementById('select-tema-superadmin')?.addEventListener('change', (e) => cambiarTema(e.target.value));
  document.getElementById('onb-tema')?.addEventListener('change', (e) => cambiarTema(e.target.value));

  // --- MODO LOGIN (TALLER vs ADMINISTRACIÓN DEL SISTEMA) ---
  document.getElementById('login-mode-taller')?.addEventListener('click', () => cambiarModoLogin('taller'));
  document.getElementById('login-mode-superadmin')?.addEventListener('click', () => cambiarModoLogin('superadmin'));
  document.getElementById('login-user')?.addEventListener('input', limpiarAvisoBloqueoLogin);
  document.getElementById('login-pass')?.addEventListener('input', limpiarAvisoBloqueoLogin);

  // --- FORMULARIOS ---
  // Desbloquear campo password de login solo al interactuar (bloquea autocompletado silencioso en PCs compartidas)
  const loginPassEl = document.getElementById('login-pass');
  loginPassEl?.addEventListener('focus', () => desbloquearCampoLogin(loginPassEl));
  loginPassEl?.addEventListener('pointerdown', () => desbloquearCampoLogin(loginPassEl));

  const btnToggleLoginPass = document.getElementById('btn-toggle-login-pass');
  btnToggleLoginPass?.addEventListener('click', () => {
    if (!loginPassEl) return;
    desbloquearCampoLogin(loginPassEl);
    const mostrar = loginPassEl.type === 'password';
    loginPassEl.type = mostrar ? 'text' : 'password';
    btnToggleLoginPass.setAttribute('aria-pressed', mostrar ? 'true' : 'false');
    btnToggleLoginPass.title = mostrar ? 'Ocultar contraseña' : 'Mostrar contraseña';
    btnToggleLoginPass.classList.toggle('active', mostrar);
    loginPassEl.focus();
  });

  document.getElementById('form-login')?.addEventListener('submit', iniciarSesion);
  document.getElementById('form-config-taller')?.addEventListener('submit', guardarConfigTaller);
  document.getElementById('form-acceso-directo')?.addEventListener('submit', guardarAccesoDirecto);
  document.getElementById('btn-config-acceso-directo')?.addEventListener('click', abrirModalAccesoDirecto);
  document.getElementById('btn-quitar-acceso-directo')?.addEventListener('click', quitarAccesoDirecto);
  document.getElementById('btn-cfg-add-mec')?.addEventListener('click', agregarMecanicoConfig);
  document.getElementById('form-cambiar-password')?.addEventListener('submit', cambiarPasswordPropia);
  document.getElementById('form-reset-password')?.addEventListener('submit', confirmarResetPasswordUsuario);
  document.getElementById('form-nuevo-usuario')?.addEventListener('submit', crearUsuario);
  document.getElementById('form-producto-inventario')?.addEventListener('submit', guardarProductoInventario);
  document.getElementById('form-cliente')?.addEventListener('submit', crearCliente);
  document.getElementById('form-edit-cliente')?.addEventListener('submit', guardarEdicionCliente);
  document.getElementById('form-vehiculo')?.addEventListener('submit', guardarVehiculo);
  document.getElementById('form-servicio')?.addEventListener('submit', guardarServicio);
  document.getElementById('form-paquete')?.addEventListener('submit', guardarPaquete);
  document.getElementById('form-gasto')?.addEventListener('submit', guardarGasto);
  document.getElementById('form-cita')?.addEventListener('submit', guardarCita);
  document.getElementById('form-reagendar-cita')?.addEventListener('submit', confirmarReagendarCita);
  document.getElementById('form-nuevo-pago')?.addEventListener('submit', registrarNuevoPago);
  document.getElementById('form-dvi')?.addEventListener('submit', guardarInspeccionDVI);
  document.getElementById('form-sa-taller')?.addEventListener('submit', guardarSaTaller);
  document.getElementById('form-sa-bloquear')?.addEventListener('submit', confirmarBloquearTaller);
  document.getElementById('form-sa-usuario')?.addEventListener('submit', guardarUsuarioSa);
  document.getElementById('form-sa-conekta-links')?.addEventListener('submit', guardarConfigConektaSa);
  document.getElementById('form-sa-invitacion')?.addEventListener('submit', crearInvitacionActivacionSa);
  document.getElementById('form-susc-activar')?.addEventListener('submit', activarCuentaSuscripcion);
  document.getElementById('form-onboarding')?.addEventListener('submit', finalizarOnboarding);

  // --- SUSCRIPCIÓN PÚBLICA CONEKTA (LOGIN) ---
  document.getElementById('btn-abrir-suscripcion')?.addEventListener('click', () => abrirModalSuscripcion());
  document.getElementById('btn-retomar-suscripcion')?.addEventListener('click', () => {
    const saved = String(localStorage.getItem('taller_susc_token') || '').trim();
    abrirModalSuscripcion(saved ? { retomarToken: saved } : {});
  });
  document.getElementById('btn-susc-verificar-ahora')?.addEventListener('click', () =>
    consultarYActualizarEstadoSuscripcion(true)
  );
  document.getElementById('btn-susc-cambiar-plan')?.addEventListener('click', volverASeleccionPlanes);
  document.getElementById('btn-susc-ir-login')?.addEventListener('click', (e) => {
    const u = e.currentTarget?.dataset?.username || '';
    irALoginDesdeSuscripcion(u);
  });

  // --- SUPER-ADMIN Y ONBOARDING ---
  document.getElementById('btn-sa-nuevo-taller')?.addEventListener('click', () => abrirModalSaTaller());
  document.getElementById('btn-sa-actualizar')?.addEventListener('click', cargarPanelSuperAdmin);
  document.getElementById('btn-sa-susc-actualizar')?.addEventListener('click', cargarSuscripcionesSuperAdmin);
  document.getElementById('btn-sa-conekta-probar')?.addEventListener('click', probarConexionConektaSa);
  document.getElementById('btn-sa-crear-invitacion')?.addEventListener('click', abrirModalInvitacionSa);
  document.getElementById('btn-sa-copiar-webhook')?.addEventListener('click', copiarWebhookUrlSa);
  document.getElementById('sa-susc-filtro-estado')?.addEventListener('change', renderizarTablaSuscripcionesSa);
  document.getElementById('sa-susc-filtro-buscar')?.addEventListener('input', renderizarTablaSuscripcionesSa);
  document.getElementById('btn-sa-ayuda')?.addEventListener('click', () => cambiarTabSuperAdmin('ayuda'));
  document.getElementById('btn-sa-abrir-manual')?.addEventListener('click', () => abrirManualSuperAdminPDF(false));
  document.getElementById('btn-sa-descargar-manual')?.addEventListener('click', () => abrirManualSuperAdminPDF(true));
  document.getElementById('btn-sa-cambiar-pass')?.addEventListener('click', abrirModalCambiarPassword);
  document.getElementById('btn-sa-logout')?.addEventListener('click', () => cerrarSesion());
  document.getElementById('sa-filtro-estado')?.addEventListener('change', renderizarTablaTalleres);
  document.getElementById('sa-filtro-buscar')?.addEventListener('input', renderizarTablaTalleres);
  document.getElementById('sa-audit-buscar')?.addEventListener('input', cargarAuditoriaSuperAdminDebounced);
  document.getElementById('sa-audit-desde')?.addEventListener('change', () => {
    marcarRangoAuditoriaSaPersonalizado();
    cargarAuditoriaSuperAdmin(1);
  });
  document.getElementById('sa-audit-hasta')?.addEventListener('change', () => {
    marcarRangoAuditoriaSaPersonalizado();
    cargarAuditoriaSuperAdmin(1);
  });
  document.getElementById('sa-audit-taller')?.addEventListener('change', () => cargarAuditoriaSuperAdmin(1));
  document.getElementById('sa-audit-limit')?.addEventListener('change', () => cargarAuditoriaSuperAdmin(1));
  document.getElementById('btn-sa-audit-limpiar')?.addEventListener('click', limpiarFiltrosAuditoriaSa);
  document.getElementById('btn-sa-audit-actualizar')?.addEventListener('click', () => cargarAuditoriaSuperAdmin());
  document.getElementById('btn-cancelar-edit-sa-usuario')?.addEventListener('click', limpiarFormularioUsuarioSa);

  document.getElementById('btn-onb-reintentar')?.addEventListener('click', iniciarAsistenteOnboarding);
  document.getElementById('btn-onb-subir-logo')?.addEventListener('click', (e) => {
    e.stopPropagation();
    abrirSelectorLogoOnboarding();
  });
  document.getElementById('btn-onb-quitar-logo')?.addEventListener('click', (e) => {
    e.stopPropagation();
    quitarLogoOnboarding();
  });
  document.getElementById('onb-logo-archivo')?.addEventListener('change', () => subirLogoOnboarding());
  const onbDropzone = document.getElementById('onb-logo-dropzone');
  if (onbDropzone) {
    onbDropzone.addEventListener('click', (e) => {
      if (e.target.closest('button') || e.target.closest('input')) return;
      abrirSelectorLogoOnboarding();
    });
    onbDropzone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        abrirSelectorLogoOnboarding();
      }
    });
    onbDropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      onbDropzone.classList.add('is-dragover');
    });
    onbDropzone.addEventListener('dragleave', () => {
      onbDropzone.classList.remove('is-dragover');
    });
    onbDropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      onbDropzone.classList.remove('is-dragover');
      const file = e.dataTransfer?.files?.[0];
      if (file) subirLogoOnboarding(file);
    });
  }

  [
    'onb-nombre',
    'onb-subtitulo',
    'onb-telefono',
    'onb-direccion',
    'onb-rfc',
    'onb-razon-social',
    'onb-regimen-fiscal',
    'onb-cp-fiscal',
    'onb-google-maps',
    'onb-mec-nombre'
  ].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', () => onCampoOnboardingInput(id));
  });
  document.getElementById('onb-comision-default')?.addEventListener('input', manejarCambioComisionDefaultOnb);
  document.getElementById('btn-onb-pkgs-todos')?.addEventListener('click', () => seleccionarTodosPaquetesOnboarding(true));
  document.getElementById('btn-onb-pkgs-ninguno')?.addEventListener('click', () => seleccionarTodosPaquetesOnboarding(false));
  document.getElementById('onb-lista-paquetes')?.addEventListener('change', (e) => {
    const chk = e.target.closest('.js-onb-pkg-chk');
    if (chk) togglePaqueteOnboarding(Number(chk.dataset.index), chk.checked);
  });
  document.getElementById('onb-lista-paquetes')?.addEventListener('input', (e) => {
    const inp = e.target.closest('.js-onb-pkg-precio');
    if (inp) actualizarPrecioPaqueteOnboarding(Number(inp.dataset.index), inp.value);
  });

  document.getElementById('btn-onb-anterior')?.addEventListener('click', retrocederPasoOnboarding);
  document.getElementById('btn-onb-omitir-paso2')?.addEventListener('click', omitirPaso2Onboarding);
  document.getElementById('btn-onb-siguiente')?.addEventListener('click', avanzarPasoOnboarding);
  document.getElementById('btn-onb-add-mec')?.addEventListener('click', agregarMecanicoOnboarding);
  ['onb-mec-nombre', 'onb-mec-especialidad', 'onb-mec-comision'].forEach((id) => {
    document.getElementById(id)?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        agregarMecanicoOnboarding();
      }
    });
  });
  document.getElementById('btn-onb-logout')?.addEventListener('click', () => cerrarSesion());
  document.getElementById('btn-onb-espera-logout')?.addEventListener('click', () => cerrarSesion());

  // --- BOTONES FIJOS DE BARRA Y MODALES ---
  document.getElementById('btn-toggle-sidebar')?.addEventListener('click', toggleSidebar);
  document.getElementById('btn-collapse-sidebar')?.addEventListener('click', toggleSidebar);
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && String(e.key || '').toLowerCase() === 'b') {
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return;
      const mainVisible = document.getElementById('main-container')?.style.display !== 'none';
      if (!mainVisible) return;
      e.preventDefault();
      toggleSidebar();
    }
  });
  document.getElementById('btn-logout')?.addEventListener('click', () => cerrarSesion());
  document.getElementById('btn-admin-usuarios')?.addEventListener('click', abrirModalUsuarios);
  document.getElementById('btn-admin-config')?.addEventListener('click', abrirModalConfigTaller);
  document.getElementById('btn-cambiar-password')?.addEventListener('click', abrirModalCambiarPassword);
  document.getElementById('btn-subir-logo')?.addEventListener('click', subirLogoTaller);
  document.getElementById('btn-quitar-logo')?.addEventListener('click', quitarLogoFormulario);

  // --- BÚSQUEDA OMNICANAL Y FLOTILLAS ---
  document.getElementById('form-topbar-search')?.addEventListener('submit', (e) => {
    e.preventDefault();
    ocultarSugerenciasGlobal();
    const topInput = document.getElementById('topbar-quick-search');
    const q = (topInput?.value || '').trim();
    if (!q) {
      navegarA('vista-buscar');
      return;
    }
    const mainInput = document.getElementById('input-buscar-telefono');
    if (mainInput) mainInput.value = q;
    navegarA('vista-buscar');
    buscarClienteOmnicanal();
  });
  const topSearchInput = document.getElementById('topbar-quick-search');
  if (topSearchInput) {
    topSearchInput.addEventListener('input', buscarSugerenciasGlobalDebounced);
    topSearchInput.addEventListener('focus', () => {
      if (topSearchInput.value.trim().length >= 2) {
        buscarSugerenciasGlobalDebounced();
      }
    });
    topSearchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        ocultarSugerenciasGlobal();
      }
    });
  }
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#form-topbar-search')) {
      ocultarSugerenciasGlobal();
    }
  });
  document.getElementById('btn-buscar')?.addEventListener('click', buscarClienteOmnicanal);
  document.getElementById('input-buscar-telefono')?.addEventListener('keyup', (e) => {
    if (e.key === 'Enter') buscarClienteOmnicanal();
  });
  document.getElementById('btn-nueva-flotilla')?.addEventListener('click', iniciarAltaFlotilla);
  document.getElementById('btn-actualizar-flotillas')?.addEventListener('click', cargarFlotillas);

  // --- EXPEDIENTE Y VEHÍCULO ---
  document.getElementById('btn-exp-estado-cuenta-pdf')?.addEventListener('click', descargarEstadoCuentaActualPDF);
  document.getElementById('btn-editar-cliente')?.addEventListener('click', abrirModalEditarCliente);
  document.getElementById('btn-eliminar-cliente')?.addEventListener('click', eliminarClienteActual);
  document.getElementById('btn-nuevo-vehiculo')?.addEventListener('click', () => abrirModalVehiculo());
  document.getElementById('btn-decodificar-vin')?.addEventListener('click', decodificarVinFormulario);
  document.getElementById('btn-hist-editar-auto')?.addEventListener('click', editarVehiculoActual);
  document.getElementById('btn-hist-eliminar-auto')?.addEventListener('click', eliminarVehiculoActual);
  document.getElementById('btn-hist-pdf-historial')?.addEventListener('click', descargarHistorialActualPDF);
  document.getElementById('btn-hist-nueva-orden')?.addEventListener('click', () => {
    if (state.vehiculoSeleccionadoId) abrirModalServicio(state.vehiculoSeleccionadoId);
  });

  // --- PAQUETES DE SERVICIO ---
  document.getElementById('btn-nuevo-paquete')?.addEventListener('click', () => abrirModalPaquete());
  document.getElementById('btn-actualizar-paquetes')?.addEventListener('click', () => cargarPaquetes(true));
  document.getElementById('btn-pkg-add-inv')?.addEventListener('click', agregarRefInvPaquete);
  document.getElementById('btn-pkg-add-manual')?.addEventListener('click', agregarRefManualPaquete);
  document.getElementById('btn-aplicar-paquete')?.addEventListener('click', aplicarPaqueteEnModalOrden);

  // --- GASTOS DEL TALLER ---
  document.getElementById('btn-nuevo-gasto')?.addEventListener('click', () => abrirModalGasto());
  document.getElementById('btn-actualizar-gastos')?.addEventListener('click', cargarGastos);
  document.getElementById('btn-exportar-gastos-csv')?.addEventListener('click', exportarGastosCSV);
  document.getElementById('btn-filtrar-gastos')?.addEventListener('click', cargarGastos);
  document.getElementById('gasto-filtro-desde')?.addEventListener('change', () => {
    marcarRangoGastosPersonalizado();
    cargarGastos();
  });
  document.getElementById('gasto-filtro-hasta')?.addEventListener('change', () => {
    marcarRangoGastosPersonalizado();
    cargarGastos();
  });
  document.getElementById('gasto-filtro-categoria')?.addEventListener('change', cargarGastos);
  document.getElementById('gasto-filtro-metodo')?.addEventListener('change', cargarGastos);
  document.getElementById('gasto-filtro-tipo')?.addEventListener('change', cargarGastos);
  document.getElementById('gasto-filtro-buscar')?.addEventListener('input', cargarGastosDebounced);
  document.getElementById('gasto-servicio-id')?.addEventListener('change', sincronizarVehiculoDesdeOrdenGasto);

  // --- AGENDA DE CITAS ---
  document.getElementById('btn-nueva-cita')?.addEventListener('click', () => abrirModalCita());
  document.getElementById('btn-actualizar-citas')?.addEventListener('click', () => cargarCitas(true));
  document.getElementById('btn-filtrar-citas')?.addEventListener('click', () => cargarCitas(true));
  document.getElementById('cita-filtro-desde')?.addEventListener('change', () => {
    marcarRangoCitasPersonalizado();
    cargarCitas();
  });
  document.getElementById('cita-filtro-hasta')?.addEventListener('change', () => {
    marcarRangoCitasPersonalizado();
    cargarCitas();
  });
  document.getElementById('cita-filtro-mecanico')?.addEventListener('change', () => cargarCitas());
  document.getElementById('cita-filtro-buscar')?.addEventListener('input', cargarCitasDebounced);
  document.getElementById('cita-buscar-cliente')?.addEventListener('input', buscarClientesParaCitaDebounced);
  document.getElementById('cita-vehiculo-select')?.addEventListener('change', sincronizarVehiculoCitaSelect);
  document.getElementById('cita-fecha')?.addEventListener('change', sincronizarEstadoSiReagendadaEnEdicion);
  document.getElementById('cita-hora')?.addEventListener('change', sincronizarEstadoSiReagendadaEnEdicion);

  // --- PAGOS Y DVI ---
  document.getElementById('btn-pago-liquidar')?.addEventListener('click', liquidarSaldoPago);
  document.getElementById('btn-aplicar-fiscal-pago')?.addEventListener('click', aplicarFiscalDesdePagos);
  document.getElementById('btn-dvi-pdf')?.addEventListener('click', descargarDviActualPDF);
  document.getElementById('dvi-checklist-contenedor')?.addEventListener('input', (e) => {
    const inp = e.target.closest('.js-dvi-note');
    if (inp) actualizarNotaPuntoDVI(inp.dataset.puntoId, inp.value);
  });
  document.getElementById('form-dvi')?.addEventListener('change', refrescarEnlaceDVI);
  document.getElementById('dvi-observaciones')?.addEventListener('input', refrescarEnlaceDVI);

  // --- MODAL SERVICIO: REFACCIONES, COSTOS, IVA Y EVIDENCIAS ---
  document.getElementById('btn-agregar-refaccion')?.addEventListener('click', agregarRefaccionDinamica);
  document.getElementById('btn-agregar-ref-inventario')?.addEventListener('click', agregarRefaccionDesdeInventario);
  document.getElementById('ref-inv-producto')?.addEventListener('change', actualizarLimiteCantidadInventario);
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
  document.getElementById('srv-descuento')?.addEventListener('input', calcularTotalesFormulario);
  document.getElementById('srv-aplicar-iva')?.addEventListener('change', calcularTotalesFormulario);
  document.getElementById('srv-tasa-iva')?.addEventListener('change', calcularTotalesFormulario);
  document.getElementById('srv-estado')?.addEventListener('change', actualizarAvisoStockModal);
  document.getElementById('btn-subir-evidencia')?.addEventListener('click', subirEvidenciasSeleccionadas);

  // --- RADAR DE MANTENIMIENTO Y POST-SERVICIO ---
  document.getElementById('filtro-alertas-rango')?.addEventListener('change', cargarAlertasMantenimiento);
  document.getElementById('filtro-alertas-tipo')?.addEventListener('change', renderizarAlertasMantenimiento);
  document.getElementById('btn-actualizar-alertas')?.addEventListener('click', cargarAlertasMantenimiento);
  document.getElementById('filtro-postservicio-tipo')?.addEventListener('change', renderizarPostServicio);
  document.getElementById('btn-actualizar-postservicio')?.addEventListener('click', cargarPostServicio);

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
  document.getElementById('inv-buscar')?.addEventListener('input', () => {
    state.invPagina = 1;
    renderizarTablaInventario();
  });
  document.getElementById('inv-filtro-stock')?.addEventListener('change', () => {
    state.invPagina = 1;
    renderizarTablaInventario();
  });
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
  document.getElementById('rep-com-mecanico')?.addEventListener('change', filtrarComisionesPorMecanico);
  document.getElementById('rep-com-desde')?.addEventListener('change', aplicarFechasComisiones);
  document.getElementById('rep-com-hasta')?.addEventListener('change', aplicarFechasComisiones);
  document.getElementById('btn-comision-aplicar-fechas')?.addEventListener('click', aplicarFechasComisiones);
  document.getElementById('btn-comision-imprimir')?.addEventListener('click', () => imprimirComisionMecanico());
  document.getElementById('btn-comision-pdf')?.addEventListener('click', () => descargarComisionMecanicoPDF());

  // --- AUDITORÍA Y RESPALDO (ADMIN) ---
  document.getElementById('btn-descargar-respaldo')?.addEventListener('click', descargarRespaldoJSON);
  document.getElementById('btn-actualizar-auditoria')?.addEventListener('click', cargarAuditoria);
  document.getElementById('audit-filtro-entidad')?.addEventListener('change', cargarAuditoria);
  document.getElementById('audit-filtro-buscar')?.addEventListener('input', cargarAuditoriaDebounced);

  // --- USUARIOS (DELEGACIÓN) ---
  document.getElementById('lista-usuarios')?.addEventListener('click', (e) => {
    const btnMiPass = e.target.closest('.js-btn-mi-pass');
    if (btnMiPass) {
      document.getElementById('modal-usuarios')?.classList.add('hidden');
      abrirModalCambiarPassword();
      return;
    }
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
      case 'abrir-modal-ayuda':
        abrirModalAyuda();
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
      case 'topbar-ir-cliente':
        ocultarSugerenciasGlobal();
        cargarExpedienteCompleto(Number(actionEl.dataset.clienteId), true);
        break;
      case 'topbar-ir-vehiculo':
        ocultarSugerenciasGlobal();
        irDirectoAHistorialVehiculo(
          Number(actionEl.dataset.clienteId),
          Number(actionEl.dataset.vehiculoId)
        );
        break;
      case 'topbar-ver-todos': {
        ocultarSugerenciasGlobal();
        const qTop = (document.getElementById('topbar-quick-search')?.value || '').trim();
        const mainIn = document.getElementById('input-buscar-telefono');
        if (mainIn && qTop) mainIn.value = qTop;
        navegarA('vista-buscar');
        buscarClienteOmnicanal();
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
      case 'radar-tab':
        cambiarTabRadar(actionEl.dataset.tab);
        break;
      case 'marcar-aviso':
        marcarAvisoEnviado(
          Number(actionEl.dataset.servicioId),
          actionEl.dataset.enviado === 'true'
        );
        break;
      case 'marcar-seguimiento':
        marcarSeguimientoEnviado(
          Number(actionEl.dataset.servicioId),
          actionEl.dataset.enviado === 'true'
        );
        break;
      case 'editar-paquete':
        editarPaquetePorId(Number(actionEl.dataset.paqueteId));
        break;
      case 'eliminar-paquete':
        eliminarPaquetePorId(Number(actionEl.dataset.paqueteId));
        break;
      case 'pkg-eliminar-ref':
        eliminarRefPaquete(Number(actionEl.dataset.index));
        break;
      case 'gasto-rango':
        aplicarRangoGastos(actionEl.dataset.rango);
        break;
      case 'editar-gasto':
        editarGastoPorId(Number(actionEl.dataset.gastoId));
        break;
      case 'eliminar-gasto':
        eliminarGastoPorId(Number(actionEl.dataset.gastoId));
        break;
      case 'cita-rango':
        aplicarRangoCitas(actionEl.dataset.rango);
        break;
      case 'cita-estado-tab':
        cambiarEstadoTabCitas(actionEl.dataset.estado);
        break;
      case 'cita-tipo-cliente':
        cambiarTipoClienteCita(actionEl.dataset.tipo);
        break;
      case 'cita-seleccionar-cliente':
        seleccionarClienteParaCita(
          Number(actionEl.dataset.clienteId),
          actionEl.dataset.vehiculoId ? Number(actionEl.dataset.vehiculoId) : null
        );
        break;
      case 'cita-limpiar-cliente':
        limpiarClienteSeleccionadoCita();
        break;
      case 'cita-cambiar-estado':
        cambiarEstadoCita(Number(actionEl.dataset.citaId), actionEl.dataset.nuevoEstado);
        break;
      case 'cita-convertir-orden':
        convertirCitaAOrden(Number(actionEl.dataset.citaId));
        break;
      case 'citas-pagina':
        cambiarPaginaCitas(Number(actionEl.dataset.pagina));
        break;
      case 'inv-pagina':
        cambiarPaginaInventario(Number(actionEl.dataset.pagina));
        break;
      case 'gastos-pagina':
        cambiarPaginaGastos(Number(actionEl.dataset.pagina));
        break;
      case 'flotillas-pagina':
        cambiarPaginaFlotillas(Number(actionEl.dataset.pagina));
        break;
      case 'flotillas-reintentar':
        cargarFlotillas();
        break;
      case 'radar-mant-pagina':
        cambiarPaginaRadarMant(Number(actionEl.dataset.pagina));
        break;
      case 'radar-post-pagina':
        cambiarPaginaRadarPost(Number(actionEl.dataset.pagina));
        break;
      case 'auditoria-pagina':
        cambiarPaginaAuditoria(Number(actionEl.dataset.pagina));
        break;
      case 'cita-reagendar':
        abrirModalReagendarCita(Number(actionEl.dataset.citaId));
        break;
      case 'editar-cita':
        editarCitaPorId(Number(actionEl.dataset.citaId));
        break;
      case 'eliminar-cita':
        eliminarCitaPorId(Number(actionEl.dataset.citaId));
        break;
      case 'abrir-pagos':
        abrirModalPagos(Number(actionEl.dataset.servicioId));
        break;
      case 'eliminar-pago':
        eliminarPagoPorId(Number(actionEl.dataset.pagoId));
        break;
      case 'abrir-dvi': {
        const found = buscarServicioEnGlobal(Number(actionEl.dataset.servicioId));
        if (found && state.clienteDataGlobal) {
          abrirModalDVI(found.servicio, found.vehiculo, state.clienteDataGlobal);
        }
        break;
      }
      case 'dvi-estado':
        cambiarEstadoPuntoDVI(actionEl.dataset.puntoId, actionEl.dataset.estado);
        break;
      case 'patio-contador-estado':
        seleccionarEstadoDesdeContador(actionEl.dataset.estado);
        break;
      case 'patio-filtro-pago':
        cambiarFiltroPagoPatio(actionEl.dataset.pago);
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
      case 'rep-reintentar':
        cargarReporteFinanciero(true);
        break;
      case 'com-ver-mecanico':
        seleccionarMecanicoComision(actionEl.dataset.mecanico || 'todos');
        break;
      case 'com-imprimir-mecanico':
        imprimirComisionMecanico(actionEl.dataset.mecanico || 'todos');
        break;
      case 'com-pdf-mecanico':
        descargarComisionMecanicoPDF(actionEl.dataset.mecanico || 'todos');
        break;
      case 'cfg-del-mecanico':
        eliminarMecanicoConfig(Number(actionEl.dataset.mecanicoId));
        break;
      case 'onb-del-mecanico':
        eliminarMecanicoOnboarding(Number(actionEl.dataset.index));
        break;
      case 'onb-ir-paso':
        irAPasoOnboarding(Number(actionEl.dataset.paso));
        break;
      case 'onb-tema':
        seleccionarTemaOnboarding(actionEl.dataset.tema || 'slate');
        break;
      case 'onb-comision-preset':
        seleccionarComisionDefaultOnboarding(actionEl.dataset.valor);
        break;
      case 'onb-esp-preset':
        aplicarEspecialidadPresetOnb(actionEl.dataset.valor);
        break;
      case 'sa-tab':
        cambiarTabSuperAdmin(actionEl.dataset.tab);
        break;
      case 'sa-audit-rango':
        aplicarRangoAuditoriaSa(actionEl.dataset.rango);
        break;
      case 'sa-audit-pagina':
        cambiarPaginaAuditoriaSa(Number(actionEl.dataset.pagina));
        break;
      case 'sa-usuarios-taller':
        abrirModalUsuariosTaller(Number(actionEl.dataset.tallerId));
        break;
      case 'sa-editar-taller':
        abrirModalSaTaller(Number(actionEl.dataset.tallerId));
        break;
      case 'sa-bloquear-taller':
        abrirModalBloquearTaller(Number(actionEl.dataset.tallerId));
        break;
      case 'sa-desbloquear-taller':
        desbloquearTaller(Number(actionEl.dataset.tallerId));
        break;
      case 'sa-eliminar-taller':
        eliminarTallerPorId(Number(actionEl.dataset.tallerId));
        break;
      case 'sa-toggle-pass':
        toggleVisibilidadPasswordSa(Number(actionEl.dataset.userId));
        break;
      case 'sa-copiar-pass':
        copiarPasswordSa(Number(actionEl.dataset.userId));
        break;
      case 'sa-editar-usuario':
        cargarUsuarioEnFormularioSa(Number(actionEl.dataset.userId));
        break;
      case 'sa-eliminar-usuario':
        eliminarUsuarioSa(Number(actionEl.dataset.userId));
        break;
      case 'sa-susc-copiar-enlace':
        copiarEnlaceActivacionSa(Number(actionEl.dataset.suscId));
        break;
      case 'sa-susc-confirmar-pago':
        confirmarPagoManualSa(Number(actionEl.dataset.suscId));
        break;
      case 'susc-elegir-plan':
        iniciarPagoPlanConekta(actionEl.dataset.plan, actionEl);
        break;
      case 'susc-cerrar':
        cerrarModalSuscripcion();
        break;
      default:
        break;
    }
  });
});
