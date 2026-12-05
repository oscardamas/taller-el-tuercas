// app.js - Omnicanal, Cotizaciones, KM Automático, Evidencia Fotográfica, PDFs Reales, Reportes y Multi-Tema (v10)
let clienteActualId = null;
let clienteDataGlobal = null;
let vehiculoSeleccionadoId = null;
let refaccionesTemporales = [];
let evidenciasTemporales = [];
let alertasMantenimientoGlobal = [];
let reporteActualGlobal = null;
let infraConfigGlobal = { baseDatos: 'Verificando...', cloudinaryActivo: false };

// Estado de navegación entre pantallas
let vistaActual = 'vista-menu';
let vistaAnterior = 'vista-menu';

// --- PARÁMETROS AJUSTABLES DE RECORDATORIOS Y DOCUMENTOS ---
const CODIGO_PAIS_WHATSAPP = '52';
const NOMBRE_TALLER = 'Tu Taller Mecánico';
const DOMINIO_TALLER = 'www.tutallermecanicomx.com';

// --- GESTIÓN DE TEMAS VISUALES ---
const TEMAS_VALIDOS = ['default', 'dark', 'light', 'futuristic'];

function aplicarTema(tema) {
  const temaFinal = TEMAS_VALIDOS.includes(tema) ? tema : 'default';
  document.documentElement.setAttribute('data-theme', temaFinal);
  localStorage.setItem('taller_tema', temaFinal);

  const selLogin = document.getElementById('select-tema-login');
  const selApp = document.getElementById('select-tema-app');
  if (selLogin) selLogin.value = temaFinal;
  if (selApp) selApp.value = temaFinal;
}

function cambiarTema(tema) {
  aplicarTema(tema);
}

function inicializarTema() {
  const guardado = localStorage.getItem('taller_tema') || 'default';
  aplicarTema(guardado);
}

// Aplicar tema de inmediato para evitar parpadeos al cargar
inicializarTema();

// --- SISTEMA DE LOGIN Y SEGURIDAD ---
let token = localStorage.getItem('taller_token');
let rolUsuario = localStorage.getItem('taller_rol');

// --- HELPERS GENERALES ---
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
  return String(estado || 'Pendiente')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '-');
}

