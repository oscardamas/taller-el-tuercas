const express = require('express');
const path = require('path');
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
const SECRET_KEY = process.env.SECRET_KEY || 'tuercas_secreto_super_seguro_2026';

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
  console.log('Cloudinary: Conectado correctamente para almacenamiento de evidencias.');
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

const ESTADOS_VALIDOS = ['Cotización', 'Pendiente', 'En Proceso', 'Completado', 'Entregado'];

// Confiar en el proxy inverso de Render para identificar correctamente las IPs
app.set('trust proxy', 1);

if (helmet) {
  app.use(helmet({ contentSecurityPolicy: false }));
}

// Límite ampliado de forma segura para soportar órdenes detalladas y respaldo temporal de miniaturas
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

if (usePostgres) {
  const { Pool } = require('pg');
  const pool = new Pool({
    connectionString: rawDbUrl,
    ssl: { rejectUnauthorized: false }
  });

  (async () => {
    const comandosInit = [
      `CREATE TABLE IF NOT EXISTS clientes (id SERIAL PRIMARY KEY, nombre VARCHAR(255) NOT NULL, telefono VARCHAR(50) NOT NULL UNIQUE, email VARCHAR(255), notas TEXT, fecha_registro TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
      `CREATE TABLE IF NOT EXISTS vehiculos (id SERIAL PRIMARY KEY, cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE, marca VARCHAR(100) NOT NULL, modelo VARCHAR(100) NOT NULL, anio INTEGER NOT NULL, placas VARCHAR(50) NOT NULL UNIQUE, kilometraje INTEGER DEFAULT 0)`,
      `CREATE TABLE IF NOT EXISTS servicios (id SERIAL PRIMARY KEY, vehiculo_id INTEGER NOT NULL REFERENCES vehiculos(id) ON DELETE CASCADE, fecha VARCHAR(50) NOT NULL, diagnostico TEXT NOT NULL, trabajo_realizado TEXT, costo_piezas NUMERIC(10,2) DEFAULT 0, costo_mano_obra NUMERIC(10,2) DEFAULT 0, estado VARCHAR(50) DEFAULT 'Pendiente', refacciones TEXT, creado_por VARCHAR(100), editado_por VARCHAR(100), proximo_servicio_fecha VARCHAR(50), proximo_servicio_km INTEGER DEFAULT 0, proximo_motivo TEXT, aviso_enviado INTEGER DEFAULT 0, kilometraje_ingreso INTEGER DEFAULT 0, evidencias TEXT DEFAULT '[]')`,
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
      `CREATE TABLE IF NOT EXISTS usuarios (id SERIAL PRIMARY KEY, username VARCHAR(50) NOT NULL UNIQUE, password VARCHAR(255) NOT NULL, rol VARCHAR(20) DEFAULT 'empleado')`,
      // Índices de rendimiento para alto volumen de datos y reportes
      `CREATE INDEX IF NOT EXISTS idx_clientes_nombre ON clientes(nombre)`,
      `CREATE INDEX IF NOT EXISTS idx_vehiculos_cliente ON vehiculos(cliente_id)`,
      `CREATE INDEX IF NOT EXISTS idx_vehiculos_placas ON vehiculos(placas)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_vehiculo ON servicios(vehiculo_id)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_estado ON servicios(estado)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_fecha ON servicios(fecha)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_proximo ON servicios(proximo_servicio_fecha)`
    ];

    for (const sql of comandosInit) {
      try {
        await pool.query(sql);
      } catch (err) {
        console.error('Aviso migración PostgreSQL:', err.message);
      }
    }
    console.log('PostgreSQL: Tablas, auditoría, evidencias, alertas e índices verificados.');
    await crearAdminPorDefecto();
  })();

  queryDB = async (text, params = []) => {
    let queryText = text;
    if (queryText.trim().toUpperCase().startsWith('INSERT') && !queryText.toUpperCase().includes('RETURNING')) {
      queryText += ' RETURNING id';
    }
    const res = await pool.query(queryText, params);
    return res.rows;
  };
} else {
  const sqlite3 = require('sqlite3').verbose();
  const db = new sqlite3.Database('taller.db');

  db.serialize(() => {
    db.run(`CREATE TABLE IF NOT EXISTS clientes (id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL, telefono TEXT NOT NULL UNIQUE, email TEXT, notas TEXT, fecha_registro DATETIME DEFAULT CURRENT_TIMESTAMP)`);
    db.run(`CREATE TABLE IF NOT EXISTS vehiculos (id INTEGER PRIMARY KEY AUTOINCREMENT, cliente_id INTEGER NOT NULL, marca TEXT NOT NULL, modelo TEXT NOT NULL, anio INTEGER NOT NULL, placas TEXT NOT NULL UNIQUE, kilometraje INTEGER DEFAULT 0)`);
    db.run(`CREATE TABLE IF NOT EXISTS servicios (id INTEGER PRIMARY KEY AUTOINCREMENT, vehiculo_id INTEGER NOT NULL, fecha TEXT NOT NULL, diagnostico TEXT NOT NULL, trabajo_realizado TEXT, costo_piezas REAL DEFAULT 0, costo_mano_obra REAL DEFAULT 0, estado TEXT DEFAULT 'Pendiente', refacciones TEXT, creado_por TEXT, editado_por TEXT, proximo_servicio_fecha TEXT, proximo_servicio_km INTEGER DEFAULT 0, proximo_motivo TEXT, aviso_enviado INTEGER DEFAULT 0, kilometraje_ingreso INTEGER DEFAULT 0, evidencias TEXT DEFAULT '[]')`);
    db.run(`ALTER TABLE servicios ADD COLUMN refacciones TEXT`, () => {});
    db.run(`ALTER TABLE servicios ADD COLUMN creado_por TEXT`, () => {});
    db.run(`ALTER TABLE servicios ADD COLUMN editado_por TEXT`, () => {});
    db.run(`ALTER TABLE servicios ADD COLUMN proximo_servicio_fecha TEXT`, () => {});
    db.run(`ALTER TABLE servicios ADD COLUMN proximo_servicio_km INTEGER DEFAULT 0`, () => {});
    db.run(`ALTER TABLE servicios ADD COLUMN proximo_motivo TEXT`, () => {});
    db.run(`ALTER TABLE servicios ADD COLUMN aviso_enviado INTEGER DEFAULT 0`, () => {});
    db.run(`ALTER TABLE servicios ADD COLUMN kilometraje_ingreso INTEGER DEFAULT 0`, () => {});
    db.run(`ALTER TABLE servicios ADD COLUMN evidencias TEXT DEFAULT '[]'`, () => {});
    db.run(`CREATE INDEX IF NOT EXISTS idx_clientes_nombre ON clientes(nombre)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_vehiculos_cliente ON vehiculos(cliente_id)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_vehiculos_placas ON vehiculos(placas)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_vehiculo ON servicios(vehiculo_id)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_estado ON servicios(estado)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_fecha ON servicios(fecha)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_proximo ON servicios(proximo_servicio_fecha)`);
    db.run(`CREATE TABLE IF NOT EXISTS usuarios (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL, rol TEXT DEFAULT 'empleado')`, () => {
      crearAdminPorDefecto();
    });
  });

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
}

async function crearAdminPorDefecto() {
  try {
    const users = await queryDB('SELECT id FROM usuarios LIMIT 1');
    if (users.length === 0) {
      const hash = await bcrypt.hash('admin123', 10);
      await queryDB('INSERT INTO usuarios (username, password, rol) VALUES ($1, $2, $3)', ['admin', hash, 'admin']);
      console.log('Creado usuario administrador por defecto (User: admin | Pass: admin123)');
    }
  } catch (error) {
    console.error('Error comprobando admin:', error.message);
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
    return res.status(403).json({ error: 'Acceso denegado. Inicia sesión.' });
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

// --- ESTADO DE INFRAESTRUCTURA (SOLO SESIÓN ACTIVA) ---
app.get('/api/config/estado', verificarToken, (req, res) => {
  res.json({
    baseDatos: usePostgres ? 'PostgreSQL (Nube)' : 'SQLite (Local)',
    cloudinaryActivo: cloudinaryConfigurado
  });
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
          fecha: new Date().toISOString().split('T')[0],
          almacenamiento: 'cloudinary'
        });
      }

      // Respaldo comprimido temporal si Cloudinary aún no está configurado en Render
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
        fecha: new Date().toISOString().split('T')[0],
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
  if (!publicId || !cloudinaryConfigurado) {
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

// --- RUTAS DE ÓRDENES DE SERVICIO Y COTIZACIONES ---
app.post('/api/servicios', verificarToken, async (req, res) => {
  const vehiculo_id = parseInt(req.body.vehiculo_id, 10);
  const fecha = String(req.body.fecha || new Date().toISOString().split('T')[0]).trim();
  const diagnostico = String(req.body.diagnostico || '').trim();
  const trabajo_realizado = String(req.body.trabajo_realizado || '').trim();
  const costo_piezas = Math.max(0, parseFloat(req.body.costo_piezas) || 0);
  const costo_mano_obra = Math.max(0, parseFloat(req.body.costo_mano_obra) || 0);
  const estado = ESTADOS_VALIDOS.includes(req.body.estado) ? req.body.estado : 'Pendiente';
  const refacciones = sanitizarJsonArray(req.body.refacciones, 100);
  const evidencias = sanitizarJsonArray(req.body.evidencias, 20);
  const kilometraje_ingreso = Math.max(0, parseInt(req.body.kilometraje_ingreso, 10) || 0);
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

  try {
    const rows = await queryDB(
      `INSERT INTO servicios (vehiculo_id, fecha, diagnostico, trabajo_realizado, costo_piezas, costo_mano_obra, estado, refacciones, creado_por, proximo_servicio_fecha, proximo_servicio_km, proximo_motivo, aviso_enviado, kilometraje_ingreso, evidencias)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 0, $13, $14)`,
      [vehiculo_id, fecha, diagnostico, trabajo_realizado, costo_piezas, costo_mano_obra, estado, refacciones, creado_por, proximo_servicio_fecha, proximo_servicio_km, proximo_motivo, kilometraje_ingreso, evidencias]
    );

    await actualizarKilometrajeVehiculoSiMayor(vehiculo_id, kilometraje_ingreso);

    res.json({ id: rows[0]?.id, message: 'Orden registrada.' });
  } catch (err) {
    console.error('Error registrando orden:', err.message);
    res.status(500).json({ error: `Error al guardar la orden (${err.code || 'DB'}).` });
  }
});

app.put('/api/servicios/:id', verificarToken, async (req, res) => {
  const srvId = parseInt(req.params.id, 10);
  const vehiculo_id = parseInt(req.body.vehiculo_id, 10);
  const fecha = String(req.body.fecha || new Date().toISOString().split('T')[0]).trim();
  const diagnostico = String(req.body.diagnostico || '').trim();
  const trabajo_realizado = String(req.body.trabajo_realizado || '').trim();
  const costo_piezas = Math.max(0, parseFloat(req.body.costo_piezas) || 0);
  const costo_mano_obra = Math.max(0, parseFloat(req.body.costo_mano_obra) || 0);
  const estado = ESTADOS_VALIDOS.includes(req.body.estado) ? req.body.estado : 'Pendiente';
  const refacciones = sanitizarJsonArray(req.body.refacciones, 100);
  const evidencias = sanitizarJsonArray(req.body.evidencias, 20);
  const kilometraje_ingreso = Math.max(0, parseInt(req.body.kilometraje_ingreso, 10) || 0);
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

  try {
    await queryDB(
      `UPDATE servicios
       SET fecha = $1, diagnostico = $2, trabajo_realizado = $3, costo_piezas = $4, costo_mano_obra = $5,
           estado = $6, refacciones = $7, editado_por = $8, proximo_servicio_fecha = $9,
           proximo_servicio_km = $10, proximo_motivo = $11, kilometraje_ingreso = $12, evidencias = $13
       WHERE id = $14`,
      [fecha, diagnostico, trabajo_realizado, costo_piezas, costo_mano_obra, estado, refacciones, editado_por, proximo_servicio_fecha, proximo_servicio_km, proximo_motivo, kilometraje_ingreso, evidencias, srvId]
    );

    if (!isNaN(vehiculo_id)) {
      await actualizarKilometrajeVehiculoSiMayor(vehiculo_id, kilometraje_ingreso);
    }

    res.json({ message: 'Servicio actualizado.' });
  } catch (err) {
    console.error('Error actualizando orden:', err.message);
    res.status(500).json({ error: `Error al actualizar la orden (${err.code || 'DB'}).` });
  }
});

// Cambio rápido de estado (ej. aprobar Cotización -> En Proceso)
app.put('/api/servicios/:id/estado', verificarToken, async (req, res) => {
  const srvId = parseInt(req.params.id, 10);
  const estado = String(req.body.estado || '').trim();
  const editado_por = (req.usuario && req.usuario.username) ? req.usuario.username : 'usuario';

  if (isNaN(srvId) || !ESTADOS_VALIDOS.includes(estado)) {
    return res.status(400).json({ error: 'ID de orden o estado inválido.' });
  }

  try {
    await queryDB('UPDATE servicios SET estado = $1, editado_por = $2 WHERE id = $3', [estado, editado_por, srvId]);
    res.json({ message: `Estado actualizado a ${estado}.` });
  } catch (err) {
    console.error('Error cambiando estado rápido:', err.message);
    res.status(500).json({ error: 'Error al cambiar el estado de la orden.' });
  }
});

// --- RUTAS DE ALERTAS DE MANTENIMIENTO ---
app.get('/api/alertas/mantenimiento', verificarToken, async (req, res) => {
  const DIAS_ANTICIPACION = 15;
  const fechaLimiteObj = new Date();
  fechaLimiteObj.setDate(fechaLimiteObj.getDate() + DIAS_ANTICIPACION);
  const fechaLimite = fechaLimiteObj.toISOString().split('T')[0];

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

// --- RUTA DE CONTROL DE PATIO Y ÓRDENES (FECHA MÁS RECIENTE ARRIBA) ---
app.get('/api/servicios/estado/:estado', verificarToken, async (req, res) => {
  if (!ESTADOS_VALIDOS.includes(req.params.estado)) {
    return res.status(400).json({ error: 'Estado de servicio no válido.' });
  }

  try {
    const rows = await queryDB(
      `SELECT s.id AS servicio_id, s.fecha, s.diagnostico, s.trabajo_realizado, s.costo_piezas, s.costo_mano_obra,
              s.estado, s.refacciones, s.creado_por, s.editado_por, s.kilometraje_ingreso, s.evidencias,
              v.id AS vehiculo_id, v.marca, v.modelo, v.anio, v.placas, v.kilometraje,
              c.id AS cliente_id, c.nombre AS cliente_nombre, c.telefono AS cliente_telefono
       FROM servicios s
       JOIN vehiculos v ON s.vehiculo_id = v.id
       JOIN clientes c ON v.cliente_id = c.id
       WHERE s.estado = $1
       ORDER BY s.fecha DESC, s.id DESC`,
      [req.params.estado]
    );
    res.json(rows);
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

  const whereSQL = condiciones.length > 0 ? `WHERE ${condiciones.join(' AND ')}` : '';

  try {
    const ordenes = await queryDB(
      `SELECT s.id AS servicio_id, s.fecha, s.diagnostico, s.trabajo_realizado, s.costo_piezas, s.costo_mano_obra,
              s.estado, s.refacciones, s.creado_por, s.editado_por, s.kilometraje_ingreso,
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
    const topRefaccionesMap = {};

    ordenes.forEach(o => {
      const piezas = Number(o.costo_piezas) || 0;
      const obra = Number(o.costo_mano_obra) || 0;
      const total = piezas + obra;
      const est = o.estado || 'Pendiente';

      if (!porEstadoMap[est]) {
        porEstadoMap[est] = { estado: est, cantidad: 0, piezas: 0, mano_obra: 0, total: 0 };
      }
      porEstadoMap[est].cantidad += 1;
      porEstadoMap[est].piezas += piezas;
      porEstadoMap[est].mano_obra += obra;
      porEstadoMap[est].total += total;

      // Separar cotizaciones de ingresos reales (salvo si el filtro pide solo Cotización)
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

        const creador = o.creado_por || 'Sin asignar';
        if (!porUsuarioMap[creador]) {
          porUsuarioMap[creador] = { usuario: creador, ordenes: 0, piezas: 0, mano_obra: 0, total: 0 };
        }
        porUsuarioMap[creador].ordenes += 1;
        porUsuarioMap[creador].piezas += piezas;
        porUsuarioMap[creador].mano_obra += obra;
        porUsuarioMap[creador].total += total;

        // Analizar top refacciones vendidas
        try {
          const refs = typeof o.refacciones === 'string' ? JSON.parse(o.refacciones) : (Array.isArray(o.refacciones) ? o.refacciones : []);
          if (Array.isArray(refs)) {
            refs.forEach(r => {
              const nombreOrig = String(r.descripcion || '').trim();
              if (!nombreOrig) return;
              const clave = nombreOrig.toLowerCase();
              const precio = Number(r.precio) || 0;
              if (!topRefaccionesMap[clave]) {
                topRefaccionesMap[clave] = { descripcion: nombreOrig, cantidad: 0, total: 0 };
              }
              topRefaccionesMap[clave].cantidad += 1;
              topRefaccionesMap[clave].total += precio;
            });
          }
        } catch (e) {}
      }
    });

    const ticketPromedio = totalOrdenesReales > 0 ? totalIngresos / totalOrdenesReales : 0;

    res.json({
      filtros: { desde, hasta, estado },
      resumen: {
        total_ingresos: Number(totalIngresos.toFixed(2)),
        total_piezas: Number(totalPiezas.toFixed(2)),
        total_mano_obra: Number(totalManoObra.toFixed(2)),
        total_ordenes: totalOrdenesReales,
        ticket_promedio: Number(ticketPromedio.toFixed(2)),
        cotizaciones_cantidad: cotizacionesCantidad,
        cotizaciones_monto: Number(cotizacionesMonto.toFixed(2))
      },
      por_estado: Object.values(porEstadoMap),
      por_usuario: Object.values(porUsuarioMap).sort((a, b) => b.total - a.total),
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

app.listen(PORT, () => console.log(`Servidor seguro activo en puerto ${PORT}`));