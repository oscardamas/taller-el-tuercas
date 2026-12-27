const express = require('express');
const {
  normalizarTema,
  CONFIG_DEFAULT,
  CODIGO_PAIS_WHATSAPP,
  APP_DOMAIN,
  PREFIJO_LOGOS_CLOUDINARY
} = require('../config/env');
const { queryDB, execDB, usePostgres } = require('../db');
const {
  verificarToken,
  verificarTaller,
  verificarTallerSinOnboarding,
  verificarAdminSinOnboarding,
  verificarAdmin,
  uploadLimiter
} = require('../middleware/auth');
const { uploadMiddleware, validarImagenReal } = require('../middleware/upload');
const {
  esUrlImagenSegura,
  esUrlHttpSegura,
  esPublicIdLogoValido,
  normalizarRFC,
  validarRFCFiscal,
  validarCodigoPostalFiscal,
  parseNumeroNoNegativo
} = require('../utils/validators');
const {
  cloudinaryConfigurado,
  subirBufferACloudinary,
  destruirPublicIdSeguro
} = require('../services/cloudinary.service');
const { registrarAuditoria } = require('../services/audit.service');

const router = express.Router();

function formatearConfigPublicaTaller(cfg) {
  return {
    nombre_taller: cfg?.nombre_taller || CONFIG_DEFAULT.nombre_taller,
    subtitulo: cfg?.subtitulo || CONFIG_DEFAULT.subtitulo,
    telefono: cfg?.telefono || '',
    direccion: cfg?.direccion || '',
    rfc: cfg?.rfc || '',
    razon_social: cfg?.razon_social || '',
    regimen_fiscal: cfg?.regimen_fiscal || '',
    codigo_postal_fiscal: cfg?.codigo_postal_fiscal || '',
    logo_url: cfg?.logo_url || '',
    tema_default: normalizarTema(cfg?.tema_default),
    google_maps_review_url: cfg?.google_maps_review_url || '',
    acceso_directo_nombre: String(cfg?.acceso_directo_nombre || '').trim(),
    acceso_directo_url: String(cfg?.acceso_directo_url || '').trim(),
    codigo_pais_whatsapp: CODIGO_PAIS_WHATSAPP,
    dominio_app: APP_DOMAIN
  };
}

// Configuración pública neutra de la plataforma (pantalla de login multi-taller)
router.get('/api/config/publica', async (req, res) => {
  res.json({
    nombre_taller: CONFIG_DEFAULT.nombre_taller,
    subtitulo: CONFIG_DEFAULT.subtitulo,
    telefono: '',
    direccion: '',
    logo_url: '',
    tema_default: CONFIG_DEFAULT.tema_default,
    google_maps_review_url: '',
    codigo_pais_whatsapp: CODIGO_PAIS_WHATSAPP,
    dominio_app: APP_DOMAIN
  });
});

// Configuración de branding del taller autenticado (disponible incluso durante onboarding)
router.get('/api/config/mi-taller', verificarToken, verificarTallerSinOnboarding, async (req, res) => {
  try {
    const rows = await queryDB('SELECT * FROM configuracion WHERE taller_id = $1 LIMIT 1', [req.tallerId]);
    if (rows.length === 0) {
      return res.json(
        formatearConfigPublicaTaller({
          ...CONFIG_DEFAULT,
          nombre_taller: req.usuario.taller_nombre || CONFIG_DEFAULT.nombre_taller
        })
      );
    }
    res.json(formatearConfigPublicaTaller(rows[0]));
  } catch (err) {
    console.error('Error cargando config de mi-taller:', err.message);
    res.status(500).json({ error: 'Error al cargar la configuración de tu taller.' });
  }
});

// Configuración completa del taller actual (solo admin del taller: incluye comisión default, fiscal y logo_public_id)
router.get('/api/config/taller', verificarToken, verificarAdmin, async (req, res) => {
  try {
    const rows = await queryDB('SELECT * FROM configuracion WHERE taller_id = $1 LIMIT 1', [req.tallerId]);
    if (rows.length === 0) {
      return res.json({
        ...CONFIG_DEFAULT,
        taller_id: req.tallerId,
        nombre_taller: req.usuario.taller_nombre || CONFIG_DEFAULT.nombre_taller,
        codigo_pais_whatsapp: CODIGO_PAIS_WHATSAPP,
        dominio_app: APP_DOMAIN
      });
    }
    const cfg = rows[0];
    res.json({
      ...formatearConfigPublicaTaller(cfg),
      taller_id: req.tallerId,
      logo_public_id: cfg.logo_public_id || '',
      comision_mecanico_default: Number(cfg.comision_mecanico_default) || 0
    });
  } catch (err) {
    console.error('Error cargando config admin:', err.message);
    res.status(500).json({ error: 'Error al cargar la configuración del taller.' });
  }
});