function formatearMoneda(monto) {
  return `$${(Number(monto) || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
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
  if (res.status === 401 || res.status === 403) {
    cerrarSesion();
    alert('Tu sesión ha expirado o no tienes permisos para realizar esta acción.');
    throw new Error('No autorizado');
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
    const selectEstado = document.getElementById('select-filtro-estado');
    if (selectEstado && !selectEstado.value) {
      selectEstado.value = 'Pendiente';
      filtrarPorEstado('Pendiente');
    } else if (selectEstado && selectEstado.value) {
      filtrarPorEstado(selectEstado.value);
    }
  } else if (vistaDestino === 'vista-reportes') {
    cargarEstadoInfraestructura();
    if (!getValorElemento('rep-desde') && !getValorElemento('rep-hasta')) {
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
  document.getElementById('ref-precio').addEventListener('keyup', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      agregarRefaccionDinamica();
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
        fecha: getValorElemento('srv-fecha') || new Date().toISOString().split('T')[0],
        kilometraje_ingreso: Math.max(0, parseInt(getValorElemento('srv-km-ingreso'), 10) || 0),
        diagnostico: diagnostico,
        trabajo_realizado: getValorElemento('srv-trabajo').trim(),
        refacciones: JSON.stringify(Array.isArray(refaccionesTemporales) ? refaccionesTemporales : []),
        evidencias: JSON.stringify(Array.isArray(evidenciasTemporales) ? evidenciasTemporales : []),
        costo_piezas: Math.max(0, parseFloat(getValorElemento('srv-costo-piezas')) || 0),
        costo_mano_obra: Math.max(0, parseFloat(getValorElemento('srv-costo-obra')) || 0),
        estado: getValorElemento('srv-estado', 'Pendiente'),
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
        } else {
          alert(result.error || `No se pudo guardar la orden (Código ${res.status}).`);
        }
      } catch (err) {
        console.error('Error al guardar orden:', err);
        if (err.message !== 'No autorizado') {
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

// --- FUNCIONES DE SEGURIDAD Y SESIÓN ---
function verificarSesionActiva() {
  if (token) {
    document.getElementById('login-overlay').classList.add('hidden');
    document.getElementById('main-container').style.display = 'block';

    const btnAdmin = document.getElementById('btn-admin-usuarios');
    const tileAdmin = document.getElementById('tile-admin-usuarios');
    const tileReportes = document.getElementById('tile-reportes');

    if (rolUsuario === 'admin') {
      btnAdmin?.classList.remove('hidden');
      tileAdmin?.classList.remove('hidden');
      tileReportes?.classList.remove('hidden');
    } else {
      btnAdmin?.classList.add('hidden');
      tileAdmin?.classList.add('hidden');
      tileReportes?.classList.add('hidden');
    }

    navegarA('vista-menu');
    cargarAlertasMantenimiento();
    cargarEstadoInfraestructura();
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
        : '<span class="badge badge-Pendiente">🗄️ BD: SQLite (Local)</span>';
      const cloudBadge = infraConfigGlobal.cloudinaryActivo
        ? '<span class="badge badge-Completado">☁️ Fotos: Cloudinary Activo</span>'
        : '<span class="badge badge-Pendiente">☁️ Fotos: Modo Temporal (Configura Cloudinary)</span>';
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

async function cargarUsuarios() {
  const contenedor = document.getElementById('lista-usuarios');
  contenedor.innerHTML = '<p style="color: var(--text-muted);">Cargando usuarios...</p>';
  try {
    const res = await fetchSeguro('/api/usuarios');
    const usuarios = await leerJsonSeguro(res);
    contenedor.innerHTML = (Array.isArray(usuarios) ? usuarios : []).map(u => `
      <div class="result-item" style="display:flex; justify-content:space-between; align-items:center; cursor: default;">
        <span>👤 <strong>${escapeHtml(u.username)}</strong> <small style="color: var(--text-muted);">(${escapeHtml(u.rol)})</small></span>
        <button type="button" class="ref-item-btn-del" onclick="eliminarUsuario(${Number(u.id)})">Borrar</button>
      </div>
    `).join('');
  } catch (e) {
    contenedor.innerHTML = '<p style="color: #ef4444;">Error al cargar la lista.</p>';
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
  setValorElemento('srv-proximo-fecha', fechaBase.toISOString().split('T')[0]);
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

  const mensaje = `Hola *${alerta.cliente_nombre}*, te saludamos de *${NOMBRE_TALLER}* 🔧. Te recordamos que tu *${alerta.marca} ${alerta.modelo}* (Placas: *${alerta.placas}*) tiene programado ${servicioDetalle} para la fecha *${alerta.proximo_servicio_fecha}*${kmDetalle}. ¿Gustas que te agendemos una cita?`;

  return `https://wa.me/${telefonoFinal}?text=${encodeURIComponent(mensaje)}`;
}

function generarEnlaceWhatsAppCotizacion(servicio, cliente, vehiculo) {
  const telefonoFinal = formatearTelefonoWhatsApp(cliente.telefono);
  const refs = parseRefacciones(servicio.refacciones);
  const total = (Number(servicio.costo_piezas) + Number(servicio.costo_mano_obra)).toFixed(2);

  let desglose = '';
  if (refs.length > 0) {
    desglose = refs.map(r => `• ${r.descripcion}: $${Number(r.precio).toFixed(2)}`).join('\n');
  } else if (Number(servicio.costo_piezas) > 0) {
    desglose = `• Refacciones: $${Number(servicio.costo_piezas).toFixed(2)}`;
  }

  const mensaje =
    `Hola *${cliente.nombre}*, te enviamos la cotización de *${NOMBRE_TALLER}* 🔧\n\n` +
    `🚗 *Vehículo:* ${vehiculo.marca || ''} ${vehiculo.modelo || ''} (${vehiculo.anio || ''}) — Placas: *${vehiculo.placas || 'N/A'}*\n` +
    `📋 *Motivo:* ${servicio.diagnostico}\n\n` +
    (desglose ? `*Refacciones:*\n${desglose}\n` : '') +
    `🛠️ *Mano de Obra:* $${Number(servicio.costo_mano_obra).toFixed(2)}\n` +
    `💰 *TOTAL ESTIMADO: $${total} MXN*\n\n` +
    `¿Autorizas que iniciemos con el trabajo?`;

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
    totalPiezas += precioItem;
    const div = document.createElement('div');
    div.className = 'ref-item';
    div.innerHTML = `
      <span>🔧 ${escapeHtml(item.descripcion)}</span>
      <div>
        <strong>$${precioItem.toFixed(2)}</strong>
        <button type="button" class="ref-item-btn-del" onclick="eliminarRefaccionDinamica(${index})">❌</button>
      </div>
    `;
    contenedor.appendChild(div);
  });

  setValorElemento('srv-costo-piezas', totalPiezas.toFixed(2));
  calcularTotalesFormulario();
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
        fecha: data.fecha || new Date().toISOString().split('T')[0]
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
    if (err.message !== 'No autorizado') {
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

  cont.innerHTML = evidenciasTemporales.map((evi, idx) => `
    <div class="evidence-thumb">
      <button type="button" class="evidence-del-btn" title="Quitar foto" onclick="eliminarEvidenciaTemporal(${idx})">✖</button>
      <img src="${escapeHtml(evi.url)}" alt="${escapeHtml(evi.tipo)}" onclick="abrirLightbox('${escapeHtml(evi.url)}', '${escapeHtml(evi.tipo)}${evi.descripcion ? ' — ' + escapeHtml(evi.descripcion) : ''}')">
      <div class="evidence-thumb-meta">
        <strong>${escapeHtml(evi.tipo || 'Foto')}</strong>
        <span>${escapeHtml(evi.descripcion || evi.fecha || '')}</span>
      </div>
    </div>
  `).join('');
}

