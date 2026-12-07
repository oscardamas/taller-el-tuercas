// app.js - Omnicanal, Cotizaciones, KM Automático, Evidencia Fotográfica, PDFs Reales, Reportes, Branding y Mecánicos (v12)
let clienteActualId = null;
let clienteDataGlobal = null;
let vehiculoSeleccionadoId = null;
let refaccionesTemporales = [];
let evidenciasTemporales = [];
let alertasMantenimientoGlobal = [];
let reporteActualGlobal = null;
let listaMecanicosGlobal = [];
let estadoFiltroPagina = 1;
const ESTADO_FILTRO_LIMIT = 20;
let reporteOrdenesPagina = 1;
let reporteOrdenesLimite = 25;
let reporteRangoActivo = null;
let reporteTabActiva = 'resumen';
let reporteBusquedaTexto = '';
let patioModoActual = 'kanban';
let patioActivosGlobal = [];
let patioConteosGlobal = {};
let patioMontosGlobal = {};
let patioListaCacheActual = [];
let patioDragServicioId = null;
let patioDragEstadoOrigen = null;
let inventarioGlobal = [];
let servicioEditandoStockOriginal = new Map();
let infraConfigGlobal = { baseDatos: 'Verificando...', cloudinaryActivo: false };
let configTallerGlobal = {
  nombre_taller: 'Tu Taller Mecánico',
  subtitulo: 'SISTEMA DE ADMINISTRACIÓN AUTOMOTRIZ — TUTALLERMECANICOMX.COM',
  telefono: '',
  direccion: '',
  logo_url: '',
  logo_public_id: '',
  tema_default: 'default'
};

// Estado de navegación entre pantallas
let vistaActual = 'vista-menu';
let vistaAnterior = 'vista-menu';

// --- PARÁMETROS AJUSTABLES DE RECORDATORIOS Y DOCUMENTOS ---
const CODIGO_PAIS_WHATSAPP = '52';
const DOMINIO_TALLER = 'www.tutallermecanicomx.com';

function obtenerNombreTaller() {
  return String(configTallerGlobal.nombre_taller || 'Tu Taller Mecánico').trim() || 'Tu Taller Mecánico';
}

function obtenerSubtituloTaller() {
  return String(configTallerGlobal.subtitulo || `SISTEMA DE ADMINISTRACIÓN AUTOMOTRIZ — ${DOMINIO_TALLER.toUpperCase()}`).trim();
}

function obtenerContactoTallerLinea() {
  const partes = [];
  if (configTallerGlobal.telefono) partes.push(`Tel: ${configTallerGlobal.telefono}`);
  if (configTallerGlobal.direccion) partes.push(configTallerGlobal.direccion);
  return partes.join('  |  ');
}

// --- GESTIÓN DE TEMAS VISUALES ---
const TEMAS_VALIDOS = ['default', 'dark', 'light', 'futuristic', 'classic'];

function aplicarTema(tema, guardarPreferencia = true) {
  const temaFinal = TEMAS_VALIDOS.includes(tema) ? tema : 'default';
  document.documentElement.setAttribute('data-theme', temaFinal);
  if (guardarPreferencia) {
    localStorage.setItem('taller_tema', temaFinal);
  }

  const selLogin = document.getElementById('select-tema-login');
  const selApp = document.getElementById('select-tema-app');
  if (selLogin) selLogin.value = temaFinal;
  if (selApp) selApp.value = temaFinal;
}

function cambiarTema(tema) {
  aplicarTema(tema, true);
}

function inicializarTema() {
  const guardado = localStorage.getItem('taller_tema');
  if (guardado) {
    aplicarTema(guardado, false);
  } else {
    aplicarTema('default', false);
  }
}

// Aplicar tema de inmediato para evitar parpadeos al cargar
inicializarTema();

// --- SISTEMA DE LOGIN Y SEGURIDAD ---
let token = localStorage.getItem('taller_token');
let rolUsuario = localStorage.getItem('taller_rol');

// --- HELPERS GENERALES ---
function obtenerFechaLocalISO(fechaBase = new Date()) {
  const anio = fechaBase.getFullYear();
  const mes = String(fechaBase.getMonth() + 1).padStart(2, '0');
  const dia = String(fechaBase.getDate()).padStart(2, '0');
  return `${anio}-${mes}-${dia}`;
}

function esUrlImagenSegura(url) {
  const limpia = String(url || '').trim();
  return /^https?:\/\/[^\s"'<>]+$/i.test(limpia) || /^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=]+$/i.test(limpia);
}

function ordenarPorFechaReciente(lista) {
  if (!Array.isArray(lista)) return [];
  return [...lista].sort((a, b) => {
    const fechaA = String(a.fecha || '');
    const fechaB = String(b.fecha || '');
    if (fechaB !== fechaA) {
      return fechaB.localeCompare(fechaA);
    }
    const idA = Number(a.id || a.servicio_id || 0);
    const idB = Number(b.id || b.servicio_id || 0);
    return idB - idA;
  });
}

function normalizarClaseEstado(estado) {
  return String(estado || 'En Proceso')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '-');
}