// Actualizar configuración del taller actual (solo admin del taller)
router.put('/api/config/taller', verificarToken, verificarAdmin, async (req, res) => {
  const nombre_taller = String(req.body.nombre_taller || '').trim().slice(0, 150);
  const subtitulo = String(req.body.subtitulo || '').trim().slice(0, 200);
  const telefono = String(req.body.telefono || '').trim().slice(0, 60);
  const direccion = String(req.body.direccion || '').trim().slice(0, 255);
  const rfcVal = validarRFCFiscal(req.body.rfc);
  const rfc = rfcVal.rfc;
  const razon_social = String(req.body.razon_social || '').trim().slice(0, 255);
  const regimen_fiscal = String(req.body.regimen_fiscal || '').trim().slice(0, 120);
  const cpVal = validarCodigoPostalFiscal(req.body.codigo_postal_fiscal);
  const codigo_postal_fiscal = cpVal.cp;
  const logo_url = String(req.body.logo_url || '').trim();
  const logo_public_id = String(req.body.logo_public_id || '').trim().slice(0, 255);
  const tema_default = normalizarTema(req.body.tema_default);
  const comision_mecanico_default = parseNumeroNoNegativo(req.body.comision_mecanico_default, 0, 100);
  const google_maps_review_url = String(req.body.google_maps_review_url || '').trim().slice(0, 500);

  if (!nombre_taller) {
    return res.status(400).json({ error: 'El nombre del taller no puede quedar vacío.' });
  }
  if (!rfcVal.valido) {
    return res.status(400).json({ error: rfcVal.error });
  }
  if (!cpVal.valido) {
    return res.status(400).json({ error: cpVal.error });
  }
  if (logo_url && !esUrlImagenSegura(logo_url)) {
    return res.status(400).json({ error: 'La URL del logo no es válida.' });
  }
  if (google_maps_review_url && !esUrlHttpSegura(google_maps_review_url)) {
    return res.status(400).json({ error: 'La URL de reseñas de Google Maps debe iniciar con http:// o https://.' });
  }

  try {
    const rows = await queryDB(
      'SELECT id, logo_public_id, acceso_directo_nombre, acceso_directo_url FROM configuracion WHERE taller_id = $1 LIMIT 1',
      [req.tallerId]
    );
    const prevLogoPublicId = rows.length > 0 ? String(rows[0].logo_public_id || '').trim() : '';
    if (logo_public_id && !esPublicIdLogoValido(logo_public_id, req.tallerId)) {
      return res.status(400).json({ error: 'ID de logo no válido para este taller.' });
    }
    const logoPublicIdSeguro = logo_public_id ? logo_public_id : '';

    if (rows.length === 0) {
      await queryDB(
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
      await queryDB(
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

    // Sincronizar nombre comercial en la tabla maestra de talleres
    await execDB('UPDATE talleres SET nombre = $1 WHERE id = $2', [nombre_taller, req.tallerId]);

    if (prevLogoPublicId && prevLogoPublicId !== logoPublicIdSeguro) {
      destruirPublicIdSeguro(prevLogoPublicId, 'logo', req.tallerId).catch(() => {});
    }

    await registrarAuditoria({
      req,
      accion: 'CONFIG_ACTUALIZADA',
      entidad: 'configuracion',
      entidad_id: req.tallerId,
      detalle: `Nombre: "${nombre_taller}" · Tema: ${tema_default} · Comisión default: ${comision_mecanico_default}%`
    });

    res.json({
      message: 'Configuración del taller guardada correctamente.',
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
        acceso_directo_nombre: String(rows[0]?.acceso_directo_nombre || '').trim(),
        acceso_directo_url: String(rows[0]?.acceso_directo_url || '').trim(),
        codigo_pais_whatsapp: CODIGO_PAIS_WHATSAPP,
        dominio_app: APP_DOMAIN
      }
    });
  } catch (err) {
    console.error('Error guardando config taller:', err.message);
    res.status(500).json({ error: 'No se pudo guardar la configuración del taller.' });
  }
});

// Guardar o quitar acceso directo personalizado en la barra superior del taller
router.put('/api/config/acceso-directo', verificarToken, verificarTaller, async (req, res) => {
  const nombre = String(req.body?.nombre || '').trim().slice(0, 32);
  let url = String(req.body?.url || '').trim().slice(0, 500);

  if (!nombre && !url) {
    // Limpiar acceso directo personalizado
  } else {
    if (!nombre || nombre.length < 2) {
      return res.status(400).json({ error: 'Ingresa un nombre para el acceso directo (mín. 2 caracteres).' });
    }
    if (!url) {
      return res.status(400).json({ error: 'Ingresa el enlace (URL) del acceso directo.' });
    }
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) {
      url = `https://${url}`;
    }
    if (!esUrlHttpSegura(url)) {
      return res.status(400).json({ error: 'La URL debe ser un enlace web válido (http:// o https://).' });
    }
  }

  try {
    const rows = await queryDB('SELECT id FROM configuracion WHERE taller_id = $1 LIMIT 1', [req.tallerId]);
    if (rows.length === 0) {
      await queryDB(
        `INSERT INTO configuracion (id, taller_id, nombre_taller, subtitulo, tema_default, acceso_directo_nombre, acceso_directo_url)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          req.tallerId,
          req.tallerId,
          req.usuario?.taller_nombre || CONFIG_DEFAULT.nombre_taller,
          CONFIG_DEFAULT.subtitulo,
          CONFIG_DEFAULT.tema_default,
          nombre,
          url
        ]
      );
    } else {
      await queryDB(
        `UPDATE configuracion
         SET acceso_directo_nombre = $1, acceso_directo_url = $2
         WHERE taller_id = $3`,
        [nombre, url, req.tallerId]
      );
    }

    await registrarAuditoria({
      req,
      accion: 'ACCESO_DIRECTO_ACTUALIZADO',
      entidad: 'configuracion',
      entidad_id: req.tallerId,
      detalle: nombre ? `Acceso directo configurado: "${nombre}" -> ${url}` : 'Acceso directo personalizado eliminado.'
    });

    res.json({
      message: nombre
        ? `Acceso directo "${nombre}" guardado correctamente.`
        : 'Acceso directo personalizado eliminado.',
      acceso_directo_nombre: nombre,
      acceso_directo_url: url
    });
  } catch (err) {
    console.error('Error guardando acceso directo:', err.message);
    res.status(500).json({ error: 'No se pudo guardar el acceso directo personalizado.' });
  }
});

// Subida de logo del taller (solo admin del taller; también permitido durante onboarding)
router.post('/api/config/logo', verificarToken, verificarAdminSinOnboarding, uploadLimiter, (req, res) => {
  if (!uploadMiddleware) {
    return res.status(500).json({ error: 'Módulo de subida (multer) no instalado.' });
  }

  uploadMiddleware.single('logo')(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.message || 'Error al procesar el logo.' });
    if (!req.file) return res.status(400).json({ error: 'No se recibió ninguna imagen para el logo.' });

    const validacion = validarImagenReal(req.file);
    if (!validacion.valida) {
      return res.status(400).json({ error: validacion.error });
    }

    try {
      if (cloudinaryConfigurado) {
        const resultado = await subirBufferACloudinary(req.file.buffer, {
          folder: `${PREFIJO_LOGOS_CLOUDINARY.replace(/\/$/, '')}/taller_${req.tallerId}`,
          maxWidth: 520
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

      const dataUrl = `data:${validacion.mimeReal};base64,${req.file.buffer.toString('base64')}`;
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

// Limpieza de logo temporal en Cloudinary si el admin cancela sin guardar (aislado estrictamente a su taller)
router.post('/api/config/logo/eliminar', verificarToken, verificarAdminSinOnboarding, async (req, res) => {
  const publicId = String(req.body.public_id || '').trim();
  if (!publicId) {
    return res.json({ message: 'Sin recurso en nube que limpiar.' });
  }
  if (!esPublicIdLogoValido(publicId, req.tallerId)) {
    return res.status(403).json({ error: 'ID de logo no permitido para este taller.' });
  }

  try {
    // Impide borrar un logo activo de cualquier taller
    const rows = await queryDB('SELECT taller_id FROM configuracion WHERE logo_public_id = $1 LIMIT 1', [publicId]);
    if (rows.length > 0) {
      return res.status(400).json({ error: 'No se puede eliminar un logo que está activo en una configuración.' });
    }

    await destruirPublicIdSeguro(publicId, 'logo', req.tallerId);
    res.json({ message: 'Logo temporal limpiado.' });
  } catch (err) {
    console.warn('Aviso limpiando logo temporal:', err.message);
    res.json({ message: 'Limpieza procesada.' });
  }
});

// Estado de infraestructura (solo sesión activa)
router.get('/api/config/estado', verificarToken, (req, res) => {
  res.json({
    baseDatos: usePostgres ? 'PostgreSQL (Nube)' : 'SQLite (Local)',
    cloudinaryActivo: cloudinaryConfigurado
  });
});

module.exports = router;
