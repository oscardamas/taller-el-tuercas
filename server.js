const express = require('express');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

// Carga segura de middlewares y dependencias opcionales
let helmet = null;
let rateLimit = null;
let multer = null;
let cloudinary = null;

try { helmet = require('helmet'); } catch (e) { console.warn('Aviso: helmet no instalado, continuando sin él.'); }
try { rateLimit = require('express-rate-limit'); } catch (e) { console.warn('Aviso: express-rate-limit no instalado, continuando sin él.'); }
try { multer = require('multer'); } catch (e) { console.warn('Aviso: multer no instalado. Ejecuta npm install para habilitar subida de imágenes.'); }
try { cloudinary = require('cloudinary').v2; } catch (e) { console.warn('Aviso: cloudinary no instalado. Ejecuta npm install para habilitar almacenamiento en la nube.'); }

const app = express();
const PORT = process.env.PORT || 3000;
const ES_PRODUCCION = process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER);
const ZONA_HORARIA_TALLER = process.env.TZ_TALLER || 'America/Mexico_City';
const PREFIJO_EVIDENCIAS_CLOUDINARY = 'tutallermecanicomx/evidencias/';

const SECRET_KEY_ENV = String(process.env.SECRET_KEY || '').trim();
const SECRET_KEYS_PROHIBIDOS = new Set([
  'tuercas_secreto_super_seguro_2026',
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
  console.warn('AVISO DE SEGURIDAD: SECRET_KEY no configurada. Se generó una clave efímera para desarrollo local (define SECRET_KEY en tu entorno).');
}

function obtenerFechaLocalISO(fechaBase = new Date()) {
  try {
    const partes = new Intl.DateTimeFormat('en-CA', {
      timeZone: ZONA_HORARIA_TALLER,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(fechaBase);
    const anio = partes.find(p => p.type === 'year')?.value;
    const mes = partes.find(p => p.type === 'month')?.value;
    const dia = partes.find(p => p.type === 'day')?.value;
    if (anio && mes && dia) return `${anio}-${mes}-${dia}`;
  } catch (e) {}
  const y = fechaBase.getFullYear();
  const m = String(fechaBase.getMonth() + 1).padStart(2, '0');
  const d = String(fechaBase.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function sumarDiasAFechaLocalISO(dias) {
  const fecha = new Date();
  fecha.setDate(fecha.getDate() + dias);
  return obtenerFechaLocalISO(fecha);
}

function esUrlImagenSegura(url) {
  if (!url) return true;
  const limpia = String(url).trim();
  return /^https?:\/\/[^\s"'<>]+$/i.test(limpia) || /^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=]+$/i.test(limpia);
}

function esPublicIdEvidenciaValido(publicId) {
  const limpio = String(publicId || '').trim();
  if (!limpio || limpio.includes('..') || !limpio.startsWith(PREFIJO_EVIDENCIAS_CLOUDINARY)) {
    return false;
  }
  return /^tutallermecanicomx\/evidencias\/[a-zA-Z0-9_\/-]+$/.test(limpio);
}

// Configuración de Cloudinary (si están las variables de entorno en Render o .env)
const cloudinaryConfigurado = Boolean(
  cloudinary &&
  process.env.CLOUDINARY_CLOUD_NAME &&
  process.env.CLOUDINARY_API_KEY &&
  process.env.CLOUDINARY_API_SECRET
);

if (cloudinaryConfigurado) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET
  });
  console.log('Cloudinary: Conectado correctamente para almacenamiento de evidencias y logos.');
} else {
  console.log('Cloudinary: Sin credenciales configuradas (usando respaldo comprimido temporal).');
}

// Configuración de Multer en memoria (no toca el disco efímero de Render)
const uploadMiddleware = multer
  ? multer({
      storage: multer.memoryStorage(),
      limits: { fileSize: 8 * 1024 * 1024 }, // Máximo 8 MB por archivo recibido
      fileFilter: (req, file, cb) => {
        const permitidos = ['image/jpeg', 'image/png', 'image/webp'];
        if (permitidos.includes(file.mimetype)) {
          cb(null, true);
        } else {
          cb(new Error('Formato de imagen no válido. Solo JPG, PNG o WEBP.'));
        }
      }
    })
  : null;

const ESTADOS_VALIDOS = ['Cotización', 'En Proceso', 'Completado', 'Entregado'];
const ESTADOS_DESCUENTAN_STOCK = new Set(['En Proceso', 'Completado', 'Entregado']);
const TEMAS_VALIDOS = ['default', 'dark', 'light', 'futuristic', 'classic'];

const CONFIG_DEFAULT = {
  id: 1,
  nombre_taller: 'Tu Taller Mecánico',
  subtitulo: 'SISTEMA DE ADMINISTRACIÓN AUTOMOTRIZ — TUTALLERMECANICOMX.COM',
  telefono: '',
  direccion: '',
  logo_url: '',
  logo_public_id: '',
  tema_default: 'default'
};

// Confiar en el proxy inverso de Render para identificar correctamente las IPs
app.set('trust proxy', 1);

if (helmet) {
  app.use(helmet({ contentSecurityPolicy: false }));
}

// Límite ampliado de forma segura para soportar órdenes detalladas, logos y respaldo temporal
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Limitador de intentos para el Login
const loginLimiter = rateLimit
  ? rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 5,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Demasiados intentos fallidos. Por seguridad, espera 15 minutos.' }
    })
  : (req, res, next) => next();

// Detectar base de datos (PostgreSQL en Render o SQLite en local)
const rawDbUrl = process.env.DATABASE_URL;
const usePostgres = rawDbUrl && (rawDbUrl.startsWith('postgres://') || rawDbUrl.startsWith('postgresql://'));
let queryDB;
let inicializarBaseDatos;

if (usePostgres) {
  const { Pool } = require('pg');
  const pool = new Pool({
    connectionString: rawDbUrl,
    ssl: { rejectUnauthorized: false }
  });

  queryDB = async (text, params = []) => {
    let queryText = text;
    if (queryText.trim().toUpperCase().startsWith('INSERT') && !queryText.toUpperCase().includes('RETURNING')) {
      queryText += ' RETURNING id';
    }
    const res = await pool.query(queryText, params);
    return res.rows;
  };

  inicializarBaseDatos = async () => {
    const comandosInit = [
      `CREATE TABLE IF NOT EXISTS clientes (id SERIAL PRIMARY KEY, nombre VARCHAR(255) NOT NULL, telefono VARCHAR(50) NOT NULL UNIQUE, email VARCHAR(255), notas TEXT, fecha_registro TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
      `CREATE TABLE IF NOT EXISTS vehiculos (id SERIAL PRIMARY KEY, cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE, marca VARCHAR(100) NOT NULL, modelo VARCHAR(100) NOT NULL, anio INTEGER NOT NULL, placas VARCHAR(50) NOT NULL UNIQUE, kilometraje INTEGER DEFAULT 0)`,
      `CREATE TABLE IF NOT EXISTS servicios (id SERIAL PRIMARY KEY, vehiculo_id INTEGER NOT NULL REFERENCES vehiculos(id) ON DELETE CASCADE, fecha VARCHAR(50) NOT NULL, diagnostico TEXT NOT NULL, trabajo_realizado TEXT, costo_piezas NUMERIC(10,2) DEFAULT 0, costo_mano_obra NUMERIC(10,2) DEFAULT 0, estado VARCHAR(50) DEFAULT 'En Proceso', refacciones TEXT, creado_por VARCHAR(100), editado_por VARCHAR(100), proximo_servicio_fecha VARCHAR(50), proximo_servicio_km INTEGER DEFAULT 0, proximo_motivo TEXT, aviso_enviado INTEGER DEFAULT 0, kilometraje_ingreso INTEGER DEFAULT 0, evidencias TEXT DEFAULT '[]', mecanico_asignado VARCHAR(120) DEFAULT '', stock_descontado INTEGER DEFAULT 0)`,
      // Migraciones seguras para bases de datos ya existentes
      `ALTER TABLE servicios ADD COLUMN IF NOT EXISTS refacciones TEXT`,
      `ALTER TABLE servicios ADD COLUMN IF NOT EXISTS creado_por VARCHAR(100)`,
      `ALTER TABLE servicios ADD COLUMN IF NOT EXISTS editado_por VARCHAR(100)`,
      `ALTER TABLE servicios ADD COLUMN IF NOT EXISTS proximo_servicio_fecha VARCHAR(50)`,
      `ALTER TABLE servicios ADD COLUMN IF NOT EXISTS proximo_servicio_km INTEGER DEFAULT 0`,
      `ALTER TABLE servicios ADD COLUMN IF NOT EXISTS proximo_motivo TEXT`,
      `ALTER TABLE servicios ADD COLUMN IF NOT EXISTS aviso_enviado INTEGER DEFAULT 0`,
      `ALTER TABLE servicios ADD COLUMN IF NOT EXISTS kilometraje_ingreso INTEGER DEFAULT 0`,
      `ALTER TABLE servicios ADD COLUMN IF NOT EXISTS evidencias TEXT DEFAULT '[]'`,
      `ALTER TABLE servicios ADD COLUMN IF NOT EXISTS mecanico_asignado VARCHAR(120) DEFAULT ''`,
      `ALTER TABLE servicios ADD COLUMN IF NOT EXISTS stock_descontado INTEGER DEFAULT 0`,
      `UPDATE servicios SET estado = 'En Proceso' WHERE estado = 'Pendiente'`,
      `CREATE TABLE IF NOT EXISTS inventario (id SERIAL PRIMARY KEY, codigo VARCHAR(60) DEFAULT '', nombre VARCHAR(180) NOT NULL, categoria VARCHAR(80) DEFAULT 'General', precio NUMERIC(10,2) NOT NULL DEFAULT 0, cantidad INTEGER NOT NULL DEFAULT 0, stock_minimo INTEGER DEFAULT 3, fecha_actualizacion TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
      `CREATE TABLE IF NOT EXISTS usuarios (id SERIAL PRIMARY KEY, username VARCHAR(50) NOT NULL UNIQUE, password VARCHAR(255) NOT NULL, rol VARCHAR(20) DEFAULT 'empleado')`,
      `CREATE TABLE IF NOT EXISTS configuracion (id INTEGER PRIMARY KEY, nombre_taller VARCHAR(150) DEFAULT 'Tu Taller Mecánico', subtitulo VARCHAR(200) DEFAULT 'SISTEMA DE ADMINISTRACIÓN AUTOMOTRIZ', telefono VARCHAR(60) DEFAULT '', direccion VARCHAR(255) DEFAULT '', logo_url TEXT DEFAULT '', logo_public_id VARCHAR(255) DEFAULT '', tema_default VARCHAR(30) DEFAULT 'default')`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS telefono VARCHAR(60) DEFAULT ''`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS direccion VARCHAR(255) DEFAULT ''`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS logo_url TEXT DEFAULT ''`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS logo_public_id VARCHAR(255) DEFAULT ''`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS tema_default VARCHAR(30) DEFAULT 'default'`,
      // Índices de rendimiento para alto volumen de datos y reportes
      `CREATE INDEX IF NOT EXISTS idx_clientes_nombre ON clientes(nombre)`,
      `CREATE INDEX IF NOT EXISTS idx_vehiculos_cliente ON vehiculos(cliente_id)`,
      `CREATE INDEX IF NOT EXISTS idx_vehiculos_placas ON vehiculos(placas)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_vehiculo ON servicios(vehiculo_id)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_estado ON servicios(estado)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_fecha ON servicios(fecha)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_proximo ON servicios(proximo_servicio_fecha)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_mecanico ON servicios(mecanico_asignado)`,
      `CREATE INDEX IF NOT EXISTS idx_inventario_nombre ON inventario(nombre)`
    ];

    for (const sql of comandosInit) {
      try {
        await pool.query(sql);
      } catch (err) {
        console.error('Aviso migración PostgreSQL:', err.message);
      }
    }
    console.log('PostgreSQL: Tablas, personalización, mecánicos, evidencias e índices verificados.');
    await crearAdminPorDefecto();
    await inicializarConfiguracion();
  };
} else {
  const sqlite3 = require('sqlite3').verbose();
  const db = new sqlite3.Database('taller.db');

  queryDB = (text, params = []) => {
    return new Promise((resolve, reject) => {
      const sql = text.replace(/\$\d+/g, '?');
      if (text.trim().toUpperCase().startsWith('INSERT')) {
        db.run(sql, params, function (err) { err ? reject(err) : resolve([{ id: this.lastID }]); });
      } else if (text.trim().toUpperCase().startsWith('UPDATE') || text.trim().toUpperCase().startsWith('DELETE')) {
        db.run(sql, params, function (err) { err ? reject(err) : resolve([]); });
      } else {
        db.all(sql, params, (err, rows) => { err ? reject(err) : resolve(rows); });
      }
    });
  };

  inicializarBaseDatos = () => {
    return new Promise((resolve, reject) => {
      db.serialize(() => {
        db.run('PRAGMA foreign_keys = ON');
        db.run(`CREATE TABLE IF NOT EXISTS clientes (id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL, telefono TEXT NOT NULL UNIQUE, email TEXT, notas TEXT, fecha_registro DATETIME DEFAULT CURRENT_TIMESTAMP)`);
        db.run(`CREATE TABLE IF NOT EXISTS vehiculos (id INTEGER PRIMARY KEY AUTOINCREMENT, cliente_id INTEGER NOT NULL, marca TEXT NOT NULL, modelo TEXT NOT NULL, anio INTEGER NOT NULL, placas TEXT NOT NULL UNIQUE, kilometraje INTEGER DEFAULT 0, FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE CASCADE)`);
        db.run(`CREATE TABLE IF NOT EXISTS servicios (id INTEGER PRIMARY KEY AUTOINCREMENT, vehiculo_id INTEGER NOT NULL, fecha TEXT NOT NULL, diagnostico TEXT NOT NULL, trabajo_realizado TEXT, costo_piezas REAL DEFAULT 0, costo_mano_obra REAL DEFAULT 0, estado TEXT DEFAULT 'En Proceso', refacciones TEXT, creado_por TEXT, editado_por TEXT, proximo_servicio_fecha TEXT, proximo_servicio_km INTEGER DEFAULT 0, proximo_motivo TEXT, aviso_enviado INTEGER DEFAULT 0, kilometraje_ingreso INTEGER DEFAULT 0, evidencias TEXT DEFAULT '[]', mecanico_asignado TEXT DEFAULT '', stock_descontado INTEGER DEFAULT 0, FOREIGN KEY (vehiculo_id) REFERENCES vehiculos(id) ON DELETE CASCADE)`);
        db.run(`ALTER TABLE servicios ADD COLUMN refacciones TEXT`, () => {});
        db.run(`ALTER TABLE servicios ADD COLUMN creado_por TEXT`, () => {});
        db.run(`ALTER TABLE servicios ADD COLUMN editado_por TEXT`, () => {});
        db.run(`ALTER TABLE servicios ADD COLUMN proximo_servicio_fecha TEXT`, () => {});
        db.run(`ALTER TABLE servicios ADD COLUMN proximo_servicio_km INTEGER DEFAULT 0`, () => {});
        db.run(`ALTER TABLE servicios ADD COLUMN proximo_motivo TEXT`, () => {});
        db.run(`ALTER TABLE servicios ADD COLUMN aviso_enviado INTEGER DEFAULT 0`, () => {});
        db.run(`ALTER TABLE servicios ADD COLUMN kilometraje_ingreso INTEGER DEFAULT 0`, () => {});
        db.run(`ALTER TABLE servicios ADD COLUMN evidencias TEXT DEFAULT '[]'`, () => {});
        db.run(`ALTER TABLE servicios ADD COLUMN mecanico_asignado TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE servicios ADD COLUMN stock_descontado INTEGER DEFAULT 0`, () => {});
        db.run(`UPDATE servicios SET estado = 'En Proceso' WHERE estado = 'Pendiente'`, () => {});
        db.run(`CREATE TABLE IF NOT EXISTS inventario (id INTEGER PRIMARY KEY AUTOINCREMENT, codigo TEXT DEFAULT '', nombre TEXT NOT NULL, categoria TEXT DEFAULT 'General', precio REAL NOT NULL DEFAULT 0, cantidad INTEGER NOT NULL DEFAULT 0, stock_minimo INTEGER DEFAULT 3, fecha_actualizacion DATETIME DEFAULT CURRENT_TIMESTAMP)`);
        db.run(`CREATE TABLE IF NOT EXISTS configuracion (id INTEGER PRIMARY KEY, nombre_taller TEXT DEFAULT 'Tu Taller Mecánico', subtitulo TEXT DEFAULT 'SISTEMA DE ADMINISTRACIÓN AUTOMOTRIZ', telefono TEXT DEFAULT '', direccion TEXT DEFAULT '', logo_url TEXT DEFAULT '', logo_public_id TEXT DEFAULT '', tema_default TEXT DEFAULT 'default')`);
        db.run(`ALTER TABLE configuracion ADD COLUMN telefono TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE configuracion ADD COLUMN direccion TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE configuracion ADD COLUMN logo_url TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE configuracion ADD COLUMN logo_public_id TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE configuracion ADD COLUMN tema_default TEXT DEFAULT 'default'`, () => {});
        db.run(`CREATE INDEX IF NOT EXISTS idx_clientes_nombre ON clientes(nombre)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_vehiculos_cliente ON vehiculos(cliente_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_vehiculos_placas ON vehiculos(placas)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_vehiculo ON servicios(vehiculo_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_estado ON servicios(estado)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_fecha ON servicios(fecha)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_proximo ON servicios(proximo_servicio_fecha)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_mecanico ON servicios(mecanico_asignado)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_inventario_nombre ON inventario(nombre)`);
        db.run(`CREATE TABLE IF NOT EXISTS usuarios (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL, rol TEXT DEFAULT 'empleado')`, (err) => {
          if (err) return reject(err);
          Promise.all([crearAdminPorDefecto(), inicializarConfiguracion()])
            .then(() => {
              console.log('SQLite: Tablas, claves foráneas, índices y configuración verificados.');
              resolve();
            })
            .catch(reject);
        });
      });
    });
  };
}

async function crearAdminPorDefecto() {
  try {
    const users = await queryDB('SELECT id FROM usuarios LIMIT 1');
    if (users.length === 0) {
      const passwordInicial = String(process.env.ADMIN_INITIAL_PASSWORD || '').trim() || 'admin123';
      const hash = await bcrypt.hash(passwordInicial, 10);
      await queryDB('INSERT INTO usuarios (username, password, rol) VALUES ($1, $2, $3)', ['admin', hash, 'admin']);
      if (process.env.ADMIN_INITIAL_PASSWORD) {
        console.log('Creado usuario administrador inicial (User: admin | Contraseña definida por ADMIN_INITIAL_PASSWORD).');
      } else {
        console.warn('AVISO: Creado usuario administrador por defecto (User: admin). Cambia su contraseña de inmediato desde el panel.');
      }
    }
  } catch (error) {
    console.error('Error comprobando admin:', error.message);
  }
}

async function inicializarConfiguracion() {
  try {
    const rows = await queryDB('SELECT id FROM configuracion WHERE id = $1', [1]);
    if (rows.length === 0) {
      await queryDB(
        `INSERT INTO configuracion (id, nombre_taller, subtitulo, telefono, direccion, logo_url, logo_public_id, tema_default)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          1,
          CONFIG_DEFAULT.nombre_taller,
          CONFIG_DEFAULT.subtitulo,
          CONFIG_DEFAULT.telefono,
          CONFIG_DEFAULT.direccion,
          CONFIG_DEFAULT.logo_url,
          CONFIG_DEFAULT.logo_public_id,
          CONFIG_DEFAULT.tema_default
        ]
      );
      console.log('Configuración inicial del taller creada.');
    }
  } catch (error) {
    console.error('Error inicializando configuración del taller:', error.message);
  }
}

function sanitizarJsonArray(raw, maxItems = 50) {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return '[]';
    return JSON.stringify(parsed.slice(0, maxItems));
  } catch (e) {
    return '[]';
  }
}

function sanitizarRefacciones(raw, maxItems = 100) {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return '[]';
    const limpias = [];
    for (const item of parsed.slice(0, maxItems)) {
      if (!item || typeof item !== 'object') continue;
      const descripcion = String(item.descripcion || '').trim().slice(0, 150);
      if (!descripcion) continue;
      const prodId = parseInt(item.producto_id, 10);
      if (!isNaN(prodId) && prodId > 0) {
        const cantidad = Math.max(1, parseInt(item.cantidad, 10) || 1);
        const precioRaw = Math.max(0, parseFloat(item.precio) || 0);
        const precioUnitario = item.precio_unitario !== undefined
          ? Math.max(0, parseFloat(item.precio_unitario) || 0)
          : Number((precioRaw / cantidad).toFixed(2));
        limpias.push({
          producto_id: prodId,
          descripcion,
          cantidad,
          precio_unitario: Number(precioUnitario.toFixed(2)),
          precio: Number((precioUnitario * cantidad).toFixed(2))
        });
      } else {
        const precio = Math.max(0, parseFloat(item.precio) || 0);
        limpias.push({
          descripcion,
          precio: Number(precio.toFixed(2))
        });
      }
    }
    return JSON.stringify(limpias);
  } catch (e) {
    return '[]';
  }
}

