const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Carga automática de .env en desarrollo local (sin sobreescribir variables ya definidas en el entorno/Render)
function cargarArchivoEnv(rutaEnv = path.resolve(process.cwd(), '.env')) {
  try {
    if (!fs.existsSync(rutaEnv)) return;
    const contenido = fs.readFileSync(rutaEnv, 'utf8');
    const lineas = contenido.split(/\r?\n/);
    for (const lineaCruda of lineas) {
      const linea = lineaCruda.trim();
      if (!linea || linea.startsWith('#')) continue;

      const sinExport = linea.startsWith('export ') ? linea.slice(7).trim() : linea;
      const idxIgual = sinExport.indexOf('=');
      if (idxIgual <= 0) continue;

      const clave = sinExport.slice(0, idxIgual).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(clave)) continue;
      if (process.env[clave] !== undefined && process.env[clave] !== '') continue;

      let valor = sinExport.slice(idxIgual + 1).trim();
      if (
        (valor.startsWith('"') && valor.endsWith('"') && valor.length >= 2) ||
        (valor.startsWith("'") && valor.endsWith("'") && valor.length >= 2)
      ) {
        const comilla = valor[0];
        valor = valor.slice(1, -1);
        if (comilla === '"') {
          valor = valor
            .replace(/\\n/g, '\n')
            .replace(/\\r/g, '\r')
            .replace(/\\t/g, '\t')
            .replace(/\\"/g, '"')
            .replace(/\\\\/g, '\\');
        }
      } else {
        const idxComentario = valor.indexOf(' #');
        if (idxComentario !== -1) {
          valor = valor.slice(0, idxComentario).trim();
        }
      }

      process.env[clave] = valor;
    }
  } catch (err) {
    console.warn('Aviso cargando .env:', err.message);
  }
}

cargarArchivoEnv();

const PORT = Number(process.env.PORT) || 3000;
const ES_PRODUCCION = process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER);
const rawTrustProxy = process.env.TRUST_PROXY_HOPS;
const parsedTrustProxy =
  rawTrustProxy !== undefined && String(rawTrustProxy).trim() !== '' ? parseInt(rawTrustProxy, 10) : 1;
const TRUST_PROXY_HOPS = !Number.isNaN(parsedTrustProxy) && parsedTrustProxy >= 0 ? parsedTrustProxy : 1;
const ZONA_HORARIA_TALLER = process.env.TZ_TALLER || 'America/Mexico_City';
const CODIGO_PAIS_WHATSAPP = String(process.env.WHATSAPP_COUNTRY_CODE || '52').replace(/\D/g, '') || '52';
const APP_DOMAIN = String(process.env.APP_DOMAIN || 'tutallermecanicomx.com').trim();
const APP_BRAND_NAME = String(process.env.APP_BRAND_NAME || 'Tu Taller Mecánico').trim();
const APP_FOOTER_TEXT = String(process.env.APP_FOOTER_TEXT || 'SISTEMA DE ADMINISTRACIÓN AUTOMOTRIZ').trim();
const SUPERADMIN_USERNAME = String(process.env.SUPERADMIN_USERNAME || 'superadmin').trim() || 'superadmin';
const SUPERADMIN_VAULT_KEY = String(process.env.SUPERADMIN_VAULT_KEY || '').trim();
const SUPERADMIN_VAULT_KEY_PREV = String(process.env.SUPERADMIN_VAULT_KEY_PREV || '').trim();
if (ES_PRODUCCION && !SUPERADMIN_VAULT_KEY) {
  console.warn(
    'AVISO DE SEGURIDAD: Define SUPERADMIN_VAULT_KEY (mín. 24 caracteres) en producción para desacoplar la bóveda de contraseñas de SECRET_KEY.'
  );
} else if (ES_PRODUCCION && SUPERADMIN_VAULT_KEY.length < 16) {
  console.warn(
    'AVISO DE SEGURIDAD: SUPERADMIN_VAULT_KEY es corta. Se recomienda usar una cadena aleatoria de al menos 24 caracteres.'
  );
}
const CLOUDINARY_FOLDER_PREFIX =
  String(process.env.CLOUDINARY_FOLDER_PREFIX || 'tutallermecanicomx')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '') || 'tutallermecanicomx';
const PREFIJO_EVIDENCIAS_CLOUDINARY = `${CLOUDINARY_FOLDER_PREFIX}/evidencias/`;
const PREFIJO_LOGOS_CLOUDINARY = `${CLOUDINARY_FOLDER_PREFIX}/logos/`;

