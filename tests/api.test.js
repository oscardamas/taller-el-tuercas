const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Entorno aislado con SQLite temporal (jamás toca taller.db ni DATABASE_URL)
const tmpDbPath = path.join(os.tmpdir(), `taller_test_${Date.now()}_${Math.random().toString(36).slice(2)}.db`);
delete process.env.DATABASE_URL;
process.env.NODE_ENV = 'test';
process.env.SQLITE_DB_PATH = tmpDbPath;
process.env.SECRET_KEY = 'test_secret_key_segura_de_mas_de_24_caracteres_2026';
process.env.ADMIN_INITIAL_PASSWORD = 'AdminPasswordSegura2026!';

const { inicializarBaseDatos, closeDB } = require('../src/db');
const { crearApp } = require('../src/app');

let server;
let baseUrl;
let adminToken;

async function reqJson(ruta, { method = 'GET', token = null, body = undefined, headers: extraHeaders = {} } = {}) {
  const headers = { ...extraHeaders };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${ruta}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  return { status: res.status, headers: res.headers, data };
}

test.before(async () => {
  await inicializarBaseDatos();
  const app = crearApp();
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });

  const login = await reqJson('/api/login', {
    method: 'POST',
    body: { username: 'admin', password: process.env.ADMIN_INITIAL_PASSWORD }
  });
  assert.equal(login.status, 200);
  adminToken = login.data.token;
});

test.after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await closeDB();
  try {
    if (fs.existsSync(tmpDbPath)) fs.unlinkSync(tmpDbPath);
  } catch (e) {}
});