function extraerMapaCantidadesInventario(raw) {
  const mapa = new Map();
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return mapa;
    parsed.forEach(item => {
      if (!item || typeof item !== 'object') return;
      const prodId = parseInt(item.producto_id, 10);
      if (isNaN(prodId) || prodId <= 0) return;
      const cantidad = Math.max(1, parseInt(item.cantidad, 10) || 1);
      const prev = mapa.get(prodId) || { cantidad: 0, descripcion: String(item.descripcion || `Producto #${prodId}`) };
      prev.cantidad += cantidad;
      mapa.set(prodId, prev);
    });
  } catch (e) {}
  return mapa;
}

async function ajustarStockInventario(mapaAnterior, mapaNuevo) {
  const ids = new Set([...mapaAnterior.keys(), ...mapaNuevo.keys()]);
  if (ids.size === 0) return;

  const cambios = [];
  for (const prodId of ids) {
    const prevQty = mapaAnterior.get(prodId)?.cantidad || 0;
    const newQty = mapaNuevo.get(prodId)?.cantidad || 0;
    const delta = newQty - prevQty;
    if (delta === 0) continue;
    const nombreFallback = mapaNuevo.get(prodId)?.descripcion || mapaAnterior.get(prodId)?.descripcion || `Producto #${prodId}`;
    cambios.push({ prodId, delta, nombreFallback });
  }

  if (cambios.length === 0) return;

  // 1. Pre-validación de stock antes de modificar ningún producto
  for (const cambio of cambios) {
    if (cambio.delta > 0) {
      const rows = await queryDB('SELECT id, nombre, cantidad FROM inventario WHERE id = $1', [cambio.prodId]);
      if (rows.length === 0) {
        const err = new Error(`El producto "${cambio.nombreFallback}" ya no existe en el inventario.`);
        err.statusCode = 400;
        throw err;
      }
      const disponible = Number(rows[0].cantidad) || 0;
      if (disponible < cambio.delta) {
        const err = new Error(`Stock insuficiente para "${rows[0].nombre}": disponible ${disponible}, requerido ${cambio.delta}.`);
        err.statusCode = 400;
        throw err;
      }
    }
  }

  // 2. Aplicar descuentos y/o devoluciones exactas
  for (const cambio of cambios) {
    if (cambio.delta > 0) {
      await queryDB(
        'UPDATE inventario SET cantidad = cantidad - $1, fecha_actualizacion = CURRENT_TIMESTAMP WHERE id = $2',
        [cambio.delta, cambio.prodId]
      );
    } else if (cambio.delta < 0) {
      await queryDB(
        'UPDATE inventario SET cantidad = cantidad + $1, fecha_actualizacion = CURRENT_TIMESTAMP WHERE id = $2',
        [Math.abs(cambio.delta), cambio.prodId]
      );
    }
  }
}

