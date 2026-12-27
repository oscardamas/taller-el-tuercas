const express = require('express');
const { ESTADOS_VALIDOS, METODOS_PAGO_VALIDOS } = require('../config/env');
const { queryDB } = require('../db');
const { verificarToken, verificarAdmin } = require('../middleware/auth');
const {
  esFechaISOSimple,
  calcularSegundosTotalesServicio,
  calcularTotalesOrden
} = require('../utils/validators');

const router = express.Router();

const MAX_ORDENES_REPORTE_DETALLE = 5000;

// Reportes financieros, cobros por método de pago, tiempos y comisiones por mecánico (solo admin)
router.get('/api/reportes/financiero', verificarToken, verificarAdmin, async (req, res) => {
  const desdeRaw = String(req.query.desde || '').trim();
  const hastaRaw = String(req.query.hasta || '').trim();
  const estado = String(req.query.estado || 'todos').trim();
  const mecanicoFiltro = String(req.query.mecanico || 'todos').trim();

  if (desdeRaw && !esFechaISOSimple(desdeRaw)) {
    return res.status(400).json({ error: 'Fecha "desde" inválida. Usa formato AAAA-MM-DD.' });
  }
  if (hastaRaw && !esFechaISOSimple(hastaRaw)) {
    return res.status(400).json({ error: 'Fecha "hasta" inválida. Usa formato AAAA-MM-DD.' });
  }
  if (estado && estado !== 'todos' && !ESTADOS_VALIDOS.includes(estado)) {
    return res.status(400).json({ error: 'Estado de filtro inválido.' });
  }

  const condiciones = ['s.taller_id = $1'];
  const params = [req.tallerId];

  if (desdeRaw) {
    params.push(desdeRaw);
    condiciones.push(`s.fecha >= $${params.length}`);
  }
  if (hastaRaw) {
    params.push(hastaRaw);
    condiciones.push(`s.fecha <= $${params.length}`);
  }
  if (estado && estado !== 'todos' && ESTADOS_VALIDOS.includes(estado)) {
    params.push(estado);
    condiciones.push(`s.estado = $${params.length}`);
  }
  if (mecanicoFiltro && mecanicoFiltro !== 'todos') {
    if (mecanicoFiltro === '__SIN_ASIGNAR__') {
      condiciones.push(`(s.mecanico_asignado IS NULL OR TRIM(s.mecanico_asignado) = '')`);
    } else {
      params.push(mecanicoFiltro.toLowerCase());
      condiciones.push(`LOWER(TRIM(COALESCE(s.mecanico_asignado, ''))) = $${params.length}`);
    }
  }

  const whereSQL = `WHERE ${condiciones.join(' AND ')}`;

  // Pagos filtrados por fecha real de cobro (p.fecha) + mismo taller/estado/mecánico
  const pagosCond = ['p.taller_id = $1', 's.taller_id = $1'];
  const pagosParams = [req.tallerId];
  if (desdeRaw) {
    pagosParams.push(desdeRaw);
    pagosCond.push(`p.fecha >= $${pagosParams.length}`);
  }
  if (hastaRaw) {
    pagosParams.push(hastaRaw);
    pagosCond.push(`p.fecha <= $${pagosParams.length}`);
  }
  if (estado !== 'todos') {
    pagosParams.push(estado);
    pagosCond.push(`s.estado = $${pagosParams.length}`);
  } else {
    pagosCond.push(`s.estado != 'Cotización'`);
  }
  if (mecanicoFiltro && mecanicoFiltro !== 'todos') {
    if (mecanicoFiltro === '__SIN_ASIGNAR__') {
      pagosCond.push(`(s.mecanico_asignado IS NULL OR TRIM(s.mecanico_asignado) = '')`);
    } else {
      pagosParams.push(mecanicoFiltro.toLowerCase());
      pagosCond.push(`LOWER(TRIM(COALESCE(s.mecanico_asignado, ''))) = $${pagosParams.length}`);
    }
  }
  const pagosWhereSQL = `WHERE ${pagosCond.join(' AND ')}`;

  // Gastos: aislados al taller_id actual
  const filtradoPorDimension = estado !== 'todos' || (mecanicoFiltro && mecanicoFiltro !== 'todos');
  const gastosCond = ['g.taller_id = $1'];
  const gastosParams = [req.tallerId];
  if (desdeRaw) {
    gastosParams.push(desdeRaw);
    gastosCond.push(`g.fecha >= $${gastosParams.length}`);
  }
  if (hastaRaw) {
    gastosParams.push(hastaRaw);
    gastosCond.push(`g.fecha <= $${gastosParams.length}`);
  }
  if (filtradoPorDimension) {
    if (estado !== 'todos') {
      gastosParams.push(estado);
      gastosCond.push(`s.estado = $${gastosParams.length}`);
    }
    if (mecanicoFiltro && mecanicoFiltro !== 'todos') {
      if (mecanicoFiltro === '__SIN_ASIGNAR__') {
        gastosCond.push(`(s.mecanico_asignado IS NULL OR TRIM(s.mecanico_asignado) = '')`);
      } else {
        gastosParams.push(mecanicoFiltro.toLowerCase());
        gastosCond.push(`LOWER(TRIM(COALESCE(s.mecanico_asignado, ''))) = $${gastosParams.length}`);
      }
    }
  }
  const gastosWhereSQL = `WHERE ${gastosCond.join(' AND ')}`;
  const gastosFromSQL = filtradoPorDimension
    ? 'FROM gastos_taller g JOIN servicios s ON g.servicio_id = s.id AND s.taller_id = g.taller_id'
    : 'FROM gastos_taller g';

  try {
    const [cfgRows, mecsRows, ordenes, pagosRows, gastosRows] = await Promise.all([
      queryDB('SELECT comision_mecanico_default FROM configuracion WHERE taller_id = $1 LIMIT 1', [req.tallerId]),
      queryDB('SELECT nombre, porcentaje_comision FROM mecanicos WHERE taller_id = $1', [req.tallerId]),
      queryDB(
        `SELECT s.id AS servicio_id, s.fecha, s.diagnostico, s.trabajo_realizado, s.costo_piezas, s.costo_mano_obra,
                s.descuento, s.aplicar_iva, s.tasa_iva, s.monto_iva,
                s.estado, s.refacciones, s.creado_por, s.editado_por, s.kilometraje_ingreso, s.mecanico_asignado,
                s.tiempo_inicio, s.tiempo_segundos, s.porcentaje_comision,
                COALESCE((SELECT SUM(p.monto) FROM pagos_servicio p WHERE p.servicio_id = s.id AND p.taller_id = s.taller_id), 0) AS total_pagado,
                v.id AS vehiculo_id, v.marca, v.modelo, v.anio, v.placas,
                c.id AS cliente_id, c.nombre AS cliente_nombre, c.telefono AS cliente_telefono, c.es_flotilla
         FROM servicios s
         JOIN vehiculos v ON s.vehiculo_id = v.id
         JOIN clientes c ON v.cliente_id = c.id
         ${whereSQL}
         ORDER BY s.fecha DESC, s.id DESC`,
        params
      ),
      queryDB(
        `SELECT p.metodo_pago, COUNT(*) AS cantidad, COALESCE(SUM(p.monto), 0) AS total
         FROM pagos_servicio p
         JOIN servicios s ON p.servicio_id = s.id
         JOIN vehiculos v ON s.vehiculo_id = v.id
         JOIN clientes c ON v.cliente_id = c.id
         ${pagosWhereSQL}
         GROUP BY p.metodo_pago`,
        pagosParams
      ),
      queryDB(
        `SELECT g.categoria, COUNT(*) AS cantidad, COALESCE(SUM(g.monto), 0) AS total
         ${gastosFromSQL}
         ${gastosWhereSQL}
         GROUP BY g.categoria
         ORDER BY total DESC`,
        gastosParams
      )
    ]);

    const comisionDefault = Number(cfgRows[0]?.comision_mecanico_default) || 0;
    const comisionPorMecanico = new Map();
    const nombreCanonicoMecanico = new Map();
    (Array.isArray(mecsRows) ? mecsRows : []).forEach((m) => {
      const nombreLimpio = String(m.nombre || '').trim();
      const clave = nombreLimpio.toLowerCase();
      const pct = Number(m.porcentaje_comision) || 0;
      if (clave) {
        if (!nombreCanonicoMecanico.has(clave)) nombreCanonicoMecanico.set(clave, nombreLimpio);
        if (pct > 0) comisionPorMecanico.set(clave, pct);
      }
    });

    let totalIngresos = 0;
    let totalPiezas = 0;
    let totalManoObra = 0;
    let totalDescuentos = 0;
    let totalIva = 0;
    let totalOrdenesReales = 0;
    let cotizacionesCantidad = 0;
    let cotizacionesMonto = 0;
    let totalCobrado = 0;
    let totalSaldoPendiente = 0;
    let totalComisiones = 0;
    let totalSegundosTrabajados = 0;

    const porEstadoMap = {};
    ESTADOS_VALIDOS.forEach(est => {
      porEstadoMap[est] = { estado: est, cantidad: 0, piezas: 0, mano_obra: 0, total: 0 };
    });

    const porMetodoPagoMap = {};
    METODOS_PAGO_VALIDOS.forEach(m => {
      porMetodoPagoMap[m] = { metodo_pago: m, cantidad: 0, total: 0 };
    });
    pagosRows.forEach(p => {
      const m = p.metodo_pago || 'Efectivo';
      if (!porMetodoPagoMap[m]) {
        porMetodoPagoMap[m] = { metodo_pago: m, cantidad: 0, total: 0 };
      }
      const montoMetodo = Number(p.total) || 0;
      porMetodoPagoMap[m].cantidad += Number(p.cantidad) || 0;
      porMetodoPagoMap[m].total += montoMetodo;
      totalCobrado += montoMetodo;
    });

    const porUsuarioMap = {};
    const porMecanicoMap = {};
    const comisionPorOrdenId = new Map();
    const topRefaccionesMap = {};
    const seriesCrudas = [];
    const ahoraMs = Date.now();

    ordenes.forEach(o => {
      const tot = calcularTotalesOrden(o);
      const piezas = tot.costo_piezas;
      const obra = tot.costo_mano_obra;
      const total = tot.total_orden;
      const pagado = Number(o.total_pagado) || 0;
      const saldo = Math.max(0, total - pagado);
      const est = o.estado || 'En Proceso';

      if (!porEstadoMap[est]) {
        porEstadoMap[est] = { estado: est, cantidad: 0, piezas: 0, mano_obra: 0, total: 0 };
      }
      porEstadoMap[est].cantidad += 1;
      porEstadoMap[est].piezas += piezas;
      porEstadoMap[est].mano_obra += obra;
      porEstadoMap[est].total += total;

      const esCotizacion = est === 'Cotización';
      if (esCotizacion) {
        cotizacionesCantidad += 1;
        cotizacionesMonto += total;
      }

      if (!esCotizacion || estado === 'Cotización') {
        totalOrdenesReales += 1;
        totalPiezas += piezas;
        totalManoObra += obra;
        totalDescuentos += tot.descuento;
        totalIva += tot.monto_iva;
        totalIngresos += total;
        totalSaldoPendiente += saldo;

        const segs = calcularSegundosTotalesServicio(o, ahoraMs);
        totalSegundosTrabajados += segs;

        const mecClave = String(o.mecanico_asignado || '').trim().toLowerCase();
        const pctOrdenRaw = Number(o.porcentaje_comision) || 0;
        const pctMecanico = mecClave ? comisionPorMecanico.get(mecClave) || 0 : 0;
        // -1 = 0% explícito (sin comisión); >0 = override por orden; 0 = hereda % del mecánico o default del taller
        const pctEfectivo =
          pctOrdenRaw < 0 ? 0 : pctOrdenRaw > 0 ? pctOrdenRaw : pctMecanico > 0 ? pctMecanico : comisionDefault;
        const comisionOrden = (obra * pctEfectivo) / 100;
        totalComisiones += comisionOrden;
        comisionPorOrdenId.set(Number(o.servicio_id), {
          comision_pct: Number(pctEfectivo.toFixed(2)),
          comision_monto: Number(comisionOrden.toFixed(2)),
          mecanico_display: mecClave ? nombreCanonicoMecanico.get(mecClave) || String(o.mecanico_asignado).trim() : 'Sin asignar'
        });

        const fechaStr = String(o.fecha || '').trim().slice(0, 10);
        if (esFechaISOSimple(fechaStr)) {
          seriesCrudas.push({ fecha: fechaStr, piezas, mano_obra: obra, total });
        }

        const creador = o.creado_por || 'Sin asignar';
        if (!porUsuarioMap[creador]) {
          porUsuarioMap[creador] = { usuario: creador, ordenes: 0, piezas: 0, mano_obra: 0, total: 0 };
        }
        porUsuarioMap[creador].ordenes += 1;
        porUsuarioMap[creador].piezas += piezas;
        porUsuarioMap[creador].mano_obra += obra;
        porUsuarioMap[creador].total += total;

        const mecanicoNombreRaw = String(o.mecanico_asignado || '').trim();
        const mecanicoKey = mecanicoNombreRaw ? mecanicoNombreRaw.toLowerCase() : '__sin_asignar__';
        const mecanicoDisplay = mecanicoNombreRaw
          ? nombreCanonicoMecanico.get(mecanicoKey) || mecanicoNombreRaw
          : 'Sin asignar';
        if (!porMecanicoMap[mecanicoKey]) {
          porMecanicoMap[mecanicoKey] = {
            mecanico: mecanicoDisplay,
            ordenes: 0,
            piezas: 0,
            mano_obra: 0,
            total: 0,
            segundos_trabajados: 0,
            comision_total: 0
          };
        }
        porMecanicoMap[mecanicoKey].ordenes += 1;
        porMecanicoMap[mecanicoKey].piezas += piezas;
        porMecanicoMap[mecanicoKey].mano_obra += obra;
        porMecanicoMap[mecanicoKey].total += total;
        porMecanicoMap[mecanicoKey].segundos_trabajados += segs;
        porMecanicoMap[mecanicoKey].comision_total += comisionOrden;

        try {
          const refs =
            typeof o.refacciones === 'string'
              ? JSON.parse(o.refacciones)
              : Array.isArray(o.refacciones)
                ? o.refacciones
                : [];
          if (Array.isArray(refs)) {
            refs.forEach(r => {
              const nombreOrig = String(r.descripcion || '').trim();
              if (!nombreOrig) return;
              const clave = nombreOrig.toLowerCase();
              const precio = Number(r.precio) || 0;
              const cantVendida = Math.max(1, parseInt(r.cantidad, 10) || 1);
              if (!topRefaccionesMap[clave]) {
                topRefaccionesMap[clave] = { descripcion: nombreOrig, cantidad: 0, total: 0 };
              }
              topRefaccionesMap[clave].cantidad += cantVendida;
              topRefaccionesMap[clave].total += precio;
            });
          }
        } catch (e) {}
      }
    });

    const MESES_CORTOS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
    const fechasOrdenadas = seriesCrudas.map(s => s.fecha).sort();
    const diasUnicos = new Set(fechasOrdenadas).size;
    let spanDias = 0;
    if (fechasOrdenadas.length >= 2) {
      const fMin = new Date(fechasOrdenadas[0] + 'T00:00:00Z');
      const fMax = new Date(fechasOrdenadas[fechasOrdenadas.length - 1] + 'T00:00:00Z');
      spanDias = Math.round((fMax - fMin) / (1000 * 60 * 60 * 24));
    }
    const granularidad = spanDias <= 45 && diasUnicos <= 31 ? 'dia' : 'mes';
    const tendenciaMap = {};

    seriesCrudas.forEach(item => {
      const clave = granularidad === 'dia' ? item.fecha : item.fecha.slice(0, 7);
      if (!tendenciaMap[clave]) {
        let etiqueta = clave;
        if (granularidad === 'dia') {
          const [, mm, dd] = clave.split('-');
          etiqueta = `${dd}/${mm}`;
        } else {
          const [yyyy, mm] = clave.split('-');
          etiqueta = `${MESES_CORTOS[Math.max(0, parseInt(mm, 10) - 1)] || mm} ${yyyy.slice(2)}`;
        }
        tendenciaMap[clave] = { clave, etiqueta, ordenes: 0, piezas: 0, mano_obra: 0, total: 0 };
      }
      tendenciaMap[clave].ordenes += 1;
      tendenciaMap[clave].piezas += item.piezas;
      tendenciaMap[clave].mano_obra += item.mano_obra;
      tendenciaMap[clave].total += item.total;
    });

    const tendenciaPuntos = Object.values(tendenciaMap)
      .sort((a, b) => a.clave.localeCompare(b.clave))
      .slice(-24)
      .map(p => ({
        ...p,
        piezas: Number(p.piezas.toFixed(2)),
        mano_obra: Number(p.mano_obra.toFixed(2)),
        total: Number(p.total.toFixed(2))
      }));

    const ticketPromedio = totalOrdenesReales > 0 ? totalIngresos / totalOrdenesReales : 0;
    const gastosPorCategoria = (Array.isArray(gastosRows) ? gastosRows : []).map(g => ({
      categoria: g.categoria || 'Administrativo y Otros',
      cantidad: Number(g.cantidad) || 0,
      total: Number((Number(g.total) || 0).toFixed(2))
    }));
    const totalGastos = gastosPorCategoria.reduce((acc, g) => acc + g.total, 0);
    const cantidadGastos = gastosPorCategoria.reduce((acc, g) => acc + g.cantidad, 0);
    const gastosNominaComisiones =
      gastosPorCategoria.find((g) => g.categoria === 'Nómina y Comisiones')?.total || 0;
    // Evita doble conteo si las comisiones ya se registraron como gasto en "Nómina y Comisiones"
    const comisionesPendientesAdicionales = Math.max(0, totalComisiones - gastosNominaComisiones);
    const utilidadNetaCaja = totalCobrado - totalGastos;
    const utilidadOperativa = totalIngresos - totalGastos - comisionesPendientesAdicionales;
    const detalleTruncado = ordenes.length > MAX_ORDENES_REPORTE_DETALLE;
    const ordenesDetalle = detalleTruncado ? ordenes.slice(0, MAX_ORDENES_REPORTE_DETALLE) : ordenes;

    res.json({
      filtros: { desde: desdeRaw, hasta: hastaRaw, estado, mecanico: mecanicoFiltro },
      resumen: {
        total_ingresos: Number(totalIngresos.toFixed(2)),
        total_piezas: Number(totalPiezas.toFixed(2)),
        total_mano_obra: Number(totalManoObra.toFixed(2)),
        total_descuentos: Number(totalDescuentos.toFixed(2)),
        total_iva: Number(totalIva.toFixed(2)),
        total_ordenes: totalOrdenesReales,
        ticket_promedio: Number(ticketPromedio.toFixed(2)),
        cotizaciones_cantidad: cotizacionesCantidad,
        cotizaciones_monto: Number(cotizacionesMonto.toFixed(2)),
        total_cobrado: Number(totalCobrado.toFixed(2)),
        saldo_por_cobrar: Number(totalSaldoPendiente.toFixed(2)),
        total_gastos: Number(totalGastos.toFixed(2)),
        cantidad_gastos: cantidadGastos,
        utilidad_neta_caja: Number(utilidadNetaCaja.toFixed(2)),
        utilidad_operativa: Number(utilidadOperativa.toFixed(2)),
        total_comisiones: Number(totalComisiones.toFixed(2)),
        comisiones_en_gastos: Number(gastosNominaComisiones.toFixed(2)),
        comision_default_pct: comisionDefault,
        total_horas_trabajadas: Number((totalSegundosTrabajados / 3600).toFixed(2)),
        total_registros_filtrados: ordenes.length,
        detalle_truncado: detalleTruncado
      },
      gastos_por_categoria: gastosPorCategoria,
      tendencia: {
        granularidad,
        puntos: tendenciaPuntos
      },
      por_estado: Object.values(porEstadoMap).map(e => ({
        ...e,
        piezas: Number(e.piezas.toFixed(2)),
        mano_obra: Number(e.mano_obra.toFixed(2)),
        total: Number(e.total.toFixed(2))
      })),
      por_metodo_pago: Object.values(porMetodoPagoMap).map(m => ({
        ...m,
        total: Number(m.total.toFixed(2))
      })),
      por_usuario: Object.values(porUsuarioMap)
        .sort((a, b) => b.total - a.total)
        .map(u => ({
          ...u,
          piezas: Number(u.piezas.toFixed(2)),
          mano_obra: Number(u.mano_obra.toFixed(2)),
          total: Number(u.total.toFixed(2))
        })),
      por_mecanico: Object.values(porMecanicoMap)
        .sort((a, b) => b.total - a.total)
        .map(m => {
          const horas = m.segundos_trabajados / 3600;
          const tarifaHora = horas > 0.01 ? m.mano_obra / horas : 0;
          return {
            mecanico: m.mecanico,
            ordenes: m.ordenes,
            piezas: Number(m.piezas.toFixed(2)),
            mano_obra: Number(m.mano_obra.toFixed(2)),
            total: Number(m.total.toFixed(2)),
            horas_trabajadas: Number(horas.toFixed(2)),
            tarifa_efectiva_hora: Number(tarifaHora.toFixed(2)),
            comision_total: Number(m.comision_total.toFixed(2))
          };
        }),
      top_refacciones: Object.values(topRefaccionesMap)
        .sort((a, b) => b.total - a.total)
        .slice(0, 15)
        .map(rf => ({
          ...rf,
          total: Number(rf.total.toFixed(2))
        })),
      ordenes: ordenesDetalle.map(o => {
        const tot = calcularTotalesOrden(o);
        const total = tot.total_orden;
        const pagado = Number((Number(o.total_pagado) || 0).toFixed(2));
        const infoCom = comisionPorOrdenId.get(Number(o.servicio_id)) || {
          comision_pct: 0,
          comision_monto: 0,
          mecanico_display: String(o.mecanico_asignado || '').trim() || 'Sin asignar'
        };
        return {
          servicio_id: o.servicio_id,
          fecha: o.fecha,
          estado: o.estado,
          cliente_id: o.cliente_id,
          cliente_nombre: o.cliente_nombre,
          cliente_telefono: o.cliente_telefono,
          es_flotilla: Number(o.es_flotilla) === 1,
          vehiculo_id: o.vehiculo_id,
          vehiculo: `${o.marca} ${o.modelo} (${o.anio})`,
          placas: o.placas,
          diagnostico: o.diagnostico,
          mecanico_asignado: infoCom.mecanico_display,
          costo_piezas: tot.costo_piezas,
          costo_mano_obra: tot.costo_mano_obra,
          descuento: tot.descuento,
          aplicar_iva: tot.aplicar_iva,
          tasa_iva: tot.tasa_iva,
          monto_iva: tot.monto_iva,
          comision_pct: infoCom.comision_pct,
          comision_monto: infoCom.comision_monto,
          total,
          total_pagado: pagado,
          saldo_pendiente: Number(Math.max(0, total - pagado).toFixed(2)),
          creado_por: o.creado_por || 'Sistema'
        };
      })
    });
  } catch (err) {
    console.error('Error generando reporte financiero:', err.message);
    res.status(500).json({ error: 'Error al generar el reporte financiero.' });
  }
});

module.exports = router;