test('Healthcheck responde 200 y aplica encabezados CSP estrictos', async () => {
  const res = await reqJson('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.data.status, 'ok');
  const csp = res.headers.get('content-security-policy') || '';
  assert.ok(csp.includes("script-src-attr 'none'"));
});

test('Roles de empleado, protección de inventario y revocación inmediata de JWT', async () => {
  const crear = await reqJson('/api/usuarios', {
    method: 'POST',
    token: adminToken,
    body: { username: 'mecanico_test', password: 'Password123', rol: 'empleado' }
  });
  assert.equal(crear.status, 200);

  const loginEmp = await reqJson('/api/login', {
    method: 'POST',
    body: { username: 'mecanico_test', password: 'Password123' }
  });
  assert.equal(loginEmp.status, 200);
  let empToken = loginEmp.data.token;

  // Empleado puede consultar inventario, pero recibe 403 al intentar crear/modificar
  const invRead = await reqJson('/api/inventario', { token: empToken });
  assert.equal(invRead.status, 200);

  const invWrite = await reqJson('/api/inventario', {
    method: 'POST',
    token: empToken,
    body: { nombre: 'No autorizado', precio: 10, cantidad: 1 }
  });
  assert.equal(invWrite.status, 403);

  const usuarios = await reqJson('/api/usuarios', { token: adminToken });
  const emp = usuarios.data.find((u) => u.username === 'mecanico_test');
  assert.ok(emp);

  // Admin restablece contraseña del empleado -> su JWT previo queda revocado de inmediato
  const reset = await reqJson(`/api/usuarios/${emp.id}/password`, {
    method: 'PUT',
    token: adminToken,
    body: { password_nueva: 'PasswordNueva123' }
  });
  assert.equal(reset.status, 200);

  const empRevocado = await reqJson('/api/auth/me', { token: empToken });
  assert.equal(empRevocado.status, 401);

  // Empleado inicia sesión con nueva clave y luego admin lo elimina -> JWT revocado al instante
  const loginEmp2 = await reqJson('/api/login', {
    method: 'POST',
    body: { username: 'mecanico_test', password: 'PasswordNueva123' }
  });
  assert.equal(loginEmp2.status, 200);
  empToken = loginEmp2.data.token;

  const del = await reqJson(`/api/usuarios/${emp.id}`, {
    method: 'DELETE',
    token: adminToken
  });
  assert.equal(del.status, 200);

  const empEliminado = await reqJson('/api/auth/me', { token: empToken });
  assert.equal(empEliminado.status, 401);

  // Cambio de contraseña propia del admin devuelve token fresco y revoca el anterior
  const cambio = await reqJson('/api/usuarios/cambiar-password', {
    method: 'PUT',
    token: adminToken,
    body: {
      password_actual: process.env.ADMIN_INITIAL_PASSWORD,
      password_nueva: 'AdminPasswordNueva2026!'
    }
  });
  assert.equal(cambio.status, 200);
  assert.ok(cambio.data.token);

  const viejo = await reqJson('/api/auth/me', { token: adminToken });
  assert.equal(viejo.status, 401);

  adminToken = cambio.data.token;
  const nuevo = await reqJson('/api/auth/me', { token: adminToken });
  assert.equal(nuevo.status, 200);
  assert.equal(nuevo.data.rol, 'admin');
});

test('Inventario: stock_minimo = 0 se respeta y ajuste atómico PATCH funciona', async () => {
  const alta = await reqJson('/api/inventario', {
    method: 'POST',
    token: adminToken,
    body: {
      codigo: 'ACE-001',
      nombre: 'Aceite Sintético 5W-30',
      categoria: 'Aceites y Lubricantes',
      precio: 220,
      cantidad: 5,
      stock_minimo: 0
    }
  });
  assert.equal(alta.status, 200);
  const prodId = alta.data.id;

  const lista = await reqJson('/api/inventario', { token: adminToken });
  const prod = lista.data.find((p) => Number(p.id) === Number(prodId));
  assert.equal(prod.stock_minimo, 0);
  assert.equal(prod.cantidad, 5);

  const patch1 = await reqJson(`/api/inventario/${prodId}/stock`, {
    method: 'PATCH',
    token: adminToken,
    body: { delta: -2 }
  });
  assert.equal(patch1.status, 200);
  assert.equal(patch1.data.cantidad, 3);

  const patchClamp = await reqJson(`/api/inventario/${prodId}/stock`, {
    method: 'PATCH',
    token: adminToken,
    body: { delta: -99 }
  });
  assert.equal(patchClamp.status, 200);
  assert.equal(patchClamp.data.cantidad, 0);

  // Dejar 4 unidades para prueba de órdenes
  await reqJson(`/api/inventario/${prodId}/stock`, {
    method: 'PATCH',
    token: adminToken,
    body: { delta: 4 }
  });
});

test('Flujo transaccional de órdenes, recálculo de costo_piezas, rollback de stock y radar sin cotizaciones', async () => {
  const inv = await reqJson('/api/inventario', { token: adminToken });
  const prod = inv.data.find((p) => p.codigo === 'ACE-001');
  assert.equal(prod.cantidad, 4);

  const cli = await reqJson('/api/clientes', {
    method: 'POST',
    token: adminToken,
    body: { nombre: 'Carlos Prueba', telefono: '9841112233', email: 'carlos@test.com' }
  });
  assert.equal(cli.status, 200);

  const veh = await reqJson('/api/vehiculos', {
    method: 'POST',
    token: adminToken,
    body: {
      cliente_id: cli.data.id,
      marca: 'Nissan',
      modelo: 'Versa',
      anio: 2022,
      placas: 'TST-123',
      kilometraje: 45000
    }
  });
  assert.equal(veh.status, 200);

  // Registrar mecánico oficial 'Pedro' en el catálogo del taller
  const mecPedro = await reqJson('/api/mecanicos', {
    method: 'POST',
    token: adminToken,
    body: { nombre: 'Pedro', especialidad: 'Afinación' }
  });
  assert.equal(mecPedro.status, 201);

  // 1. Crear Cotización con costo_piezas manipulado (0) -> servidor debe recalcular 3 * 220 = 660 y NO descontar stock
  const cot = await reqJson('/api/servicios', {
    method: 'POST',
    token: adminToken,
    body: {
      vehiculo_id: veh.data.id,
      fecha: '2026-01-10',
      diagnostico: 'Afinación mayor',
      estado: 'Cotización',
      costo_piezas: 0,
      costo_mano_obra: 500,
      mecanico_asignado: 'Pedro',
      proximo_servicio_fecha: '2026-01-15',
      refacciones: JSON.stringify([
        { producto_id: prod.id, descripcion: prod.nombre, cantidad: 3, precio_unitario: 220, precio: 660 }
      ])
    }
  });
  assert.equal(cot.status, 200);

  // Verificar que Cotización NO aparece en radar de mantenimiento
  const alertasCot = await reqJson('/api/alertas/mantenimiento', { token: adminToken });
  assert.equal(alertasCot.data.length, 0);

  // Verificar stock sigue en 4 y costo_piezas fue recalculado a 660
  const exp1 = await reqJson(`/api/clientes/${cli.data.id}/completo`, { token: adminToken });
  const srvCot = exp1.data.vehiculos[0].servicios[0];
  assert.equal(Number(srvCot.costo_piezas), 660);

  const invAfterCot = await reqJson('/api/inventario', { token: adminToken });
  assert.equal(invAfterCot.data.find((p) => p.id === prod.id).cantidad, 4);

  // 2. Aprobar Cotización -> En Proceso: descuenta 3 -> quedan 1
  const aprobar = await reqJson(`/api/servicios/${cot.data.id}/estado`, {
    method: 'PUT',
    token: adminToken,
    body: { estado: 'En Proceso' }
  });
  assert.equal(aprobar.status, 200);

  const invAfterAprobar = await reqJson('/api/inventario', { token: adminToken });
  assert.equal(invAfterAprobar.data.find((p) => p.id === prod.id).cantidad, 1);

  // 3. Intentar crear otra orden pidiendo 2 unidades cuando solo queda 1 -> debe fallar 400 sin tocar stock
  const sinStock = await reqJson('/api/servicios', {
    method: 'POST',
    token: adminToken,
    body: {
      vehiculo_id: veh.data.id,
      fecha: '2026-01-12',
      diagnostico: 'Cambio extra',
      estado: 'En Proceso',
      refacciones: JSON.stringify([
        { producto_id: prod.id, descripcion: prod.nombre, cantidad: 2, precio_unitario: 220, precio: 440 }
      ])
    }
  });
  assert.equal(sinStock.status, 400);
  const invAfterFail = await reqJson('/api/inventario', { token: adminToken });
  assert.equal(invAfterFail.data.find((p) => p.id === prod.id).cantidad, 1);

  // 4. Filtro servidor en Vista Lista por estado + búsqueda q + mecánico
  const listaEstado = await reqJson(
    '/api/servicios/estado/En%20Proceso?page=1&limit=10&q=TST-123&mecanico=Pedro&orden=monto',
    { token: adminToken }
  );
  assert.equal(listaEstado.status, 200);
  assert.equal(listaEstado.data.items.length, 1);
  assert.equal(listaEstado.data.paginacion.total, 1);

  // 5. Eliminar orden como admin devuelve automáticamente las 3 unidades -> stock vuelve a 4
  const delOrden = await reqJson(`/api/servicios/${cot.data.id}`, {
    method: 'DELETE',
    token: adminToken
  });
  assert.equal(delOrden.status, 200);

  const invRestored = await reqJson('/api/inventario', { token: adminToken });
  assert.equal(invRestored.data.find((p) => p.id === prod.id).cantidad, 4);
});

test('Flotillas, datos fiscales, paquetes reutilizables, pagos parciales, DVI, cronómetro, comisiones y post-servicio', async () => {
  // 1. Configurar comisión default (20%) y URL Google Maps
  const cfgPut = await reqJson('/api/config/taller', {
    method: 'PUT',
    token: adminToken,
    body: {
      nombre_taller: 'Taller Prueba Pro',
      comision_mecanico_default: 20,
      google_maps_review_url: 'https://g.page/r/test/review'
    }
  });
  assert.equal(cfgPut.status, 200);
  assert.equal(cfgPut.data.config.comision_mecanico_default, 20);

  // 2. Crear cliente corporativo / flotilla con datos fiscales opcionales
  const cliFlot = await reqJson('/api/clientes', {
    method: 'POST',
    token: adminToken,
    body: {
      nombre: 'Transportes Maya',
      telefono: '9849998877',
      es_flotilla: true,
      empresa_contacto: 'Ing. Laura',
      limite_credito: 25000,
      dias_credito: 30,
      rfc: 'TMA200101ABC',
      razon_social: 'TRANSPORTES MAYA SA DE CV',
      regimen_fiscal: '601 - General de Ley Personas Morales',
      codigo_postal_fiscal: '77710',
      uso_cfdi: 'G03 - Gastos en general'
    }
  });
  assert.equal(cliFlot.status, 200);

  const vehFlot = await reqJson('/api/vehiculos', {
    method: 'POST',
    token: adminToken,
    body: {
      cliente_id: cliFlot.data.id,
      marca: 'Toyota',
      modelo: 'Hiace',
      anio: 2023,
      placas: 'FLT-900',
      kilometraje: 60000,
      vin: '3N1CN7AD0KL812345',
      motor: '2.8L · 4 Cil.'
    }
  });
  assert.equal(vehFlot.status, 200);

  // 3. Crear Paquete de Servicio reutilizable
  const pkg = await reqJson('/api/paquetes', {
    method: 'POST',
    token: adminToken,
    body: {
      nombre: 'Afinación Menor',
      descripcion_diagnostico: 'Servicio preventivo 10,000 km',
      costo_mano_obra: 1000,
      refacciones: [{ descripcion: 'Kit filtros', precio: 500 }],
      proximo_meses: 6,
      proximo_km_delta: 10000
    }
  });
  assert.equal(pkg.status, 200);

  const listaPkgs = await reqJson('/api/paquetes', { token: adminToken });
  assert.equal(listaPkgs.status, 200);
  assert.equal(listaPkgs.data[0].total_estimado, 1500);

  // Registrar mecánico oficial 'Luis' en el catálogo del taller
  const mecLuisAlta = await reqJson('/api/mecanicos', {
    method: 'POST',
    token: adminToken,
    body: { nombre: 'Luis', especialidad: 'Preventivo' }
  });
  assert.equal(mecLuisAlta.status, 201);

  // 4. Crear orden En Proceso para la flotilla
  const srv = await reqJson('/api/servicios', {
    method: 'POST',
    token: adminToken,
    body: {
      vehiculo_id: vehFlot.data.id,
      diagnostico: 'Servicio preventivo 10,000 km',
      estado: 'En Proceso',
      costo_mano_obra: 1000,
      mecanico_asignado: 'Luis',
      refacciones: JSON.stringify([{ descripcion: 'Kit filtros', precio: 500 }])
    }
  });
  assert.equal(srv.status, 200);

  // 5. Inspección Digital Multipunto (DVI)
  const dviRes = await reqJson(`/api/servicios/${srv.data.id}/dvi`, {
    method: 'PUT',
    token: adminToken,
    body: {
      nivel_combustible: '3/4',
      puntos: [
        { id: 'balatas_del', categoria: 'Frenos', nombre: 'Balatas delanteras', estado: 'rojo', nota: 'Cambiar urgente' },
        { id: 'aceite_motor', categoria: 'Motor', nombre: 'Aceite', estado: 'verde', nota: 'OK' }
      ]
    }
  });
  assert.equal(dviRes.status, 200);
  assert.equal(dviRes.data.inspeccion_dvi.puntos.length, 2);

  // 6. Endpoint de cronómetro de mecánicos retirado en v2.4 (410 Gone)
  const timeRes = await reqJson(`/api/servicios/${srv.data.id}/tiempo`, {
    method: 'PUT',
    token: adminToken,
    body: { accion: 'ajustar', minutos_manuales: 120 }
  });
  assert.equal(timeRes.status, 410);

  // 7. Pagos parciales (anticipo $600 Transferencia + validación de no sobrecobro)
  const pago1 = await reqJson(`/api/servicios/${srv.data.id}/pagos`, {
    method: 'POST',
    token: adminToken,
    body: { monto: 600, metodo_pago: 'Transferencia', referencia: 'SPEI-001' }
  });
  assert.equal(pago1.status, 200);
  assert.equal(pago1.data.total_pagado, 600);
  assert.equal(pago1.data.saldo_pendiente, 900);
  assert.equal(pago1.data.estado_pago, 'Parcial');

  const pagoExceso = await reqJson(`/api/servicios/${srv.data.id}/pagos`, {
    method: 'POST',
    token: adminToken,
    body: { monto: 1000, metodo_pago: 'Efectivo' }
  });
  assert.equal(pagoExceso.status, 400);

  // 8. Verificar listado de Flotillas con saldo pendiente = 900
  const flotillas = await reqJson('/api/clientes/flotillas', { token: adminToken });
  assert.equal(flotillas.status, 200);
  const fMaya = flotillas.data.find((f) => f.id === cliFlot.data.id);
  assert.equal(fMaya.total_facturado, 1500);
  assert.equal(fMaya.total_pagado, 600);
  assert.equal(fMaya.saldo_pendiente, 900);

  // 9. Entregar orden y verificar seguimiento post-servicio + reporte de comisiones y caja
  const entregar = await reqJson(`/api/servicios/${srv.data.id}/estado`, {
    method: 'PUT',
    token: adminToken,
    body: { estado: 'Entregado' }
  });
  assert.equal(entregar.status, 200);

  const postSrv = await reqJson('/api/alertas/post-servicio', { token: adminToken });
  assert.equal(postSrv.status, 200);
  assert.ok(postSrv.data.some((p) => p.servicio_id === srv.data.id));

  const rep = await reqJson('/api/reportes/financiero', { token: adminToken });
  assert.equal(rep.status, 200);
  assert.equal(rep.data.resumen.total_cobrado, 600);
  assert.equal(rep.data.resumen.total_comisiones, 200); // 20% de $1,000 mano de obra
  const mecLuis = rep.data.por_mecanico.find((m) => m.mecanico === 'Luis');
  assert.equal(mecLuis.comision_total, 200);
  assert.equal(mecLuis.ordenes, 1);

  // Verificar desglose orden por orden con comision_pct y comision_monto filtrando por mecánico y fechas
  const ordenLuis = rep.data.ordenes.find((o) => o.servicio_id === srv.data.id);
  assert.ok(ordenLuis, 'La orden de Luis debe aparecer en data.ordenes');
  assert.equal(ordenLuis.mecanico_asignado, 'Luis');
  assert.equal(ordenLuis.comision_pct, 20);
  assert.equal(ordenLuis.comision_monto, 200);

  const fechaOrden = ordenLuis.fecha;
  const repMec = await reqJson(
    `/api/reportes/financiero?desde=${fechaOrden}&hasta=${fechaOrden}&mecanico=Luis`,
    { token: adminToken }
  );
  assert.equal(repMec.status, 200);
  assert.equal(repMec.data.por_mecanico.length, 1);
  assert.equal(repMec.data.por_mecanico[0].mecanico, 'Luis');
  const sumaComOrdenes = repMec.data.ordenes.reduce((acc, o) => acc + Number(o.comision_monto || 0), 0);
  assert.equal(sumaComOrdenes, repMec.data.por_mecanico[0].comision_total);
});

test('Regresión QA: búsqueda con guion bajo (_) y comodines (%) + favicons 200', async () => {
  const cli = await reqJson('/api/clientes', {
    method: 'POST',
    token: adminToken,
    body: {
      nombre: 'QA_UNDERSCORE_CLIENTE',
      telefono: '9847776655',
      email: 'juan_perez@taller.mx'
    }
  });
  assert.equal(cli.status, 200);

  const busqNombre = await reqJson('/api/clientes/buscar?q=QA_UNDERSCORE_CLIENTE', { token: adminToken });
  assert.equal(busqNombre.status, 200);
  assert.ok(busqNombre.data.some((c) => c.id === cli.data.id));

  const busqEmail = await reqJson('/api/clientes/buscar?q=juan_perez', { token: adminToken });
  assert.equal(busqEmail.status, 200);
  assert.ok(busqEmail.data.some((c) => c.id === cli.data.id));

  // El comodín '%' literal no debe devolver coincidencias falsas
  const busqWildcard = await reqJson('/api/clientes/buscar?q=%25%25', { token: adminToken });
  assert.equal(busqWildcard.status, 200);
  assert.equal(busqWildcard.data.length, 0);

  // Favicons y Manual Operativo PDF disponibles sin 404
  const icoRes = await fetch(`${baseUrl}/favicon.ico`);
  assert.equal(icoRes.status, 200);
  await icoRes.arrayBuffer();
  const svgRes = await fetch(`${baseUrl}/favicon.svg`);
  assert.equal(svgRes.status, 200);
  await svgRes.arrayBuffer();
  const manualRes = await fetch(`${baseUrl}/docs/Manual_Operativo_Sistema_Taller.pdf`);
  assert.equal(manualRes.status, 200);
  assert.match(manualRes.headers.get('content-type') || '', /application\/pdf/i);
  const manualBytes = await manualRes.arrayBuffer();
  assert.ok(manualBytes.byteLength > 10000);

  const checklistDviRes = await fetch(`${baseUrl}/docs/Checklist_Inspeccion_DVI_Patio.pdf`);
  assert.equal(checklistDviRes.status, 200);
  assert.match(checklistDviRes.headers.get('content-type') || '', /application\/pdf/i);
  const checklistDviBytes = await checklistDviRes.arrayBuffer();
  assert.ok(checklistDviBytes.byteLength > 10000);

  // Temas oficiales (light, dark, slate) y fallback seguro para temas retirados
  const cfgLegacyTheme = await reqJson('/api/config/taller', {
    method: 'PUT',
    token: adminToken,
    body: {
      nombre_taller: 'Taller Prueba Pro',
      tema_default: 'classic'
    }
  });
  assert.equal(cfgLegacyTheme.status, 200);
  assert.equal(cfgLegacyTheme.data.config.tema_default, 'slate');

  const cfgLight = await reqJson('/api/config/taller', {
    method: 'PUT',
    token: adminToken,
    body: {
      nombre_taller: 'Taller Prueba Pro',
      tema_default: 'light'
    }
  });
  assert.equal(cfgLight.status, 200);
  assert.equal(cfgLight.data.config.tema_default, 'light');
});

test('Radar mantenimiento: default 45 días y filtros por 30 días, 3 meses, 6 meses y todos', async () => {
  const { sumarDiasAFechaLocalISO } = require('../src/utils/validators');
  const cli = await reqJson('/api/clientes', {
    method: 'POST',
    token: adminToken,
    body: { nombre: 'Cliente Radar Rangos', telefono: '9841010101' }
  });
  assert.equal(cli.status, 200);

  const crearVehYOrden = async (placas, diasFuturo) => {
    const v = await reqJson('/api/vehiculos', {
      method: 'POST',
      token: adminToken,
      body: { cliente_id: cli.data.id, marca: 'Nissan', modelo: 'Versa', anio: 2022, placas, kilometraje: 20000 }
    });
    assert.equal(v.status, 200);
    const s = await reqJson('/api/servicios', {
      method: 'POST',
      token: adminToken,
      body: {
        vehiculo_id: v.data.id,
        diagnostico: `Servicio +${diasFuturo}d`,
        estado: 'Entregado',
        costo_mano_obra: 400,
        proximo_servicio_fecha: sumarDiasAFechaLocalISO(diasFuturo)
      }
    });
    assert.equal(s.status, 200);
    return s.data.id;
  };

  const id20 = await crearVehYOrden('RAD-020', 20);
  const id40 = await crearVehYOrden('RAD-040', 40);
  const id80 = await crearVehYOrden('RAD-080', 80);
  const id150 = await crearVehYOrden('RAD-150', 150);
  const id240 = await crearVehYOrden('RAD-240', 240);

  const tiene = (res, id) => res.data.some((a) => a.servicio_id === id);

  // Default (45 días): incluye 20d y 40d, excluye 80d+
  const rDefault = await reqJson('/api/alertas/mantenimiento', { token: adminToken });
  assert.equal(rDefault.status, 200);
  assert.equal(tiene(rDefault, id20), true);
  assert.equal(tiene(rDefault, id40), true);
  assert.equal(tiene(rDefault, id80), false);

  // 30 días: incluye 20d, excluye 40d
  const r30 = await reqJson('/api/alertas/mantenimiento?dias=30', { token: adminToken });
  assert.equal(tiene(r30, id20), true);
  assert.equal(tiene(r30, id40), false);

  // 3 meses (90 días): incluye hasta 80d, excluye 150d
  const r90 = await reqJson('/api/alertas/mantenimiento?dias=90', { token: adminToken });
  assert.equal(tiene(r90, id80), true);
  assert.equal(tiene(r90, id150), false);

  // 6 meses (180 días): incluye hasta 150d, excluye 240d
  const r180 = await reqJson('/api/alertas/mantenimiento?dias=180', { token: adminToken });
  assert.equal(tiene(r180, id150), true);
  assert.equal(tiene(r180, id240), false);

  // Todos: incluye 240d
  const rTodos = await reqJson('/api/alertas/mantenimiento?dias=todos', { token: adminToken });
  assert.equal(tiene(rTodos, id240), true);
});

test('Patio Entregado: filtrar por_pagar (sin pago o abono parcial) vs pagado (liquidado)', async () => {
  const cli = await reqJson('/api/clientes', {
    method: 'POST',
    token: adminToken,
    body: { nombre: 'Cliente Cobro Patio', telefono: '9842020202' }
  });
  assert.equal(cli.status, 200);

  const veh1 = await reqJson('/api/vehiculos', {
    method: 'POST',
    token: adminToken,
    body: { cliente_id: cli.data.id, marca: 'Ford', modelo: 'Ranger', anio: 2023, placas: 'PAGO-001', kilometraje: 12000 }
  });
  assert.equal(veh1.status, 200);
  const veh2 = await reqJson('/api/vehiculos', {
    method: 'POST',
    token: adminToken,
    body: { cliente_id: cli.data.id, marca: 'Ford', modelo: 'Lobo', anio: 2022, placas: 'PAGO-002', kilometraje: 18000 }
  });
  assert.equal(veh2.status, 200);
  const veh3 = await reqJson('/api/vehiculos', {
    method: 'POST',
    token: adminToken,
    body: { cliente_id: cli.data.id, marca: 'Ford', modelo: 'Escape', anio: 2021, placas: 'PAGO-003', kilometraje: 24000 }
  });
  assert.equal(veh3.status, 200);

  // Orden 1: Entregado sin pagar ($1000)
  const sPend = await reqJson('/api/servicios', {
    method: 'POST',
    token: adminToken,
    body: { vehiculo_id: veh1.data.id, diagnostico: 'Frenos sin pagar', estado: 'Entregado', costo_mano_obra: 1000 }
  });
  assert.equal(sPend.status, 200);

  // Orden 2: Entregado con abono parcial ($300 de $1000 -> sigue por pagar)
  const sParcial = await reqJson('/api/servicios', {
    method: 'POST',
    token: adminToken,
    body: { vehiculo_id: veh2.data.id, diagnostico: 'Suspensión abono parcial', estado: 'Entregado', costo_mano_obra: 1000 }
  });
  assert.equal(sParcial.status, 200);
  const abono = await reqJson(`/api/servicios/${sParcial.data.id}/pagos`, {
    method: 'POST',
    token: adminToken,
    body: { monto: 300, metodo_pago: 'Efectivo' }
  });
  assert.equal(abono.status, 200);

  // Orden 3: Entregado pagado al 100% ($800)
  const sPagado = await reqJson('/api/servicios', {
    method: 'POST',
    token: adminToken,
    body: { vehiculo_id: veh3.data.id, diagnostico: 'Afinación liquidada', estado: 'Entregado', costo_mano_obra: 800 }
  });
  assert.equal(sPagado.status, 200);
  const liq = await reqJson(`/api/servicios/${sPagado.data.id}/pagos`, {
    method: 'POST',
    token: adminToken,
    body: { monto: 800, metodo_pago: 'Tarjeta' }
  });
  assert.equal(liq.status, 200);

  const tieneSrv = (res, id) => (res.data.items || []).some((it) => it.servicio_id === id);

  const resPorPagar = await reqJson('/api/servicios/estado/Entregado?page=1&limit=50&pago=por_pagar', { token: adminToken });
  assert.equal(resPorPagar.status, 200);
  assert.equal(tieneSrv(resPorPagar, sPend.data.id), true);
  assert.equal(tieneSrv(resPorPagar, sParcial.data.id), true);
  assert.equal(tieneSrv(resPorPagar, sPagado.data.id), false);

  const resPagados = await reqJson('/api/servicios/estado/Entregado?page=1&limit=50&pago=pagado', { token: adminToken });
  assert.equal(resPagados.status, 200);
  assert.equal(tieneSrv(resPagados, sPagado.data.id), true);
  assert.equal(tieneSrv(resPagados, sPend.data.id), false);
  assert.equal(tieneSrv(resPagados, sParcial.data.id), false);
});

test('Gastos del taller: registro con motivo/orden/vehículo, filtros, permisos y utilidad neta en reportes', async () => {
  // Crear un empleado temporal para verificar permisos (puede registrar, NO editar ni eliminar)
  const crearEmp = await reqJson('/api/usuarios', {
    method: 'POST',
    token: adminToken,
    body: { username: 'recepcion_gastos', password: 'Password123!', rol: 'empleado' }
  });
  assert.equal(crearEmp.status, 200);
  const loginEmp = await reqJson('/api/login', {
    method: 'POST',
    body: { username: 'recepcion_gastos', password: 'Password123!' }
  });
  assert.equal(loginEmp.status, 200);
  const empToken = loginEmp.data.token;

  // Referencias disponibles
  const refs = await reqJson('/api/gastos/referencias', { token: empToken });
  assert.equal(refs.status, 200);
  assert.ok(Array.isArray(refs.data.ordenes) && refs.data.ordenes.length > 0);
  const ordenRef = refs.data.ordenes[0];

  // Validación: motivo obligatorio y monto > 0
  const sinMotivo = await reqJson('/api/gastos', {
    method: 'POST',
    token: empToken,
    body: { categoria: 'Insumos y Consumibles', concepto: 'Estopa', motivo: '', monto: 100 }
  });
  assert.equal(sinMotivo.status, 400);

  // 1. Gasto vinculado a una orden (auto-vincula vehiculo_id)
  const gOrden = await reqJson('/api/gastos', {
    method: 'POST',
    token: empToken,
    body: {
      fecha: '2026-12-12',
      categoria: 'Refacciones Externas',
      concepto: 'Compra urgente empaque de punterías',
      motivo: 'El empaque original se rompió al desmontar la tapa y se compró en AutoZone',
      monto: 450,
      metodo_pago: 'Efectivo',
      proveedor: 'AutoZone',
      comprobante: 'TICKET-778',
      servicio_id: ordenRef.servicio_id,
      responsable: 'Carlos'
    }
  });
  assert.equal(gOrden.status, 200);
  assert.equal(gOrden.data.gasto.vehiculo_id, ordenRef.vehiculo_id);

  // 2. Gasto general del taller (sin orden ni vehículo)
  const gGeneral = await reqJson('/api/gastos', {
    method: 'POST',
    token: adminToken,
    body: {
      fecha: '2026-12-12',
      categoria: 'Servicios y Renta',
      concepto: 'Recibo bimestral CFE',
      motivo: 'Pago de energía eléctrica de compresor y rampas del taller',
      monto: 1200,
      metodo_pago: 'Transferencia',
      proveedor: 'CFE'
    }
  });
  assert.equal(gGeneral.status, 200);

  // Empleado NO puede editar ni eliminar gastos
  const empEdit = await reqJson(`/api/gastos/${gOrden.data.id}`, {
    method: 'PUT',
    token: empToken,
    body: {
      fecha: '2026-12-12',
      categoria: 'Refacciones Externas',
      concepto: 'Editado',
      motivo: 'Intento empleado',
      monto: 100
    }
  });
  assert.equal(empEdit.status, 403);

  const empDel = await reqJson(`/api/gastos/${gOrden.data.id}`, {
    method: 'DELETE',
    token: empToken
  });
  assert.equal(empDel.status, 403);

  // Filtrado por tipo: vinculados vs generales y búsqueda por motivo
  const listVinc = await reqJson('/api/gastos?desde=2026-12-12&hasta=2026-12-12&tipo=vinculados', { token: adminToken });
  assert.equal(listVinc.status, 200);
  assert.equal(listVinc.data.resumen.total_gastado, 450);
  assert.equal(listVinc.data.items.length, 1);

  const listGen = await reqJson('/api/gastos?desde=2026-12-12&hasta=2026-12-12&tipo=generales', { token: adminToken });
  assert.equal(listGen.status, 200);
  assert.equal(listGen.data.resumen.total_gastado, 1200);

  const listBusq = await reqJson('/api/gastos?q=compresor', { token: adminToken });
  assert.equal(listBusq.status, 200);
  assert.ok(listBusq.data.items.some((x) => x.id === gGeneral.data.id));

  // Admin edita gasto general ($1200 -> $1350) y Reportes Financieros refleja total_gastos = 1800
  const editOk = await reqJson(`/api/gastos/${gGeneral.data.id}`, {
    method: 'PUT',
    token: adminToken,
    body: {
      fecha: '2026-12-12',
      categoria: 'Servicios y Renta',
      concepto: 'Recibo bimestral CFE actualizado',
      motivo: 'Incluye recargo por ajuste de tarifa',
      monto: 1350,
      metodo_pago: 'Transferencia',
      proveedor: 'CFE'
    }
  });
  assert.equal(editOk.status, 200);

  const rep = await reqJson('/api/reportes/financiero?desde=2026-12-12&hasta=2026-12-12', { token: adminToken });
  assert.equal(rep.status, 200);
  assert.equal(rep.data.resumen.total_gastos, 1800);
  assert.equal(rep.data.resumen.cantidad_gastos, 2);
  assert.equal(
    rep.data.resumen.utilidad_neta_caja,
    Number((rep.data.resumen.total_cobrado - 1800).toFixed(2))
  );

  // Admin elimina gasto y empleado temporal
  const delOk = await reqJson(`/api/gastos/${gOrden.data.id}`, { method: 'DELETE', token: adminToken });
  assert.equal(delOk.status, 200);
  const listaU = await reqJson('/api/usuarios', { token: adminToken });
  const empRow = listaU.data.find((u) => u.username === 'recepcion_gastos');
  assert.ok(empRow);
  const delEmp = await reqJson(`/api/usuarios/${empRow.id}`, { method: 'DELETE', token: adminToken });
  assert.equal(delEmp.status, 200);
});

test('Agenda de Citas: cliente existente con autocompletado, cliente nuevo con vehículo, Cumplida, No cumplida y Reagendar', async () => {
  // 1. Crear un cliente existente + vehículo
  const cli = await reqJson('/api/clientes', {
    method: 'POST',
    token: adminToken,
    body: { nombre: 'Cliente Cita Existente', telefono: '9844040404' }
  });
  assert.equal(cli.status, 200);

  const veh = await reqJson('/api/vehiculos', {
    method: 'POST',
    token: adminToken,
    body: { cliente_id: cli.data.id, marca: 'Honda', modelo: 'CR-V', anio: 2022, placas: 'CIT-100', kilometraje: 35000 }
  });
  assert.equal(veh.status, 200);

  // Registrar mecánico oficial 'Carlos M.' en el catálogo
  const mecCarlosAlta = await reqJson('/api/mecanicos', {
    method: 'POST',
    token: adminToken,
    body: { nombre: 'Carlos M.', especialidad: 'Diagnóstico' }
  });
  assert.equal(mecCarlosAlta.status, 201);

  // 2. Agendar cita como Cliente Existente (autocompleta datos del cliente y vehículo desde BD)
  const cExist = await reqJson('/api/citas', {
    method: 'POST',
    token: adminToken,
    body: {
      tipo_cliente: 'existente',
      cliente_id: cli.data.id,
      vehiculo_id: veh.data.id,
      fecha: '2026-12-20',
      hora: '10:00',
      estado: 'Programada',
      mecanico_asignado: 'Carlos M.',
      motivo: 'Afinación mayor 40,000 km'
    }
  });
  assert.equal(cExist.status, 201);
  assert.equal(cExist.data.cliente_creado, false);

  // Verificar que el estado eliminado "Aprobada" ya no es aceptado
  const rAprobadaRechazada = await reqJson(`/api/citas/${cExist.data.id}/estado`, {
    method: 'PUT',
    token: adminToken,
    body: { estado: 'Aprobada' }
  });
  assert.equal(rAprobadaRechazada.status, 400);

  // Marcar la cita programada como Cumplida
  const rCumplida = await reqJson(`/api/citas/${cExist.data.id}/estado`, {
    method: 'PUT',
    token: adminToken,
    body: { estado: 'Cumplida' }
  });
  assert.equal(rCumplida.status, 200);
  assert.equal(rCumplida.data.estado, 'Cumplida');

  // 3. Agendar cita como Cliente Nuevo (crea cliente + vehículo + cita en 1 transacción)
  const cNuevo = await reqJson('/api/citas', {
    method: 'POST',
    token: adminToken,
    body: {
      tipo_cliente: 'nuevo',
      cliente_nombre: 'Cliente Nuevo Cita',
      cliente_telefono: '9845050505',
      cliente_email: 'nuevocita@test.mx',
      veh_marca: 'Mazda',
      veh_modelo: 'CX-5',
      veh_anio: 2023,
      veh_placas: 'CIT-200',
      fecha: '2026-12-21',
      hora: '12:30',
      motivo: 'Revisión de suspensión'
    }
  });
  assert.equal(cNuevo.status, 201);
  assert.equal(cNuevo.data.cliente_creado, true);
  assert.equal(cNuevo.data.vehiculo_creado, true);
  assert.ok(cNuevo.data.cliente_id > 0);
  assert.ok(cNuevo.data.vehiculo_id > 0);

  // Teléfono duplicado en modo Cliente Nuevo debe devolver 409 sugiriendo Cliente Existente
  const cDup = await reqJson('/api/citas', {
    method: 'POST',
    token: adminToken,
    body: {
      tipo_cliente: 'nuevo',
      cliente_nombre: 'Duplicado',
      cliente_telefono: '9845050505',
      fecha: '2026-12-22',
      hora: '11:00',
      motivo: 'Intento duplicado'
    }
  });
  assert.equal(cDup.status, 409);

  // 4. Marcar cita nueva como "No cumplida" y verificar filtro dedicado
  const rNoCumplida = await reqJson(`/api/citas/${cNuevo.data.id}/estado`, {
    method: 'PUT',
    token: adminToken,
    body: { estado: 'No cumplida' }
  });
  assert.equal(rNoCumplida.status, 200);

  const listNoCumplidas = await reqJson('/api/citas?estado=No%20cumplida', { token: adminToken });
  assert.equal(listNoCumplidas.status, 200);
  assert.ok(listNoCumplidas.data.items.some((x) => x.id === cNuevo.data.id));
  assert.ok(listNoCumplidas.data.conteos.cumplidas >= 1);
  assert.ok(listNoCumplidas.data.conteos.no_cumplidas >= 1);

  const listCumplidas = await reqJson('/api/citas?estado=Cumplida', { token: adminToken });
  assert.equal(listCumplidas.status, 200);
  const citaExistItem = listCumplidas.data.items.find((x) => x.id === cExist.data.id);
  assert.ok(citaExistItem);
  assert.equal(citaExistItem.cliente_nombre, 'Cliente Cita Existente');
  assert.equal(citaExistItem.placas, 'CIT-100');

  // 5. Reagendar cita "No cumplida" y verificar que regresa a "Programada" con trazabilidad
  const rReag = await reqJson(`/api/citas/${cNuevo.data.id}/reagendar`, {
    method: 'PUT',
    token: adminToken,
    body: {
      nueva_fecha: '2026-12-24',
      nueva_hora: '16:00',
      notas: 'Cliente confirmó nuevo horario'
    }
  });
  assert.equal(rReag.status, 200);
  assert.equal(rReag.data.veces_reagendada, 1);

  const listTodas = await reqJson('/api/citas?q=CIT-200', { token: adminToken });
  assert.equal(listTodas.status, 200);
  const reagItem = listTodas.data.items.find((x) => x.id === cNuevo.data.id);
  assert.ok(reagItem);
  assert.equal(reagItem.fecha, '2026-12-24');
  assert.equal(reagItem.hora, '16:00');
  assert.equal(reagItem.fecha_anterior, '2026-12-21');
  assert.equal(reagItem.hora_anterior, '12:30');
  assert.equal(reagItem.estado, 'Programada');

  // 6. Eliminar cita (solo admin)
  const delCita = await reqJson(`/api/citas/${cNuevo.data.id}`, { method: 'DELETE', token: adminToken });
  assert.equal(delCita.status, 200);
});

test('Integridad Comercial P0/P1: RBAC financiero, flujo de caja real por fecha de pago, validación pagos/$0, fechas y citas', async () => {
  // 1. Crear empleado temporal
  const crearEmp = await reqJson('/api/usuarios', {
    method: 'POST',
    token: adminToken,
    body: { username: 'emp_rbac_test', password: 'EmpPassword2026!', rol: 'empleado' }
  });
  assert.equal(crearEmp.status, 200);
  const loginEmp = await reqJson('/api/login', {
    method: 'POST',
    body: { username: 'emp_rbac_test', password: 'EmpPassword2026!' }
  });
  assert.equal(loginEmp.status, 200);
  const empToken = loginEmp.data.token;

  // 2. Config pública no expone comision_mecanico_default ni logo_public_id; /api/config/taller es solo admin
  const cfgPub = await reqJson('/api/config/publica');
  assert.equal(cfgPub.status, 200);
  assert.equal(cfgPub.data.comision_mecanico_default, undefined);
  assert.equal(cfgPub.data.logo_public_id, undefined);
  const cfgEmp = await reqJson('/api/config/taller', { token: empToken });
  assert.equal(cfgEmp.status, 403);
  const cfgAdmin = await reqJson('/api/config/taller', { token: adminToken });
  assert.equal(cfgAdmin.status, 200);
  assert.equal(typeof cfgAdmin.data.comision_mecanico_default, 'number');

  // 3. Empleado no puede activar flotilla ni otorgar límite de crédito
  const cliEmp = await reqJson('/api/clientes', {
    method: 'POST',
    token: empToken,
    body: {
      nombre: 'Cliente Creado Por Empleado',
      telefono: '9846060606',
      es_flotilla: true,
      limite_credito: 50000,
      dias_credito: 30
    }
  });
  assert.equal(cliEmp.status, 200);
  const expCli = await reqJson(`/api/clientes/${cliEmp.data.id}/completo`, { token: adminToken });
  assert.equal(expCli.data.es_flotilla, 0);
  assert.equal(expCli.data.limite_credito, 0);
  assert.equal(expCli.data.dias_credito, 0);

  // 4. Empleado no puede manipular precio de catálogo ni inflar su comisión ni usar fecha imposible (2026-02-31)
  const prod = await reqJson('/api/inventario', {
    method: 'POST',
    token: adminToken,
    body: { codigo: 'RBAC-01', nombre: 'Bujía Iridium RBAC', precio: 250, cantidad: 10, stock_minimo: 2 }
  });
  assert.equal(prod.status, 200);
  const veh = await reqJson('/api/vehiculos', {
    method: 'POST',
    token: empToken,
    body: { cliente_id: cliEmp.data.id, marca: 'VW', modelo: 'Jetta', anio: 2021, placas: 'RBC-101', kilometraje: 40000 }
  });
  assert.equal(veh.status, 200);

  const fechaMala = await reqJson('/api/servicios', {
    method: 'POST',
    token: empToken,
    body: { vehiculo_id: veh.data.id, fecha: '2026-02-31', diagnostico: 'Fecha imposible', costo_mano_obra: 500 }
  });
  assert.equal(fechaMala.status, 400);

  const srvEmp = await reqJson('/api/servicios', {
    method: 'POST',
    token: empToken,
    body: {
      vehiculo_id: veh.data.id,
      fecha: '2026-10-28',
      diagnostico: 'Servicio con intento de precio/comisión alterados',
      estado: 'En Proceso',
      costo_mano_obra: 500,
      porcentaje_comision: 95,
      mecanico_asignado: 'Luis',
      refacciones: [{ producto_id: prod.data.id, descripcion: 'Bujía Iridium RBAC', cantidad: 2, precio: 10 }],
      evidencias: [{ url: 'https://res.cloudinary.com/demo/image/upload/v1/tutallermecanicomx/evidencias/foto_lock.jpg', public_id: 'tutallermecanicomx/evidencias/foto_lock', tipo: 'Recepción' }]
    }
  });
  assert.equal(srvEmp.status, 200);

  // Verificar precio oficial de inventario (2 x 250 = 500, NO 10) y comisión = 0 (NO 95)
  const expDespues = await reqJson(`/api/clientes/${cliEmp.data.id}/completo`, { token: adminToken });
  const srvRow = expDespues.data.vehiculos[0].servicios.find((s) => s.id === srvEmp.data.id);
  assert.equal(Number(srvRow.costo_piezas), 500);
  assert.equal(Number(srvRow.porcentaje_comision), 0);

  // Empleado no puede borrar evidencia guardada en la orden (IDOR bloqueado -> 403)
  const delEviEmp = await reqJson('/api/evidencias/eliminar', {
    method: 'POST',
    token: empToken,
    body: { public_id: 'tutallermecanicomx/evidencias/foto_lock' }
  });
  assert.equal(delEviEmp.status, 403);

  // 5. Pago en orden $0 rechazado; pago en fecha distinta (noviembre) reflejado en reporte de noviembre; rebajar total debajo de pagado rechazado
  const srvCero = await reqJson('/api/servicios', {
    method: 'POST',
    token: adminToken,
    body: { vehiculo_id: veh.data.id, fecha: '2026-11-05', diagnostico: 'Revisión cortesía $0', estado: 'En Proceso', costo_mano_obra: 0 }
  });
  const pagoCero = await reqJson(`/api/servicios/${srvCero.data.id}/pagos`, {
    method: 'POST',
    token: adminToken,
    body: { monto: 100, metodo_pago: 'Efectivo', fecha: '2026-11-05' }
  });
  assert.equal(pagoCero.status, 400);

  const pagoNov = await reqJson(`/api/servicios/${srvEmp.data.id}/pagos`, {
    method: 'POST',
    token: adminToken,
    body: { monto: 600, metodo_pago: 'Transferencia', fecha: '2026-11-05' }
  });
  assert.equal(pagoNov.status, 200);

  // Reporte de noviembre debe mostrar los $600 cobrados en noviembre aunque la orden se abrió el 28 de octubre
  const repNov = await reqJson('/api/reportes/financiero?desde=2026-11-01&hasta=2026-11-30', { token: adminToken });
  assert.equal(repNov.status, 200);
  const sumaMetodos = repNov.data.por_metodo_pago.reduce((acc, m) => acc + m.total, 0);
  assert.equal(Number(sumaMetodos.toFixed(2)), repNov.data.resumen.total_cobrado);
  assert.ok(repNov.data.resumen.total_cobrado >= 600);

  // No se puede rebajar el total debajo de $600 ya pagados ni regresar a Cotización
  const rebajaMal = await reqJson(`/api/servicios/${srvEmp.data.id}`, {
    method: 'PUT',
    token: adminToken,
    body: { fecha: '2026-10-28', diagnostico: 'Intento rebaja', estado: 'En Proceso', costo_mano_obra: 100, refacciones: [] }
  });
  assert.equal(rebajaMal.status, 400);

  const revertCotMal = await reqJson(`/api/servicios/${srvEmp.data.id}/estado`, {
    method: 'PUT',
    token: adminToken,
    body: { estado: 'Cotización' }
  });
  assert.equal(revertCotMal.status, 400);

  // Admin liquida saldo pendiente ($400 restantes de $1,000) y marca Entregado; empleado NO puede modificar ni revertir una orden ya Entregado (403)
  const liquidarEmp = await reqJson(`/api/servicios/${srvEmp.data.id}/pagos`, {
    method: 'POST',
    token: adminToken,
    body: { monto: 400, metodo_pago: 'Efectivo', notas: 'Liquidación previa a entrega' }
  });
  assert.equal(liquidarEmp.status, 200);
  const marcarEnt = await reqJson(`/api/servicios/${srvEmp.data.id}/estado`, {
    method: 'PUT',
    token: adminToken,
    body: { estado: 'Entregado' }
  });
  assert.equal(marcarEnt.status, 200);
  const empEditEnt = await reqJson(`/api/servicios/${srvEmp.data.id}/estado`, {
    method: 'PUT',
    token: empToken,
    body: { estado: 'En Proceso' }
  });
  assert.equal(empEditEnt.status, 403);

  // 6. Gastos RBAC: empleado no ve nómina/renta registrados por admin
  const gastoNomina = await reqJson('/api/gastos', {
    method: 'POST',
    token: adminToken,
    body: { fecha: '2026-11-05', categoria: 'Nómina y Comisiones', concepto: 'Nómina confidencial', motivo: 'Pago quincenal', monto: 8000 }
  });
  assert.equal(gastoNomina.status, 200);
  const gastosEmpView = await reqJson('/api/gastos?desde=2026-11-01&hasta=2026-11-30', { token: empToken });
  assert.equal(gastosEmpView.status, 200);
  assert.equal(gastosEmpView.data.items.some((g) => g.id === gastoNomina.data.id), false);

  // 7. Edición manual de vehículo/placas en cita existente se respeta y vehiculo_id ajeno se rechaza (400)
  const citaEd = await reqJson('/api/citas', {
    method: 'POST',
    token: adminToken,
    body: { tipo_cliente: 'existente', cliente_id: cliEmp.data.id, vehiculo_id: veh.data.id, fecha: '2026-12-26', hora: '09:00', motivo: 'Revisión general' }
  });
  assert.equal(citaEd.status, 201);

  const editManual = await reqJson(`/api/citas/${citaEd.data.id}`, {
    method: 'PUT',
    token: adminToken,
    body: { fecha: '2026-12-26', hora: '09:30', motivo: 'Revisión general', vehiculo_desc: 'Vehículo alterno editado', placas: 'ALT-999' }
  });
  assert.equal(editManual.status, 200);
  const verCita = await reqJson('/api/citas?q=ALT-999', { token: adminToken });
  assert.equal(verCita.data.items.some((x) => x.id === citaEd.data.id && x.placas === 'ALT-999'), true);

  // Vehículo ajeno rechazado en PUT /api/citas/:id
  const editAjeno = await reqJson(`/api/citas/${citaEd.data.id}`, {
    method: 'PUT',
    token: adminToken,
    body: { vehiculo_id: 1, fecha: '2026-12-26', hora: '09:30', motivo: 'Intento ajeno' }
  });
  assert.equal(editAjeno.status, 400);

  // Limpiar empleado temporal
  const listaU = await reqJson('/api/usuarios', { token: adminToken });
  const empRow = listaU.data.find((u) => u.username === 'emp_rbac_test');
  await reqJson(`/api/usuarios/${empRow.id}`, { method: 'DELETE', token: adminToken });
});

test('P2/P3: Auditoría persistente, Respaldo JSON sin hashes, teléfono normalizado, empalme de citas y marca blanca', async () => {
  // 1. Configuración pública incluye dominio_app (marca blanca)
  const pubCfg = await reqJson('/api/config/publica');
  assert.equal(pubCfg.status, 200);
  assert.ok(typeof pubCfg.data.dominio_app === 'string' && pubCfg.data.dominio_app.length > 0);

  // 2. Crear empleado temporal para verificar RBAC en auditoría/respaldo y validación de username
  const badUser = await reqJson('/api/usuarios', {
    method: 'POST',
    token: adminToken,
    body: { username: 'usuario invalido!', password: 'Password123!', rol: 'empleado' }
  });
  assert.equal(badUser.status, 400);

  const dupCaseUser = await reqJson('/api/usuarios', {
    method: 'POST',
    token: adminToken,
    body: { username: 'ADMIN', password: 'Password123!', rol: 'empleado' }
  });
  assert.equal(dupCaseUser.status, 400);

  const empCreate = await reqJson('/api/usuarios', {
    method: 'POST',
    token: adminToken,
    body: { username: 'emp_p2_check', password: 'EmpP2Password!', rol: 'empleado' }
  });
  assert.equal(empCreate.status, 200);

  const empLogin = await reqJson('/api/login', {
    method: 'POST',
    body: { username: 'emp_p2_check', password: 'EmpP2Password!' }
  });
  assert.equal(empLogin.status, 200);
  const empToken = empLogin.data.token;

  // Empleado no puede leer auditoría ni descargar respaldo (403)
  const audEmp = await reqJson('/api/admin/auditoria', { token: empToken });
  assert.equal(audEmp.status, 403);
  const respEmp = await reqJson('/api/admin/respaldo', { token: empToken });
  assert.equal(respEmp.status, 403);

  // 3. Teléfono normalizado bloquea duplicados con espacios/guiones/paréntesis
  const cliBase = await reqJson('/api/clientes', {
    method: 'POST',
    token: adminToken,
    body: { nombre: 'Cliente Tel Normalizado', telefono: '5511223344' }
  });
  assert.equal(cliBase.status, 200);

  const cliDupFmt = await reqJson('/api/clientes', {
    method: 'POST',
    token: adminToken,
    body: { nombre: 'Cliente Tel Con Guiones', telefono: '(55) 1122-3344' }
  });
  assert.equal(cliDupFmt.status, 400);

  const citaDupFmt = await reqJson('/api/citas', {
    method: 'POST',
    token: adminToken,
    body: {
      tipo_cliente: 'nuevo',
      cliente_nombre: 'Duplicado En Cita',
      cliente_telefono: '55-1122-3344',
      fecha: '2026-12-28',
      hora: '10:00',
      motivo: 'Diagnóstico general'
    }
  });
  assert.equal(citaDupFmt.status, 409);

  // 4. Empalme de mecánico en citas (misma fecha, hora y mecánico -> 409)
  const mecPedroMec = await reqJson('/api/mecanicos', {
    method: 'POST',
    token: adminToken,
    body: { nombre: 'Pedro Mecánico', especialidad: 'Frenos' }
  });
  assert.equal(mecPedroMec.status, 201);

  const c1 = await reqJson('/api/citas', {
    method: 'POST',
    token: adminToken,
    body: {
      tipo_cliente: 'existente',
      cliente_id: cliBase.data.id,
      fecha: '2026-12-29',
      hora: '11:00',
      estado: 'Programada',
      mecanico_asignado: 'Pedro Mecánico',
      motivo: 'Cambio de frenos'
    }
  });
  assert.equal(c1.status, 201);

  const cEmpalme = await reqJson('/api/citas', {
    method: 'POST',
    token: adminToken,
    body: {
      tipo_cliente: 'existente',
      cliente_id: cliBase.data.id,
      fecha: '2026-12-29',
      hora: '11:00',
      estado: 'Programada',
      mecanico_asignado: 'pedro mecánico',
      motivo: 'Otra cita mismo horario'
    }
  });
  assert.equal(cEmpalme.status, 409);

  // Otro horario u otro mecánico sí se permite
  const cLibre = await reqJson('/api/citas', {
    method: 'POST',
    token: adminToken,
    body: {
      tipo_cliente: 'existente',
      cliente_id: cliBase.data.id,
      fecha: '2026-12-29',
      hora: '12:00',
      estado: 'Programada',
      mecanico_asignado: 'Pedro Mecánico',
      motivo: 'Horario siguiente'
    }
  });
  assert.equal(cLibre.status, 201);

  // Reagendar cLibre al horario ocupado de c1 también devuelve 409
  const cReagEmp = await reqJson(`/api/citas/${cLibre.data.id}/reagendar`, {
    method: 'PUT',
    token: adminToken,
    body: { nueva_fecha: '2026-12-29', nueva_hora: '11:00', notas: 'Intento empalme' }
  });
  assert.equal(cReagEmp.status, 409);

  // 5. Respaldo JSON completo sin password hashes + Auditoría persistente
  const respAdmin = await reqJson('/api/admin/respaldo', { token: adminToken });
  assert.equal(respAdmin.status, 200);
  assert.ok(respAdmin.data.datos);
  assert.ok(Array.isArray(respAdmin.data.datos.usuarios));
  assert.ok(respAdmin.data.datos.usuarios.length >= 1);
  assert.equal('password' in respAdmin.data.datos.usuarios[0], false);

  const audAdmin = await reqJson('/api/admin/auditoria?limit=50', { token: adminToken });
  assert.equal(audAdmin.status, 200);
  assert.ok(Array.isArray(audAdmin.data.items));
  assert.ok(audAdmin.data.items.some((e) => e.accion === 'RESPALDO_DESCARGADO'));
  assert.ok(audAdmin.data.items.some((e) => e.accion === 'USUARIO_CREADO'));

  // Limpiar empleado temporal
  const listaU = await reqJson('/api/usuarios', { token: adminToken });
  const empRow = listaU.data.find((u) => u.username === 'emp_p2_check');
  await reqJson(`/api/usuarios/${empRow.id}`, { method: 'DELETE', token: adminToken });
});

test('Arquitectura Multi-Taller: Super-Admin, aislamiento total, onboarding, claves visibles, bloqueo y borrado', async () => {
  // 1. Admin de taller NO puede entrar en modo superadmin (403)
  const badSuper = await reqJson('/api/login', {
    method: 'POST',
    body: { username: 'admin', password: 'AdminPasswordNueva2026!', modo: 'superadmin' }
  });
  assert.equal(badSuper.status, 403);

  // 2. Super-Admin NO puede entrar desde pestaña de taller (403), pero SÍ en Administración del Sistema (200)
  const saModoMal = await reqJson('/api/login', {
    method: 'POST',
    body: { username: 'superadmin', password: 'SuperAdmin2026!', modo: 'taller' }
  });
  assert.equal(saModoMal.status, 403);

  const saLogin = await reqJson('/api/login', {
    method: 'POST',
    body: { username: 'superadmin', password: 'SuperAdmin2026!', modo: 'superadmin' }
  });
  assert.equal(saLogin.status, 200);
  assert.equal(saLogin.data.rol, 'superadmin');
  const saToken = saLogin.data.token;

  // Admin de taller no puede acceder a /api/superadmin/*
  const noSa = await reqJson('/api/superadmin/resumen', { token: adminToken });
  assert.equal(noSa.status, 403);

  // 3. Super-Admin crea Taller #2 independiente con su administrador principal
  const crearT2 = await reqJson('/api/superadmin/talleres', {
    method: 'POST',
    token: saToken,
    body: {
      nombre: 'Taller Automotriz Norte',
      notas: 'Plan Empresarial',
      admin_username: 'admin_norte',
      admin_password: 'NortePass123!',
      tema_default: 'dark'
    }
  });
  assert.equal(crearT2.status, 201);
  const taller2Id = crearT2.data.id;
  assert.ok(taller2Id >= 2);

  // 4. Primer login de admin_norte: entra a Taller #2 con onboarding_completado = false
  const t2Login = await reqJson('/api/login', {
    method: 'POST',
    body: { username: 'admin_norte', password: 'NortePass123!', modo: 'taller' }
  });
  assert.equal(t2Login.status, 200);
  assert.equal(t2Login.data.taller_id, taller2Id);
  assert.equal(t2Login.data.onboarding_completado, false);
  let t2Token = t2Login.data.token;

  // Antes de completar el onboarding, los endpoints operativos devuelven 403 ONBOARDING_PENDIENTE
  const bypassPatio = await reqJson('/api/servicios/patio/tablero', { token: t2Token });
  assert.equal(bypassPatio.status, 403);
  assert.equal(bypassPatio.data.codigo, 'ONBOARDING_PENDIENTE');
  const miTallerPreOnb = await reqJson('/api/config/mi-taller', { token: t2Token });
  assert.equal(miTallerPreOnb.status, 200);

  // Consultar /api/onboarding/estado antes de completar: devuelve 5 paquetes sugeridos y comision_mecanico_default
  const onbEstado = await reqJson('/api/onboarding/estado', { token: t2Token });
  assert.equal(onbEstado.status, 200);
  assert.equal(onbEstado.data.onboarding_completado, false);
  assert.equal(onbEstado.data.es_admin, true);
  assert.equal(typeof onbEstado.data.config.comision_mecanico_default, 'number');
  assert.ok(Array.isArray(onbEstado.data.paquetes_sugeridos) && onbEstado.data.paquetes_sugeridos.length >= 5);

  // Onboarding exige al menos 1 mecánico y valida teléfono/CP opcionales si se envían mal
  const onbFail = await reqJson('/api/onboarding/completar', {
    method: 'POST',
    token: t2Token,
    body: { nombre_taller: 'Taller Norte Pro', mecanicos: [] }
  });
  assert.equal(onbFail.status, 400);

  const onbTelMalo = await reqJson('/api/onboarding/completar', {
    method: 'POST',
    token: t2Token,
    body: { nombre_taller: 'Taller Norte Pro', telefono: '123', mecanicos: [{ nombre: 'Miguel Norte' }] }
  });
  assert.equal(onbTelMalo.status, 400);

  const onbCpMalo = await reqJson('/api/onboarding/completar', {
    method: 'POST',
    token: t2Token,
    body: { nombre_taller: 'Taller Norte Pro', codigo_postal_fiscal: '640', mecanicos: [{ nombre: 'Miguel Norte' }] }
  });
  assert.equal(onbCpMalo.status, 400);

  // Completar asistente inicial con identidad, datos fiscales, comisión default, 1 mecánico y 3 paquetes básicos
  const onbOk = await reqJson('/api/onboarding/completar', {
    method: 'POST',
    token: t2Token,
    body: {
      nombre_taller: 'Taller Norte Pro',
      subtitulo: 'Especialistas en Frenos y Afinación',
      telefono: '8112223344',
      direccion: 'Av. Universidad 450, Monterrey',
      rfc: 'TNP200101AB1',
      razon_social: 'TALLER NORTE PRO SA DE CV',
      regimen_fiscal: '601 - General de Ley Personas Morales',
      codigo_postal_fiscal: '64000',
      tema_default: 'dark',
      comision_mecanico_default: 10,
      mecanicos: [{ nombre: 'Miguel Norte', especialidad: 'Afinación y Frenos', porcentaje_comision: 15 }],
      paquetes: [
        { nombre: 'Afinación Mayor / Menor', descripcion_diagnostico: 'Afinación', trabajo_realizado: 'Cambio de aceite y filtros', costo_mano_obra: 650, proximo_meses: 6, proximo_km_delta: 10000 },
        { nombre: 'Servicio de Frenos', descripcion_diagnostico: 'Frenos', trabajo_realizado: 'Cambio de balatas', costo_mano_obra: 550, proximo_meses: 6, proximo_km_delta: 10000 },
        { nombre: 'Diagnóstico Computarizado OBD-II', descripcion_diagnostico: 'Escaneo', trabajo_realizado: 'Lectura de códigos DTC', costo_mano_obra: 350 }
      ]
    }
  });
  assert.equal(onbOk.status, 200);
  assert.equal(onbOk.data.onboarding_completado, true);
  assert.equal(onbOk.data.config.comision_mecanico_default, 10);
  assert.equal(onbOk.data.mecanicos_creados, 1);
  assert.equal(onbOk.data.paquetes_creados, 3);

  // Re-ejecutar onboarding una vez completado debe devolver 409
  const onbRepetido = await reqJson('/api/onboarding/completar', {
    method: 'POST',
    token: t2Token,
    body: {
      nombre_taller: 'Intento Re-Onboarding',
      mecanicos: [{ nombre: 'Otro Mec' }]
    }
  });
  assert.equal(onbRepetido.status, 409);

  // P0-1: Taller #2 NO puede adjuntar ni eliminar logos/evidencias de Taller #1 (IDOR Cloudinary bloqueado)
  const logoIdor = await reqJson('/api/config/taller', {
    method: 'PUT',
    token: t2Token,
    body: {
      nombre_taller: 'Taller Norte Pro',
      logo_url: 'https://res.cloudinary.com/demo/image/upload/v1/tutallermecanicomx/logos/taller_1/ajeno.png',
      logo_public_id: 'tutallermecanicomx/logos/taller_1/ajeno'
    }
  });
  assert.equal(logoIdor.status, 400);

  const logoDelIdor = await reqJson('/api/config/logo/eliminar', {
    method: 'POST',
    token: t2Token,
    body: { public_id: 'tutallermecanicomx/logos/taller_1/ajeno' }
  });
  assert.equal(logoDelIdor.status, 403);

  const eviDelIdor = await reqJson('/api/evidencias/eliminar', {
    method: 'POST',
    token: t2Token,
    body: { public_id: 'tutallermecanicomx/evidencias/taller_1/ajena' }
  });
  assert.equal(eviDelIdor.status, 403);

  // Verificar que Taller #2 ve su propio mecánico y paquetes, y CERO datos de Taller #1
  const t2Mecs = await reqJson('/api/mecanicos/lista', { token: t2Token });
  assert.equal(t2Mecs.status, 200);
  assert.ok(t2Mecs.data.includes('Miguel Norte'));

  const t2Pkgs = await reqJson('/api/paquetes', { token: t2Token });
  assert.equal(t2Pkgs.status, 200);
  assert.equal(t2Pkgs.data.length, 3);

  const t2Patio = await reqJson('/api/servicios/patio/tablero', { token: t2Token });
  assert.equal(t2Patio.status, 200);
  assert.equal(t2Patio.data.activos.length, 0);

  // 5. Aislamiento total: Taller #2 puede registrar el MISMO teléfono y MISMA placa que Taller #1
  const cliT2 = await reqJson('/api/clientes', {
    method: 'POST',
    token: t2Token,
    body: { nombre: 'Cliente Aislado Norte', telefono: '5511223344' }
  });
  assert.equal(cliT2.status, 200);

  const vehT2 = await reqJson('/api/vehiculos', {
    method: 'POST',
    token: t2Token,
    body: { cliente_id: cliT2.data.id, marca: 'Nissan', modelo: 'Versa', anio: 2024, placas: 'CIT-100', kilometraje: 12000 }
  });
  assert.equal(vehT2.status, 200);

  // Intento cross-tenant: Taller #2 intenta leer cliente #1 de Taller #1 -> 404
  const crossCli = await reqJson('/api/clientes/1/completo', { token: t2Token });
  assert.equal(crossCli.status, 404);

  // Respaldo JSON de Taller #2 solo contiene sus propios datos (1 cliente, 1 vehículo, 0 datos de Taller #1)
  const respT2 = await reqJson('/api/admin/respaldo', { token: t2Token });
  assert.equal(respT2.status, 200);
  assert.equal(respT2.data.taller_id, taller2Id);
  assert.equal(respT2.data.datos.clientes.length, 1);
  assert.equal(respT2.data.datos.clientes[0].nombre, 'Cliente Aislado Norte');

  // 6. Admin del Taller #2 crea su propio asistente y cambia su propia contraseña -> Super-Admin puede ver ambas
  const asistT2 = await reqJson('/api/usuarios', {
    method: 'POST',
    token: t2Token,
    body: { username: 'asist_norte', password: 'AsistNorte123!', rol: 'empleado' }
  });
  assert.equal(asistT2.status, 200);

  const chPassT2 = await reqJson('/api/usuarios/cambiar-password', {
    method: 'PUT',
    token: t2Token,
    body: { password_actual: 'NortePass123!', password_nueva: 'NorteNueva2026!' }
  });
  assert.equal(chPassT2.status, 200);
  t2Token = chPassT2.data.token;

  const saUsersT2 = await reqJson(`/api/superadmin/talleres/${taller2Id}/usuarios`, { token: saToken });
  assert.equal(saUsersT2.status, 200);
  assert.match(saUsersT2.headers.get('cache-control') || '', /no-store/i);
  const adminNorteRow = saUsersT2.data.usuarios.find((u) => u.username === 'admin_norte');
  const asistNorteRow = saUsersT2.data.usuarios.find((u) => u.username === 'asist_norte');
  // El listado en lote NO expone contraseñas en claro (solo indicador tiene_password_vault)
  assert.equal(adminNorteRow.password_visible, undefined);
  assert.equal(adminNorteRow.tiene_password_vault, true);
  assert.equal(asistNorteRow.tiene_password_vault, true);

  // Revelado bajo demanda auditado con Cache-Control: no-store
  const revAdmin = await reqJson(`/api/superadmin/usuarios/${adminNorteRow.id}/revelar-password`, {
    method: 'POST',
    token: saToken
  });
  assert.equal(revAdmin.status, 200);
  assert.match(revAdmin.headers.get('cache-control') || '', /no-store/i);
  assert.equal(revAdmin.data.password_visible, 'NorteNueva2026!');

  const revAsist = await reqJson(`/api/superadmin/usuarios/${asistNorteRow.id}/revelar-password`, {
    method: 'POST',
    token: saToken
  });
  assert.equal(revAsist.status, 200);
  assert.equal(revAsist.data.password_visible, 'AsistNorte123!');

  // Super-Admin no puede eliminar ni suspender al único admin activo de Taller #2
  const delUnicoAdmin = await reqJson(`/api/superadmin/usuarios/${adminNorteRow.id}`, {
    method: 'DELETE',
    token: saToken
  });
  assert.equal(delUnicoAdmin.status, 400);

  // Co-Admin no puede cambiar la contraseña del Admin Principal (P1-2)
  const crearCoAdmin = await reqJson('/api/usuarios', {
    method: 'POST',
    token: t2Token,
    body: { username: 'coadmin_norte', password: 'CoAdminPass123!', rol: 'admin' }
  });
  assert.equal(crearCoAdmin.status, 200);
  const loginCoAdmin = await reqJson('/api/login', {
    method: 'POST',
    body: { username: 'coadmin_norte', password: 'CoAdminPass123!', modo: 'taller' }
  });
  assert.equal(loginCoAdmin.status, 200);
  const secuestroPrincipal = await reqJson(`/api/usuarios/${adminNorteRow.id}/password`, {
    method: 'PUT',
    token: loginCoAdmin.data.token,
    body: { password_nueva: 'Secuestro123!' }
  });
  assert.equal(secuestroPrincipal.status, 403);

  // 7. Super-Admin bloquea Taller #2 -> sesión activa queda bloqueada de inmediato (403) y login rechazado (403)
  const bloqRes = await reqJson(`/api/superadmin/talleres/${taller2Id}/estado`, {
    method: 'PUT',
    token: saToken,
    body: { activo: false, motivo_bloqueo: 'Pago pendiente' }
  });
  assert.equal(bloqRes.status, 200);

  const reqBloqueado = await reqJson('/api/servicios/patio/tablero', { token: t2Token });
  assert.equal(reqBloqueado.status, 403);
  assert.equal(reqBloqueado.data.codigo, 'TALLER_BLOQUEADO');

  const loginBloqueado = await reqJson('/api/login', {
    method: 'POST',
    body: { username: 'admin_norte', password: 'NorteNueva2026!', modo: 'taller' }
  });
  assert.equal(loginBloqueado.status, 403);
  assert.equal(loginBloqueado.data.codigo, 'TALLER_BLOQUEADO');
  assert.equal(loginBloqueado.data.motivo_bloqueo, 'Pago pendiente');

  // Mientras Taller #2 está bloqueado, Taller #1 inicia sesión y opera sin aviso de bloqueo alguno
  const loginT1Ok = await reqJson('/api/login', {
    method: 'POST',
    body: { username: 'admin', password: 'AdminPasswordNueva2026!', modo: 'taller' }
  });
  assert.equal(loginT1Ok.status, 200);
  assert.equal(loginT1Ok.data.motivo_bloqueo, undefined);
  assert.equal(loginT1Ok.data.codigo, undefined);

  // 8. Super-Admin desbloquea Taller #2 -> vuelve a operar inmediatamente
  const desbloqRes = await reqJson(`/api/superadmin/talleres/${taller2Id}/estado`, {
    method: 'PUT',
    token: saToken,
    body: { activo: true }
  });
  assert.equal(desbloqRes.status, 200);

  const reqOkDespues = await reqJson('/api/servicios/patio/tablero', { token: t2Token });
  assert.equal(reqOkDespues.status, 200);

  // 9. Super-Admin elimina Taller #2 -> datos eliminados sin afectar Taller #1
  const delT2 = await reqJson(`/api/superadmin/talleres/${taller2Id}`, {
    method: 'DELETE',
    token: saToken
  });
  assert.equal(delT2.status, 200);

  const resumenFinal = await reqJson('/api/superadmin/resumen', { token: saToken });
  assert.equal(resumenFinal.status, 200);
  assert.equal(resumenFinal.data.talleres.some((t) => t.id === taller2Id), false);
  assert.ok(resumenFinal.data.talleres.some((t) => t.id === 1 && t.total_clientes >= 1));
});

test('Login rate limit: 6 inicios exitosos seguidos no bloquean; 5 fallidos sí devuelven 429', async () => {
  const headersIp = { 'X-Forwarded-For': '10.99.99.99' };
  for (let i = 0; i < 6; i++) {
    const ok = await reqJson('/api/login', {
      method: 'POST',
      headers: headersIp,
      body: { username: 'admin', password: 'AdminPasswordNueva2026!' }
    });
    assert.equal(ok.status, 200);
  }

  for (let i = 0; i < 5; i++) {
    const fail = await reqJson('/api/login', {
      method: 'POST',
      headers: headersIp,
      body: { username: 'admin', password: 'incorrecta' }
    });
    assert.equal(fail.status, 401);
  }

  const blocked = await reqJson('/api/login', {
    method: 'POST',
    headers: headersIp,
    body: { username: 'admin', password: 'incorrecta' }
  });
  assert.equal(blocked.status, 429);
});

test('Auditoría v2.5 P1-P3: pagos en Cotización, permisos empleado (evidencias/DVI/gastos), comisión mecánico y citas reactivadas', async () => {
  // Crear empleado temporal y mecánico con comisión propia (25%)
  const crearEmp = await reqJson('/api/usuarios', {
    method: 'POST',
    token: adminToken,
    body: { username: 'emp_audit_v25', password: 'AuditPass2026!', rol: 'empleado' }
  });
  assert.equal(crearEmp.status, 200);
  const loginEmp = await reqJson('/api/login', {
    method: 'POST',
    body: { username: 'emp_audit_v25', password: 'AuditPass2026!', modo: 'taller' }
  });
  assert.equal(loginEmp.status, 200);
  const empToken = loginEmp.data.token;

  const mec = await reqJson('/api/mecanicos', {
    method: 'POST',
    token: adminToken,
    body: { nombre: 'Maestro Comision 25', especialidad: 'Motor', porcentaje_comision: 25 }
  });
  assert.equal(mec.status, 201);

  const mecPut = await reqJson(`/api/mecanicos/${mec.data.id}`, {
    method: 'PUT',
    token: adminToken,
    body: { nombre: 'Maestro Comision 25', especialidad: 'Motor y Transmisión', porcentaje_comision: 25 }
  });
  assert.equal(mecPut.status, 200);

  // Empleado no puede registrar gasto en categoría restringida (Nómina y Comisiones -> 403)
  const gastoNomEmp = await reqJson('/api/gastos', {
    method: 'POST',
    token: empToken,
    body: {
      fecha: '2026-12-15',
      categoria: 'Nómina y Comisiones',
      concepto: 'Intento no autorizado',
      motivo: 'Prueba RBAC',
      monto: 500
    }
  });
  assert.equal(gastoNomEmp.status, 403);

  const cli = await reqJson('/api/clientes', {
    method: 'POST',
    token: adminToken,
    body: { nombre: 'Cliente Audit v25', telefono: '984-303.03/03' }
  });
  assert.equal(cli.status, 200);

  // Teléfono duplicado con distinto separador (./) también rechazado (P3-3)
  const cliDupSep = await reqJson('/api/clientes', {
    method: 'POST',
    token: adminToken,
    body: { nombre: 'Duplicado Sep', telefono: '9843030303' }
  });
  assert.equal(cliDupSep.status, 400);

  const veh = await reqJson('/api/vehiculos', {
    method: 'POST',
    token: adminToken,
    body: { cliente_id: cli.data.id, marca: 'Kia', modelo: 'Rio', anio: 2024, placas: 'AUD-250', kilometraje: 15000 }
  });
  assert.equal(veh.status, 200);

  // 1. Pago en Cotización debe rechazarse (400)
  const cot = await reqJson('/api/servicios', {
    method: 'POST',
    token: adminToken,
    body: {
      vehiculo_id: veh.data.id,
      fecha: '2026-08-10',
      diagnostico: 'Cotización sin aprobar',
      estado: 'Cotización',
      costo_mano_obra: 1000
    }
  });
  assert.equal(cot.status, 200);
  const pagoCot = await reqJson(`/api/servicios/${cot.data.id}/pagos`, {
    method: 'POST',
    token: adminToken,
    body: { monto: 500, metodo_pago: 'Efectivo', fecha: '2026-08-10' }
  });
  assert.equal(pagoCot.status, 400);

  // 2. Orden con evidencia + comisión heredada de mecánico (25% de $1,000 = $250) y otra con 0% explícito
  const srvMec = await reqJson('/api/servicios', {
    method: 'POST',
    token: adminToken,
    body: {
      vehiculo_id: veh.data.id,
      fecha: '2026-08-11',
      diagnostico: 'Servicio con comisión de mecánico',
      estado: 'En Proceso',
      costo_mano_obra: 1000,
      mecanico_asignado: 'Maestro Comision 25',
      evidencias: [
        {
          url: 'https://res.cloudinary.com/demo/image/upload/v1/tutallermecanicomx/evidencias/taller_1/ev_prot.jpg',
          public_id: 'tutallermecanicomx/evidencias/taller_1/ev_prot',
          tipo: 'Recepción'
        }
      ]
    }
  });
  assert.equal(srvMec.status, 200);

  const veh2 = await reqJson('/api/vehiculos', {
    method: 'POST',
    token: adminToken,
    body: { cliente_id: cli.data.id, marca: 'Nissan', modelo: 'Sentra', anio: 2021, placas: 'AUD-002' }
  });
  assert.equal(veh2.status, 200);

  const srvCeroCom = await reqJson('/api/servicios', {
    method: 'POST',
    token: adminToken,
    body: {
      vehiculo_id: veh2.data.id,
      fecha: '2026-08-11',
      diagnostico: 'Garantía sin comisión (0% explícito)',
      estado: 'En Proceso',
      costo_mano_obra: 1000,
      mecanico_asignado: 'Maestro Comision 25',
      porcentaje_comision: '0'
    }
  });
  assert.equal(srvCeroCom.status, 200);

  // Reporte del 11 de agosto: comisión debe ser exactamente $250 (25% de la primera + 0% de la segunda)
  const repAgo = await reqJson('/api/reportes/financiero?desde=2026-08-11&hasta=2026-08-11', { token: adminToken });
  assert.equal(repAgo.status, 200);
  assert.equal(repAgo.data.resumen.total_comisiones, 250);

  // Filtro de estado inválido en reportes devuelve 400 (P2-5)
  const repBadEstado = await reqJson('/api/reportes/financiero?estado=Inventado', { token: adminToken });
  assert.equal(repBadEstado.status, 400);

  // Empleado NO puede borrar evidencias guardadas mediante PUT /api/servicios/:id (403)
  const empQuitarEvi = await reqJson(`/api/servicios/${srvMec.data.id}`, {
    method: 'PUT',
    token: empToken,
    body: {
      fecha: '2026-08-11',
      diagnostico: 'Intento borrar evidencia',
      estado: 'En Proceso',
      costo_mano_obra: 1000,
      evidencias: []
    }
  });
  assert.equal(empQuitarEvi.status, 403);

  // Admin liquida saldo y marca Entregado; empleado NO puede modificar el DVI de una orden entregada (403)
  const liqMec = await reqJson(`/api/servicios/${srvMec.data.id}/pagos`, {
    method: 'POST',
    token: adminToken,
    body: { monto: 1000, metodo_pago: 'Efectivo', notas: 'Liquidación previa a entrega' }
  });
  assert.equal(liqMec.status, 200);
  const entMec = await reqJson(`/api/servicios/${srvMec.data.id}/estado`, {
    method: 'PUT',
    token: adminToken,
    body: { estado: 'Entregado' }
  });
  assert.equal(entMec.status, 200);
  const empDviEnt = await reqJson(`/api/servicios/${srvMec.data.id}/dvi`, {
    method: 'PUT',
    token: empToken,
    body: { nivel_combustible: '1/2', puntos: [{ id: 'aceite', categoria: 'Motor', nombre: 'Aceite', estado: 'verde', nota: '' }] }
  });
  assert.equal(empDviEnt.status, 403);

  // 3. Citas: reactivar una cita No cumplida cuando el horario ya lo ocupó otra cita -> 409 (P2-4)
  const citaA = await reqJson('/api/citas', {
    method: 'POST',
    token: adminToken,
    body: {
      tipo_cliente: 'existente',
      cliente_id: cli.data.id,
      fecha: '2026-09-10',
      hora: '10:00',
      estado: 'No cumplida',
      mecanico_asignado: 'Maestro Comision 25',
      motivo: 'Cita originalmente no cumplida'
    }
  });
  assert.equal(citaA.status, 201);
  const citaB = await reqJson('/api/citas', {
    method: 'POST',
    token: adminToken,
    body: {
      tipo_cliente: 'existente',
      cliente_id: cli.data.id,
      fecha: '2026-09-10',
      hora: '10:00',
      estado: 'Programada',
      mecanico_asignado: 'Maestro Comision 25',
      motivo: 'Cita que ocupa el horario'
    }
  });
  assert.equal(citaB.status, 201);
  const reactivarEmpalme = await reqJson(`/api/citas/${citaA.data.id}/estado`, {
    method: 'PUT',
    token: adminToken,
    body: { estado: 'Programada' }
  });
  assert.equal(reactivarEmpalme.status, 409);

  // Limpiar empleado temporal
  const listaU = await reqJson('/api/usuarios', { token: adminToken });
  const empRow = listaU.data.find((u) => u.username === 'emp_audit_v25');
  await reqJson(`/api/usuarios/${empRow.id}`, { method: 'DELETE', token: adminToken });
});

test('Patio Completado -> Entregado: bloquea cliente tradicional con saldo pendiente y permite Flotillas/Empresas', async () => {
  // 1. Cliente tradicional (es_flotilla = 0)
  const cliTrad = await reqJson('/api/clientes', {
    method: 'POST',
    token: adminToken,
    body: { nombre: 'Cliente Tradicional Saldo', telefono: '9981112233', es_flotilla: false }
  });
  assert.equal(cliTrad.status, 200);

  const vehTrad = await reqJson('/api/vehiculos', {
    method: 'POST',
    token: adminToken,
    body: { cliente_id: cliTrad.data.id, marca: 'Nissan', modelo: 'Versa', anio: 2022, placas: 'TRD-101' }
  });
  assert.equal(vehTrad.status, 200);

  const srvTrad = await reqJson('/api/servicios', {
    method: 'POST',
    token: adminToken,
    body: {
      vehiculo_id: vehTrad.data.id,
      fecha: '2026-12-17',
      diagnostico: 'Frenos delanteros',
      estado: 'Completado',
      costo_mano_obra: 1200
    }
  });
  assert.equal(srvTrad.status, 200);

  // Abono parcial ($500 de $1,200) -> todavía hay saldo pendiente ($700)
  const abono = await reqJson(`/api/servicios/${srvTrad.data.id}/pagos`, {
    method: 'POST',
    token: adminToken,
    body: { monto: 500, metodo_pago: 'Efectivo' }
  });
  assert.equal(abono.status, 200);

  // Intentar pasar a Entregado vía PUT /:id/estado -> 400
  const bloqEstado = await reqJson(`/api/servicios/${srvTrad.data.id}/estado`, {
    method: 'PUT',
    token: adminToken,
    body: { estado: 'Entregado' }
  });
  assert.equal(bloqEstado.status, 400);
  assert.match(bloqEstado.data.error, /saldo pendiente/i);

  // Intentar pasar a Entregado vía PUT /:id -> 400
  const bloqPut = await reqJson(`/api/servicios/${srvTrad.data.id}`, {
    method: 'PUT',
    token: adminToken,
    body: { fecha: '2026-12-17', diagnostico: 'Frenos delanteros', estado: 'Entregado', costo_mano_obra: 1200 }
  });
  assert.equal(bloqPut.status, 400);
  assert.match(bloqPut.data.error, /saldo pendiente/i);

  // Liquidar el resto ($700) -> ahora SÍ puede pasar a Entregado (200)
  const liqResto = await reqJson(`/api/servicios/${srvTrad.data.id}/pagos`, {
    method: 'POST',
    token: adminToken,
    body: { monto: 700, metodo_pago: 'Transferencia' }
  });
  assert.equal(liqResto.status, 200);

  const okTrad = await reqJson(`/api/servicios/${srvTrad.data.id}/estado`, {
    method: 'PUT',
    token: adminToken,
    body: { estado: 'Entregado' }
  });
  assert.equal(okTrad.status, 200);

  // 2. Cliente Flotilla / Empresa (es_flotilla = 1) con saldo pendiente -> SÍ puede pasar a Entregado
  const cliEmp = await reqJson('/api/clientes', {
    method: 'POST',
    token: adminToken,
    body: { nombre: 'Transportes Caribe SA', telefono: '9984445566', es_flotilla: true, limite_credito: 25000 }
  });
  assert.equal(cliEmp.status, 200);

  const vehEmp = await reqJson('/api/vehiculos', {
    method: 'POST',
    token: adminToken,
    body: { cliente_id: cliEmp.data.id, marca: 'Toyota', modelo: 'Hiace', anio: 2023, placas: 'FLT-202' }
  });
  assert.equal(vehEmp.status, 200);

  const srvFlot = await reqJson('/api/servicios', {
    method: 'POST',
    token: adminToken,
    body: {
      vehiculo_id: vehEmp.data.id,
      fecha: '2026-12-17',
      diagnostico: 'Servicio mayor flotilla',
      estado: 'Completado',
      costo_mano_obra: 3500
    }
  });
  assert.equal(srvFlot.status, 200);

  // Sin ningún pago, flotilla SÍ puede pasar a Entregado (200)
  const okFlot = await reqJson(`/api/servicios/${srvFlot.data.id}/estado`, {
    method: 'PUT',
    token: adminToken,
    body: { estado: 'Entregado' }
  });
  assert.equal(okFlot.status, 200);
});

test('Acceso directo personalizado en barra superior: guardar, validar URL segura, leer y limpiar', async () => {
  // 1. Rechazar esquema inseguro javascript:
  const xssRes = await reqJson('/api/config/acceso-directo', {
    method: 'PUT',
    token: adminToken,
    body: { nombre: 'Malicioso', url: 'javascript:alert(1)' }
  });
  assert.equal(xssRes.status, 400);

  // 2. Guardar acceso directo sin protocolo (autocompleta https://)
  const saveRes = await reqJson('/api/config/acceso-directo', {
    method: 'PUT',
    token: adminToken,
    body: { nombre: 'Refaccionaria', url: 'www.autozone.com.mx' }
  });
  assert.equal(saveRes.status, 200);
  assert.equal(saveRes.data.acceso_directo_nombre, 'Refaccionaria');
  assert.equal(saveRes.data.acceso_directo_url, 'https://www.autozone.com.mx');

  // 3. Verificar persistencia en GET /api/config/mi-taller
  const miTaller = await reqJson('/api/config/mi-taller', { token: adminToken });
  assert.equal(miTaller.status, 200);
  assert.equal(miTaller.data.acceso_directo_nombre, 'Refaccionaria');
  assert.equal(miTaller.data.acceso_directo_url, 'https://www.autozone.com.mx');

  // 4. Quitar acceso directo enviando campos vacíos
  const clearRes = await reqJson('/api/config/acceso-directo', {
    method: 'PUT',
    token: adminToken,
    body: { nombre: '', url: '' }
  });
  assert.equal(clearRes.status, 200);
  assert.equal(clearRes.data.acceso_directo_nombre, '');
  assert.equal(clearRes.data.acceso_directo_url, '');
});

test('Nueva orden: default Cotización, bloqueo si el mismo vehículo tiene orden por pagar y limpieza al eliminar', async () => {
  const cli = await reqJson('/api/clientes', {
    method: 'POST',
    token: adminToken,
    body: { nombre: 'Cliente Bloqueo Orden', telefono: '9987778899' }
  });
  assert.equal(cli.status, 200);

  const veh = await reqJson('/api/vehiculos', {
    method: 'POST',
    token: adminToken,
    body: { cliente_id: cli.data.id, marca: 'Chevrolet', modelo: 'Aveo', anio: 2022, placas: 'BLQ-555' }
  });
  assert.equal(veh.status, 200);

  // 1. Crear nueva orden sin enviar estado -> debe quedar en "Cotización" por default
  const sCot = await reqJson('/api/servicios', {
    method: 'POST',
    token: adminToken,
    body: { vehiculo_id: veh.data.id, diagnostico: 'Presupuesto inicial', costo_mano_obra: 900 }
  });
  assert.equal(sCot.status, 200);

  const exp1 = await reqJson(`/api/clientes/${cli.data.id}/completo`, { token: adminToken });
  const ord1 = exp1.data.vehiculos[0].servicios.find((s) => s.id === sCot.data.id);
  assert.equal(ord1.estado, 'Cotización');

  // 2. Pasar la orden a En Proceso (ahora tiene saldo pendiente de $900)
  const aProc = await reqJson(`/api/servicios/${sCot.data.id}/estado`, {
    method: 'PUT',
    token: adminToken,
    body: { estado: 'En Proceso' }
  });
  assert.equal(aProc.status, 200);

  // 3. Intentar crear una segunda orden en el mismo vehículo mientras hay saldo pendiente -> 400
  const sBloq = await reqJson('/api/servicios', {
    method: 'POST',
    token: adminToken,
    body: { vehiculo_id: veh.data.id, diagnostico: 'Otra falla mismo auto', costo_mano_obra: 500 }
  });
  assert.equal(sBloq.status, 400);
  assert.match(sBloq.data.error, /saldo pendiente/i);

  // 4. Regresar a Cotización cuando NO tiene pagos sí funciona (200)
  const backCot = await reqJson(`/api/servicios/${sCot.data.id}`, {
    method: 'PUT',
    token: adminToken,
    body: { fecha: '2026-12-25', diagnostico: 'Presupuesto inicial', estado: 'Cotización', costo_mano_obra: 900 }
  });
  assert.equal(backCot.status, 200);

  // 5. Pasar a En Proceso, liquidar el saldo al 100%, y ahora SÍ permite crear nueva orden en el mismo vehículo
  await reqJson(`/api/servicios/${sCot.data.id}/estado`, {
    method: 'PUT',
    token: adminToken,
    body: { estado: 'En Proceso' }
  });
  const liq = await reqJson(`/api/servicios/${sCot.data.id}/pagos`, {
    method: 'POST',
    token: adminToken,
    body: { monto: 900, metodo_pago: 'Efectivo' }
  });
  assert.equal(liq.status, 200);

  const sOk = await reqJson('/api/servicios', {
    method: 'POST',
    token: adminToken,
    body: { vehiculo_id: veh.data.id, diagnostico: 'Siguiente servicio permitido', costo_mano_obra: 400 }
  });
  assert.equal(sOk.status, 200);

  // 6. Eliminar orden con pago elimina explícitamente sus pagos y devuelve 200 sin errores
  const delOrd = await reqJson(`/api/servicios/${sCot.data.id}`, { method: 'DELETE', token: adminToken });
  assert.equal(delOrd.status, 200);
});

test('Protección de usuarios: impide borrar cuenta propia, admin principal y último admin activo', async () => {
  // 1. GET /api/usuarios incluye flags de protección (es_tu_usuario, es_principal, activo)
  const listRes = await reqJson('/api/usuarios', { token: adminToken });
  assert.equal(listRes.status, 200);
  const yo = listRes.data.find((u) => u.es_tu_usuario === true);
  assert.ok(yo, 'Debe marcar al usuario de la sesión actual con es_tu_usuario=true');
  assert.equal(yo.es_principal, 1);
  assert.equal(yo.activo, 1);

  // 2. No puedes borrar tu propio usuario (400)
  const delSelf = await reqJson(`/api/usuarios/${yo.id}`, { method: 'DELETE', token: adminToken });
  assert.equal(delSelf.status, 400);
  assert.match(delSelf.data.error, /propio usuario/i);

  // 3. Crear un co-administrador y verificar que no puede borrar al principal ni a sí mismo
  const crearCoAdmin = await reqJson('/api/usuarios', {
    method: 'POST',
    token: adminToken,
    body: { username: 'coadmin_prot', password: 'Password123!', rol: 'admin' }
  });
  assert.equal(crearCoAdmin.status, 200);

  const loginCo = await reqJson('/api/login', {
    method: 'POST',
    body: { username: 'coadmin_prot', password: 'Password123!' }
  });
  assert.equal(loginCo.status, 200);
  const coToken = loginCo.data.token;

  const listCo = await reqJson('/api/usuarios', { token: coToken });
  assert.equal(listCo.status, 200);
  const coObj = listCo.data.find((u) => u.username === 'coadmin_prot');
  assert.ok(coObj && coObj.es_tu_usuario === true);

  // Co-admin intenta borrar al principal -> 403
  const delPrincipal = await reqJson(`/api/usuarios/${yo.id}`, { method: 'DELETE', token: coToken });
  assert.equal(delPrincipal.status, 403);
  assert.match(delPrincipal.data.error, /administrador principal/i);

  // Co-admin intenta borrarse a sí mismo -> 400
  const delCoSelf = await reqJson(`/api/usuarios/${coObj.id}`, { method: 'DELETE', token: coToken });
  assert.equal(delCoSelf.status, 400);

  // Admin principal SÍ puede borrar al co-admin secundario -> 200
  const delCoOk = await reqJson(`/api/usuarios/${coObj.id}`, { method: 'DELETE', token: adminToken });
  assert.equal(delCoOk.status, 200);
});

test('Catálogo estricto de mecánicos: solo catálogo oficial en lista/filtros, rechaza texto libre y respeta históricos al editar', async () => {
  // 1. /api/mecanicos/lista solo devuelve mecánicos activos del catálogo (NO usuarios como admin)
  const listaInicial = await reqJson('/api/mecanicos/lista', { token: adminToken });
  assert.equal(listaInicial.status, 200);
  assert.equal(listaInicial.data.includes('admin'), false);
  assert.ok(listaInicial.data.includes('Luis'));

  const cli = await reqJson('/api/clientes', {
    method: 'POST',
    token: adminToken,
    body: { nombre: 'Cliente Catálogo Mecánicos', telefono: '9989098765' }
  });
  assert.equal(cli.status, 200);

  const veh = await reqJson('/api/vehiculos', {
    method: 'POST',
    token: adminToken,
    body: { cliente_id: cli.data.id, marca: 'Suzuki', modelo: 'Swift', anio: 2023, placas: 'MEC-909' }
  });
  assert.equal(veh.status, 200);

  // 2. Rechazar texto libre no registrado al crear una orden (400)
  const srvLibre = await reqJson('/api/servicios', {
    method: 'POST',
    token: adminToken,
    body: {
      vehiculo_id: veh.data.id,
      diagnostico: 'Intento con mecánico inventado',
      costo_mano_obra: 400,
      mecanico_asignado: 'Juan Inventado'
    }
  });
  assert.equal(srvLibre.status, 400);
  assert.match(srvLibre.data.error, /catálogo/i);

  // 3. Rechazar texto libre no registrado al crear una cita (400)
  const citaLibre = await reqJson('/api/citas', {
    method: 'POST',
    token: adminToken,
    body: {
      tipo_cliente: 'existente',
      cliente_id: cli.data.id,
      fecha: '2026-12-30',
      hora: '09:30',
      motivo: 'Revisión general',
      mecanico_asignado: 'Juan Inventado'
    }
  });
  assert.equal(citaLibre.status, 400);
  assert.match(citaLibre.data.error, /catálogo/i);

  // Confirmar que 'Juan Inventado' NO contaminó /api/mecanicos/lista
  const listaDespuesRechazo = await reqJson('/api/mecanicos/lista', { token: adminToken });
  assert.equal(listaDespuesRechazo.data.includes('Juan Inventado'), false);

  // 4. Registrar mecánico temporal, asignar con minúsculas -> guarda nombre canónico
  const altaMec = await reqJson('/api/mecanicos', {
    method: 'POST',
    token: adminToken,
    body: { nombre: 'Roberto Frenos', especialidad: 'Frenos', porcentaje_comision: 15 }
  });
  assert.equal(altaMec.status, 201);

  const srvOk = await reqJson('/api/servicios', {
    method: 'POST',
    token: adminToken,
    body: {
      vehiculo_id: veh.data.id,
      diagnostico: 'Cambio de balatas',
      costo_mano_obra: 600,
      mecanico_asignado: 'roberto frenos'
    }
  });
  assert.equal(srvOk.status, 200);

  const exp = await reqJson(`/api/clientes/${cli.data.id}/completo`, { token: adminToken });
  const ord = exp.data.vehiculos[0].servicios.find((s) => s.id === srvOk.data.id);
  assert.equal(ord.mecanico_asignado, 'Roberto Frenos');

  // 5. Dar de baja al mecánico en Configuración -> desaparece de la lista y no puede asignarse a órdenes nuevas
  const delMec = await reqJson(`/api/mecanicos/${altaMec.data.id}`, { method: 'DELETE', token: adminToken });
  assert.equal(delMec.status, 200);

  const listaSinBaja = await reqJson('/api/mecanicos/lista', { token: adminToken });
  assert.equal(listaSinBaja.data.includes('Roberto Frenos'), false);

  // Pero editar OTRO campo de la orden histórica conservando a 'Roberto Frenos' SÍ funciona (200)
  const editHist = await reqJson(`/api/servicios/${srvOk.data.id}`, {
    method: 'PUT',
    token: adminToken,
    body: {
      fecha: ord.fecha,
      diagnostico: 'Cambio de balatas y rectificado',
      estado: 'Cotización',
      costo_mano_obra: 700,
      mecanico_asignado: 'Roberto Frenos'
    }
  });
  assert.equal(editHist.status, 200);

  // Intentar cambiar a otro texto libre en edición -> 400
  const editLibre = await reqJson(`/api/servicios/${srvOk.data.id}`, {
    method: 'PUT',
    token: adminToken,
    body: {
      fecha: ord.fecha,
      diagnostico: 'Cambio de balatas',
      estado: 'Cotización',
      costo_mano_obra: 700,
      mecanico_asignado: 'Otro Inventado'
    }
  });
  assert.equal(editLibre.status, 400);
});

test('Correcciones QA v3.0: stock en Cotización, validación teléfono, IVA/descuento en Pagos, dependencias de gastos y radar +6 meses', async () => {
  const { sumarMesesAFechaLocalISO } = require('../src/utils/validators');

  // 1. Validación estricta de teléfono (rechaza "123", "0000000000" en clientes y citas)
  const telCorto = await reqJson('/api/clientes', {
    method: 'POST',
    token: adminToken,
    body: { nombre: 'Cliente Tel Corto', telefono: '123' }
  });
  assert.equal(telCorto.status, 400);
  assert.match(telCorto.data.error, /10 dígitos/i);

  const telRepetido = await reqJson('/api/clientes', {
    method: 'POST',
    token: adminToken,
    body: { nombre: 'Cliente Tel Falso', telefono: '0000000000' }
  });
  assert.equal(telRepetido.status, 400);

  const citaTelCorto = await reqJson('/api/citas', {
    method: 'POST',
    token: adminToken,
    body: {
      tipo_cliente: 'nuevo',
      cliente_nombre: 'Cita Tel Corto',
      cliente_telefono: '12345',
      fecha: '2026-12-30',
      hora: '10:00',
      motivo: 'Diagnóstico'
    }
  });
  assert.equal(citaTelCorto.status, 400);

  // Cliente y vehículo válidos para las pruebas
  const cli = await reqJson('/api/clientes', {
    method: 'POST',
    token: adminToken,
    body: { nombre: 'Cliente QA v3', telefono: '998-321-6540' }
  });
  assert.equal(cli.status, 200);

  const veh = await reqJson('/api/vehiculos', {
    method: 'POST',
    token: adminToken,
    body: { cliente_id: cli.data.id, marca: 'Kia', modelo: 'Rio', anio: 2023, placas: 'QAV-300' }
  });
  assert.equal(veh.status, 200);

  // 2. Inventario: impedir agregar 999 unidades cuando el stock es 10 (incluso en Cotización)
  const prod = await reqJson('/api/inventario', {
    method: 'POST',
    token: adminToken,
    body: { codigo: 'QA-V3-01', nombre: 'Bujía QA v3', precio: 100, cantidad: 10, stock_minimo: 2 }
  });
  assert.equal(prod.status, 200);

  const cotExceso = await reqJson('/api/servicios', {
    method: 'POST',
    token: adminToken,
    body: {
      vehiculo_id: veh.data.id,
      diagnostico: 'Intento 999 piezas',
      estado: 'Cotización',
      costo_mano_obra: 500,
      refacciones: JSON.stringify([
        { producto_id: prod.data.id, descripcion: 'Bujía QA v3', cantidad: 999, precio_unitario: 100, precio: 99900 }
      ])
    }
  });
  assert.equal(cotExceso.status, 400);
  assert.match(cotExceso.data.error, /stock insuficiente/i);

  // 3. Crear orden válida con Descuento + Radar +6 meses exacto calendario
  const fecha6Meses = sumarMesesAFechaLocalISO(6);
  const srv = await reqJson('/api/servicios', {
    method: 'POST',
    token: adminToken,
    body: {
      vehiculo_id: veh.data.id,
      diagnostico: 'Servicio con IVA y recordatorio +6 meses',
      estado: 'En Proceso',
      costo_mano_obra: 1000,
      descuento: 100,
      aplicar_iva: false,
      proximo_servicio_fecha: fecha6Meses,
      refacciones: JSON.stringify([
        { producto_id: prod.data.id, descripcion: 'Bujía QA v3', cantidad: 2, precio_unitario: 100, precio: 200 }
      ])
    }
  });
  assert.equal(srv.status, 200);

  // Verificar que recordatorio de +6 meses SÍ aparece en el filtro "Próximos 6 meses" (dias=180)
  const radar6 = await reqJson('/api/alertas/mantenimiento?dias=180', { token: adminToken });
  assert.equal(radar6.status, 200);
  assert.equal(
    radar6.data.some((a) => a.servicio_id === srv.data.id),
    true,
    `El recordatorio +6 meses (${fecha6Meses}) debe aparecer en el filtro dias=180`
  );

  // 4. Agregar IVA (16%) directamente desde Pagos y Anticipos (PUT /api/servicios/:id/fiscal)
  // Subtotal: 200 + 1000 = 1200; Desc: 100 -> Neto: 1100; IVA 16% = 176 -> Total: 1276
  const addIva = await reqJson(`/api/servicios/${srv.data.id}/fiscal`, {
    method: 'PUT',
    token: adminToken,
    body: { aplicar_iva: true, tasa_iva: 16, descuento: 100 }
  });
  assert.equal(addIva.status, 200);
  assert.equal(addIva.data.subtotal_bruto, 1200);
  assert.equal(addIva.data.descuento, 100);
  assert.equal(addIva.data.monto_iva, 176);
  assert.equal(addIva.data.total_orden, 1276);
  assert.equal(addIva.data.saldo_pendiente, 1276);

  // Abonar $1,200 y verificar que NO permite quitar IVA si eso bajaría el total ($1,100) por debajo de lo ya pagado ($1,200)
  const pago1 = await reqJson(`/api/servicios/${srv.data.id}/pagos`, {
    method: 'POST',
    token: adminToken,
    body: { monto: 1200, metodo_pago: 'Transferencia' }
  });
  assert.equal(pago1.status, 200);
  assert.equal(pago1.data.saldo_pendiente, 76);

  const quitarIvaBloq = await reqJson(`/api/servicios/${srv.data.id}/fiscal`, {
    method: 'PUT',
    token: adminToken,
    body: { aplicar_iva: false, descuento: 100 }
  });
  assert.equal(quitarIvaBloq.status, 400);

  // 5. Gasto ligado a la orden + verificación de dependencias + borrado conjunto con eliminar_gastos=1
  const gastoLigado = await reqJson('/api/gastos', {
    method: 'POST',
    token: adminToken,
    body: {
      categoria: 'Refacciones Externas',
      concepto: 'Tornillería especial QA v3',
      motivo: 'Compra específica para la orden QA v3',
      monto: 250,
      servicio_id: srv.data.id
    }
  });
  assert.equal(gastoLigado.status, 200);

  const deps = await reqJson(`/api/servicios/${srv.data.id}/dependencias`, { token: adminToken });
  assert.equal(deps.status, 200);
  assert.equal(deps.data.pagos_count, 1);
  assert.equal(deps.data.gastos_count, 1);
  assert.equal(deps.data.gastos_total, 250);

  const delConGasto = await reqJson(`/api/servicios/${srv.data.id}?eliminar_gastos=1`, {
    method: 'DELETE',
    token: adminToken
  });
  assert.equal(delConGasto.status, 200);
  assert.equal(delConGasto.data.gastos_eliminados, 1);

  // Verificar que el gasto ligado fue borrado (NO quedó huérfano como Gasto General)
  const gastosDespues = await reqJson('/api/gastos?q=Torniller', { token: adminToken });
  assert.equal(gastosDespues.status, 200);
  assert.equal(gastosDespues.data.items.some((g) => g.id === gastoLigado.data.id), false);
});

test('Super-Panel: Manual PDF exclusivo protegido por rol + Bitácora Global paginada y filtrable por fechas', async () => {
  const { obtenerFechaLocalISO } = require('../src/utils/validators');

  // Iniciar sesión como superadmin
  const saLogin = await reqJson('/api/login', {
    method: 'POST',
    body: { username: 'superadmin', password: process.env.SUPERADMIN_INITIAL_PASSWORD || 'SuperAdmin2026!', modo: 'superadmin' }
  });
  assert.equal(saLogin.status, 200);
  const saToken = saLogin.data.token;

  // 1. Manual del Super-Panel: bloqueado sin token (401) y para admin de taller (403); disponible (200 PDF) para superadmin
  const pdfAnon = await fetch(`${baseUrl}/api/superadmin/manual-pdf`);
  assert.equal(pdfAnon.status, 401);
  await pdfAnon.arrayBuffer();

  const pdfAdminTaller = await fetch(`${baseUrl}/api/superadmin/manual-pdf`, {
    headers: { Authorization: `Bearer ${adminToken}` }
  });
  assert.equal(pdfAdminTaller.status, 403);
  await pdfAdminTaller.arrayBuffer();

  const pdfSa = await fetch(`${baseUrl}/api/superadmin/manual-pdf`, {
    headers: { Authorization: `Bearer ${saToken}` }
  });
  assert.equal(pdfSa.status, 200);
  assert.match(pdfSa.headers.get('content-type') || '', /application\/pdf/i);
  const pdfBytes = await pdfSa.arrayBuffer();
  assert.ok(pdfBytes.byteLength > 20000);

  // 2. Bitácora Global paginada (página 1 vs página 2 sin traslape)
  const p1 = await reqJson('/api/superadmin/auditoria?page=1&limit=5', { token: saToken });
  assert.equal(p1.status, 200);
  assert.equal(p1.data.items.length, 5);
  assert.equal(p1.data.paginacion.page, 1);
  assert.equal(p1.data.paginacion.limit, 5);
  assert.ok(p1.data.paginacion.total > 5);
  assert.ok(p1.data.paginacion.total_pages >= 2);

  const p2 = await reqJson('/api/superadmin/auditoria?page=2&limit=5', { token: saToken });
  assert.equal(p2.status, 200);
  assert.equal(p2.data.paginacion.page, 2);
  const idsP1 = new Set(p1.data.items.map((x) => x.id));
  assert.equal(p2.data.items.some((x) => idsP1.has(x.id)), false);

  // 3. Filtro por fecha: hoy devuelve registros; rango antiguo 2020 devuelve 0; fechas inválidas o invertidas devuelven 400
  const hoy = obtenerFechaLocalISO();
  const rHoy = await reqJson(`/api/superadmin/auditoria?desde=${hoy}&hasta=${hoy}&limit=25`, { token: saToken });
  assert.equal(rHoy.status, 200);
  assert.ok(rHoy.data.paginacion.total >= 1);

  const rAntiguo = await reqJson('/api/superadmin/auditoria?desde=2020-01-01&hasta=2020-01-02', { token: saToken });
  assert.equal(rAntiguo.status, 200);
  assert.equal(rAntiguo.data.paginacion.total, 0);
  assert.equal(rAntiguo.data.items.length, 0);

  const rInvertido = await reqJson('/api/superadmin/auditoria?desde=2026-12-31&hasta=2026-01-01', { token: saToken });
  assert.equal(rInvertido.status, 400);

  const rFechaMala = await reqJson('/api/superadmin/auditoria?desde=2026-02-31', { token: saToken });
  assert.equal(rFechaMala.status, 400);

  // 4. Filtro por taller_id=sistema devuelve solo eventos sin taller_id
  const rSistema = await reqJson('/api/superadmin/auditoria?taller_id=sistema&limit=25', { token: saToken });
  assert.equal(rSistema.status, 200);
  assert.ok(rSistema.data.items.every((x) => x.taller_id === null));
});

test('Regresión pruebas de campo: rechazo CP 00000 y RFC genérico, Cache-Control no-store y búsqueda placa sin guion', async () => {
  // 1. Cliente con CP 00000 -> 400
  const cliCpCero = await reqJson('/api/clientes', {
    method: 'POST',
    token: adminToken,
    body: {
      nombre: 'Empresa CP Invalido',
      telefono: '9987654320',
      codigo_postal_fiscal: '00000'
    }
  });
  assert.equal(cliCpCero.status, 400);

  // 2. Cliente con RFC genérico SAT (XAXX010101000 / XEXX010101000) -> 400
  const cliRfcGen = await reqJson('/api/clientes', {
    method: 'POST',
    token: adminToken,
    body: {
      nombre: 'Empresa RFC Generico',
      telefono: '9987654321',
      rfc: 'XAXX010101000'
    }
  });
  assert.equal(cliRfcGen.status, 400);

  const cliRfcExt = await reqJson('/api/clientes', {
    method: 'POST',
    token: adminToken,
    body: {
      nombre: 'Empresa RFC Extranjero',
      telefono: '9987654322',
      rfc: 'XEXX010101000'
    }
  });
  assert.equal(cliRfcExt.status, 400);

  // 3. Config taller con CP 00000 o RFC genérico -> 400
  const cfgCpCero = await reqJson('/api/config/taller', {
    method: 'PUT',
    token: adminToken,
    body: { nombre_taller: 'Taller Prueba Pro', codigo_postal_fiscal: '00000' }
  });
  assert.equal(cfgCpCero.status, 400);

  const cfgRfcGen = await reqJson('/api/config/taller', {
    method: 'PUT',
    token: adminToken,
    body: { nombre_taller: 'Taller Prueba Pro', rfc: 'XAXX010101000' }
  });
  assert.equal(cfgRfcGen.status, 400);

  // 4. Encabezado Cache-Control: no-store en /api/clientes/flotillas
  const flotRaw = await fetch(`${baseUrl}/api/clientes/flotillas`, {
    headers: { Authorization: `Bearer ${adminToken}` }
  });
  assert.equal(flotRaw.status, 200);
  assert.match(flotRaw.headers.get('cache-control') || '', /no-store/i);
  await flotRaw.json();

  // 5. Búsqueda de cliente por placa sin guiones encuentra vehículo de flotilla con guion
  const cliFlot2 = await reqJson('/api/clientes', {
    method: 'POST',
    token: adminToken,
    body: {
      nombre: 'Flotilla Caribe QA',
      telefono: '9987654329',
      es_flotilla: true,
      rfc: 'FCA210315AB9',
      codigo_postal_fiscal: '77500'
    }
  });
  assert.equal(cliFlot2.status, 200);

  const v1 = await reqJson('/api/vehiculos', {
    method: 'POST',
    token: adminToken,
    body: { cliente_id: cliFlot2.data.id, marca: 'Nissan', modelo: 'NP300', anio: 2023, placas: 'CAR-101', kilometraje: 15000 }
  });
  const v2 = await reqJson('/api/vehiculos', {
    method: 'POST',
    token: adminToken,
    body: { cliente_id: cliFlot2.data.id, marca: 'Toyota', modelo: 'Hiace', anio: 2024, placas: 'CAR-202', kilometraje: 8000 }
  });
  assert.equal(v1.status, 200);
  assert.equal(v2.status, 200);

  const busqSinGuion = await reqJson('/api/clientes/buscar?q=CAR101', { token: adminToken });
  assert.equal(busqSinGuion.status, 200);
  assert.ok(busqSinGuion.data.some((c) => c.id === cliFlot2.data.id));
});

test('Hallazgos campo ronda 2: cita No cumplida reagendada vuelve a Programada, saldo flotilla en patio y gasto conservado pasa a Gasto General', async () => {
  // 1. Cita "No cumplida" editada a nueva fecha/hora vuelve automáticamente a Programada
  const cli = await reqJson('/api/clientes', {
    method: 'POST',
    token: adminToken,
    body: {
      nombre: 'Flotilla Limite QA',
      telefono: '9987650011',
      es_flotilla: true,
      limite_credito: 2000,
      dias_credito: 15
    }
  });
  assert.equal(cli.status, 200);

  const v1 = await reqJson('/api/vehiculos', {
    method: 'POST',
    token: adminToken,
    body: { cliente_id: cli.data.id, marca: 'Ford', modelo: 'Transit', anio: 2023, placas: 'PRB-2701', kilometraje: 22000 }
  });
  const v2 = await reqJson('/api/vehiculos', {
    method: 'POST',
    token: adminToken,
    body: { cliente_id: cli.data.id, marca: 'Ford', modelo: 'Ranger', anio: 2024, placas: 'PRB-2702', kilometraje: 9000 }
  });
  assert.equal(v1.status, 200);
  assert.equal(v2.status, 200);

  const cita = await reqJson('/api/citas', {
    method: 'POST',
    token: adminToken,
    body: {
      tipo_cliente: 'existente',
      cliente_id: cli.data.id,
      vehiculo_id: v1.data.id,
      fecha: '2026-12-27',
      hora: '10:00',
      motivo: 'Afinación mayor'
    }
  });
  assert.equal(cita.status, 201);

  const marcarNoCump = await reqJson(`/api/citas/${cita.data.id}/estado`, {
    method: 'PUT',
    token: adminToken,
    body: { estado: 'No cumplida' }
  });
  assert.equal(marcarNoCump.status, 200);

  // Al editar fecha/hora en PUT /api/citas/:id sin cambiar estado manual, se reactiva a Programada
  const editReag = await reqJson(`/api/citas/${cita.data.id}`, {
    method: 'PUT',
    token: adminToken,
    body: {
      fecha: '2026-12-28',
      hora: '15:00',
      motivo: 'Afinación mayor',
      estado: 'No cumplida'
    }
  });
  assert.equal(editReag.status, 200);
  assert.equal(editReag.data.estado, 'Programada');
  assert.equal(editReag.data.reactivada, true);

  // 2. Flotilla con límite $2,000 y dos órdenes que suman $2,300 -> patio/tablero devuelve limite_credito=2000 y saldo_total_flotilla=2300
  const s1 = await reqJson('/api/servicios', {
    method: 'POST',
    token: adminToken,
    body: { vehiculo_id: v1.data.id, diagnostico: 'Frenos', estado: 'Completado', costo_mano_obra: 1300 }
  });
  const s2 = await reqJson('/api/servicios', {
    method: 'POST',
    token: adminToken,
    body: { vehiculo_id: v2.data.id, diagnostico: 'Suspensión', estado: 'Completado', costo_mano_obra: 1000 }
  });
  assert.equal(s1.status, 200);
  assert.equal(s2.status, 200);

  const tablero = await reqJson('/api/servicios/patio/tablero', { token: adminToken });
  assert.equal(tablero.status, 200);
  const itemS1 = tablero.data.activos.find((a) => Number(a.servicio_id) === Number(s1.data.id));
  assert.ok(itemS1);
  assert.equal(itemS1.limite_credito, 2000);
  assert.equal(itemS1.saldo_total_flotilla, 2300);

  // 3. Gasto ligado a una orden desechable: al borrar orden conservando gasto (eliminar_gastos=0), pasa a Gasto General puro (NO Vinculados)
  const v3 = await reqJson('/api/vehiculos', {
    method: 'POST',
    token: adminToken,
    body: { cliente_id: cli.data.id, marca: 'Nissan', modelo: 'March', anio: 2021, placas: 'PRB-2703', kilometraje: 35000 }
  });
  assert.equal(v3.status, 200);
  const sDes = await reqJson('/api/servicios', {
    method: 'POST',
    token: adminToken,
    body: { vehiculo_id: v3.data.id, diagnostico: 'Orden desechable QA', estado: 'En Proceso', costo_mano_obra: 300 }
  });
  assert.equal(sDes.status, 200);
  const gDes = await reqJson('/api/gastos', {
    method: 'POST',
    token: adminToken,
    body: {
      categoria: 'Insumos y Consumibles',
      concepto: 'Spray limpiador desechable QA',
      motivo: 'Insumo usado en orden desechable QA',
      monto: 120,
      servicio_id: sDes.data.id
    }
  });
  assert.equal(gDes.status, 200);
  assert.equal(gDes.data.gasto.vehiculo_id, v3.data.id);

  const delSinBorrarGasto = await reqJson(`/api/servicios/${sDes.data.id}?eliminar_gastos=0`, {
    method: 'DELETE',
    token: adminToken
  });
  assert.equal(delSinBorrarGasto.status, 200);

  const gGenerales = await reqJson('/api/gastos?tipo=generales&q=limpiador', { token: adminToken });
  assert.equal(gGenerales.status, 200);
  const gConservado = gGenerales.data.items.find((g) => Number(g.id) === Number(gDes.data.id));
  assert.ok(gConservado, 'El gasto conservado debe aparecer en Gastos Generales');
  assert.equal(gConservado.es_vinculado, false);
  assert.equal(gConservado.servicio_id, null);
  assert.equal(gConservado.vehiculo_id, null);

  const gVinculados = await reqJson('/api/gastos?tipo=vinculados&q=limpiador', { token: adminToken });
  assert.equal(gVinculados.status, 200);
  assert.equal(gVinculados.data.items.some((g) => Number(g.id) === Number(gDes.data.id)), false);
});

test('Suscripciones Conekta: verificación RSA-SHA256 DIGEST, detección de pago, alta de cuenta, primer login a asistente y registro en Super-Panel', async () => {
  const crypto = require('crypto');

  // 1. Iniciar sesión como Super-Admin para configurar links de Conekta
  const loginSa = await reqJson('/api/login', {
    method: 'POST',
    body: {
      username: 'superadmin',
      password: process.env.SUPERADMIN_INITIAL_PASSWORD || 'SuperAdmin2026!',
      modo: 'superadmin'
    }
  });
  assert.equal(loginSa.status, 200);
  const saToken = loginSa.data.token;

  // Rechaza URLs inseguras (http://)
  const badLink = await reqJson('/api/superadmin/conekta-config', {
    method: 'PUT',
    token: saToken,
    body: { link_mensual: 'http://inseguro.com/pago', link_anual: '' }
  });
  assert.equal(badLink.status, 400);

  // Configurar Links de Pago Conekta HTTPS válidos
  const okLinks = await reqJson('/api/superadmin/conekta-config', {
    method: 'PUT',
    token: saToken,
    body: {
      link_mensual: 'https://pay.conekta.com/link/test-plan-mensual',
      link_anual: 'https://pay.conekta.com/link/test-plan-anual'
    }
  });
  assert.equal(okLinks.status, 200);

  // 2. Consultar catálogo público de planes
  const planesRes = await reqJson('/api/suscripciones/planes');
  assert.equal(planesRes.status, 200);
  assert.equal(planesRes.data.conekta_disponible, true);
  assert.equal(planesRes.data.planes.length, 2);
  const planMensual = planesRes.data.planes.find((p) => p.codigo === 'mensual');
  const planAnual = planesRes.data.planes.find((p) => p.codigo === 'anual');
  assert.equal(planMensual.precio_mxn, 549);
  assert.equal(planAnual.precio_mensual_equivalente, 399);
  assert.equal(planAnual.precio_mxn, 4788);
  assert.equal(planAnual.ahorro_pct, 27);

  // 3. Iniciar suscripción Plan Anual -> genera token y entrega link Conekta
  const initRes = await reqJson('/api/suscripciones/iniciar', {
    method: 'POST',
    body: { plan_codigo: 'anual' }
  });
  assert.equal(initRes.status, 201);
  assert.equal(initRes.data.estado, 'pendiente');
  assert.equal(initRes.data.checkout_url, 'https://pay.conekta.com/link/test-plan-anual');
  const tokenSusc = initRes.data.token;
  assert.ok(tokenSusc && tokenSusc.length >= 24);

  // Intentar activar ANTES del pago -> 402
  const actAntes = await reqJson('/api/suscripciones/activar', {
    method: 'POST',
    body: {
      token: tokenSusc,
      nombre_completo: 'Roberto Méndez',
      telefono: '9985551234',
      correo: 'roberto@tallerpro.mx',
      username: 'admin_conekta_anual',
      password: 'ClaveSegura2026'
    }
  });
  assert.equal(actAntes.status, 402);

  // 4. Generar par de llaves RSA-2048 efímero para probar firma oficial DIGEST de Conekta Webhooks
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
  const prevWebhookKey = process.env.CONEKTA_WEBHOOK_PUBLIC_KEY;
  process.env.CONEKTA_WEBHOOK_PUBLIC_KEY = publicKey;

  try {
    const eventoConekta = {
      id: 'evt_test_conekta_001',
      type: 'order.paid',
      data: {
        object: {
          id: 'ord_2tConektaAnual001',
          amount: 478800,
          payment_status: 'paid',
          customer_info: {
            name: 'Roberto Méndez',
            email: 'roberto@tallerpro.mx',
            phone: '+529985551234'
          },
          charges: {
            data: [{ status: 'paid', payment_method: { type: 'credit', object: 'card_payment' } }]
          },
          metadata: {
            suscripcion_token: tokenSusc,
            plan_codigo: 'anual'
          }
        }
      }
    };
    const rawBody = JSON.stringify(eventoConekta);
    const firmaValida = crypto.sign('sha256', Buffer.from(rawBody, 'utf8'), privateKey).toString('base64');

    // Webhook con firma inválida -> 401
    const whBad = await fetch(`${baseUrl}/api/webhooks/conekta`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', digest: 'ZmlybWFfaW52YWxpZGE=' },
      body: rawBody
    });
    assert.equal(whBad.status, 401);

    // Webhook con firma RSA-SHA256 válida -> 200 y estado pagado
    const whOk = await fetch(`${baseUrl}/api/webhooks/conekta`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', digest: firmaValida },
      body: rawBody
    });
    assert.equal(whOk.status, 200);
    const whOkData = await whOk.json();
    assert.equal(whOkData.ok, true);
    assert.equal(whOkData.estado, 'pagado');

    // Reenvío duplicado del mismo webhook -> idempotente
    const whDup = await fetch(`${baseUrl}/api/webhooks/conekta`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', digest: firmaValida },
      body: rawBody
    });
    assert.equal(whDup.status, 200);
    const whDupData = await whDup.json();
    assert.equal(whDupData.idempotente, true);
  } finally {
    if (prevWebhookKey === undefined) delete process.env.CONEKTA_WEBHOOK_PUBLIC_KEY;
    else process.env.CONEKTA_WEBHOOK_PUBLIC_KEY = prevWebhookKey;
  }

  // 5. Polling / estado público detecta el pago aprobado
  const estPagado = await reqJson(`/api/suscripciones/estado/${tokenSusc}`);
  assert.equal(estPagado.status, 200);
  assert.equal(estPagado.data.estado, 'pagado');
  assert.equal(estPagado.data.conekta_order_id, 'ord_2tConektaAnual001');
  assert.equal(estPagado.data.comprador_nombre, 'Roberto Méndez');

  // 6. Validación en activación: rechaza teléfono corto
  const actTelMalo = await reqJson('/api/suscripciones/activar', {
    method: 'POST',
    body: {
      token: tokenSusc,
      nombre_completo: 'Roberto Méndez',
      telefono: '123',
      correo: 'roberto@tallerpro.mx',
      username: 'admin_conekta_anual',
      password: 'ClaveSegura2026'
    }
  });
  assert.equal(actTelMalo.status, 400);

  // 7. Activación exitosa: crea taller activo + admin principal + onboarding pendiente
  const actOk = await reqJson('/api/suscripciones/activar', {
    method: 'POST',
    body: {
      token: tokenSusc,
      nombre_completo: 'Roberto Méndez García',
      telefono: '9985551234',
      correo: 'roberto@tallerpro.mx',
      username: 'admin_conekta_anual',
      password: 'ClaveSegura2026'
    }
  });
  assert.equal(actOk.status, 201);
  assert.equal(actOk.data.ok, true);
  assert.equal(actOk.data.plan_codigo, 'anual');
  const nuevoTallerId = actOk.data.taller_id;
  assert.ok(nuevoTallerId > 1);

  // Reintentar activar el mismo token -> 409 (un solo uso)
  const actDup = await reqJson('/api/suscripciones/activar', {
    method: 'POST',
    body: {
      token: tokenSusc,
      nombre_completo: 'Otro',
      telefono: '9985551234',
      correo: 'otro@tallerpro.mx',
      username: 'otro_admin',
      password: 'ClaveSegura2026'
    }
  });
  assert.equal(actDup.status, 409);

  // 8. Primer login del nuevo administrador -> onboarding_completado = false (inicia el asistente)
  const loginNuevo = await reqJson('/api/login', {
    method: 'POST',
    body: { username: 'admin_conekta_anual', password: 'ClaveSegura2026', modo: 'taller' }
  });
  assert.equal(loginNuevo.status, 200);
  assert.equal(loginNuevo.data.taller_id, nuevoTallerId);
  assert.equal(loginNuevo.data.onboarding_completado, false);

  // 9. Super-Panel refleja el nuevo taller activo, su plan pagado, titular y orden Conekta
  const saResumen = await reqJson('/api/superadmin/resumen', { token: saToken });
  assert.equal(saResumen.status, 200);
  const tallerNuevo = saResumen.data.talleres.find((t) => t.id === nuevoTallerId);
  assert.ok(tallerNuevo, 'El taller activado debe aparecer en el Super-Panel');
  assert.equal(tallerNuevo.activo, true);
  assert.equal(tallerNuevo.plan_codigo, 'anual');
  assert.equal(tallerNuevo.plan_nombre, 'Plan Anual');
  assert.equal(tallerNuevo.plan_monto, 4788);
  assert.equal(tallerNuevo.titular_nombre, 'Roberto Méndez García');
  assert.equal(tallerNuevo.titular_telefono, '9985551234');
  assert.equal(tallerNuevo.titular_email, 'roberto@tallerpro.mx');
  assert.equal(tallerNuevo.conekta_order_id, 'ord_2tConektaAnual001');
  assert.equal(tallerNuevo.admin_principal, 'admin_conekta_anual');

  const saSusc = await reqJson('/api/superadmin/suscripciones', { token: saToken });
  assert.equal(saSusc.status, 200);
  const regPago = saSusc.data.suscripciones.find((s) => s.token_publico === tokenSusc);
  assert.ok(regPago);
  assert.equal(regPago.estado, 'activado');
  assert.equal(regPago.taller_id, nuevoTallerId);
  assert.equal(regPago.usuario_admin, 'admin_conekta_anual');

  // 10. Super-Admin puede generar enlace de activación pagado (Plan Mensual) y el cliente activar su cuenta
  const invRes = await reqJson('/api/superadmin/suscripciones/crear-invitacion', {
    method: 'POST',
    token: saToken,
    body: {
      plan_codigo: 'mensual',
      comprador_nombre: 'Laura Gómez',
      comprador_telefono: '9991112233',
      comprador_email: 'laura@serviauto.mx',
      conekta_order_id: 'ord_2tMensualManual'
    }
  });
  assert.equal(invRes.status, 201);
  assert.ok(invRes.data.enlace_activacion.includes(invRes.data.token_publico));

  const actMensual = await reqJson('/api/suscripciones/activar', {
    method: 'POST',
    body: {
      token: invRes.data.token_publico,
      nombre_completo: 'Laura Gómez Ruiz',
      telefono: '9991112233',
      correo: 'laura@serviauto.mx',
      username: 'admin_mensual_ok',
      password: 'ClaveMensual2026'
    }
  });
  assert.equal(actMensual.status, 201);
  assert.equal(actMensual.data.plan_codigo, 'mensual');
});

