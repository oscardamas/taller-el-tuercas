import { state, resetearEstadoSesion } from './state.js';
import { fetchSeguro } from './api.js';
import {
  getValorElemento,
  setValorElemento,
  leerJsonSeguro,
  escapeHtml
} from './utils.js';
import { cerrarModales, confirmarAccion, mostrarToast, limpiarToasts, aplicarTema } from './ui.js';
import { navegarA } from './navigation.js';
import { cargarAlertasMantenimiento, cargarPostServicio } from './alertas.js';
import {
  cargarConfiguracionPublica,
  cargarConfiguracionMiTaller,
  cargarEstadoInfraestructura
} from './branding.js';
import { cargarListaMecanicos } from './mecanicos.js';
import { cargarInventario } from './inventario.js';
import { cargarPaquetes } from './paquetes.js';
import { cargarPatioCompleto } from './patio.js';
import { cargarCitas } from './citas.js';
import { cargarPanelSuperAdmin } from './superadmin.js';
import { iniciarAsistenteOnboarding, limpiarLogoTemporalOnboarding } from './onboarding.js';

export function limpiarAvisoBloqueoLogin() {
  const box = document.getElementById('login-bloqueo-aviso');
  if (box) {
    box.classList.add('hidden');
    box.innerHTML = '';
  }
}

export function mostrarAvisoBloqueoLogin(info = {}) {
  const box = document.getElementById('login-bloqueo-aviso');
  if (!box) return;
  const esUsuarioBloq = info.codigo === 'USUARIO_BLOQUEADO';
  const tallerNombre = String(info.taller_nombre || '').trim();
  const motivo = String(info.motivo_bloqueo || '').trim();
  const titulo = esUsuarioBloq
    ? '🔒 Cuenta de Usuario Suspendida'
    : tallerNombre
      ? `🔒 Acceso Bloqueado — ${tallerNombre}`
      : '🔒 Acceso al Taller Bloqueado';
  const detalle = motivo
    ? `Motivo: ${motivo}`
    : String(info.error || 'El acceso de este taller ha sido suspendido por el administrador del sistema.');

  box.innerHTML = `
    <div class="login-bloqueo-titulo">${escapeHtml(titulo)}</div>
    <div class="login-bloqueo-detalle">${escapeHtml(detalle)}</div>
  `;
  box.classList.remove('hidden');
}

export function cambiarModoLogin(modo) {
  limpiarAvisoBloqueoLogin();
  const esSuper = modo === 'superadmin';
  state.loginModo = esSuper ? 'superadmin' : 'taller';

  const btnTaller = document.getElementById('login-mode-taller');
  const btnSuper = document.getElementById('login-mode-superadmin');
  if (btnTaller) {
    btnTaller.classList.toggle('active', !esSuper);
    btnTaller.setAttribute('aria-selected', !esSuper ? 'true' : 'false');
  }
  if (btnSuper) {
    btnSuper.classList.toggle('active', esSuper);
    btnSuper.setAttribute('aria-selected', esSuper ? 'true' : 'false');
  }

  const pill = document.getElementById('login-pill-label');
  const titulo = document.getElementById('login-taller-titulo');
  const sub = document.getElementById('login-taller-subtitulo');
  const btnSubmit = document.getElementById('btn-login-submit');
  const userInput = document.getElementById('login-user');

  if (pill) {
    pill.textContent = esSuper ? 'Administración y mantenimiento del Sistema' : 'Acceso a Taller';
    pill.classList.toggle('login-pill-superadmin', esSuper);
  }
  if (titulo) {
    titulo.textContent = esSuper ? 'Administración y mantenimiento del Sistema' : 'Iniciar Sesión';
  }
  if (sub) {
    sub.textContent = esSuper
      ? 'Gestión y mantenimiento de talleres.'
      : 'Ingresa tus credenciales para acceder automáticamente a tu taller';
  }
  if (btnSubmit) {
    btnSubmit.textContent = esSuper ? 'Acceder a Administración y mantenimiento' : 'Acceder a Mi Taller';
  }
  document.getElementById('login-suscripcion-cta')?.classList.toggle('hidden', esSuper);
  if (userInput) {
    userInput.placeholder = esSuper ? 'Usuario superadmin' : 'Usuario de tu taller';
    userInput.focus();
  }
}