function abrirLightbox(url, caption = '') {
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
      const sel = document.getElementById('select-filtro-estado');
      filtrarPorEstado(sel ? sel.value : 'Cotización');
    } else if (clienteActualId) {
      const estabaEnHistorial = vistaActual === 'vista-vehiculo-historial' && vehiculoSeleccionadoId;
      await cargarExpedienteCompleto(clienteActualId, !estabaEnHistorial);
      if (estabaEnHistorial) abrirHistorialVehiculo(vehiculoSeleccionadoId);
    }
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
           ${evidencias.map(evi => `
             <div class="service-evidencia-mini" onclick="abrirLightbox('${escapeHtml(evi.url)}', '${escapeHtml(evi.tipo || 'Evidencia')}${evi.descripcion ? ' — ' + escapeHtml(evi.descripcion) : ''}')">
               <img src="${escapeHtml(evi.url)}" alt="${escapeHtml(evi.tipo || 'Foto')}">
               <span class="service-evidencia-tag">${escapeHtml(evi.tipo || 'Foto')}</span>
             </div>
           `).join('')}
         </div>`
      : '';

    const urlWaCot = (esCotizacion && clienteDataGlobal && vehiculoObj)
      ? generarEnlaceWhatsAppCotizacion(s, clienteDataGlobal, vehiculoObj)
      : '';

    return `
      <div class="service-card">
        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
          <div>
            <strong>📅 Fecha: ${escapeHtml(s.fecha)}</strong>
            ${kmIngreso > 0 ? `<span style="margin-left: 10px; font-size: 0.83rem; color: var(--text-muted);">🛣️ ${kmIngreso.toLocaleString()} km</span>` : ''}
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