function sanitizarEvidencias(raw, maxItems = 20) {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return '[]';
    const limpias = [];
    for (const item of parsed.slice(0, maxItems)) {
      if (!item || typeof item !== 'object') continue;
      const url = String(item.url || '').trim();
      if (!url || !esUrlImagenSegura(url)) continue;
      const publicIdRaw = item.public_id ? String(item.public_id).trim() : null;
      const public_id = publicIdRaw && esPublicIdEvidenciaValido(publicIdRaw) ? publicIdRaw : null;
      limpias.push({
        url,
        public_id,
        tipo: String(item.tipo || 'Recepción').trim().slice(0, 40),
        descripcion: String(item.descripcion || '').trim().slice(0, 150),
        fecha: String(item.fecha || obtenerFechaLocalISO()).trim().slice(0, 20)
      });
    }
    return JSON.stringify(limpias);
  } catch (e) {
    return '[]';
  }
}

async function actualizarKilometrajeVehiculoSiMayor(vehiculoId, kmIngreso) {
  if (!vehiculoId || !kmIngreso || kmIngreso <= 0) return;
  try {
    await queryDB(
      'UPDATE vehiculos SET kilometraje = $1 WHERE id = $2 AND COALESCE(kilometraje, 0) < $3',
      [kmIngreso, vehiculoId, kmIngreso]
    );
  } catch (err) {
    console.error('Aviso actualizando kilometraje automático:', err.message);
  }
}

// --- MIDDLEWARES DE SEGURIDAD ---
const verificarToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Acceso denegado. Inicia sesión.' });
  }

  const token = authHeader.split(' ')[1];
  jwt.verify(token, SECRET_KEY, (err, decoded) => {
    if (err) return res.status(401).json({ error: 'Sesión expirada o inválida.' });
    req.usuario = decoded;
    next();
  });
};

const verificarAdmin = (req, res, next) => {
  if (!req.usuario || req.usuario.rol !== 'admin') {
    return res.status(403).json({ error: 'No tienes permisos de Administrador.' });
  }
  next();
};

// --- CONFIGURACIÓN PÚBLICA DEL TALLER (LOGIN, HEADER, PDF Y TEMA) ---
app.get('/api/config/publica', async (req, res) => {
  try {
    const rows = await queryDB('SELECT * FROM configuracion WHERE id = $1', [1]);
    if (rows.length === 0) {
      return res.json(CONFIG_DEFAULT);
    }
    const cfg = rows[0];
    res.json({
      nombre_taller: cfg.nombre_taller || CONFIG_DEFAULT.nombre_taller,
      subtitulo: cfg.subtitulo || CONFIG_DEFAULT.subtitulo,
      telefono: cfg.telefono || '',
      direccion: cfg.direccion || '',
      logo_url: cfg.logo_url || '',
      logo_public_id: cfg.logo_public_id || '',
      tema_default: TEMAS_VALIDOS.includes(cfg.tema_default) ? cfg.tema_default : 'default'
    });
  } catch (err) {
    console.error('Error cargando config pública:', err.message);
    res.json(CONFIG_DEFAULT);
  }
});