function aplicarVisibilidadRol(rol) {
  const esAdmin = rol === 'admin';
  const idsAdmin = [
    'btn-admin-usuarios',
    'btn-admin-config',
    'tile-admin-usuarios',
    'tile-admin-config',
    'tile-reportes',
    'nav-reportes',
    'nav-auditoria',
    'sidebar-admin-group'
  ];
  idsAdmin.forEach((id) => {
    document.getElementById(id)?.classList.toggle('hidden', !esAdmin);
  });

  const userNameEl = document.getElementById('sidebar-user-name');
  const userRoleEl = document.getElementById('sidebar-user-role');
  const userAvatarEl = document.getElementById('sidebar-user-avatar');
  const nombreMostrar = state.usuarioActual || (esAdmin ? 'admin' : 'usuario');
  if (userNameEl) userNameEl.textContent = nombreMostrar;
  if (userRoleEl) userRoleEl.textContent = esAdmin ? 'Administrador' : 'Operador';
  if (userAvatarEl) userAvatarEl.textContent = nombreMostrar.slice(0, 1).toUpperCase();
}

function finalizarArranqueVisual() {
  document.documentElement.classList.remove('auth-checking', 'auth-guest');
}

export async function entrarAlTallerOperativo() {
  limpiarAvisoBloqueoLogin();
  const loginOverlay = document.getElementById('login-overlay');
  const mainContainer = document.getElementById('main-container');
  const saContainer = document.getElementById('superadmin-container');
  const onbOverlay = document.getElementById('onboarding-overlay');

  try {
    aplicarVisibilidadRol(state.rolUsuario);
    await cargarConfiguracionMiTaller();
  } finally {
    loginOverlay?.classList.add('hidden');
    saContainer?.classList.add('hidden');
    onbOverlay?.classList.add('hidden');
    if (mainContainer) mainContainer.style.display = 'block';
    finalizarArranqueVisual();
  }

  navegarA('vista-menu');
  cargarAlertasMantenimiento();
  cargarPostServicio();
  cargarEstadoInfraestructura();
  cargarListaMecanicos();
  cargarInventario(false);
  cargarPaquetes(false);
  cargarPatioCompleto();
  cargarCitas(false);
}

function limpiarFormularioLogin() {
  const form = document.getElementById('form-login');
  const userEl = document.getElementById('login-user');
  const passEl = document.getElementById('login-pass');
  if (form) form.reset();
  if (userEl) {
    userEl.value = '';
    userEl.setAttribute('autocomplete', 'off');
  }
  if (passEl) {
    passEl.type = 'password';
    passEl.value = '';
    passEl.setAttribute('autocomplete', 'new-password');
    passEl.readOnly = true;
  }
  const toggleBtn = document.getElementById('btn-toggle-login-pass');
  if (toggleBtn) {
    toggleBtn.setAttribute('aria-pressed', 'false');
    toggleBtn.title = 'Mostrar contraseña';
    toggleBtn.classList.remove('active');
  }
  // Barrido diferido para anular cualquier autocompletado tardío del gestor del navegador en PCs compartidas
  setTimeout(() => {
    const overlayVisible = !document.getElementById('login-overlay')?.classList.contains('hidden');
    if (!overlayVisible) return;
    if (userEl && document.activeElement !== userEl) userEl.value = '';
    if (passEl && document.activeElement !== passEl) {
      passEl.value = '';
      passEl.readOnly = true;
    }
  }, 150);
}

export function desbloquearCampoLogin(inputEl) {
  if (inputEl && inputEl.readOnly) {
    inputEl.readOnly = false;
  }
}