test('Auditoría Conekta P0/P1: rechazo monto insuficiente/moneda inválida, enriquecimiento order_id real, upsert links y diagnóstico Super-Admin', async () => {
  const crypto = require('crypto');

  const loginSa = await reqJson('/api/login', {
    method: 'POST',
    body: {
      username: 'superadmin',
      password: process.env.SUPERADMIN_INITIAL_PASSWORD || 'SuperAdmin2026!',
      modo: 'superadmin'
    }
  });
  assert.equal(loginSa.status, 200);
  const saToken = loginSa.data.token;

  // 1. Diagnóstico en vivo: empleado/admin de taller NO puede acceder (403); Super-Admin sin key recibe diagnóstico claro (502)
  const diagNoPerm = await reqJson('/api/superadmin/conekta-probar', { method: 'POST', token: adminToken });
  assert.equal(diagNoPerm.status, 403);

  const diagSa = await reqJson('/api/superadmin/conekta-probar', { method: 'POST', token: saToken });
  assert.equal(diagSa.status, 502);
  assert.equal(diagSa.data.ok, false);
  assert.ok(String(diagSa.data.detalle || '').includes('CONEKTA_PRIVATE_KEY'));

  // 2. UPSERT repetido de links Conekta funciona sin errores
  for (let i = 0; i < 2; i++) {
    const up = await reqJson('/api/superadmin/conekta-config', {
      method: 'PUT',
      token: saToken,
      body: {
        link_mensual: 'https://pay.conekta.com/link/mensual-549',
        link_anual: 'https://pay.conekta.com/link/anual-4788'
      }
    });
    assert.equal(up.status, 200);
  }

  // 3. Crear intento Plan Anual ($4,788 MXN = 478800 centavos)
  const initAnual = await reqJson('/api/suscripciones/iniciar', {
    method: 'POST',
    body: { plan_codigo: 'anual' }
  });
  assert.equal(initAnual.status, 201);
  const tokenAnual = initAnual.data.token;

  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
  const prevKey = process.env.CONEKTA_WEBHOOK_PUBLIC_KEY;
  process.env.CONEKTA_WEBHOOK_PUBLIC_KEY = publicKey;

  const enviarWebhookFirmado = async (payload) => {
    const raw = JSON.stringify(payload);
    const sig = crypto.sign('sha256', Buffer.from(raw, 'utf8'), privateKey).toString('base64');
    const r = await fetch(`${baseUrl}/api/webhooks/conekta`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', digest: sig },
      body: raw
    });
    return { status: r.status, data: await r.json() };
  };

  try {
    // 4. Monto insuficiente ($100 MXN para Plan Anual $4,788 MXN) -> NO aprueba
    const whInsuf = await enviarWebhookFirmado({
      id: 'evt_insuf_001',
      type: 'order.paid',
      data: {
        object: {
          id: 'ord_insuf_001',
          currency: 'MXN',
          amount: 10000,
          payment_status: 'paid',
          metadata: { suscripcion_token: tokenAnual, plan_codigo: 'anual' }
        }
      }
    });
    assert.equal(whInsuf.status, 200);
    assert.equal(whInsuf.data.ok, false);
    assert.equal(whInsuf.data.motivo, 'monto_insuficiente');

    // 5. Moneda distinta a MXN (USD) -> NO aprueba
    const whUsd = await enviarWebhookFirmado({
      id: 'evt_usd_001',
      type: 'order.paid',
      data: {
        object: {
          id: 'ord_usd_001',
          currency: 'USD',
          amount: 478800,
          payment_status: 'paid',
          metadata: { suscripcion_token: tokenAnual, plan_codigo: 'anual' }
        }
      }
    });
    assert.equal(whUsd.status, 200);
    assert.equal(whUsd.data.ok, false);
    assert.equal(whUsd.data.motivo, 'moneda_invalida');

    // Verificar que sigue pendiente
    const estPend = await reqJson(`/api/suscripciones/estado/${tokenAnual}`);
    assert.equal(estPend.data.estado, 'pendiente');

    // 6. Simular checkout.paid provisional (sin order_id real ni comprador) seguido de order.paid real -> enriquece metadatos
    const whProvisional = await enviarWebhookFirmado({
      id: 'evt_chk_prov',
      type: 'checkout.paid',
      data: {
        object: {
          id: 'chk_prov_12345',
          currency: 'MXN',
          amount: 478800,
          order_template: { metadata: { suscripcion_token: tokenAnual, plan_codigo: 'anual' } }
        }
      }
    });
    assert.equal(whProvisional.status, 200);
    assert.equal(whProvisional.data.estado, 'pagado');

    const whEnriquece = await enviarWebhookFirmado({
      id: 'evt_ord_enriquece',
      type: 'order.paid',
      data: {
        object: {
          id: 'ord_real_enriquecido_999',
          currency: 'MXN',
          amount: 478800,
          payment_status: 'paid',
          customer_info: { name: 'Sofía Castro', email: 'sofia@taller.mx', phone: '+529987778899' },
          charges: { data: [{ status: 'paid', payment_method: { type: 'spei' } }] },
          metadata: { suscripcion_token: tokenAnual, plan_codigo: 'anual' }
        }
      }
    });
    assert.equal(whEnriquece.status, 200);
    assert.equal(whEnriquece.data.idempotente, true);
    assert.equal(whEnriquece.data.enriquecido, true);

    const estEnriq = await reqJson(`/api/suscripciones/estado/${tokenAnual}`);
    assert.equal(estEnriq.data.conekta_order_id, 'ord_real_enriquecido_999');
    assert.equal(estEnriq.data.metodo_pago, 'SPEI');
    assert.equal(estEnriq.data.comprador_nombre, 'Sofía Castro');
    assert.equal(estEnriq.data.comprador_telefono, '9987778899');
    assert.equal(estEnriq.data.comprador_email, 'sofia@taller.mx');

    // 7. Pago por link estático con monto de prueba ($10 MXN = 1000 centavos) -> rechazado
    const whMini = await enviarWebhookFirmado({
      id: 'evt_mini_estatico',
      type: 'order.paid',
      data: {
        object: {
          id: 'ord_mini_10mxn',
          currency: 'MXN',
          amount: 1000,
          payment_status: 'paid'
        }
      }
    });
    assert.equal(whMini.status, 200);
    assert.equal(whMini.data.ok, false);
    assert.equal(whMini.data.motivo, 'monto_insuficiente');
  } finally {
    if (prevKey === undefined) delete process.env.CONEKTA_WEBHOOK_PUBLIC_KEY;
    else process.env.CONEKTA_WEBHOOK_PUBLIC_KEY = prevKey;
  }
});