function formatearMoneda(monto) {
  return `$${(Number(monto) || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatearMonedaCorta(monto) {
  const num = Number(monto) || 0;
  if (Math.abs(num) >= 1000000) return `$${(num / 1000000).toFixed(2)}M`;
  if (Math.abs(num) >= 10000) return `$${(num / 1000).toFixed(1)}k`;
  return `$${num.toLocaleString('es-MX', { maximumFractionDigits: 0 })}`;
}

function setValorElemento(id, valor) {
  const el = document.getElementById(id);
  if (el) el.value = valor;
}

function getValorElemento(id, defecto = '') {
  const el = document.getElementById(id);
  return el ? el.value : defecto;
}

function parseJsonListaSegura(raw) {
  if (!raw) return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function parseRefacciones(raw) {
  return parseJsonListaSegura(raw);
}

function parseEvidencias(raw) {
  return parseJsonListaSegura(raw);
}

async function leerJsonSeguro(res) {
  const texto = await res.text();
  try {
    return texto ? JSON.parse(texto) : {};
  } catch (e) {
    return { error: `El servidor respondió de forma inesperada (Código HTTP ${res.status}). Intenta de nuevo.` };
  }
}

function escapeHtml(text) {
  if (text === null || text === undefined) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

async function fetchSeguro(url, options = {}) {
  if (!token) {
    cerrarSesion();
    throw new Error('Sin sesión activa');
  }

  const esFormData = options.body instanceof FormData;
  const headers = {
    'Authorization': `Bearer ${token}`,
    ...(esFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(options.headers || {})
  };
  const config = { ...options, headers };

  const res = await fetch(url, config);
  if (res.status === 401) {
    cerrarSesion();
    alert('Tu sesión ha expirado. Inicia sesión nuevamente.');
    throw new Error('No autorizado');
  }
  if (res.status === 403) {
    const errData = await leerJsonSeguro(res);
    alert(errData.error || 'No tienes permisos para realizar esta acción.');
    throw new Error('Sin permisos');
  }
  return res;
}

// --- MOTOR DE NAVEGACIÓN ENTRE PANTALLAS ---
function navegarA(vistaDestino) {
  const todasLasVistas = document.querySelectorAll('.app-view');
  todasLasVistas.forEach(v => v.classList.add('hidden'));

  const destinoEl = document.getElementById(vistaDestino);
  if (!destinoEl) {
    document.getElementById('vista-menu')?.classList.remove('hidden');
    vistaActual = 'vista-menu';
    return;
  }

  if (vistaActual !== vistaDestino) {
    if (vistaDestino === 'vista-expediente' && vistaActual !== 'vista-vehiculo-historial') {
      vistaAnterior = vistaActual;
    } else if (vistaDestino !== 'vista-expediente' && vistaDestino !== 'vista-vehiculo-historial') {
      vistaAnterior = vistaActual;
    }
    vistaActual = vistaDestino;
  }

  destinoEl.classList.remove('hidden');

  const mainCont = document.getElementById('main-container');
  if (mainCont) {
    if (vistaDestino === 'vista-reportes' || vistaDestino === 'vista-estados' || vistaDestino === 'vista-inventario') {
      mainCont.classList.add('container-wide');
    } else {
      mainCont.classList.remove('container-wide');
    }
  }

  const btnHomeTop = document.getElementById('btn-home-top');
  if (btnHomeTop) {
    if (vistaDestino === 'vista-menu') {
      btnHomeTop.classList.add('hidden');
    } else {
      btnHomeTop.classList.remove('hidden');
    }
  }

  // Acciones automáticas al entrar a cada pantalla
  if (vistaDestino === 'vista-radar') {
    cargarAlertasMantenimiento();
  } else if (vistaDestino === 'vista-buscar') {
    setTimeout(() => document.getElementById('input-buscar-telefono')?.focus(), 80);
  } else if (vistaDestino === 'vista-registrar') {
    setTimeout(() => document.getElementById('cli-nombre')?.focus(), 80);
  } else if (vistaDestino === 'vista-estados') {
    cargarListaMecanicos();
    cargarPatioCompleto();
  } else if (vistaDestino === 'vista-inventario') {
    cargarInventario(true);
  } else if (vistaDestino === 'vista-reportes') {
    cargarEstadoInfraestructura();
    cargarListaMecanicos();
    if (!reporteRangoActivo) {
      aplicarRangoReporte('mes');
    } else {
      cargarReporteFinanciero();
    }
  }

  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function volverVistaAnterior() {
  if (vistaAnterior && vistaAnterior !== 'vista-expediente' && vistaAnterior !== 'vista-vehiculo-historial') {
    navegarA(vistaAnterior);
  } else {
    navegarA('vista-menu');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  inicializarTema();
  cargarConfiguracionPublica();
  inicializarDragDropPatio();
  verificarSesionActiva();

  // --- EVENTOS DE LOGIN Y SESIÓN ---
  document.getElementById('form-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = getValorElemento('login-user').trim();
    const password = getValorElemento('login-pass');

    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      const data = await leerJsonSeguro(res);

      if (res.ok) {
        token = data.token;
        rolUsuario = data.rol;
        localStorage.setItem('taller_token', token);
        localStorage.setItem('taller_rol', rolUsuario);
        document.getElementById('form-login').reset();
        verificarSesionActiva();
      } else {
        alert(data.error || 'Error al iniciar sesión.');
      }
    } catch (error) {
      console.error('Error en login:', error);
      alert('No se pudo conectar con el servidor.');
    }
  });

  document.getElementById('btn-logout').addEventListener('click', cerrarSesion);
  document.getElementById('btn-admin-usuarios').addEventListener('click', abrirModalUsuarios);
  document.getElementById('btn-admin-config')?.addEventListener('click', abrirModalConfigTaller);
  document.getElementById('btn-cambiar-password')?.addEventListener('click', abrirModalCambiarPassword);
  document.getElementById('btn-subir-logo')?.addEventListener('click', subirLogoTaller);
  document.getElementById('btn-quitar-logo')?.addEventListener('click', quitarLogoFormulario);

  // --- GUARDAR CONFIGURACIÓN DEL TALLER (SOLO ADMIN) ---
  document.getElementById('form-config-taller')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btnGuardar = document.getElementById('btn-guardar-config');
    const payload = {
      nombre_taller: getValorElemento('cfg-nombre').trim(),
      subtitulo: getValorElemento('cfg-subtitulo').trim(),
      telefono: getValorElemento('cfg-telefono').trim(),
      direccion: getValorElemento('cfg-direccion').trim(),
      logo_url: getValorElemento('cfg-logo-url').trim(),
      logo_public_id: getValorElemento('cfg-logo-public-id').trim(),
      tema_default: getValorElemento('cfg-tema-default', 'default')
    };

    if (!payload.nombre_taller) {
      alert('El nombre del taller es obligatorio.');
      return;
    }

    if (btnGuardar) {
      btnGuardar.disabled = true;
      btnGuardar.innerText = 'Guardando...';
    }

    try {
      const res = await fetchSeguro('/api/config/taller', {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
      const data = await leerJsonSeguro(res);
      if (res.ok) {
        aplicarBrandingTaller(data.config || payload);
        if (!localStorage.getItem('taller_tema')) {
          aplicarTema(configTallerGlobal.tema_default, false);
        }
        cerrarModales();
        alert(data.message || 'Configuración del taller guardada.');
      } else {
        alert(data.error || 'No se pudo guardar la configuración del taller.');
      }
    } catch (err) {
      if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
        console.error('Error guardando configuración:', err);
        alert('Error de conexión al guardar la configuración.');
      }
    } finally {
      if (btnGuardar) {
        btnGuardar.disabled = false;
        btnGuardar.innerText = '💾 Guardar Configuración';
      }
    }
  });

  // Delegación segura para visor de evidencias (evita interpolación JS en atributos onclick)
  document.addEventListener('click', (e) => {
    const trigger = e.target.closest('.js-lightbox-trigger');
    if (!trigger) return;
    const url = trigger.dataset.lightboxUrl || '';
    const caption = trigger.dataset.lightboxCaption || '';
    if (url) abrirLightbox(url, caption);
  });

  // Delegación segura para acciones de usuarios en modal de administración
  document.getElementById('lista-usuarios')?.addEventListener('click', (e) => {
    const btnReset = e.target.closest('.js-btn-reset-pass');
    if (btnReset) {
      restablecerPasswordUsuario(Number(btnReset.dataset.userId), btnReset.dataset.username || '');
      return;
    }
    const btnDel = e.target.closest('.js-btn-del-user');
    if (btnDel) {
      eliminarUsuario(Number(btnDel.dataset.userId));
    }
  });

  // --- CAMBIO DE CONTRASEÑA PROPIA ---
  document.getElementById('form-cambiar-password')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const passwordActual = getValorElemento('pass-actual');
    const passwordNueva = getValorElemento('pass-nueva');
    const passwordConfirmar = getValorElemento('pass-confirmar');
    const btnGuardar = document.getElementById('btn-guardar-password');

    if (passwordNueva.length < 6) {
      alert('La nueva contraseña debe tener al menos 6 caracteres.');
      return;
    }
    if (passwordNueva !== passwordConfirmar) {
      alert('La confirmación de la nueva contraseña no coincide.');
      return;
    }
    if (passwordActual === passwordNueva) {
      alert('La nueva contraseña debe ser diferente a la actual.');
      return;
    }

    if (btnGuardar) {
      btnGuardar.disabled = true;
      btnGuardar.innerText = 'Guardando...';
    }

    try {
      const res = await fetchSeguro('/api/usuarios/cambiar-password', {
        method: 'PUT',
        body: JSON.stringify({
          password_actual: passwordActual,
          password_nueva: passwordNueva
        })
      });
      const data = await leerJsonSeguro(res);
      if (res.ok) {
        document.getElementById('form-cambiar-password').reset();
        cerrarModales();
        alert(data.message || 'Contraseña actualizada correctamente.');
      } else {
        alert(data.error || 'No se pudo actualizar la contraseña.');
      }
    } catch (err) {
      if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
        console.error('Error cambiando contraseña:', err);
        alert('Error de conexión al cambiar la contraseña.');
      }
    } finally {
      if (btnGuardar) {
        btnGuardar.disabled = false;
        btnGuardar.innerText = 'Guardar Contraseña';
      }
    }
  });

  // --- EVENTOS DE ADMINISTRACIÓN DE USUARIOS ---
  document.getElementById('form-nuevo-usuario').addEventListener('submit', async (e) => {
    e.preventDefault();
    const user = getValorElemento('nuevo-user').trim();
    const pass = getValorElemento('nuevo-pass');
    const rol = getValorElemento('nuevo-rol', 'empleado');

    try {
      const res = await fetchSeguro('/api/usuarios', {
        method: 'POST',
        body: JSON.stringify({ username: user, password: pass, rol: rol })
      });
      const data = await leerJsonSeguro(res);
      if (res.ok) {
        document.getElementById('form-nuevo-usuario').reset();
        cargarUsuarios();
      } else {
        alert(data.error || 'Error al crear usuario.');
      }
    } catch (err) {
      console.error(err);
    }
  });

  // --- EVENTOS DE BÚSQUEDA OMNICANAL Y REFACCIONES ---
  document.getElementById('btn-buscar').addEventListener('click', buscarClienteOmnicanal);
  document.getElementById('input-buscar-telefono').addEventListener('keyup', (e) => {
    if (e.key === 'Enter') buscarClienteOmnicanal();
  });

  document.getElementById('btn-agregar-refaccion').addEventListener('click', agregarRefaccionDinamica);
  document.getElementById('btn-agregar-ref-inventario')?.addEventListener('click', agregarRefaccionDesdeInventario);
  document.getElementById('ref-inv-cantidad')?.addEventListener('keyup', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      agregarRefaccionDesdeInventario();
    }
  });
  document.getElementById('ref-precio').addEventListener('keyup', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      agregarRefaccionDinamica();
    }
  });

  // --- DELEGACIÓN Y FORMULARIO DE INVENTARIO ---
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

  document.getElementById('form-producto-inventario')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btnGuardar = document.getElementById('btn-guardar-producto-inv');
    const prodId = getValorElemento('inv-id').trim();
    const payload = {
      nombre: getValorElemento('inv-nombre').trim(),
      codigo: getValorElemento('inv-codigo').trim(),
      categoria: getValorElemento('inv-categoria').trim() || 'General',
      precio: Math.max(0, parseFloat(getValorElemento('inv-precio')) || 0),
      cantidad: Math.max(0, parseInt(getValorElemento('inv-cantidad'), 10) || 0),
      stock_minimo: Math.max(0, parseInt(getValorElemento('inv-stock-minimo'), 10) || 0)
    };

    if (!payload.nombre) {
      alert('El nombre del producto es obligatorio.');
      return;
    }

    if (btnGuardar) {
      btnGuardar.disabled = true;
      btnGuardar.innerText = 'Guardando...';
    }

    try {
      const method = prodId ? 'PUT' : 'POST';
      const url = prodId ? `/api/inventario/${Number(prodId)}` : '/api/inventario';
      const res = await fetchSeguro(url, { method, body: JSON.stringify(payload) });
      const data = await leerJsonSeguro(res);
      if (res.ok) {
        cerrarModales();
        await cargarInventario(true);
      } else {
        alert(data.error || 'No se pudo guardar el producto.');
      }
    } catch (err) {
      if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
        console.error('Error guardando producto:', err);
        alert('Error de conexión al guardar el producto.');
      }
    } finally {
      if (btnGuardar) {
        btnGuardar.disabled = false;
        btnGuardar.innerText = '💾 Guardar Producto';
      }
    }
  });

  document.getElementById('srv-costo-obra').addEventListener('input', calcularTotalesFormulario);
  document.getElementById('btn-subir-evidencia').addEventListener('click', subirEvidenciasSeleccionadas);

  // --- REGISTRAR NUEVO CLIENTE ---
  document.getElementById('form-cliente').addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = {
      nombre: getValorElemento('cli-nombre').trim(),
      telefono: getValorElemento('cli-telefono').trim(),
      email: getValorElemento('cli-email').trim(),
      notas: getValorElemento('cli-notas').trim()
    };
    try {
      const res = await fetchSeguro('/api/clientes', { method: 'POST', body: JSON.stringify(data) });
      const result = await leerJsonSeguro(res);
      if (res.ok) {
        document.getElementById('form-cliente').reset();
        vistaActual = 'vista-menu';
        cargarExpedienteCompleto(result.id, true);
      } else {
        alert(result.error || 'Error al registrar cliente.');
      }
    } catch (err) {
      console.error(err);
      alert('Error de conexión al guardar el cliente.');
    }
  });

  // --- EDITAR CLIENTE ---
  document.getElementById('form-edit-cliente').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = getValorElemento('edit-cli-id');
    const data = {
      nombre: getValorElemento('edit-cli-nombre').trim(),
      telefono: getValorElemento('edit-cli-telefono').trim(),
      email: getValorElemento('edit-cli-email').trim(),
      notas: getValorElemento('edit-cli-notas').trim()
    };
    try {
      const res = await fetchSeguro(`/api/clientes/${id}`, { method: 'PUT', body: JSON.stringify(data) });
      const result = await leerJsonSeguro(res);
      if (res.ok) {
        cerrarModales();
        cargarExpedienteCompleto(id, true);
        cargarAlertasMantenimiento();
      } else {
        alert(result.error || 'Error al actualizar cliente.');
      }
    } catch (err) {
      console.error(err);
      alert('Error de conexión al actualizar el cliente.');
    }
  });

  // --- GUARDAR / EDITAR VEHÍCULO ---
  document.getElementById('form-vehiculo').addEventListener('submit', async (e) => {
    e.preventDefault();
    const vehId = getValorElemento('veh-id');
    const data = {
      cliente_id: clienteActualId,
      marca: getValorElemento('veh-marca').trim(),
      modelo: getValorElemento('veh-modelo').trim(),
      anio: parseInt(getValorElemento('veh-anio'), 10),
      placas: getValorElemento('veh-placas').trim(),
      kilometraje: parseInt(getValorElemento('veh-km'), 10) || 0
    };

    const method = vehId ? 'PUT' : 'POST';
    const url = vehId ? `/api/vehiculos/${vehId}` : '/api/vehiculos';

    try {
      const res = await fetchSeguro(url, { method, body: JSON.stringify(data) });
      const result = await leerJsonSeguro(res);
      if (res.ok) {
        cerrarModales();
        const estabaEnHistorialVehiculo = (vistaActual === 'vista-vehiculo-historial' && vehiculoSeleccionadoId);
        await cargarExpedienteCompleto(clienteActualId, !estabaEnHistorialVehiculo);
        if (estabaEnHistorialVehiculo) {
          abrirHistorialVehiculo(vehiculoSeleccionadoId);
        }
        cargarAlertasMantenimiento();
      } else {
        alert(result.error || 'Error al guardar vehículo.');
      }
    } catch (err) {
      console.error(err);
      alert('Error de conexión al guardar el vehículo.');
    }
  });

  // --- GUARDAR / EDITAR ORDEN DE SERVICIO / COTIZACIÓN ---
  const formServicioEl = document.getElementById('form-servicio');
  if (formServicioEl) {
    formServicioEl.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btnGuardar = document.getElementById('btn-guardar-servicio');
      const srvId = getValorElemento('srv-id').trim();
      const vehiculoId = getValorElemento('srv-vehiculo-id').trim();
      const diagnostico = getValorElemento('srv-diagnostico').trim();

      if (!srvId && !vehiculoId) {
        alert('Error interno: No se detectó el ID del vehículo. Cierra este cuadro y vuelve a presionar "Nueva Orden".');
        return;
      }

      if (!diagnostico) {
        alert('Por favor, escribe el Motivo de Ingreso / Falla Reportada antes de guardar.');
        document.getElementById('srv-diagnostico')?.focus();
        return;
      }

      const data = {
        vehiculo_id: vehiculoId,
        fecha: getValorElemento('srv-fecha') || obtenerFechaLocalISO(),
        kilometraje_ingreso: Math.max(0, parseInt(getValorElemento('srv-km-ingreso'), 10) || 0),
        diagnostico: diagnostico,
        trabajo_realizado: getValorElemento('srv-trabajo').trim(),
        refacciones: JSON.stringify(Array.isArray(refaccionesTemporales) ? refaccionesTemporales : []),
        evidencias: JSON.stringify(Array.isArray(evidenciasTemporales) ? evidenciasTemporales : []),
        costo_piezas: Math.max(0, parseFloat(getValorElemento('srv-costo-piezas')) || 0),
        costo_mano_obra: Math.max(0, parseFloat(getValorElemento('srv-costo-obra')) || 0),
        estado: getValorElemento('srv-estado', 'En Proceso'),
        mecanico_asignado: getValorElemento('srv-mecanico').trim(),
        proximo_servicio_fecha: getValorElemento('srv-proximo-fecha'),
        proximo_servicio_km: Math.max(0, parseInt(getValorElemento('srv-proximo-km'), 10) || 0),
        proximo_motivo: getValorElemento('srv-proximo-motivo').trim()
      };

      const method = srvId ? 'PUT' : 'POST';
      const url = srvId ? `/api/servicios/${srvId}` : '/api/servicios';

      if (btnGuardar) {
        btnGuardar.disabled = true;
        btnGuardar.innerText = 'Guardando...';
      }

      try {
        const res = await fetchSeguro(url, { method, body: JSON.stringify(data) });
        const result = await leerJsonSeguro(res);

        if (res.ok) {
          cerrarModales();
          if (clienteActualId) {
            const estabaEnHistorialVehiculo = (vistaActual === 'vista-vehiculo-historial' && vehiculoSeleccionadoId);
            await cargarExpedienteCompleto(clienteActualId, !estabaEnHistorialVehiculo);
            if (estabaEnHistorialVehiculo) {
              abrirHistorialVehiculo(vehiculoSeleccionadoId);
            }
          }
          cargarAlertasMantenimiento();
          cargarListaMecanicos();
          cargarInventario(vistaActual === 'vista-inventario');
        } else {
          alert(result.error || `No se pudo guardar la orden (Código ${res.status}).`);
        }
      } catch (err) {
        console.error('Error al guardar orden:', err);
        if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
          alert(`Error de conexión al guardar la orden: ${err.message}`);
        }
      } finally {
        if (btnGuardar) {
          btnGuardar.disabled = false;
          btnGuardar.innerText = 'Guardar Orden';
        }
      }
    });
  }

  document.getElementById('btn-nuevo-vehiculo').addEventListener('click', () => { abrirModalVehiculo(); });

  document.getElementById('btn-editar-cliente').addEventListener('click', () => {
    if (!clienteDataGlobal) return;
    setValorElemento('edit-cli-id', clienteDataGlobal.id);
    setValorElemento('edit-cli-nombre', clienteDataGlobal.nombre);
    setValorElemento('edit-cli-telefono', clienteDataGlobal.telefono);
    setValorElemento('edit-cli-email', clienteDataGlobal.email || '');
    setValorElemento('edit-cli-notas', clienteDataGlobal.notas || '');
    document.getElementById('modal-cliente').classList.remove('hidden');
  });
});

// --- CONFIGURACIÓN Y BRANDING DEL TALLER ---
async function cargarConfiguracionPublica() {
  try {
    const res = await fetch('/api/config/publica');
    if (!res.ok) return;
    const cfg = await leerJsonSeguro(res);
    aplicarBrandingTaller(cfg);
    if (!localStorage.getItem('taller_tema') && cfg.tema_default) {
      aplicarTema(cfg.tema_default, false);
    }
  } catch (e) {
    console.warn('No se pudo cargar la configuración pública del taller.');
  }
}

function aplicarBrandingTaller(cfg = {}) {
  configTallerGlobal = {
    nombre_taller: String(cfg.nombre_taller || configTallerGlobal.nombre_taller || 'Tu Taller Mecánico').trim(),
    subtitulo: String(cfg.subtitulo || configTallerGlobal.subtitulo || '').trim(),
    telefono: String(cfg.telefono || '').trim(),
    direccion: String(cfg.direccion || '').trim(),
    logo_url: esUrlImagenSegura(cfg.logo_url) ? String(cfg.logo_url).trim() : '',
    logo_public_id: String(cfg.logo_public_id || '').trim(),
    tema_default: TEMAS_VALIDOS.includes(cfg.tema_default) ? cfg.tema_default : 'default'
  };

  const nombre = obtenerNombreTaller();
  const subtitulo = obtenerSubtituloTaller();
  const contacto = obtenerContactoTallerLinea();
  const tieneLogo = Boolean(configTallerGlobal.logo_url);

  document.title = `${nombre} - Gestión Automotriz`;

  const loginSub = document.getElementById('login-taller-subtitulo');
  if (loginSub) loginSub.innerText = `${nombre} — Panel Administrativo`;

  const loginLogo = document.getElementById('login-logo-img');
  if (loginLogo) {
    if (tieneLogo) {
      loginLogo.src = configTallerGlobal.logo_url;
      loginLogo.classList.remove('hidden');
    } else {
      loginLogo.src = '';
      loginLogo.classList.add('hidden');
    }
  }

  const headerLogo = document.getElementById('header-logo-img');
  if (headerLogo) {
    if (tieneLogo) {
      headerLogo.src = configTallerGlobal.logo_url;
      headerLogo.classList.remove('hidden');
    } else {
      headerLogo.src = '';
      headerLogo.classList.add('hidden');
    }
  }

  const headerNombre = document.getElementById('header-taller-nombre');
  if (headerNombre) headerNombre.innerText = tieneLogo ? nombre.toUpperCase() : `⚙️ ${nombre.toUpperCase()} ⚙️`;

  const headerSub = document.getElementById('header-taller-subtitulo');
  if (headerSub) headerSub.innerText = subtitulo;

  const headerContacto = document.getElementById('header-taller-contacto');
  if (headerContacto) {
    if (contacto) {
      headerContacto.innerText = contacto;
      headerContacto.classList.remove('hidden');
    } else {
      headerContacto.innerText = '';
      headerContacto.classList.add('hidden');
    }
  }
}

function actualizarPreviewLogoFormulario(url) {
  const img = document.getElementById('cfg-logo-preview');
  const empty = document.getElementById('cfg-logo-empty');
  const segura = esUrlImagenSegura(url) ? url : '';
  if (img && empty) {
    if (segura) {
      img.src = segura;
      img.classList.remove('hidden');
      empty.classList.add('hidden');
    } else {
      img.src = '';
      img.classList.add('hidden');
      empty.classList.remove('hidden');
    }
  }
}

function abrirModalConfigTaller() {
  setValorElemento('cfg-nombre', configTallerGlobal.nombre_taller || '');
  setValorElemento('cfg-subtitulo', configTallerGlobal.subtitulo || '');
  setValorElemento('cfg-telefono', configTallerGlobal.telefono || '');
  setValorElemento('cfg-direccion', configTallerGlobal.direccion || '');
  setValorElemento('cfg-logo-url', configTallerGlobal.logo_url || '');
  setValorElemento('cfg-logo-public-id', configTallerGlobal.logo_public_id || '');
  setValorElemento('cfg-tema-default', configTallerGlobal.tema_default || 'default');
  const fileInput = document.getElementById('cfg-logo-archivo');
  if (fileInput) fileInput.value = '';
  const estado = document.getElementById('cfg-logo-estado');
  if (estado) estado.innerText = '';
  actualizarPreviewLogoFormulario(configTallerGlobal.logo_url || '');
  document.getElementById('modal-config-taller')?.classList.remove('hidden');
}

function quitarLogoFormulario() {
  setValorElemento('cfg-logo-url', '');
  setValorElemento('cfg-logo-public-id', '');
  const estado = document.getElementById('cfg-logo-estado');
  if (estado) estado.innerText = 'Logo quitado. Presiona "Guardar Configuración" para aplicar.';
  actualizarPreviewLogoFormulario('');
}

async function subirLogoTaller() {
  const inputFile = document.getElementById('cfg-logo-archivo');
  const btnSubir = document.getElementById('btn-subir-logo');
  const estado = document.getElementById('cfg-logo-estado');

  if (!inputFile || !inputFile.files || inputFile.files.length === 0) {
    alert('Selecciona una imagen (PNG, JPG o WEBP) antes de subir el logo.');
    return;
  }

  const archivo = inputFile.files[0];
  if (btnSubir) btnSubir.disabled = true;
  if (estado) estado.innerText = 'Subiendo logo...';

  try {
    let archivoFinal = archivo;
    let nombreFinal = archivo.name || `logo_${Date.now()}.png`;

    if (!infraConfigGlobal.cloudinaryActivo && archivo.size > 400 * 1024) {
      archivoFinal = await comprimirImagenArchivo(archivo, 520, 0.8);
      nombreFinal = `logo_${Date.now()}.jpg`;
    }

    const formData = new FormData();
    formData.append('logo', archivoFinal, nombreFinal);

    const res = await fetchSeguro('/api/config/logo', {
      method: 'POST',
      body: formData
    });
    const data = await leerJsonSeguro(res);

    if (!res.ok) {
      if (estado) estado.innerText = '❌ Error al subir logo';
      alert(data.error || 'No se pudo subir el logo.');
      return;
    }

    setValorElemento('cfg-logo-url', data.url || '');
    setValorElemento('cfg-logo-public-id', data.public_id || '');
    actualizarPreviewLogoFormulario(data.url || '');
    inputFile.value = '';
    if (estado) {
      estado.innerText = data.almacenamiento === 'cloudinary'
        ? '✔ Logo subido a Cloudinary. Presiona "Guardar Configuración" para aplicarlo.'
        : '✔ Logo cargado (modo temporal). Presiona "Guardar Configuración" para aplicarlo.';
    }
  } catch (err) {
    if (estado) estado.innerText = '❌ Error al subir logo';
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error subiendo logo:', err);
      alert(`Error al subir logo: ${err.message}`);
    }
  } finally {
    if (btnSubir) btnSubir.disabled = false;
  }
}

async function cargarListaMecanicos() {
  try {
    const res = await fetchSeguro('/api/mecanicos/lista');
    if (!res.ok) return;
    const lista = await leerJsonSeguro(res);
    listaMecanicosGlobal = Array.isArray(lista) ? lista : [];
    const datalist = document.getElementById('datalist-mecanicos');
    if (datalist) {
      datalist.innerHTML = listaMecanicosGlobal
        .map(nombre => `<option value="${escapeHtml(nombre)}"></option>`)
        .join('');
    }
    const selRepMecanico = document.getElementById('rep-mecanico');
    if (selRepMecanico) {
      const seleccionPrevia = selRepMecanico.value || 'todos';
      selRepMecanico.innerHTML = `
        <option value="todos">Todos los mecánicos</option>
        <option value="__SIN_ASIGNAR__">Sin asignar</option>
        ${listaMecanicosGlobal.map(nombre => `<option value="${escapeHtml(nombre)}">${escapeHtml(nombre)}</option>`).join('')}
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
        ${listaMecanicosGlobal.map(nombre => `<option value="${escapeHtml(nombre)}">👨‍🔧 ${escapeHtml(nombre)}</option>`).join('')}
      `;
      const existePatio = Array.from(selPatioMecanico.options).some(opt => opt.value === seleccionPreviaPatio);
      selPatioMecanico.value = existePatio ? seleccionPreviaPatio : 'todos';
    }
  } catch (e) {}
}

// --- FUNCIONES DE SEGURIDAD Y SESIÓN ---
function verificarSesionActiva() {
  if (token) {
    document.getElementById('login-overlay').classList.add('hidden');
    document.getElementById('main-container').style.display = 'block';

    const btnAdmin = document.getElementById('btn-admin-usuarios');
    const btnAdminConfig = document.getElementById('btn-admin-config');
    const tileAdmin = document.getElementById('tile-admin-usuarios');
    const tileAdminConfig = document.getElementById('tile-admin-config');
    const tileReportes = document.getElementById('tile-reportes');

    if (rolUsuario === 'admin') {
      btnAdmin?.classList.remove('hidden');
      btnAdminConfig?.classList.remove('hidden');
      tileAdmin?.classList.remove('hidden');
      tileAdminConfig?.classList.remove('hidden');
      tileReportes?.classList.remove('hidden');
    } else {
      btnAdmin?.classList.add('hidden');
      btnAdminConfig?.classList.add('hidden');
      tileAdmin?.classList.add('hidden');
      tileAdminConfig?.classList.add('hidden');
      tileReportes?.classList.add('hidden');
    }

    navegarA('vista-menu');
    cargarAlertasMantenimiento();
    cargarEstadoInfraestructura();
    cargarListaMecanicos();
    cargarInventario(false);
  } else {
    document.getElementById('login-overlay').classList.remove('hidden');
    document.getElementById('main-container').style.display = 'none';
  }
}

async function cargarEstadoInfraestructura() {
  try {
    const res = await fetchSeguro('/api/config/estado');
    if (!res.ok) return;
    infraConfigGlobal = await leerJsonSeguro(res);
    const bar = document.getElementById('rep-status-infra');
    if (bar) {
      const dbBadge = infraConfigGlobal.baseDatos.includes('PostgreSQL')
        ? '<span class="badge badge-Completado">🗄️ BD: PostgreSQL (Nube)</span>'
        : '<span class="badge badge-warning">🗄️ BD: SQLite (Local)</span>';
      const cloudBadge = infraConfigGlobal.cloudinaryActivo
        ? '<span class="badge badge-Completado">☁️ Fotos: Cloudinary Activo</span>'
        : '<span class="badge badge-warning">☁️ Fotos: Modo Temporal (Configura Cloudinary)</span>';
      bar.innerHTML = `${dbBadge} ${cloudBadge}`;
    }
  } catch (e) {}
}

function cerrarSesion() {
  token = null;
  rolUsuario = null;
  clienteActualId = null;
  clienteDataGlobal = null;
  vehiculoSeleccionadoId = null;
  reporteActualGlobal = null;
  reporteRangoActivo = null;
  reporteTabActiva = 'resumen';
  reporteBusquedaTexto = '';
  patioModoActual = 'kanban';
  patioActivosGlobal = [];
  patioConteosGlobal = {};
  patioMontosGlobal = {};
  patioListaCacheActual = [];
  inventarioGlobal = [];
  servicioEditandoStockOriginal = new Map();
  vistaActual = 'vista-menu';
  vistaAnterior = 'vista-menu';
  localStorage.removeItem('taller_token');
  localStorage.removeItem('taller_rol');
  verificarSesionActiva();
}

async function abrirModalUsuarios() {
  await cargarUsuarios();
  document.getElementById('modal-usuarios').classList.remove('hidden');
}

function abrirModalCambiarPassword() {
  const form = document.getElementById('form-cambiar-password');
  if (form) form.reset();
  document.getElementById('modal-cambiar-password')?.classList.remove('hidden');
  setTimeout(() => document.getElementById('pass-actual')?.focus(), 50);
}

async function cargarUsuarios() {
  const contenedor = document.getElementById('lista-usuarios');
  contenedor.innerHTML = '<p style="color: var(--text-muted);">Cargando usuarios...</p>';
  try {
    const res = await fetchSeguro('/api/usuarios');
    const usuarios = await leerJsonSeguro(res);
    contenedor.innerHTML = (Array.isArray(usuarios) ? usuarios : []).map(u => `
      <div class="result-item" style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; cursor: default;">
        <span>👤 <strong>${escapeHtml(u.username)}</strong> <small style="color: var(--text-muted);">(${escapeHtml(u.rol)})</small></span>
        <div style="display:flex; align-items:center; gap:8px;">
          <button type="button" class="btn btn-secondary btn-sm js-btn-reset-pass" data-user-id="${Number(u.id)}" data-username="${escapeHtml(u.username)}">🔑 Clave</button>
          <button type="button" class="ref-item-btn-del js-btn-del-user" data-user-id="${Number(u.id)}">Borrar</button>
        </div>
      </div>
    `).join('');
  } catch (e) {
    contenedor.innerHTML = '<p style="color: #ef4444;">Error al cargar la lista.</p>';
  }
}

async function restablecerPasswordUsuario(id, username) {
  const nueva = prompt(`Ingresa la nueva contraseña para "${username}" (mínimo 6 caracteres):`);
  if (nueva === null) return;
  if (nueva.length < 6 || nueva.length > 100) {
    alert('La contraseña debe tener entre 6 y 100 caracteres.');
    return;
  }
  try {
    const res = await fetchSeguro(`/api/usuarios/${Number(id)}/password`, {
      method: 'PUT',
      body: JSON.stringify({ password_nueva: nueva })
    });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      alert(data.message || `Contraseña de ${username} actualizada.`);
    } else {
      alert(data.error || 'No se pudo restablecer la contraseña.');
    }
  } catch (e) {
    if (e.message !== 'No autorizado' && e.message !== 'Sin permisos') {
      console.error(e);
      alert('Error de conexión al restablecer la contraseña.');
    }
  }
}

async function eliminarUsuario(id) {
  if (confirm('¿Seguro que deseas eliminar este usuario del sistema?')) {
    try {
      const res = await fetchSeguro(`/api/usuarios/${Number(id)}`, { method: 'DELETE' });
      if (res.ok) {
        cargarUsuarios();
      } else {
        const err = await leerJsonSeguro(res);
        alert(err.error || 'No se pudo eliminar el usuario.');
      }
    } catch (e) { console.error(e); }
  }
}

// --- SISTEMA DE ALERTAS Y RECORDATORIOS DE MANTENIMIENTO ---
function establecerFechaProxima(meses) {
  const fechaBaseInput = getValorElemento('srv-fecha');
  const fechaBase = fechaBaseInput ? new Date(fechaBaseInput + 'T12:00:00') : new Date();
  fechaBase.setMonth(fechaBase.getMonth() + meses);
  setValorElemento('srv-proximo-fecha', obtenerFechaLocalISO(fechaBase));
}

async function cargarAlertasMantenimiento() {
  const contenedor = document.getElementById('contenedor-alertas');
  try {
    const res = await fetchSeguro('/api/alertas/mantenimiento');
    if (!res.ok) return;
    const data = await leerJsonSeguro(res);
    alertasMantenimientoGlobal = Array.isArray(data) ? data : [];
    renderizarAlertasMantenimiento();
  } catch (error) {
    console.error('Error cargando alertas:', error);
    if (contenedor) {
      contenedor.innerHTML = '<p style="color: var(--text-muted); font-size: 0.9rem;">No se pudieron cargar las alertas.</p>';
    }
  }
}

function calcularDiasDiferencia(fechaObjetivoStr) {
  const hoy = new Date();
  hoy.setHours(0, 0, 0, 0);
  const objetivo = new Date(fechaObjetivoStr + 'T00:00:00');
  const diffMs = objetivo - hoy;
  return Math.round(diffMs / (1000 * 60 * 60 * 24));
}

function formatearTelefonoWhatsApp(telefonoRaw) {
  const soloNumeros = String(telefonoRaw || '').replace(/\D/g, '');
  return soloNumeros.length === 10 ? `${CODIGO_PAIS_WHATSAPP}${soloNumeros}` : soloNumeros;
}

function generarEnlaceWhatsApp(alerta) {
  const telefonoFinal = formatearTelefonoWhatsApp(alerta.cliente_telefono);

  const servicioDetalle = alerta.proximo_motivo
    ? `su servicio de *${alerta.proximo_motivo}*`
    : 'su servicio de mantenimiento preventivo';

  const kmDetalle = Number(alerta.proximo_servicio_km) > 0
    ? ` (o al alcanzar los ${Number(alerta.proximo_servicio_km).toLocaleString()} km)`
    : '';

  const mensaje = `Hola *${alerta.cliente_nombre}*, te saludamos de *${obtenerNombreTaller()}* 🔧. Te recordamos que tu *${alerta.marca} ${alerta.modelo}* (Placas: *${alerta.placas}*) tiene programado ${servicioDetalle} para la fecha *${alerta.proximo_servicio_fecha}*${kmDetalle}. ¿Gustas que te agendemos una cita?`;

  return `https://wa.me/${telefonoFinal}?text=${encodeURIComponent(mensaje)}`;
}