export async function verificarSesionActiva() {
  const loginOverlay = document.getElementById('login-overlay');
  const mainContainer = document.getElementById('main-container');
  const saContainer = document.getElementById('superadmin-container');
  const onbOverlay = document.getElementById('onboarding-overlay');

  if (!state.token) {
    loginOverlay?.classList.remove('hidden');
    saContainer?.classList.add('hidden');
    onbOverlay?.classList.add('hidden');
    if (mainContainer) mainContainer.style.display = 'none';
    limpiarFormularioLogin();
    finalizarArranqueVisual();
    return;
  }

  // Sincroniza rol, vigencia y estado de taller/onboarding real desde la BD con timeout seguro
  let perfilValidado = false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    const res = await fetch('/api/auth/me', {
      headers: { Authorization: `Bearer ${state.token}` },
      signal: controller.signal
    });
    if (res.status === 401 || res.status === 403) {
      const errData = await leerJsonSeguro(res);
      const esBloqueo =
        errData?.codigo === 'TALLER_BLOQUEADO' ||
        errData?.codigo === 'USUARIO_BLOQUEADO' ||
        errData?.codigo === 'TALLER_INEXISTENTE';
      if (esBloqueo) {
        cerrarSesion({ avisoBloqueo: errData });
      } else {
        cerrarSesion();
        if (errData?.error) mostrarToast(errData.error, 'warning', 4500);
      }
      return;
    }
    if (res.ok) {
      const perfil = await leerJsonSeguro(res);
      if (perfil && perfil.rol) {
        state.rolUsuario = perfil.rol;
        state.usuarioActual = perfil.username || '';
        state.tallerIdActual = perfil.taller_id ?? null;
        state.tallerNombreActual = perfil.taller_nombre || '';
        state.onboardingCompletado = perfil.onboarding_completado !== false;
        localStorage.setItem('taller_rol', state.rolUsuario);
        if (state.tallerIdActual) {
          localStorage.setItem('taller_last_id', String(state.tallerIdActual));
        } else {
          localStorage.removeItem('taller_last_id');
        }
        perfilValidado = true;
      }
    }
  } catch (e) {
    // Error de red o timeout
  } finally {
    clearTimeout(timer);
  }

  // Si /api/auth/me devolvió 500 o falló la red sin perfil válido, no omitir onboarding ni abrir dashboard vacío
  if (!perfilValidado) {
    loginOverlay?.classList.remove('hidden');
    saContainer?.classList.add('hidden');
    onbOverlay?.classList.add('hidden');
    if (mainContainer) mainContainer.style.display = 'none';
    finalizarArranqueVisual();
    mostrarToast('No se pudo validar tu sesión con el servidor. Verifica tu conexión e inicia sesión o recarga.', 'error', 5500);
    return;
  }

  if (state.rolUsuario === 'superadmin') {
    loginOverlay?.classList.add('hidden');
    onbOverlay?.classList.add('hidden');
    if (mainContainer) mainContainer.style.display = 'none';
    saContainer?.classList.remove('hidden');
    finalizarArranqueVisual();
    cargarPanelSuperAdmin();
    return;
  }

  if (!state.onboardingCompletado) {
    loginOverlay?.classList.add('hidden');
    saContainer?.classList.add('hidden');
    if (mainContainer) mainContainer.style.display = 'none';
    finalizarArranqueVisual();
    iniciarAsistenteOnboarding();
    return;
  }

  await entrarAlTallerOperativo();
}

