import { state } from './state.js';
import { fetchSeguro } from './api.js';
import {
  obtenerFechaLocalISO,
  sumarMesesFechaISO,
  formatearMoneda,
  calcularTotalesOrdenFrontend,
  getValorElemento,
  setValorElemento,
  parseRefacciones,
  parseEvidencias,
  esUrlImagenSegura,
  leerJsonSeguro,
  escapeHtml,
  comprimirImagenArchivo
} from './utils.js';
import { cerrarModales, confirmarAccion, mostrarToast } from './ui.js';
import {
  cargarInventario,
  poblarSelectorInventarioOrden,
  actualizarLimiteCantidadInventario,
  actualizarAvisoStockModal
} from './inventario.js';
import { cargarPaquetes, poblarSelectorPaquetesOrden } from './paquetes.js';
import { cargarAlertasMantenimiento, cargarPostServicio } from './alertas.js';
import { cargarListaMecanicos, poblarSelectMecanicoFormulario } from './mecanicos.js';

let callbacksServicio = {
  recargarClienteActual: null,
  recargarPatio: null
};
const paquetesAplicadosEnModal = new Set();

export function registrarCallbacksServicio(cbs) {
  callbacksServicio = { ...callbacksServicio, ...cbs };
}

export function establecerFechaProxima(meses) {
  const fechaBaseInput = getValorElemento('srv-fecha');
  setValorElemento('srv-proximo-fecha', sumarMesesFechaISO(fechaBaseInput, meses));
}

// --- LÓGICA DE REFACCIONES DINÁMICAS ---
export function agregarRefaccionDinamica() {
  const nombreInput = document.getElementById('ref-nombre');
  const precioInput = document.getElementById('ref-precio');
  const descripcion = nombreInput.value.trim();
  const precio = Math.max(0, parseFloat(precioInput.value) || 0);

  if (!descripcion) {
    mostrarToast('Ingresa una descripción o nombre para la refacción.', 'warning');
    return;
  }

  if (!Array.isArray(state.refaccionesTemporales)) state.refaccionesTemporales = [];
  state.refaccionesTemporales.push({ descripcion, precio });
  nombreInput.value = '';
  precioInput.value = '';
  nombreInput.focus();

  renderizarRefaccionesFormulario();
}

export function eliminarRefaccionDinamica(index) {
  if (!Array.isArray(state.refaccionesTemporales)) state.refaccionesTemporales = [];
  state.refaccionesTemporales.splice(index, 1);
  renderizarRefaccionesFormulario();
}