// --- CONTROL DE PATIO Y ÓRDENES POR ESTADO (INCLUYE COTIZACIONES) ---
async function filtrarPorEstado(estado) {
  const contenedor = document.getElementById('contenedor-estado-servicios');
  contenedor.innerHTML = '';

  if (!estado) {
    contenedor.innerHTML = '<p style="color: var(--text-muted); font-size: 0.9rem;">Selecciona un estado para consultar los vehículos activos.</p>';
    return;
  }

  try {
    const res = await fetchSeguro(`/api/servicios/estado/${encodeURIComponent(estado)}`);
    const data = await leerJsonSeguro(res);
    const lista = ordenarPorFechaReciente(Array.isArray(data) ? data : []);

    if (lista.length === 0) {
      contenedor.innerHTML = `<p style="color: var(--text-muted); font-size: 0.9rem;">No hay órdenes registradas con el estado "${escapeHtml(estado)}".</p>`;
      return;
    }

    lista.forEach(item => {
      const total = (Number(item.costo_piezas) + Number(item.costo_mano_obra)).toFixed(2);
      const estadoClass = normalizarClaseEstado(item.estado);
      const textoCreador = escapeHtml(item.creado_por || 'Sistema / Anterior');
      const textoEditor = item.editado_por ? ` | ✏️ <strong>Editado por:</strong> ${escapeHtml(item.editado_por)}` : '';
      const esCotizacion = item.estado === 'Cotización';
      const evidencias = parseEvidencias(item.evidencias);

      const urlWaCot = esCotizacion
        ? generarEnlaceWhatsAppCotizacion(
            item,
            { nombre: item.cliente_nombre, telefono: item.cliente_telefono },
            { marca: item.marca, modelo: item.modelo, anio: item.anio, placas: item.placas }
          )
        : '';

      const card = document.createElement('div');
      card.className = 'vehicle-card';
      card.style.marginBottom = '12px';
      card.innerHTML = `
        <div class="vehicle-header">
          <h4>🚘 ${escapeHtml(item.marca)} ${escapeHtml(item.modelo)} (${Number(item.anio)}) — Placas: ${escapeHtml(item.placas)}</h4>
          <span class="badge badge-${estadoClass}">${escapeHtml(item.estado)}</span>
        </div>
        <p style="margin: 4px 0;"><strong>👤 Cliente:</strong> ${escapeHtml(item.cliente_nombre)} | 📞 <strong>Tel:</strong> ${escapeHtml(item.cliente_telefono)}</p>
        <p style="margin: 4px 0;"><strong>📅 Fecha:</strong> ${escapeHtml(item.fecha)} | <strong>KM:</strong> ${(Number(item.kilometraje_ingreso) || Number(item.kilometraje) || 0).toLocaleString()} km ${evidencias.length > 0 ? `| 📸 <strong>${evidencias.length} foto(s)</strong>` : ''}</p>
        <div class="service-card" style="margin-top: 8px;">
          <p><strong>Diagnóstico / Falla:</strong> ${escapeHtml(item.diagnostico)}</p>
          <p><strong>Observaciones:</strong> ${escapeHtml(item.trabajo_realizado || 'Pendiente')}</p>
          <p><strong>Costo Estimado/Total:</strong> $${total} MXN</p>
          <p style="font-size: 0.78rem; color: var(--text-muted); border-top: 1px dashed var(--border); padding-top: 6px; margin-top: 8px; margin-bottom: 0;">
            📝 <strong>Registrado por:</strong> ${textoCreador}${textoEditor}
          </p>
        </div>
        <div style="display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px;">
          ${esCotizacion ? `<button type="button" class="btn btn-sm btn-approve" onclick="aprobarCotizacion(${Number(item.servicio_id)}, true)">✅ Aprobar ➔ En Proceso</button>` : ''}
          ${esCotizacion ? `<a href="${urlWaCot}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-whatsapp">💬 Enviar Cotización WA</a>` : ''}
          <button type="button" class="btn btn-secondary btn-sm" onclick="cargarExpedienteCompleto(${Number(item.cliente_id)}, true)">📂 Ver expediente de ${escapeHtml(item.cliente_nombre)}</button>
          <button type="button" class="btn btn-sm" onclick="irDirectoAHistorialVehiculo(${Number(item.cliente_id)}, ${Number(item.vehiculo_id)})">🚘 Ver historial de este auto</button>
        </div>
      `;
      contenedor.appendChild(card);
    });
  } catch (error) { console.error(error); }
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
  const kmMostrar = Number(servicio.kilometraje_ingreso) || Number(vehiculo.kilometraje) || 0;

  // Encabezado profesional
  doc.setFillColor(255, 69, 0);
  doc.rect(0, 0, 216, 4, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(255, 69, 0);
  doc.text('TU TALLER MECANICO', 14, 16);

  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'normal');
  doc.text(`SERVICIO MECANICO AUTOMOTRIZ  |  ${DOMINIO_TALLER}`, 14, 21);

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
  doc.text(`Estado: ${servicio.estado}   |   Atendido por: ${atendidoPor}`, 14, cursorY);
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
      filas.push([`Refaccion: ${item.descripcion}`, formatearMoneda(item.precio)]);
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

function descargarHistorialVehiculoPDF(vehiculo) {
  if (!clienteDataGlobal || !vehiculo) return;
  if (!window.jspdf || !window.jspdf.jsPDF) {
    alert('La librería PDF aún está cargando. Intenta de nuevo en unos segundos.');
    return;
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' });
  const servicios = ordenarPorFechaReciente(vehiculo.servicios || []);

  doc.setFillColor(255, 69, 0);
  doc.rect(0, 0, 216, 4, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(255, 69, 0);
  doc.text('HISTORIAL CLINICO DE VEHICULO', 14, 16);

  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'normal');
  doc.text(`Tu Taller Mecanico (${DOMINIO_TALLER})  |  Generado: ${new Date().toISOString().split('T')[0]}`, 14, 22);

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
      Number(s.kilometraje_ingreso) > 0 ? `${Number(s.kilometraje_ingreso).toLocaleString()} km` : '-',
      String(s.diagnostico || '').slice(0, 65),
      formatearMoneda(total)
    ];
  });

  doc.autoTable({
    startY: 43,
    head: [['Fecha', 'Folio', 'Estado', 'KM', 'Motivo / Diagnostico', 'Total']],
    body: filas.length > 0 ? filas : [['-', '-', '-', '-', 'Sin servicios registrados', '$0.00']],
    theme: 'striped',
    headStyles: { fillColor: [30, 41, 59], fontSize: 8.5 },
    bodyStyles: { fontSize: 8 },
    columnStyles: { 5: { halign: 'right' } },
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
  const listaRefacciones = parseRefacciones(servicio.refacciones);
  const kmMostrar = Number(servicio.kilometraje_ingreso) || Number(vehiculo.kilometraje) || 0;

  let filasTabla = '';
  if (listaRefacciones.length > 0) {
    listaRefacciones.forEach(item => {
      filasTabla += `<tr><td>🔧 Refacción: ${escapeHtml(item.descripcion)}</td><td style="text-align: right;">$${Number(item.precio).toFixed(2)}</td></tr>`;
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
        <h1>⚙️ TU TALLER MECANICO ⚙️</h1>
        <p>${servicio.estado === 'Cotización' ? 'COTIZACION DE SERVICIO AUTOMOTRIZ' : 'SERVICIO MECANICO AUTOMOTRIZ'}</p>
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
        <p><strong>Estado Actual:</strong> <strong>${escapeHtml(servicio.estado)}</strong> | <strong>Atendido por:</strong> ${atendidoPor}</p>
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
        <p>Gracias por su confianza. Tu Taller Mecánico — ${DOMINIO_TALLER}</p>
      </div>
      <script>window.onload = function() { window.print(); };</script>
    </body>
    </html>
  `;
  ventanaImpresion.document.write(contenidoHTML);
  ventanaImpresion.document.close();
}

// =========================================================================
// MÓDULO DE REPORTES FINANCIEROS Y EXPORTACIÓN PDF / EXCEL (ADMIN)
// =========================================================================
function aplicarRangoReporte(tipo) {
  const hoy = new Date();
  const fmt = (d) => d.toISOString().split('T')[0];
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

  setValorElemento('rep-desde', desde);
  setValorElemento('rep-hasta', hasta);
  cargarReporteFinanciero();
}

async function cargarReporteFinanciero() {
  const desde = getValorElemento('rep-desde');
  const hasta = getValorElemento('rep-hasta');
  const estado = getValorElemento('rep-estado', 'todos');

  const kpisEl = document.getElementById('rep-kpis');
  if (kpisEl) kpisEl.innerHTML = '<p style="color: var(--text-muted);">Calculando estadísticas...</p>';

  const params = new URLSearchParams();
  if (desde) params.append('desde', desde);
  if (hasta) params.append('hasta', hasta);
  if (estado) params.append('estado', estado);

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

function renderizarReporteFinanciero(data) {
  const r = data.resumen || {};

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
      <div class="kpi-sub">${r.total_ingresos > 0 ? ((r.total_mano_obra / r.total_ingresos) * 100).toFixed(1) : 0}% del total</div>
    </div>
    <div class="kpi-card" style="border-top-color: #f59e0b;">
      <div class="kpi-label">Refacciones</div>
      <div class="kpi-value">${formatearMoneda(r.total_piezas)}</div>
      <div class="kpi-sub">${r.total_ingresos > 0 ? ((r.total_piezas / r.total_ingresos) * 100).toFixed(1) : 0}% del total</div>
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

  // 2. Por Estado
  const estadosHtml = (data.por_estado || []).map(e => `
    <tr>
      <td><span class="badge badge-${normalizarClaseEstado(e.estado)}">${escapeHtml(e.estado)}</span></td>
      <td>${e.cantidad}</td>
      <td style="text-align: right;"><strong>${formatearMoneda(e.total)}</strong></td>
    </tr>
  `).join('');
  document.getElementById('rep-por-estado').innerHTML = `
    <table class="data-table">
      <thead><tr><th>Estado</th><th>Cant.</th><th style="text-align:right;">Monto</th></tr></thead>
      <tbody>${estadosHtml}</tbody>
    </table>
  `;

  // 3. Por Usuario
  const usuariosRows = (data.por_usuario || []).map(u => `
    <tr>
      <td>👤 ${escapeHtml(u.usuario)}</td>
      <td>${u.ordenes}</td>
      <td style="text-align: right;"><strong>${formatearMoneda(u.total)}</strong></td>
    </tr>
  `).join('');
  document.getElementById('rep-por-usuario').innerHTML = usuariosRows
    ? `<table class="data-table"><thead><tr><th>Usuario</th><th>Órdenes</th><th style="text-align:right;">Total</th></tr></thead><tbody>${usuariosRows}</tbody></table>`
    : '<p style="color: var(--text-muted); font-size: 0.85rem;">Sin órdenes en este periodo.</p>';

  // 4. Top Refacciones
  const refRows = (data.top_refacciones || []).map((rf, idx) => `
    <tr>
      <td>${idx + 1}. ${escapeHtml(rf.descripcion)}</td>
      <td>${rf.cantidad}</td>
      <td style="text-align: right;"><strong>${formatearMoneda(rf.total)}</strong></td>
    </tr>
  `).join('');
  document.getElementById('rep-top-refacciones').innerHTML = refRows
    ? `<table class="data-table"><thead><tr><th>Refacción</th><th>Veces Vendida</th><th style="text-align:right;">Importe Acumulado</th></tr></thead><tbody>${refRows}</tbody></table>`
    : '<p style="color: var(--text-muted); font-size: 0.85rem;">No hay refacciones desglosadas en este periodo.</p>';

  // 5. Detalle de Órdenes
  const ordenRows = (data.ordenes || []).map(o => `
    <tr>
      <td>${escapeHtml(o.fecha)}</td>
      <td>#${Number(o.servicio_id)}</td>
      <td><span class="badge badge-${normalizarClaseEstado(o.estado)}">${escapeHtml(o.estado)}</span></td>
      <td>${escapeHtml(o.cliente_nombre)}</td>
      <td>${escapeHtml(o.vehiculo)} <small class="plate-pill">${escapeHtml(o.placas)}</small></td>
      <td style="text-align:right;">${formatearMoneda(o.costo_piezas)}</td>
      <td style="text-align:right;">${formatearMoneda(o.costo_mano_obra)}</td>
      <td style="text-align:right;"><strong>${formatearMoneda(o.total)}</strong></td>
      <td><button type="button" class="btn btn-secondary btn-sm" onclick="irDirectoAHistorialVehiculo(${Number(o.cliente_id)}, ${Number(o.vehiculo_id)})">Abrir</button></td>
    </tr>
  `).join('');

  document.getElementById('rep-tabla-ordenes').innerHTML = ordenRows
    ? `<table class="data-table">
         <thead><tr><th>Fecha</th><th>Folio</th><th>Estado</th><th>Cliente</th><th>Vehículo</th><th style="text-align:right;">Piezas</th><th style="text-align:right;">M. Obra</th><th style="text-align:right;">Total</th><th></th></tr></thead>
         <tbody>${ordenRows}</tbody>
       </table>`
    : '<p style="color: var(--text-muted); font-size: 0.85rem;">No se encontraron órdenes para los filtros seleccionados.</p>';
}

function descargarReporteFinancieroPDF() {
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
  const f = reporteActualGlobal.filtros;

  doc.setFillColor(255, 69, 0);
  doc.rect(0, 0, 280, 4, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(255, 69, 0);
  doc.text('REPORTE FINANCIERO Y OPERATIVO — TU TALLER MECANICO', 14, 15);

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text(`Periodo: ${f.desde || 'Inicio'} a ${f.hasta || 'Hoy'}  |  Estado: ${f.estado || 'Todos'}  |  ${DOMINIO_TALLER}`, 14, 21);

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
    String(o.diagnostico || '').slice(0, 45),
    formatearMoneda(o.costo_piezas),
    formatearMoneda(o.costo_mano_obra),
    formatearMoneda(o.total)
  ]);

  doc.autoTable({
    startY: doc.lastAutoTable.finalY + 8,
    head: [['Fecha', 'Folio', 'Estado', 'Cliente', 'Vehiculo', 'Motivo', 'Piezas', 'M. Obra', 'Total']],
    body: filas.length > 0 ? filas : [['-', '-', '-', '-', '-', 'Sin datos', '$0.00', '$0.00', '$0.00']],
    theme: 'striped',
    headStyles: { fillColor: [30, 41, 59], fontSize: 8 },
    bodyStyles: { fontSize: 7.5 },
    columnStyles: { 6: { halign: 'right' }, 7: { halign: 'right' }, 8: { halign: 'right', fontStyle: 'bold' } },
    margin: { left: 14, right: 14 }
  });

  doc.save(`Reporte_Taller_${f.desde || 'todo'}_a_${f.hasta || 'hoy'}.pdf`);
}

function exportarReporteCSV() {
  if (!reporteActualGlobal || !Array.isArray(reporteActualGlobal.ordenes)) {
    alert('Primero genera un reporte.');
    return;
  }

  const escaparCSV = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
  const encabezados = ['Fecha', 'Folio', 'Estado', 'Cliente', 'Telefono', 'Vehiculo', 'Placas', 'Diagnostico', 'Piezas', 'Mano de Obra', 'Total', 'Registrado Por'];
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
      o.diagnostico,
      o.costo_piezas.toFixed(2),
      o.costo_mano_obra.toFixed(2),
      o.total.toFixed(2),
      o.creado_por
    ].map(escaparCSV).join(','));
  });

  const blob = new Blob(['\uFEFF' + lineas.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  const f = reporteActualGlobal.filtros || {};
  link.download = `Reporte_Taller_${f.desde || 'todo'}_a_${f.hasta || 'hoy'}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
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
  const estadoSubidaEl = document.getElementById('evi-estado-subida');
  if (estadoSubidaEl) estadoSubidaEl.innerText = '';

  const vehIdEfectivo = servicio ? servicio.vehiculo_id : vehiculoId;
  const vehiculoObj = (clienteDataGlobal?.vehiculos || []).find(v => Number(v.id) === Number(vehIdEfectivo));

  if (servicio) {
    document.getElementById('modal-srv-titulo').innerText = 'Editar Orden de Servicio / Cotización';
    setValorElemento('srv-id', servicio.id);
    setValorElemento('srv-vehiculo-id', servicio.vehiculo_id);
    setValorElemento('srv-fecha', servicio.fecha || new Date().toISOString().split('T')[0]);
    setValorElemento('srv-km-ingreso', Number(servicio.kilometraje_ingreso) || (vehiculoObj ? Number(vehiculoObj.kilometraje) || '' : ''));
    setValorElemento('srv-diagnostico', servicio.diagnostico || '');
    setValorElemento('srv-trabajo', servicio.trabajo_realizado || '');
    setValorElemento('srv-costo-obra', servicio.costo_mano_obra || 0);
    setValorElemento('srv-estado', servicio.estado || 'Pendiente');
    setValorElemento('srv-proximo-fecha', servicio.proximo_servicio_fecha || '');
    setValorElemento('srv-proximo-km', servicio.proximo_servicio_km || '');
    setValorElemento('srv-proximo-motivo', servicio.proximo_motivo || '');

    refaccionesTemporales = parseRefacciones(servicio.refacciones);
    evidenciasTemporales = parseEvidencias(servicio.evidencias);
  } else {
    document.getElementById('modal-srv-titulo').innerText = 'Nueva Orden de Servicio / Cotización';
    setValorElemento('srv-id', '');
    setValorElemento('srv-vehiculo-id', vehiculoId);
    setValorElemento('srv-fecha', new Date().toISOString().split('T')[0]);
    setValorElemento('srv-km-ingreso', vehiculoObj && Number(vehiculoObj.kilometraje) > 0 ? Number(vehiculoObj.kilometraje) : '');
    setValorElemento('srv-costo-obra', 0);
    setValorElemento('srv-estado', 'Pendiente');
    setValorElemento('srv-proximo-fecha', '');
    setValorElemento('srv-proximo-km', '');
    setValorElemento('srv-proximo-motivo', '');
  }

  renderizarRefaccionesFormulario();
  renderizarEvidenciasFormulario();
  document.getElementById('modal-servicio').classList.remove('hidden');
}

function cerrarModales() {
  document.getElementById('modal-cliente').classList.add('hidden');
  document.getElementById('modal-vehiculo').classList.add('hidden');
  document.getElementById('modal-servicio').classList.add('hidden');
  document.getElementById('modal-usuarios').classList.add('hidden');
  cerrarLightbox();
}