function generarEnlaceWhatsAppCotizacion(servicio, cliente, vehiculo) {
  const telefonoFinal = formatearTelefonoWhatsApp(cliente.telefono);
  const refs = parseRefacciones(servicio.refacciones);
  const total = (Number(servicio.costo_piezas) + Number(servicio.costo_mano_obra)).toFixed(2);

  let desglose = '';
  if (refs.length > 0) {
    desglose = refs.map(r => {
      const qtyTxt = Number(r.cantidad) > 1 ? ` (x${Number(r.cantidad)})` : '';
      return `• ${r.descripcion}${qtyTxt}: $${Number(r.precio).toFixed(2)}`;
    }).join('\n');
  } else if (Number(servicio.costo_piezas) > 0) {
    desglose = `• Refacciones: $${Number(servicio.costo_piezas).toFixed(2)}`;
  }

  const mensaje =
    `Hola *${cliente.nombre}*, te enviamos la cotización de *${obtenerNombreTaller()}* 🔧\n\n` +
    `🚗 *Vehículo:* ${vehiculo.marca || ''} ${vehiculo.modelo || ''} (${vehiculo.anio || ''}) — Placas: *${vehiculo.placas || 'N/A'}*\n` +
    `📋 *Motivo:* ${servicio.diagnostico}\n\n` +
    (desglose ? `*Refacciones:*\n${desglose}\n` : '') +
    `🛠️ *Mano de Obra:* $${Number(servicio.costo_mano_obra).toFixed(2)}\n` +
    `💰 *TOTAL ESTIMADO: $${total} MXN*\n\n` +
    `¿Autorizas que iniciemos con el trabajo?`;

  return `https://wa.me/${telefonoFinal}?text=${encodeURIComponent(mensaje)}`;
}

function generarEnlaceWhatsAppListo(item) {
  const telefonoFinal = formatearTelefonoWhatsApp(item.cliente_telefono);
  const total = (Number(item.costo_piezas) + Number(item.costo_mano_obra)).toFixed(2);
  const mensaje =
    `Hola *${item.cliente_nombre}*, te avisamos de *${obtenerNombreTaller()}* 🚗✅\n\n` +
    `Tu *${item.marca || ''} ${item.modelo || ''} (${item.anio || ''})* con placas *${item.placas || 'N/A'}* ya está *listo para recoger*.\n` +
    `💰 *Total del servicio:* $${Number(total).toLocaleString('es-MX', { minimumFractionDigits: 2 })} MXN\n\n` +
    `¡Te esperamos en el taller!`;
  return `https://wa.me/${telefonoFinal}?text=${encodeURIComponent(mensaje)}`;
}

function renderizarAlertasMantenimiento() {
  const contenedor = document.getElementById('contenedor-alertas');
  const filtro = getValorElemento('filtro-alertas-tipo', 'pendientes');
  const contadorEl = document.getElementById('contador-alertas');
  const tileContadorEl = document.getElementById('tile-contador-alertas');

  const pendientesCount = alertasMantenimientoGlobal.filter(a => Number(a.aviso_enviado) === 0).length;
  if (contadorEl) contadorEl.innerText = pendientesCount;
  if (tileContadorEl) tileContadorEl.innerText = pendientesCount;

  if (!contenedor) return;

  const listaFiltrada = filtro === 'pendientes'
    ? alertasMantenimientoGlobal.filter(a => Number(a.aviso_enviado) === 0)
    : alertasMantenimientoGlobal;

  if (listaFiltrada.length === 0) {
    contenedor.innerHTML = '<p style="color: var(--text-muted); font-size: 0.9rem;">✅ No hay recordatorios de mantenimiento pendientes por enviar en este momento.</p>';
    return;
  }

  contenedor.innerHTML = listaFiltrada.map(alerta => {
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
            <a href="${urlWhatsApp}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-whatsapp" onclick="marcarAvisoEnviado(${Number(alerta.servicio_id)}, true)">💬 Enviar WhatsApp</a>
            ${!yaAvisado
              ? `<button type="button" class="btn btn-secondary btn-sm" onclick="marcarAvisoEnviado(${Number(alerta.servicio_id)}, true)">✔ Marcar Avisado</button>`
              : `<button type="button" class="btn btn-secondary btn-sm" onclick="marcarAvisoEnviado(${Number(alerta.servicio_id)}, false)">↩ Reabrir Aviso</button>`
            }
            <button type="button" class="btn btn-secondary btn-sm" onclick="cargarExpedienteCompleto(${Number(alerta.cliente_id)}, true)">📂 Ver Expediente</button>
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
  }).join('');
}

async function marcarAvisoEnviado(servicioId, estadoEnviado) {
  try {
    const res = await fetchSeguro(`/api/servicios/${Number(servicioId)}/aviso-enviado`, {
      method: 'PUT',
      body: JSON.stringify({ enviado: estadoEnviado })
    });
    if (res.ok) {
      cargarAlertasMantenimiento();
    }
  } catch (error) {
    console.error('Error actualizando estado de aviso:', error);
  }
}

// =========================================================================
// MÓDULO DE ADMINISTRACIÓN DE INVENTARIOS Y STOCK AUTOMÁTICO
// =========================================================================
async function cargarInventario(renderizar = false) {
  try {
    const res = await fetchSeguro('/api/inventario');
    if (!res.ok) return;
    const data = await leerJsonSeguro(res);
    inventarioGlobal = Array.isArray(data) ? data : [];

    const bajos = inventarioGlobal.filter(p => Number(p.cantidad) <= Number(p.stock_minimo || 0)).length;
    const tileBadge = document.getElementById('tile-contador-stock-bajo');
    if (tileBadge) {
      tileBadge.innerText = bajos;
      tileBadge.classList.toggle('hidden', bajos === 0);
    }

    poblarSelectorInventarioOrden();

    if (renderizar || vistaActual === 'vista-inventario') {
      renderizarVistaInventario();
    }
  } catch (err) {
    console.error('Error cargando inventario:', err);
  }
}

function renderizarVistaInventario() {
  const kpisEl = document.getElementById('inv-kpis');
  if (kpisEl) {
    const totalProductos = inventarioGlobal.length;
    const totalUnidades = inventarioGlobal.reduce((acc, p) => acc + (Number(p.cantidad) || 0), 0);
    const valorTotal = inventarioGlobal.reduce((acc, p) => acc + ((Number(p.precio) || 0) * (Number(p.cantidad) || 0)), 0);
    const stockBajo = inventarioGlobal.filter(p => Number(p.cantidad) > 0 && Number(p.cantidad) <= Number(p.stock_minimo || 0)).length;
    const agotados = inventarioGlobal.filter(p => Number(p.cantidad) <= 0).length;

    kpisEl.innerHTML = `
      <div class="kpi-card" style="border-top-color: #14b8a6;">
        <div class="kpi-label">Productos Registrados</div>
        <div class="kpi-value">${totalProductos}</div>
        <div class="kpi-sub">En catálogo del taller</div>
      </div>
      <div class="kpi-card" style="border-top-color: #3b82f6;">
        <div class="kpi-label">Unidades en Stock</div>
        <div class="kpi-value">${totalUnidades.toLocaleString('es-MX')}</div>
        <div class="kpi-sub">Piezas disponibles</div>
      </div>
      <div class="kpi-card" style="border-top-color: #10b981;">
        <div class="kpi-label">Valor del Inventario</div>
        <div class="kpi-value" style="color: var(--kpi-green);">${formatearMoneda(valorTotal)}</div>
        <div class="kpi-sub">Precio × Existencias</div>
      </div>
      <div class="kpi-card" style="border-top-color: ${agotados > 0 ? '#ef4444' : '#f59e0b'};">
        <div class="kpi-label">Alertas de Stock</div>
        <div class="kpi-value" style="color: ${agotados > 0 ? '#f87171' : '#fbbf24'};">${stockBajo + agotados}</div>
        <div class="kpi-sub">${agotados} agotado(s) · ${stockBajo} bajo mínimo</div>
      </div>
    `;
  }
  renderizarTablaInventario();
}

function renderizarTablaInventario() {
  const cont = document.getElementById('inv-tabla-contenedor');
  if (!cont) return;

  const termino = getValorElemento('inv-buscar').trim().toLowerCase();
  const filtroStock = getValorElemento('inv-filtro-stock', 'todos');

  const filtrados = inventarioGlobal.filter(p => {
    const qty = Number(p.cantidad) || 0;
    const min = Number(p.stock_minimo) || 0;
    if (filtroStock === 'agotado' && qty > 0) return false;
    if (filtroStock === 'bajo' && !(qty > 0 && qty <= min)) return false;
    if (filtroStock === 'disponible' && qty <= min) return false;

    if (termino) {
      const texto = `${p.codigo || ''} ${p.nombre || ''} ${p.categoria || ''}`.toLowerCase();
      if (!texto.includes(termino)) return false;
    }
    return true;
  });

  if (filtrados.length === 0) {
    cont.innerHTML = inventarioGlobal.length === 0
      ? '<p style="color: var(--text-muted); font-size: 0.9rem; padding: 12px 0;">Aún no hay productos en el inventario. Haz clic en <strong>"➕ Nuevo Producto"</strong> para agregar el primero.</p>'
      : '<p style="color: var(--text-muted); font-size: 0.9rem; padding: 12px 0;">No se encontraron productos con ese criterio de búsqueda.</p>';
    return;
  }

  const rowsHtml = filtrados.map(p => {
    const qty = Number(p.cantidad) || 0;
    const min = Number(p.stock_minimo) || 0;
    const precio = Number(p.precio) || 0;
    const valorLinea = qty * precio;

    let badgeStock = `<span class="badge badge-Completado">${qty} disp.</span>`;
    if (qty <= 0) {
      badgeStock = '<span class="badge badge-danger">0 · Agotado</span>';
    } else if (qty <= min) {
      badgeStock = `<span class="badge badge-warning">${qty} · Bajo</span>`;
    }

    return `
      <tr>
        <td class="nowrap-cell">${p.codigo ? `<span class="plate-pill">${escapeHtml(p.codigo)}</span>` : '<span style="color: var(--text-muted);">—</span>'}</td>
        <td><strong>${escapeHtml(p.nombre)}</strong></td>
        <td class="nowrap-cell"><span style="font-size: 0.82rem; color: var(--text-muted);">${escapeHtml(p.categoria || 'General')}</span></td>
        <td class="num-col">${formatearMoneda(precio)}</td>
        <td class="nowrap-cell">
          <div class="stock-adjust-group">
            <button type="button" class="btn-stock-step js-inv-step" data-inv-id="${Number(p.id)}" data-delta="-1" title="Restar 1" ${qty <= 0 ? 'disabled' : ''}>−</button>
            ${badgeStock}
            <button type="button" class="btn-stock-step js-inv-step" data-inv-id="${Number(p.id)}" data-delta="1" title="Sumar 1">+</button>
          </div>
        </td>
        <td class="num-col"><strong>${formatearMoneda(valorLinea)}</strong></td>
        <td class="nowrap-cell">
          <div style="display: flex; gap: 6px;">
            <button type="button" class="btn btn-secondary btn-sm js-inv-edit" data-inv-id="${Number(p.id)}">✏️ Editar</button>
            <button type="button" class="btn btn-danger btn-sm js-inv-del" data-inv-id="${Number(p.id)}">🗑️</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  cont.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>Código</th>
          <th>Producto</th>
          <th>Categoría</th>
          <th class="num-col">Precio Unit.</th>
          <th>Stock</th>
          <th class="num-col">Valor Total</th>
          <th>Acciones</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  `;
}

function abrirModalProductoInventario(producto = null) {
  const form = document.getElementById('form-producto-inventario');
  if (form) form.reset();

  if (producto) {
    document.getElementById('modal-inv-titulo').innerText = '✏️ Editar Producto de Inventario';
    setValorElemento('inv-id', producto.id);
    setValorElemento('inv-nombre', producto.nombre || '');
    setValorElemento('inv-codigo', producto.codigo || '');
    setValorElemento('inv-categoria', producto.categoria || 'General');
    setValorElemento('inv-precio', Number(producto.precio) || 0);
    setValorElemento('inv-cantidad', Number(producto.cantidad) || 0);
    setValorElemento('inv-stock-minimo', Number(producto.stock_minimo ?? 3));
  } else {
    document.getElementById('modal-inv-titulo').innerText = '📦 Nuevo Producto de Inventario';
    setValorElemento('inv-id', '');
    setValorElemento('inv-categoria', 'General');
    setValorElemento('inv-stock-minimo', 3);
  }

  document.getElementById('modal-producto-inventario')?.classList.remove('hidden');
  setTimeout(() => document.getElementById('inv-nombre')?.focus(), 50);
}

function editarProductoInventarioPorId(id) {
  const prod = inventarioGlobal.find(p => Number(p.id) === Number(id));
  if (prod) abrirModalProductoInventario(prod);
}

async function ajustarCantidadRapidaInventario(id, delta) {
  const prod = inventarioGlobal.find(p => Number(p.id) === Number(id));
  if (!prod) return;
  const nuevaCantidad = Math.max(0, (Number(prod.cantidad) || 0) + Number(delta));
  if (nuevaCantidad === Number(prod.cantidad)) return;

  try {
    const res = await fetchSeguro(`/api/inventario/${Number(id)}`, {
      method: 'PUT',
      body: JSON.stringify({
        codigo: prod.codigo || '',
        nombre: prod.nombre,
        categoria: prod.categoria || 'General',
        precio: Number(prod.precio) || 0,
        cantidad: nuevaCantidad,
        stock_minimo: Number(prod.stock_minimo ?? 3)
      })
    });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      await cargarInventario(true);
    } else {
      alert(data.error || 'No se pudo ajustar el stock.');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error ajustando stock rápido:', err);
    }
  }
}

async function eliminarProductoInventario(id) {
  const prod = inventarioGlobal.find(p => Number(p.id) === Number(id));
  const nombre = prod ? prod.nombre : `#${id}`;
  if (!confirm(`¿Seguro que deseas eliminar "${nombre}" del inventario?`)) return;

  try {
    const res = await fetchSeguro(`/api/inventario/${Number(id)}`, { method: 'DELETE' });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      await cargarInventario(true);
    } else {
      alert(data.error || 'No se pudo eliminar el producto.');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error eliminando producto:', err);
    }
  }
}

function poblarSelectorInventarioOrden() {
  const select = document.getElementById('ref-inv-producto');
  if (!select) return;

  const valorPrevio = select.value;
  const opciones = inventarioGlobal.map(p => {
    const stockBD = Number(p.cantidad) || 0;
    const reservadoPorEstaOrden = servicioEditandoStockOriginal.get(Number(p.id)) || 0;
    const stockEfectivo = stockBD + reservadoPorEstaOrden;
    const skuTxt = p.codigo ? `[${p.codigo}] ` : '';
    const stockTxt = stockEfectivo > 0 ? `Stock: ${stockEfectivo}` : 'AGOTADO';
    return `<option value="${Number(p.id)}">${escapeHtml(skuTxt + p.nombre)} — ${formatearMoneda(p.precio)} (${stockTxt})</option>`;
  }).join('');

  select.innerHTML = `<option value="">-- Selecciona un producto del inventario --</option>${opciones}`;
  if (valorPrevio) select.value = valorPrevio;
}

function agregarRefaccionDesdeInventario() {
  const selectEl = document.getElementById('ref-inv-producto');
  const cantEl = document.getElementById('ref-inv-cantidad');
  const prodId = parseInt(selectEl?.value, 10);
  const cantidad = Math.max(1, parseInt(cantEl?.value, 10) || 1);

  if (isNaN(prodId) || prodId <= 0) {
    alert('Selecciona un producto del inventario primero.');
    return;
  }

  const prod = inventarioGlobal.find(p => Number(p.id) === prodId);
  if (!prod) {
    alert('Producto no encontrado en el inventario.');
    return;
  }

  if (!Array.isArray(refaccionesTemporales)) refaccionesTemporales = [];

  const yaEnOrden = refaccionesTemporales
    .filter(r => Number(r.producto_id) === prodId)
    .reduce((acc, r) => acc + (Math.max(1, parseInt(r.cantidad, 10) || 1)), 0);

  const stockDisponible = (Number(prod.cantidad) || 0) + (servicioEditandoStockOriginal.get(prodId) || 0);
  const estadoSeleccionado = getValorElemento('srv-estado', 'En Proceso');

  if (estadoSeleccionado !== 'Cotización' && (yaEnOrden + cantidad) > stockDisponible) {
    alert(`Stock insuficiente para "${prod.nombre}". Disponible: ${stockDisponible}, ya agregados: ${yaEnOrden}.`);
    return;
  }

  const existente = refaccionesTemporales.find(r => Number(r.producto_id) === prodId);
  if (existente) {
    existente.cantidad = (Math.max(1, parseInt(existente.cantidad, 10) || 1)) + cantidad;
    existente.precio_unitario = Number(prod.precio) || 0;
    existente.precio = Number((existente.cantidad * existente.precio_unitario).toFixed(2));
  } else {
    const unit = Number(prod.precio) || 0;
    refaccionesTemporales.push({
      producto_id: prodId,
      descripcion: prod.nombre,
      cantidad,
      precio_unitario: unit,
      precio: Number((unit * cantidad).toFixed(2))
    });
  }

  if (selectEl) selectEl.value = '';
  if (cantEl) cantEl.value = 1;
  renderizarRefaccionesFormulario();
}