test('Conekta Direct API POST /checkouts: exige datos de comprador y envía name alfanumérico + customer_info sin payments_limit_count', async () => {
  const prevPrivateKey = process.env.CONEKTA_PRIVATE_KEY;
  const origFetch = global.fetch;
  let capturedBody = null;
  let capturedUrl = '';

  process.env.CONEKTA_PRIVATE_KEY = 'key_test_conekta_mock_12345';

  global.fetch = async (url, options = {}) => {
    if (String(url).startsWith('https://api.conekta.io/checkouts')) {
      capturedUrl = String(url);
      capturedBody = JSON.parse(String(options.body || '{}'));
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            id: 'chk_mock_conekta_ok_99',
            url: 'https://pay.conekta.com/link/mock-ok-99',
            expires_at: Math.floor(Date.now() / 1000) + 72 * 3600
          })
      };
    }
    return origFetch(url, options);
  };

  try {
    // 1. Sin datos del comprador en modo API Direct -> 400 y NO llama a Conekta
    const sinDatos = await reqJson('/api/suscripciones/iniciar', {
      method: 'POST',
      body: { plan_codigo: 'anual' }
    });
    assert.equal(sinDatos.status, 400);
    assert.equal(capturedBody, null);

    // 2. Con datos válidos del comprador -> 201 y payload cumple estrictamente reglas Conekta
    const okRes = await reqJson('/api/suscripciones/iniciar', {
      method: 'POST',
      body: {
        plan_codigo: 'anual',
        comprador_nombre: 'José Ángel Pérez-García',
        comprador_telefono: '+52 (998) 123-4567',
        comprador_email: 'Jose.Perez@TallerPro.MX'
      }
    });
    assert.equal(okRes.status, 201);
    assert.equal(okRes.data.checkout_url, 'https://pay.conekta.com/link/mock-ok-99');
    assert.equal(okRes.data.modo_checkout, 'api');
    assert.equal(capturedUrl, 'https://api.conekta.io/checkouts');
    assert.ok(capturedBody);

    // Validación estricta del payload enviado a Conekta
    assert.equal(/^[a-zA-Z0-9 ]+$/.test(capturedBody.name), true);
    assert.equal(capturedBody.type, 'PaymentLink');
    assert.equal(capturedBody.recurrent, false);
    assert.equal(capturedBody.payments_limit_count, undefined);
    assert.deepEqual(capturedBody.order_template.customer_info, {
      name: 'Jose Angel Perez Garcia',
      email: 'jose.perez@tallerpro.mx',
      phone: '9981234567'
    });
    assert.equal(capturedBody.order_template.currency, 'MXN');
    assert.equal(capturedBody.order_template.line_items[0].unit_price, 478800);

    // 3. El estado público conserva los datos del comprador para prellenar el Paso 3
    const estRes = await reqJson(`/api/suscripciones/estado/${okRes.data.token}`);
    assert.equal(estRes.status, 200);
    assert.equal(estRes.data.comprador_nombre, 'José Ángel Pérez-García');
    assert.equal(estRes.data.comprador_telefono, '+52 (998) 123-4567');
    assert.equal(estRes.data.comprador_email, 'jose.perez@tallerpro.mx');
  } finally {
    global.fetch = origFetch;
    if (prevPrivateKey === undefined) delete process.env.CONEKTA_PRIVATE_KEY;
    else process.env.CONEKTA_PRIVATE_KEY = prevPrivateKey;
  }
});
