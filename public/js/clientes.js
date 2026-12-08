import { state } from './state.js';
import { fetchSeguro } from './api.js';
import {
  ordenarPorFechaReciente,
  normalizarClaseEstado,
  parseEvidencias,
  esUrlImagenSegura,
  getValorElemento,
  setValorElemento,
  leerJsonSeguro,
  escapeHtml,
  generarEnlaceWhatsAppCotizacion
} from './utils.js';
import { cerrarModales, confirmarAccion, mostrarToast } from './ui.js';
import { navegarA } from './navigation.js';
import { cargarAlertasMantenimiento } from './alertas.js';
import { cargarInventario } from './inventario.js';
import {
  descargarNotaPDF,
  descargarHistorialVehiculoPDF,
  imprimirNotaClasica
} from './pdf.js';

export function buscarServicioEnGlobal(servicioId) {
  if (!state.clienteDataGlobal || !Array.isArray(state.clienteDataGlobal.vehiculos)) return null;
  for (const v of state.clienteDataGlobal.vehiculos) {
    const servicio = (v.servicios || []).find(s => Number(s.id) === Number(servicioId));
    if (servicio) return { servicio, vehiculo: v };
  }
  return null;
}

export function buscarVehiculoEnGlobal(vehiculoId) {
  if (!state.clienteDataGlobal || !Array.isArray(state.clienteDataGlobal.vehiculos)) return null;
  return state.clienteDataGlobal.vehiculos.find(v => Number(v.id) === Number(vehiculoId)) || null;
}

export function descargarNotaPDFPorId(servicioId) {
  const found = buscarServicioEnGlobal(servicioId);
  if (found) descargarNotaPDF(found.servicio, found.vehiculo);
}

export function imprimirNotaPorId(servicioId) {
  const found = buscarServicioEnGlobal(servicioId);
  if (found) imprimirNotaClasica(found.servicio);
}

export function descargarHistorialActualPDF() {
  const veh = buscarVehiculoEnGlobal(state.vehiculoSeleccionadoId);
  if (veh) descargarHistorialVehiculoPDF(veh);
}

export async function buscarClienteOmnicanal() {
  const termino = getValorElemento('input-buscar-telefono').trim();
  const contenedor = document.getElementById('resultados-busqueda');
  if (!contenedor) return;
  contenedor.innerHTML = '';

  if (!termino) return;

  try {
    const res = await fetchSeguro(`/api/clientes/buscar?q=${encodeURIComponent(termino)}`);
    const clientes = await leerJsonSeguro(res);

    if (!Array.isArray(clientes) || clientes.length === 0) {
      contenedor.innerHTML =
        '<p style="color: var(--text-muted); font-size: 0.9rem;">No se encontraron clientes ni vehículos con ese criterio.</p>';
      return;
    }

    if (clientes.length === 1 && (!clientes[0].vehiculos || clientes[0].vehiculos.length <= 1)) {
      cargarExpedienteCompleto(clientes[0].id, true);
      contenedor.innerHTML = '';
      return;
    }

    contenedor.innerHTML = clientes
      .map(c => {
        const vehsHtml =
          (c.vehiculos || []).length > 0
            ? `<div class="result-veh-chips">${c.vehiculos
                .map(
                  v => `
              <button type="button" class="veh-chip-btn" data-action="ir-historial-vehiculo" data-cliente-id="${Number(c.id)}" data-vehiculo-id="${Number(v.id)}">
                🚘 ${escapeHtml(v.marca)} ${escapeHtml(v.modelo)} (${Number(v.anio)}) · <strong>${escapeHtml(v.placas)}</strong>
              </button>
            `
                )
                .join('')}</div>`
            : '<div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 4px;">Sin vehículos registrados</div>';

        return `
          <div class="result-item" data-action="ver-expediente" data-cliente-id="${Number(c.id)}">
            <div><strong>👤 ${escapeHtml(c.nombre)}</strong> — 📞 ${escapeHtml(c.telefono)} ${c.email ? `<small style="color: var(--text-muted);">(${escapeHtml(c.email)})</small>` : ''}</div>
            ${vehsHtml}
          </div>
        `;
      })
      .join('');
  } catch (error) {
    console.error('Error al buscar:', error);
  }
}