function actualizarAvisoStockModal() {
  const avisoEl = document.getElementById('srv-stock-aviso');
  if (!avisoEl) return;

  const tieneInv = Array.isArray(refaccionesTemporales) && refaccionesTemporales.some(r => Number(r.producto_id) > 0);
  if (!tieneInv) {
    avisoEl.classList.add('hidden');
    avisoEl.innerText = '';
    return;
  }

  const estado = getValorElemento('srv-estado', 'En Proceso');
  avisoEl.classList.remove('hidden');
  if (estado === 'Cotización') {
    avisoEl.innerText = 'ℹ️ En estado "Cotización" no se descuenta el inventario. El stock se descontará automáticamente cuando la orden pase a "En Proceso".';
  } else {
    avisoEl.innerText = `📦 Al guardar en estado "${estado}", el stock de los productos de inventario se descontará/ajustará automáticamente.`;
  }
}

// --- LÓGICA DE REFACCIONES DINÁMICAS ---
function agregarRefaccionDinamica() {
  const nombreInput = document.getElementById('ref-nombre');
  const precioInput = document.getElementById('ref-precio');
  const descripcion = nombreInput.value.trim();
  const precio = Math.max(0, parseFloat(precioInput.value) || 0);

  if (!descripcion) {
    alert('Ingresa una descripción o nombre para la refacción.');
    return;
  }

  if (!Array.isArray(refaccionesTemporales)) refaccionesTemporales = [];
  refaccionesTemporales.push({ descripcion, precio });
  nombreInput.value = '';
  precioInput.value = '';
  nombreInput.focus();

  renderizarRefaccionesFormulario();
}

function eliminarRefaccionDinamica(index) {
  if (!Array.isArray(refaccionesTemporales)) refaccionesTemporales = [];
  refaccionesTemporales.splice(index, 1);
  renderizarRefaccionesFormulario();
}

function renderizarRefaccionesFormulario() {
  const contenedor = document.getElementById('lista-refacciones');
  if (!contenedor) return;
  contenedor.innerHTML = '';
  let totalPiezas = 0;

  const listaSegura = Array.isArray(refaccionesTemporales) ? refaccionesTemporales : [];
  listaSegura.forEach((item, index) => {
    const precioItem = Number(item.precio) || 0;
    const esInv = Number(item.producto_id) > 0;
    const cant = Math.max(1, parseInt(item.cantidad, 10) || 1);
    const unit = item.precio_unitario !== undefined ? Number(item.precio_unitario) : (precioItem / cant);
    totalPiezas += precioItem;
    const div = document.createElement('div');
    div.className = 'ref-item';
    div.innerHTML = `
      <span>
        ${esInv ? '📦' : '🔧'} <strong>${escapeHtml(item.descripcion)}</strong>
        ${esInv ? `<small style="color: var(--text-muted); margin-left: 6px;">× ${cant} (${formatearMoneda(unit)} c/u · Inventario)</small>` : ''}
      </span>
      <div>
        <strong>$${precioItem.toFixed(2)}</strong>
        <button type="button" class="ref-item-btn-del" onclick="eliminarRefaccionDinamica(${index})">❌</button>
      </div>
    `;
    contenedor.appendChild(div);
  });

  setValorElemento('srv-costo-piezas', totalPiezas.toFixed(2));
  calcularTotalesFormulario();
  actualizarAvisoStockModal();
}

function calcularTotalesFormulario() {
  const piezas = Math.max(0, parseFloat(getValorElemento('srv-costo-piezas')) || 0);
  const obra = Math.max(0, parseFloat(getValorElemento('srv-costo-obra')) || 0);
  setValorElemento('srv-total-preview', formatearMoneda(piezas + obra));
}

// --- LÓGICA DE EVIDENCIA FOTOGRÁFICA (COMPRESIÓN + SUBIDA) ---
function comprimirImagenArchivo(file, maxAncho = 1200, calidad = 0.76) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer el archivo de imagen.'));
    reader.onload = (ev) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Archivo de imagen dañado o no soportado.'));
      img.onload = () => {
        let ancho = img.width;
        let alto = img.height;
        if (ancho > maxAncho) {
          alto = Math.round((alto * maxAncho) / ancho);
          ancho = maxAncho;
        }
        const canvas = document.createElement('canvas');
        canvas.width = ancho;
        canvas.height = alto;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, ancho, alto);

        canvas.toBlob(
          (blob) => {
            if (!blob) reject(new Error('Error comprimiendo imagen.'));
            else resolve(blob);
          },
          'image/jpeg',
          calidad
        );
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  });
}

async function subirEvidenciasSeleccionadas() {
  const inputFile = document.getElementById('evi-archivo');
  const estadoEl = document.getElementById('evi-estado-subida');
  const btnSubir = document.getElementById('btn-subir-evidencia');
  const tipo = getValorElemento('evi-tipo', 'Recepción');
  const descripcion = getValorElemento('evi-descripcion').trim();

  if (!inputFile || !inputFile.files || inputFile.files.length === 0) {
    alert('Selecciona una o más fotografías antes de presionar "Subir Foto(s)".');
    return;
  }

  if (evidenciasTemporales.length + inputFile.files.length > 20) {
    alert('Máximo 20 fotografías por orden de servicio.');
    return;
  }

  btnSubir.disabled = true;
  estadoEl.innerText = 'Optimizando y subiendo...';

  try {
    const archivos = Array.from(inputFile.files);
    for (let i = 0; i < archivos.length; i++) {
      estadoEl.innerText = `Subiendo foto ${i + 1} de ${archivos.length}...`;
      const maxAncho = infraConfigGlobal.cloudinaryActivo ? 1280 : 900;
      const calidad = infraConfigGlobal.cloudinaryActivo ? 0.78 : 0.65;
      const blobComprimido = await comprimirImagenArchivo(archivos[i], maxAncho, calidad);

      const formData = new FormData();
      formData.append('imagen', blobComprimido, `evidencia_${Date.now()}.jpg`);
      formData.append('tipo', tipo);
      formData.append('descripcion', descripcion);

      const res = await fetchSeguro('/api/evidencias/upload', {
        method: 'POST',
        body: formData
      });
      const data = await leerJsonSeguro(res);

      if (!res.ok) {
        alert(data.error || 'Error subiendo una de las fotos.');
        continue;
      }

      evidenciasTemporales.push({
        url: data.url,
        public_id: data.public_id || null,
        tipo: data.tipo || tipo,
        descripcion: data.descripcion || descripcion,
        fecha: data.fecha || obtenerFechaLocalISO()
      });
    }

    inputFile.value = '';
    setValorElemento('evi-descripcion', '');
    estadoEl.innerText = infraConfigGlobal.cloudinaryActivo
      ? '✔ Subido a Cloudinary'
      : '✔ Guardado (modo temporal)';
    renderizarEvidenciasFormulario();
  } catch (err) {
    console.error('Error en subida de evidencia:', err);
    estadoEl.innerText = '❌ Error al subir';
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      alert(`Error al subir fotografía: ${err.message}`);
    }
  } finally {
    btnSubir.disabled = false;
  }
}

async function eliminarEvidenciaTemporal(index) {
  const item = evidenciasTemporales[index];
  if (!item) return;

  if (item.public_id) {
    try {
      await fetchSeguro('/api/evidencias/eliminar', {
        method: 'POST',
        body: JSON.stringify({ public_id: item.public_id })
      });
    } catch (e) {}
  }

  evidenciasTemporales.splice(index, 1);
  renderizarEvidenciasFormulario();
}

function renderizarEvidenciasFormulario() {
  const cont = document.getElementById('lista-evidencias');
  if (!cont) return;

  if (!Array.isArray(evidenciasTemporales) || evidenciasTemporales.length === 0) {
    cont.innerHTML = '<p style="grid-column: 1 / -1; font-size: 0.8rem; color: var(--text-muted); margin-top: 4px;">Sin fotografías adjuntas en esta orden.</p>';
    return;
  }

  cont.innerHTML = evidenciasTemporales.map((evi, idx) => {
    const urlSegura = esUrlImagenSegura(evi.url) ? evi.url : '';
    const captionTexto = `${evi.tipo || 'Foto'}${evi.descripcion ? ' — ' + evi.descripcion : ''}`;
    return `
      <div class="evidence-thumb">
        <button type="button" class="evidence-del-btn" title="Quitar foto" onclick="eliminarEvidenciaTemporal(${idx})">✖</button>
        <img class="js-lightbox-trigger" src="${escapeHtml(urlSegura)}" alt="${escapeHtml(evi.tipo)}" data-lightbox-url="${escapeHtml(urlSegura)}" data-lightbox-caption="${escapeHtml(captionTexto)}">
        <div class="evidence-thumb-meta">
          <strong>${escapeHtml(evi.tipo || 'Foto')}</strong>
          <span>${escapeHtml(evi.descripcion || evi.fecha || '')}</span>
        </div>
      </div>
    `;
  }).join('');
}

function abrirLightbox(url, caption = '') {
  if (!esUrlImagenSegura(url)) return;
  const img = document.getElementById('lightbox-img');
  const cap = document.getElementById('lightbox-caption');
  if (img) img.src = url;
  if (cap) cap.innerText = caption;
  document.getElementById('modal-lightbox')?.classList.remove('hidden');
}

function cerrarLightbox() {
  document.getElementById('modal-lightbox')?.classList.add('hidden');
  const img = document.getElementById('lightbox-img');
  if (img) img.src = '';
}

// --- FUNCIONES AUXILIARES SEGURAS POR ID ---
function buscarServicioEnGlobal(servicioId) {
  if (!clienteDataGlobal || !Array.isArray(clienteDataGlobal.vehiculos)) return null;
  for (const v of clienteDataGlobal.vehiculos) {
    const servicio = (v.servicios || []).find(s => Number(s.id) === Number(servicioId));
    if (servicio) return { servicio, vehiculo: v };
  }
  return null;
}

function editarVehiculoPorId(vehiculoId) {
  if (!clienteDataGlobal || !Array.isArray(clienteDataGlobal.vehiculos)) return;
  const vehiculo = clienteDataGlobal.vehiculos.find(v => Number(v.id) === Number(vehiculoId));
  if (vehiculo) abrirModalVehiculo(vehiculo);
}

function editarServicioPorId(servicioId) {
  const found = buscarServicioEnGlobal(servicioId);
  if (found) abrirModalServicio(null, found.servicio);
}

function descargarNotaPDFPorId(servicioId) {
  const found = buscarServicioEnGlobal(servicioId);
  if (found) descargarNotaPDF(found.servicio, found.vehiculo);
}

function imprimirNotaPorId(servicioId) {
  const found = buscarServicioEnGlobal(servicioId);
  if (found) imprimirNotaClasica(found.servicio);
}

async function aprobarCotizacion(servicioId, recargarEstadoVista = false) {
  if (!confirm('¿Confirmas aprobar esta Cotización y pasarla a "En Proceso"?')) return;
  try {
    const res = await fetchSeguro(`/api/servicios/${Number(servicioId)}/estado`, {
      method: 'PUT',
      body: JSON.stringify({ estado: 'En Proceso' })
    });
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      alert(data.error || 'No se pudo aprobar la cotización.');
      return;
    }

    if (recargarEstadoVista) {
      await cargarPatioCompleto();
    } else if (clienteActualId) {
      const estabaEnHistorial = vistaActual === 'vista-vehiculo-historial' && vehiculoSeleccionadoId;
      await cargarExpedienteCompleto(clienteActualId, !estabaEnHistorial);
      if (estabaEnHistorial) abrirHistorialVehiculo(vehiculoSeleccionadoId);
    }
    cargarInventario(false);
  } catch (err) {
    console.error('Error aprobando cotización:', err);
  }
}

// --- BUSCADOR OMNICANAL (TELÉFONO, NOMBRE, PLACAS, AUTO) ---
async function buscarClienteOmnicanal() {
  const termino = getValorElemento('input-buscar-telefono').trim();
  const contenedor = document.getElementById('resultados-busqueda');
  contenedor.innerHTML = '';

  if (!termino) return;

  try {
    const res = await fetchSeguro(`/api/clientes/buscar?q=${encodeURIComponent(termino)}`);
    const clientes = await leerJsonSeguro(res);

    if (!Array.isArray(clientes) || clientes.length === 0) {
      contenedor.innerHTML = '<p style="color: var(--text-muted); font-size: 0.9rem;">No se encontraron clientes ni vehículos con ese criterio.</p>';
      return;
    }

    if (clientes.length === 1 && (!clientes[0].vehiculos || clientes[0].vehiculos.length <= 1)) {
      cargarExpedienteCompleto(clientes[0].id, true);
      contenedor.innerHTML = '';
      return;
    }

    clientes.forEach(c => {
      const div = document.createElement('div');
      div.className = 'result-item';
      const vehsHtml = (c.vehiculos || []).length > 0
        ? `<div class="result-veh-chips">${c.vehiculos.map(v => `
            <button type="button" class="veh-chip-btn" onclick="event.stopPropagation(); irDirectoAHistorialVehiculo(${Number(c.id)}, ${Number(v.id)})">
              🚘 ${escapeHtml(v.marca)} ${escapeHtml(v.modelo)} (${Number(v.anio)}) · <strong>${escapeHtml(v.placas)}</strong>
            </button>
          `).join('')}</div>`
        : '<div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 4px;">Sin vehículos registrados</div>';

      div.innerHTML = `
        <div><strong>👤 ${escapeHtml(c.nombre)}</strong> — 📞 ${escapeHtml(c.telefono)} ${c.email ? `<small style="color: var(--text-muted);">(${escapeHtml(c.email)})</small>` : ''}</div>
        ${vehsHtml}
      `;
      div.onclick = () => {
        cargarExpedienteCompleto(c.id, true);
        contenedor.innerHTML = '';
      };
      contenedor.appendChild(div);
    });
  } catch (error) { console.error('Error al buscar:', error); }
}

// --- EXPEDIENTE DIGITAL (CON VEHÍCULOS EN FILAS SELECCIONABLES) ---
async function cargarExpedienteCompleto(clienteId, navegarAlExpediente = true) {
  if (!clienteId) return;
  clienteActualId = clienteId;
  try {
    const res = await fetchSeguro(`/api/clientes/${Number(clienteId)}/completo`);
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      alert(data.error || 'No se pudo cargar el expediente.');
      return;
    }
    clienteDataGlobal = data;

    document.getElementById('exp-nombre').innerText = `👤 ${data.nombre}`;
    document.getElementById('exp-datos').innerHTML = `
      <p><strong>Teléfono:</strong> ${escapeHtml(data.telefono)}</p>
      <p><strong>Email:</strong> ${escapeHtml(data.email || 'No registrado')}</p>
      <p><strong>Notas:</strong> ${escapeHtml(data.notas || 'Sin observaciones')}</p>
    `;

    const contVehiculos = document.getElementById('exp-vehiculos');
    contVehiculos.innerHTML = '';

    if (!data.vehiculos || data.vehiculos.length === 0) {
      contVehiculos.innerHTML = '<p style="color: var(--text-muted); margin-top: 6px;">Sin vehículos registrados. Haz clic en "➕ Registrar Vehículo" para agregar el primero.</p>';
    } else {
      data.vehiculos.forEach(v => {
        const serviciosOrdenados = ordenarPorFechaReciente(v.servicios || []);
        const totalOrdenes = serviciosOrdenados.length;
        const ultimaFecha = totalOrdenes > 0 ? serviciosOrdenados[0].fecha : 'Sin servicios';

        const fila = document.createElement('div');
        fila.className = 'vehicle-row';
        fila.onclick = () => abrirHistorialVehiculo(Number(v.id));
        fila.innerHTML = `
          <div class="vehicle-row-main">
            <div class="vehicle-row-title">
              🚘 ${escapeHtml(v.marca)} ${escapeHtml(v.modelo)} (${Number(v.anio)})
              <span class="plate-pill" style="margin-left: 8px;">${escapeHtml(v.placas)}</span>
            </div>
            <div class="vehicle-row-meta">
              <span>🛣️ Kilometraje: <strong>${v.kilometraje ? Number(v.kilometraje).toLocaleString() : 0} km</strong></span>
              <span>📅 Última orden: <strong>${escapeHtml(ultimaFecha)}</strong></span>
            </div>
          </div>
          <div class="vehicle-row-actions">
            <span class="orders-count-pill">${totalOrdenes} ${totalOrdenes === 1 ? 'orden' : 'órdenes'}</span>
            <button type="button" class="btn btn-sm" onclick="event.stopPropagation(); abrirHistorialVehiculo(${Number(v.id)})">📂 Ver Historial ➔</button>
          </div>
        `;
        contVehiculos.appendChild(fila);
      });
    }

    if (navegarAlExpediente) {
      navegarA('vista-expediente');
    }
  } catch (err) { console.error(err); }
}

// --- PANTALLA DEDICADA DE HISTORIAL DEL VEHÍCULO SELECCIONADO ---
function abrirHistorialVehiculo(vehiculoId) {
  if (!clienteDataGlobal || !Array.isArray(clienteDataGlobal.vehiculos)) return;
  const vehiculo = clienteDataGlobal.vehiculos.find(v => Number(v.id) === Number(vehiculoId));
  if (!vehiculo) return;

  vehiculoSeleccionadoId = Number(vehiculo.id);

  document.getElementById('veh-hist-titulo').innerText = `🚘 ${vehiculo.marca} ${vehiculo.modelo} (${Number(vehiculo.anio)})`;
  document.getElementById('veh-hist-detalles').innerHTML = `
    <strong>Placas:</strong> <span class="plate-pill">${escapeHtml(vehiculo.placas)}</span> &nbsp;|&nbsp;
    <strong>Kilometraje Actual:</strong> ${vehiculo.kilometraje ? Number(vehiculo.kilometraje).toLocaleString() : 0} km &nbsp;|&nbsp;
    <strong>Propietario:</strong> ${escapeHtml(clienteDataGlobal.nombre)} (📞 ${escapeHtml(clienteDataGlobal.telefono)})
  `;

  const btnEditarAuto = document.getElementById('btn-hist-editar-auto');
  const btnNuevaOrden = document.getElementById('btn-hist-nueva-orden');
  const btnPdfHistorial = document.getElementById('btn-hist-pdf-historial');
  if (btnEditarAuto) btnEditarAuto.onclick = () => editarVehiculoPorId(vehiculoSeleccionadoId);
  if (btnNuevaOrden) btnNuevaOrden.onclick = () => abrirModalServicio(vehiculoSeleccionadoId);
  if (btnPdfHistorial) btnPdfHistorial.onclick = () => descargarHistorialVehiculoPDF(vehiculo);

  const serviciosOrdenados = ordenarPorFechaReciente(vehiculo.servicios || []);
  document.getElementById('veh-hist-servicios').innerHTML = renderizarServicios(serviciosOrdenados, vehiculo);

  navegarA('vista-vehiculo-historial');
}

