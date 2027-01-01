import { state } from './state.js';
import { fetchSeguro } from './api.js';
import {
  obtenerFechaLocalISO,
  getValorElemento,
  setValorElemento,
  leerJsonSeguro,
  escapeHtml,
  debounce
} from './utils.js';
import { cerrarModales, confirmarAccion, mostrarToast, renderizarBarraPaginacion } from './ui.js';

let saTalleresGlobal = [];
let saSuscripcionesGlobal = [];
let saConektaMeta = null;
let saTallerUsuariosActual = null;
let saUsuariosListaActual = [];
let saTabActual = 'talleres';
let saAuditPagina = 1;
let saAuditReqSeq = 0;
// Caché efímero en memoria solo mientras el modal está abierto (nunca en atributos DOM)
const saPasswordsReveladasCache = new Map();

export function limpiarCachePasswordsSa() {
  saPasswordsReveladasCache.clear();
}

function formatearFechaCorta(raw) {
  const txt = String(raw || '').trim();
  if (!txt) return '—';
  const dt = new Date(txt.includes('T') ? txt : txt.replace(' ', 'T') + 'Z');
  if (Number.isNaN(dt.getTime())) return txt;
  return dt.toLocaleString('es-MX', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export async function cargarPanelSuperAdmin() {
  const userLabel = document.getElementById('sa-header-username');
  if (userLabel) userLabel.textContent = state.usuarioActual || 'superadmin';

  const cont = document.getElementById('sa-talleres-contenedor');
  if (cont) {
    cont.innerHTML = '<p style="color: var(--text-muted); padding: 12px 0;">Cargando talleres del sistema...</p>';
  }

  try {
    const res = await fetchSeguro('/api/superadmin/resumen');
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      mostrarToast(data.error || 'No se pudo cargar el panel de talleres.', 'error');
      return;
    }

    saTalleresGlobal = Array.isArray(data.talleres) ? data.talleres : [];
    renderizarKpisSuperAdmin(data.kpis || {});
    renderizarTablaTalleres();
    poblarFiltroTalleresAuditoriaSa();
    if (saTabActual === 'suscripciones') {
      cargarSuscripcionesSuperAdmin();
    } else if (saTabActual === 'auditoria') {
      cargarAuditoriaSuperAdmin();
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error cargando superadmin:', err);
      if (cont) {
        cont.innerHTML = '<p style="color: var(--kpi-red); padding: 12px 0;">Error al cargar la información del sistema.</p>';
      }
    }
  }
}

function renderizarKpisSuperAdmin(k) {
  const el = document.getElementById('sa-kpis');
  if (!el) return;
  el.innerHTML = `
    <div class="kpi-card" style="border-top-color: #3b82f6;">
      <div class="kpi-label">Talleres Registrados</div>
      <div class="kpi-value">${Number(k.total_talleres) || 0}</div>
      <div class="kpi-sub">Instancias aisladas</div>
    </div>
    <div class="kpi-card" style="border-top-color: #10b981;">
      <div class="kpi-label">Talleres Activos</div>
      <div class="kpi-value" style="color: var(--kpi-green);">${Number(k.talleres_activos) || 0}</div>
      <div class="kpi-sub">Con acceso habilitado</div>
    </div>
    <div class="kpi-card" style="border-top-color: #ef4444;">
      <div class="kpi-label">Talleres Bloqueados</div>
      <div class="kpi-value" style="color: var(--kpi-red);">${Number(k.talleres_bloqueados) || 0}</div>
      <div class="kpi-sub">Acceso suspendido</div>
    </div>
    <div class="kpi-card" style="border-top-color: #8b5cf6;">
      <div class="kpi-label">Usuarios Totales</div>
      <div class="kpi-value">${Number(k.total_usuarios) || 0}</div>
      <div class="kpi-sub">Admins y asistentes</div>
    </div>
    <div class="kpi-card" style="border-top-color: #06b6d4;">
      <div class="kpi-label">Suscripciones Pagadas</div>
      <div class="kpi-value" style="color: var(--kpi-blue);">${Number(k.suscripciones_pagadas) || 0}</div>
      <div class="kpi-sub">${Number(k.plan_mensual_count) || 0} mensual · ${Number(k.plan_anual_count) || 0} anual${Number(k.pagos_por_activar) > 0 ? ` · ${Number(k.pagos_por_activar)} por activar` : ''}</div>
    </div>
    <div class="kpi-card" style="border-top-color: #f59e0b;">
      <div class="kpi-label">Clientes Globales</div>
      <div class="kpi-value">${Number(k.total_clientes) || 0}</div>
      <div class="kpi-sub">${Number(k.total_ordenes) || 0} órdenes acumuladas</div>
    </div>
  `;
}

export function cambiarTabSuperAdmin(tab) {
  saTabActual = ['talleres', 'suscripciones', 'auditoria', 'ayuda'].includes(tab) ? tab : 'talleres';
  const esTall = saTabActual === 'talleres';
  const esSusc = saTabActual === 'suscripciones';
  const esAud = saTabActual === 'auditoria';
  const esAyuda = saTabActual === 'ayuda';

  const tabsMap = [
    ['sa-tab-btn-talleres', esTall],
    ['sa-tab-btn-suscripciones', esSusc],
    ['sa-tab-btn-auditoria', esAud],
    ['sa-tab-btn-ayuda', esAyuda]
  ];
  tabsMap.forEach(([id, active]) => {
    const btn = document.getElementById(id);
    if (btn) {
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }
  });

  document.getElementById('sa-panel-talleres')?.classList.toggle('hidden', !esTall);
  document.getElementById('sa-panel-suscripciones')?.classList.toggle('hidden', !esSusc);
  document.getElementById('sa-panel-auditoria')?.classList.toggle('hidden', !esAud);
  document.getElementById('sa-panel-ayuda')?.classList.toggle('hidden', !esAyuda);

  if (esSusc) {
    cargarSuscripcionesSuperAdmin();
  } else if (esAud) {
    cargarAuditoriaSuperAdmin();
  }
}

export function renderizarTablaTalleres() {
  const cont = document.getElementById('sa-talleres-contenedor');
  if (!cont) return;

  const estado = getValorElemento('sa-filtro-estado', 'todos');
  const q = getValorElemento('sa-filtro-buscar').trim().toLowerCase();

  const filtrados = saTalleresGlobal.filter((t) => {
    if (estado === 'activos' && !t.activo) return false;
    if (estado === 'bloqueados' && t.activo) return false;
    if (q) {
      const texto = `${t.id || ''} ${t.nombre || ''} ${t.admin_principal || ''} ${t.titular_nombre || ''} ${t.titular_telefono || ''} ${t.titular_email || ''} ${t.plan_nombre || ''} ${t.conekta_order_id || ''} ${t.notas || ''} ${t.motivo_bloqueo || ''}`.toLowerCase();
      if (!texto.includes(q)) return false;
    }
    return true;
  });

  if (filtrados.length === 0) {
    cont.innerHTML =
      '<p style="color: var(--text-muted); padding: 14px 0;">No se encontraron talleres con los filtros seleccionados.</p>';
    return;
  }

  const filas = filtrados
    .map((t) => {
      const badgeEstado = t.activo
        ? '<span class="badge badge-Completado">● Activo</span>'
        : `<span class="badge badge-danger" title="${escapeHtml(t.motivo_bloqueo || 'Acceso bloqueado')}">🔒 Bloqueado</span>`;
      const badgeOnb = t.onboarding_completado
        ? '<span class="badge badge-En-Proceso">✔ Operando</span>'
        : '<span class="badge badge-warning">⚙️ Pendiente Asistente</span>';

      const planCode = String(t.plan_codigo || 'manual').toLowerCase();
      const badgePlan =
        planCode === 'anual'
          ? '<span class="badge badge-Completado">💎 Plan Anual ($399/mes)</span>'
          : planCode === 'mensual'
            ? '<span class="badge badge-En-Proceso">💳 Plan Mensual ($549/mes)</span>'
            : planCode === 'prueba'
              ? '<span class="badge badge-warning">🧪 Prueba 7 Días</span>'
              : '<span class="badge" style="background: var(--bg-subtle); color: var(--text-muted); border: 1px solid var(--border);">Manual</span>';

      const titularInfo = [t.titular_nombre, t.titular_telefono, t.titular_email].filter(Boolean);

      return `
        <tr>
          <td class="nowrap-cell"><strong>#${Number(t.id)}</strong></td>
          <td>
            <div style="font-weight: 700; color: var(--text-strong);">${escapeHtml(t.nombre)}</div>
            ${titularInfo.length > 0 ? `<div style="font-size: 0.78rem; color: var(--text-main);">👤 ${escapeHtml(titularInfo.join(' · '))}</div>` : ''}
            ${t.notas ? `<div style="font-size: 0.76rem; color: var(--text-muted);">${escapeHtml(t.notas)}</div>` : ''}
            ${!t.activo && t.motivo_bloqueo ? `<div style="font-size: 0.78rem; color: var(--kpi-red);">Motivo: ${escapeHtml(t.motivo_bloqueo)}</div>` : ''}
          </td>
          <td class="nowrap-cell">
            <div>${badgePlan}</div>
            ${t.suscripcion_fin ? `<div style="font-size: 0.73rem; color: var(--text-muted); margin-top: 2px;">Vigencia: ${escapeHtml(t.suscripcion_fin)}</div>` : ''}
            ${t.conekta_order_id ? `<div style="font-size: 0.71rem; color: var(--text-muted);">Conekta: <code>${escapeHtml(t.conekta_order_id)}</code></div>` : ''}
          </td>
          <td class="nowrap-cell">${badgeEstado}</td>
          <td class="nowrap-cell">${badgeOnb}</td>
          <td class="nowrap-cell"><code>${escapeHtml(t.admin_principal || 'Sin admin')}</code></td>
          <td class="nowrap-cell" style="font-size: 0.82rem;">
            👥 <strong>${t.total_usuarios}</strong> · 👤 <strong>${t.total_clientes}</strong> · 🚗 <strong>${t.total_vehiculos}</strong> · 📋 <strong>${t.total_ordenes}</strong>
          </td>
          <td class="nowrap-cell" style="font-size: 0.8rem; color: var(--text-muted);">${escapeHtml(formatearFechaCorta(t.fecha_creacion))}</td>
          <td class="nowrap-cell">
            <div style="display: flex; gap: 6px; flex-wrap: wrap;">
              <button type="button" class="btn btn-sm" data-action="sa-usuarios-taller" data-taller-id="${Number(t.id)}">👥 Usuarios y Claves</button>
              <button type="button" class="btn btn-secondary btn-sm" data-action="sa-editar-taller" data-taller-id="${Number(t.id)}">✏️ Editar</button>
              ${
                t.activo
                  ? `<button type="button" class="btn btn-secondary btn-sm" style="color: var(--kpi-red);" data-action="sa-bloquear-taller" data-taller-id="${Number(t.id)}">🔒 Bloquear</button>`
                  : `<button type="button" class="btn btn-approve btn-sm" data-action="sa-desbloquear-taller" data-taller-id="${Number(t.id)}">🔓 Desbloquear</button>`
              }
              <button type="button" class="btn btn-danger btn-sm" data-action="sa-eliminar-taller" data-taller-id="${Number(t.id)}" aria-label="Eliminar taller ${escapeHtml(t.nombre)}" title="Eliminar taller">🗑️</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');

  cont.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>ID</th>
          <th>Taller y Titular</th>
          <th>Plan / Suscripción</th>
          <th>Acceso</th>
          <th>Configuración</th>
          <th>Admin Principal</th>
          <th>Datos Aislados</th>
          <th>Alta</th>
          <th>Acciones</th>
        </tr>
      </thead>
      <tbody>${filas}</tbody>
    </table>
  `;
}

// --- CREAR / EDITAR TALLER ---
export function abrirModalSaTaller(tallerId = null) {
  const form = document.getElementById('form-sa-taller');
  if (form) form.reset();

  const bloqAdminNuevo = document.getElementById('sa-taller-admin-inicial-box');
  const inpAdminUser = document.getElementById('sa-taller-admin-user');
  const inpAdminPass = document.getElementById('sa-taller-admin-pass');

  if (tallerId) {
    const t = saTalleresGlobal.find((x) => Number(x.id) === Number(tallerId));
    if (!t) return;
    document.getElementById('titulo-modal-sa-taller').textContent = `✏️ Editar Taller #${t.id}`;
    setValorElemento('sa-taller-id', t.id);
    setValorElemento('sa-taller-nombre', t.nombre);
    setValorElemento('sa-taller-notas', t.notas || '');
    setValorElemento('sa-taller-plan', t.plan_codigo || 'manual');
    setValorElemento('sa-taller-vigencia', t.suscripcion_fin || '');
    setValorElemento('sa-taller-titular-nombre', t.titular_nombre || '');
    setValorElemento('sa-taller-titular-tel', t.titular_telefono || '');
    setValorElemento('sa-taller-titular-email', t.titular_email || '');
    bloqAdminNuevo?.classList.add('hidden');
    if (inpAdminUser) inpAdminUser.required = false;
    if (inpAdminPass) inpAdminPass.required = false;
    document.getElementById('btn-guardar-sa-taller').textContent = '💾 Guardar Cambios';
  } else {
    document.getElementById('titulo-modal-sa-taller').textContent = '🏢 Crear Nuevo Taller Independiente';
    setValorElemento('sa-taller-id', '');
    setValorElemento('sa-taller-plan', 'manual');
    setValorElemento('sa-taller-vigencia', '');
    setValorElemento('sa-taller-titular-nombre', '');
    setValorElemento('sa-taller-titular-tel', '');
    setValorElemento('sa-taller-titular-email', '');
    setValorElemento('sa-taller-tema', 'slate');
    bloqAdminNuevo?.classList.remove('hidden');
    if (inpAdminUser) inpAdminUser.required = true;
    if (inpAdminPass) inpAdminPass.required = true;
    document.getElementById('btn-guardar-sa-taller').textContent = '🚀 Crear Taller y Administrador';
  }

  document.getElementById('modal-sa-taller')?.classList.remove('hidden');
  setTimeout(() => document.getElementById('sa-taller-nombre')?.focus(), 50);
}

export async function guardarSaTaller(e) {
  e.preventDefault();
  const id = getValorElemento('sa-taller-id').trim();
  const nombre = getValorElemento('sa-taller-nombre').trim();
  const notas = getValorElemento('sa-taller-notas').trim();
  const plan_codigo = getValorElemento('sa-taller-plan', 'manual');
  const suscripcion_fin = getValorElemento('sa-taller-vigencia').trim();
  const titular_nombre = getValorElemento('sa-taller-titular-nombre').trim();
  const titular_telefono = getValorElemento('sa-taller-titular-tel').trim();
  const titular_email = getValorElemento('sa-taller-titular-email').trim();
  const btn = document.getElementById('btn-guardar-sa-taller');

  if (!nombre || nombre.length < 2) {
    mostrarToast('Ingresa el nombre del taller.', 'warning');
    return;
  }

  if (btn) btn.disabled = true;
  try {
    let res;
    if (id) {
      res = await fetchSeguro(`/api/superadmin/talleres/${Number(id)}`, {
        method: 'PUT',
        body: JSON.stringify({
          nombre,
          notas,
          plan_codigo,
          suscripcion_fin,
          titular_nombre,
          titular_telefono,
          titular_email
        })
      });
    } else {
      const admin_username = getValorElemento('sa-taller-admin-user').trim();
      const admin_password = getValorElemento('sa-taller-admin-pass');
      const tema_default = getValorElemento('sa-taller-tema', 'slate');
      res = await fetchSeguro('/api/superadmin/talleres', {
        method: 'POST',
        body: JSON.stringify({
          nombre,
          notas,
          plan_codigo,
          titular_nombre,
          titular_telefono,
          titular_email,
          admin_username,
          admin_password,
          tema_default
        })
      });
    }
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      cerrarModales();
      mostrarToast(data.message || 'Taller guardado correctamente.', 'success', 4500);
      await cargarPanelSuperAdmin();
    } else {
      mostrarToast(data.error || 'No se pudo guardar el taller.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error(err);
      mostrarToast('Error de conexión al guardar el taller.', 'error');
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

// --- BLOQUEAR / DESBLOQUEAR TALLER ---
export function abrirModalBloquearTaller(tallerId) {
  const t = saTalleresGlobal.find((x) => Number(x.id) === Number(tallerId));
  if (!t) return;
  document.getElementById('form-sa-bloquear')?.reset();
  setValorElemento('sa-bloq-taller-id', t.id);
  const lbl = document.getElementById('sa-bloq-taller-nombre');
  if (lbl) lbl.textContent = `${t.nombre} (#${t.id})`;
  document.getElementById('modal-sa-bloquear')?.classList.remove('hidden');
  setTimeout(() => document.getElementById('sa-bloq-motivo')?.focus(), 50);
}

export async function confirmarBloquearTaller(e) {
  e.preventDefault();
  const id = parseInt(getValorElemento('sa-bloq-taller-id'), 10);
  const motivo_bloqueo = getValorElemento('sa-bloq-motivo').trim();
  const btn = document.getElementById('btn-confirmar-sa-bloquear');
  if (Number.isNaN(id)) return;

  if (btn) btn.disabled = true;
  try {
    const res = await fetchSeguro(`/api/superadmin/talleres/${id}/estado`, {
      method: 'PUT',
      body: JSON.stringify({ activo: false, motivo_bloqueo })
    });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      cerrarModales();
      mostrarToast(data.message || 'Taller bloqueado.', 'warning', 4000);
      await cargarPanelSuperAdmin();
    } else {
      mostrarToast(data.error || 'No se pudo bloquear el taller.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error(err);
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

export async function desbloquearTaller(tallerId) {
  const t = saTalleresGlobal.find((x) => Number(x.id) === Number(tallerId));
  if (!t) return;
  const ok = await confirmarAccion({
    titulo: 'Desbloquear Taller',
    mensaje: `¿Deseas restaurar el acceso inmediato al taller "${t.nombre}" (#${t.id})?`,
    textoConfirmar: 'Sí, desbloquear'
  });
  if (!ok) return;

  try {
    const res = await fetchSeguro(`/api/superadmin/talleres/${Number(t.id)}/estado`, {
      method: 'PUT',
      body: JSON.stringify({ activo: true })
    });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      mostrarToast(data.message || 'Acceso restaurado.', 'success');
      await cargarPanelSuperAdmin();
    } else {
      mostrarToast(data.error || 'No se pudo desbloquear el taller.', 'error');
    }
  } catch (err) {
    console.error(err);
  }
}

export async function eliminarTallerPorId(tallerId) {
  const t = saTalleresGlobal.find((x) => Number(x.id) === Number(tallerId));
  if (!t) return;
  const ok1 = await confirmarAccion({
    titulo: `Eliminar taller "${t.nombre}"`,
    mensaje: `⚠️ ACCIÓN IRREVERSIBLE: Se eliminará el taller #${t.id} ("${t.nombre}") junto con TODOS sus usuarios (${t.total_usuarios}), clientes (${t.total_clientes}), vehículos (${t.total_vehiculos}), órdenes (${t.total_ordenes}), pagos, gastos, citas e inventario.`,
    textoConfirmar: 'Eliminar permanentemente',
    peligroso: true,
    textoRequerido: t.nombre,
    etiquetaRequerido: `Para confirmar el borrado definitivo, escribe el nombre exacto del taller ("${t.nombre}"):`
  });
  if (!ok1) return;

  try {
    const res = await fetchSeguro(`/api/superadmin/talleres/${Number(t.id)}`, { method: 'DELETE' });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      mostrarToast(data.message || 'Taller eliminado.', 'success', 4500);
      await cargarPanelSuperAdmin();
    } else {
      mostrarToast(data.error || 'No se pudo eliminar el taller.', 'error');
    }
  } catch (err) {
    console.error(err);
  }
}

// --- GESTIÓN DE USUARIOS Y CONTRASEÑAS VISIBLES POR TALLER ---
export async function abrirModalUsuariosTaller(tallerId) {
  saTallerUsuariosActual = Number(tallerId);
  saPasswordsReveladasCache.clear();
  limpiarFormularioUsuarioSa();
  document.getElementById('modal-sa-usuarios')?.classList.remove('hidden');
  await recargarUsuariosTallerActual();
}

async function recargarUsuariosTallerActual() {
  if (!saTallerUsuariosActual) return;
  const cont = document.getElementById('sa-lista-usuarios-taller');
  const titulo = document.getElementById('titulo-modal-sa-usuarios');
  if (cont) cont.innerHTML = '<p style="color: var(--text-muted);">Cargando usuarios y credenciales...</p>';

  try {
    const res = await fetchSeguro(`/api/superadmin/talleres/${saTallerUsuariosActual}/usuarios`);
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      if (cont) cont.innerHTML = `<p style="color: var(--kpi-red);">${escapeHtml(data.error || 'Error al cargar')}</p>`;
      return;
    }

    if (titulo && data.taller) {
      titulo.textContent = `👥 Usuarios y Contraseñas — ${data.taller.nombre} (#${data.taller.id})`;
    }
    saUsuariosListaActual = Array.isArray(data.usuarios) ? data.usuarios : [];
    saPasswordsReveladasCache.clear();
    renderizarListaUsuariosTaller();
  } catch (err) {
    console.error(err);
  }
}

function renderizarListaUsuariosTaller() {
  const cont = document.getElementById('sa-lista-usuarios-taller');
  if (!cont) return;

  if (saUsuariosListaActual.length === 0) {
    cont.innerHTML = '<p style="color: var(--text-muted);">Este taller aún no tiene usuarios registrados.</p>';
    return;
  }

  const adminsActivos = saUsuariosListaActual.filter((u) => u.rol === 'admin' && Boolean(u.activo)).length;

  const filas = saUsuariosListaActual
    .map((u) => {
      const tieneClave = Boolean(u.tiene_password_vault);
      const esUnicoAdmin = u.rol === 'admin' && Boolean(u.activo) && adminsActivos <= 1;
      const badgePrincipal = u.es_principal ? ' <span class="badge badge-En-Proceso">Principal</span>' : '';
      const badgeEstado = u.activo
        ? '<span class="badge badge-Completado">Activo</span>'
        : '<span class="badge badge-danger">Suspendido</span>';
      const accionEliminar = esUnicoAdmin
        ? '<span class="badge" style="background: var(--bg-subtle); color: var(--text-muted); border: 1px solid var(--border-color); font-size: 0.72rem;" title="No puedes eliminar al único administrador activo de este taller">🔒 Único admin</span>'
        : `<button type="button" class="btn btn-danger btn-sm" data-action="sa-eliminar-usuario" data-user-id="${Number(u.id)}" aria-label="Eliminar usuario ${escapeHtml(u.username)}" title="Eliminar usuario">🗑️</button>`;

      return `
        <tr>
          <td class="nowrap-cell"><strong>${escapeHtml(u.username)}</strong>${badgePrincipal}</td>
          <td class="nowrap-cell">${u.rol === 'admin' ? 'Administrador' : 'Asistente / Operador'}</td>
          <td class="nowrap-cell">${badgeEstado}</td>
          <td>
            ${
              tieneClave
                ? `<div class="sa-pass-cell">
                     <code class="sa-pass-text" id="sa-pass-val-${Number(u.id)}" data-visible="0">••••••••</code>
                     <button type="button" class="btn btn-secondary btn-sm" id="sa-pass-toggle-${Number(u.id)}" data-action="sa-toggle-pass" data-user-id="${Number(u.id)}" aria-label="Ver contraseña de ${escapeHtml(u.username)}" title="Ver contraseña">👁️</button>
                     <button type="button" class="btn btn-secondary btn-sm" data-action="sa-copiar-pass" data-user-id="${Number(u.id)}" aria-label="Copiar contraseña de ${escapeHtml(u.username)}" title="Copiar contraseña">📋</button>
                   </div>`
                : '<span style="font-size: 0.78rem; color: var(--text-muted);">Sin clave registrada aún (edita para fijar una)</span>'
            }
          </td>
          <td class="nowrap-cell">
            <div style="display: flex; align-items: center; gap: 6px;">
              <button type="button" class="btn btn-secondary btn-sm" data-action="sa-editar-usuario" data-user-id="${Number(u.id)}">✏️ Editar</button>
              ${accionEliminar}
            </div>
          </td>
        </tr>
      `;
    })
    .join('');

  cont.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>Usuario</th>
          <th>Rol</th>
          <th>Estado</th>
          <th>Contraseña Actual</th>
          <th>Acciones</th>
        </tr>
      </thead>
      <tbody>${filas}</tbody>
    </table>
  `;
}

async function obtenerPasswordBajoDemanda(userId) {
  const uid = Number(userId);
  if (saPasswordsReveladasCache.has(uid)) {
    return saPasswordsReveladasCache.get(uid);
  }
  const res = await fetchSeguro(`/api/superadmin/usuarios/${uid}/revelar-password`, {
    method: 'POST'
  });
  const data = await leerJsonSeguro(res);
  if (!res.ok) {
    mostrarToast(data.error || 'No se pudo consultar la contraseña.', 'error');
    return '';
  }
  const plain = String(data.password_visible || '');
  if (plain) saPasswordsReveladasCache.set(uid, plain);
  return plain;
}

export async function toggleVisibilidadPasswordSa(userId) {
  const uid = Number(userId);
  const el = document.getElementById(`sa-pass-val-${uid}`);
  const btn = document.getElementById(`sa-pass-toggle-${uid}`);
  if (!el) return;
  const visible = el.dataset.visible === '1';
  if (visible) {
    el.textContent = '••••••••';
    el.dataset.visible = '0';
    if (btn) {
      btn.textContent = '👁️';
      btn.title = 'Ver contraseña';
      btn.setAttribute('aria-label', 'Ver contraseña');
    }
    return;
  }

  if (btn) btn.disabled = true;
  try {
    const plain = await obtenerPasswordBajoDemanda(uid);
    if (!plain) {
      mostrarToast('No hay una contraseña recuperable en bóveda para este usuario.', 'warning');
      return;
    }
    el.textContent = plain;
    el.dataset.visible = '1';
    if (btn) {
      btn.textContent = '🙈';
      btn.title = 'Ocultar contraseña';
      btn.setAttribute('aria-label', 'Ocultar contraseña');
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

export async function copiarPasswordSa(userId) {
  const uid = Number(userId);
  try {
    const plain = await obtenerPasswordBajoDemanda(uid);
    if (!plain) {
      mostrarToast('No hay contraseña disponible para copiar.', 'warning');
      return;
    }
    await navigator.clipboard.writeText(plain);
    mostrarToast('Contraseña copiada al portapapeles.', 'success', 2200);
  } catch (e) {
    mostrarToast('El navegador bloqueó el portapapeles. Usa el botón 👁️ para ver la contraseña.', 'warning', 3500);
  }
}

export function limpiarFormularioUsuarioSa() {
  document.getElementById('form-sa-usuario')?.reset();
  setValorElemento('sa-u-id', '');
  setValorElemento('sa-u-rol', 'empleado');
  setValorElemento('sa-u-activo', '1');
  const tituloForm = document.getElementById('sa-u-form-titulo');
  if (tituloForm) tituloForm.textContent = '➕ Agregar Nuevo Usuario a este Taller';
  const passInput = document.getElementById('sa-u-password');
  if (passInput) {
    passInput.required = true;
    passInput.placeholder = 'Contraseña (mín. 6 caracteres)';
  }
  const btn = document.getElementById('btn-guardar-sa-usuario');
  if (btn) btn.textContent = 'Crear Usuario';
  document.getElementById('btn-cancelar-edit-sa-usuario')?.classList.add('hidden');
}

export function cargarUsuarioEnFormularioSa(userId) {
  const u = saUsuariosListaActual.find((x) => Number(x.id) === Number(userId));
  if (!u) return;
  setValorElemento('sa-u-id', u.id);
  setValorElemento('sa-u-username', u.username);
  setValorElemento('sa-u-rol', u.rol);
  setValorElemento('sa-u-activo', u.activo ? '1' : '0');
  setValorElemento('sa-u-password', '');
  const passInput = document.getElementById('sa-u-password');
  if (passInput) {
    passInput.required = false;
    passInput.placeholder = 'Nueva contraseña (opcional, deja vacío para mantener)';
  }
  const tituloForm = document.getElementById('sa-u-form-titulo');
  if (tituloForm) tituloForm.textContent = `✏️ Editando Usuario "${u.username}"`;
  const btn = document.getElementById('btn-guardar-sa-usuario');
  if (btn) btn.textContent = 'Guardar Cambios';
  document.getElementById('btn-cancelar-edit-sa-usuario')?.classList.remove('hidden');
  document.getElementById('sa-u-username')?.focus();
}

export async function guardarUsuarioSa(e) {
  e.preventDefault();
  if (!saTallerUsuariosActual) return;

  const userId = getValorElemento('sa-u-id').trim();
  const username = getValorElemento('sa-u-username').trim();
  const password = getValorElemento('sa-u-password');
  const rol = getValorElemento('sa-u-rol', 'empleado');
  const activo = getValorElemento('sa-u-activo', '1') === '1';
  const btn = document.getElementById('btn-guardar-sa-usuario');

  if (btn) btn.disabled = true;
  try {
    let res;
    if (userId) {
      const payload = { username, rol, activo };
      if (password) payload.password = password;
      res = await fetchSeguro(`/api/superadmin/usuarios/${Number(userId)}`, {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
    } else {
      res = await fetchSeguro(`/api/superadmin/talleres/${saTallerUsuariosActual}/usuarios`, {
        method: 'POST',
        body: JSON.stringify({ username, password, rol, activo })
      });
    }
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      mostrarToast(data.message || 'Usuario guardado.', 'success');
      limpiarFormularioUsuarioSa();
      await recargarUsuariosTallerActual();
      await cargarPanelSuperAdmin();
    } else {
      mostrarToast(data.error || 'No se pudo guardar el usuario.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error(err);
      mostrarToast('Error de conexión.', 'error');
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

export async function eliminarUsuarioSa(userId) {
  const u = saUsuariosListaActual.find((x) => Number(x.id) === Number(userId));
  if (!u) return;
  const ok = await confirmarAccion({
    titulo: 'Eliminar usuario del taller',
    mensaje: `¿Seguro que deseas eliminar a "${u.username}"? Sus sesiones activas se cerrarán de inmediato.`,
    textoConfirmar: 'Sí, eliminar',
    peligroso: true
  });
  if (!ok) return;

  try {
    const res = await fetchSeguro(`/api/superadmin/usuarios/${Number(u.id)}`, { method: 'DELETE' });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      if (String(getValorElemento('sa-u-id')).trim() === String(u.id)) {
        limpiarFormularioUsuarioSa();
      }
      mostrarToast(data.message || 'Usuario eliminado.', 'success');
      await recargarUsuariosTallerActual();
      await cargarPanelSuperAdmin();
    } else {
      mostrarToast(data.error || 'No se pudo eliminar el usuario.', 'error');
    }
  } catch (err) {
    console.error(err);
  }
}

// --- BITÁCORA GLOBAL DEL SISTEMA (PAGINADA + FILTRO POR FECHAS Y TALLER) ---
function poblarFiltroTalleresAuditoriaSa() {
  const sel = document.getElementById('sa-audit-taller');
  if (!sel) return;
  const previo = sel.value || 'todos';
  sel.innerHTML =
    '<option value="todos">Todos los talleres</option>' +
    '<option value="sistema">Solo Sistema (Super-Admin)</option>' +
    saTalleresGlobal
      .map((t) => `<option value="${Number(t.id)}">#${Number(t.id)} ${escapeHtml(t.nombre)}</option>`)
      .join('');
  const existe = Array.from(sel.options).some((opt) => opt.value === previo);
  sel.value = existe ? previo : 'todos';
}

function actualizarChipsRangoAuditoriaSa(rango) {
  document.querySelectorAll('#sa-audit-chips-rango .btn-chip').forEach((btn) => {
    btn.classList.toggle('active', Boolean(rango) && btn.dataset.rango === rango);
  });
}

export function marcarRangoAuditoriaSaPersonalizado() {
  actualizarChipsRangoAuditoriaSa(null);
}

export function aplicarRangoAuditoriaSa(rango) {
  const hoy = new Date();
  let desde = '';
  let hasta = '';
  if (rango === 'hoy') {
    desde = obtenerFechaLocalISO(hoy);
    hasta = desde;
  } else if (rango === '7dias') {
    const inicio = new Date(hoy);
    inicio.setDate(inicio.getDate() - 6);
    desde = obtenerFechaLocalISO(inicio);
    hasta = obtenerFechaLocalISO(hoy);
  } else if (rango === 'mes') {
    const inicio = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
    desde = obtenerFechaLocalISO(inicio);
    hasta = obtenerFechaLocalISO(hoy);
  }
  setValorElemento('sa-audit-desde', desde);
  setValorElemento('sa-audit-hasta', hasta);
  actualizarChipsRangoAuditoriaSa(rango);
  saAuditPagina = 1;
  cargarAuditoriaSuperAdmin(1);
}

export function limpiarFiltrosAuditoriaSa() {
  setValorElemento('sa-audit-desde', '');
  setValorElemento('sa-audit-hasta', '');
  setValorElemento('sa-audit-taller', 'todos');
  setValorElemento('sa-audit-buscar', '');
  setValorElemento('sa-audit-limit', '25');
  actualizarChipsRangoAuditoriaSa('todo');
  saAuditPagina = 1;
  cargarAuditoriaSuperAdmin(1);
}

export function cambiarPaginaAuditoriaSa(nuevaPagina) {
  const pag = Math.max(1, parseInt(nuevaPagina, 10) || 1);
  saAuditPagina = pag;
  cargarAuditoriaSuperAdmin(pag);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

export async function cargarAuditoriaSuperAdmin(paginaSolicitada = null) {
  const cont = document.getElementById('sa-auditoria-contenedor');
  const countEl = document.getElementById('sa-audit-resumen-count');
  if (!cont) return;

  if (paginaSolicitada !== null && paginaSolicitada !== undefined) {
    saAuditPagina = Math.max(1, parseInt(paginaSolicitada, 10) || 1);
  }

  const seq = ++saAuditReqSeq;
  const q = getValorElemento('sa-audit-buscar').trim();
  const desde = getValorElemento('sa-audit-desde').trim();
  const hasta = getValorElemento('sa-audit-hasta').trim();
  const tallerId = getValorElemento('sa-audit-taller', 'todos');
  const limit = parseInt(getValorElemento('sa-audit-limit', '25'), 10) || 25;

  if (desde && hasta && desde > hasta) {
    mostrarToast('La fecha "Desde" no puede ser mayor que la fecha "Hasta".', 'warning');
    return;
  }

  const params = new URLSearchParams({
    page: String(saAuditPagina),
    limit: String(limit)
  });
  if (q) params.set('q', q);
  if (desde) params.set('desde', desde);
  if (hasta) params.set('hasta', hasta);
  if (tallerId && tallerId !== 'todos') params.set('taller_id', tallerId);

  cont.innerHTML = '<p style="color: var(--text-muted); padding: 10px 0;">Cargando bitácora global...</p>';
  try {
    const res = await fetchSeguro(`/api/superadmin/auditoria?${params.toString()}`);
    const data = await leerJsonSeguro(res);
    if (seq !== saAuditReqSeq) return;
    if (!res.ok) {
      cont.innerHTML = `<p style="color: var(--kpi-red); padding: 10px 0;">${escapeHtml(data.error || 'No se pudo cargar la bitácora global.')}</p>`;
      renderizarBarraPaginacion('sa-auditoria-paginacion', { totalItems: 0 });
      return;
    }

    const items = Array.isArray(data.items) ? data.items : [];
    const pag = data.paginacion || { page: 1, limit, total: items.length, total_pages: 1 };
    saAuditPagina = pag.page;

    if (countEl) {
      const rangoTxt =
        desde || hasta ? ` · Fechas: ${desde || 'Inicio'} a ${hasta || 'Hoy'}` : '';
      countEl.textContent = `${pag.total} evento(s) encontrado(s)${rangoTxt}`;
    }

    if (items.length === 0) {
      renderizarBarraPaginacion('sa-auditoria-paginacion', { totalItems: 0 });
      cont.innerHTML =
        '<p style="color: var(--text-muted); padding: 10px 0;">Sin eventos registrados con los filtros seleccionados.</p>';
      return;
    }

    cont.innerHTML = `
      <table class="data-table">
        <thead>
          <tr>
            <th>Fecha</th>
            <th>Taller</th>
            <th>Usuario</th>
            <th>Acción</th>
            <th>Detalle</th>
            <th>IP</th>
          </tr>
        </thead>
        <tbody>
          ${items
            .map(
              (ev) => `
            <tr>
              <td class="nowrap-cell">${escapeHtml(formatearFechaCorta(ev.fecha))}</td>
              <td class="nowrap-cell">${ev.taller_id ? `<span class="plate-pill">#${Number(ev.taller_id)} ${escapeHtml(ev.taller_nombre || '')}</span>` : '<span class="badge badge-En-Proceso">Sistema</span>'}</td>
              <td class="nowrap-cell"><strong>${escapeHtml(ev.usuario)}</strong></td>
              <td class="nowrap-cell"><span class="badge badge-warning">${escapeHtml(ev.accion)}</span></td>
              <td>${escapeHtml(ev.detalle || '—')}</td>
              <td class="nowrap-cell" style="color: var(--text-muted); font-size: 0.78rem;">${escapeHtml(ev.ip || '—')}</td>
            </tr>
          `
            )
            .join('')}
        </tbody>
      </table>
    `;

    const inicio = (pag.page - 1) * pag.limit + 1;
    const fin = Math.min(pag.total, inicio + items.length - 1);
    renderizarBarraPaginacion('sa-auditoria-paginacion', {
      paginaActual: pag.page,
      totalPaginas: pag.total_pages,
      totalItems: pag.total,
      inicio,
      fin,
      dataAction: 'sa-audit-pagina',
      etiqueta: 'eventos'
    });
  } catch (err) {
    if (seq !== saAuditReqSeq) return;
    console.error(err);
  }
}

export const cargarAuditoriaSuperAdminDebounced = debounce(() => {
  saAuditPagina = 1;
  cargarAuditoriaSuperAdmin(1);
}, 250);

// Descarga / apertura protegida del Manual Operativo exclusivo del Super-Panel (envía JWT de Super-Admin)
export async function abrirManualSuperAdminPDF(descargar = false) {
  const btn = document.getElementById(descargar ? 'btn-sa-descargar-manual' : 'btn-sa-abrir-manual');
  if (btn) btn.disabled = true;
  try {
    const res = await fetchSeguro('/api/superadmin/manual-pdf');
    if (!res.ok) {
      const err = await leerJsonSeguro(res);
      mostrarToast(err.error || 'No se pudo cargar el Manual Operativo del Super-Panel.', 'error');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    if (descargar) {
      const link = document.createElement('a');
      link.href = url;
      link.download = 'Manual_Operativo_SuperPanel_MultiTaller.pdf';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      mostrarToast('Manual Operativo del Super-Panel descargado correctamente.', 'success', 3200);
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } else {
      const win = window.open(url, '_blank', 'noopener,noreferrer');
      if (!win) {
        const link = document.createElement('a');
        link.href = url;
        link.download = 'Manual_Operativo_SuperPanel_MultiTaller.pdf';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        mostrarToast('Manual Operativo del Super-Panel descargado (ventana emergente bloqueada).', 'info', 3600);
      } else {
        mostrarToast('Manual Operativo del Super-Panel abierto en nueva pestaña.', 'success', 2600);
      }
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error abriendo manual Super-Admin:', err);
      mostrarToast('Error de conexión al descargar el manual del Super-Panel.', 'error');
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

// =========================================================================
// SUSCRIPCIONES AUTOMÁTICAS Y PASARELA CONEKTA (SUPER-PANEL)
// =========================================================================
export async function cargarSuscripcionesSuperAdmin() {
  const cont = document.getElementById('sa-suscripciones-contenedor');
  if (cont) {
    cont.innerHTML = '<p style="color: var(--text-muted); padding: 10px 0;">Cargando suscripciones y estado de Conekta...</p>';
  }
  try {
    const res = await fetchSeguro('/api/superadmin/suscripciones');
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      if (cont) cont.innerHTML = `<p style="color: var(--kpi-red);">${escapeHtml(data.error || 'Error cargando suscripciones.')}</p>`;
      return;
    }
    saConektaMeta = data.conekta || {};
    saSuscripcionesGlobal = Array.isArray(data.suscripciones) ? data.suscripciones : [];
    renderizarEstadoConektaSa(saConektaMeta);
    renderizarTablaSuscripcionesSa();
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error cargando suscripciones Super-Admin:', err);
      if (cont) cont.innerHTML = '<p style="color: var(--kpi-red);">Error de conexión al consultar suscripciones.</p>';
    }
  }
}

function renderizarEstadoConektaSa(cfg = {}) {
  const grid = document.getElementById('sa-conekta-status-grid');
  const webhookIn = document.getElementById('sa-conekta-webhook-url');
  if (webhookIn && cfg.webhook_url) webhookIn.value = cfg.webhook_url;
  setValorElemento('sa-conekta-link-mensual', cfg.link_mensual || '');
  setValorElemento('sa-conekta-link-anual', cfg.link_anual || '');
  if (!grid) return;

  const badgeModo =
    cfg.modo_activo === 'api'
      ? '<span class="badge badge-Completado">✅ API Directa Conekta Activa</span>'
      : cfg.modo_activo === 'link_estatico'
        ? '<span class="badge badge-En-Proceso">🔗 Links de Pago Estáticos</span>'
        : '<span class="badge badge-danger">⚠️ Sin Configurar</span>';

  const badgeWebhook = cfg.webhook_key_configurada
    ? '<span class="badge badge-Completado">🔒 Firma RSA-SHA256 Activa</span>'
    : '<span class="badge badge-warning">⚠️ Falta CONEKTA_WEBHOOK_PUBLIC_KEY</span>';

  grid.innerHTML = `
    <div class="sa-conekta-box">
      <div style="font-size: 0.76rem; color: var(--text-muted); margin-bottom: 4px;">Pasarela de Pago</div>
      <div>${badgeModo}</div>
      <div style="font-size: 0.74rem; color: var(--text-muted); margin-top: 5px;">
        ${cfg.api_key_configurada ? 'CONEKTA_PRIVATE_KEY detectada en entorno.' : 'Define CONEKTA_PRIVATE_KEY en Render o guarda Links Estáticos abajo.'}
      </div>
    </div>
    <div class="sa-conekta-box">
      <div style="font-size: 0.76rem; color: var(--text-muted); margin-bottom: 4px;">Seguridad Webhook</div>
      <div>${badgeWebhook}</div>
      <div style="font-size: 0.74rem; color: var(--text-muted); margin-top: 5px;">
        Eventos: <code>order.paid</code> y <code>checkout.paid</code>
      </div>
    </div>
    <div class="sa-conekta-box">
      <div style="font-size: 0.76rem; color: var(--text-muted); margin-bottom: 4px;">Precios Publicados</div>
      <div style="font-weight: 700; color: var(--text-strong); font-size: 0.88rem;">Mensual $549 · Anual $399/mes</div>
      <div style="font-size: 0.74rem; color: var(--text-muted); margin-top: 5px;">
        Anual cobra $4,788.00 MXN (ahorro 27%).
      </div>
    </div>
  `;
}

export function renderizarTablaSuscripcionesSa() {
  const cont = document.getElementById('sa-suscripciones-contenedor');
  if (!cont) return;

  const estado = getValorElemento('sa-susc-filtro-estado', 'todos');
  const q = getValorElemento('sa-susc-filtro-buscar').trim().toLowerCase();

  const filtrados = saSuscripcionesGlobal.filter((s) => {
    if (estado !== 'todos') {
      if (estado === 'expirado') {
        if (s.estado !== 'expirado' && s.estado !== 'fallido') return false;
      } else if (s.estado !== estado) {
        return false;
      }
    }
    if (q) {
      const txt = `${s.id} ${s.plan_nombre} ${s.comprador_nombre} ${s.comprador_telefono} ${s.comprador_email} ${s.conekta_order_id} ${s.taller_nombre} ${s.usuario_admin}`.toLowerCase();
      if (!txt.includes(q)) return false;
    }
    return true;
  });

  if (filtrados.length === 0) {
    cont.innerHTML =
      '<p style="color: var(--text-muted); padding: 12px 0;">Aún no hay pagos o intentos de suscripción con estos filtros.</p>';
    return;
  }

  const filas = filtrados
    .map((s) => {
      let badgeEstado = '<span class="badge badge-warning">⏳ Pendiente</span>';
      if (s.estado === 'pagado') {
        badgeEstado = '<span class="badge badge-Completado">✅ Pagado · Esperando Cuenta</span>';
      } else if (s.estado === 'activado') {
        badgeEstado = '<span class="badge badge-En-Proceso">🚀 Taller Activado</span>';
      } else if (s.estado === 'expirado' || s.estado === 'fallido') {
        badgeEstado = `<span class="badge badge-danger">✖ ${escapeHtml(s.estado)}</span>`;
      }

      const contacto = [s.comprador_nombre, s.comprador_telefono, s.comprador_email].filter(Boolean).join(' · ');
      const acciones = [];
      if (s.estado === 'pagado') {
        acciones.push(
          `<button type="button" class="btn btn-sm" data-action="sa-susc-copiar-enlace" data-susc-id="${Number(s.id)}">📋 Copiar Link Activación</button>`
        );
      } else if (s.estado === 'pendiente') {
        acciones.push(
          `<button type="button" class="btn btn-approve btn-sm" data-action="sa-susc-confirmar-pago" data-susc-id="${Number(s.id)}">✔ Confirmar Pago</button>`
        );
      }

      return `
        <tr>
          <td class="nowrap-cell"><strong>#${Number(s.id)}</strong></td>
          <td class="nowrap-cell">
            <div style="font-weight: 700; color: var(--text-strong);">${escapeHtml(s.plan_nombre)}</div>
            <div style="font-size: 0.78rem; color: var(--kpi-green); font-weight: 600;">$${Number(s.monto_mxn || 0).toLocaleString('es-MX', { minimumFractionDigits: 2 })} MXN</div>
          </td>
          <td class="nowrap-cell">${badgeEstado}</td>
          <td>
            <div style="font-size: 0.84rem; color: var(--text-strong);">${contacto ? escapeHtml(contacto) : '<span style="color: var(--text-muted);">Pendiente de capturar al activar</span>'}</div>
            ${s.conekta_order_id ? `<div style="font-size: 0.75rem; color: var(--text-muted);">Orden: <code>${escapeHtml(s.conekta_order_id)}</code> ${s.metodo_pago_conekta ? `(${escapeHtml(s.metodo_pago_conekta)})` : ''}</div>` : ''}
          </td>
          <td class="nowrap-cell">
            ${
              s.taller_id
                ? `<div style="font-weight: 600;">#${Number(s.taller_id)} ${escapeHtml(s.taller_nombre || '')}</div><div style="font-size: 0.76rem; color: var(--text-muted);">Admin: <code>${escapeHtml(s.usuario_admin || '')}</code></div>`
                : '<span style="color: var(--text-muted); font-size: 0.8rem;">—</span>'
            }
          </td>
          <td class="nowrap-cell" style="font-size: 0.78rem; color: var(--text-muted);">
            <div>Creado: ${escapeHtml(formatearFechaCorta(s.fecha_creacion))}</div>
            ${s.fecha_pago ? `<div>Pagado: ${escapeHtml(formatearFechaCorta(s.fecha_pago))}</div>` : ''}
          </td>
          <td class="nowrap-cell">
            <div style="display: flex; gap: 6px; flex-wrap: wrap;">${acciones.join('') || '<span style="color: var(--text-muted); font-size: 0.78rem;">Completado</span>'}</div>
          </td>
        </tr>
      `;
    })
    .join('');

  cont.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>ID</th>
          <th>Plan y Monto</th>
          <th>Estado</th>
          <th>Titular / Referencia Conekta</th>
          <th>Taller Activado</th>
          <th>Fechas</th>
          <th>Acciones</th>
        </tr>
      </thead>
      <tbody>${filas}</tbody>
    </table>
  `;
}

export async function guardarConfigConektaSa(e) {
  e.preventDefault();
  const link_mensual = getValorElemento('sa-conekta-link-mensual').trim();
  const link_anual = getValorElemento('sa-conekta-link-anual').trim();
  const btn = document.getElementById('btn-guardar-sa-conekta');
  if (btn) btn.disabled = true;
  try {
    const res = await fetchSeguro('/api/superadmin/conekta-config', {
      method: 'PUT',
      body: JSON.stringify({ link_mensual, link_anual })
    });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      mostrarToast(data.message || 'Enlaces Conekta guardados.', 'success');
      await cargarSuscripcionesSuperAdmin();
    } else {
      mostrarToast(data.error || 'No se pudieron guardar los enlaces.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error(err);
      mostrarToast('Error de conexión al guardar configuración Conekta.', 'error');
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

export async function copiarWebhookUrlSa() {
  const url = getValorElemento('sa-conekta-webhook-url').trim();
  if (!url) return;
  try {
    await navigator.clipboard.writeText(url);
    mostrarToast('URL del Webhook copiada al portapapeles.', 'success', 2500);
  } catch (e) {
    mostrarToast('Selecciona y copia la URL manualmente.', 'info');
  }
}

export async function probarConexionConektaSa() {
  const btn = document.getElementById('btn-sa-conekta-probar');
  const box = document.getElementById('sa-conekta-test-result');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Probando Conekta...';
  }
  if (box) {
    box.className = 'inv-picker-box';
    box.innerHTML = '<span style="color: var(--text-muted);">Consultando API de Conekta...</span>';
  }

  try {
    const res = await fetchSeguro('/api/superadmin/conekta-probar', { method: 'POST' });
    const data = await leerJsonSeguro(res);
    const ok = res.ok && Boolean(data.ok);

    if (box) {
      box.className = ok ? 'susc-approved-banner' : 'login-bloqueo-aviso';
      const whHint = data.webhook_key_env_configurada
        ? 'CONEKTA_WEBHOOK_PUBLIC_KEY cargada en servidor'
        : 'Pendiente subir CONEKTA_WEBHOOK_PUBLIC_KEY en Render';
      box.innerHTML = `
        <div>
          <strong style="color: ${ok ? 'var(--kpi-green)' : 'var(--kpi-red)'};">
            ${ok ? '✅ Conexión Conekta API verificada' : '⚠️ Diagnóstico Conekta con error'}
          </strong>
          <div style="font-size: 0.82rem; color: var(--text-main); margin-top: 3px;">${escapeHtml(data.detalle || 'Sin detalle.')}</div>
          <div style="font-size: 0.76rem; color: var(--text-muted); margin-top: 3px;">
            Entorno: <strong>${escapeHtml(data.entorno || '—')}</strong> · API v${escapeHtml(data.api_version || '2.2.0')} ·
            Webhook Keys en Conekta: <strong>${Number(data.webhook_keys_count) || 0}</strong> · ${escapeHtml(whHint)}
          </div>
        </div>
      `;
    }
    mostrarToast(
      ok ? `Conekta conectado (${data.entorno || 'API OK'}).` : data.detalle || 'Error al probar Conekta.',
      ok ? 'success' : 'warning',
      4500
    );
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error probando conexión Conekta:', err);
      if (box) {
        box.className = 'login-bloqueo-aviso';
        box.innerHTML = '<strong>⚠️ Error de red al consultar el diagnóstico de Conekta.</strong>';
      }
      mostrarToast('Error de conexión al probar Conekta.', 'error');
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '🧪 Probar Conexión Conekta';
    }
  }
}

export async function copiarEnlaceActivacionSa(suscId) {
  const item = saSuscripcionesGlobal.find((x) => Number(x.id) === Number(suscId));
  if (!item || !item.enlace_activacion) return;
  try {
    await navigator.clipboard.writeText(item.enlace_activacion);
    mostrarToast('Enlace de activación copiado. Compártelo al cliente para que cree su cuenta.', 'success', 4000);
  } catch (e) {
    mostrarToast(`Enlace: ${item.enlace_activacion}`, 'info', 6000);
  }
}

export async function confirmarPagoManualSa(suscId) {
  const item = saSuscripcionesGlobal.find((x) => Number(x.id) === Number(suscId));
  if (!item) return;
  const ok = await confirmarAccion({
    titulo: 'Confirmar pago recibido',
    mensaje: `¿Confirmas que el pago #${item.id} (${item.plan_nombre} · $${Number(item.monto_mxn || 0).toFixed(2)} MXN) ya fue liquidado en Conekta? Esto habilitará al cliente para crear su cuenta y activar su taller.`,
    textoConfirmar: 'Sí, marcar como pagado'
  });
  if (!ok) return;

  try {
    const res = await fetchSeguro(`/api/superadmin/suscripciones/${Number(item.id)}/confirmar-pago`, {
      method: 'POST',
      body: JSON.stringify({})
    });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      if (data.enlace_activacion) {
        try {
          await navigator.clipboard.writeText(data.enlace_activacion);
        } catch (e) {}
      }
      mostrarToast(
        'Pago aprobado. Si el cliente tiene su pantalla abierta se activará sola, o pega el enlace copiado.',
        'success',
        5000
      );
      await cargarSuscripcionesSuperAdmin();
      await cargarPanelSuperAdmin();
    } else {
      mostrarToast(data.error || 'No se pudo confirmar el pago.', 'error');
    }
  } catch (err) {
    console.error(err);
  }
}

export function abrirModalInvitacionSa() {
  document.getElementById('form-sa-invitacion')?.reset();
  setValorElemento('sa-inv-plan', 'anual');
  document.getElementById('modal-sa-invitacion')?.classList.remove('hidden');
  setTimeout(() => document.getElementById('sa-inv-nombre')?.focus(), 50);
}

export async function crearInvitacionActivacionSa(e) {
  e.preventDefault();
  const plan_codigo = getValorElemento('sa-inv-plan', 'anual');
  const comprador_nombre = getValorElemento('sa-inv-nombre').trim();
  const comprador_telefono = getValorElemento('sa-inv-tel').trim();
  const comprador_email = getValorElemento('sa-inv-email').trim();
  const conekta_order_id = getValorElemento('sa-inv-order-id').trim();
  const btn = document.getElementById('btn-guardar-sa-invitacion');

  if (btn) btn.disabled = true;
  try {
    const res = await fetchSeguro('/api/superadmin/suscripciones/crear-invitacion', {
      method: 'POST',
      body: JSON.stringify({
        plan_codigo,
        comprador_nombre,
        comprador_telefono,
        comprador_email,
        conekta_order_id
      })
    });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      cerrarModales();
      let copiado = false;
      if (data.enlace_activacion) {
        try {
          await navigator.clipboard.writeText(data.enlace_activacion);
          copiado = true;
        } catch (err) {}
      }
      mostrarToast(
        copiado
          ? '¡Enlace de activación creado y copiado al portapapeles! Envíalo al cliente para crear su cuenta.'
          : 'Enlace de activación creado. Usa el botón "Copiar Link Activación" en la tabla.',
        'success',
        5500
      );
      await cargarSuscripcionesSuperAdmin();
      await cargarPanelSuperAdmin();
    } else {
      mostrarToast(data.error || 'No se pudo generar el enlace.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error(err);
      mostrarToast('Error de conexión al generar el enlace.', 'error');
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}