export function renderizarRefaccionesFormulario() {
  const contenedor = document.getElementById('lista-refacciones');
  if (!contenedor) return;
  contenedor.innerHTML = '';
  let totalPiezas = 0;

  const listaSegura = Array.isArray(state.refaccionesTemporales) ? state.refaccionesTemporales : [];
  listaSegura.forEach((item, index) => {
    const precioItem = Number(item.precio) || 0;
    const esInv = Number(item.producto_id) > 0;
    const cant = Math.max(1, parseInt(item.cantidad, 10) || 1);
    const unit = item.precio_unitario !== undefined ? Number(item.precio_unitario) : precioItem / cant;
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
        <button type="button" class="ref-item-btn-del" data-action="eliminar-refaccion" data-index="${index}" title="Quitar refacción">❌</button>
      </div>
    `;
    contenedor.appendChild(div);
  });

  setValorElemento('srv-costo-piezas', totalPiezas.toFixed(2));
  calcularTotalesFormulario();
  actualizarAvisoStockModal();
  actualizarLimiteCantidadInventario();
}

export function calcularTotalesFormulario() {
  const tot = calcularTotalesOrdenFrontend({
    costo_piezas: Math.max(0, parseFloat(getValorElemento('srv-costo-piezas')) || 0),
    costo_mano_obra: Math.max(0, parseFloat(getValorElemento('srv-costo-obra')) || 0),
    descuento: Math.max(0, parseFloat(getValorElemento('srv-descuento')) || 0),
    aplicar_iva: Boolean(document.getElementById('srv-aplicar-iva')?.checked),
    tasa_iva: parseFloat(getValorElemento('srv-tasa-iva', '16')) || 16
  });
  setValorElemento('srv-iva-preview', formatearMoneda(tot.monto_iva));
  setValorElemento('srv-total-preview', formatearMoneda(tot.total_orden));
}

// --- EVIDENCIA FOTOGRÁFICA (SIN HUÉRFANOS NI BORRADO PREMATURO AL CANCELAR) ---
export async function subirEvidenciasSeleccionadas() {
  const inputFile = document.getElementById('evi-archivo');
  const estadoEl = document.getElementById('evi-estado-subida');
  const btnSubir = document.getElementById('btn-subir-evidencia');
  const tipo = getValorElemento('evi-tipo', 'Recepción');
  const descripcion = getValorElemento('evi-descripcion').trim();

  if (!inputFile || !inputFile.files || inputFile.files.length === 0) {
    mostrarToast('Selecciona una o más fotografías antes de presionar "Subir Foto(s)".', 'warning');
    return;
  }

  if (state.evidenciasTemporales.length + inputFile.files.length > 20) {
    mostrarToast('Máximo 20 fotografías por orden de servicio.', 'warning');
    return;
  }

  btnSubir.disabled = true;
  estadoEl.innerText = 'Optimizando y subiendo...';

  try {
    const archivos = Array.from(inputFile.files);
    let subidasExitosas = 0;
    for (let i = 0; i < archivos.length; i++) {
      estadoEl.innerText = `Subiendo foto ${i + 1} de ${archivos.length}...`;
      const maxAncho = state.infraConfigGlobal.cloudinaryActivo ? 1280 : 900;
      const calidad = state.infraConfigGlobal.cloudinaryActivo ? 0.78 : 0.65;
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
        mostrarToast(data.error || 'Error subiendo una de las fotos.', 'error');
        continue;
      }

      subidasExitosas += 1;
      const publicId = data.public_id || null;
      if (publicId) {
        state.evidenciasSubidasEnSesion.push(publicId);
      }

      state.evidenciasTemporales.push({
        url: data.url,
        public_id: publicId,
        tipo: data.tipo || tipo,
        descripcion: data.descripcion || descripcion,
        fecha: data.fecha || obtenerFechaLocalISO()
      });
    }

    inputFile.value = '';
    setValorElemento('evi-descripcion', '');
    if (subidasExitosas > 0) {
      estadoEl.innerText = state.infraConfigGlobal.cloudinaryActivo
        ? `✔ ${subidasExitosas} foto(s) subida(s) a Cloudinary (recuerda guardar la orden)`
        : `✔ ${subidasExitosas} foto(s) guardada(s) (modo temporal)`;
    } else {
      estadoEl.innerText = '❌ No se pudo subir ninguna fotografía.';
    }
    renderizarEvidenciasFormulario();
  } catch (err) {
    console.error('Error en subida de evidencia:', err);
    estadoEl.innerText = '❌ Error al subir';
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      mostrarToast(`Error al subir fotografía: ${err.message}`, 'error');
    }
  } finally {
    btnSubir.disabled = false;
  }
}

export async function eliminarEvidenciaTemporal(index) {
  const item = state.evidenciasTemporales[index];
  if (!item) return;

  if (item.public_id) {
    const idxNueva = state.evidenciasSubidasEnSesion.indexOf(item.public_id);
    if (idxNueva !== -1) {
      // Era una foto recién subida en esta sesión (no guardada en BD todavía): se limpia de inmediato
      state.evidenciasSubidasEnSesion.splice(idxNueva, 1);
      fetchSeguro('/api/evidencias/eliminar', {
        method: 'POST',
        body: JSON.stringify({ public_id: item.public_id })
      }).catch(() => {});
    } else {
      // Era una foto ya guardada en BD: se encola para borrar en Cloudinary SOLO cuando el usuario presione Guardar
      state.evidenciasEliminadasPendientes.push(item.public_id);
    }
  }

  state.evidenciasTemporales.splice(index, 1);
  renderizarEvidenciasFormulario();
}

export function limpiarEvidenciasTemporalesSiCancelado() {
  const huerfanas = [...state.evidenciasSubidasEnSesion];
  state.evidenciasSubidasEnSesion = [];
  state.evidenciasEliminadasPendientes = [];

  if (huerfanas.length > 0 && state.token) {
    huerfanas.forEach((publicId) => {
      fetchSeguro('/api/evidencias/eliminar', {
        method: 'POST',
        body: JSON.stringify({ public_id: publicId })
      }).catch(() => {});
    });
  }
}

export function renderizarEvidenciasFormulario() {
  const cont = document.getElementById('lista-evidencias');
  if (!cont) return;

  if (!Array.isArray(state.evidenciasTemporales) || state.evidenciasTemporales.length === 0) {
    cont.innerHTML =
      '<p style="grid-column: 1 / -1; font-size: 0.8rem; color: var(--text-muted); margin-top: 4px;">Sin fotografías adjuntas en esta orden.</p>';
    return;
  }

  cont.innerHTML = state.evidenciasTemporales
    .map((evi, idx) => {
      const urlSegura = esUrlImagenSegura(evi.url) ? evi.url : '';
      const captionTexto = `${evi.tipo || 'Foto'}${evi.descripcion ? ' — ' + evi.descripcion : ''}`;
      return `
        <div class="evidence-thumb">
          <button type="button" class="evidence-del-btn" title="Quitar foto" data-action="eliminar-evidencia" data-index="${idx}">✖</button>
          <img loading="lazy" class="js-lightbox-trigger" src="${escapeHtml(urlSegura)}" alt="${escapeHtml(evi.tipo)}" data-lightbox-url="${escapeHtml(urlSegura)}" data-lightbox-caption="${escapeHtml(captionTexto)}">
          <div class="evidence-thumb-meta">
            <strong>${escapeHtml(evi.tipo || 'Foto')}</strong>
            <span>${escapeHtml(evi.descripcion || evi.fecha || '')}</span>
          </div>
        </div>
      `;
    })
    .join('');
}

// --- MODAL Y CRUD DE ÓRDENES ---
export function abrirModalServicio(vehiculoId = null, servicio = null, prefill = null) {
  const form = document.getElementById('form-servicio');
  if (form) form.reset();
  state.refaccionesTemporales = [];
  state.evidenciasTemporales = [];
  state.evidenciasSubidasEnSesion = [];
  state.evidenciasEliminadasPendientes = [];
  state.servicioEditandoStockOriginal = new Map();
  state.citaOrigenOrdenId = !servicio && prefill?.citaId ? Number(prefill.citaId) : null;
  paquetesAplicadosEnModal.clear();

  const estadoSubidaEl = document.getElementById('evi-estado-subida');
  if (estadoSubidaEl) estadoSubidaEl.innerText = '';

  const vehIdEfectivo = servicio ? servicio.vehiculo_id : vehiculoId;
  const vehiculoObj = (state.clienteDataGlobal?.vehiculos || []).find(
    v => Number(v.id) === Number(vehIdEfectivo)
  );

  // Evitar abrir "Nueva Orden" si este vehículo ya tiene otra orden con saldo pendiente por pagar
  if (!servicio && vehiculoObj && Array.isArray(vehiculoObj.servicios)) {
    const ordenPorPagar = vehiculoObj.servicios.find(s => {
      if (s.estado === 'Cotización') return false;
      const totalO = calcularTotalesOrdenFrontend(s).total_orden;
      const pagadoO = Number(s.total_pagado) || 0;
      return totalO - pagadoO > 0.009;
    });
    if (ordenPorPagar) {
      const saldoO = Math.max(
        0,
        calcularTotalesOrdenFrontend(ordenPorPagar).total_orden - (Number(ordenPorPagar.total_pagado) || 0)
      );
      mostrarToast(
        `No puedes crear una nueva orden para este vehículo: la orden #${Number(ordenPorPagar.id)} (${ordenPorPagar.estado}) tiene un saldo pendiente de ${formatearMoneda(saldoO)}. Liquídala primero.`,
        'warning',
        6000
      );
      return;
    }
  }

  const chkIva = document.getElementById('srv-aplicar-iva');

  if (servicio) {
    document.getElementById('modal-srv-titulo').innerText = 'Editar Orden de Servicio / Cotización';
    setValorElemento('srv-id', servicio.id);
    setValorElemento('srv-vehiculo-id', servicio.vehiculo_id);
    setValorElemento('srv-fecha', servicio.fecha || obtenerFechaLocalISO());
    setValorElemento(
      'srv-km-ingreso',
      Number(servicio.kilometraje_ingreso) || (vehiculoObj ? Number(vehiculoObj.kilometraje) || '' : '')
    );
    setValorElemento('srv-diagnostico', servicio.diagnostico || '');
    setValorElemento('srv-trabajo', servicio.trabajo_realizado || '');
    setValorElemento('srv-costo-obra', servicio.costo_mano_obra || 0);
    setValorElemento('srv-descuento', Number(servicio.descuento) || 0);
    if (chkIva) chkIva.checked = Number(servicio.aplicar_iva) === 1;
    setValorElemento('srv-tasa-iva', Number(servicio.tasa_iva) === 8 ? '8' : '16');
    setValorElemento('srv-estado', servicio.estado || 'En Proceso');
    poblarSelectMecanicoFormulario('srv-mecanico', servicio.mecanico_asignado || '', 'srv-mecanico-hint');
    const pctComRaw = Number(servicio.porcentaje_comision);
    setValorElemento('srv-comision-pct', pctComRaw < 0 ? '0' : pctComRaw > 0 ? String(pctComRaw) : '');
    setValorElemento('srv-proximo-fecha', servicio.proximo_servicio_fecha || '');
    setValorElemento('srv-proximo-km', servicio.proximo_servicio_km || '');
    setValorElemento('srv-proximo-motivo', servicio.proximo_motivo || '');

    state.refaccionesTemporales = parseRefacciones(servicio.refacciones);
    const costoPiezasGuardado = Math.max(0, Number(servicio.costo_piezas) || 0);
    if (state.refaccionesTemporales.length === 0 && costoPiezasGuardado > 0) {
      state.refaccionesTemporales = [
        {
          descripcion: 'Refacciones y consumibles (General)',
          precio: costoPiezasGuardado
        }
      ];
    }
    if (Number(servicio.stock_descontado) === 1) {
      state.refaccionesTemporales.forEach(item => {
        const prodId = Number(item.producto_id);
        if (prodId > 0) {
          const cant = Math.max(1, parseInt(item.cantidad, 10) || 1);
          state.servicioEditandoStockOriginal.set(
            prodId,
            (state.servicioEditandoStockOriginal.get(prodId) || 0) + cant
          );
        }
      });
    }
    state.evidenciasTemporales = parseEvidencias(servicio.evidencias);
  } else {
    document.getElementById('modal-srv-titulo').innerText = prefill?.citaId
      ? `Nueva Orden desde Cita #${Number(prefill.citaId)}`
      : 'Nueva Orden de Servicio / Cotización';
    setValorElemento('srv-id', '');
    setValorElemento('srv-vehiculo-id', vehiculoId);
    setValorElemento('srv-fecha', obtenerFechaLocalISO());
    setValorElemento(
      'srv-km-ingreso',
      vehiculoObj && Number(vehiculoObj.kilometraje) > 0 ? Number(vehiculoObj.kilometraje) : ''
    );
    setValorElemento('srv-diagnostico', prefill?.diagnostico || '');
    setValorElemento('srv-trabajo', prefill?.trabajo_realizado || '');
    setValorElemento('srv-costo-obra', 0);
    setValorElemento('srv-descuento', 0);
    if (chkIva) chkIva.checked = false;
    setValorElemento('srv-tasa-iva', '16');
    setValorElemento('srv-estado', 'Cotización');
    poblarSelectMecanicoFormulario('srv-mecanico', prefill?.mecanico_asignado || '', 'srv-mecanico-hint');
    setValorElemento('srv-comision-pct', '');
    setValorElemento('srv-proximo-fecha', '');
    setValorElemento('srv-proximo-km', '');
    setValorElemento('srv-proximo-motivo', '');
  }

  poblarSelectorInventarioOrden();
  poblarSelectorPaquetesOrden();
  cargarInventario(false);
  cargarPaquetes(false);
  renderizarRefaccionesFormulario();
  renderizarEvidenciasFormulario();
  document.getElementById('modal-servicio')?.classList.remove('hidden');
}