const SECRET_KEY_ENV = String(process.env.SECRET_KEY || '').trim();
const SECRET_KEYS_PROHIBIDOS = new Set([
  'tuercas_secreto_super_seguro_2026',
  'cambia_esta_clave_por_una_cadena_aleatoria_segura_de_32_caracteres',
  'secret',
  'changeme',
  '123456'
]);

let SECRET_KEY;
if (SECRET_KEY_ENV) {
  if (ES_PRODUCCION && (SECRET_KEY_ENV.length < 24 || SECRET_KEYS_PROHIBIDOS.has(SECRET_KEY_ENV))) {
    console.error('ERROR CRÍTICO DE SEGURIDAD: SECRET_KEY en producción es demasiado débil o usa un valor por defecto. Define una clave aleatoria de al menos 24 caracteres.');
    process.exit(1);
  }
  SECRET_KEY = SECRET_KEY_ENV;
} else if (ES_PRODUCCION) {
  console.error('ERROR CRÍTICO DE SEGURIDAD: Falta la variable de entorno SECRET_KEY en producción. Configúrala en Render antes de iniciar el servidor.');
  process.exit(1);
} else {
  SECRET_KEY = crypto.randomBytes(32).toString('hex');
  console.warn('AVISO DE SEGURIDAD: SECRET_KEY no configurada. Se generó una clave efímera para desarrollo local (define SECRET_KEY en tu archivo .env).');
}

const ESTADOS_VALIDOS = ['Cotización', 'En Proceso', 'Completado', 'Entregado'];
const ESTADOS_DESCUENTAN_STOCK = new Set(['En Proceso', 'Completado', 'Entregado']);
const ESTADOS_CITA_VALIDOS = ['Programada', 'Cumplida', 'No cumplida'];
const TEMAS_VALIDOS = ['light', 'dark', 'slate'];

function normalizarTema(tema) {
  return TEMAS_VALIDOS.includes(tema) ? tema : 'slate';
}

const CONFIG_DEFAULT = {
  id: 1,
  taller_id: 1,
  nombre_taller: APP_BRAND_NAME,
  subtitulo: `${APP_FOOTER_TEXT} — ${APP_DOMAIN.toUpperCase()}`,
  telefono: '',
  direccion: '',
  rfc: '',
  razon_social: '',
  regimen_fiscal: '',
  codigo_postal_fiscal: '',
  logo_url: '',
  logo_public_id: '',
  tema_default: 'slate',
  comision_mecanico_default: 0,
  google_maps_review_url: '',
  acceso_directo_nombre: '',
  acceso_directo_url: ''
};

const METODOS_PAGO_VALIDOS = ['Efectivo', 'Tarjeta', 'Transferencia', 'Otro'];
const CATEGORIAS_GASTO_VALIDAS = [
  'Refacciones Externas',
  'Herramienta y Equipo',
  'Insumos y Consumibles',
  'Servicios y Renta',
  'Nómina y Comisiones',
  'Garantía / Retrabajo',
  'Envíos y Traslados',
  'Administrativo y Otros'
];

const CATEGORIAS_GASTO_SOLO_ADMIN = new Set(['Nómina y Comisiones', 'Servicios y Renta']);

module.exports = {
  cargarArchivoEnv,
  PORT,
  ES_PRODUCCION,
  TRUST_PROXY_HOPS,
  ZONA_HORARIA_TALLER,
  CODIGO_PAIS_WHATSAPP,
  APP_DOMAIN,
  APP_BRAND_NAME,
  APP_FOOTER_TEXT,
  SUPERADMIN_USERNAME,
  SUPERADMIN_VAULT_KEY,
  SUPERADMIN_VAULT_KEY_PREV,
  CLOUDINARY_FOLDER_PREFIX,
  PREFIJO_EVIDENCIAS_CLOUDINARY,
  PREFIJO_LOGOS_CLOUDINARY,
  SECRET_KEY,
  ESTADOS_VALIDOS,
  ESTADOS_DESCUENTAN_STOCK,
  ESTADOS_CITA_VALIDOS,
  TEMAS_VALIDOS,
  normalizarTema,
  METODOS_PAGO_VALIDOS,
  CATEGORIAS_GASTO_VALIDAS,
  CATEGORIAS_GASTO_SOLO_ADMIN,
  CONFIG_DEFAULT
};
