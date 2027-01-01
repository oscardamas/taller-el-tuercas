const test = require('node:test');
const assert = require('node:assert/strict');

// Garantiza entorno de prueba aislado sin depender de .env ni DATABASE_URL
delete process.env.DATABASE_URL;
process.env.NODE_ENV = 'test';

const {
  parseEnteroNoNegativo,
  detectarTipoImagenPorBytes,
  sanitizarRefaccionesLista,
  calcularCostoPiezasDesdeRefacciones,
  esPublicIdEvidenciaValido,
  esPublicIdLogoValido,
  esUrlImagenSegura,
  esVinValido,
  normalizarRFC,
  validarRFCFiscal,
  validarCodigoPostalFiscal,
  sanitizarInspeccionDVI,
  calcularSegundosTotalesServicio,
  escaparLike
} = require('../src/utils/validators');
const { convertirSqlASqlite } = require('../src/db');
const { TEMAS_VALIDOS, normalizarTema } = require('../src/config/env');
const { sanitizarTextoAlfanumericoConekta } = require('../src/services/conekta.service');

test('parseEnteroNoNegativo preserva 0 y usa default solo en vacíos/NaN', () => {
  assert.equal(parseEnteroNoNegativo(0, 3), 0);
  assert.equal(parseEnteroNoNegativo('0', 3), 0);
  assert.equal(parseEnteroNoNegativo(-5, 3), 0);
  assert.equal(parseEnteroNoNegativo('', 3), 3);
  assert.equal(parseEnteroNoNegativo(undefined, 3), 3);
  assert.equal(parseEnteroNoNegativo('abc', 3), 3);
  assert.equal(parseEnteroNoNegativo('12', 3), 12);
});

test('detectarTipoImagenPorBytes valida encabezados reales JPEG, PNG y WEBP', () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBP')]);
  const htmlFalso = Buffer.from('<html><script>alert(1)</script></html>');

  assert.equal(detectarTipoImagenPorBytes(jpeg), 'image/jpeg');
  assert.equal(detectarTipoImagenPorBytes(png), 'image/png');
  assert.equal(detectarTipoImagenPorBytes(webp), 'image/webp');
  assert.equal(detectarTipoImagenPorBytes(htmlFalso), null);
});

test('calcularCostoPiezasDesdeRefacciones recalcula suma exacta e ignora manipulación', () => {
  const lista = sanitizarRefaccionesLista([
    { producto_id: 1, descripcion: 'Aceite 5W-30', cantidad: 4, precio_unitario: 250, precio: 1 },
    { descripcion: 'Filtro de aire', precio: 185.5 }
  ]);
  assert.equal(lista.length, 2);
  assert.equal(lista[0].precio, 1000);
  assert.equal(calcularCostoPiezasDesdeRefacciones(lista, 0), 1185.5);
  assert.equal(calcularCostoPiezasDesdeRefacciones([], 320.45), 320.45);
});

test('convertirSqlASqlite expande parámetros reutilizados ($1 varias veces) correctamente', () => {
  const { sql, params } = convertirSqlASqlite(
    'SELECT * FROM clientes WHERE LOWER(nombre) LIKE LOWER($1) OR LOWER(telefono) LIKE LOWER($1) LIMIT $2',
    ['%juan%', 25]
  );
  assert.equal(
    sql,
    'SELECT * FROM clientes WHERE LOWER(nombre) LIKE LOWER(?) OR LOWER(telefono) LIKE LOWER(?) LIMIT ?'
  );
  assert.deepEqual(params, ['%juan%', '%juan%', 25]);
});

test('validación de public_id y URLs de imágenes bloquea traversal, cross-tenant y esquemas inseguros', () => {
  assert.equal(esPublicIdEvidenciaValido('tutallermecanicomx/evidencias/foto_123'), true);
  assert.equal(esPublicIdEvidenciaValido('tutallermecanicomx/evidencias/taller_2/foto_123', 2), true);
  assert.equal(esPublicIdEvidenciaValido('tutallermecanicomx/evidencias/taller_1/foto_123', 2), false);
  assert.equal(esPublicIdEvidenciaValido('tutallermecanicomx/evidencias/foto_123', 2), false);
  assert.equal(esPublicIdEvidenciaValido('tutallermecanicomx/evidencias/foto_123', 1), true);
  assert.equal(esPublicIdEvidenciaValido('tutallermecanicomx/evidencias/taller_2/foto_123', 1), false);
  assert.equal(esPublicIdEvidenciaValido('tutallermecanicomx/evidencias/../logos/x'), false);
  assert.equal(esPublicIdEvidenciaValido('otra_carpeta/foto_123'), false);

  assert.equal(esPublicIdLogoValido('tutallermecanicomx/logos/logo_1'), true);
  assert.equal(esPublicIdLogoValido('tutallermecanicomx/logos/taller_3/logo_3', 3), true);
  assert.equal(esPublicIdLogoValido('tutallermecanicomx/logos/taller_1/logo_1', 3), false);
  assert.equal(esPublicIdLogoValido('tutallermecanicomx/logos/logo_1', 3), false);
  assert.equal(esPublicIdLogoValido('tutallermecanicomx/logos/logo_1', 1), true);
  assert.equal(esPublicIdLogoValido('tutallermecanicomx/evidencias/logo_1'), false);

  assert.equal(esUrlImagenSegura('https://res.cloudinary.com/demo/image/upload/a.jpg'), true);
  assert.equal(esUrlImagenSegura('javascript:alert(1)'), false);
});