// Aplica un paquete reutilizable al formulario actual de orden en 1 clic
export async function aplicarPaqueteEnModalOrden() {
  const pkgId = parseInt(getValorElemento('srv-paquete-select'), 10);
  if (Number.isNaN(pkgId) || pkgId <= 0) {
    mostrarToast('Selecciona un paquete de servicio primero.', 'warning');
    return;
  }

  const pkg = state.paquetesGlobal.find(p => Number(p.id) === pkgId);
  if (!pkg) {
    mostrarToast('Paquete no encontrado.', 'error');
    return;
  }

  if (paquetesAplicadosEnModal.has(pkgId)) {
    const repetir = await confirmarAccion({
      titulo: 'Paquete ya aplicado',
      mensaje: `El paquete "${pkg.nombre}" ya fue aplicado a esta orden. ¿Deseas volver a sumar su mano de obra y refacciones?`,
      textoConfirmar: 'Sí, sumar de nuevo'
    });
    if (!repetir) {
      setValorElemento('srv-paquete-select', '');
      return;
    }
  }

  if (pkg.descripcion_diagnostico && !getValorElemento('srv-diagnostico').trim()) {
    setValorElemento('srv-diagnostico', pkg.descripcion_diagnostico);
  } else if (pkg.descripcion_diagnostico) {
    const actual = getValorElemento('srv-diagnostico').trim();
    if (!actual.includes(pkg.descripcion_diagnostico)) {
      setValorElemento('srv-diagnostico', `${actual} + ${pkg.descripcion_diagnostico}`);
    }
  }

  if (pkg.trabajo_realizado) {
    const trabActual = getValorElemento('srv-trabajo').trim();
    if (!trabActual) {
      setValorElemento('srv-trabajo', pkg.trabajo_realizado);
    } else if (!trabActual.includes(pkg.trabajo_realizado)) {
      setValorElemento('srv-trabajo', `${trabActual}\n${pkg.trabajo_realizado}`);
    }
  }

  const obraActual = Math.max(0, parseFloat(getValorElemento('srv-costo-obra')) || 0);
  setValorElemento('srv-costo-obra', (obraActual + (Number(pkg.costo_mano_obra) || 0)).toFixed(2));

  if (!Array.isArray(state.refaccionesTemporales)) state.refaccionesTemporales = [];
  const refsPkg = Array.isArray(pkg.refacciones) ? pkg.refacciones : [];
  const alertasStock = [];
  refsPkg.forEach(item => {
    const prodId = Number(item.producto_id);
    if (prodId > 0) {
      const prodInv = state.inventarioGlobal.find(p => Number(p.id) === prodId);
      const cant = Math.max(1, parseInt(item.cantidad, 10) || 1);
      const unit = prodInv ? Number(prodInv.precio) || 0 : Number(item.precio_unitario) || 0;
      const desc = prodInv ? prodInv.nombre : item.descripcion;
      const existente = state.refaccionesTemporales.find(r => Number(r.producto_id) === prodId);
      let cantidadFinal = cant;
      if (existente) {
        existente.cantidad = (parseInt(existente.cantidad, 10) || 1) + cant;
        existente.precio_unitario = unit;
        existente.precio = Number((existente.cantidad * unit).toFixed(2));
        cantidadFinal = existente.cantidad;
      } else {
        state.refaccionesTemporales.push({
          producto_id: prodId,
          descripcion: desc,
          cantidad: cant,
          precio_unitario: unit,
          precio: Number((unit * cant).toFixed(2))
        });
      }
      if (prodInv) {
        const stockOriginal = state.servicioEditandoStockOriginal.get(prodId) || 0;
        const disponible = (Number(prodInv.cantidad) || 0) + stockOriginal;
        if (cantidadFinal > disponible) {
          alertasStock.push(`${desc} (req: ${cantidadFinal}, disp: ${disponible})`);
        }
      }
    } else {
      state.refaccionesTemporales.push({
        descripcion: item.descripcion,
        precio: Number(item.precio) || 0
      });
    }
  });

  // Recordatorio automático sugerido por el paquete
  if (Number(pkg.proximo_meses) > 0 && !getValorElemento('srv-proximo-fecha')) {
    establecerFechaProxima(Number(pkg.proximo_meses));
  }
  if (Number(pkg.proximo_km_delta) > 0 && !getValorElemento('srv-proximo-km')) {
    const kmBase = Math.max(0, parseInt(getValorElemento('srv-km-ingreso'), 10) || 0);
    if (kmBase > 0) {
      setValorElemento('srv-proximo-km', kmBase + Number(pkg.proximo_km_delta));
    }
  }
  if (pkg.proximo_motivo && !getValorElemento('srv-proximo-motivo').trim()) {
    setValorElemento('srv-proximo-motivo', pkg.proximo_motivo);
  }

  paquetesAplicadosEnModal.add(pkgId);
  setValorElemento('srv-paquete-select', '');
  renderizarRefaccionesFormulario();
  if (alertasStock.length > 0) {
    mostrarToast(
      `Paquete "${pkg.nombre}" aplicado con aviso de stock insuficiente: ${alertasStock.join(', ')}.`,
      'warning',
      5500
    );
  } else {
    mostrarToast(`Paquete "${pkg.nombre}" aplicado a la orden.`, 'success', 3000);
  }
}