export async function iniciarSesion(e) {
  e.preventDefault();
  limpiarAvisoBloqueoLogin();
  limpiarToasts();
  const username = getValorElemento('login-user').trim();
  const password = getValorElemento('login-pass');
  const btn = document.querySelector('#form-login button[type="submit"]');
  if (btn) btn.disabled = true;

  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password, modo: state.loginModo || 'taller' })
    });
    const data = await leerJsonSeguro(res);

    if (res.ok) {
      limpiarAvisoBloqueoLogin();
      limpiarToasts();
      state.token = data.token;
      state.rolUsuario = data.rol;
      state.usuarioActual = data.username || username;
      state.tallerIdActual = data.taller_id ?? null;
      state.tallerNombreActual = data.taller_nombre || '';
      state.onboardingCompletado = data.onboarding_completado !== false;
      localStorage.setItem('taller_token', state.token);
      localStorage.setItem('taller_rol', state.rolUsuario);
      if (state.tallerIdActual) {
        localStorage.setItem('taller_last_id', String(state.tallerIdActual));
      } else {
        localStorage.removeItem('taller_last_id');
      }
      document.getElementById('form-login')?.reset();
      await verificarSesionActiva();
      const destinoMsg =
        data.rol === 'superadmin'
          ? 'Bienvenido al Panel de Administración del Sistema.'
          : `Bienvenido a ${data.taller_nombre || 'tu taller'}, ${state.usuarioActual}.`;
      mostrarToast(destinoMsg, 'success', 3000);
    } else if (
      data.codigo === 'TALLER_BLOQUEADO' ||
      data.codigo === 'USUARIO_BLOQUEADO' ||
      data.codigo === 'TALLER_INEXISTENTE'
    ) {
      // El aviso del motivo de bloqueo se muestra EXCLUSIVAMENTE en la pantalla de login para este usuario
      mostrarAvisoBloqueoLogin(data);
    } else {
      mostrarToast(data.error || 'Error al iniciar sesión.', 'error', 4500);
    }
  } catch (error) {
    console.error('Error en login:', error);
    mostrarToast('No se pudo conectar con el servidor.', 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

export function cerrarSesion(opciones = {}) {
  const opts = opciones && typeof opciones === 'object' && !(opciones instanceof Event) ? opciones : {};
  limpiarLogoTemporalOnboarding();
  cerrarModales({ cancelado: true });
  limpiarToasts();
  limpiarAvisoBloqueoLogin();
  resetearEstadoSesion();
  // Limpiar contenedores sensibles del DOM para evitar fugas entre talleres/usuarios
  [
    'resultados-busqueda',
    'rep-kpis',
    'rep-composicion-bar',
    'rep-grafica-tendencia',
    'rep-por-estado',
    'rep-por-metodo-pago',
    'rep-top-refacciones',
    'rep-por-mecanico',
    'rep-por-usuario',
    'rep-tabla-ordenes',
    'gastos-tabla-contenedor',
    'citas-lista-contenedor',
    'auditoria-tabla-contenedor',
    'sa-talleres-contenedor',
    'sa-auditoria-contenedor',
    'sa-lista-usuarios-taller',
    'sa-kpis',
    'exp-datos',
    'exp-vehiculos',
    'veh-hist-servicios',
    'kanban-col-Cotizacion',
    'kanban-col-En-Proceso',
    'kanban-col-Completado',
    'contenedor-estado-servicios',
    'inv-tabla-contenedor',
    'paquetes-grid-contenedor',
    'contenedor-alertas',
    'contenedor-postservicio',
    'flotillas-lista-contenedor'
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = '';
  });
  ['topbar-quick-search', 'input-buscar-telefono', 'patio-buscar', 'cita-filtro-buscar', 'gasto-filtro-buscar'].forEach(
    (id) => setValorElemento(id, '')
  );
  document.getElementById('superadmin-container')?.classList.add('hidden');
  document.getElementById('onboarding-overlay')?.classList.add('hidden');
  document.getElementById('login-overlay')?.classList.remove('hidden');
  const mainContainer = document.getElementById('main-container');
  if (mainContainer) mainContainer.style.display = 'none';
  limpiarFormularioLogin();
  cambiarModoLogin('taller');
  limpiarFormularioLogin();
  aplicarTema(localStorage.getItem('taller_tema') || 'slate', false);
  finalizarArranqueVisual();
  cargarConfiguracionPublica();
  if (opts.avisoBloqueo) {
    mostrarAvisoBloqueoLogin(opts.avisoBloqueo);
  }
}

export async function abrirModalUsuarios() {
  await cargarUsuarios();
  document.getElementById('modal-usuarios')?.classList.remove('hidden');
}

export function abrirModalCambiarPassword() {
  document.getElementById('form-cambiar-password')?.reset();
  document.getElementById('modal-cambiar-password')?.classList.remove('hidden');
  setTimeout(() => document.getElementById('pass-actual')?.focus(), 50);
}

// Modal dedicado con input type="password" (reemplaza prompt() en texto plano)
export function abrirModalResetPassword(id, username) {
  document.getElementById('form-reset-password')?.reset();
  setValorElemento('reset-pass-user-id', Number(id));
  const labelEl = document.getElementById('reset-pass-username-label');
  if (labelEl) labelEl.textContent = username || `#${id}`;
  document.getElementById('modal-reset-password')?.classList.remove('hidden');
  setTimeout(() => document.getElementById('reset-pass-nueva')?.focus(), 50);
}

export async function confirmarResetPasswordUsuario(e) {
  e.preventDefault();
  const id = parseInt(getValorElemento('reset-pass-user-id'), 10);
  const nueva = getValorElemento('reset-pass-nueva');
  const confirmar = getValorElemento('reset-pass-confirmar');
  const btn = document.getElementById('btn-guardar-reset-pass');

  if (Number.isNaN(id)) return;
  if (nueva.length < 6 || nueva.length > 100) {
    mostrarToast('La contraseña debe tener entre 6 y 100 caracteres.', 'warning');
    return;
  }
  if (nueva !== confirmar) {
    mostrarToast('La confirmación de contraseña no coincide.', 'warning');
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.innerText = 'Guardando...';
  }

  try {
    const res = await fetchSeguro(`/api/usuarios/${id}/password`, {
      method: 'PUT',
      body: JSON.stringify({ password_nueva: nueva })
    });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      if (data.token) {
        state.token = data.token;
        localStorage.setItem('taller_token', state.token);
      }
      document.getElementById('form-reset-password')?.reset();
      document.getElementById('modal-reset-password')?.classList.add('hidden');
      mostrarToast(data.message || 'Contraseña restablecida correctamente.', 'success');
    } else {
      mostrarToast(data.error || 'No se pudo restablecer la contraseña.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error(err);
      mostrarToast('Error de conexión al restablecer la contraseña.', 'error');
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerText = 'Restablecer Contraseña';
    }
  }
}

export async function cambiarPasswordPropia(e) {
  e.preventDefault();
  const passwordActual = getValorElemento('pass-actual');
  const passwordNueva = getValorElemento('pass-nueva');
  const passwordConfirmar = getValorElemento('pass-confirmar');
  const btnGuardar = document.getElementById('btn-guardar-password');

  if (passwordNueva.length < 6) {
    mostrarToast('La nueva contraseña debe tener al menos 6 caracteres.', 'warning');
    return;
  }
  if (passwordNueva !== passwordConfirmar) {
    mostrarToast('La confirmación de la nueva contraseña no coincide.', 'warning');
    return;
  }
  if (passwordActual === passwordNueva) {
    mostrarToast('La nueva contraseña debe ser diferente a la actual.', 'warning');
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
      if (data.token) {
        state.token = data.token;
        localStorage.setItem('taller_token', state.token);
      }
      document.getElementById('form-cambiar-password')?.reset();
      cerrarModales();
      mostrarToast(data.message || 'Contraseña actualizada correctamente.', 'success');
    } else {
      mostrarToast(data.error || 'No se pudo actualizar la contraseña.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error cambiando contraseña:', err);
      mostrarToast('Error de conexión al cambiar la contraseña.', 'error');
    }
  } finally {
    if (btnGuardar) {
      btnGuardar.disabled = false;
      btnGuardar.innerText = 'Guardar Contraseña';
    }
  }
}