// --- ACTUALIZAR CONFIGURACIÓN DEL TALLER (SOLO ADMIN) ---
app.put('/api/config/taller', verificarToken, verificarAdmin, async (req, res) => {
  const nombre_taller = String(req.body.nombre_taller || '').trim().slice(0, 150);
  const subtitulo = String(req.body.subtitulo || '').trim().slice(0, 200);
  const telefono = String(req.body.telefono || '').trim().slice(0, 60);
  const direccion = String(req.body.direccion || '').trim().slice(0, 255);
  const logo_url = String(req.body.logo_url || '').trim();
  const logo_public_id = String(req.body.logo_public_id || '').trim().slice(0, 255);
  const tema_default = TEMAS_VALIDOS.includes(req.body.tema_default) ? req.body.tema_default : 'default';

  if (!nombre_taller) {
    return res.status(400).json({ error: 'El nombre del taller no puede quedar vacío.' });
  }
  if (logo_url && !esUrlImagenSegura(logo_url)) {
    return res.status(400).json({ error: 'La URL del logo no es válida.' });
  }

  try {
    const rows = await queryDB('SELECT id, logo_public_id FROM configuracion WHERE id = $1', [1]);
    const prevLogoPublicId = rows.length > 0 ? String(rows[0].logo_public_id || '').trim() : '';
    const logoPublicIdSeguro = logo_public_id && logo_public_id.startsWith('tutallermecanicomx/logos/') && !logo_public_id.includes('..')
      ? logo_public_id
      : '';

    if (rows.length === 0) {
      await queryDB(
        `INSERT INTO configuracion (id, nombre_taller, subtitulo, telefono, direccion, logo_url, logo_public_id, tema_default)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [1, nombre_taller, subtitulo, telefono, direccion, logo_url, logoPublicIdSeguro, tema_default]
      );
    } else {
      await queryDB(
        `UPDATE configuracion
         SET nombre_taller = $1, subtitulo = $2, telefono = $3, direccion = $4,
             logo_url = $5, logo_public_id = $6, tema_default = $7
         WHERE id = $8`,
        [nombre_taller, subtitulo, telefono, direccion, logo_url, logoPublicIdSeguro, tema_default, 1]
      );
    }

    if (
      cloudinaryConfigurado &&
      prevLogoPublicId &&
      prevLogoPublicId !== logoPublicIdSeguro &&
      prevLogoPublicId.startsWith('tutallermecanicomx/logos/') &&
      !prevLogoPublicId.includes('..')
    ) {
      cloudinary.uploader.destroy(prevLogoPublicId).catch(err => {
        console.warn('Aviso limpiando logo anterior en Cloudinary:', err.message);
      });
    }

    res.json({
      message: 'Configuración del taller guardada correctamente.',
      config: { nombre_taller, subtitulo, telefono, direccion, logo_url, logo_public_id: logoPublicIdSeguro, tema_default }
    });
  } catch (err) {
    console.error('Error guardando config taller:', err.message);
    res.status(500).json({ error: 'No se pudo guardar la configuración del taller.' });
  }
});

// --- SUBIDA DE LOGO DEL TALLER (SOLO ADMIN) ---
app.post('/api/config/logo', verificarToken, verificarAdmin, (req, res) => {
  if (!uploadMiddleware) {
    return res.status(500).json({ error: 'Módulo de subida (multer) no instalado.' });
  }

  uploadMiddleware.single('logo')(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.message || 'Error al procesar el logo.' });
    if (!req.file) return res.status(400).json({ error: 'No se recibió ninguna imagen para el logo.' });

    try {
      if (cloudinaryConfigurado) {
        const resultado = await new Promise((resolve, reject) => {
          const stream = cloudinary.uploader.upload_stream(
            {
              folder: 'tutallermecanicomx/logos',
              resource_type: 'image',
              transformation: [{ width: 520, crop: 'limit', quality: 'auto:good' }]
            },
            (cloudErr, cloudRes) => {
              if (cloudErr) reject(cloudErr);
              else resolve(cloudRes);
            }
          );
          stream.end(req.file.buffer);
        });

        return res.json({
          url: resultado.secure_url,
          public_id: resultado.public_id,
          almacenamiento: 'cloudinary'
        });
      }

      if (req.file.size > 450 * 1024) {
        return res.status(400).json({
          error: 'El logo es demasiado pesado para el modo temporal. Reduce su tamaño o configura Cloudinary.'
        });
      }

      const dataUrl = `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`;
      return res.json({
        url: dataUrl,
        public_id: '',
        almacenamiento: 'temporal'
      });
    } catch (uploadErr) {
      console.error('Error subiendo logo:', uploadErr.message);
      res.status(500).json({ error: 'No se pudo subir el logo del taller.' });
    }
  });
});

// --- ESTADO DE INFRAESTRUCTURA (SOLO SESIÓN ACTIVA) ---
app.get('/api/config/estado', verificarToken, (req, res) => {
  res.json({
    baseDatos: usePostgres ? 'PostgreSQL (Nube)' : 'SQLite (Local)',
    cloudinaryActivo: cloudinaryConfigurado
  });
});

// --- SUGERENCIAS DE MECÁNICOS (AUTOCOMPLETADO EN ÓRDENES) ---
app.get('/api/mecanicos/lista', verificarToken, async (req, res) => {
  try {
    const [mecsSrv, users] = await Promise.all([
      queryDB(`SELECT DISTINCT mecanico_asignado AS nombre FROM servicios WHERE mecanico_asignado IS NOT NULL AND mecanico_asignado != '' ORDER BY mecanico_asignado ASC`),
      queryDB(`SELECT username AS nombre FROM usuarios ORDER BY username ASC`)
    ]);

    const mapa = new Map();
    [...mecsSrv, ...users].forEach(item => {
      const n = String(item.nombre || '').trim();
      if (n && !mapa.has(n.toLowerCase())) {
        mapa.set(n.toLowerCase(), n);
      }
    });

    res.json(Array.from(mapa.values()));
  } catch (err) {
    res.json([]);
  }
});

// --- RUTAS DE AUTENTICACIÓN Y USUARIOS ---
app.post('/api/login', loginLimiter, async (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');

  if (!username || !password) {
    return res.status(400).json({ error: 'Ingresa usuario y contraseña.' });
  }

  try {
    const users = await queryDB('SELECT * FROM usuarios WHERE username = $1', [username]);
    if (users.length === 0) return res.status(401).json({ error: 'Credenciales incorrectas.' });

    const user = users[0];
    const passwordValida = await bcrypt.compare(password, user.password);
    if (!passwordValida) return res.status(401).json({ error: 'Credenciales incorrectas.' });

    const token = jwt.sign({ id: user.id, username: user.username, rol: user.rol }, SECRET_KEY, { expiresIn: '12h' });
    res.json({ token, username: user.username, rol: user.rol });
  } catch (err) {
    console.error('Error en /api/login:', err.message);
    res.status(500).json({ error: 'Error interno al iniciar sesión.' });
  }
});

app.get('/api/usuarios', verificarToken, verificarAdmin, async (req, res) => {
  try {
    const users = await queryDB('SELECT id, username, rol FROM usuarios ORDER BY id DESC');
    res.json(users);
  } catch (err) {
    console.error('Error en GET /api/usuarios:', err.message);
    res.status(500).json({ error: 'Error al obtener la lista de usuarios.' });
  }
});

app.post('/api/usuarios', verificarToken, verificarAdmin, async (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const rol = ['admin', 'empleado'].includes(req.body.rol) ? req.body.rol : 'empleado';

  if (username.length < 3 || username.length > 50) {
    return res.status(400).json({ error: 'El usuario debe tener entre 3 y 50 caracteres.' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres.' });
  }

  try {
    const hash = await bcrypt.hash(password, 10);
    await queryDB('INSERT INTO usuarios (username, password, rol) VALUES ($1, $2, $3)', [username, hash, rol]);
    res.json({ message: 'Usuario creado exitosamente.' });
  } catch (err) {
    console.error('Error en POST /api/usuarios:', err.message);
    res.status(400).json({ error: 'El nombre de usuario ya existe o los datos son inválidos.' });
  }
});

app.put('/api/usuarios/cambiar-password', verificarToken, async (req, res) => {
  const passwordActual = String(req.body.password_actual || '');
  const passwordNueva = String(req.body.password_nueva || '');

  if (!passwordActual || !passwordNueva) {
    return res.status(400).json({ error: 'Debes ingresar tu contraseña actual y la nueva contraseña.' });
  }
  if (passwordNueva.length < 6 || passwordNueva.length > 100) {
    return res.status(400).json({ error: 'La nueva contraseña debe tener entre 6 y 100 caracteres.' });
  }
  if (passwordActual === passwordNueva) {
    return res.status(400).json({ error: 'La nueva contraseña debe ser diferente a la actual.' });
  }

  try {
    const users = await queryDB('SELECT id, password FROM usuarios WHERE id = $1', [Number(req.usuario.id)]);
    if (users.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }

    const valida = await bcrypt.compare(passwordActual, users[0].password);
    if (!valida) {
      return res.status(400).json({ error: 'La contraseña actual es incorrecta.' });
    }

    const nuevoHash = await bcrypt.hash(passwordNueva, 10);
    await queryDB('UPDATE usuarios SET password = $1 WHERE id = $2', [nuevoHash, Number(req.usuario.id)]);
    res.json({ message: 'Contraseña actualizada correctamente.' });
  } catch (err) {
    console.error('Error en PUT /api/usuarios/cambiar-password:', err.message);
    res.status(500).json({ error: 'Error al actualizar la contraseña.' });
  }
});

app.put('/api/usuarios/:id/password', verificarToken, verificarAdmin, async (req, res) => {
  const targetId = parseInt(req.params.id, 10);
  const passwordNueva = String(req.body.password_nueva || '');

  if (isNaN(targetId)) {
    return res.status(400).json({ error: 'ID de usuario inválido.' });
  }
  if (passwordNueva.length < 6 || passwordNueva.length > 100) {
    return res.status(400).json({ error: 'La nueva contraseña debe tener entre 6 y 100 caracteres.' });
  }

  try {
    const users = await queryDB('SELECT id FROM usuarios WHERE id = $1', [targetId]);
    if (users.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }
    const nuevoHash = await bcrypt.hash(passwordNueva, 10);
    await queryDB('UPDATE usuarios SET password = $1 WHERE id = $2', [nuevoHash, targetId]);
    res.json({ message: 'Contraseña del usuario restablecida correctamente.' });
  } catch (err) {
    console.error('Error en PUT /api/usuarios/:id/password:', err.message);
    res.status(500).json({ error: 'Error al restablecer la contraseña del usuario.' });
  }
});

app.delete('/api/usuarios/:id', verificarToken, verificarAdmin, async (req, res) => {
  const targetId = parseInt(req.params.id, 10);
  if (isNaN(targetId)) return res.status(400).json({ error: 'ID de usuario inválido.' });

  try {
    if (targetId === Number(req.usuario.id)) {
      return res.status(400).json({ error: 'No puedes borrar tu propio usuario.' });
    }
    await queryDB('DELETE FROM usuarios WHERE id = $1', [targetId]);
    res.json({ message: 'Usuario eliminado.' });
  } catch (err) {
    console.error('Error en DELETE /api/usuarios:', err.message);
    res.status(500).json({ error: 'Error al eliminar el usuario.' });
  }
});

// --- RUTAS DE CLIENTES Y BUSCADOR OMNICANAL (TELÉFONO, NOMBRE, EMAIL, PLACAS, AUTO) ---
app.get('/api/clientes/buscar', verificarToken, async (req, res) => {
  const termino = String(req.query.q || req.query.telefono || '').trim().replace(/[%_]/g, '');
  if (!termino) return res.status(400).json({ error: 'Ingresa un teléfono, nombre, placas o modelo para buscar.' });

  const patron = `%${termino}%`;

  try {
    const clientes = await queryDB(
      `SELECT DISTINCT c.id, c.nombre, c.telefono, c.email, c.notas, c.fecha_registro
       FROM clientes c
       LEFT JOIN vehiculos v ON v.cliente_id = c.id
       WHERE LOWER(COALESCE(c.telefono, '')) LIKE LOWER($1)
          OR LOWER(COALESCE(c.nombre, '')) LIKE LOWER($2)
          OR LOWER(COALESCE(c.email, '')) LIKE LOWER($3)
          OR LOWER(COALESCE(v.placas, '')) LIKE LOWER($4)
          OR LOWER(COALESCE(v.marca, '') || ' ' || COALESCE(v.modelo, '')) LIKE LOWER($5)
       ORDER BY c.id DESC
       LIMIT 25`,
      [patron, patron, patron, patron, patron]
    );

    if (clientes.length === 0) {
      return res.json([]);
    }

    const clienteIds = clientes.map(c => Number(c.id));
    let vehiculos = [];
    if (usePostgres) {
      vehiculos = await queryDB(
        'SELECT id, cliente_id, marca, modelo, anio, placas, kilometraje FROM vehiculos WHERE cliente_id = ANY($1::int[]) ORDER BY id DESC',
        [clienteIds]
      );
    } else {
      const placeholders = clienteIds.map(() => '?').join(',');
      vehiculos = await queryDB(
        `SELECT id, cliente_id, marca, modelo, anio, placas, kilometraje FROM vehiculos WHERE cliente_id IN (${placeholders}) ORDER BY id DESC`,
        clienteIds
      );
    }

    const resultados = clientes.map(c => ({
      ...c,
      vehiculos: vehiculos.filter(v => Number(v.cliente_id) === Number(c.id))
    }));

    res.json(resultados);
  } catch (err) {
    console.error('Error en búsqueda omnicanal:', err.message);
    res.status(500).json({ error: 'Error al buscar clientes y vehículos.' });
  }
});

app.get('/api/clientes/:id/completo', verificarToken, async (req, res) => {
  const clienteId = parseInt(req.params.id, 10);
  if (isNaN(clienteId)) return res.status(400).json({ error: 'ID de cliente inválido.' });

  try {
    const clientes = await queryDB('SELECT * FROM clientes WHERE id = $1', [clienteId]);
    if (clientes.length === 0) return res.status(404).json({ error: 'Cliente no encontrado.' });
    const cliente = clientes[0];
    const vehiculos = await queryDB('SELECT * FROM vehiculos WHERE cliente_id = $1 ORDER BY id DESC', [clienteId]);
    if (vehiculos.length === 0) return res.json({ ...cliente, vehiculos: [] });

    const vehiculoIds = vehiculos.map(v => Number(v.id));
    let servicios = [];
    if (usePostgres) {
      servicios = await queryDB('SELECT * FROM servicios WHERE vehiculo_id = ANY($1::int[]) ORDER BY fecha DESC, id DESC', [vehiculoIds]);
    } else {
      const placeholders = vehiculoIds.map(() => '?').join(',');
      servicios = await queryDB(`SELECT * FROM servicios WHERE vehiculo_id IN (${placeholders}) ORDER BY fecha DESC, id DESC`, vehiculoIds);
    }
    const vehiculosConServicios = vehiculos.map(v => ({
      ...v,
      servicios: servicios.filter(s => Number(s.vehiculo_id) === Number(v.id))
    }));
    res.json({ ...cliente, vehiculos: vehiculosConServicios });
  } catch (err) {
    console.error('Error en expediente:', err.message);
    res.status(500).json({ error: 'Error al cargar el expediente del cliente.' });
  }
});

app.post('/api/clientes', verificarToken, async (req, res) => {
  const nombre = String(req.body.nombre || '').trim();
  const telefono = String(req.body.telefono || '').trim();
  const email = String(req.body.email || '').trim();
  const notas = String(req.body.notas || '').trim();

  if (!nombre || !telefono) {
    return res.status(400).json({ error: 'El nombre y el teléfono son obligatorios.' });
  }

  try {
    const rows = await queryDB('INSERT INTO clientes (nombre, telefono, email, notas) VALUES ($1, $2, $3, $4)', [nombre, telefono, email, notas]);
    res.json({ id: rows[0]?.id, message: 'Cliente registrado.' });
  } catch (err) {
    console.error('Error creando cliente:', err.message);
    if (err.message.toLowerCase().includes('unique')) {
      return res.status(400).json({ error: 'Ese número de teléfono ya está registrado.' });
    }
    res.status(500).json({ error: 'Error al registrar el cliente.' });
  }
});

app.put('/api/clientes/:id', verificarToken, async (req, res) => {
  const clienteId = parseInt(req.params.id, 10);
  const nombre = String(req.body.nombre || '').trim();
  const telefono = String(req.body.telefono || '').trim();
  const email = String(req.body.email || '').trim();
  const notas = String(req.body.notas || '').trim();

  if (isNaN(clienteId) || !nombre || !telefono) {
    return res.status(400).json({ error: 'Datos del cliente incompletos o inválidos.' });
  }

  try {
    await queryDB('UPDATE clientes SET nombre = $1, telefono = $2, email = $3, notas = $4 WHERE id = $5', [nombre, telefono, email, notas, clienteId]);
    res.json({ message: 'Cliente actualizado.' });
  } catch (err) {
    console.error('Error actualizando cliente:', err.message);
    if (err.message.toLowerCase().includes('unique')) {
      return res.status(400).json({ error: 'Ese número de teléfono ya pertenece a otro cliente.' });
    }
    res.status(500).json({ error: 'Error al actualizar el cliente.' });
  }
});

// --- RUTAS DE VEHÍCULOS ---
app.post('/api/vehiculos', verificarToken, async (req, res) => {
  const cliente_id = parseInt(req.body.cliente_id, 10);
  const marca = String(req.body.marca || '').trim();
  const modelo = String(req.body.modelo || '').trim();
  const anio = parseInt(req.body.anio, 10);
  const placas = String(req.body.placas || '').trim().toUpperCase();
  const kilometraje = Math.max(0, parseInt(req.body.kilometraje, 10) || 0);

  if (isNaN(cliente_id) || !marca || !modelo || isNaN(anio) || !placas) {
    return res.status(400).json({ error: 'Todos los campos marcados con * son obligatorios.' });
  }

  try {
    const rows = await queryDB('INSERT INTO vehiculos (cliente_id, marca, modelo, anio, placas, kilometraje) VALUES ($1, $2, $3, $4, $5, $6)', [cliente_id, marca, modelo, anio, placas, kilometraje]);
    res.json({ id: rows[0]?.id, message: 'Vehículo registrado.' });
  } catch (err) {
    console.error('Error registrando vehículo:', err.message);
    if (err.message.toLowerCase().includes('unique')) {
      return res.status(400).json({ error: 'Esas placas ya están registradas en el sistema.' });
    }
    res.status(500).json({ error: 'Error al registrar el vehículo.' });
  }
});

app.put('/api/vehiculos/:id', verificarToken, async (req, res) => {
  const vehId = parseInt(req.params.id, 10);
  const marca = String(req.body.marca || '').trim();
  const modelo = String(req.body.modelo || '').trim();
  const anio = parseInt(req.body.anio, 10);
  const placas = String(req.body.placas || '').trim().toUpperCase();
  const kilometraje = Math.max(0, parseInt(req.body.kilometraje, 10) || 0);

  if (isNaN(vehId) || !marca || !modelo || isNaN(anio) || !placas) {
    return res.status(400).json({ error: 'Datos del vehículo inválidos.' });
  }

  try {
    await queryDB('UPDATE vehiculos SET marca = $1, modelo = $2, anio = $3, placas = $4, kilometraje = $5 WHERE id = $6', [marca, modelo, anio, placas, kilometraje, vehId]);
    res.json({ message: 'Vehículo actualizado.' });
  } catch (err) {
    console.error('Error actualizando vehículo:', err.message);
    if (err.message.toLowerCase().includes('unique')) {
      return res.status(400).json({ error: 'Esas placas ya están registradas en otro vehículo.' });
    }
    res.status(500).json({ error: 'Error al actualizar el vehículo.' });
  }
});

// --- RUTAS DE SUBIDA Y GESTIÓN DE EVIDENCIAS FOTOGRÁFICAS ---
app.post('/api/evidencias/upload', verificarToken, (req, res) => {
  if (!uploadMiddleware) {
    return res.status(500).json({ error: 'Módulo de subida (multer) no instalado. Ejecuta npm install.' });
  }

  uploadMiddleware.single('imagen')(req, res, async (err) => {
    if (err) {
      return res.status(400).json({ error: err.message || 'Error al procesar la imagen.' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'No se recibió ninguna imagen.' });
    }

    const tipo = String(req.body.tipo || 'Recepción').trim().slice(0, 40);
    const descripcion = String(req.body.descripcion || '').trim().slice(0, 150);

    try {
      if (cloudinaryConfigurado) {
        const resultado = await new Promise((resolve, reject) => {
          const stream = cloudinary.uploader.upload_stream(
            {
              folder: 'tutallermecanicomx/evidencias',
              resource_type: 'image',
              transformation: [{ width: 1280, crop: 'limit', quality: 'auto:good' }]
            },
            (cloudErr, cloudRes) => {
              if (cloudErr) reject(cloudErr);
              else resolve(cloudRes);
            }
          );
          stream.end(req.file.buffer);
        });

        return res.json({
          url: resultado.secure_url,
          public_id: resultado.public_id,
          tipo,
          descripcion,
          fecha: obtenerFechaLocalISO(),
          almacenamiento: 'cloudinary'
        });
      }

      if (req.file.size > 450 * 1024) {
        return res.status(400).json({
          error: 'La imagen es demasiado grande para el modo temporal. Configura Cloudinary en Render para subir fotos sin límite de peso.'
        });
      }

      const dataUrl = `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`;
      return res.json({
        url: dataUrl,
        public_id: null,
        tipo,
        descripcion,
        fecha: obtenerFechaLocalISO(),
        almacenamiento: 'temporal'
      });
    } catch (uploadErr) {
      console.error('Error subiendo evidencia:', uploadErr.message);
      res.status(500).json({ error: 'No se pudo subir la fotografía al servidor.' });
    }
  });
});

app.post('/api/evidencias/eliminar', verificarToken, async (req, res) => {
  const publicId = String(req.body.public_id || '').trim();
  if (!publicId) {
    return res.json({ message: 'Eliminación local lista.' });
  }
  if (!esPublicIdEvidenciaValido(publicId)) {
    return res.status(400).json({ error: 'ID de evidencia no permitido.' });
  }
  if (!cloudinaryConfigurado) {
    return res.json({ message: 'Eliminación local lista.' });
  }
  try {
    await cloudinary.uploader.destroy(publicId);
    res.json({ message: 'Imagen eliminada de la nube.' });
  } catch (err) {
    console.error('Aviso eliminando imagen en Cloudinary:', err.message);
    res.json({ message: 'No se pudo borrar en nube, pero se desvinculará de la orden.' });
  }
});

// --- RUTAS DE ADMINISTRACIÓN DE INVENTARIO ---
app.get('/api/inventario', verificarToken, async (req, res) => {
  try {
    const rows = await queryDB(
      'SELECT id, codigo, nombre, categoria, precio, cantidad, stock_minimo, fecha_actualizacion FROM inventario ORDER BY nombre ASC, id DESC'
    );
    res.json(rows.map(r => ({
      ...r,
      precio: Number(r.precio) || 0,
      cantidad: Number(r.cantidad) || 0,
      stock_minimo: Number(r.stock_minimo) || 0
    })));
  } catch (err) {
    console.error('Error en GET /api/inventario:', err.message);
    res.status(500).json({ error: 'Error al consultar el inventario.' });
  }
});

app.post('/api/inventario', verificarToken, async (req, res) => {
  const codigo = String(req.body.codigo || '').trim().toUpperCase().slice(0, 60);
  const nombre = String(req.body.nombre || '').trim().slice(0, 180);
  const categoria = String(req.body.categoria || 'General').trim().slice(0, 80) || 'General';
  const precio = Math.max(0, Number((parseFloat(req.body.precio) || 0).toFixed(2)));
  const cantidad = Math.max(0, parseInt(req.body.cantidad, 10) || 0);
  const stock_minimo = Math.max(0, parseInt(req.body.stock_minimo, 10) || 3);

  if (!nombre) {
    return res.status(400).json({ error: 'El nombre del producto es obligatorio.' });
  }

  try {
    if (codigo) {
      const dup = await queryDB('SELECT id FROM inventario WHERE LOWER(codigo) = LOWER($1) LIMIT 1', [codigo]);
      if (dup.length > 0) {
        return res.status(400).json({ error: `Ya existe un producto con el código "${codigo}".` });
      }
    }

    const rows = await queryDB(
      `INSERT INTO inventario (codigo, nombre, categoria, precio, cantidad, stock_minimo)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [codigo, nombre, categoria, precio, cantidad, stock_minimo]
    );
    res.json({ id: rows[0]?.id, message: 'Producto agregado al inventario.' });
  } catch (err) {
    console.error('Error en POST /api/inventario:', err.message);
    res.status(500).json({ error: 'Error al guardar el producto en inventario.' });
  }
});

app.put('/api/inventario/:id', verificarToken, async (req, res) => {
  const prodId = parseInt(req.params.id, 10);
  const codigo = String(req.body.codigo || '').trim().toUpperCase().slice(0, 60);
  const nombre = String(req.body.nombre || '').trim().slice(0, 180);
  const categoria = String(req.body.categoria || 'General').trim().slice(0, 80) || 'General';
  const precio = Math.max(0, Number((parseFloat(req.body.precio) || 0).toFixed(2)));
  const cantidad = Math.max(0, parseInt(req.body.cantidad, 10) || 0);
  const stock_minimo = Math.max(0, parseInt(req.body.stock_minimo, 10) || 3);

  if (isNaN(prodId) || !nombre) {
    return res.status(400).json({ error: 'Datos del producto inválidos.' });
  }

  try {
    const existe = await queryDB('SELECT id FROM inventario WHERE id = $1', [prodId]);
    if (existe.length === 0) {
      return res.status(404).json({ error: 'Producto no encontrado.' });
    }
    if (codigo) {
      const dup = await queryDB('SELECT id FROM inventario WHERE LOWER(codigo) = LOWER($1) AND id != $2 LIMIT 1', [codigo, prodId]);
      if (dup.length > 0) {
        return res.status(400).json({ error: `El código "${codigo}" ya pertenece a otro producto.` });
      }
    }

    await queryDB(
      `UPDATE inventario
       SET codigo = $1, nombre = $2, categoria = $3, precio = $4, cantidad = $5,
           stock_minimo = $6, fecha_actualizacion = CURRENT_TIMESTAMP
       WHERE id = $7`,
      [codigo, nombre, categoria, precio, cantidad, stock_minimo, prodId]
    );
    res.json({ message: 'Producto actualizado correctamente.' });
  } catch (err) {
    console.error('Error en PUT /api/inventario/:id:', err.message);
    res.status(500).json({ error: 'Error al actualizar el producto.' });
  }
});

app.delete('/api/inventario/:id', verificarToken, async (req, res) => {
  const prodId = parseInt(req.params.id, 10);
  if (isNaN(prodId)) {
    return res.status(400).json({ error: 'ID de producto inválido.' });
  }

  try {
    const existe = await queryDB('SELECT id FROM inventario WHERE id = $1', [prodId]);
    if (existe.length === 0) {
      return res.status(404).json({ error: 'Producto no encontrado.' });
    }
    await queryDB('DELETE FROM inventario WHERE id = $1', [prodId]);
    res.json({ message: 'Producto eliminado del inventario.' });
  } catch (err) {
    console.error('Error en DELETE /api/inventario/:id:', err.message);
    res.status(500).json({ error: 'Error al eliminar el producto.' });
  }
});

// --- RUTAS DE ÓRDENES DE SERVICIO Y COTIZACIONES ---
app.post('/api/servicios', verificarToken, async (req, res) => {
  const vehiculo_id = parseInt(req.body.vehiculo_id, 10);
  const fecha = String(req.body.fecha || obtenerFechaLocalISO()).trim();
  const diagnostico = String(req.body.diagnostico || '').trim();
  const trabajo_realizado = String(req.body.trabajo_realizado || '').trim();
  const costo_piezas = Math.max(0, parseFloat(req.body.costo_piezas) || 0);
  const costo_mano_obra = Math.max(0, parseFloat(req.body.costo_mano_obra) || 0);
  const estado = ESTADOS_VALIDOS.includes(req.body.estado) ? req.body.estado : 'En Proceso';
  const refacciones = sanitizarRefacciones(req.body.refacciones, 100);
  const evidencias = sanitizarEvidencias(req.body.evidencias, 20);
  const kilometraje_ingreso = Math.max(0, parseInt(req.body.kilometraje_ingreso, 10) || 0);
  const mecanico_asignado = String(req.body.mecanico_asignado || '').trim().slice(0, 120);
  const creado_por = (req.usuario && req.usuario.username) ? req.usuario.username : 'usuario';

  const proximo_servicio_fecha = String(req.body.proximo_servicio_fecha || '').trim();
  const proximo_servicio_km = Math.max(0, parseInt(req.body.proximo_servicio_km, 10) || 0);
  const proximo_motivo = String(req.body.proximo_motivo || '').trim();

  if (isNaN(vehiculo_id)) {
    return res.status(400).json({ error: 'No se identificó el vehículo para esta orden.' });
  }
  if (!diagnostico) {
    return res.status(400).json({ error: 'El motivo de ingreso / falla es obligatorio.' });
  }

  const debeDescontar = ESTADOS_DESCUENTAN_STOCK.has(estado);
  const mapaAnterior = new Map();
  const mapaNuevo = debeDescontar ? extraerMapaCantidadesInventario(refacciones) : new Map();
  let stockModificado = false;

  try {
    if (mapaNuevo.size > 0) {
      await ajustarStockInventario(mapaAnterior, mapaNuevo);
      stockModificado = true;
    }

    const stock_descontado = debeDescontar ? 1 : 0;
    const rows = await queryDB(
      `INSERT INTO servicios (vehiculo_id, fecha, diagnostico, trabajo_realizado, costo_piezas, costo_mano_obra, estado, refacciones, creado_por, proximo_servicio_fecha, proximo_servicio_km, proximo_motivo, aviso_enviado, kilometraje_ingreso, evidencias, mecanico_asignado, stock_descontado)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 0, $13, $14, $15, $16)`,
      [vehiculo_id, fecha, diagnostico, trabajo_realizado, costo_piezas, costo_mano_obra, estado, refacciones, creado_por, proximo_servicio_fecha, proximo_servicio_km, proximo_motivo, kilometraje_ingreso, evidencias, mecanico_asignado, stock_descontado]
    );

    await actualizarKilometrajeVehiculoSiMayor(vehiculo_id, kilometraje_ingreso);

    res.json({ id: rows[0]?.id, message: 'Orden registrada.' });
  } catch (err) {
    if (stockModificado) {
      await ajustarStockInventario(mapaNuevo, mapaAnterior).catch(() => {});
    }
    if (err.statusCode === 400) {
      return res.status(400).json({ error: err.message });
    }
    console.error('Error registrando orden:', err.message);
    res.status(500).json({ error: `Error al guardar la orden (${err.code || 'DB'}).` });
  }
});

app.put('/api/servicios/:id', verificarToken, async (req, res) => {
  const srvId = parseInt(req.params.id, 10);
  const vehiculo_id = parseInt(req.body.vehiculo_id, 10);
  const fecha = String(req.body.fecha || obtenerFechaLocalISO()).trim();
  const diagnostico = String(req.body.diagnostico || '').trim();
  const trabajo_realizado = String(req.body.trabajo_realizado || '').trim();
  const costo_piezas = Math.max(0, parseFloat(req.body.costo_piezas) || 0);
  const costo_mano_obra = Math.max(0, parseFloat(req.body.costo_mano_obra) || 0);
  const estado = ESTADOS_VALIDOS.includes(req.body.estado) ? req.body.estado : 'En Proceso';
  const refacciones = sanitizarRefacciones(req.body.refacciones, 100);
  const evidencias = sanitizarEvidencias(req.body.evidencias, 20);
  const kilometraje_ingreso = Math.max(0, parseInt(req.body.kilometraje_ingreso, 10) || 0);
  const mecanico_asignado = String(req.body.mecanico_asignado || '').trim().slice(0, 120);
  const editado_por = (req.usuario && req.usuario.username) ? req.usuario.username : 'usuario';

  const proximo_servicio_fecha = String(req.body.proximo_servicio_fecha || '').trim();
  const proximo_servicio_km = Math.max(0, parseInt(req.body.proximo_servicio_km, 10) || 0);
  const proximo_motivo = String(req.body.proximo_motivo || '').trim();

  if (isNaN(srvId)) {
    return res.status(400).json({ error: 'ID de orden inválido.' });
  }
  if (!diagnostico) {
    return res.status(400).json({ error: 'El motivo de ingreso / falla es obligatorio.' });
  }

  let stockModificado = false;
  let mapaAnterior = new Map();
  let mapaNuevo = new Map();

  try {
    const existentes = await queryDB('SELECT id, estado, refacciones, stock_descontado FROM servicios WHERE id = $1', [srvId]);
    if (existentes.length === 0) {
      return res.status(404).json({ error: 'Orden de servicio no encontrada.' });
    }
    const ordenActual = existentes[0];
    const anteriorDescontado = Number(ordenActual.stock_descontado) === 1;
    const nuevoDescontado = ESTADOS_DESCUENTAN_STOCK.has(estado);

    mapaAnterior = anteriorDescontado ? extraerMapaCantidadesInventario(ordenActual.refacciones) : new Map();
    mapaNuevo = nuevoDescontado ? extraerMapaCantidadesInventario(refacciones) : new Map();

    await ajustarStockInventario(mapaAnterior, mapaNuevo);
    stockModificado = true;

    await queryDB(
      `UPDATE servicios
       SET fecha = $1, diagnostico = $2, trabajo_realizado = $3, costo_piezas = $4, costo_mano_obra = $5,
           estado = $6, refacciones = $7, editado_por = $8, proximo_servicio_fecha = $9,
           proximo_servicio_km = $10, proximo_motivo = $11, kilometraje_ingreso = $12,
           evidencias = $13, mecanico_asignado = $14, stock_descontado = $15
       WHERE id = $16`,
      [fecha, diagnostico, trabajo_realizado, costo_piezas, costo_mano_obra, estado, refacciones, editado_por, proximo_servicio_fecha, proximo_servicio_km, proximo_motivo, kilometraje_ingreso, evidencias, mecanico_asignado, nuevoDescontado ? 1 : 0, srvId]
    );

    if (!isNaN(vehiculo_id)) {
      await actualizarKilometrajeVehiculoSiMayor(vehiculo_id, kilometraje_ingreso);
    }

    res.json({ message: 'Servicio actualizado.' });
  } catch (err) {
    if (stockModificado) {
      await ajustarStockInventario(mapaNuevo, mapaAnterior).catch(() => {});
    }
    if (err.statusCode === 400) {
      return res.status(400).json({ error: err.message });
    }
    console.error('Error actualizando orden:', err.message);
    res.status(500).json({ error: `Error al actualizar la orden (${err.code || 'DB'}).` });
  }
});

// Cambio rápido de estado (ej. aprobar Cotización -> En Proceso con descuento automático de stock)
app.put('/api/servicios/:id/estado', verificarToken, async (req, res) => {
  const srvId = parseInt(req.params.id, 10);
  const estado = String(req.body.estado || '').trim();
  const editado_por = (req.usuario && req.usuario.username) ? req.usuario.username : 'usuario';

  if (isNaN(srvId) || !ESTADOS_VALIDOS.includes(estado)) {
    return res.status(400).json({ error: 'ID de orden o estado inválido.' });
  }

  let stockModificado = false;
  let mapaAnterior = new Map();
  let mapaNuevo = new Map();

  try {
    const existentes = await queryDB('SELECT id, estado, refacciones, stock_descontado FROM servicios WHERE id = $1', [srvId]);
    if (existentes.length === 0) {
      return res.status(404).json({ error: 'Orden de servicio no encontrada.' });
    }
    const ordenActual = existentes[0];
    const anteriorDescontado = Number(ordenActual.stock_descontado) === 1;
    const nuevoDescontado = ESTADOS_DESCUENTAN_STOCK.has(estado);

    if (anteriorDescontado !== nuevoDescontado) {
      mapaAnterior = anteriorDescontado ? extraerMapaCantidadesInventario(ordenActual.refacciones) : new Map();
      mapaNuevo = nuevoDescontado ? extraerMapaCantidadesInventario(ordenActual.refacciones) : new Map();
      await ajustarStockInventario(mapaAnterior, mapaNuevo);
      stockModificado = true;
    }

    await queryDB(
      'UPDATE servicios SET estado = $1, editado_por = $2, stock_descontado = $3 WHERE id = $4',
      [estado, editado_por, nuevoDescontado ? 1 : 0, srvId]
    );
    res.json({
      message: `Estado actualizado a ${estado}.`,
      stock_descontado: nuevoDescontado ? 1 : 0
    });
  } catch (err) {
    if (stockModificado) {
      await ajustarStockInventario(mapaNuevo, mapaAnterior).catch(() => {});
    }
    if (err.statusCode === 400) {
      return res.status(400).json({ error: err.message });
    }
    console.error('Error cambiando estado rápido:', err.message);
    res.status(500).json({ error: 'Error al cambiar el estado de la orden.' });
  }
});

// --- RUTAS DE ALERTAS DE MANTENIMIENTO ---
app.get('/api/alertas/mantenimiento', verificarToken, async (req, res) => {
  const DIAS_ANTICIPACION = 15;
  const fechaLimite = sumarDiasAFechaLocalISO(DIAS_ANTICIPACION);

  try {
    const rows = await queryDB(
      `SELECT s.id AS servicio_id, s.fecha AS ultimo_servicio_fecha, s.diagnostico,
              s.proximo_servicio_fecha, s.proximo_servicio_km, s.proximo_motivo, s.aviso_enviado,
              v.id AS vehiculo_id, v.marca, v.modelo, v.anio, v.placas, v.kilometraje,
              c.id AS cliente_id, c.nombre AS cliente_nombre, c.telefono AS cliente_telefono
       FROM servicios s
       JOIN vehiculos v ON s.vehiculo_id = v.id
       JOIN clientes c ON v.cliente_id = c.id
       WHERE s.proximo_servicio_fecha IS NOT NULL
         AND s.proximo_servicio_fecha != ''
         AND s.proximo_servicio_fecha <= $1
       ORDER BY s.aviso_enviado ASC, s.proximo_servicio_fecha ASC`,
      [fechaLimite]
    );
    res.json(rows);
  } catch (err) {
    console.error('Error obteniendo alertas:', err.message);
    res.status(500).json({ error: 'Error al consultar las alertas de mantenimiento.' });
  }
});

app.put('/api/servicios/:id/aviso-enviado', verificarToken, async (req, res) => {
  const srvId = parseInt(req.params.id, 10);
  const enviado = req.body.enviado ? 1 : 0;
  if (isNaN(srvId)) return res.status(400).json({ error: 'ID de servicio inválido.' });

  try {
    await queryDB('UPDATE servicios SET aviso_enviado = $1 WHERE id = $2', [enviado, srvId]);
    res.json({ message: 'Estado de recordatorio actualizado.' });
  } catch (err) {
    console.error('Error marcando aviso:', err.message);
    res.status(500).json({ error: 'Error al actualizar el estado del aviso.' });
  }
});

// --- RUTA DE TABLERO VISUAL DE PATIO (CONTEOS EN VIVO + ÓRDENES ACTIVAS SIN FOTOS BASE64) ---
app.get('/api/servicios/patio/tablero', verificarToken, async (req, res) => {
  try {
    const [resumenRows, activosRows] = await Promise.all([
      queryDB(
        `SELECT s.estado,
                COUNT(*) AS cantidad,
                COALESCE(SUM(COALESCE(s.costo_piezas, 0) + COALESCE(s.costo_mano_obra, 0)), 0) AS total
         FROM servicios s
         JOIN vehiculos v ON s.vehiculo_id = v.id
         JOIN clientes c ON v.cliente_id = c.id
         GROUP BY s.estado`
      ),
      queryDB(
        `SELECT s.id AS servicio_id, s.fecha, s.diagnostico, s.trabajo_realizado, s.costo_piezas, s.costo_mano_obra,
                s.estado, s.refacciones, s.creado_por, s.editado_por, s.kilometraje_ingreso, s.evidencias, s.mecanico_asignado,
                v.id AS vehiculo_id, v.marca, v.modelo, v.anio, v.placas, v.kilometraje,
                c.id AS cliente_id, c.nombre AS cliente_nombre, c.telefono AS cliente_telefono
         FROM servicios s
         JOIN vehiculos v ON s.vehiculo_id = v.id
         JOIN clientes c ON v.cliente_id = c.id
         WHERE s.estado IN ('Cotización', 'En Proceso', 'Completado')
         ORDER BY s.fecha DESC, s.id DESC`
      )
    ]);

    const conteos = {};
    const montos = {};
    ESTADOS_VALIDOS.forEach(est => {
      conteos[est] = 0;
      montos[est] = 0;
    });

    resumenRows.forEach(row => {
      const est = row.estado;
      if (ESTADOS_VALIDOS.includes(est)) {
        conteos[est] = Number(row.cantidad) || 0;
        montos[est] = Number((Number(row.total) || 0).toFixed(2));
      }
    });

    const activos = activosRows.map(row => {
      let evidencias_count = 0;
      try {
        const parsed = typeof row.evidencias === 'string' ? JSON.parse(row.evidencias) : row.evidencias;
        if (Array.isArray(parsed)) evidencias_count = parsed.length;
      } catch (e) {}
      const { evidencias, ...resto } = row;
      return { ...resto, evidencias_count };
    });

    res.json({ conteos, montos, activos });
  } catch (err) {
    console.error('Error cargando tablero de patio:', err.message);
    res.status(500).json({ error: 'Error al consultar el tablero de patio.' });
  }
});

// --- RUTA DE CONTROL DE PATIO Y ÓRDENES (FECHA MÁS RECIENTE ARRIBA, CON PAGINACIÓN OPCIONAL) ---
app.get('/api/servicios/estado/:estado', verificarToken, async (req, res) => {
  if (!ESTADOS_VALIDOS.includes(req.params.estado)) {
    return res.status(400).json({ error: 'Estado de servicio no válido.' });
  }

  const usarPaginacion = req.query.page !== undefined || req.query.limit !== undefined;
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
  const offset = (page - 1) * limit;

  const baseSelect = `SELECT s.id AS servicio_id, s.fecha, s.diagnostico, s.trabajo_realizado, s.costo_piezas, s.costo_mano_obra,
              s.estado, s.refacciones, s.creado_por, s.editado_por, s.kilometraje_ingreso, s.evidencias, s.mecanico_asignado,
              v.id AS vehiculo_id, v.marca, v.modelo, v.anio, v.placas, v.kilometraje,
              c.id AS cliente_id, c.nombre AS cliente_nombre, c.telefono AS cliente_telefono
       FROM servicios s
       JOIN vehiculos v ON s.vehiculo_id = v.id
       JOIN clientes c ON v.cliente_id = c.id
       WHERE s.estado = $1
       ORDER BY s.fecha DESC, s.id DESC`;

  const mapearFilas = (rows) => rows.map(row => {
    let evidencias_count = 0;
    try {
      const parsed = typeof row.evidencias === 'string' ? JSON.parse(row.evidencias) : row.evidencias;
      if (Array.isArray(parsed)) evidencias_count = parsed.length;
    } catch (e) {}
    const { evidencias, ...resto } = row;
    return { ...resto, evidencias_count };
  });

  try {
    if (usarPaginacion) {
      const [countRows, rows] = await Promise.all([
        queryDB(
          `SELECT COUNT(*) AS total
           FROM servicios s
           JOIN vehiculos v ON s.vehiculo_id = v.id
           JOIN clientes c ON v.cliente_id = c.id
           WHERE s.estado = $1`,
          [req.params.estado]
        ),
        queryDB(`${baseSelect} LIMIT $2 OFFSET $3`, [req.params.estado, limit, offset])
      ]);

      const total = Number(countRows[0]?.total || 0);
      const total_pages = Math.max(1, Math.ceil(total / limit));

      return res.json({
        items: mapearFilas(rows),
        paginacion: { page, limit, total, total_pages }
      });
    }

    const rows = await queryDB(baseSelect, [req.params.estado]);
    res.json(mapearFilas(rows));
  } catch (err) {
    console.error('Error filtrando por estado:', err.message);
    res.status(500).json({ error: 'Error al consultar órdenes por estado.' });
  }
});

// --- RUTA DE REPORTES FINANCIEROS Y ESTADÍSTICAS (SOLO ADMIN) ---
app.get('/api/reportes/financiero', verificarToken, verificarAdmin, async (req, res) => {
  const desde = String(req.query.desde || '').trim();
  const hasta = String(req.query.hasta || '').trim();
  const estado = String(req.query.estado || 'todos').trim();
  const mecanicoFiltro = String(req.query.mecanico || 'todos').trim();

  const condiciones = [];
  const params = [];

  if (desde) {
    params.push(desde);
    condiciones.push(`s.fecha >= $${params.length}`);
  }
  if (hasta) {
    params.push(hasta);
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

  const whereSQL = condiciones.length > 0 ? `WHERE ${condiciones.join(' AND ')}` : '';

  try {
    const ordenes = await queryDB(
      `SELECT s.id AS servicio_id, s.fecha, s.diagnostico, s.trabajo_realizado, s.costo_piezas, s.costo_mano_obra,
              s.estado, s.refacciones, s.creado_por, s.editado_por, s.kilometraje_ingreso, s.mecanico_asignado,
              v.id AS vehiculo_id, v.marca, v.modelo, v.anio, v.placas,
              c.id AS cliente_id, c.nombre AS cliente_nombre, c.telefono AS cliente_telefono
       FROM servicios s
       JOIN vehiculos v ON s.vehiculo_id = v.id
       JOIN clientes c ON v.cliente_id = c.id
       ${whereSQL}
       ORDER BY s.fecha DESC, s.id DESC`,
      params
    );

    let totalIngresos = 0;
    let totalPiezas = 0;
    let totalManoObra = 0;
    let totalOrdenesReales = 0;
    let cotizacionesCantidad = 0;
    let cotizacionesMonto = 0;

    const porEstadoMap = {};
    ESTADOS_VALIDOS.forEach(est => {
      porEstadoMap[est] = { estado: est, cantidad: 0, piezas: 0, mano_obra: 0, total: 0 };
    });

    const porUsuarioMap = {};
    const porMecanicoMap = {};
    const topRefaccionesMap = {};
    const seriesCrudas = [];

    ordenes.forEach(o => {
      const piezas = Number(o.costo_piezas) || 0;
      const obra = Number(o.costo_mano_obra) || 0;
      const total = piezas + obra;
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
        totalIngresos += total;

        const fechaStr = String(o.fecha || '').trim().slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(fechaStr)) {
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

        const mecanico = String(o.mecanico_asignado || '').trim() || 'Sin asignar';
        if (!porMecanicoMap[mecanico]) {
          porMecanicoMap[mecanico] = { mecanico, ordenes: 0, piezas: 0, mano_obra: 0, total: 0 };
        }
        porMecanicoMap[mecanico].ordenes += 1;
        porMecanicoMap[mecanico].piezas += piezas;
        porMecanicoMap[mecanico].mano_obra += obra;
        porMecanicoMap[mecanico].total += total;

        try {
          const refs = typeof o.refacciones === 'string' ? JSON.parse(o.refacciones) : (Array.isArray(o.refacciones) ? o.refacciones : []);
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

    // Construir serie de tendencia temporal (por día o por mes según amplitud del periodo)
    const MESES_CORTOS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
    const fechasOrdenadas = seriesCrudas.map(s => s.fecha).sort();
    const diasUnicos = new Set(fechasOrdenadas).size;
    let spanDias = 0;
    if (fechasOrdenadas.length >= 2) {
      const fMin = new Date(fechasOrdenadas[0] + 'T00:00:00Z');
      const fMax = new Date(fechasOrdenadas[fechasOrdenadas.length - 1] + 'T00:00:00Z');
      spanDias = Math.round((fMax - fMin) / (1000 * 60 * 60 * 24));
    }
    const granularidad = (spanDias <= 45 && diasUnicos <= 31) ? 'dia' : 'mes';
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

    res.json({
      filtros: { desde, hasta, estado, mecanico: mecanicoFiltro },
      resumen: {
        total_ingresos: Number(totalIngresos.toFixed(2)),
        total_piezas: Number(totalPiezas.toFixed(2)),
        total_mano_obra: Number(totalManoObra.toFixed(2)),
        total_ordenes: totalOrdenesReales,
        ticket_promedio: Number(ticketPromedio.toFixed(2)),
        cotizaciones_cantidad: cotizacionesCantidad,
        cotizaciones_monto: Number(cotizacionesMonto.toFixed(2))
      },
      tendencia: {
        granularidad,
        puntos: tendenciaPuntos
      },
      por_estado: Object.values(porEstadoMap),
      por_usuario: Object.values(porUsuarioMap).sort((a, b) => b.total - a.total),
      por_mecanico: Object.values(porMecanicoMap).sort((a, b) => b.total - a.total),
      top_refacciones: Object.values(topRefaccionesMap).sort((a, b) => b.total - a.total).slice(0, 15),
      ordenes: ordenes.map(o => ({
        servicio_id: o.servicio_id,
        fecha: o.fecha,
        estado: o.estado,
        cliente_id: o.cliente_id,
        cliente_nombre: o.cliente_nombre,
        cliente_telefono: o.cliente_telefono,
        vehiculo_id: o.vehiculo_id,
        vehiculo: `${o.marca} ${o.modelo} (${o.anio})`,
        placas: o.placas,
        diagnostico: o.diagnostico,
        mecanico_asignado: o.mecanico_asignado || 'Sin asignar',
        costo_piezas: Number(o.costo_piezas) || 0,
        costo_mano_obra: Number(o.costo_mano_obra) || 0,
        total: Number(((Number(o.costo_piezas) || 0) + (Number(o.costo_mano_obra) || 0)).toFixed(2)),
        creado_por: o.creado_por || 'Sistema'
      }))
    });
  } catch (err) {
    console.error('Error generando reporte financiero:', err.message);
    res.status(500).json({ error: 'Error al generar el reporte financiero.' });
  }
});

inicializarBaseDatos()
  .then(() => {
    app.listen(PORT, () => console.log(`Servidor seguro activo en puerto ${PORT}`));
  })
  .catch((err) => {
    console.error('Error fatal al inicializar la base de datos:', err);
    process.exit(1);
  });