export async function cargarExpedienteCompleto(clienteId, navegarAlExpediente = true) {
  if (!clienteId) return;
  state.clienteActualId = Number(clienteId);
  try {
    const res = await fetchSeguro(`/api/clientes/${Number(clienteId)}/completo`);
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      mostrarToast(data.error || 'No se pudo cargar el expediente.', 'error');
      return;
    }
    state.clienteDataGlobal = data;

    document.getElementById('exp-nombre').innerText = `👤 ${data.nombre}`;
    document.getElementById('btn-eliminar-cliente')?.classList.toggle('hidden', state.rolUsuario !== 'admin');
    document.getElementById('exp-datos').innerHTML = `
      <p><strong>Teléfono:</strong> ${escapeHtml(data.telefono)}</p>
      <p><strong>Email:</strong> ${escapeHtml(data.email || 'No registrado')}</p>
      <p><strong>Notas:</strong> ${escapeHtml(data.notas || 'Sin observaciones')}</p>
    `;

    const contVehiculos = document.getElementById('exp-vehiculos');
    contVehiculos.innerHTML = '';

    if (!data.vehiculos || data.vehiculos.length === 0) {
      contVehiculos.innerHTML =
        '<p style="color: var(--text-muted); margin-top: 6px;">Sin vehículos registrados. Haz clic en "➕ Registrar Vehículo" para agregar el primero.</p>';
    } else {
      contVehiculos.innerHTML = data.vehiculos
        .map(v => {
          const serviciosOrdenados = ordenarPorFechaReciente(v.servicios || []);
          const totalOrdenes = serviciosOrdenados.length;
          const ultimaFecha = totalOrdenes > 0 ? serviciosOrdenados[0].fecha : 'Sin servicios';

          return `
            <div class="vehicle-row" data-action="abrir-historial-vehiculo" data-vehiculo-id="${Number(v.id)}">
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
                <button type="button" class="btn btn-sm" data-action="abrir-historial-vehiculo" data-vehiculo-id="${Number(v.id)}">📂 Ver Historial ➔</button>
              </div>
            </div>
          `;
        })
        .join('');
    }

    if (navegarAlExpediente) {
      navegarA('vista-expediente');
    }
  } catch (err) {
    console.error(err);
  }
}

export async function recargarClienteYVistaActual() {
  if (!state.clienteActualId) return;
  const estabaEnHistorial =
    state.vistaActual === 'vista-vehiculo-historial' && state.vehiculoSeleccionadoId;
  await cargarExpedienteCompleto(state.clienteActualId, !estabaEnHistorial);
  if (estabaEnHistorial) {
    abrirHistorialVehiculo(state.vehiculoSeleccionadoId);
  }
}

export function abrirHistorialVehiculo(vehiculoId) {
  const vehiculo = buscarVehiculoEnGlobal(vehiculoId);
  if (!vehiculo) return;

  state.vehiculoSeleccionadoId = Number(vehiculo.id);

  document.getElementById('veh-hist-titulo').innerText = `🚘 ${vehiculo.marca} ${vehiculo.modelo} (${Number(vehiculo.anio)})`;
  document.getElementById('btn-hist-eliminar-auto')?.classList.toggle('hidden', state.rolUsuario !== 'admin');
  document.getElementById('veh-hist-detalles').innerHTML = `
    <strong>Placas:</strong> <span class="plate-pill">${escapeHtml(vehiculo.placas)}</span> &nbsp;|&nbsp;
    <strong>Kilometraje Actual:</strong> ${vehiculo.kilometraje ? Number(vehiculo.kilometraje).toLocaleString() : 0} km &nbsp;|&nbsp;
    <strong>Propietario:</strong> ${escapeHtml(state.clienteDataGlobal.nombre)} (📞 ${escapeHtml(state.clienteDataGlobal.telefono)})
  `;

  const serviciosOrdenados = ordenarPorFechaReciente(vehiculo.servicios || []);
  document.getElementById('veh-hist-servicios').innerHTML = renderizarServicios(serviciosOrdenados, vehiculo);

  navegarA('vista-vehiculo-historial');
}

export async function irDirectoAHistorialVehiculo(clienteId, vehiculoId) {
  await cargarExpedienteCompleto(clienteId, false);
  abrirHistorialVehiculo(vehiculoId);
}