function renderizarServicios(servicios, vehiculoObj = null) {
  const listaOrdenada = ordenarPorFechaReciente(servicios);
  if (!listaOrdenada || listaOrdenada.length === 0) {
    return '<p style="color: var(--text-muted); font-size: 0.9rem;">No hay órdenes ni cotizaciones registradas para este vehículo. Usa el botón "➕ Nueva Orden / Cotización" para crear la primera.</p>';
  }

  return listaOrdenada.map(s => {
    const total = (Number(s.costo_piezas) + Number(s.costo_mano_obra)).toFixed(2);
    const estadoClass = normalizarClaseEstado(s.estado);
    const srvId = Number(s.id);
    const esCotizacion = s.estado === 'Cotización';
    const kmIngreso = Number(s.kilometraje_ingreso) || 0;
    const evidencias = parseEvidencias(s.evidencias);

    const textoCreador = escapeHtml(s.creado_por || 'Sistema / Anterior');
    const textoEditor = s.editado_por ? ` | ✏️ <strong>Editado por:</strong> ${escapeHtml(s.editado_por)}` : '';

    const infoProximo = s.proximo_servicio_fecha
      ? `<p style="color: var(--reminder-title); font-size: 0.85rem;">🔔 <strong>Próximo Mantenimiento:</strong> ${escapeHtml(s.proximo_servicio_fecha)} ${Number(s.proximo_servicio_km) > 0 ? `(${Number(s.proximo_servicio_km).toLocaleString()} km)` : ''} ${s.proximo_motivo ? `— ${escapeHtml(s.proximo_motivo)}` : ''}</p>`
      : '';

    const bloqueEvidencias = evidencias.length > 0
      ? `<div class="service-evidencias-strip">
           ${evidencias.filter(evi => esUrlImagenSegura(evi.url)).map(evi => {
             const captionTexto = `${evi.tipo || 'Evidencia'}${evi.descripcion ? ' — ' + evi.descripcion : ''}`;
             return `
               <div class="service-evidencia-mini js-lightbox-trigger" data-lightbox-url="${escapeHtml(evi.url)}" data-lightbox-caption="${escapeHtml(captionTexto)}">
                 <img src="${escapeHtml(evi.url)}" alt="${escapeHtml(evi.tipo || 'Foto')}">
                 <span class="service-evidencia-tag">${escapeHtml(evi.tipo || 'Foto')}</span>
               </div>
             `;
           }).join('')}
         </div>`
      : '';

    const urlWaCot = (esCotizacion && clienteDataGlobal && vehiculoObj)
      ? generarEnlaceWhatsAppCotizacion(s, clienteDataGlobal, vehiculoObj)
      : '';
    const mecanicoTexto = String(s.mecanico_asignado || '').trim();

    return `
      <div class="service-card">
        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
          <div style="display: flex; align-items: center; flex-wrap: wrap; gap: 8px;">
            <strong>📅 Fecha: ${escapeHtml(s.fecha)}</strong>
            ${kmIngreso > 0 ? `<span style="font-size: 0.83rem; color: var(--text-muted);">🛣️ ${kmIngreso.toLocaleString()} km</span>` : ''}
            ${mecanicoTexto ? `<span class="mechanic-pill">👨‍🔧 ${escapeHtml(mecanicoTexto)}</span>` : ''}
          </div>
          <div style="display: flex; gap: 6px; align-items: center; flex-wrap: wrap;">
            <span class="badge badge-${estadoClass}">${escapeHtml(s.estado)}</span>
            ${esCotizacion ? `<button type="button" class="btn btn-sm btn-approve" onclick="aprobarCotizacion(${srvId}, false)">✅ Aprobar ➔ En Proceso</button>` : ''}
            ${esCotizacion && urlWaCot ? `<a href="${urlWaCot}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-whatsapp">💬 WhatsApp</a>` : ''}
            <button type="button" class="btn btn-secondary btn-sm" onclick="editarServicioPorId(${srvId})">✏️ Editar</button>
            <button type="button" class="btn btn-sm" style="background-color: #10b981; color: #fff;" onclick="descargarNotaPDFPorId(${srvId})">📄 PDF</button>
            <button type="button" class="btn btn-secondary btn-sm" title="Imprimir directo" onclick="imprimirNotaPorId(${srvId})">🖨️</button>
          </div>
        </div>
        <p><strong>Motivo/Falla:</strong> ${escapeHtml(s.diagnostico)}</p>
        <p><strong>Observaciones:</strong> ${escapeHtml(s.trabajo_realizado || 'Sin comentarios registrados')}</p>
        ${infoProximo}
        ${bloqueEvidencias}
        <p><strong>Desglose:</strong> Piezas: $${Number(s.costo_piezas).toFixed(2)} | Mano de Obra: $${Number(s.costo_mano_obra).toFixed(2)} ➔ <strong>Total: $${total}</strong></p>
        <p style="font-size: 0.78rem; color: var(--text-muted); border-top: 1px dashed var(--border); padding-top: 6px; margin-top: 8px; margin-bottom: 0;">
          📝 <strong>Registrado por:</strong> ${textoCreador}${textoEditor}
        </p>
      </div>
    `;
  }).join('');
}

// =========================================================================
// CONTROL VISUAL DE PATIO (KANBAN, DRAG & DROP, SEMÁFORO Y VISTA LISTA)
// =========================================================================
const ESTADOS_PATIO_KANBAN = ['Cotización', 'En Proceso', 'Completado'];
const ESTADOS_PATIO_TODOS = ['Cotización', 'En Proceso', 'Completado', 'Entregado'];

function calcularDiasEnPatio(fechaStr) {
  const limpia = String(fechaStr || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(limpia)) return 0;
  const hoyStr = obtenerFechaLocalISO();
  const fIngreso = new Date(limpia + 'T00:00:00');
  const fHoy = new Date(hoyStr + 'T00:00:00');
  return Math.max(0, Math.round((fHoy - fIngreso) / (1000 * 60 * 60 * 24)));
}

function renderBadgeEstanciaPatio(fechaStr, estado) {
  if (estado === 'Entregado') return '';
  const dias = calcularDiasEnPatio(fechaStr);
  if (dias === 0) return '<span class="stay-pill stay-fresh" title="Ingresó hoy">⏱️ Hoy</span>';
  if (dias <= 2) return `<span class="stay-pill stay-fresh" title="${dias} día(s) en taller">⏱️ ${dias}d</span>`;
  if (dias <= 6) return `<span class="stay-pill stay-warn" title="${dias} días en taller">⚠️ ${dias} días</span>`;
  return `<span class="stay-pill stay-urgent" title="Atención: ${dias} días en taller">🔴 ${dias} días</span>`;
}

function obtenerAccionSiguienteEstado(estado) {
  if (estado === 'Cotización') return { siguiente: 'En Proceso', etiqueta: '✅ Aprobar', clase: 'btn-approve' };
  if (estado === 'En Proceso') return { siguiente: 'Completado', etiqueta: '✔ Terminar', clase: 'btn-approve' };
  if (estado === 'Completado') return { siguiente: 'Entregado', etiqueta: '🚗 Entregar', clase: 'btn-secondary' };
  return null;
}

function inicializarDragDropPatio() {
  const wrap = document.getElementById('patio-kanban-wrap');
  if (!wrap) return;

  wrap.addEventListener('dragstart', (e) => {
    const card = e.target.closest('.kanban-card');
    if (!card) return;
    patioDragServicioId = Number(card.dataset.servicioId);
    patioDragEstadoOrigen = card.dataset.estadoActual || '';
    card.classList.add('dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(patioDragServicioId));
    }
  });

  wrap.addEventListener('dragend', (e) => {
    const card = e.target.closest('.kanban-card');
    if (card) card.classList.remove('dragging');
    wrap.querySelectorAll('.kanban-col.kanban-col-dragover').forEach(col => col.classList.remove('kanban-col-dragover'));
    patioDragServicioId = null;
    patioDragEstadoOrigen = null;
  });

  wrap.addEventListener('dragover', (e) => {
    const col = e.target.closest('.kanban-col');
    if (!col) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    col.classList.add('kanban-col-dragover');
  });

  wrap.addEventListener('dragleave', (e) => {
    const col = e.target.closest('.kanban-col');
    if (!col) return;
    if (!col.contains(e.relatedTarget)) {
      col.classList.remove('kanban-col-dragover');
    }
  });

  wrap.addEventListener('drop', (e) => {
    const col = e.target.closest('.kanban-col');
    if (!col) return;
    e.preventDefault();
    col.classList.remove('kanban-col-dragover');
    const estadoDestino = col.dataset.estado;
    const srvId = patioDragServicioId || Number(e.dataTransfer?.getData('text/plain'));
    if (srvId && estadoDestino && estadoDestino !== patioDragEstadoOrigen) {
      avanzarEstadoPatio(srvId, estadoDestino, false);
    }
  });
}

async function cargarPatioCompleto() {
  try {
    const res = await fetchSeguro('/api/servicios/patio/tablero');
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      console.error('Error cargando tablero de patio:', data.error);
      return;
    }

    patioConteosGlobal = data.conteos || {};
    patioMontosGlobal = data.montos || {};
    patioActivosGlobal = Array.isArray(data.activos) ? data.activos : [];

    renderizarContadoresPatio();
    actualizarVisibilidadModoPatio();

    if (patioModoActual === 'kanban') {
      renderizarTableroKanban();
    } else {
      const sel = getValorElemento('select-filtro-estado') || 'En Proceso';
      setValorElemento('select-filtro-estado', sel);
      await filtrarPorEstado(sel, estadoFiltroPagina);
    }
  } catch (err) {
    console.error('Error en cargarPatioCompleto:', err);
  }
}

function renderizarContadoresPatio() {
  let totalActivos = 0;
  let montoActivos = 0;

  ESTADOS_PATIO_TODOS.forEach(est => {
    const cls = normalizarClaseEstado(est);
    const cant = Number(patioConteosGlobal[est]) || 0;
    const monto = Number(patioMontosGlobal[est]) || 0;
    const countEl = document.getElementById(`patio-count-${cls}`);
    const montoEl = document.getElementById(`patio-monto-${cls}`);
    if (countEl) countEl.innerText = cant;
    if (montoEl) montoEl.innerText = formatearMoneda(monto);
    if (est !== 'Entregado') {
      totalActivos += cant;
      montoActivos += monto;
    }
  });

  const subEl = document.getElementById('patio-resumen-activo');
  if (subEl) {
    subEl.innerText = `${totalActivos} vehículo(s) activo(s) en patio · ${formatearMoneda(montoActivos)} en curso`;
  }

  const estadoSel = getValorElemento('select-filtro-estado');
  document.querySelectorAll('#patio-contadores .patio-stat-card').forEach(btn => {
    const activo = patioModoActual === 'lista' && btn.dataset.estado === estadoSel;
    btn.classList.toggle('active', activo);
  });
}

function actualizarVisibilidadModoPatio() {
  const esKanban = patioModoActual === 'kanban';
  document.getElementById('btn-patio-modo-kanban')?.classList.toggle('active', esKanban);
  document.getElementById('btn-patio-modo-lista')?.classList.toggle('active', !esKanban);
  document.getElementById('patio-kanban-wrap')?.classList.toggle('hidden', !esKanban);
  document.getElementById('patio-lista-wrap')?.classList.toggle('hidden', esKanban);
  renderizarContadoresPatio();
}

function cambiarModoPatio(modo) {
  patioModoActual = modo === 'lista' ? 'lista' : 'kanban';
  actualizarVisibilidadModoPatio();
  if (patioModoActual === 'kanban') {
    renderizarTableroKanban();
  } else {
    const sel = getValorElemento('select-filtro-estado') || 'En Proceso';
    setValorElemento('select-filtro-estado', sel);
    filtrarPorEstado(sel, 1);
  }
}

function seleccionarEstadoDesdeContador(estado) {
  setValorElemento('select-filtro-estado', estado);
  patioModoActual = 'lista';
  actualizarVisibilidadModoPatio();
  filtrarPorEstado(estado, 1);
}

function filtrarYOrdenarItemsPatio(lista) {
  const termino = getValorElemento('patio-buscar').trim().toLowerCase();
  const mecFiltro = getValorElemento('patio-filtro-mecanico', 'todos');
  const orden = getValorElemento('patio-orden', 'recientes');

  let filtrados = (Array.isArray(lista) ? lista : []).filter(item => {
    if (mecFiltro === '__SIN_ASIGNAR__') {
      if (String(item.mecanico_asignado || '').trim() !== '') return false;
    } else if (mecFiltro && mecFiltro !== 'todos') {
      if (String(item.mecanico_asignado || '').trim().toLowerCase() !== mecFiltro.toLowerCase()) return false;
    }

    if (termino) {
      const texto = `#${item.servicio_id} ${item.placas || ''} ${item.marca || ''} ${item.modelo || ''} ${item.anio || ''} ${item.cliente_nombre || ''} ${item.cliente_telefono || ''} ${item.diagnostico || ''} ${item.mecanico_asignado || ''}`.toLowerCase();
      if (!texto.includes(termino)) return false;
    }
    return true;
  });

  if (orden === 'antiguos') {
    filtrados = [...filtrados].sort((a, b) => {
      const fA = String(a.fecha || '');
      const fB = String(b.fecha || '');
      if (fA !== fB) return fA.localeCompare(fB);
      return Number(a.servicio_id || 0) - Number(b.servicio_id || 0);
    });
  } else if (orden === 'monto') {
    filtrados = [...filtrados].sort((a, b) => {
      const tA = (Number(a.costo_piezas) || 0) + (Number(a.costo_mano_obra) || 0);
      const tB = (Number(b.costo_piezas) || 0) + (Number(b.costo_mano_obra) || 0);
      return tB - tA;
    });
  } else {
    filtrados = ordenarPorFechaReciente(filtrados);
  }

  return filtrados;
}

function aplicarFiltrosPatio() {
  if (patioModoActual === 'kanban') {
    renderizarTableroKanban();
  } else {
    renderizarListaEstadoPatio(patioListaCacheActual, getValorElemento('select-filtro-estado'));
  }
}

async function avanzarEstadoPatio(servicioId, nuevoEstado, pedirConfirmacion = true) {
  if (pedirConfirmacion && !confirm(`¿Confirmas cambiar la orden #${Number(servicioId)} al estado "${nuevoEstado}"?`)) {
    return;
  }

  try {
    const res = await fetchSeguro(`/api/servicios/${Number(servicioId)}/estado`, {
      method: 'PUT',
      body: JSON.stringify({ estado: nuevoEstado })
    });
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      alert(data.error || 'No se pudo actualizar el estado.');
      return;
    }
    await cargarPatioCompleto();
    cargarInventario(false);
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error actualizando estado en patio:', err);
      alert('Error de conexión al cambiar el estado.');
    }
  }
}

function renderizarTableroKanban() {
  const filtrados = filtrarYOrdenarItemsPatio(patioActivosGlobal);

  ESTADOS_PATIO_KANBAN.forEach(estado => {
    const cls = normalizarClaseEstado(estado);
    const bodyEl = document.getElementById(`kanban-col-${cls}`);
    const badgeEl = document.getElementById(`kanban-badge-${cls}`);
    const subEl = document.getElementById(`kanban-sub-${cls}`);
    if (!bodyEl) return;

    const itemsCol = filtrados.filter(item => item.estado === estado);
    const totalCol = itemsCol.reduce((acc, it) => acc + (Number(it.costo_piezas) || 0) + (Number(it.costo_mano_obra) || 0), 0);

    if (badgeEl) badgeEl.innerText = itemsCol.length;
    if (subEl) subEl.innerText = formatearMoneda(totalCol);

    if (itemsCol.length === 0) {
      bodyEl.innerHTML = '<div class="kanban-empty">Sin vehículos en esta etapa<br><small>Arrastra una tarjeta aquí</small></div>';
      return;
    }

    bodyEl.innerHTML = itemsCol.map(item => {
      const total = (Number(item.costo_piezas) || 0) + (Number(item.costo_mano_obra) || 0);
      const mecanicoTexto = String(item.mecanico_asignado || '').trim();
      const evidenciasCount = typeof item.evidencias_count === 'number'
        ? item.evidencias_count
        : parseEvidencias(item.evidencias).length;
      const badgeEstancia = renderBadgeEstanciaPatio(item.fecha, item.estado);
      const accionSig = obtenerAccionSiguienteEstado(item.estado);

      let btnWhatsApp = '';
      if (item.estado === 'Cotización') {
        const urlCot = generarEnlaceWhatsAppCotizacion(
          item,
          { nombre: item.cliente_nombre, telefono: item.cliente_telefono },
          { marca: item.marca, modelo: item.modelo, anio: item.anio, placas: item.placas }
        );
        btnWhatsApp = `<a href="${urlCot}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-whatsapp" title="Enviar cotización por WhatsApp" onclick="event.stopPropagation()">💬 Cotiz.</a>`;
      } else if (item.estado === 'Completado') {
        const urlListo = generarEnlaceWhatsAppListo(item);
        btnWhatsApp = `<a href="${urlListo}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-whatsapp" title="Avisar al cliente que su auto está listo" onclick="event.stopPropagation()">💬 Auto listo</a>`;
      }

      const btnSiguiente = accionSig
        ? `<button type="button" class="btn btn-sm ${accionSig.clase}" onclick="event.stopPropagation(); avanzarEstadoPatio(${Number(item.servicio_id)}, '${accionSig.siguiente}', true)">${accionSig.etiqueta}</button>`
        : '';

      return `
        <article class="kanban-card" draggable="true" data-servicio-id="${Number(item.servicio_id)}" data-estado-actual="${escapeHtml(item.estado)}" onclick="irDirectoAHistorialVehiculo(${Number(item.cliente_id)}, ${Number(item.vehiculo_id)})">
          <div class="kanban-card-top">
            <span class="plate-badge-real">${escapeHtml(item.placas)}</span>
            ${badgeEstancia}
          </div>
          <div class="kanban-car-title">${escapeHtml(item.marca)} ${escapeHtml(item.modelo)} <small style="color: var(--text-muted); font-weight: 500;">(${Number(item.anio)})</small></div>
          <div class="kanban-car-client">
            <span>👤 ${escapeHtml(item.cliente_nombre)}</span>
            <span>#${Number(item.servicio_id)}</span>
          </div>
          <div class="kanban-car-diag" title="${escapeHtml(item.diagnostico)}">${escapeHtml(item.diagnostico)}</div>
          <div class="kanban-car-meta">
            <div>
              ${mecanicoTexto ? `<span class="mechanic-pill">👨‍🔧 ${escapeHtml(mecanicoTexto)}</span>` : '<span style="color: var(--text-muted); font-size: 0.74rem;">Sin mecánico</span>'}
              ${evidenciasCount > 0 ? `<span style="margin-left: 5px; font-size: 0.74rem; color: var(--text-muted);">📸 ${evidenciasCount}</span>` : ''}
            </div>
            <span class="kanban-car-total">${formatearMoneda(total)}</span>
          </div>
          <div class="kanban-card-actions">
            ${btnSiguiente}
            ${btnWhatsApp}
            <button type="button" class="btn btn-secondary btn-sm" style="flex: 0 0 auto;" title="Abrir expediente del cliente" onclick="event.stopPropagation(); cargarExpedienteCompleto(${Number(item.cliente_id)}, true)">📂</button>
          </div>
        </article>
      `;
    }).join('');
  });
}

async function filtrarPorEstado(estado, pagina = 1) {
  const contenedor = document.getElementById('contenedor-estado-servicios');
  const pagCont = document.getElementById('paginacion-estado-servicios');
  contenedor.innerHTML = '';
  if (pagCont) pagCont.innerHTML = '';

  if (!estado) {
    estadoFiltroPagina = 1;
    patioListaCacheActual = [];
    contenedor.innerHTML = '<p style="color: var(--text-muted); font-size: 0.9rem;">Selecciona un estado para consultar los vehículos.</p>';
    return;
  }

  estadoFiltroPagina = Math.max(1, Number(pagina) || 1);
  renderizarContadoresPatio();

  try {
    const res = await fetchSeguro(
      `/api/servicios/estado/${encodeURIComponent(estado)}?page=${estadoFiltroPagina}&limit=${ESTADO_FILTRO_LIMIT}`
    );
    const data = await leerJsonSeguro(res);

    const esPaginado = data && !Array.isArray(data) && Array.isArray(data.items);
    const itemsRaw = esPaginado ? data.items : (Array.isArray(data) ? data : []);
    const paginacion = esPaginado ? data.paginacion : null;

    if (esPaginado && itemsRaw.length === 0 && estadoFiltroPagina > 1 && paginacion && paginacion.total > 0) {
      return filtrarPorEstado(estado, paginacion.total_pages);
    }

    patioListaCacheActual = itemsRaw;
    renderizarListaEstadoPatio(itemsRaw, estado);

    if (pagCont && paginacion && paginacion.total > 0) {
      const inicio = (paginacion.page - 1) * paginacion.limit + 1;
      const fin = Math.min(paginacion.total, paginacion.page * paginacion.limit);
      pagCont.innerHTML = `
        <span class="pagination-info">Mostrando <strong>${inicio}–${fin}</strong> de <strong>${paginacion.total}</strong> órdenes (Página ${paginacion.page} de ${paginacion.total_pages})</span>
        ${paginacion.total_pages > 1 ? `
          <div class="pagination-actions">
            <button type="button" class="btn btn-secondary btn-sm" ${paginacion.page <= 1 ? 'disabled' : ''} onclick="cambiarPaginaEstado(${paginacion.page - 1})">⬅ Anterior</button>
            <button type="button" class="btn btn-secondary btn-sm" ${paginacion.page >= paginacion.total_pages ? 'disabled' : ''} onclick="cambiarPaginaEstado(${paginacion.page + 1})">Siguiente ➡</button>
          </div>
        ` : ''}
      `;
    }
  } catch (error) { console.error(error); }
}

