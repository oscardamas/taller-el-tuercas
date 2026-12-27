const express = require('express');
const { queryDB, execDB, withTransaction } = require('../db');
const {
  verificarToken,
  verificarTallerSinOnboarding,
  verificarAdminSinOnboarding,
  verificarTaller,
  verificarAdmin
} = require('../middleware/auth');
const { normalizarTema, CONFIG_DEFAULT, CODIGO_PAIS_WHATSAPP, APP_DOMAIN } = require('../config/env');
const {
  esUrlImagenSegura,
  esUrlHttpSegura,
  esPublicIdLogoValido,
  esTelefonoValido,
  normalizarRFC,
  parseNumeroNoNegativo,
  parseEnteroNoNegativo
} = require('../utils/validators');
const { cloudinaryConfigurado, destruirPublicIdSeguro } = require('../services/cloudinary.service');
const { registrarAuditoria } = require('../services/audit.service');

const router = express.Router();

function crearSlug(texto) {
  return String(texto || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

const PAQUETES_BASICOS_SUGERIDOS = [
  {
    codigo: 'afinacion',
    icono: '🔧',
    recomendado: true,
    nombre: 'Afinación Mayor / Menor',
    descripcion_diagnostico: 'Servicio preventivo de afinación completa',
    trabajo_realizado: 'Cambio de aceite de motor, filtro de aceite, filtro de aire, bujías y revisión general de niveles y bandas.',
    costo_mano_obra: 650,
    proximo_meses: 6,
    proximo_km_delta: 10000,
    proximo_motivo: 'Próxima afinación y cambio de aceite'
  },
  {
    codigo: 'frenos',
    icono: '🛑',
    recomendado: true,
    nombre: 'Servicio de Frenos',
    descripcion_diagnostico: 'Revisión y mantenimiento del sistema de frenos',
    trabajo_realizado: 'Cambio de balatas, limpieza y ajuste de calipers, inspección de discos y nivel de líquido de frenos.',
    costo_mano_obra: 550,
    proximo_meses: 6,
    proximo_km_delta: 10000,
    proximo_motivo: 'Revisión preventiva de balatas y frenos'
  },
  {
    codigo: 'diagnostico',
    icono: '💻',
    recomendado: true,
    nombre: 'Diagnóstico Computarizado OBD-II',
    descripcion_diagnostico: 'Escaneo electrónico y diagnóstico de fallas',
    trabajo_realizado: 'Escaneo completo de módulos OBD-II, lectura y análisis de códigos DTC, pruebas de sensores y reporte técnico.',
    costo_mano_obra: 350,
    proximo_meses: 0,
    proximo_km_delta: 0,
    proximo_motivo: ''
  },
  {
    codigo: 'cambio_aceite',
    icono: '🛢️',
    recomendado: false,
    nombre: 'Cambio de Aceite y Filtros',
    descripcion_diagnostico: 'Servicio express de lubricación y niveles',
    trabajo_realizado: 'Drenado de aceite usado, instalación de filtro nuevo, llenado de aceite recomendado e inspección visual de fugas y fluidos.',
    costo_mano_obra: 300,
    proximo_meses: 6,
    proximo_km_delta: 8000,
    proximo_motivo: 'Próximo cambio de aceite de motor'
  },
  {
    codigo: 'suspension',
    icono: '🚗',
    recomendado: false,
    nombre: 'Revisión de Suspensión y Dirección',
    descripcion_diagnostico: 'Inspección y ajuste de tren delantero y trasero',
    trabajo_realizado: 'Revisión de amortiguadores, rótulas, terminales, bujes, horquillas y prueba de manejo para eliminar ruidos y vibraciones.',
    costo_mano_obra: 450,
    proximo_meses: 12,
    proximo_km_delta: 15000,
    proximo_motivo: 'Revisión preventiva de suspensión y dirección'
  }
];

// Estado del asistente inicial de configuración (Onboarding) del taller actual
router.get('/api/onboarding/estado', verificarToken, verificarTallerSinOnboarding, async (req, res) => {
  try {
    const [tRows, cfgRows, mecsRows] = await Promise.all([
      queryDB('SELECT id, nombre, onboarding_completado FROM talleres WHERE id = $1', [req.tallerId]),
      queryDB('SELECT * FROM configuracion WHERE taller_id = $1 LIMIT 1', [req.tallerId]),
      queryDB('SELECT id, nombre, especialidad, telefono, porcentaje_comision FROM mecanicos WHERE taller_id = $1 AND activo = 1 ORDER BY id ASC', [req.tallerId])
    ]);

    const taller = tRows[0] || { id: req.tallerId, nombre: req.usuario.taller_nombre, onboarding_completado: 0 };
    const cfg = cfgRows[0] || CONFIG_DEFAULT;

    res.json({
      taller_id: req.tallerId,
      taller_nombre: taller.nombre,
      usuario_actual: req.usuario.username || '',
      cloudinary_activo: Boolean(cloudinaryConfigurado),
      onboarding_completado: Number(taller.onboarding_completado) === 1,
      es_admin: req.usuario.rol === 'admin',
      config: {
        nombre_taller: cfg.nombre_taller || taller.nombre || CONFIG_DEFAULT.nombre_taller,
        subtitulo: cfg.subtitulo || CONFIG_DEFAULT.subtitulo,
        telefono: cfg.telefono || '',
        direccion: cfg.direccion || '',
        rfc: cfg.rfc || '',
        razon_social: cfg.razon_social || '',
        regimen_fiscal: cfg.regimen_fiscal || '',
        codigo_postal_fiscal: cfg.codigo_postal_fiscal || '',
        logo_url: cfg.logo_url || '',
        logo_public_id: cfg.logo_public_id || '',
        tema_default: normalizarTema(cfg.tema_default),
        comision_mecanico_default: Number(cfg.comision_mecanico_default) || 0,
        google_maps_review_url: cfg.google_maps_review_url || ''
      },
      mecanicos: mecsRows,
      paquetes_sugeridos: PAQUETES_BASICOS_SUGERIDOS
    });
  } catch (err) {
    console.error('Error en GET /api/onboarding/estado:', err.message);
    res.status(500).json({ error: 'Error al consultar el estado de configuración inicial.' });
  }
});

// Completar asistente de primer acceso del taller (solo admin del taller, transaccional, una sola vez)
router.post('/api/onboarding/completar', verificarToken, verificarAdminSinOnboarding, async (req, res) => {
  const nombre_taller = String(req.body.nombre_taller || '').trim().slice(0, 150);
  const subtitulo = String(req.body.subtitulo || '').trim().slice(0, 200) || CONFIG_DEFAULT.subtitulo;
  const telefono = String(req.body.telefono || '').trim().slice(0, 60);
  const direccion = String(req.body.direccion || '').trim().slice(0, 255);
  const rfc = normalizarRFC(req.body.rfc);
  const razon_social = String(req.body.razon_social || '').trim().slice(0, 255);
  const regimen_fiscal = String(req.body.regimen_fiscal || '').trim().slice(0, 120);
  const codigo_postal_fiscal = String(req.body.codigo_postal_fiscal || '').trim().replace(/\D/g, '').slice(0, 10);
  const logo_url = String(req.body.logo_url || '').trim();
  const logo_public_id = String(req.body.logo_public_id || '').trim().slice(0, 255);
  const tema_default = normalizarTema(req.body.tema_default);
  const comision_mecanico_default = parseNumeroNoNegativo(req.body.comision_mecanico_default, 0, 100);
  const google_maps_review_url = String(req.body.google_maps_review_url || '').trim().slice(0, 500);

  if (!nombre_taller || nombre_taller.length < 2) {
    return res.status(400).json({ error: 'El nombre del taller es obligatorio.' });
  }
  if (telefono && !esTelefonoValido(telefono)) {
    return res.status(400).json({ error: 'Si ingresas teléfono del taller, debe tener al menos 10 dígitos válidos (o dejarse vacío).' });
  }
  if (codigo_postal_fiscal && codigo_postal_fiscal.length !== 5) {
    return res.status(400).json({ error: 'El Código Postal fiscal debe tener 5 dígitos (o dejarse vacío).' });
  }
  if (rfc && (rfc.length < 12 || rfc.length > 13)) {
    return res.status(400).json({ error: 'El RFC debe tener 12 caracteres (Moral) o 13 (Física), o dejarse vacío.' });
  }
  if (logo_url && !esUrlImagenSegura(logo_url)) {
    return res.status(400).json({ error: 'La URL del logo no es válida.' });
  }
  if (google_maps_review_url && !esUrlHttpSegura(google_maps_review_url)) {
    return res.status(400).json({ error: 'La URL de reseñas de Google Maps debe iniciar con http:// o https://.' });
  }

  const mecsEntrada = Array.isArray(req.body.mecanicos) ? req.body.mecanicos : [];
  const mecanicosLimpios = mecsEntrada
    .map((m) => ({
      nombre: String(m?.nombre || '').trim().slice(0, 120),
      especialidad: String(m?.especialidad || '').trim().slice(0, 120),
      telefono: String(m?.telefono || '').trim().slice(0, 40),
      porcentaje_comision: parseNumeroNoNegativo(m?.porcentaje_comision, 0, 100)
    }))
    .filter((m) => m.nombre.length >= 2)
    .slice(0, 25);

  const paquetesEntrada = Array.isArray(req.body.paquetes) ? req.body.paquetes : [];
  const paquetesLimpios = paquetesEntrada
    .map((p) => ({
      nombre: String(p?.nombre || '').trim().slice(0, 150),
      descripcion_diagnostico: String(p?.descripcion_diagnostico || '').trim().slice(0, 1000),
      trabajo_realizado: String(p?.trabajo_realizado || '').trim().slice(0, 1000),
      costo_mano_obra: parseNumeroNoNegativo(p?.costo_mano_obra, 0),
      proximo_meses: parseEnteroNoNegativo(p?.proximo_meses, 0),
      proximo_km_delta: parseEnteroNoNegativo(p?.proximo_km_delta, 0),
      proximo_motivo: String(p?.proximo_motivo || '').trim().slice(0, 200)
    }))
    .filter((p) => p.nombre.length >= 2)
    .slice(0, 15);

  if (logo_public_id && !esPublicIdLogoValido(logo_public_id, req.tallerId)) {
    return res.status(400).json({ error: 'ID de logo no válido para este taller.' });
  }
  const logoPublicIdSeguro = logo_public_id ? logo_public_id : '';

  try {
    const resultado = await withTransaction(async (tx) => {
      const tRows = await tx.query('SELECT id, onboarding_completado FROM talleres WHERE id = $1', [req.tallerId]);
      if (tRows.length > 0 && Number(tRows[0].onboarding_completado) === 1) {
        const err = new Error('La configuración inicial de este taller ya fue completada. Usa "Configuración del Taller" para editar.');
        err.statusCode = 409;
        throw err;
      }

      const mecsPrev = await tx.query('SELECT id, nombre FROM mecanicos WHERE taller_id = $1 AND activo = 1', [
        req.tallerId
      ]);
      if (mecsPrev.length === 0 && mecanicosLimpios.length === 0) {
        const err = new Error('Debes registrar al menos un mecánico para comenzar a operar.');
        err.statusCode = 400;
        throw err;
      }

      const cfgPrev = await tx.query('SELECT id, logo_public_id FROM configuracion WHERE taller_id = $1 LIMIT 1', [req.tallerId]);
      const prevLogoPublicId = cfgPrev.length > 0 ? String(cfgPrev[0].logo_public_id || '').trim() : '';
      if (cfgPrev.length === 0) {
        await tx.query(
          `INSERT INTO configuracion (id, taller_id, nombre_taller, subtitulo, telefono, direccion, rfc, razon_social, regimen_fiscal, codigo_postal_fiscal, logo_url, logo_public_id, tema_default, comision_mecanico_default, google_maps_review_url)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
          [
            req.tallerId,
            req.tallerId,
            nombre_taller,
            subtitulo,
            telefono,
            direccion,
            rfc,
            razon_social,
            regimen_fiscal,
            codigo_postal_fiscal,
            logo_url,
            logoPublicIdSeguro,
            tema_default,
            comision_mecanico_default,
            google_maps_review_url
          ]
        );
      } else {
        await tx.exec(
          `UPDATE configuracion
           SET nombre_taller = $1, subtitulo = $2, telefono = $3, direccion = $4,
               rfc = $5, razon_social = $6, regimen_fiscal = $7, codigo_postal_fiscal = $8,
               logo_url = $9, logo_public_id = $10, tema_default = $11,
               comision_mecanico_default = $12, google_maps_review_url = $13
           WHERE taller_id = $14`,
          [
            nombre_taller,
            subtitulo,
            telefono,
            direccion,
            rfc,
            razon_social,
            regimen_fiscal,
            codigo_postal_fiscal,
            logo_url,
            logoPublicIdSeguro,
            tema_default,
            comision_mecanico_default,
            google_maps_review_url,
            req.tallerId
          ]
        );
      }

      const existentesMecSet = new Set(mecsPrev.map((m) => String(m.nombre || '').trim().toLowerCase()));
      let mecsCreados = 0;
      for (const m of mecanicosLimpios) {
        if (!existentesMecSet.has(m.nombre.toLowerCase())) {
          await tx.query(
            `INSERT INTO mecanicos (taller_id, nombre, especialidad, telefono, porcentaje_comision, activo)
             VALUES ($1, $2, $3, $4, $5, 1)`,
            [req.tallerId, m.nombre, m.especialidad, m.telefono, m.porcentaje_comision]
          );
          existentesMecSet.add(m.nombre.toLowerCase());
          mecsCreados += 1;
        }
      }

      const pkgsPrev = await tx.query('SELECT nombre FROM paquetes_servicio WHERE taller_id = $1', [req.tallerId]);
      const existentesPkgSet = new Set(pkgsPrev.map((p) => String(p.nombre || '').trim().toLowerCase()));
      let pkgsCreados = 0;
      for (const p of paquetesLimpios) {
        if (!existentesPkgSet.has(p.nombre.toLowerCase())) {
          await tx.query(
            `INSERT INTO paquetes_servicio (taller_id, nombre, descripcion_diagnostico, trabajo_realizado, costo_mano_obra, refacciones, proximo_meses, proximo_km_delta, proximo_motivo)
             VALUES ($1, $2, $3, $4, $5, '[]', $6, $7, $8)`,
            [
              req.tallerId,
              p.nombre,
              p.descripcion_diagnostico,
              p.trabajo_realizado,
              p.costo_mano_obra,
              p.proximo_meses,
              p.proximo_km_delta,
              p.proximo_motivo
            ]
          );
          existentesPkgSet.add(p.nombre.toLowerCase());
          pkgsCreados += 1;
        }
      }

      await tx.exec('UPDATE talleres SET nombre = $1, slug = $2, onboarding_completado = 1 WHERE id = $3', [
        nombre_taller,
        crearSlug(nombre_taller),
        req.tallerId
      ]);

      return { mecsCreados, pkgsCreados, prevLogoPublicId };
    });

    if (resultado.prevLogoPublicId && resultado.prevLogoPublicId !== logoPublicIdSeguro) {
      destruirPublicIdSeguro(resultado.prevLogoPublicId, 'logo', req.tallerId).catch(() => {});
    }

    await registrarAuditoria({
      req,
      accion: 'ONBOARDING_COMPLETADO',
      entidad: 'configuracion',
      entidad_id: req.tallerId,
      detalle: `Configuración inicial completada para "${nombre_taller}" (${resultado.mecsCreados} mecánico(s), ${resultado.pkgsCreados} paquete(s)).`
    });

    res.json({
      message: `¡Bienvenido! "${nombre_taller}" está configurado y listo para operar.`,
      onboarding_completado: true,
      mecanicos_creados: resultado.mecsCreados,
      paquetes_creados: resultado.pkgsCreados,
      config: {
        nombre_taller,
        subtitulo,
        telefono,
        direccion,
        rfc,
        razon_social,
        regimen_fiscal,
        codigo_postal_fiscal,
        logo_url,
        logo_public_id: logoPublicIdSeguro,
        tema_default,
        comision_mecanico_default,
        google_maps_review_url,
        codigo_pais_whatsapp: CODIGO_PAIS_WHATSAPP,
        dominio_app: APP_DOMAIN
      }
    });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Error en POST /api/onboarding/completar:', err.message);
    res.status(500).json({ error: 'No se pudo finalizar la configuración inicial del taller.' });
  }
});

// CRUD de catálogo de mecánicos del taller (para administrar en Configuración del Taller)
router.get('/api/mecanicos', verificarToken, verificarTaller, async (req, res) => {
  try {
    const rows = await queryDB(
      'SELECT id, nombre, especialidad, telefono, porcentaje_comision, activo FROM mecanicos WHERE taller_id = $1 AND activo = 1 ORDER BY nombre ASC',
      [req.tallerId]
    );
    res.json(rows);
  } catch (err) {
    console.error('Error en GET /api/mecanicos:', err.message);
    res.status(500).json({ error: 'Error al consultar los mecánicos del taller.' });
  }
});

router.post('/api/mecanicos', verificarToken, verificarAdmin, async (req, res) => {
  const nombre = String(req.body.nombre || '').trim().slice(0, 120);
  const especialidad = String(req.body.especialidad || '').trim().slice(0, 120);
  const telefono = String(req.body.telefono || '').trim().slice(0, 40);
  const porcentaje_comision = parseNumeroNoNegativo(req.body.porcentaje_comision, 0, 100);

  if (nombre.length < 2) {
    return res.status(400).json({ error: 'El nombre del mecánico es obligatorio (mínimo 2 caracteres).' });
  }

  try {
    const dup = await queryDB(
      'SELECT id FROM mecanicos WHERE taller_id = $1 AND activo = 1 AND LOWER(nombre) = LOWER($2) LIMIT 1',
      [req.tallerId, nombre]
    );
    if (dup.length > 0) {
      return res.status(409).json({ error: `El mecánico "${nombre}" ya está registrado en tu taller.` });
    }

    const rows = await queryDB(
      `INSERT INTO mecanicos (taller_id, nombre, especialidad, telefono, porcentaje_comision, activo)
       VALUES ($1, $2, $3, $4, $5, 1)`,
      [req.tallerId, nombre, especialidad, telefono, porcentaje_comision]
    );
    await registrarAuditoria({
      req,
      accion: 'MECANICO_CREADO',
      entidad: 'mecanicos',
      entidad_id: rows[0]?.id,
      detalle: `Mecánico "${nombre}" registrado (comisión: ${porcentaje_comision}%).`
    });
    res.status(201).json({ id: rows[0]?.id, message: `Mecánico "${nombre}" registrado.` });
  } catch (err) {
    console.error('Error en POST /api/mecanicos:', err.message);
    res.status(500).json({ error: 'No se pudo registrar el mecánico.' });
  }
});

router.put('/api/mecanicos/:id', verificarToken, verificarAdmin, async (req, res) => {
  const mecId = parseInt(req.params.id, 10);
  const nombre = String(req.body.nombre || '').trim().slice(0, 120);
  const especialidad = String(req.body.especialidad || '').trim().slice(0, 120);
  const telefono = String(req.body.telefono || '').trim().slice(0, 40);
  const porcentaje_comision = parseNumeroNoNegativo(req.body.porcentaje_comision, 0, 100);

  if (Number.isNaN(mecId) || mecId <= 0) {
    return res.status(400).json({ error: 'ID de mecánico inválido.' });
  }
  if (nombre.length < 2) {
    return res.status(400).json({ error: 'El nombre del mecánico es obligatorio (mínimo 2 caracteres).' });
  }

  try {
    const dup = await queryDB(
      'SELECT id FROM mecanicos WHERE taller_id = $1 AND activo = 1 AND LOWER(nombre) = LOWER($2) AND id != $3 LIMIT 1',
      [req.tallerId, nombre, mecId]
    );
    if (dup.length > 0) {
      return res.status(409).json({ error: `Ya existe otro mecánico activo llamado "${nombre}".` });
    }

    const upd = await execDB(
      `UPDATE mecanicos
       SET nombre = $1, especialidad = $2, telefono = $3, porcentaje_comision = $4
       WHERE id = $5 AND taller_id = $6 AND activo = 1`,
      [nombre, especialidad, telefono, porcentaje_comision, mecId, req.tallerId]
    );
    if (upd.rowCount === 0) {
      return res.status(404).json({ error: 'Mecánico no encontrado.' });
    }

    await registrarAuditoria({
      req,
      accion: 'MECANICO_EDITADO',
      entidad: 'mecanicos',
      entidad_id: mecId,
      detalle: `Mecánico #${mecId} actualizado ("${nombre}", comisión: ${porcentaje_comision}%).`
    });
    res.json({ message: `Mecánico "${nombre}" actualizado.` });
  } catch (err) {
    console.error('Error en PUT /api/mecanicos/:id:', err.message);
    res.status(500).json({ error: 'No se pudo actualizar el mecánico.' });
  }
});

router.delete('/api/mecanicos/:id', verificarToken, verificarAdmin, async (req, res) => {
  const mecId = parseInt(req.params.id, 10);
  if (Number.isNaN(mecId) || mecId <= 0) {
    return res.status(400).json({ error: 'ID de mecánico inválido.' });
  }

  try {
    const prev = await queryDB(
      'SELECT id, nombre FROM mecanicos WHERE id = $1 AND taller_id = $2 AND activo = 1',
      [mecId, req.tallerId]
    );
    if (prev.length === 0) {
      return res.status(404).json({ error: 'Mecánico no encontrado.' });
    }
    await execDB('UPDATE mecanicos SET activo = 0 WHERE id = $1 AND taller_id = $2', [mecId, req.tallerId]);
    await registrarAuditoria({
      req,
      accion: 'MECANICO_DESACTIVADO',
      entidad: 'mecanicos',
      entidad_id: mecId,
      detalle: `Mecánico "${prev[0].nombre}" (#${mecId}) dado de baja del catálogo.`
    });
    res.json({ message: 'Mecánico eliminado del catálogo.' });
  } catch (err) {
    console.error('Error en DELETE /api/mecanicos/:id:', err.message);
    res.status(500).json({ error: 'No se pudo eliminar el mecánico.' });
  }
});

module.exports = router;