test('validación de VIN, RFC, Inspección DVI y cálculo de cronómetro', () => {
  assert.equal(esVinValido('3N1CN7AD0KL812345'), true);
  assert.equal(esVinValido('3N1CN7AD0IL812345'), false); // contiene I inválida
  assert.equal(esVinValido('12345'), false);
  assert.equal(esVinValido(''), true); // opcional

  assert.equal(normalizarRFC(' xaxx-010101-000 '), 'XAXX010101000');

  const dviJson = sanitizarInspeccionDVI({
    nivel_combustible: '1/2',
    puntos: [
      { id: 'balatas_del', categoria: 'Frenos', nombre: 'Balatas', estado: 'rojo', nota: '2mm' },
      { id: 'invalido_est', categoria: 'Frenos', nombre: 'Discos', estado: 'morado', nota: '' }
    ]
  });
  const dvi = JSON.parse(dviJson);
  assert.equal(dvi.puntos.length, 2);
  assert.equal(dvi.puntos[0].estado, 'rojo');
  assert.equal(dvi.puntos[1].estado, 'na');

  const ahora = Date.now();
  const inicioHace120s = new Date(ahora - 120000).toISOString();
  const totalSegs = calcularSegundosTotalesServicio({ tiempo_segundos: 300, tiempo_inicio: inicioHace120s }, ahora);
  assert.equal(totalSegs, 420);
});

test('escaparLike escapa _, % y ! sin eliminarlos', () => {
  assert.equal(escaparLike('QA_TEMP_FLOTILLA'), 'QA!_TEMP!_FLOTILLA');
  assert.equal(escaparLike('juan_perez@empresa.com'), 'juan!_perez@empresa.com');
  assert.equal(escaparLike('100% ok!'), '100!% ok!!');
});

test('TEMAS_VALIDOS solo permite light, dark y slate; temas legados caen a slate', () => {
  assert.deepEqual(TEMAS_VALIDOS, ['light', 'dark', 'slate']);
  assert.equal(normalizarTema('light'), 'light');
  assert.equal(normalizarTema('dark'), 'dark');
  assert.equal(normalizarTema('slate'), 'slate');
  assert.equal(normalizarTema('default'), 'slate');
  assert.equal(normalizarTema('futuristic'), 'slate');
  assert.equal(normalizarTema('classic'), 'slate');
  assert.equal(normalizarTema(''), 'slate');
});

test('validación fiscal estricta SAT: rechaza RFC genérico, fechas imposibles y CP 00000', () => {
  assert.equal(validarRFCFiscal('').valido, true);
  assert.equal(validarRFCFiscal('TMA200101ABC').valido, true);
  assert.equal(validarRFCFiscal('GODE561231GR8').valido, true);
  assert.equal(validarRFCFiscal('XAXX010101000').valido, false);
  assert.equal(validarRFCFiscal('XEXX010101000').valido, false);
  assert.equal(validarRFCFiscal('xaxx-010101-000').valido, false);
  assert.equal(validarRFCFiscal('ABC209999XYZ').valido, false);
  assert.equal(validarRFCFiscal('AAAA000000AAA').valido, false);
  assert.equal(validarRFCFiscal('123456789012').valido, false);

  assert.equal(validarCodigoPostalFiscal('').valido, true);
  assert.equal(validarCodigoPostalFiscal('01000').valido, true);
  assert.equal(validarCodigoPostalFiscal('77500').valido, true);
  assert.equal(validarCodigoPostalFiscal('99999').valido, true);
  assert.equal(validarCodigoPostalFiscal('00000').valido, false);
  assert.equal(validarCodigoPostalFiscal('00123').valido, false);
  assert.equal(validarCodigoPostalFiscal('123').valido, false);
  assert.equal(validarCodigoPostalFiscal('ABCDE').valido, false);
});

test('sanitizarTextoAlfanumericoConekta elimina acentos, guiones largos y simbolos para cumplir validacion de Conekta', () => {
  assert.equal(
    sanitizarTextoAlfanumericoConekta('Plan Anual — Tu Taller Mecánico (12 meses)'),
    'Plan Anual Tu Taller Mecanico 12 meses'
  );
  assert.equal(
    sanitizarTextoAlfanumericoConekta('José Ángel Peña-López #1!'),
    'Jose Angel Pena Lopez 1'
  );
  assert.equal(/^[a-zA-Z0-9 ]+$/.test(sanitizarTextoAlfanumericoConekta('Plan Mensual — Taller Óscar')), true);
});