export async function cargarUsuarios() {
  const contenedor = document.getElementById('lista-usuarios');
  if (!contenedor) return;
  contenedor.innerHTML = '<p style="color: var(--text-muted);">Cargando usuarios...</p>';
  try {
    const res = await fetchSeguro('/api/usuarios');
    const usuarios = await leerJsonSeguro(res);
    const lista = Array.isArray(usuarios) ? usuarios : [];
    const adminsActivos = lista.filter((u) => u.rol === 'admin' && Number(u.activo) !== 0).length;
    const usuarioActualLower = String(state.usuarioActual || '').trim().toLowerCase();

    contenedor.innerHTML = lista
      .map((u) => {
        const esTuUsuario =
          Boolean(u.es_tu_usuario) ||
          (usuarioActualLower !== '' && String(u.username || '').trim().toLowerCase() === usuarioActualLower);
        const esPrincipal = Number(u.es_principal) === 1;
        const esUnicoAdmin = u.rol === 'admin' && Number(u.activo) !== 0 && adminsActivos <= 1;
        const protegido = esTuUsuario || esPrincipal || esUnicoAdmin;

        let etiquetaProteccion = '';
        let tituloProteccion = '';
        if (esTuUsuario) {
          etiquetaProteccion = '🔒 Tu sesión';
          tituloProteccion = 'No puedes eliminar tu propio usuario mientras tienes la sesión activa';
        } else if (esPrincipal) {
          etiquetaProteccion = '🔒 Admin principal';
          tituloProteccion = 'El administrador principal del taller no se puede eliminar';
        } else if (esUnicoAdmin) {
          etiquetaProteccion = '🔒 Único admin';
          tituloProteccion = 'No puedes eliminar al único administrador activo del taller';
        }

        const rolTexto = u.rol === 'admin' ? 'Administrador' : 'Asistente';
        const tagPrincipal = esPrincipal
          ? ' <span class="badge badge-En-Proceso" style="font-size: 0.7rem;">Principal</span>'
          : '';
        const tagTu = esTuUsuario
          ? ' <span class="badge badge-Completado" style="font-size: 0.7rem;">Tú</span>'
          : '';

        const btnClave = esTuUsuario
          ? '<button type="button" class="btn btn-secondary btn-sm js-btn-mi-pass" title="Cambiar tu contraseña actual">🔑 Mi clave</button>'
          : !esPrincipal
            ? `<button type="button" class="btn btn-secondary btn-sm js-btn-reset-pass" data-user-id="${Number(u.id)}" data-username="${escapeHtml(u.username)}">🔑 Clave</button>`
            : '';

        const accionEliminar = protegido
          ? `<span class="badge" style="background: var(--bg-subtle); color: var(--text-muted); border: 1px solid var(--border-color); font-size: 0.75rem; font-weight: 600;" title="${escapeHtml(tituloProteccion)}">${etiquetaProteccion}</span>`
          : `<button type="button" class="ref-item-btn-del js-btn-del-user" data-user-id="${Number(u.id)}" data-username="${escapeHtml(u.username)}">Borrar</button>`;

        return `
        <div class="result-item" style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; cursor: default;">
          <span>👤 <strong>${escapeHtml(u.username)}</strong> <small style="color: var(--text-muted);">(${rolTexto})</small>${tagPrincipal}${tagTu}</span>
          <div style="display:flex; align-items:center; gap:8px;">
            ${btnClave}
            ${accionEliminar}
          </div>
        </div>
      `;
      })
      .join('');
  } catch (e) {
    contenedor.innerHTML = '<p style="color: #ef4444;">Error al cargar la lista.</p>';
  }
}