export function renderizarServicios(servicios, vehiculoObj = null) {
  const listaOrdenada = ordenarPorFechaReciente(servicios);
  if (!listaOrdenada || listaOrdenada.length === 0) {
    return '<p style="color: var(--text-muted); font-size: 0.9rem;">No hay órdenes ni cotizaciones registradas para este vehículo. Usa el botón "➕ Nueva Orden / Cotización" para crear la primera.</p>';
  }

  const esAdmin = state.rolUsuario === 'admin';

  return listaOrdenada
    .map(s => {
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

      const bloqueEvidencias =
        evidencias.length > 0
          ? `<div class="service-evidencias-strip">
               ${evidencias
                 .filter(evi => esUrlImagenSegura(evi.url))
                 .map(evi => {
                   const captionTexto = `${evi.tipo || 'Evidencia'}${evi.descripcion ? ' — ' + evi.descripcion : ''}`;
                   return `
                     <div class="service-evidencia-mini js-lightbox-trigger" data-lightbox-url="${escapeHtml(evi.url)}" data-lightbox-caption="${escapeHtml(captionTexto)}">
                       <img loading="lazy" src="${escapeHtml(evi.url)}" alt="${escapeHtml(evi.tipo || 'Foto')}">
                       <span class="service-evidencia-tag">${escapeHtml(evi.tipo || 'Foto')}</span>
                     </div>
                   `;
                 })
                 .join('')}
             </div>`
          : '';

      const urlWaCot =
        esCotizacion && state.clienteDataGlobal && vehiculoObj
          ? generarEnlaceWhatsAppCotizacion(s, state.clienteDataGlobal, vehiculoObj)
          : '';
      const mecanicoTexto = String(s.mecanico_asignado || '').trim();

      return `
        <div class="service-card">
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
            <div style="display: flex; align-items: center; flex-wrap: wrap; gap: 8px;">
              <strong>📅 Fecha: ${escapeHtml(s.fecha)}</strong>
              <span style="font-size: 0.8rem; color: var(--text-muted);">#${srvId}</span>
              ${kmIngreso > 0 ? `<span style="font-size: 0.83rem; color: var(--text-muted);">🛣️ ${kmIngreso.toLocaleString()} km</span>` : ''}
              ${mecanicoTexto ? `<span class="mechanic-pill">👨‍🔧 ${escapeHtml(mecanicoTexto)}</span>` : ''}
            </div>
            <div style="display: flex; gap: 6px; align-items: center; flex-wrap: wrap;">
              <span class="badge badge-${estadoClass}">${escapeHtml(s.estado)}</span>
              ${esCotizacion ? `<button type="button" class="btn btn-sm btn-approve" data-action="aprobar-cotizacion" data-servicio-id="${srvId}">✅ Aprobar ➔ En Proceso</button>` : ''}
              ${esCotizacion && urlWaCot ? `<a href="${urlWaCot}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-whatsapp">💬 WhatsApp</a>` : ''}
              <button type="button" class="btn btn-secondary btn-sm" data-action="editar-servicio" data-servicio-id="${srvId}">✏️ Editar</button>
              <button type="button" class="btn btn-sm" style="background-color: #10b981; color: #fff;" data-action="descargar-nota-pdf" data-servicio-id="${srvId}">📄 PDF</button>
              <button type="button" class="btn btn-secondary btn-sm" title="Imprimir directo" data-action="imprimir-nota" data-servicio-id="${srvId}">🖨️</button>
              ${esAdmin ? `<button type="button" class="btn btn-danger btn-sm" title="Eliminar orden (Admin)" data-action="eliminar-servicio" data-servicio-id="${srvId}">🗑️</button>` : ''}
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
    })
    .join('');
}

// --- CRUD CLIENTES ---
export async function crearCliente(e) {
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
      document.getElementById('form-cliente')?.reset();
      state.vistaActual = 'vista-menu';
      mostrarToast('Cliente registrado correctamente.', 'success');
      cargarExpedienteCompleto(result.id, true);
    } else {
      mostrarToast(result.error || 'Error al registrar cliente.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error(err);
      mostrarToast('Error de conexión al guardar el cliente.', 'error');
    }
  }
}

export function abrirModalEditarCliente() {
  if (!state.clienteDataGlobal) return;
  setValorElemento('edit-cli-id', state.clienteDataGlobal.id);
  setValorElemento('edit-cli-nombre', state.clienteDataGlobal.nombre);
  setValorElemento('edit-cli-telefono', state.clienteDataGlobal.telefono);
  setValorElemento('edit-cli-email', state.clienteDataGlobal.email || '');
  setValorElemento('edit-cli-notas', state.clienteDataGlobal.notas || '');
  document.getElementById('modal-cliente')?.classList.remove('hidden');
}

export async function guardarEdicionCliente(e) {
  e.preventDefault();
  const id = getValorElemento('edit-cli-id');
  const data = {
    nombre: getValorElemento('edit-cli-nombre').trim(),
    telefono: getValorElemento('edit-cli-telefono').trim(),
    email: getValorElemento('edit-cli-email').trim(),
    notas: getValorElemento('edit-cli-notas').trim()
  };
  try {
    const res = await fetchSeguro(`/api/clientes/${Number(id)}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    });
    const result = await leerJsonSeguro(res);
    if (res.ok) {
      cerrarModales();
      mostrarToast('Cliente actualizado.', 'success');
      cargarExpedienteCompleto(id, true);
      cargarAlertasMantenimiento();
    } else {
      mostrarToast(result.error || 'Error al actualizar cliente.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error(err);
      mostrarToast('Error de conexión al actualizar el cliente.', 'error');
    }
  }
}