function renderizarListaEstadoPatio(itemsRaw, estado) {
  const contenedor = document.getElementById('contenedor-estado-servicios');
  if (!contenedor) return;
  contenedor.innerHTML = '';

  const lista = filtrarYOrdenarItemsPatio(itemsRaw);

  if (lista.length === 0) {
    contenedor.innerHTML = `<p style="color: var(--text-muted); font-size: 0.9rem;">No hay órdenes en "${escapeHtml(estado || 'este estado')}" que coincidan con los filtros actuales.</p>`;
    return;
  }

  lista.forEach(item => {
    const total = (Number(item.costo_piezas) + Number(item.costo_mano_obra)).toFixed(2);
    const estadoClass = normalizarClaseEstado(item.estado);
    const textoCreador = escapeHtml(item.creado_por || 'Sistema / Anterior');
    const textoEditor = item.editado_por ? ` | ✏️ <strong>Editado por:</strong> ${escapeHtml(item.editado_por)}` : '';
    const esCotizacion = item.estado === 'Cotización';
    const esCompletado = item.estado === 'Completado';
    const evidenciasCount = typeof item.evidencias_count === 'number'
      ? item.evidencias_count
      : parseEvidencias(item.evidencias).length;
    const mecanicoTexto = String(item.mecanico_asignado || '').trim();
    const badgeEstancia = renderBadgeEstanciaPatio(item.fecha, item.estado);
    const accionSig = obtenerAccionSiguienteEstado(item.estado);

    const urlWaCot = esCotizacion
      ? generarEnlaceWhatsAppCotizacion(
          item,
          { nombre: item.cliente_nombre, telefono: item.cliente_telefono },
          { marca: item.marca, modelo: item.modelo, anio: item.anio, placas: item.placas }
        )
      : '';
    const urlWaListo = esCompletado ? generarEnlaceWhatsAppListo(item) : '';

    const card = document.createElement('div');
    card.className = 'vehicle-card';
    card.style.marginBottom = '12px';
    card.innerHTML = `
      <div class="vehicle-header">
        <div style="display: flex; align-items: center; flex-wrap: wrap; gap: 8px;">
          <span class="plate-badge-real">${escapeHtml(item.placas)}</span>
          <h4 style="margin: 0;">🚘 ${escapeHtml(item.marca)} ${escapeHtml(item.modelo)} (${Number(item.anio)})</h4>
          ${badgeEstancia}
        </div>
        <span class="badge badge-${estadoClass}">${escapeHtml(item.estado)}</span>
      </div>
      <p style="margin: 6px 0 4px 0;"><strong>👤 Cliente:</strong> ${escapeHtml(item.cliente_nombre)} | 📞 <strong>Tel:</strong> ${escapeHtml(item.cliente_telefono)} | <strong>Folio:</strong> #${Number(item.servicio_id)}</p>
      <p style="margin: 4px 0;"><strong>📅 Fecha:</strong> ${escapeHtml(item.fecha)} | <strong>KM:</strong> ${(Number(item.kilometraje_ingreso) || Number(item.kilometraje) || 0).toLocaleString()} km ${mecanicoTexto ? `| <span class="mechanic-pill">👨‍🔧 ${escapeHtml(mecanicoTexto)}</span>` : ''} ${evidenciasCount > 0 ? `| 📸 <strong>${evidenciasCount} foto(s)</strong>` : ''}</p>
      <div class="service-card" style="margin-top: 8px;">
        <p><strong>Diagnóstico / Falla:</strong> ${escapeHtml(item.diagnostico)}</p>
        <p><strong>Observaciones:</strong> ${escapeHtml(item.trabajo_realizado || 'Sin observaciones')}</p>
        <p><strong>Costo Estimado/Total:</strong> $${Number(total).toLocaleString('es-MX', { minimumFractionDigits: 2 })} MXN</p>
        <p style="font-size: 0.78rem; color: var(--text-muted); border-top: 1px dashed var(--border); padding-top: 6px; margin-top: 8px; margin-bottom: 0;">
          📝 <strong>Registrado por:</strong> ${textoCreador}${textoEditor}
        </p>
      </div>
      <div style="display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px;">
        ${accionSig ? `<button type="button" class="btn btn-sm ${accionSig.clase}" onclick="avanzarEstadoPatio(${Number(item.servicio_id)}, '${accionSig.siguiente}', true)">${accionSig.etiqueta} ➔ ${accionSig.siguiente}</button>` : ''}
        ${esCotizacion ? `<a href="${urlWaCot}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-whatsapp">💬 Enviar Cotización WA</a>` : ''}
        ${esCompletado ? `<a href="${urlWaListo}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-whatsapp">💬 Avisar Auto Listo WA</a>` : ''}
        <button type="button" class="btn btn-secondary btn-sm" onclick="cargarExpedienteCompleto(${Number(item.cliente_id)}, true)">📂 Ver expediente</button>
        <button type="button" class="btn btn-sm" onclick="irDirectoAHistorialVehiculo(${Number(item.cliente_id)}, ${Number(item.vehiculo_id)})">🚘 Ver historial del auto</button>
      </div>
    `;
    contenedor.appendChild(card);
  });
}

