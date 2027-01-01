const crypto = require('crypto');
const bcrypt = require('bcrypt');
const { ES_PRODUCCION, CONFIG_DEFAULT, SUPERADMIN_USERNAME } = require('../config/env');
const { cifrarPasswordVault } = require('../utils/crypto');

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
    if (upper.startsWith('INSERT') && !upper.includes('RETURNING') && !upper.includes('INTO PLATAFORMA_CONFIG')) {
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
      `CREATE TABLE IF NOT EXISTS talleres (id SERIAL PRIMARY KEY, nombre VARCHAR(150) NOT NULL, slug VARCHAR(80) DEFAULT '', activo INTEGER NOT NULL DEFAULT 1, onboarding_completado INTEGER NOT NULL DEFAULT 0, notas TEXT DEFAULT '', motivo_bloqueo VARCHAR(300) DEFAULT '', fecha_creacion TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
      `ALTER TABLE talleres ADD COLUMN IF NOT EXISTS plan_codigo VARCHAR(30) DEFAULT 'manual'`,
      `ALTER TABLE talleres ADD COLUMN IF NOT EXISTS plan_nombre VARCHAR(80) DEFAULT ''`,
      `ALTER TABLE talleres ADD COLUMN IF NOT EXISTS plan_monto NUMERIC(10,2) DEFAULT 0`,
      `ALTER TABLE talleres ADD COLUMN IF NOT EXISTS suscripcion_estado VARCHAR(30) DEFAULT 'activa'`,
      `ALTER TABLE talleres ADD COLUMN IF NOT EXISTS suscripcion_inicio VARCHAR(40) DEFAULT ''`,
      `ALTER TABLE talleres ADD COLUMN IF NOT EXISTS suscripcion_fin VARCHAR(40) DEFAULT ''`,
      `ALTER TABLE talleres ADD COLUMN IF NOT EXISTS titular_nombre VARCHAR(160) DEFAULT ''`,
      `ALTER TABLE talleres ADD COLUMN IF NOT EXISTS titular_telefono VARCHAR(50) DEFAULT ''`,
      `ALTER TABLE talleres ADD COLUMN IF NOT EXISTS titular_email VARCHAR(160) DEFAULT ''`,
      `ALTER TABLE talleres ADD COLUMN IF NOT EXISTS conekta_order_id VARCHAR(120) DEFAULT ''`,
      `CREATE TABLE IF NOT EXISTS suscripciones_pagos (id SERIAL PRIMARY KEY, token_publico VARCHAR(80) NOT NULL UNIQUE, plan_codigo VARCHAR(30) NOT NULL, plan_nombre VARCHAR(120) NOT NULL, monto_mxn NUMERIC(10,2) NOT NULL DEFAULT 0, monto_centavos INTEGER NOT NULL DEFAULT 0, estado VARCHAR(30) NOT NULL DEFAULT 'pendiente', modo_checkout VARCHAR(30) DEFAULT 'api', conekta_checkout_id VARCHAR(120) DEFAULT '', conekta_order_id VARCHAR(120) DEFAULT '', conekta_event_id VARCHAR(120) DEFAULT '', metodo_pago_conekta VARCHAR(60) DEFAULT '', checkout_url TEXT DEFAULT '', comprador_nombre VARCHAR(160) DEFAULT '', comprador_telefono VARCHAR(50) DEFAULT '', comprador_email VARCHAR(160) DEFAULT '', taller_id INTEGER REFERENCES talleres(id) ON DELETE SET NULL, usuario_admin VARCHAR(60) DEFAULT '', fecha_pago VARCHAR(40) DEFAULT '', fecha_activacion VARCHAR(40) DEFAULT '', fecha_creacion TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
      `CREATE TABLE IF NOT EXISTS plataforma_config (clave VARCHAR(80) PRIMARY KEY, valor TEXT DEFAULT '', actualizado_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
      `CREATE TABLE IF NOT EXISTS clientes (id SERIAL PRIMARY KEY, taller_id INTEGER NOT NULL DEFAULT 1, nombre VARCHAR(255) NOT NULL, telefono VARCHAR(50) NOT NULL, email VARCHAR(255), notas TEXT, fecha_registro TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
      `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS taller_id INTEGER DEFAULT 1`,
      `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS rfc VARCHAR(20) DEFAULT ''`,
      `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS razon_social VARCHAR(255) DEFAULT ''`,
      `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS regimen_fiscal VARCHAR(120) DEFAULT ''`,
      `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS codigo_postal_fiscal VARCHAR(10) DEFAULT ''`,
      `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS uso_cfdi VARCHAR(80) DEFAULT ''`,
      `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS es_flotilla INTEGER DEFAULT 0`,
      `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS empresa_contacto VARCHAR(150) DEFAULT ''`,
      `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS limite_credito NUMERIC(12,2) DEFAULT 0`,
      `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS dias_credito INTEGER DEFAULT 0`,
      `ALTER TABLE clientes DROP CONSTRAINT IF EXISTS clientes_telefono_key`,
      `CREATE TABLE IF NOT EXISTS vehiculos (id SERIAL PRIMARY KEY, taller_id INTEGER NOT NULL DEFAULT 1, cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE, marca VARCHAR(100) NOT NULL, modelo VARCHAR(100) NOT NULL, anio INTEGER NOT NULL, placas VARCHAR(50) NOT NULL, kilometraje INTEGER DEFAULT 0)`,
      `ALTER TABLE vehiculos ADD COLUMN IF NOT EXISTS taller_id INTEGER DEFAULT 1`,
      `ALTER TABLE vehiculos ADD COLUMN IF NOT EXISTS vin VARCHAR(25) DEFAULT ''`,
      `ALTER TABLE vehiculos ADD COLUMN IF NOT EXISTS motor VARCHAR(100) DEFAULT ''`,
      `ALTER TABLE vehiculos DROP CONSTRAINT IF EXISTS vehiculos_placas_key`,
      `CREATE TABLE IF NOT EXISTS servicios (id SERIAL PRIMARY KEY, taller_id INTEGER NOT NULL DEFAULT 1, vehiculo_id INTEGER NOT NULL REFERENCES vehiculos(id) ON DELETE CASCADE, fecha VARCHAR(50) NOT NULL, diagnostico TEXT NOT NULL, trabajo_realizado TEXT, costo_piezas NUMERIC(10,2) DEFAULT 0, costo_mano_obra NUMERIC(10,2) DEFAULT 0, estado VARCHAR(50) DEFAULT 'En Proceso', refacciones TEXT, creado_por VARCHAR(100), editado_por VARCHAR(100), proximo_servicio_fecha VARCHAR(50), proximo_servicio_km INTEGER DEFAULT 0, proximo_motivo TEXT, aviso_enviado INTEGER DEFAULT 0, kilometraje_ingreso INTEGER DEFAULT 0, evidencias TEXT DEFAULT '[]', mecanico_asignado VARCHAR(120) DEFAULT '', stock_descontado INTEGER DEFAULT 0)`,
      `ALTER TABLE servicios ADD COLUMN IF NOT EXISTS taller_id INTEGER DEFAULT 1`,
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
      `ALTER TABLE servicios ADD COLUMN IF NOT EXISTS descuento NUMERIC(10,2) DEFAULT 0`,
      `ALTER TABLE servicios ADD COLUMN IF NOT EXISTS aplicar_iva INTEGER DEFAULT 0`,
      `ALTER TABLE servicios ADD COLUMN IF NOT EXISTS tasa_iva NUMERIC(5,2) DEFAULT 16`,
      `ALTER TABLE servicios ADD COLUMN IF NOT EXISTS monto_iva NUMERIC(10,2) DEFAULT 0`,
      `CREATE TABLE IF NOT EXISTS inventario (id SERIAL PRIMARY KEY, taller_id INTEGER NOT NULL DEFAULT 1, codigo VARCHAR(60) DEFAULT '', nombre VARCHAR(180) NOT NULL, categoria VARCHAR(80) DEFAULT 'General', precio NUMERIC(10,2) NOT NULL DEFAULT 0, cantidad INTEGER NOT NULL DEFAULT 0, stock_minimo INTEGER DEFAULT 3, fecha_actualizacion TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
      `ALTER TABLE inventario ADD COLUMN IF NOT EXISTS taller_id INTEGER DEFAULT 1`,
      `CREATE TABLE IF NOT EXISTS paquetes_servicio (id SERIAL PRIMARY KEY, taller_id INTEGER NOT NULL DEFAULT 1, nombre VARCHAR(150) NOT NULL, descripcion_diagnostico TEXT DEFAULT '', trabajo_realizado TEXT DEFAULT '', costo_mano_obra NUMERIC(10,2) DEFAULT 0, refacciones TEXT DEFAULT '[]', proximo_meses INTEGER DEFAULT 0, proximo_km_delta INTEGER DEFAULT 0, proximo_motivo TEXT DEFAULT '', fecha_actualizacion TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
      `ALTER TABLE paquetes_servicio ADD COLUMN IF NOT EXISTS taller_id INTEGER DEFAULT 1`,
      `CREATE TABLE IF NOT EXISTS pagos_servicio (id SERIAL PRIMARY KEY, taller_id INTEGER NOT NULL DEFAULT 1, servicio_id INTEGER NOT NULL REFERENCES servicios(id) ON DELETE CASCADE, fecha VARCHAR(50) NOT NULL, monto NUMERIC(10,2) NOT NULL DEFAULT 0, metodo_pago VARCHAR(40) DEFAULT 'Efectivo', referencia VARCHAR(120) DEFAULT '', notas TEXT DEFAULT '', registrado_por VARCHAR(100) DEFAULT '', fecha_creacion TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
      `ALTER TABLE pagos_servicio ADD COLUMN IF NOT EXISTS taller_id INTEGER DEFAULT 1`,
      `CREATE TABLE IF NOT EXISTS gastos_taller (id SERIAL PRIMARY KEY, taller_id INTEGER NOT NULL DEFAULT 1, fecha VARCHAR(20) NOT NULL, categoria VARCHAR(80) NOT NULL DEFAULT 'Administrativo y Otros', concepto VARCHAR(200) NOT NULL, motivo TEXT NOT NULL DEFAULT '', monto NUMERIC(10,2) NOT NULL DEFAULT 0, metodo_pago VARCHAR(40) DEFAULT 'Efectivo', proveedor VARCHAR(150) DEFAULT '', comprobante VARCHAR(120) DEFAULT '', servicio_id INTEGER REFERENCES servicios(id) ON DELETE SET NULL, vehiculo_id INTEGER REFERENCES vehiculos(id) ON DELETE SET NULL, vehiculo_referencia VARCHAR(160) DEFAULT '', responsable VARCHAR(120) DEFAULT '', registrado_por VARCHAR(100) DEFAULT '', editado_por VARCHAR(100) DEFAULT '', fecha_registro TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
      `ALTER TABLE gastos_taller ADD COLUMN IF NOT EXISTS taller_id INTEGER DEFAULT 1`,
      `CREATE TABLE IF NOT EXISTS citas (id SERIAL PRIMARY KEY, taller_id INTEGER NOT NULL DEFAULT 1, cliente_id INTEGER REFERENCES clientes(id) ON DELETE SET NULL, vehiculo_id INTEGER REFERENCES vehiculos(id) ON DELETE SET NULL, cliente_nombre VARCHAR(160) NOT NULL, cliente_telefono VARCHAR(40) NOT NULL, vehiculo_desc VARCHAR(180) DEFAULT '', placas VARCHAR(40) DEFAULT '', fecha VARCHAR(20) NOT NULL, hora VARCHAR(10) NOT NULL, motivo TEXT NOT NULL, mecanico_asignado VARCHAR(120) DEFAULT '', notas TEXT DEFAULT '', estado VARCHAR(30) NOT NULL DEFAULT 'Programada', veces_reagendada INTEGER DEFAULT 0, fecha_anterior VARCHAR(20) DEFAULT '', hora_anterior VARCHAR(10) DEFAULT '', creado_por VARCHAR(100) DEFAULT '', editado_por VARCHAR(100) DEFAULT '', fecha_creacion TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
      `ALTER TABLE citas ADD COLUMN IF NOT EXISTS taller_id INTEGER DEFAULT 1`,
      `CREATE TABLE IF NOT EXISTS mecanicos (id SERIAL PRIMARY KEY, taller_id INTEGER NOT NULL DEFAULT 1, nombre VARCHAR(120) NOT NULL, especialidad VARCHAR(120) DEFAULT '', telefono VARCHAR(40) DEFAULT '', porcentaje_comision NUMERIC(5,2) DEFAULT 0, activo INTEGER NOT NULL DEFAULT 1, fecha_creacion TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
      `CREATE TABLE IF NOT EXISTS usuarios (id SERIAL PRIMARY KEY, taller_id INTEGER DEFAULT 1, username VARCHAR(50) NOT NULL UNIQUE, password VARCHAR(255) NOT NULL, rol VARCHAR(20) DEFAULT 'empleado', es_principal INTEGER DEFAULT 0, activo INTEGER DEFAULT 1, password_enc TEXT DEFAULT '')`,
      `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS taller_id INTEGER DEFAULT 1`,
      `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS es_principal INTEGER DEFAULT 0`,
      `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS activo INTEGER DEFAULT 1`,
      `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS password_enc TEXT DEFAULT ''`,
      `CREATE TABLE IF NOT EXISTS audit_logs (id SERIAL PRIMARY KEY, taller_id INTEGER, fecha TIMESTAMP DEFAULT CURRENT_TIMESTAMP, usuario VARCHAR(100) NOT NULL, rol VARCHAR(30) DEFAULT '', accion VARCHAR(80) NOT NULL, entidad VARCHAR(60) DEFAULT '', entidad_id VARCHAR(60) DEFAULT '', detalle TEXT DEFAULT '', ip VARCHAR(64) DEFAULT '')`,
      `ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS taller_id INTEGER`,
      `CREATE TABLE IF NOT EXISTS configuracion (id INTEGER PRIMARY KEY, taller_id INTEGER DEFAULT 1, nombre_taller VARCHAR(150) DEFAULT 'Tu Taller Mecánico', subtitulo VARCHAR(200) DEFAULT 'SISTEMA DE ADMINISTRACIÓN AUTOMOTRIZ', telefono VARCHAR(60) DEFAULT '', direccion VARCHAR(255) DEFAULT '', rfc VARCHAR(20) DEFAULT '', razon_social VARCHAR(255) DEFAULT '', regimen_fiscal VARCHAR(120) DEFAULT '', codigo_postal_fiscal VARCHAR(10) DEFAULT '', logo_url TEXT DEFAULT '', logo_public_id VARCHAR(255) DEFAULT '', tema_default VARCHAR(30) DEFAULT 'slate')`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS taller_id INTEGER DEFAULT 1`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS telefono VARCHAR(60) DEFAULT ''`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS direccion VARCHAR(255) DEFAULT ''`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS rfc VARCHAR(20) DEFAULT ''`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS razon_social VARCHAR(255) DEFAULT ''`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS regimen_fiscal VARCHAR(120) DEFAULT ''`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS codigo_postal_fiscal VARCHAR(10) DEFAULT ''`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS logo_url TEXT DEFAULT ''`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS logo_public_id VARCHAR(255) DEFAULT ''`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS tema_default VARCHAR(30) DEFAULT 'slate'`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS comision_mecanico_default NUMERIC(5,2) DEFAULT 0`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS google_maps_review_url TEXT DEFAULT ''`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS acceso_directo_nombre VARCHAR(40) DEFAULT ''`,
      `ALTER TABLE configuracion ADD COLUMN IF NOT EXISTS acceso_directo_url TEXT DEFAULT ''`
    ];

    const comandosIndices = [
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_clientes_taller_telefono ON clientes(taller_id, telefono)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_vehiculos_taller_placas ON vehiculos(taller_id, placas)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_configuracion_taller ON configuracion(taller_id)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_usuarios_username_lower ON usuarios(LOWER(username))`,
      `CREATE INDEX IF NOT EXISTS idx_clientes_taller ON clientes(taller_id)`,
      `CREATE INDEX IF NOT EXISTS idx_clientes_nombre ON clientes(nombre)`,
      `CREATE INDEX IF NOT EXISTS idx_clientes_flotilla ON clientes(es_flotilla)`,
      `CREATE INDEX IF NOT EXISTS idx_vehiculos_taller ON vehiculos(taller_id)`,
      `CREATE INDEX IF NOT EXISTS idx_vehiculos_cliente ON vehiculos(cliente_id)`,
      `CREATE INDEX IF NOT EXISTS idx_vehiculos_placas ON vehiculos(placas)`,
      `CREATE INDEX IF NOT EXISTS idx_vehiculos_vin ON vehiculos(vin)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_taller ON servicios(taller_id)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_vehiculo ON servicios(vehiculo_id)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_estado ON servicios(estado)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_fecha ON servicios(fecha)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_proximo ON servicios(proximo_servicio_fecha)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_mecanico ON servicios(mecanico_asignado)`,
      `CREATE INDEX IF NOT EXISTS idx_inventario_taller ON inventario(taller_id)`,
      `CREATE INDEX IF NOT EXISTS idx_inventario_nombre ON inventario(nombre)`,
      `CREATE INDEX IF NOT EXISTS idx_paquetes_taller ON paquetes_servicio(taller_id)`,
      `CREATE INDEX IF NOT EXISTS idx_pagos_taller ON pagos_servicio(taller_id)`,
      `CREATE INDEX IF NOT EXISTS idx_pagos_servicio ON pagos_servicio(servicio_id)`,
      `CREATE INDEX IF NOT EXISTS idx_pagos_fecha ON pagos_servicio(fecha)`,
      `CREATE INDEX IF NOT EXISTS idx_gastos_taller ON gastos_taller(taller_id)`,
      `CREATE INDEX IF NOT EXISTS idx_gastos_fecha ON gastos_taller(fecha)`,
      `CREATE INDEX IF NOT EXISTS idx_gastos_categoria ON gastos_taller(categoria)`,
      `CREATE INDEX IF NOT EXISTS idx_gastos_servicio ON gastos_taller(servicio_id)`,
      `CREATE INDEX IF NOT EXISTS idx_gastos_vehiculo ON gastos_taller(vehiculo_id)`,
      `CREATE INDEX IF NOT EXISTS idx_citas_taller ON citas(taller_id)`,
      `CREATE INDEX IF NOT EXISTS idx_citas_fecha ON citas(fecha)`,
      `CREATE INDEX IF NOT EXISTS idx_citas_estado ON citas(estado)`,
      `CREATE INDEX IF NOT EXISTS idx_citas_cliente ON citas(cliente_id)`,
      `CREATE INDEX IF NOT EXISTS idx_citas_vehiculo ON citas(vehiculo_id)`,
      `CREATE INDEX IF NOT EXISTS idx_citas_estado_fecha ON citas(estado, fecha, hora)`,
      `CREATE INDEX IF NOT EXISTS idx_mecanicos_taller ON mecanicos(taller_id)`,
      `CREATE INDEX IF NOT EXISTS idx_usuarios_taller ON usuarios(taller_id)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_estado_fecha ON servicios(estado, fecha, id)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_vehiculo_fecha ON servicios(vehiculo_id, fecha, id)`,
      `CREATE INDEX IF NOT EXISTS idx_servicios_fecha_entrega ON servicios(fecha_entrega)`,
      `CREATE INDEX IF NOT EXISTS idx_audit_logs_taller ON audit_logs(taller_id)`,
      `CREATE INDEX IF NOT EXISTS idx_audit_logs_fecha ON audit_logs(fecha)`,
      `CREATE INDEX IF NOT EXISTS idx_audit_logs_entidad ON audit_logs(entidad)`,
      `CREATE INDEX IF NOT EXISTS idx_susc_estado ON suscripciones_pagos(estado)`,
      `CREATE INDEX IF NOT EXISTS idx_susc_checkout ON suscripciones_pagos(conekta_checkout_id)`,
      `CREATE INDEX IF NOT EXISTS idx_susc_order ON suscripciones_pagos(conekta_order_id)`,
      `CREATE INDEX IF NOT EXISTS idx_susc_taller ON suscripciones_pagos(taller_id)`
    ];

    for (const sql of comandosInit) {
      try {
        await pool.query(sql);
      } catch (err) {
        const upperSql = sql.trim().toUpperCase();
        if (upperSql.startsWith('CREATE TABLE') || (upperSql.startsWith('ALTER TABLE') && err.code !== '42701')) {
          throw err;
        }
        console.error('Aviso verificación PostgreSQL:', err.message);
      }
    }

    // Backfill multi-taller ANTES de crear índices únicos compuestos (evita fallos en migraciones legadas con taller_id NULL)
    await asegurarMigracionMultiTaller();

    for (const sql of comandosIndices) {
      try {
        await pool.query(sql);
      } catch (err) {
        console.error('Aviso creación índice PostgreSQL:', err.message);
      }
    }

    console.log('PostgreSQL: Conexión, tablas multi-taller e índices verificados sin alterar datos existentes.');
    await crearAdminPorDefecto();
    await crearSuperAdminPorDefecto();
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
        db.run(`CREATE TABLE IF NOT EXISTS talleres (id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL, slug TEXT DEFAULT '', activo INTEGER NOT NULL DEFAULT 1, onboarding_completado INTEGER NOT NULL DEFAULT 0, notas TEXT DEFAULT '', motivo_bloqueo TEXT DEFAULT '', fecha_creacion DATETIME DEFAULT CURRENT_TIMESTAMP)`);
        db.run(`ALTER TABLE talleres ADD COLUMN plan_codigo TEXT DEFAULT 'manual'`, () => {});
        db.run(`ALTER TABLE talleres ADD COLUMN plan_nombre TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE talleres ADD COLUMN plan_monto REAL DEFAULT 0`, () => {});
        db.run(`ALTER TABLE talleres ADD COLUMN suscripcion_estado TEXT DEFAULT 'activa'`, () => {});
        db.run(`ALTER TABLE talleres ADD COLUMN suscripcion_inicio TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE talleres ADD COLUMN suscripcion_fin TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE talleres ADD COLUMN titular_nombre TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE talleres ADD COLUMN titular_telefono TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE talleres ADD COLUMN titular_email TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE talleres ADD COLUMN conekta_order_id TEXT DEFAULT ''`, () => {});
        db.run(`CREATE TABLE IF NOT EXISTS suscripciones_pagos (id INTEGER PRIMARY KEY AUTOINCREMENT, token_publico TEXT NOT NULL UNIQUE, plan_codigo TEXT NOT NULL, plan_nombre TEXT NOT NULL, monto_mxn REAL NOT NULL DEFAULT 0, monto_centavos INTEGER NOT NULL DEFAULT 0, estado TEXT NOT NULL DEFAULT 'pendiente', modo_checkout TEXT DEFAULT 'api', conekta_checkout_id TEXT DEFAULT '', conekta_order_id TEXT DEFAULT '', conekta_event_id TEXT DEFAULT '', metodo_pago_conekta TEXT DEFAULT '', checkout_url TEXT DEFAULT '', comprador_nombre TEXT DEFAULT '', comprador_telefono TEXT DEFAULT '', comprador_email TEXT DEFAULT '', taller_id INTEGER, usuario_admin TEXT DEFAULT '', fecha_pago TEXT DEFAULT '', fecha_activacion TEXT DEFAULT '', fecha_creacion DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (taller_id) REFERENCES talleres(id) ON DELETE SET NULL)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_susc_estado ON suscripciones_pagos(estado)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_susc_checkout ON suscripciones_pagos(conekta_checkout_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_susc_order ON suscripciones_pagos(conekta_order_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_susc_taller ON suscripciones_pagos(taller_id)`);
        db.run(`CREATE TABLE IF NOT EXISTS plataforma_config (clave TEXT PRIMARY KEY, valor TEXT DEFAULT '', actualizado_en DATETIME DEFAULT CURRENT_TIMESTAMP)`);
        db.run(`CREATE TABLE IF NOT EXISTS clientes (id INTEGER PRIMARY KEY AUTOINCREMENT, taller_id INTEGER NOT NULL DEFAULT 1, nombre TEXT NOT NULL, telefono TEXT NOT NULL, email TEXT, notas TEXT, fecha_registro DATETIME DEFAULT CURRENT_TIMESTAMP, UNIQUE(taller_id, telefono))`);
        db.run(`ALTER TABLE clientes ADD COLUMN taller_id INTEGER DEFAULT 1`, () => {});
        db.run(`ALTER TABLE clientes ADD COLUMN rfc TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE clientes ADD COLUMN razon_social TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE clientes ADD COLUMN regimen_fiscal TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE clientes ADD COLUMN codigo_postal_fiscal TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE clientes ADD COLUMN uso_cfdi TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE clientes ADD COLUMN es_flotilla INTEGER DEFAULT 0`, () => {});
        db.run(`ALTER TABLE clientes ADD COLUMN empresa_contacto TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE clientes ADD COLUMN limite_credito REAL DEFAULT 0`, () => {});
        db.run(`ALTER TABLE clientes ADD COLUMN dias_credito INTEGER DEFAULT 0`, () => {});
        db.run(`CREATE TABLE IF NOT EXISTS vehiculos (id INTEGER PRIMARY KEY AUTOINCREMENT, taller_id INTEGER NOT NULL DEFAULT 1, cliente_id INTEGER NOT NULL, marca TEXT NOT NULL, modelo TEXT NOT NULL, anio INTEGER NOT NULL, placas TEXT NOT NULL, kilometraje INTEGER DEFAULT 0, UNIQUE(taller_id, placas), FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE CASCADE)`);
        db.run(`ALTER TABLE vehiculos ADD COLUMN taller_id INTEGER DEFAULT 1`, () => {});
        db.run(`ALTER TABLE vehiculos ADD COLUMN vin TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE vehiculos ADD COLUMN motor TEXT DEFAULT ''`, () => {});
        db.run(`CREATE TABLE IF NOT EXISTS servicios (id INTEGER PRIMARY KEY AUTOINCREMENT, taller_id INTEGER NOT NULL DEFAULT 1, vehiculo_id INTEGER NOT NULL, fecha TEXT NOT NULL, diagnostico TEXT NOT NULL, trabajo_realizado TEXT, costo_piezas REAL DEFAULT 0, costo_mano_obra REAL DEFAULT 0, estado TEXT DEFAULT 'En Proceso', refacciones TEXT, creado_por TEXT, editado_por TEXT, proximo_servicio_fecha TEXT, proximo_servicio_km INTEGER DEFAULT 0, proximo_motivo TEXT, aviso_enviado INTEGER DEFAULT 0, kilometraje_ingreso INTEGER DEFAULT 0, evidencias TEXT DEFAULT '[]', mecanico_asignado TEXT DEFAULT '', stock_descontado INTEGER DEFAULT 0, FOREIGN KEY (vehiculo_id) REFERENCES vehiculos(id) ON DELETE CASCADE)`);
        db.run(`ALTER TABLE servicios ADD COLUMN taller_id INTEGER DEFAULT 1`, () => {});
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
        db.run(`ALTER TABLE servicios ADD COLUMN descuento REAL DEFAULT 0`, () => {});
        db.run(`ALTER TABLE servicios ADD COLUMN aplicar_iva INTEGER DEFAULT 0`, () => {});
        db.run(`ALTER TABLE servicios ADD COLUMN tasa_iva REAL DEFAULT 16`, () => {});
        db.run(`ALTER TABLE servicios ADD COLUMN monto_iva REAL DEFAULT 0`, () => {});
        db.run(`CREATE TABLE IF NOT EXISTS inventario (id INTEGER PRIMARY KEY AUTOINCREMENT, taller_id INTEGER NOT NULL DEFAULT 1, codigo TEXT DEFAULT '', nombre TEXT NOT NULL, categoria TEXT DEFAULT 'General', precio REAL NOT NULL DEFAULT 0, cantidad INTEGER NOT NULL DEFAULT 0, stock_minimo INTEGER DEFAULT 3, fecha_actualizacion DATETIME DEFAULT CURRENT_TIMESTAMP)`);
        db.run(`ALTER TABLE inventario ADD COLUMN taller_id INTEGER DEFAULT 1`, () => {});
        db.run(`CREATE TABLE IF NOT EXISTS paquetes_servicio (id INTEGER PRIMARY KEY AUTOINCREMENT, taller_id INTEGER NOT NULL DEFAULT 1, nombre TEXT NOT NULL, descripcion_diagnostico TEXT DEFAULT '', trabajo_realizado TEXT DEFAULT '', costo_mano_obra REAL DEFAULT 0, refacciones TEXT DEFAULT '[]', proximo_meses INTEGER DEFAULT 0, proximo_km_delta INTEGER DEFAULT 0, proximo_motivo TEXT DEFAULT '', fecha_actualizacion DATETIME DEFAULT CURRENT_TIMESTAMP)`);
        db.run(`ALTER TABLE paquetes_servicio ADD COLUMN taller_id INTEGER DEFAULT 1`, () => {});
        db.run(`CREATE TABLE IF NOT EXISTS pagos_servicio (id INTEGER PRIMARY KEY AUTOINCREMENT, taller_id INTEGER NOT NULL DEFAULT 1, servicio_id INTEGER NOT NULL, fecha TEXT NOT NULL, monto REAL NOT NULL DEFAULT 0, metodo_pago TEXT DEFAULT 'Efectivo', referencia TEXT DEFAULT '', notas TEXT DEFAULT '', registrado_por TEXT DEFAULT '', fecha_creacion DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (servicio_id) REFERENCES servicios(id) ON DELETE CASCADE)`);
        db.run(`ALTER TABLE pagos_servicio ADD COLUMN taller_id INTEGER DEFAULT 1`, () => {});
        db.run(`CREATE TABLE IF NOT EXISTS mecanicos (id INTEGER PRIMARY KEY AUTOINCREMENT, taller_id INTEGER NOT NULL DEFAULT 1, nombre TEXT NOT NULL, especialidad TEXT DEFAULT '', telefono TEXT DEFAULT '', porcentaje_comision REAL DEFAULT 0, activo INTEGER NOT NULL DEFAULT 1, fecha_creacion DATETIME DEFAULT CURRENT_TIMESTAMP)`);
        db.run(`CREATE TABLE IF NOT EXISTS configuracion (id INTEGER PRIMARY KEY, taller_id INTEGER DEFAULT 1, nombre_taller TEXT DEFAULT 'Tu Taller Mecánico', subtitulo TEXT DEFAULT 'SISTEMA DE ADMINISTRACIÓN AUTOMOTRIZ', telefono TEXT DEFAULT '', direccion TEXT DEFAULT '', rfc TEXT DEFAULT '', razon_social TEXT DEFAULT '', regimen_fiscal TEXT DEFAULT '', codigo_postal_fiscal TEXT DEFAULT '', logo_url TEXT DEFAULT '', logo_public_id TEXT DEFAULT '', tema_default TEXT DEFAULT 'slate')`);
        db.run(`ALTER TABLE configuracion ADD COLUMN taller_id INTEGER DEFAULT 1`, () => {});
        db.run(`ALTER TABLE configuracion ADD COLUMN telefono TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE configuracion ADD COLUMN direccion TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE configuracion ADD COLUMN rfc TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE configuracion ADD COLUMN razon_social TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE configuracion ADD COLUMN regimen_fiscal TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE configuracion ADD COLUMN codigo_postal_fiscal TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE configuracion ADD COLUMN logo_url TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE configuracion ADD COLUMN logo_public_id TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE configuracion ADD COLUMN tema_default TEXT DEFAULT 'slate'`, () => {});
        db.run(`ALTER TABLE configuracion ADD COLUMN comision_mecanico_default REAL DEFAULT 0`, () => {});
        db.run(`ALTER TABLE configuracion ADD COLUMN google_maps_review_url TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE configuracion ADD COLUMN acceso_directo_nombre TEXT DEFAULT ''`, () => {});
        db.run(`ALTER TABLE configuracion ADD COLUMN acceso_directo_url TEXT DEFAULT ''`, () => {});
        db.run(`CREATE UNIQUE INDEX IF NOT EXISTS uq_clientes_taller_telefono ON clientes(taller_id, telefono)`);
        db.run(`CREATE UNIQUE INDEX IF NOT EXISTS uq_vehiculos_taller_placas ON vehiculos(taller_id, placas)`);
        db.run(`CREATE UNIQUE INDEX IF NOT EXISTS uq_configuracion_taller ON configuracion(taller_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_clientes_taller ON clientes(taller_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_clientes_nombre ON clientes(nombre)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_clientes_flotilla ON clientes(es_flotilla)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_vehiculos_taller ON vehiculos(taller_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_vehiculos_cliente ON vehiculos(cliente_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_vehiculos_placas ON vehiculos(placas)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_vehiculos_vin ON vehiculos(vin)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_taller ON servicios(taller_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_vehiculo ON servicios(vehiculo_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_estado ON servicios(estado)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_fecha ON servicios(fecha)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_proximo ON servicios(proximo_servicio_fecha)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_mecanico ON servicios(mecanico_asignado)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_inventario_taller ON inventario(taller_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_inventario_nombre ON inventario(nombre)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_paquetes_taller ON paquetes_servicio(taller_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_pagos_taller ON pagos_servicio(taller_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_pagos_servicio ON pagos_servicio(servicio_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_pagos_fecha ON pagos_servicio(fecha)`);
        db.run(`CREATE TABLE IF NOT EXISTS gastos_taller (id INTEGER PRIMARY KEY AUTOINCREMENT, taller_id INTEGER NOT NULL DEFAULT 1, fecha TEXT NOT NULL, categoria TEXT NOT NULL DEFAULT 'Administrativo y Otros', concepto TEXT NOT NULL, motivo TEXT NOT NULL DEFAULT '', monto REAL NOT NULL DEFAULT 0, metodo_pago TEXT DEFAULT 'Efectivo', proveedor TEXT DEFAULT '', comprobante TEXT DEFAULT '', servicio_id INTEGER, vehiculo_id INTEGER, vehiculo_referencia TEXT DEFAULT '', responsable TEXT DEFAULT '', registrado_por TEXT DEFAULT '', editado_por TEXT DEFAULT '', fecha_registro DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (servicio_id) REFERENCES servicios(id) ON DELETE SET NULL, FOREIGN KEY (vehiculo_id) REFERENCES vehiculos(id) ON DELETE SET NULL)`);
        db.run(`ALTER TABLE gastos_taller ADD COLUMN taller_id INTEGER DEFAULT 1`, () => {});
        db.run(`CREATE INDEX IF NOT EXISTS idx_gastos_taller ON gastos_taller(taller_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_gastos_fecha ON gastos_taller(fecha)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_gastos_categoria ON gastos_taller(categoria)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_gastos_servicio ON gastos_taller(servicio_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_gastos_vehiculo ON gastos_taller(vehiculo_id)`);
        db.run(`CREATE TABLE IF NOT EXISTS citas (id INTEGER PRIMARY KEY AUTOINCREMENT, taller_id INTEGER NOT NULL DEFAULT 1, cliente_id INTEGER, vehiculo_id INTEGER, cliente_nombre TEXT NOT NULL, cliente_telefono TEXT NOT NULL, vehiculo_desc TEXT DEFAULT '', placas TEXT DEFAULT '', fecha TEXT NOT NULL, hora TEXT NOT NULL, motivo TEXT NOT NULL, mecanico_asignado TEXT DEFAULT '', notas TEXT DEFAULT '', estado TEXT NOT NULL DEFAULT 'Programada', veces_reagendada INTEGER DEFAULT 0, fecha_anterior TEXT DEFAULT '', hora_anterior TEXT DEFAULT '', creado_por TEXT DEFAULT '', editado_por TEXT DEFAULT '', fecha_creacion DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE SET NULL, FOREIGN KEY (vehiculo_id) REFERENCES vehiculos(id) ON DELETE SET NULL)`);
        db.run(`ALTER TABLE citas ADD COLUMN taller_id INTEGER DEFAULT 1`, () => {});
        db.run(`CREATE INDEX IF NOT EXISTS idx_citas_taller ON citas(taller_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_citas_fecha ON citas(fecha)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_citas_estado ON citas(estado)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_citas_cliente ON citas(cliente_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_citas_vehiculo ON citas(vehiculo_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_citas_estado_fecha ON citas(estado, fecha, hora)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_mecanicos_taller ON mecanicos(taller_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_estado_fecha ON servicios(estado, fecha, id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_vehiculo_fecha ON servicios(vehiculo_id, fecha, id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_servicios_fecha_entrega ON servicios(fecha_entrega)`);
        db.run(`CREATE TABLE IF NOT EXISTS audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, taller_id INTEGER, fecha DATETIME DEFAULT CURRENT_TIMESTAMP, usuario TEXT NOT NULL, rol TEXT DEFAULT '', accion TEXT NOT NULL, entidad TEXT DEFAULT '', entidad_id TEXT DEFAULT '', detalle TEXT DEFAULT '', ip TEXT DEFAULT '')`);
        db.run(`ALTER TABLE audit_logs ADD COLUMN taller_id INTEGER`, () => {});
        db.run(`CREATE INDEX IF NOT EXISTS idx_audit_logs_taller ON audit_logs(taller_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_audit_logs_fecha ON audit_logs(fecha)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_audit_logs_entidad ON audit_logs(entidad)`);
        db.run(`CREATE TABLE IF NOT EXISTS usuarios (id INTEGER PRIMARY KEY AUTOINCREMENT, taller_id INTEGER DEFAULT 1, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL, rol TEXT DEFAULT 'empleado', es_principal INTEGER DEFAULT 0, activo INTEGER DEFAULT 1, password_enc TEXT DEFAULT '')`);
        db.run(`ALTER TABLE usuarios ADD COLUMN taller_id INTEGER DEFAULT 1`, () => {});
        db.run(`ALTER TABLE usuarios ADD COLUMN es_principal INTEGER DEFAULT 0`, () => {});
        db.run(`ALTER TABLE usuarios ADD COLUMN activo INTEGER DEFAULT 1`, () => {});
        db.run(`ALTER TABLE usuarios ADD COLUMN password_enc TEXT DEFAULT ''`, () => {});
        db.run(`CREATE UNIQUE INDEX IF NOT EXISTS uq_usuarios_username_lower ON usuarios(LOWER(username))`, () => {});
        db.run(`CREATE INDEX IF NOT EXISTS idx_usuarios_taller ON usuarios(taller_id)`, (err) => {
          if (err) return reject(err);
          asegurarMigracionMultiTaller()
            .then(() => crearAdminPorDefecto())
            .then(() => crearSuperAdminPorDefecto())
            .then(() => inicializarConfiguracion())
            .then(() => {
              console.log(`SQLite (${dbPath}): Tablas multi-taller, claves foráneas, índices y configuración verificados.`);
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

async function asegurarMigracionMultiTaller() {
  try {
    const talleresExist = await queryDB('SELECT id FROM talleres ORDER BY id ASC LIMIT 1');
    const supersExist = await queryDB(`SELECT id FROM usuarios WHERE rol = 'superadmin' LIMIT 1`);
    // Solo crear Taller #1 en instalaciones nuevas o migraciones pre-v2.5 (cuando aún no existe superadmin)
    if (talleresExist.length === 0 && supersExist.length === 0) {
      let nombreInicial = CONFIG_DEFAULT.nombre_taller;
      try {
        const cfg = await queryDB('SELECT nombre_taller FROM configuracion WHERE id = $1', [1]);
        if (cfg.length > 0 && String(cfg[0].nombre_taller || '').trim()) {
          nombreInicial = String(cfg[0].nombre_taller).trim();
        }
      } catch (e) {}

      await execDB(
        `INSERT INTO talleres (id, nombre, slug, activo, onboarding_completado, notas)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [1, nombreInicial, 'taller-principal', 1, 1, 'Taller principal inicial']
      );

      if (usePostgres) {
        await queryDB(
          `SELECT setval(pg_get_serial_sequence('talleres', 'id'), COALESCE((SELECT MAX(id) FROM talleres), 1), true)`
        );
      }
      console.log(`Multi-Taller: Taller #1 ("${nombreInicial}") inicializado sin alterar datos existentes.`);
    }

    // Backfill seguro para datos legados sin taller_id (idempotente)
    const tablasTenant = [
      'clientes',
      'vehiculos',
      'servicios',
      'pagos_servicio',
      'gastos_taller',
      'citas',
      'inventario',
      'paquetes_servicio',
      'mecanicos'
    ];
    for (const tabla of tablasTenant) {
      await execDB(`UPDATE ${tabla} SET taller_id = 1 WHERE taller_id IS NULL`);
    }
    await execDB(`UPDATE configuracion SET taller_id = id WHERE taller_id IS NULL`);
    await execDB(`UPDATE usuarios SET taller_id = 1 WHERE taller_id IS NULL AND rol != 'superadmin'`);
    await execDB(`UPDATE usuarios SET activo = 1 WHERE activo IS NULL`);
    await execDB(`UPDATE usuarios SET es_principal = 0 WHERE es_principal IS NULL`);

    // Normalización no destructiva de estados legados de citas hacia el flujo simplificado (Programada / Cumplida / No cumplida)
    await execDB(`UPDATE citas SET estado = 'Programada' WHERE estado = 'Aprobada'`);
    await execDB(`UPDATE citas SET estado = 'No cumplida' WHERE estado IN ('No llegó', 'Cancelada')`);

    // Limpieza defensiva de posibles pagos huérfanos cuyo servicio ya no exista (nunca toca pagos de órdenes activas)
    await execDB(`DELETE FROM pagos_servicio WHERE servicio_id NOT IN (SELECT id FROM servicios)`);

    // Asegurar que Taller #1 (si existe) tenga un admin principal marcado si ya existe usuario admin
    const taller1 = await queryDB('SELECT id FROM talleres WHERE id = 1 LIMIT 1');
    if (taller1.length > 0) {
      const principalT1 = await queryDB(
        `SELECT id FROM usuarios WHERE taller_id = 1 AND rol = 'admin' AND es_principal = 1 LIMIT 1`
      );
      if (principalT1.length === 0) {
        const primerAdmin = await queryDB(
          `SELECT id FROM usuarios WHERE taller_id = 1 AND rol = 'admin' ORDER BY id ASC LIMIT 1`
        );
        if (primerAdmin.length > 0) {
          await execDB(`UPDATE usuarios SET es_principal = 1 WHERE id = $1`, [primerAdmin[0].id]);
        }
      }
    }
  } catch (err) {
    console.error('Error en migración segura multi-taller:', err.message);
  }
}

async function crearAdminPorDefecto() {
  try {
    const taller1 = await queryDB('SELECT id FROM talleres WHERE id = 1 LIMIT 1');
    if (taller1.length === 0) return;
    const users = await queryDB(`SELECT id FROM usuarios WHERE rol != 'superadmin' LIMIT 1`);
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
      const passEnc = cifrarPasswordVault(passwordInicial);
      await queryDB(
        `INSERT INTO usuarios (taller_id, username, password, rol, es_principal, activo, password_enc)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [1, 'admin', hash, 'admin', 1, 1, passEnc]
      );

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

async function crearSuperAdminPorDefecto() {
  try {
    const supers = await queryDB(`SELECT id FROM usuarios WHERE rol = 'superadmin' LIMIT 1`);
    if (supers.length === 0) {
      const envPass = String(process.env.SUPERADMIN_INITIAL_PASSWORD || '').trim();
      let passFinal = envPass;
      let generadaAleatoria = false;

      if (ES_PRODUCCION) {
        if (!passFinal || passFinal === 'SuperAdmin2026!' || passFinal.length < 10) {
          passFinal = crypto.randomBytes(15).toString('base64url');
          generadaAleatoria = true;
        }
      } else if (!passFinal) {
        passFinal = 'SuperAdmin2026!';
      }

      const hash = await bcrypt.hash(passFinal, 10);
      await queryDB(
        `INSERT INTO usuarios (taller_id, username, password, rol, es_principal, activo, password_enc)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [null, SUPERADMIN_USERNAME, hash, 'superadmin', 1, 1, '']
      );
      if (envPass && !generadaAleatoria) {
        console.log(`Super-Administrador creado (User: ${SUPERADMIN_USERNAME} | Contraseña definida por SUPERADMIN_INITIAL_PASSWORD).`);
      } else if (generadaAleatoria) {
        console.warn('========================================================================');
        console.warn(`SUPER-ADMIN INICIAL CREADO EN PRODUCCIÓN: Usuario "${SUPERADMIN_USERNAME}"`);
        console.warn(`Contraseña aleatoria única generada: ${passFinal}`);
        console.warn('Define SUPERADMIN_INITIAL_PASSWORD (>= 10 caracteres) o cámbiala al iniciar sesión.');
        console.warn('========================================================================');
      } else {
        console.warn('========================================================================');
        console.warn(`SUPER-ADMIN LOCAL (DEV): Usuario "${SUPERADMIN_USERNAME}" | Contraseña temporal: ${passFinal}`);
        console.warn('========================================================================');
      }
    }
  } catch (error) {
    console.error('Error comprobando Super-Administrador inicial:', error.message);
  }
}

async function inicializarConfiguracion() {
  try {
    const taller1 = await queryDB('SELECT id FROM talleres WHERE id = 1 LIMIT 1');
    if (taller1.length === 0) return;
    const rows = await queryDB('SELECT id FROM configuracion WHERE taller_id = $1 OR id = $1', [1]);
    if (rows.length === 0) {
      await queryDB(
        `INSERT INTO configuracion (id, taller_id, nombre_taller, subtitulo, telefono, direccion, logo_url, logo_public_id, tema_default)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          1,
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

async function actualizarKilometrajeVehiculoSiMayor(vehiculoId, kmIngreso, runner = null, tallerId = null) {
  const tId = parseInt(tallerId, 10);
  if (!vehiculoId || !kmIngreso || kmIngreso <= 0 || Number.isNaN(tId) || tId <= 0) return;
  try {
    const fn = runner ? runner.query : queryDB;
    await fn(
      'UPDATE vehiculos SET kilometraje = $1 WHERE id = $2 AND taller_id = $3 AND COALESCE(kilometraje, 0) < $4',
      [kmIngreso, vehiculoId, tId, kmIngreso]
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