export async function eliminarClienteActual() {
  if (state.rolUsuario !== 'admin' || !state.clienteDataGlobal) return;
  const cli = state.clienteDataGlobal;
  const confirmado = await confirmarAccion({
    titulo: 'Eliminar cliente',
    mensaje: `¿Seguro que deseas eliminar a "${cli.nombre}" junto con todos sus vehículos y órdenes? El stock de órdenes activas se devolverá automáticamente al inventario.`,
    textoConfirmar: 'Sí, eliminar cliente',
    peligroso: true
  });
  if (!confirmado) return;

  try {
    const res = await fetchSeguro(`/api/clientes/${Number(cli.id)}`, { method: 'DELETE' });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      state.clienteActualId = null;
      state.clienteDataGlobal = null;
      state.vehiculoSeleccionadoId = null;
      mostrarToast(data.message || 'Cliente eliminado.', 'success');
      cargarAlertasMantenimiento();
      cargarInventario(false);
      navegarA('vista-menu');
    } else {
      mostrarToast(data.error || 'No se pudo eliminar el cliente.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error eliminando cliente:', err);
      mostrarToast('Error de conexión al eliminar el cliente.', 'error');
    }
  }
}

// --- CRUD VEHÍCULOS ---
export function abrirModalVehiculo(vehiculo = null) {
  document.getElementById('form-vehiculo')?.reset();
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
  document.getElementById('modal-vehiculo')?.classList.remove('hidden');
}

export function editarVehiculoActual() {
  const veh = buscarVehiculoEnGlobal(state.vehiculoSeleccionadoId);
  if (veh) abrirModalVehiculo(veh);
}

export async function guardarVehiculo(e) {
  e.preventDefault();
  const vehId = getValorElemento('veh-id');
  const data = {
    cliente_id: state.clienteActualId,
    marca: getValorElemento('veh-marca').trim(),
    modelo: getValorElemento('veh-modelo').trim(),
    anio: parseInt(getValorElemento('veh-anio'), 10),
    placas: getValorElemento('veh-placas').trim(),
    kilometraje: parseInt(getValorElemento('veh-km'), 10) || 0
  };

  const method = vehId ? 'PUT' : 'POST';
  const url = vehId ? `/api/vehiculos/${Number(vehId)}` : '/api/vehiculos';

  try {
    const res = await fetchSeguro(url, { method, body: JSON.stringify(data) });
    const result = await leerJsonSeguro(res);
    if (res.ok) {
      cerrarModales();
      mostrarToast(result.message || 'Vehículo guardado.', 'success');
      await recargarClienteYVistaActual();
      cargarAlertasMantenimiento();
    } else {
      mostrarToast(result.error || 'Error al guardar vehículo.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error(err);
      mostrarToast('Error de conexión al guardar el vehículo.', 'error');
    }
  }
}

export async function eliminarVehiculoActual() {
  if (state.rolUsuario !== 'admin' || !state.vehiculoSeleccionadoId) return;
  const veh = buscarVehiculoEnGlobal(state.vehiculoSeleccionadoId);
  if (!veh) return;

  const confirmado = await confirmarAccion({
    titulo: 'Eliminar vehículo',
    mensaje: `¿Seguro que deseas eliminar ${veh.marca} ${veh.modelo} (${veh.placas}) y todo su historial de órdenes? El stock descontado se devolverá automáticamente.`,
    textoConfirmar: 'Sí, eliminar vehículo',
    peligroso: true
  });
  if (!confirmado) return;

  try {
    const res = await fetchSeguro(`/api/vehiculos/${Number(veh.id)}`, { method: 'DELETE' });
    const data = await leerJsonSeguro(res);
    if (res.ok) {
      state.vehiculoSeleccionadoId = null;
      mostrarToast(data.message || 'Vehículo eliminado.', 'success');
      await cargarExpedienteCompleto(state.clienteActualId, true);
      cargarAlertasMantenimiento();
      cargarInventario(false);
    } else {
      mostrarToast(data.error || 'No se pudo eliminar el vehículo.', 'error');
    }
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error eliminando vehículo:', err);
      mostrarToast('Error de conexión al eliminar el vehículo.', 'error');
    }
  }
}