function cambiarPaginaEstado(nuevaPagina) {
  const estado = getValorElemento('select-filtro-estado');
  if (!estado) return;
  filtrarPorEstado(estado, nuevaPagina);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function irDirectoAHistorialVehiculo(clienteId, vehiculoId) {
  await cargarExpedienteCompleto(clienteId, false);
  abrirHistorialVehiculo(vehiculoId);
}

// =========================================================================
// MÓDULO DE GENERACIÓN DE PDFs REALES (jsPDF + AutoTable + Evidencias)
// =========================================================================
function cargarImagenParaPDF(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const maxW = 700;
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (w > maxW) {
          h = Math.round((h * maxW) / w);
          w = maxW;
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve({ dataUrl: canvas.toDataURL('image/jpeg', 0.8), ratio: w / (h || 1) });
      } catch (e) {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

async function descargarNotaPDF(servicio, vehiculoObj = null) {
  if (!clienteDataGlobal) {
    alert('No hay información de cliente cargada.');
    return;
  }

  if (!window.jspdf || !window.jspdf.jsPDF) {
    imprimirNotaClasica(servicio);
    return;
  }

  const vehiculo = vehiculoObj || (clienteDataGlobal.vehiculos || []).find(v => Number(v.id) === Number(servicio.vehiculo_id)) || {};
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' });

  const esCotizacion = servicio.estado === 'Cotización';
  const tituloDoc = esCotizacion ? 'COTIZACION DE SERVICIO' : 'NOTA DE SERVICIO AUTOMOTRIZ';
  const total = (Number(servicio.costo_piezas) + Number(servicio.costo_mano_obra)).toFixed(2);
  const atendidoPor = servicio.editado_por || servicio.creado_por || 'Personal Autorizado';
  const mecanicoAsignado = String(servicio.mecanico_asignado || '').trim();
  const kmMostrar = Number(servicio.kilometraje_ingreso) || Number(vehiculo.kilometraje) || 0;
  const nombreTaller = obtenerNombreTaller().toUpperCase();
  const contactoTaller = obtenerContactoTallerLinea();
  const subtituloPdf = contactoTaller || obtenerSubtituloTaller();

  // Encabezado profesional (con logo si está configurado)
  doc.setFillColor(255, 69, 0);
  doc.rect(0, 0, 216, 4, 'F');

  let textoInicioX = 14;
  if (configTallerGlobal.logo_url) {
    const logoLoaded = await cargarImagenParaPDF(configTallerGlobal.logo_url);
    if (logoLoaded) {
      const logoH = 14;
      const logoW = Math.min(34, logoH * (logoLoaded.ratio || 1));
      doc.addImage(logoLoaded.dataUrl, 'JPEG', 14, 8, logoW, logoH);
      textoInicioX = 14 + logoW + 4;
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(255, 69, 0);
  doc.text(nombreTaller.slice(0, 34), textoInicioX, 15);

  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'normal');
  doc.text(subtituloPdf.slice(0, 62), textoInicioX, 20.5);

  // Bloque Folio derecha
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(tituloDoc, 202, 14, { align: 'right' });
  doc.setFontSize(9.5);
  doc.setTextColor(255, 69, 0);
  doc.text(`Folio: #${Number(servicio.id)}  |  Fecha: ${servicio.fecha || ''}`, 202, 20, { align: 'right' });

  doc.setDrawColor(226, 232, 240);
  doc.line(14, 25, 202, 25);

  // Cuadros Cliente y Vehículo
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(14, 29, 91, 27, 2, 2, 'FD');
  doc.roundedRect(111, 29, 91, 27, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text('DATOS DEL CLIENTE', 18, 35);
  doc.text('DATOS DEL VEHICULO', 115, 35);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text(`Nombre: ${String(clienteDataGlobal.nombre || '').slice(0, 38)}`, 18, 41);
  doc.text(`Telefono: ${clienteDataGlobal.telefono || 'N/A'}`, 18, 46.5);
  doc.text(`Email: ${String(clienteDataGlobal.email || 'No registrado').slice(0, 38)}`, 18, 52);

  doc.text(`Auto: ${vehiculo.marca || ''} ${vehiculo.modelo || ''} (${vehiculo.anio || ''})`, 115, 41);
  doc.text(`Placas: ${vehiculo.placas || 'N/A'}`, 115, 46.5);
  doc.text(`Kilometraje: ${kmMostrar > 0 ? kmMostrar.toLocaleString() + ' km' : 'N/A'}`, 115, 52);

  // Diagnóstico y Observaciones
  let cursorY = 63;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  const lineaEstado = `Estado: ${servicio.estado}   |   Atendido por: ${atendidoPor}${mecanicoAsignado ? `   |   Mecanico: ${mecanicoAsignado}` : ''}`;
  doc.text(lineaEstado, 14, cursorY);
  cursorY += 6;

  doc.setFont('helvetica', 'bold');
  doc.text('Motivo de Ingreso / Falla Reportada:', 14, cursorY);
  cursorY += 4.5;
  doc.setFont('helvetica', 'normal');
  const diagLines = doc.splitTextToSize(servicio.diagnostico || 'Sin especificar', 188);
  doc.text(diagLines, 14, cursorY);
  cursorY += diagLines.length * 4.5 + 3;

  if (servicio.trabajo_realizado) {
    doc.setFont('helvetica', 'bold');
    doc.text('Observaciones / Trabajo Realizado:', 14, cursorY);
    cursorY += 4.5;
    doc.setFont('helvetica', 'normal');
    const trabLines = doc.splitTextToSize(servicio.trabajo_realizado, 188);
    doc.text(trabLines, 14, cursorY);
    cursorY += trabLines.length * 4.5 + 4;
  }

  // Tabla de conceptos
  const listaRefacciones = parseRefacciones(servicio.refacciones);
  const filas = [];
  if (listaRefacciones.length > 0) {
    listaRefacciones.forEach(item => {
      const qtyTxt = Number(item.cantidad) > 1 ? ` (x${Number(item.cantidad)})` : '';
      filas.push([`Refaccion: ${item.descripcion}${qtyTxt}`, formatearMoneda(item.precio)]);
    });
  } else if (Number(servicio.costo_piezas) > 0) {
    filas.push(['Refacciones y Consumibles (General)', formatearMoneda(servicio.costo_piezas)]);
  }
  filas.push(['Mano de Obra Especializada', formatearMoneda(servicio.costo_mano_obra)]);

  doc.autoTable({
    startY: cursorY,
    head: [['Concepto / Desglose de Refaccion y Trabajo', 'Importe (MXN)']],
    body: filas,
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], textColor: 255, fontSize: 9 },
    bodyStyles: { fontSize: 8.5, textColor: [30, 41, 59] },
    columnStyles: { 1: { halign: 'right', cellWidth: 38 } },
    margin: { left: 14, right: 14 }
  });

  cursorY = doc.lastAutoTable.finalY + 8;

  // Total
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(255, 69, 0);
  doc.text(`TOTAL: $${Number(total).toLocaleString('es-MX', { minimumFractionDigits: 2 })} MXN`, 202, cursorY, { align: 'right' });
  cursorY += 8;

  // Recordatorio próximo servicio
  if (servicio.proximo_servicio_fecha) {
    if (cursorY > 235) { doc.addPage(); cursorY = 20; }
    doc.setFillColor(255, 251, 235);
    doc.setDrawColor(245, 158, 11);
    doc.roundedRect(14, cursorY, 188, 16, 2, 2, 'FD');
    doc.setFontSize(8.5);
    doc.setTextColor(146, 64, 14);
    doc.setFont('helvetica', 'bold');
    doc.text(`PROXIMO MANTENIMIENTO RECOMENDADO: ${servicio.proximo_servicio_fecha}${Number(servicio.proximo_servicio_km) > 0 ? '  |  Meta: ' + Number(servicio.proximo_servicio_km).toLocaleString() + ' km' : ''}`, 18, cursorY + 6);
    doc.setFont('helvetica', 'normal');
    doc.text(`Servicio: ${servicio.proximo_motivo || 'Mantenimiento preventivo general'}`, 18, cursorY + 12);
    cursorY += 22;
  }

  // Firmas
  if (cursorY > 240) { doc.addPage(); cursorY = 25; }
  cursorY += 14;
  doc.setDrawColor(148, 163, 184);
  doc.line(24, cursorY, 94, cursorY);
  doc.line(122, cursorY, 192, cursorY);
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text('Firma de Conformidad del Cliente', 59, cursorY + 5, { align: 'center' });
  doc.text(`Taller / Atendido por: ${atendidoPor}`, 157, cursorY + 5, { align: 'center' });

  // Evidencia fotográfica adjunta (si existen fotos)
  const evidencias = parseEvidencias(servicio.evidencias);
  if (evidencias.length > 0) {
    doc.addPage();
    doc.setFillColor(255, 69, 0);
    doc.rect(0, 0, 216, 4, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(15, 23, 42);
    doc.text(`EVIDENCIA FOTOGRAFICA — ORDEN #${Number(servicio.id)}`, 14, 16);

    let xPos = 14;
    let yPos = 24;
    const boxW = 90;
    const boxH = 62;

    for (let i = 0; i < evidencias.length; i++) {
      const evi = evidencias[i];
      const loaded = await cargarImagenParaPDF(evi.url);
      if (!loaded) continue;

      if (yPos + boxH + 15 > 265) {
        doc.addPage();
        xPos = 14;
        yPos = 20;
      }

      doc.setDrawColor(203, 213, 225);
      doc.roundedRect(xPos, yPos, boxW, boxH + 10, 2, 2, 'D');
      doc.addImage(loaded.dataUrl, 'JPEG', xPos + 2, yPos + 2, boxW - 4, boxH - 4);
      doc.setFontSize(7.5);
      doc.setTextColor(51, 65, 85);
      doc.setFont('helvetica', 'bold');
      doc.text(`${evi.tipo || 'Evidencia'}`, xPos + 3, yPos + boxH + 3);
      doc.setFont('helvetica', 'normal');
      doc.text(String(evi.descripcion || evi.fecha || '').slice(0, 44), xPos + 3, yPos + boxH + 7.5);

      if (xPos === 14) {
        xPos = 112;
      } else {
        xPos = 14;
        yPos += boxH + 16;
      }
    }
  }

  const prefijo = esCotizacion ? 'Cotizacion' : 'Nota_Servicio';
  const nombreLimpio = String(clienteDataGlobal.nombre || 'Cliente').replace(/[^a-zA-Z0-9_-]+/g, '_');
  doc.save(`${prefijo}_${Number(servicio.id)}_${nombreLimpio}.pdf`);
}

async function descargarHistorialVehiculoPDF(vehiculo) {
  if (!clienteDataGlobal || !vehiculo) return;
  if (!window.jspdf || !window.jspdf.jsPDF) {
    alert('La librería PDF aún está cargando. Intenta de nuevo en unos segundos.');
    return;
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' });
  const servicios = ordenarPorFechaReciente(vehiculo.servicios || []);
  const nombreTaller = obtenerNombreTaller();
  const contactoTaller = obtenerContactoTallerLinea();

  doc.setFillColor(255, 69, 0);
  doc.rect(0, 0, 216, 4, 'F');

  let textoInicioX = 14;
  if (configTallerGlobal.logo_url) {
    const logoLoaded = await cargarImagenParaPDF(configTallerGlobal.logo_url);
    if (logoLoaded) {
      const logoH = 13;
      const logoW = Math.min(30, logoH * (logoLoaded.ratio || 1));
      doc.addImage(logoLoaded.dataUrl, 'JPEG', 14, 8, logoW, logoH);
      textoInicioX = 14 + logoW + 4;
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(255, 69, 0);
  doc.text('HISTORIAL CLINICO DE VEHICULO', textoInicioX, 15);

  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'normal');
  doc.text(`${nombreTaller}${contactoTaller ? '  |  ' + contactoTaller : ''}  |  Generado: ${obtenerFechaLocalISO()}`, textoInicioX, 21);

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(`Vehiculo: ${vehiculo.marca} ${vehiculo.modelo} (${vehiculo.anio})  |  Placas: ${vehiculo.placas}  |  KM Actual: ${(Number(vehiculo.kilometraje) || 0).toLocaleString()} km`, 14, 31);
  doc.setFont('helvetica', 'normal');
  doc.text(`Propietario: ${clienteDataGlobal.nombre}  |  Tel: ${clienteDataGlobal.telefono}`, 14, 37);

  let totalInvertido = 0;
  const filas = servicios.map(s => {
    const total = (Number(s.costo_piezas) || 0) + (Number(s.costo_mano_obra) || 0);
    if (s.estado !== 'Cotización') totalInvertido += total;
    return [
      s.fecha || '',
      `#${s.id}`,
      s.estado || '',
      s.mecanico_asignado || '-',
      Number(s.kilometraje_ingreso) > 0 ? `${Number(s.kilometraje_ingreso).toLocaleString()} km` : '-',
      String(s.diagnostico || '').slice(0, 55),
      formatearMoneda(total)
    ];
  });

  doc.autoTable({
    startY: 43,
    head: [['Fecha', 'Folio', 'Estado', 'Mecanico', 'KM', 'Motivo / Diagnostico', 'Total']],
    body: filas.length > 0 ? filas : [['-', '-', '-', '-', '-', 'Sin servicios registrados', '$0.00']],
    theme: 'striped',
    headStyles: { fillColor: [30, 41, 59], fontSize: 8.5 },
    bodyStyles: { fontSize: 8 },
    columnStyles: { 6: { halign: 'right' } },
    margin: { left: 14, right: 14 }
  });

  const yFin = doc.lastAutoTable.finalY + 8;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(255, 69, 0);
  doc.text(`Total Invertido (sin cotizaciones): ${formatearMoneda(totalInvertido)} MXN`, 202, yFin, { align: 'right' });

  doc.save(`Historial_${String(vehiculo.placas || 'Auto').replace(/[^a-zA-Z0-9_-]+/g, '_')}.pdf`);
}

function imprimirNotaClasica(servicio) {
  if (!clienteDataGlobal) {
    alert('No hay información de cliente cargada.');
    return;
  }

  const vehiculo = (clienteDataGlobal.vehiculos || []).find(v => Number(v.id) === Number(servicio.vehiculo_id)) || {};
  const total = (Number(servicio.costo_piezas) + Number(servicio.costo_mano_obra)).toFixed(2);
  const atendidoPor = escapeHtml(servicio.editado_por || servicio.creado_por || 'Personal Autorizado');
  const mecanicoAsignado = escapeHtml(String(servicio.mecanico_asignado || '').trim());
  const nombreTallerHtml = escapeHtml(obtenerNombreTaller().toUpperCase());
  const contactoTallerHtml = escapeHtml(obtenerContactoTallerLinea());
  const logoHtml = configTallerGlobal.logo_url && esUrlImagenSegura(configTallerGlobal.logo_url)
    ? `<img src="${escapeHtml(configTallerGlobal.logo_url)}" alt="Logo" style="max-height: 68px; max-width: 220px; object-fit: contain; margin-bottom: 8px;"><br>`
    : '';
  const listaRefacciones = parseRefacciones(servicio.refacciones);
  const kmMostrar = Number(servicio.kilometraje_ingreso) || Number(vehiculo.kilometraje) || 0;

  let filasTabla = '';
  if (listaRefacciones.length > 0) {
    listaRefacciones.forEach(item => {
      const qtyTxt = Number(item.cantidad) > 1 ? ` (x${Number(item.cantidad)})` : '';
      filasTabla += `<tr><td>🔧 Refacción: ${escapeHtml(item.descripcion)}${qtyTxt}</td><td style="text-align: right;">$${Number(item.precio).toFixed(2)}</td></tr>`;
    });
  } else if (Number(servicio.costo_piezas) > 0) {
    filasTabla += `<tr><td>🔧 Refacciones y Consumibles (General)</td><td style="text-align: right;">$${Number(servicio.costo_piezas).toFixed(2)}</td></tr>`;
  }
  filasTabla += `<tr><td>🛠️ Mano de Obra Especializada</td><td style="text-align: right;">$${Number(servicio.costo_mano_obra).toFixed(2)}</td></tr>`;

  const bloqueProximoServicio = servicio.proximo_servicio_fecha
    ? `<div style="background: #fffbeb; border: 1px solid #f59e0b; padding: 10px; border-radius: 6px; margin-top: 15px; font-size: 13px;">
         <strong>🔔 Recordatorio de Próximo Mantenimiento:</strong> ${escapeHtml(servicio.proximo_servicio_fecha)}
         ${Number(servicio.proximo_servicio_km) > 0 ? ` | <strong>Kilometraje sugerido:</strong> ${Number(servicio.proximo_servicio_km).toLocaleString()} km` : ''}
         ${servicio.proximo_motivo ? `<br><strong>Servicio recomendado:</strong> ${escapeHtml(servicio.proximo_motivo)}` : ''}
       </div>`
    : '';

  const ventanaImpresion = window.open('', '_blank', 'width=800,height=700');
  if (!ventanaImpresion) {
    alert('El navegador bloqueó la ventana emergente. Usa el botón verde "📄 PDF" para descargar el documento directamente.');
    return;
  }

  const contenidoHTML = `
    <!DOCTYPE html>
    <html lang="es">
    <head>
      <meta charset="UTF-8">
      <title>Nota_de_Servicio_${Number(servicio.id)}_${escapeHtml(clienteDataGlobal.nombre).replace(/\s+/g, '_')}</title>
      <style>
        body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; padding: 30px; color: #1e293b; line-height: 1.5; }
        .header { text-align: center; border-bottom: 2px solid #ff4500; padding-bottom: 12px; margin-bottom: 20px; }
        .header h1 { margin: 0; font-size: 24px; color: #ff4500; text-transform: uppercase; }
        .header p { margin: 4px 0 0 0; font-size: 13px; color: #64748b; font-weight: 600; text-transform: uppercase; letter-spacing: 1px; }
        .folio { font-weight: bold; color: #ff4500; font-size: 14px; margin-top: 6px; }
        .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-bottom: 20px; }
        .box { background: #f8fafc; border: 1px solid #e2e8f0; padding: 12px; border-radius: 6px; font-size: 13px; }
        .box-title { font-weight: bold; color: #0f172a; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; margin-bottom: 8px; text-transform: uppercase; font-size: 12px; }
        .box p { margin: 3px 0; }
        .service-details { background: #fff; border: 1px solid #e2e8f0; padding: 15px; border-radius: 6px; margin-bottom: 20px; font-size: 13px; }
        table { width: 100%; border-collapse: collapse; margin-top: 15px; font-size: 13px; }
        th, td { border: 1px solid #cbd5e1; padding: 10px; text-align: left; }
        th { background-color: #f1f5f9; color: #334155; }
        .total-container { text-align: right; margin-top: 20px; font-size: 15px; }
        .total-amount { font-size: 22px; color: #ff4500; font-weight: bold; }
        .footer { margin-top: 40px; text-align: center; font-size: 11px; color: #94a3b8; border-top: 1px solid #e2e8f0; padding-top: 15px; }
      </style>
    </head>
    <body>
      <div class="header">
        ${logoHtml}
        <h1>${logoHtml ? nombreTallerHtml : `⚙️ ${nombreTallerHtml} ⚙️`}</h1>
        <p>${servicio.estado === 'Cotización' ? 'COTIZACION DE SERVICIO AUTOMOTRIZ' : escapeHtml(obtenerSubtituloTaller())}</p>
        ${contactoTallerHtml ? `<p style="font-size: 12px; color: #475569; margin-top: 3px;">${contactoTallerHtml}</p>` : ''}
        <div class="folio">Orden N°: #${Number(servicio.id)} | Fecha: ${escapeHtml(servicio.fecha)}</div>
      </div>
      <div class="grid">
        <div class="box">
          <div class="box-title">👤 Datos del Cliente</div>
          <p><strong>Nombre:</strong> ${escapeHtml(clienteDataGlobal.nombre)}</p>
          <p><strong>Teléfono / WhatsApp:</strong> ${escapeHtml(clienteDataGlobal.telefono)}</p>
          <p><strong>Email:</strong> ${escapeHtml(clienteDataGlobal.email || 'No registrado')}</p>
        </div>
        <div class="box">
          <div class="box-title">🚗 Datos del Vehículo</div>
          <p><strong>Vehículo:</strong> ${escapeHtml(vehiculo.marca || '')} ${escapeHtml(vehiculo.modelo || '')} (${vehiculo.anio ? Number(vehiculo.anio) : ''})</p>
          <p><strong>Placas / Matrícula:</strong> ${escapeHtml(vehiculo.placas || 'N/A')}</p>
          <p><strong>Kilometraje:</strong> ${kmMostrar > 0 ? kmMostrar.toLocaleString() + ' km' : 'N/A'}</p>
        </div>
      </div>
      <div class="service-details">
        <div class="box-title">📋 Detalle del Servicio</div>
        <p><strong>Motivo de Ingreso / Falla Reportada:</strong> ${escapeHtml(servicio.diagnostico)}</p>
        <p><strong>Comentarios Generales:</strong> ${escapeHtml(servicio.trabajo_realizado || 'Sin observaciones registradas')}</p>
        <p><strong>Estado Actual:</strong> <strong>${escapeHtml(servicio.estado)}</strong> | <strong>Atendido por:</strong> ${atendidoPor}${mecanicoAsignado ? ` | <strong>Mecánico:</strong> ${mecanicoAsignado}` : ''}</p>
      </div>
      <table>
        <thead>
          <tr><th>Concepto / Desglose de Refacción y Trabajo</th><th style="text-align: right; width: 140px;">Importe ($)</th></tr>
        </thead>
        <tbody>${filasTabla}</tbody>
      </table>
      ${bloqueProximoServicio}
      <div class="total-container">
        <p>Total Importe: <span class="total-amount">$${total} MXN</span></p>
      </div>
      <div class="footer">
        <p>Gracias por su confianza. ${escapeHtml(obtenerNombreTaller())}${contactoTallerHtml ? ` — ${contactoTallerHtml}` : ` — ${DOMINIO_TALLER}`}</p>
      </div>
      <script>window.onload = function() { window.print(); };</script>
    </body>
    </html>
  `;
  ventanaImpresion.document.write(contenidoHTML);
  ventanaImpresion.document.close();
}

// =========================================================================
// MÓDULO DE REPORTES FINANCIEROS Y EXPORTACIÓN PDF / EXCEL (DASHBOARD PRO)
// =========================================================================
const ETIQUETAS_RANGO_REPORTE = {
  hoy: 'Hoy',
  '7dias': 'Últimos 7 días',
  mes: 'Este Mes',
  mes_anterior: 'Mes Pasado',
  anio: 'Este Año',
  todo: 'Todo el Historial'
};

function actualizarChipsRangoActivo(rango) {
  document.querySelectorAll('#rep-chips-rango .btn-chip').forEach(btn => {
    btn.classList.toggle('active', Boolean(rango) && btn.dataset.rango === rango);
  });
}

function marcarRangoPersonalizado() {
  reporteRangoActivo = 'personalizado';
  actualizarChipsRangoActivo(null);
}

function togglePanelFiltrosReporte() {
  const panel = document.getElementById('rep-filtros-panel');
  const btn = document.getElementById('btn-toggle-filtros');
  if (!panel) return;
  const oculto = panel.classList.toggle('hidden');
  if (btn) {
    btn.innerText = oculto ? '🎛️ Mostrar Filtros' : '🎛️ Ocultar Filtros';
  }
}

function cambiarTabReporte(tab) {
  const tabsValidas = ['resumen', 'equipo', 'ordenes'];
  reporteTabActiva = tabsValidas.includes(tab) ? tab : 'resumen';

  document.querySelectorAll('.report-tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === reporteTabActiva);
  });
  tabsValidas.forEach(t => {
    const el = document.getElementById(`rep-tab-${t}`);
    if (el) el.classList.toggle('hidden', t !== reporteTabActiva);
  });
}

function actualizarResumenFiltroReporte(filtros = {}) {
  const el = document.getElementById('rep-resumen-filtro');
  if (!el) return;

  let textoPeriodo = ETIQUETAS_RANGO_REPORTE[reporteRangoActivo] || '';
  if (!textoPeriodo) {
    if (filtros.desde || filtros.hasta) {
      textoPeriodo = `${filtros.desde || 'Inicio'} a ${filtros.hasta || 'Hoy'}`;
    } else {
      textoPeriodo = 'Todo el Historial';
    }
  }

  const textoEstado = (!filtros.estado || filtros.estado === 'todos')
    ? 'Todos los estados'
    : `Estado: ${filtros.estado}`;

  let textoMecanico = 'Todos los mecánicos';
  if (filtros.mecanico === '__SIN_ASIGNAR__') {
    textoMecanico = 'Mecánico: Sin asignar';
  } else if (filtros.mecanico && filtros.mecanico !== 'todos') {
    textoMecanico = `Mecánico: ${filtros.mecanico}`;
  }

  el.innerText = `Mostrando: ${textoPeriodo} · ${textoEstado} · ${textoMecanico}`;
}

function aplicarRangoReporte(tipo) {
  const hoy = new Date();
  const fmt = (d) => obtenerFechaLocalISO(d);
  let desde = '';
  let hasta = fmt(hoy);

  if (tipo === 'hoy') {
    desde = fmt(hoy);
  } else if (tipo === '7dias') {
    const d = new Date(hoy);
    d.setDate(d.getDate() - 6);
    desde = fmt(d);
  } else if (tipo === 'mes') {
    desde = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-01`;
  } else if (tipo === 'mes_anterior') {
    const primeroAnterior = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1);
    const ultimoAnterior = new Date(hoy.getFullYear(), hoy.getMonth(), 0);
    desde = fmt(primeroAnterior);
    hasta = fmt(ultimoAnterior);
  } else if (tipo === 'anio') {
    desde = `${hoy.getFullYear()}-01-01`;
  } else if (tipo === 'todo') {
    desde = '';
    hasta = '';
  }

  reporteRangoActivo = tipo;
  actualizarChipsRangoActivo(tipo);
  setValorElemento('rep-desde', desde);
  setValorElemento('rep-hasta', hasta);
  cargarReporteFinanciero();
}

async function cargarReporteFinanciero() {
  const desde = getValorElemento('rep-desde');
  const hasta = getValorElemento('rep-hasta');
  const estado = getValorElemento('rep-estado', 'todos');
  const mecanico = getValorElemento('rep-mecanico', 'todos');

  const kpisEl = document.getElementById('rep-kpis');
  if (kpisEl) kpisEl.innerHTML = '<p style="color: var(--text-muted);">Calculando estadísticas...</p>';

  const params = new URLSearchParams();
  if (desde) params.append('desde', desde);
  if (hasta) params.append('hasta', hasta);
  if (estado) params.append('estado', estado);
  if (mecanico && mecanico !== 'todos') params.append('mecanico', mecanico);

  try {
    const res = await fetchSeguro(`/api/reportes/financiero?${params.toString()}`);
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      alert(data.error || 'No se pudo cargar el reporte.');
      return;
    }
    reporteActualGlobal = data;
    renderizarReporteFinanciero(data);
  } catch (err) {
    console.error('Error cargando reporte:', err);
  }
}

function renderizarGraficaTendencia(tendencia) {
  const cont = document.getElementById('rep-grafica-tendencia');
  const subEl = document.getElementById('rep-tendencia-sub');
  if (!cont) return;

  const puntos = (tendencia && Array.isArray(tendencia.puntos)) ? tendencia.puntos : [];
  const granularidad = tendencia?.granularidad === 'mes' ? 'mes' : 'dia';

  if (subEl) {
    subEl.innerText = puntos.length > 0
      ? (granularidad === 'mes'
          ? `Agrupado por mes (${puntos.length} periodos) · Azul: Mano de Obra · Ámbar: Refacciones`
          : `Agrupado por día (${puntos.length} días con actividad) · Azul: Mano de Obra · Ámbar: Refacciones`)
      : '';
  }

  if (puntos.length === 0) {
    cont.innerHTML = '<p style="color: var(--text-muted); font-size: 0.85rem; padding: 8px 0;">Sin ingresos contabilizados en este periodo para graficar.</p>';
    return;
  }

  const maxTotal = Math.max(...puntos.map(p => Number(p.total) || 0), 1);

  const barrasHtml = puntos.map(p => {
    const total = Number(p.total) || 0;
    const piezas = Number(p.piezas) || 0;
    const obra = Number(p.mano_obra) || 0;
    const pctTotal = Math.max(4, Math.round((total / maxTotal) * 100));
    const pctPiezas = total > 0 ? Math.round((piezas / total) * pctTotal) : 0;
    const pctObra = Math.max(0, pctTotal - pctPiezas);
    const tooltip = `${p.etiqueta} (${p.ordenes} ord.) — Total: ${formatearMoneda(total)} | M. Obra: ${formatearMoneda(obra)} | Refacciones: ${formatearMoneda(piezas)}`;

    return `
      <div class="trend-bar-col" title="${escapeHtml(tooltip)}">
        <span class="trend-bar-val">${escapeHtml(formatearMonedaCorta(total))}</span>
        <div class="trend-bar-track">
          ${pctPiezas > 0 ? `<div class="trend-bar-stack-piezas" style="height: ${pctPiezas}%;"></div>` : ''}
          ${pctObra > 0 ? `<div class="trend-bar-stack-obra" style="height: ${pctObra}%;"></div>` : ''}
        </div>
        <span class="trend-bar-label">${escapeHtml(p.etiqueta)}</span>
        <span class="trend-bar-orders">${p.ordenes} ord.</span>
      </div>
    `;
  }).join('');

  cont.innerHTML = `<div class="trend-chart-wrap"><div class="trend-chart">${barrasHtml}</div></div>`;
}

function renderizarReporteFinanciero(data) {
  const r = data.resumen || {};
  const totalIngresos = Number(r.total_ingresos) || 0;
  const pctObra = totalIngresos > 0 ? ((Number(r.total_mano_obra) || 0) / totalIngresos) * 100 : 0;
  const pctPiezas = totalIngresos > 0 ? ((Number(r.total_piezas) || 0) / totalIngresos) * 100 : 0;

  actualizarResumenFiltroReporte(data.filtros || {});

  const tabCountEl = document.getElementById('rep-tab-count-ordenes');
  if (tabCountEl) tabCountEl.innerText = Array.isArray(data.ordenes) ? data.ordenes.length : 0;

  // 1. KPIs
  document.getElementById('rep-kpis').innerHTML = `
    <div class="kpi-card" style="border-top-color: #10b981;">
      <div class="kpi-label">Ingresos Totales</div>
      <div class="kpi-value" style="color: var(--kpi-green);">${formatearMoneda(r.total_ingresos)}</div>
      <div class="kpi-sub">${r.total_ordenes || 0} órdenes contabilizadas</div>
    </div>
    <div class="kpi-card" style="border-top-color: #3b82f6;">
      <div class="kpi-label">Mano de Obra</div>
      <div class="kpi-value">${formatearMoneda(r.total_mano_obra)}</div>
      <div class="kpi-sub">${pctObra.toFixed(1)}% del total</div>
    </div>
    <div class="kpi-card" style="border-top-color: #f59e0b;">
      <div class="kpi-label">Refacciones</div>
      <div class="kpi-value">${formatearMoneda(r.total_piezas)}</div>
      <div class="kpi-sub">${pctPiezas.toFixed(1)}% del total</div>
    </div>
    <div class="kpi-card" style="border-top-color: #06b6d4;">
      <div class="kpi-label">Ticket Promedio</div>
      <div class="kpi-value">${formatearMoneda(r.ticket_promedio)}</div>
      <div class="kpi-sub">Por orden de servicio</div>
    </div>
    <div class="kpi-card" style="border-top-color: #a855f7;">
      <div class="kpi-label">Cotizaciones Abiertas</div>
      <div class="kpi-value" style="color: var(--kpi-purple);">${formatearMoneda(r.cotizaciones_monto)}</div>
      <div class="kpi-sub">${r.cotizaciones_cantidad || 0} presupuesto(s) en espera</div>
    </div>
  `;

  // 1b. Barra visual de composición Mano de Obra vs Refacciones
  const compEl = document.getElementById('rep-composicion-bar');
  if (compEl) {
    if (totalIngresos > 0) {
      compEl.classList.remove('hidden');
      compEl.innerHTML = `
        <div class="composition-header">
          <strong>⚖️ Composición de Ingresos</strong>
          <span style="color: var(--text-muted);">Mano de Obra ${pctObra.toFixed(1)}% vs. Refacciones ${pctPiezas.toFixed(1)}%</span>
        </div>
        <div class="composition-track">
          <div class="composition-seg-obra" style="width: ${pctObra.toFixed(2)}%;"></div>
          <div class="composition-seg-piezas" style="width: ${pctPiezas.toFixed(2)}%;"></div>
        </div>
        <div class="composition-legend">
          <span><span class="legend-dot" style="background: #38bdf8;"></span>Mano de Obra: <strong>${formatearMoneda(r.total_mano_obra)}</strong></span>
          <span><span class="legend-dot" style="background: #fbbf24;"></span>Refacciones: <strong>${formatearMoneda(r.total_piezas)}</strong></span>
        </div>
      `;
    } else {
      compEl.classList.add('hidden');
      compEl.innerHTML = '';
    }
  }

  // 2. Gráfica de Tendencia
  renderizarGraficaTendencia(data.tendencia);

  // 3. Por Estado (con mini barra proporcional)
  const maxEstadoTotal = Math.max(...(data.por_estado || []).map(e => Number(e.total) || 0), 1);
  const estadosHtml = (data.por_estado || []).map(e => {
    const pct = Math.round(((Number(e.total) || 0) / maxEstadoTotal) * 100);
    return `
      <tr>
        <td class="nowrap-cell"><span class="badge badge-${normalizarClaseEstado(e.estado)}">${escapeHtml(e.estado)}</span></td>
        <td class="num-col">${e.cantidad}</td>
        <td>
          <div class="mini-bar-wrap">
            <div class="mini-bar-track"><div class="mini-bar-fill" style="width: ${pct}%;"></div></div>
          </div>
        </td>
        <td class="num-col"><strong>${formatearMoneda(e.total)}</strong></td>
      </tr>
    `;
  }).join('');
  document.getElementById('rep-por-estado').innerHTML = `
    <table class="data-table">
      <thead><tr><th>Estado</th><th class="num-col">Cant.</th><th>Proporción</th><th class="num-col">Monto</th></tr></thead>
      <tbody>${estadosHtml}</tbody>
    </table>
  `;

  // 4. Por Mecánico (ancho amplio con Piezas, Mano de Obra, Total y % participación)
  const mecanicosRows = (data.por_mecanico || []).map(m => {
    const pct = totalIngresos > 0 ? ((Number(m.total) || 0) / totalIngresos) * 100 : 0;
    return `
      <tr>
        <td class="nowrap-cell">👨‍🔧 <strong>${escapeHtml(m.mecanico)}</strong></td>
        <td class="num-col">${m.ordenes}</td>
        <td class="num-col">${formatearMoneda(m.piezas)}</td>
        <td class="num-col">${formatearMoneda(m.mano_obra)}</td>
        <td class="num-col"><strong>${formatearMoneda(m.total)}</strong></td>
        <td>
          <div class="mini-bar-wrap">
            <span style="font-size: 0.74rem; color: var(--text-muted);">${pct.toFixed(1)}%</span>
            <div class="mini-bar-track"><div class="mini-bar-fill" style="width: ${Math.min(100, Math.round(pct))}%;"></div></div>
          </div>
        </td>
      </tr>
    `;
  }).join('');
  const contPorMecanico = document.getElementById('rep-por-mecanico');
  if (contPorMecanico) {
    contPorMecanico.innerHTML = mecanicosRows
      ? `<table class="data-table"><thead><tr><th>Mecánico</th><th class="num-col">Órd.</th><th class="num-col">Piezas</th><th class="num-col">M. Obra</th><th class="num-col">Total</th><th>Participación</th></tr></thead><tbody>${mecanicosRows}</tbody></table>`
      : '<p style="color: var(--text-muted); font-size: 0.85rem;">Sin órdenes asignadas en este periodo.</p>';
  }

  // 5. Por Usuario
  const usuariosRows = (data.por_usuario || []).map(u => {
    const pct = totalIngresos > 0 ? ((Number(u.total) || 0) / totalIngresos) * 100 : 0;
    return `
      <tr>
        <td class="nowrap-cell">👤 <strong>${escapeHtml(u.usuario)}</strong></td>
        <td class="num-col">${u.ordenes}</td>
        <td class="num-col"><strong>${formatearMoneda(u.total)}</strong></td>
        <td>
          <div class="mini-bar-wrap">
            <span style="font-size: 0.74rem; color: var(--text-muted);">${pct.toFixed(1)}%</span>
            <div class="mini-bar-track"><div class="mini-bar-fill" style="width: ${Math.min(100, Math.round(pct))}%;"></div></div>
          </div>
        </td>
      </tr>
    `;
  }).join('');
  document.getElementById('rep-por-usuario').innerHTML = usuariosRows
    ? `<table class="data-table"><thead><tr><th>Usuario</th><th class="num-col">Órd.</th><th class="num-col">Total</th><th>Participación</th></tr></thead><tbody>${usuariosRows}</tbody></table>`
    : '<p style="color: var(--text-muted); font-size: 0.85rem;">Sin órdenes en este periodo.</p>';

  // 6. Top Refacciones (con mini barra proporcional)
  const maxRefTotal = Math.max(...(data.top_refacciones || []).map(rf => Number(rf.total) || 0), 1);
  const refRows = (data.top_refacciones || []).map((rf, idx) => {
    const pct = Math.round(((Number(rf.total) || 0) / maxRefTotal) * 100);
    return `
      <tr>
        <td>
          <div class="mini-bar-wrap">
            <span><strong>${idx + 1}.</strong> ${escapeHtml(rf.descripcion)}</span>
            <div class="mini-bar-track"><div class="mini-bar-fill" style="width: ${pct}%; background: #f59e0b;"></div></div>
          </div>
        </td>
        <td class="num-col">${rf.cantidad}</td>
        <td class="num-col"><strong>${formatearMoneda(rf.total)}</strong></td>
      </tr>
    `;
  }).join('');
  document.getElementById('rep-top-refacciones').innerHTML = refRows
    ? `<table class="data-table"><thead><tr><th>Refacción</th><th class="num-col">Cant.</th><th class="num-col">Importe</th></tr></thead><tbody>${refRows}</tbody></table>`
    : '<p style="color: var(--text-muted); font-size: 0.85rem;">No hay refacciones desglosadas en este periodo.</p>';

  // 7. Detalle de Órdenes (con buscador local y paginación; PDF y CSV mantienen el periodo completo)
  reporteBusquedaTexto = '';
  setValorElemento('rep-buscar-orden', '');
  reporteOrdenesPagina = 1;
  renderizarTablaOrdenesReporte();
  cambiarTabReporte(reporteTabActiva);
}

function filtrarOrdenesReporteLocal() {
  reporteBusquedaTexto = getValorElemento('rep-buscar-orden').trim().toLowerCase();
  reporteOrdenesPagina = 1;
  renderizarTablaOrdenesReporte();
}

function cambiarLimiteReporteOrdenes(nuevoLimite) {
  const lim = parseInt(nuevoLimite, 10);
  reporteOrdenesLimite = [25, 50, 100].includes(lim) ? lim : 25;
  reporteOrdenesPagina = 1;
  renderizarTablaOrdenesReporte();
}

function cambiarPaginaReporteOrdenes(nuevaPagina) {
  reporteOrdenesPagina = Math.max(1, Number(nuevaPagina) || 1);
  renderizarTablaOrdenesReporte();
}

function renderizarTablaOrdenesReporte() {
  const tablaCont = document.getElementById('rep-tabla-ordenes');
  const pagCont = document.getElementById('rep-paginacion-ordenes');
  const coincEl = document.getElementById('rep-ordenes-coincidencias');
  if (!tablaCont) return;

  const todasOrdenes = (reporteActualGlobal && Array.isArray(reporteActualGlobal.ordenes))
    ? reporteActualGlobal.ordenes
    : [];

  const termino = reporteBusquedaTexto;
  const ordenesFiltradas = termino
    ? todasOrdenes.filter(o => {
        const texto = `#${o.servicio_id} ${o.fecha} ${o.estado} ${o.cliente_nombre} ${o.cliente_telefono} ${o.vehiculo} ${o.placas} ${o.mecanico_asignado} ${o.diagnostico}`.toLowerCase();
        return texto.includes(termino);
      })
    : todasOrdenes;

  if (coincEl) {
    coincEl.innerText = termino
      ? `${ordenesFiltradas.length} de ${todasOrdenes.length} coincidencias`
      : `${todasOrdenes.length} orden(es)`;
  }

  if (ordenesFiltradas.length === 0) {
    tablaCont.innerHTML = termino
      ? `<p style="color: var(--text-muted); font-size: 0.85rem;">No hay órdenes que coincidan con "${escapeHtml(termino)}".</p>`
      : '<p style="color: var(--text-muted); font-size: 0.85rem;">No se encontraron órdenes para los filtros seleccionados.</p>';
    if (pagCont) pagCont.innerHTML = '';
    return;
  }

  const total = ordenesFiltradas.length;
  const totalPages = Math.max(1, Math.ceil(total / reporteOrdenesLimite));
  if (reporteOrdenesPagina > totalPages) reporteOrdenesPagina = totalPages;

  const inicioIdx = (reporteOrdenesPagina - 1) * reporteOrdenesLimite;
  const finIdx = Math.min(total, inicioIdx + reporteOrdenesLimite);
  const paginaOrdenes = ordenesFiltradas.slice(inicioIdx, finIdx);

  const ordenRows = paginaOrdenes.map(o => `
    <tr>
      <td class="nowrap-cell">${escapeHtml(o.fecha)}</td>
      <td class="nowrap-cell"><strong>#${Number(o.servicio_id)}</strong></td>
      <td class="nowrap-cell"><span class="badge badge-${normalizarClaseEstado(o.estado)}">${escapeHtml(o.estado)}</span></td>
      <td>${escapeHtml(o.cliente_nombre)}</td>
      <td>${escapeHtml(o.vehiculo)} <small class="plate-pill">${escapeHtml(o.placas)}</small></td>
      <td class="nowrap-cell">${escapeHtml(o.mecanico_asignado || 'Sin asignar')}</td>
      <td class="num-col">${formatearMoneda(o.costo_piezas)}</td>
      <td class="num-col">${formatearMoneda(o.costo_mano_obra)}</td>
      <td class="num-col"><strong>${formatearMoneda(o.total)}</strong></td>
      <td class="nowrap-cell"><button type="button" class="btn btn-secondary btn-sm" onclick="irDirectoAHistorialVehiculo(${Number(o.cliente_id)}, ${Number(o.vehiculo_id)})">Abrir</button></td>
    </tr>
  `).join('');

  tablaCont.innerHTML = `
    <table class="data-table">
      <thead><tr><th>Fecha</th><th>Folio</th><th>Estado</th><th>Cliente</th><th>Vehículo</th><th>Mecánico</th><th class="num-col">Piezas</th><th class="num-col">M. Obra</th><th class="num-col">Total</th><th></th></tr></thead>
      <tbody>${ordenRows}</tbody>
    </table>
  `;

  if (pagCont) {
    pagCont.innerHTML = `
      <span class="pagination-info">Mostrando <strong>${inicioIdx + 1}–${finIdx}</strong> de <strong>${total}</strong> órdenes (Página ${reporteOrdenesPagina} de ${totalPages})</span>
      ${totalPages > 1 ? `
        <div class="pagination-actions">
          <button type="button" class="btn btn-secondary btn-sm" ${reporteOrdenesPagina <= 1 ? 'disabled' : ''} onclick="cambiarPaginaReporteOrdenes(${reporteOrdenesPagina - 1})">⬅ Anterior</button>
          <button type="button" class="btn btn-secondary btn-sm" ${reporteOrdenesPagina >= totalPages ? 'disabled' : ''} onclick="cambiarPaginaReporteOrdenes(${reporteOrdenesPagina + 1})">Siguiente ➡</button>
        </div>
      ` : ''}
    `;
  }
}

async function descargarReporteFinancieroPDF() {
  if (!reporteActualGlobal) {
    alert('Primero genera un reporte.');
    return;
  }
  if (!window.jspdf || !window.jspdf.jsPDF) {
    alert('La librería PDF aún está cargando. Intenta nuevamente.');
    return;
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'letter' });
  const r = reporteActualGlobal.resumen;
  const f = reporteActualGlobal.filtros || {};
  const nombreTaller = obtenerNombreTaller().toUpperCase();
  const contactoTaller = obtenerContactoTallerLinea();
  const mecLabel = f.mecanico === '__SIN_ASIGNAR__'
    ? 'Sin asignar'
    : (f.mecanico && f.mecanico !== 'todos' ? f.mecanico : 'Todos');

  doc.setFillColor(255, 69, 0);
  doc.rect(0, 0, 280, 4, 'F');

  let textoInicioX = 14;
  if (configTallerGlobal.logo_url) {
    const logoLoaded = await cargarImagenParaPDF(configTallerGlobal.logo_url);
    if (logoLoaded) {
      const logoH = 12;
      const logoW = Math.min(28, logoH * (logoLoaded.ratio || 1));
      doc.addImage(logoLoaded.dataUrl, 'JPEG', 14, 7.5, logoW, logoH);
      textoInicioX = 14 + logoW + 4;
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(255, 69, 0);
  doc.text(`REPORTE FINANCIERO Y OPERATIVO — ${nombreTaller}`, textoInicioX, 14.5);

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text(`Periodo: ${f.desde || 'Inicio'} a ${f.hasta || 'Hoy'}  |  Estado: ${f.estado || 'Todos'}  |  Mecanico: ${mecLabel}${contactoTaller ? '  |  ' + contactoTaller : ''}`, textoInicioX, 20.5);

  doc.autoTable({
    startY: 26,
    head: [['Ingresos Totales', 'Mano de Obra', 'Refacciones', 'Ordenes', 'Ticket Promedio', 'Cotizaciones Abiertas']],
    body: [[
      formatearMoneda(r.total_ingresos),
      formatearMoneda(r.total_mano_obra),
      formatearMoneda(r.total_piezas),
      String(r.total_ordenes || 0),
      formatearMoneda(r.ticket_promedio),
      `${r.cotizaciones_cantidad || 0} (${formatearMoneda(r.cotizaciones_monto)})`
    ]],
    theme: 'grid',
    headStyles: { fillColor: [15, 23, 42], fontSize: 9 },
    bodyStyles: { fontSize: 9.5, fontStyle: 'bold' },
    margin: { left: 14, right: 14 }
  });

  const filas = (reporteActualGlobal.ordenes || []).map(o => [
    o.fecha,
    `#${o.servicio_id}`,
    o.estado,
    o.cliente_nombre,
    `${o.vehiculo} (${o.placas})`,
    o.mecanico_asignado || 'Sin asignar',
    String(o.diagnostico || '').slice(0, 38),
    formatearMoneda(o.costo_piezas),
    formatearMoneda(o.costo_mano_obra),
    formatearMoneda(o.total)
  ]);

  doc.autoTable({
    startY: doc.lastAutoTable.finalY + 8,
    head: [['Fecha', 'Folio', 'Estado', 'Cliente', 'Vehiculo', 'Mecanico', 'Motivo', 'Piezas', 'M. Obra', 'Total']],
    body: filas.length > 0 ? filas : [['-', '-', '-', '-', '-', '-', 'Sin datos', '$0.00', '$0.00', '$0.00']],
    theme: 'striped',
    headStyles: { fillColor: [30, 41, 59], fontSize: 8 },
    bodyStyles: { fontSize: 7.5 },
    columnStyles: { 7: { halign: 'right' }, 8: { halign: 'right' }, 9: { halign: 'right', fontStyle: 'bold' } },
    margin: { left: 14, right: 14 }
  });

  doc.save(`Reporte_Taller_${f.desde || 'todo'}_a_${f.hasta || 'hoy'}.pdf`);
}

function exportarReporteCSV() {
  if (!reporteActualGlobal || !Array.isArray(reporteActualGlobal.ordenes)) {
    alert('Primero genera un reporte.');
    return;
  }

  const escaparCSV = (val) => {
    let texto = String(val ?? '');
    if (/^[=+\-@\t\r]/.test(texto)) {
      texto = `'${texto}`;
    }
    return `"${texto.replace(/"/g, '""')}"`;
  };
  const encabezados = ['Fecha', 'Folio', 'Estado', 'Cliente', 'Telefono', 'Vehiculo', 'Placas', 'Mecanico', 'Diagnostico', 'Piezas', 'Mano de Obra', 'Total', 'Registrado Por'];
  const lineas = [encabezados.map(escaparCSV).join(',')];

  reporteActualGlobal.ordenes.forEach(o => {
    lineas.push([
      o.fecha,
      o.servicio_id,
      o.estado,
      o.cliente_nombre,
      o.cliente_telefono,
      o.vehiculo,
      o.placas,
      o.mecanico_asignado || 'Sin asignar',
      o.diagnostico,
      o.costo_piezas.toFixed(2),
      o.costo_mano_obra.toFixed(2),
      o.total.toFixed(2),
      o.creado_por
    ].map(escaparCSV).join(','));
  });

  const blob = new Blob(['\uFEFF' + lineas.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  const f = reporteActualGlobal.filtros || {};
  link.download = `Reporte_Taller_${f.desde || 'todo'}_a_${f.hasta || 'hoy'}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

// --- MODALES DE VEHÍCULO Y SERVICIO ---
function abrirModalVehiculo(vehiculo = null) {
  document.getElementById('form-vehiculo').reset();
  if (vehiculo) {
    document.getElementById('modal-veh-titulo').innerText = 'Editar Vehículo';
    setValorElemento('veh-id', vehiculo.id);
    setValorElemento('veh-marca', vehiculo.marca);
    setValorElemento('veh-modelo', vehiculo.modelo);
    setValorElemento('veh-anio', vehiculo.anio);
    setValorElemento('veh-placas', vehiculo.placas);
    setValorElemento('veh-km', vehiculo.kilometraje);
  } else {
    document.getElementById('modal-veh-titulo').innerText = 'Registrar Vehículo';
    setValorElemento('veh-id', '');
  }
  document.getElementById('modal-vehiculo').classList.remove('hidden');
}

function abrirModalServicio(vehiculoId = null, servicio = null) {
  const form = document.getElementById('form-servicio');
  if (form) form.reset();
  refaccionesTemporales = [];
  evidenciasTemporales = [];
  servicioEditandoStockOriginal = new Map();
  const estadoSubidaEl = document.getElementById('evi-estado-subida');
  if (estadoSubidaEl) estadoSubidaEl.innerText = '';

  const vehIdEfectivo = servicio ? servicio.vehiculo_id : vehiculoId;
  const vehiculoObj = (clienteDataGlobal?.vehiculos || []).find(v => Number(v.id) === Number(vehIdEfectivo));

  if (servicio) {
    document.getElementById('modal-srv-titulo').innerText = 'Editar Orden de Servicio / Cotización';
    setValorElemento('srv-id', servicio.id);
    setValorElemento('srv-vehiculo-id', servicio.vehiculo_id);
    setValorElemento('srv-fecha', servicio.fecha || obtenerFechaLocalISO());
    setValorElemento('srv-km-ingreso', Number(servicio.kilometraje_ingreso) || (vehiculoObj ? Number(vehiculoObj.kilometraje) || '' : ''));
    setValorElemento('srv-diagnostico', servicio.diagnostico || '');
    setValorElemento('srv-trabajo', servicio.trabajo_realizado || '');
    setValorElemento('srv-costo-obra', servicio.costo_mano_obra || 0);
    setValorElemento('srv-estado', servicio.estado || 'En Proceso');
    setValorElemento('srv-mecanico', servicio.mecanico_asignado || '');
    setValorElemento('srv-proximo-fecha', servicio.proximo_servicio_fecha || '');
    setValorElemento('srv-proximo-km', servicio.proximo_servicio_km || '');
    setValorElemento('srv-proximo-motivo', servicio.proximo_motivo || '');

    refaccionesTemporales = parseRefacciones(servicio.refacciones);
    const costoPiezasGuardado = Math.max(0, Number(servicio.costo_piezas) || 0);
    if (refaccionesTemporales.length === 0 && costoPiezasGuardado > 0) {
      refaccionesTemporales = [{
        descripcion: 'Refacciones y consumibles (General)',
        precio: costoPiezasGuardado
      }];
    }
    if (Number(servicio.stock_descontado) === 1) {
      refaccionesTemporales.forEach(item => {
        const prodId = Number(item.producto_id);
        if (prodId > 0) {
          const cant = Math.max(1, parseInt(item.cantidad, 10) || 1);
          servicioEditandoStockOriginal.set(prodId, (servicioEditandoStockOriginal.get(prodId) || 0) + cant);
        }
      });
    }
    evidenciasTemporales = parseEvidencias(servicio.evidencias);
  } else {
    document.getElementById('modal-srv-titulo').innerText = 'Nueva Orden de Servicio / Cotización';
    setValorElemento('srv-id', '');
    setValorElemento('srv-vehiculo-id', vehiculoId);
    setValorElemento('srv-fecha', obtenerFechaLocalISO());
    setValorElemento('srv-km-ingreso', vehiculoObj && Number(vehiculoObj.kilometraje) > 0 ? Number(vehiculoObj.kilometraje) : '');
    setValorElemento('srv-costo-obra', 0);
    setValorElemento('srv-estado', 'En Proceso');
    setValorElemento('srv-mecanico', '');
    setValorElemento('srv-proximo-fecha', '');
    setValorElemento('srv-proximo-km', '');
    setValorElemento('srv-proximo-motivo', '');
  }

  poblarSelectorInventarioOrden();
  cargarInventario(false);
  renderizarRefaccionesFormulario();
  renderizarEvidenciasFormulario();
  document.getElementById('modal-servicio').classList.remove('hidden');
}

function cerrarModales() {
  document.getElementById('modal-cliente').classList.add('hidden');
  document.getElementById('modal-vehiculo').classList.add('hidden');
  document.getElementById('modal-servicio').classList.add('hidden');
  document.getElementById('modal-usuarios').classList.add('hidden');
  document.getElementById('modal-cambiar-password')?.classList.add('hidden');
  document.getElementById('modal-config-taller')?.classList.add('hidden');
  document.getElementById('modal-producto-inventario')?.classList.add('hidden');
  cerrarLightbox();
}