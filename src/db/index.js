const crypto = require('crypto');
const bcrypt = require('bcrypt');
const { ES_PRODUCCION, CONFIG_DEFAULT } = require('../config/env');

const rawDbUrl = process.env.DATABASE_URL || '';
const usePostgres =
  Boolean(rawDbUrl) &&
  (rawDbUrl.startsWith('postgres://') || rawDbUrl.startsWith('postgresql://'));

function convertirSqlASqlite(text, params = []) {
  const bound = [];
  let usoNumerado = false;
  const sql = text.replace(/\$(\d+)/g, (_, numStr) => {
    usoNumerado = true;
    const idx = parseInt(numStr, 10) - 1;
    bound.push(params[idx]);
    return '?';
  });
  return { sql, params: usoNumerado ? bound : params };
}

let queryDB;
let execDB;
let withTransaction;
let inicializarBaseDatos;
let closeDB;

if (usePostgres) {
  const { Pool } = require('pg');
  const pool = new Pool({
    connectionString: rawDbUrl,
    ssl: process.env.PG_SSL_DISABLE === 'true' ? false : { rejectUnauthorized: false },
    max: Number(process.env.PG_POOL_MAX) || 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000
  });

  pool.on('error', (err) => {
    console.error('Error inesperado en pool PostgreSQL:', err.message);
  });

  const runPg = async (runner, text, params = []) => {
    let queryText = text;
    const upper = queryText.trim().toUpperCase();
    if (upper.startsWith('INSERT') && !upper.includes('RETURNING')) {
      queryText += ' RETURNING id';
    }
    const res = await runner.query(queryText, params);
    const rows = res.rows || [];
    return {
      rows,
      rowCount: typeof res.rowCount === 'number' ? res.rowCount : rows.length,
      insertId: rows[0]?.id ?? null
    };
  };

  execDB = async (text, params = []) => runPg(pool, text, params);

  queryDB = async (text, params = []) => {
    const { rows } = await runPg(pool, text, params);
    return rows;
  };

  withTransaction = async (fn) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const tx = {
        usePostgres: true,
        query: async (text, params = []) => {
          const { rows } = await runPg(client, text, params);
          return rows;
        },
        exec: async (text, params = []) => runPg(client, text, params)
      };
      const result = await fn(tx);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch (rbErr) {
        console.error('Error ejecutando ROLLBACK en PostgreSQL:', rbErr.message);
      }
      throw err;
    } finally {
      client.release();
    }
  };

  inicializarBaseDatos = async () => {
    // Solo sentencias seguras e idempotentes (IF NOT EXISTS) — sin cambios destructivos sobre la BD de producción
    const comandosInit = [
      `CREATE TABLE IF NOT EXISTS clientes (id SERIAL PRIMARY KEY, nombre VARCHAR(255) NOT NULL, telefono VARCHAR(50) NOT NULL UNIQUE, email VARCHAR(255), notas TEXT, fecha_registro TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
      `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS rfc VARCHAR(20) DEFAULT ''`,
      `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS razon_social VARCHAR(255) DEFAULT ''`,
      `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS regimen_fiscal VARCHAR(120) DEFAULT ''`,
      `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS codigo_postal_fiscal VARCHAR(10) DEFAULT ''`,
      `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS uso_cfdi VARCHAR(80) DEFAULT ''`,
      `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS es_flotilla INTEGER DEFAULT 0`,
      `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS empresa_contacto VARCHAR(150) DEFAULT ''`,
      `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS limite_credito NUMERIC(12,2) DEFAULT 0`,
      `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS dias_credito INTEGER DEFAULT 0`,
      `CREATE TABLE IF NOT EXISTS vehiculos (id SERIAL PRIMARY KEY, cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE, marca VARCHAR(100) NOT NULL, modelo VARCHAR(100) NOT NULL, anio INTEGER NOT NULL, placas VARCHAR(50) NOT NULL UNIQUE, kilometraje INTEGER DEFAULT 0)`,
      `ALTER TABLE vehiculos ADD COLUMN IF NOT EXISTS vin VARCHAR(25) DEFAULT ''`,
      `ALTER TABLE vehiculos ADD COLUMN IF NOT EXISTS motor VARCHAR(100) DEFAULT ''`,
      `CREATE TABLE IF NOT EXISTS servicios (id SERIAL PRIMARY KEY, vehiculo_id INTEGER NOT NULL REFERENCES vehiculos(id) ON DELETE CASCADE, fecha VARCHAR(50) NOT NULL, diagnostico TEXT NOT NULL, trabajo_realizado TEXT, costo_piezas NUMERIC(10,2) DEFAULT 0, costo_mano_obra NUMERIC(10,2) DEFAULT 0, estado VARCHAR(50) DEFAULT 'En Proceso', refacciones TEXT, creado_por VARCHAR(100), editado_por VARCHAR(100), proximo_servicio_fecha VARCHAR(50), proximo_servicio_km INTEGER DEFAULT 0, proximo_motivo TEXT, aviso_enviado INTEGER DEFAULT 0, kilometraje_ingreso INTEGER DEFAULT 0, evidencias TEXT DEFAULT '[]', mecanico_asignado VARCHAR(120) DEFAULT '', stock_descontado INTEGER DEFAULT 0)`,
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
      `ALTER TABLE servicios ADD COLUMN IF NOT EXISTS inspeccion_dvi TEXT DEFAULT ''`,
      `ALTER TABLE servicios ADD COLUMN IF NOT EXISTS tiempo_inicio VARCHAR(40) DEFAULT ''`,
      `ALTER TABLE servicios ADD COLUMN IF NOT EXISTS tiempo_segundos INTEGER DEFAULT 0`,
      `ALTER TABLE servicios ADD COLUMN IF NOT EXISTS porcentaje_comision NUMERIC(5,2) DEFAULT 0`,
      `ALTER TABLE servicios ADD COLUMN IF NOT EXISTS fecha_entrega VARCHAR(50) DEFAULT ''`,
      `ALTER TABLE servicios ADD COLUMN IF NOT EXISTS seguimiento_enviado INTEGER DEFAULT 0`,
      `CREATE TABLE IF NOT EXISTS inventario (id SERIAL PRIMARY KEY, codigo VARCHAR(60) DEFAULT '', nombre VARCHAR(180) NOT NULL, categoria VARCHAR(80) DEFAULT 'General', precio NUMERIC(10,2) NOT NULL DEFAULT 0, cantidad INTEGER NOT NULL DEFAULT 0, stock_minimo INTEGER DEFAULT 3, fecha_actualizacion TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
      `CREATE TABLE IF NOT EXISTS paquetes_servicio (id SERIAL PRIMARY KEY, nombre VARCHAR(150) NOT NULL, descripcion_diagnostico TEXT DEFAULT '', trabajo_realizado TEXT DEFAULT '', costo_mano_obra NUMERIC(10,2) DEFAULT 0, refacciones TEXT DEFAULT '[]', proximo_meses INTEGER DEFAULT 0, proximo_km_delta INTEGER DEFAULT 0, proximo_motivo TEXT DEFAULT '', fecha_actualizacion TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
      `CREATE TABLE IF NOT EXISTS pagos_servicio (id SERIAL PRIMARY KEY, servicio_id INTEGER NOT NULL REFERENCES servicios(id) ON DELETE CASCADE, fecha VARCHAR(50) NOT NULL, monto NUMERIC(10,2) NOT NULL DEFAULT 0, metodo_pago VARCHAR(40) DEFAULT 'Efectivo', referencia VARCHAR(120) DEFAULT '', notas TEXT DEFAULT '', registrado_por VARCHAR(100) DEFAULT '', fecha_creacion TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
      `CREATE TABLE IF NOT EXISTS gastos_taller (id SERIAL PRIMARY KEY, fecha VARCHAR(20) NOT NULL, categoria VARCHAR(80) NOT NULL DEFAULT 'Administrativo y Otros', concepto VARCHAR(200) NOT NULL, motivo TEXT NOT NULL DEFAULT '', monto NUMERIC(10,2) NOT NULL DEFAULT 0, metodo_pago VARCHAR(40) DEFAULT 'Efectivo', proveedor VARCHAR(150) DEFAULT '', comprobante VARCHAR(120) DEFAULT '', servicio_id INTEGER REFERENCES servicios(id) ON DELETE SET NULL, vehiculo_id INTEGER REFERENCES vehiculos(id) ON DELETE SET NULL, vehiculo_referencia VARCHAR(160) DEFAULT '', responsable VARCHAR(120) DEFAULT '', registrado_por VARCHAR(100) DEFAULT '', editado_por VARCHAR(100) DEFAULT '', fecha_registro TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
      `CREATE TABLE IF NOT EXISTS citas (id SERIAL PRIMARY KEY, cliente_id INTEGER REFERENCES clientes(id) ON DELETE SET NULL, vehiculo_id INTEGER REFERENCES vehiculos(id) ON DELETE SET NULL, cliente_nombre VARCHAR(160) NOT NULL, cliente_telefono VARCHAR(40) NOT NULL, vehiculo_desc VARCHAR(180) DEFAULT '', placas VARCHAR(40) DEFAULT '', fecha VARCHAR(20) NOT NULL, hora VARCHAR(10) NOT NULL, motivo TEXT NOT NULL, mecanico_asignado VARCHAR(120) DEFAULT '', notas TEXT DEFAULT '', estado VARCHAR(30) NOT NULL DEFAULT 'Programada', veces_reagendada INTEGER DEFAULT 0, fecha_anterior VARCHAR(20) DEFAULT '', hora_anterior VARCHAR(10) DEFAULT '', creado_por VARCHAR(100) DEFAULT '', editado_por VARCHAR(100) DEFAULT '', fecha_creacion TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
      `CREATE TABLE IF NOT EXISTS usuarios (id SERIAL PRIMARY KEY, username VARCHAR(50) NOT NULL UNIQUE, password VARCHAR(255) NOT NULL, rol VARCHAR(20) DEFAULT 'empleado')`,
      `CREATE TABLE IF NOT EXISTS audit_logs (id SERIAL PRIMARY KEY, fecha TIMESTAMP DEFAULT CURRENT_TIMESTAMP, usuario VARCHAR(100) NOT NULL, rol VARCHAR(30) DEFAULT '', accion VARCHAR(80) NOT NULL, entidad VARCHAR(60) DEFAULT '', entidad_id VARCHAR(60) DEFAULT '', detalle TEXT DEFAULT '', ip VARCHAR(64) DEFAULT '')`,
      `CREATE TABLE IF NOT EXISTS configuracion (id INTEGER PRIMARY KEY, nombre_taller VARCHAR(150) DEFAULT 'Tu Taller Mecánico', subtitulo VARCHAR(200) DEFAULT 'SISTEMA DE ADMINISTRACIÓN AUTOMOTRIZ', telefono VARCHAR(60) DEFAULT '', direccion VARCHAR(255) DEFAULT '', logo_url TEXT DEFAULT '', logo_public_id VARCHAR(255) DEFAULT '', tema_default VARCHAR(30) DEFAULT 'slate')`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS telefono VARCHAR(60) DEFAULT ''`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS direccion VARCHAR(255) DEFAULT ''`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS logo_url TEXT DEFAULT ''`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS logo_public_id VARCHAR(255) DEFAULT ''`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS tema_default VARCHAR(30) DEFAULT 'slate'`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS comision_mecanico_default NUMERIC(5,2) DEFAULT 0`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS google_maps_review_url TEXT DEFAULT ''`,
      `CREATE INDEX IF NOT EXISTS idx_clientes_nombre ON clientes(nombre)`,
      `CREATE INDEX IF NOT EXISTS idx_clientes_flotilla ON clientes(es_flotilla)`,
      `CREATE INDEX IF NOT EXISTS idx_vehiculos_cliente ON vehiculos(cliente_id)`,
      `CREATE INDEX IF NOT EXISTS idx_vehiculos_placas ON vehiculos(placas)`,
      `CREATE INDEX IF NOT EXISTS idx_vehiculos_vin ON vehiculos(vin)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_vehiculo ON servicios(vehiculo_id)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_estado ON servicios(estado)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_fecha ON servicios(fecha)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_proximo ON servicios(proximo_servicio_fecha)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_mecanico ON servicios(mecanico_asignado)`,
      `CREATE INDEX IF NOT EXISTS idx_inventario_nombre ON inventario(nombre)`,
      `CREATE INDEX IF NOT EXISTS idx_pagos_servicio ON pagos_servicio(servicio_id)`,
      `CREATE INDEX IF NOT EXISTS idx_pagos_fecha ON pagos_servicio(fecha)`,
      `CREATE INDEX IF NOT EXISTS idx_gastos_fecha ON gastos_taller(fecha)`,
      `CREATE INDEX IF NOT EXISTS idx_gastos_categoria ON gastos_taller(categoria)`,
      `CREATE INDEX IF NOT EXISTS idx_gastos_servicio ON gastos_taller(servicio_id)`,
      `CREATE INDEX IF NOT EXISTS idx_gastos_vehiculo ON gastos_taller(vehiculo_id)`,
      `CREATE INDEX IF NOT EXISTS idx_citas_fecha ON citas(fecha)`,
      `CREATE INDEX IF NOT EXISTS idx_citas_estado ON citas(estado)`,
      `CREATE INDEX IF NOT EXISTS idx_citas_cliente ON citas(cliente_id)`,
      `CREATE INDEX IF NOT EXISTS idx_citas_vehiculo ON citas(vehiculo_id)`,
      `CREATE INDEX IF NOT EXISTS idx_citas_estado_fecha ON citas(estado, fecha, hora)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_estado_fecha ON servicios(estado, fecha, id)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_vehiculo_fecha ON servicios(vehiculo_id, fecha, id)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_fecha_entrega ON servicios(fecha_entrega)`,
      `CREATE INDEX IF NOT EXISTS idx_audit_logs_fecha ON audit_logs(fecha)`,
      `CREATE INDEX IF NOT EXISTS idx_audit_logs_entidad ON audit_logs(entidad)`
    ];

    for (const sql of comandosInit) {
      try {
        await pool.query(sql);
      } catch (err) {
        if (sql.trim().toUpperCase().startsWith('CREATE TABLE')) {
          throw err;
        }
        console.error('Aviso verificación PostgreSQL:', err.message);
      }
    }
    console.log('PostgreSQL: Conexión, tablas e índices verificados sin alterar datos existentes.');
    await crearAdminPorDefecto();
    await inicializarConfiguracion();
  };

  closeDB = async () => {
    await pool.end();
  };
} else {
  const sqlite3 = require('sqlite3').verbose();
  const dbPath = process.env.SQLITE_DB_PATH || 'taller.db';
  const db = new sqlite3.Database(dbPath);
  db.configure('busyTimeout', 5000);

  const runSqliteRaw = (sql, params = []) =>
    new Promise((resolve, reject) => {
      db.run(sql, params, function (err) {
        if (err) reject(err);
        else resolve({ lastID: this.lastID, changes: this.changes });
      });
    });

  const execSqlite = (text, params = []) =>
    new Promise((resolve, reject) => {
      const { sql, params: bound } = convertirSqlASqlite(text, params);
      const upper = sql.trim().toUpperCase();
      if (upper.startsWith('INSERT')) {
        db.run(sql, bound, function (err) {
          if (err) return reject(err);
          resolve({
            rows: [{ id: this.lastID }],
            rowCount: this.changes,
            insertId: this.lastID
          });
        });
      } else if (upper.startsWith('UPDATE') || upper.startsWith('DELETE')) {
        db.run(sql, bound, function (err) {
          if (err) return reject(err);
          resolve({
            rows: [],
            rowCount: this.changes,
            insertId: null
          });
        });
      } else {
        db.all(sql, bound, (err, rows) => {
          if (err) return reject(err);
          const safeRows = rows || [];
          resolve({
            rows: safeRows,
            rowCount: safeRows.length,
            insertId: null
          });
        });
      }
    });

  let sqliteTxQueue = Promise.resolve();

  // Serializa operaciones SQLite con las transacciones activas para evitar contaminación bajo concurrencia
  const encolarSqlite = (fn) => {
    const next = sqliteTxQueue.then(fn, fn);
    sqliteTxQueue = next.catch(() => {});
    return next;
  };

  execDB = (text, params = []) => encolarSqlite(() => execSqlite(text, params));

  queryDB = async (text, params = []) => {
    const { rows } = await execDB(text, params);
    return rows;
  };

  withTransaction = (fn) => {
    const run = async () => {
      await runSqliteRaw('BEGIN IMMEDIATE');
      const tx = {
        usePostgres: false,
        query: async (text, params = []) => {
          const { rows } = await execSqlite(text, params);
          return rows;
        },
        exec: async (text, params = []) => execSqlite(text, params)
      };
      try {
        const result = await fn(tx);
        await runSqliteRaw('COMMIT');
        return result;
      } catch (err) {
        try {
          await runSqliteRaw('ROLLBACK');
        } catch (rbErr) {}
        throw err;
      }
    };
    return encolarSqlite(run);
  };

  inicializarBaseDatos = () => {
    return new Promise((resolve, reject) => {
      db.serialize(() => {
        db.run('PRAGMA foreign_keys = ON');
        db.run(`CREATE TABLE IF NOT EXISTS clientes (id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL, telefono TEXT NOT NULL UNIQUE, email TEXT, notas TEXT, fecha_registro DATETIME DEFAULT CURRENT_TIMESTAMP)`);
        db.run(`ALTER TABLE clientes ADD COLUMN rfc TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE clientes ADD COLUMN razon_social TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE clientes ADD COLUMN regimen_fiscal TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE clientes ADD COLUMN codigo_postal_fiscal TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE clientes ADD COLUMN uso_cfdi TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE clientes ADD COLUMN es_flotilla INTEGER DEFAULT 0`, () => {});
        db.run(`ALTER TABLE clientes ADD COLUMN empresa_contacto TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE clientes ADD COLUMN limite_credito REAL DEFAULT 0`, () => {});
        db.run(`ALTER TABLE clientes ADD COLUMN dias_credito INTEGER DEFAULT 0`, () => {});
        db.run(`CREATE TABLE IF NOT EXISTS vehiculos (id INTEGER PRIMARY KEY AUTOINCREMENT, cliente_id INTEGER NOT NULL, marca TEXT NOT NULL, modelo TEXT NOT NULL, anio INTEGER NOT NULL, placas TEXT NOT NULL UNIQUE, kilometraje INTEGER DEFAULT 0, FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE CASCADE)`);
        db.run(`ALTER TABLE vehiculos ADD COLUMN vin TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE vehiculos ADD COLUMN motor TEXT DEFAULT ''`, () => {});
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
        db.run(`ALTER TABLE servicios ADD COLUMN inspeccion_dvi TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE servicios ADD COLUMN tiempo_inicio TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE servicios ADD COLUMN tiempo_segundos INTEGER DEFAULT 0`, () => {});
        db.run(`ALTER TABLE servicios ADD COLUMN porcentaje_comision REAL DEFAULT 0`, () => {});
        db.run(`ALTER TABLE servicios ADD COLUMN fecha_entrega TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE servicios ADD COLUMN seguimiento_enviado INTEGER DEFAULT 0`, () => {});
        db.run(`CREATE TABLE IF NOT EXISTS inventario (id INTEGER PRIMARY KEY AUTOINCREMENT, codigo TEXT DEFAULT '', nombre TEXT NOT NULL, categoria TEXT DEFAULT 'General', precio REAL NOT NULL DEFAULT 0, cantidad INTEGER NOT NULL DEFAULT 0, stock_minimo INTEGER DEFAULT 3, fecha_actualizacion DATETIME DEFAULT CURRENT_TIMESTAMP)`);
        db.run(`CREATE TABLE IF NOT EXISTS paquetes_servicio (id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL, descripcion_diagnostico TEXT DEFAULT '', trabajo_realizado TEXT DEFAULT '', costo_mano_obra REAL DEFAULT 0, refacciones TEXT DEFAULT '[]', proximo_meses INTEGER DEFAULT 0, proximo_km_delta INTEGER DEFAULT 0, proximo_motivo TEXT DEFAULT '', fecha_actualizacion DATETIME DEFAULT CURRENT_TIMESTAMP)`);
        db.run(`CREATE TABLE IF NOT EXISTS pagos_servicio (id INTEGER PRIMARY KEY AUTOINCREMENT, servicio_id INTEGER NOT NULL, fecha TEXT NOT NULL, monto REAL NOT NULL DEFAULT 0, metodo_pago TEXT DEFAULT 'Efectivo', referencia TEXT DEFAULT '', notas TEXT DEFAULT '', registrado_por TEXT DEFAULT '', fecha_creacion DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (servicio_id) REFERENCES servicios(id) ON DELETE CASCADE)`);
        db.run(`CREATE TABLE IF NOT EXISTS configuracion (id INTEGER PRIMARY KEY, nombre_taller TEXT DEFAULT 'Tu Taller Mecánico', subtitulo TEXT DEFAULT 'SISTEMA DE ADMINISTRACIÓN AUTOMOTRIZ', telefono TEXT DEFAULT '', direccion TEXT DEFAULT '', logo_url TEXT DEFAULT '', logo_public_id TEXT DEFAULT '', tema_default TEXT DEFAULT 'slate')`);
        db.run(`ALTER TABLE configuracion ADD COLUMN telefono TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE configuracion ADD COLUMN direccion TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE configuracion ADD COLUMN logo_url TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE configuracion ADD COLUMN logo_public_id TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE configuracion ADD COLUMN tema_default TEXT DEFAULT 'slate'`, () => {});
        db.run(`ALTER TABLE configuracion ADD COLUMN comision_mecanico_default REAL DEFAULT 0`, () => {});
        db.run(`ALTER TABLE configuracion ADD COLUMN google_maps_review_url TEXT DEFAULT ''`, () => {});
        db.run(`CREATE INDEX IF NOT EXISTS idx_clientes_nombre ON clientes(nombre)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_clientes_flotilla ON clientes(es_flotilla)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_vehiculos_cliente ON vehiculos(cliente_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_vehiculos_placas ON vehiculos(placas)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_vehiculos_vin ON vehiculos(vin)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_vehiculo ON servicios(vehiculo_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_estado ON servicios(estado)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_fecha ON servicios(fecha)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_proximo ON servicios(proximo_servicio_fecha)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_mecanico ON servicios(mecanico_asignado)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_inventario_nombre ON inventario(nombre)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_pagos_servicio ON pagos_servicio(servicio_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_pagos_fecha ON pagos_servicio(fecha)`);
        db.run(`CREATE TABLE IF NOT EXISTS gastos_taller (id INTEGER PRIMARY KEY AUTOINCREMENT, fecha TEXT NOT NULL, categoria TEXT NOT NULL DEFAULT 'Administrativo y Otros', concepto TEXT NOT NULL, motivo TEXT NOT NULL DEFAULT '', monto REAL NOT NULL DEFAULT 0, metodo_pago TEXT DEFAULT 'Efectivo', proveedor TEXT DEFAULT '', comprobante TEXT DEFAULT '', servicio_id INTEGER, vehiculo_id INTEGER, vehiculo_referencia TEXT DEFAULT '', responsable TEXT DEFAULT '', registrado_por TEXT DEFAULT '', editado_por TEXT DEFAULT '', fecha_registro DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (servicio_id) REFERENCES servicios(id) ON DELETE SET NULL, FOREIGN KEY (vehiculo_id) REFERENCES vehiculos(id) ON DELETE SET NULL)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_gastos_fecha ON gastos_taller(fecha)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_gastos_categoria ON gastos_taller(categoria)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_gastos_servicio ON gastos_taller(servicio_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_gastos_vehiculo ON gastos_taller(vehiculo_id)`);
        db.run(`CREATE TABLE IF NOT EXISTS citas (id INTEGER PRIMARY KEY AUTOINCREMENT, cliente_id INTEGER, vehiculo_id INTEGER, cliente_nombre TEXT NOT NULL, cliente_telefono TEXT NOT NULL, vehiculo_desc TEXT DEFAULT '', placas TEXT DEFAULT '', fecha TEXT NOT NULL, hora TEXT NOT NULL, motivo TEXT NOT NULL, mecanico_asignado TEXT DEFAULT '', notas TEXT DEFAULT '', estado TEXT NOT NULL DEFAULT 'Programada', veces_reagendada INTEGER DEFAULT 0, fecha_anterior TEXT DEFAULT '', hora_anterior TEXT DEFAULT '', creado_por TEXT DEFAULT '', editado_por TEXT DEFAULT '', fecha_creacion DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE SET NULL, FOREIGN KEY (vehiculo_id) REFERENCES vehiculos(id) ON DELETE SET NULL)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_citas_fecha ON citas(fecha)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_citas_estado ON citas(estado)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_citas_cliente ON citas(cliente_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_citas_vehiculo ON citas(vehiculo_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_citas_estado_fecha ON citas(estado, fecha, hora)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_estado_fecha ON servicios(estado, fecha, id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_vehiculo_fecha ON servicios(vehiculo_id, fecha, id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_fecha_entrega ON servicios(fecha_entrega)`);
        db.run(`CREATE TABLE IF NOT EXISTS audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, fecha DATETIME DEFAULT CURRENT_TIMESTAMP, usuario TEXT NOT NULL, rol TEXT DEFAULT '', accion TEXT NOT NULL, entidad TEXT DEFAULT '', entidad_id TEXT DEFAULT '', detalle TEXT DEFAULT '', ip TEXT DEFAULT '')`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_audit_logs_fecha ON audit_logs(fecha)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_audit_logs_entidad ON audit_logs(entidad)`);
        db.run(`CREATE TABLE IF NOT EXISTS usuarios (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL, rol TEXT DEFAULT 'empleado')`, (err) => {
          if (err) return reject(err);
          Promise.all([crearAdminPorDefecto(), inicializarConfiguracion()])
            .then(() => {
              console.log(`SQLite (${dbPath}): Tablas, claves foráneas, índices y configuración verificados.`);
              resolve();
            })
            .catch(reject);
        });
      });
    });
  };

  closeDB = () =>
    new Promise((resolve) => {
      db.close(() => resolve());
    });
}

async function crearAdminPorDefecto() {
  try {
    const users = await queryDB('SELECT id FROM usuarios LIMIT 1');
    if (users.length === 0) {
      const envPassword = String(process.env.ADMIN_INITIAL_PASSWORD || '').trim();
      let passwordInicial = envPassword;
      let generadaAleatoria = false;

      if (!passwordInicial) {
        if (ES_PRODUCCION) {
          passwordInicial = crypto.randomBytes(12).toString('base64url');
          generadaAleatoria = true;
        } else {
          passwordInicial = 'admin123';
        }
      }

      const hash = await bcrypt.hash(passwordInicial, 10);
      await queryDB('INSERT INTO usuarios (username, password, rol) VALUES ($1, $2, $3)', ['admin', hash, 'admin']);

      if (envPassword) {
        console.log('Creado usuario administrador inicial (User: admin | Contraseña definida por ADMIN_INITIAL_PASSWORD).');
      } else if (generadaAleatoria) {
        console.warn('========================================================================');
        console.warn('AVISO DE SEGURIDAD: Se creó el usuario inicial "admin" en producción.');
        console.warn(`Contraseña temporal única generada: ${passwordInicial}`);
        console.warn('Inicia sesión y cámbiala de inmediato (o define ADMIN_INITIAL_PASSWORD).');
        console.warn('========================================================================');
      } else {
        console.warn('AVISO (DEV): Creado usuario administrador local por defecto (User: admin). Cambia su contraseña desde el panel.');
      }
    }
  } catch (error) {
    console.error('Error comprobando admin inicial:', error.message);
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

async function actualizarKilometrajeVehiculoSiMayor(vehiculoId, kmIngreso, runner = null) {
  if (!vehiculoId || !kmIngreso || kmIngreso <= 0) return;
  try {
    const fn = runner ? runner.query : queryDB;
    await fn(
      'UPDATE vehiculos SET kilometraje = $1 WHERE id = $2 AND COALESCE(kilometraje, 0) < $3',
      [kmIngreso, vehiculoId, kmIngreso]
    );
  } catch (err) {
    console.error('Aviso actualizando kilometraje automático:', err.message);
  }
}

async function verificarConexionDB() {
  await queryDB('SELECT 1 AS ok');
  return true;
}

module.exports = {
  usePostgres,
  queryDB,
  execDB,
  withTransaction,
  inicializarBaseDatos,
  actualizarKilometrajeVehiculoSiMayor,
  verificarConexionDB,
  closeDB,
  convertirSqlASqlite
};