export async function guardarServicio(e) {
  e.preventDefault();
  const btnGuardar = document.getElementById('btn-guardar-servicio');
  const srvId = getValorElemento('srv-id').trim();
  const vehiculoId = getValorElemento('srv-vehiculo-id').trim();
  const diagnostico = getValorElemento('srv-diagnostico').trim();

  if (!srvId && !vehiculoId) {
    mostrarToast('Error interno: No se detectó el ID del vehículo. Vuelve a abrir "Nueva Orden".', 'error');
    return;
  }

  if (!diagnostico) {
    mostrarToast('Por favor, escribe el Motivo de Ingreso / Falla Reportada antes de guardar.', 'warning');
    document.getElementById('srv-diagnostico')?.focus();
    return;
  }

  const data = {
    vehiculo_id: vehiculoId,
    fecha: getValorElemento('srv-fecha') || obtenerFechaLocalISO(),
    kilometraje_ingreso: Math.max(0, parseInt(getValorElemento('srv-km-ingreso'), 10) || 0),
    diagnostico,
    trabajo_realizado: getValorElemento('srv-trabajo').trim(),
    refacciones: JSON.stringify(Array.isArray(state.refaccionesTemporales) ? state.refaccionesTemporales : []),
    evidencias: JSON.stringify(Array.isArray(state.evidenciasTemporales) ? state.evidenciasTemporales : []),
    costo_piezas: Number(Math.max(0, parseFloat(getValorElemento('srv-costo-piezas')) || 0).toFixed(2)),
    costo_mano_obra: Number(Math.max(0, parseFloat(getValorElemento('srv-costo-obra')) || 0).toFixed(2)),
    descuento: Number(Math.max(0, parseFloat(getValorElemento('srv-descuento')) || 0).toFixed(2)),
    aplicar_iva: Boolean(document.getElementById('srv-aplicar-iva')?.checked),
    tasa_iva: parseFloat(getValorElemento('srv-tasa-iva', '16')) || 16,
    estado: getValorElemento('srv-estado', 'Cotización'),
    mecanico_asignado: getValorElemento('srv-mecanico').trim(),
    porcentaje_comision: getValorElemento('srv-comision-pct').trim(),
    proximo_servicio_fecha: getValorElemento('srv-proximo-fecha'),
    proximo_servicio_km: Math.max(0, parseInt(getValorElemento('srv-proximo-km'), 10) || 0),
    proximo_motivo: getValorElemento('srv-proximo-motivo').trim()
  };

  // Si se entrega una orden de Flotilla con saldo pendiente, avisar explícitamente que quedará a crédito corporativo
  if (data.estado === 'Entregado' && Number(state.clienteDataGlobal?.es_flotilla) === 1) {
    const vehObj = (state.clienteDataGlobal?.vehiculos || []).find(
      (v) => Number(v.id) === Number(vehiculoId)
    );
    const srvPrev = srvId && vehObj
      ? (vehObj.servicios || []).find((s) => Number(s.id) === Number(srvId))
      : null;
    if (!srvPrev || srvPrev.estado !== 'Entregado') {
      const totCalculado = calcularTotalesOrdenFrontend(data).total_orden;
      const pagadoPrev = srvPrev ? Number(srvPrev.total_pagado) || 0 : 0;
      const saldoEntrega = Number(Math.max(0, totCalculado - pagadoPrev).toFixed(2));
      if (saldoEntrega > 0.009) {
        const limCred = Number(state.clienteDataGlobal?.limite_credito) || 0;
        const diasCred = Number(state.clienteDataGlobal?.dias_credito) || 0;
        const saldoCuentaActual = Number(state.clienteDataGlobal?.resumen_cuenta?.saldo_pendiente) || 0;
        const saldoPrevOrden =
          srvPrev && srvPrev.estado !== 'Cotización'
            ? Math.max(0, calcularTotalesOrdenFrontend(srvPrev).total_orden - pagadoPrev)
            : 0;
        const saldoProyectadoFlotilla = Number(
          Math.max(saldoEntrega, saldoCuentaActual - saldoPrevOrden + saldoEntrega).toFixed(2)
        );
        const excedeLimite = limCred > 0 && saldoProyectadoFlotilla > limCred + 0.009;
        const exceso = Number(Math.max(0, saldoProyectadoFlotilla - limCred).toFixed(2));
        const plazoTxt = diasCred > 0 ? ` · ${diasCred} días` : '';

        const okCredito = excedeLimite
          ? await confirmarAccion({
              titulo: '⚠️ Límite de Crédito Excedido — Entrega de Flotilla',
              mensaje: `ATENCIÓN: La flotilla "${state.clienteDataGlobal.nombre}" excede su límite de crédito autorizado.\n\n• Saldo de esta orden: ${formatearMoneda(saldoEntrega)} (Total: ${formatearMoneda(totCalculado)} · Pagado: ${formatearMoneda(pagadoPrev)})\n• Saldo total acumulado de la flotilla: ${formatearMoneda(saldoProyectadoFlotilla)}\n• Límite autorizado: ${formatearMoneda(limCred)}${plazoTxt}\n• Exceso sobre el límite: +${formatearMoneda(exceso)}\n\nPuedes cancelar para registrar un abono primero, o confirmar si autorizas entregar el vehículo excediendo el crédito.`,
              textoConfirmar: 'Autorizar entrega excediendo crédito',
              peligroso: true
            })
          : await confirmarAccion({
              titulo: '🏢 Entregar Flotilla a Crédito',
              mensaje: `Esta orden de la flotilla "${state.clienteDataGlobal.nombre}" tiene un saldo pendiente de ${formatearMoneda(saldoEntrega)} (Total: ${formatearMoneda(totCalculado)} · Pagado: ${formatearMoneda(pagadoPrev)}).${limCred > 0 ? `\nSaldo acumulado de flotilla: ${formatearMoneda(saldoProyectadoFlotilla)} de ${formatearMoneda(limCred)} autorizados${plazoTxt}.` : ''}\nSe registrará como entregada a crédito corporativo. ¿Confirmas continuar?`,
              textoConfirmar: 'Sí, entregar a crédito'
            });
        if (!okCredito) return;
      }
    }
  }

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
      // Ya guardado: eliminar de Cloudinary las fotos removidas y limpiar tracking de sesión
      const aEliminarEnNube = [...state.evidenciasEliminadasPendientes];
      state.evidenciasSubidasEnSesion = [];
      state.evidenciasEliminadasPendientes = [];

      aEliminarEnNube.forEach((publicId) => {
        fetchSeguro('/api/evidencias/eliminar', {
          method: 'POST',
          body: JSON.stringify({ public_id: publicId })
        }).catch(() => {});
      });

      cerrarModales();

      // Si esta orden nació desde el botón "Crear Orden" de una Cita, marcar la cita como Cumplida automáticamente
      const citaOrigenId = !srvId ? state.citaOrigenOrdenId : null;
      state.citaOrigenOrdenId = null;
      let msgFinal = result.message || 'Orden guardada correctamente.';
      if (citaOrigenId) {
        try {
          const citaRes = await fetchSeguro(`/api/citas/${Number(citaOrigenId)}/estado`, {
            method: 'PUT',
            body: JSON.stringify({ estado: 'Cumplida' })
          });
          if (citaRes.ok) {
            msgFinal = `Orden #${result.id || ''} registrada y Cita #${citaOrigenId} marcada como Cumplida.`;
          }
        } catch (e) {}
      }
      mostrarToast(msgFinal, 'success', 4000);

      if (callbacksServicio.recargarClienteActual) {
        await callbacksServicio.recargarClienteActual();
      }
      if (callbacksServicio.recargarPatio) {
        callbacksServicio.recargarPatio();
      }
      if (callbacksServicio.recargarCitas) {
        callbacksServicio.recargarCitas();
      }
      cargarAlertasMantenimiento();
      cargarPostServicio();
      cargarListaMecanicos();
      cargarInventario(state.vistaActual === 'vista-inventario');
    } else {
      mostrarToast(result.error || `No se pudo guardar la orden (Código ${res.status}).`, 'error');
    }
  } catch (err) {
    console.error('Error al guardar orden:', err);
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      mostrarToast(`Error de conexión al guardar la orden: ${err.message}`, 'error');
    }
  } finally {
    if (btnGuardar) {
      btnGuardar.disabled = false;
      btnGuardar.innerText = 'Guardar Orden';
    }
  }
}