export async function crearUsuario(e) {
  e.preventDefault();
  const user = getValorElemento('nuevo-user').trim();
  const pass = getValorElemento('nuevo-pass');
  const rol = getValorElemento('nuevo-rol', 'empleado');
  const btn = document.querySelector('#form-nuevo-usuario button[type="submit"]');
  if (btn) btn.disabled = true;

  try {
    const res = await fetchSeguro('/api/usuarios', {
      method: 'POST',
      body: JSON.stringify({ username: user, password: pass, rol })
    });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      document.getElementById('form-nuevo-usuario')?.reset();
      mostrarToast(data.message || 'Usuario creado.', 'success');
      cargarUsuarios();
      cargarListaMecanicos();
    } else {
      mostrarToast(data.error || 'Error al crear usuario.', 'error');
    }
  } catch (err) {
    console.error(err);
  } finally {
    if (btn) btn.disabled = false;
  }
}

export async function eliminarUsuario(id, username = '') {
  const confirmado = await confirmarAccion({
    titulo: 'Eliminar usuario',
    mensaje: `¿Seguro que deseas eliminar al usuario "${username || '#' + id}"? Sus sesiones activas se cerrarán de inmediato.`,
    textoConfirmar: 'Sí, eliminar',
    peligroso: true
  });
  if (!confirmado) return;

  try {
    const res = await fetchSeguro(`/api/usuarios/${Number(id)}`, { method: 'DELETE' });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      mostrarToast(data.message || 'Usuario eliminado.', 'success');
      cargarUsuarios();
      cargarListaMecanicos();
    } else {
      mostrarToast(data.error || 'No se pudo eliminar el usuario.', 'error');
    }
  } catch (e) {
    console.error(e);
  }
}