export async function aprobarCotizacion(servicioId, recargarEstadoVista = false) {
  const confirmado = await confirmarAccion({
    titulo: 'Aprobar cotización',
    mensaje: '¿Confirmas aprobar esta Cotización y pasarla a "En Proceso"? Se descontará el stock del inventario asociado.',
    textoConfirmar: 'Sí, aprobar'
  });
  if (!confirmado) return;

  try {
    const res = await fetchSeguro(`/api/servicios/${Number(servicioId)}/estado`, {
      method: 'PUT',
      body: JSON.stringify({ estado: 'En Proceso' })
    });
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      mostrarToast(data.error || 'No se pudo aprobar la cotización.', 'error');
      return;
    }

    mostrarToast(data.message || 'Cotización aprobada y pasada a En Proceso.', 'success');
    if (recargarEstadoVista && callbacksServicio.recargarPatio) {
      await callbacksServicio.recargarPatio();
    } else {
      if (callbacksServicio.recargarClienteActual) {
        await callbacksServicio.recargarClienteActual();
      }
      if (callbacksServicio.recargarPatio) {
        callbacksServicio.recargarPatio();
      }
    }
    cargarInventario(false);
  } catch (err) {
    console.error('Error aprobando cotización:', err);
  }
}

export async function eliminarServicioPorId(servicioId) {
  if (state.rolUsuario !== 'admin') {
    mostrarToast('Solo un administrador puede eliminar órdenes de servicio.', 'warning');
    return;
  }

  let deps = { pagos_count: 0, pagos_total: 0, gastos_count: 0, gastos_total: 0 };
  try {
    const depRes = await fetchSeguro(`/api/servicios/${Number(servicioId)}/dependencias`);
    if (depRes.ok) {
      deps = await leerJsonSeguro(depRes);
    }
  } catch (e) {}

  let mensaje =
    '¿Seguro que deseas eliminar esta orden de servicio? Si tenía refacciones descontadas del inventario, las unidades se devolverán automáticamente al stock.';
  if (deps.pagos_count > 0) {
    mensaje += ` Se eliminarán ${deps.pagos_count} pago(s) registrado(s) por ${formatearMoneda(deps.pagos_total)}.`;
  }
  if (deps.gastos_count > 0) {
    mensaje += ` Esta orden tiene ${deps.gastos_count} gasto(s) ligado(s) por ${formatearMoneda(deps.gastos_total)}. Elige abajo si deseas eliminarlos junto con la orden o conservarlos como Gasto General.`;
  }

  const resConfirm = await confirmarAccion({
    titulo: `Eliminar orden #${Number(servicioId)}`,
    mensaje,
    textoConfirmar: 'Sí, eliminar orden',
    peligroso: true,
    checkboxTexto:
      deps.gastos_count > 0
        ? `También eliminar los ${deps.gastos_count} gasto(s) ligado(s) a esta orden (${formatearMoneda(deps.gastos_total)}). Si lo desmarcas, pasarán a "Gasto General".`
        : '',
    checkboxDefault: true,
    retornarDetalle: true
  });
  if (!resConfirm?.confirmado) return;

  const eliminarGastos = deps.gastos_count > 0 && Boolean(resConfirm.checkboxMarcado);

  try {
    const res = await fetchSeguro(
      `/api/servicios/${Number(servicioId)}?eliminar_gastos=${eliminarGastos ? '1' : '0'}`,
      { method: 'DELETE' }
    );
    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      mostrarToast(data.error || 'No se pudo eliminar la orden.', 'error');
      return;
    }

    mostrarToast(data.message || 'Orden eliminada.', 'success', 4800);
    if (callbacksServicio.recargarClienteActual) {
      await callbacksServicio.recargarClienteActual();
    }
    if (callbacksServicio.recargarPatio) {
      callbacksServicio.recargarPatio();
    }
    cargarAlertasMantenimiento();
    cargarPostServicio();
    cargarInventario(false);
  } catch (err) {
    if (err.message !== 'No autorizado' && err.message !== 'Sin permisos') {
      console.error('Error eliminando orden:', err);
      mostrarToast('Error de conexión al eliminar la orden.', 'error');
    }
  }
}
