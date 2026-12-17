const {
  esPublicIdEvidenciaValido,
  esPublicIdLogoValido
} = require('../utils/validators');

let cloudinary = null;
try {
  cloudinary = require('cloudinary').v2;
} catch (e) {
  console.warn('Aviso: cloudinary no instalado. Ejecuta npm install para habilitar almacenamiento en la nube.');
}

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

function subirBufferACloudinary(buffer, { folder, maxWidth = 1280 }) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder,
        resource_type: 'image',
        transformation: [{ width: maxWidth, crop: 'limit', quality: 'auto:good' }]
      },
      (cloudErr, cloudRes) => {
        if (cloudErr) reject(cloudErr);
        else resolve(cloudRes);
      }
    );
    stream.end(buffer);
  });
}

async function destruirPublicIdSeguro(publicId, tipo = 'evidencia', tallerId = null) {
  if (!cloudinaryConfigurado || !publicId) return false;
  const esValido =
    tipo === 'logo'
      ? esPublicIdLogoValido(publicId, tallerId)
      : esPublicIdEvidenciaValido(publicId, tallerId);
  if (!esValido) return false;

  try {
    await cloudinary.uploader.destroy(publicId);
    return true;
  } catch (err) {
    console.warn(`Aviso limpiando ${tipo} en Cloudinary (${publicId}):`, err.message);
    return false;
  }
}

async function destruirEvidenciasEnLote(publicIds = [], tallerId = null) {
  if (!cloudinaryConfigurado || !Array.isArray(publicIds) || publicIds.length === 0) return;
  const unicos = Array.from(new Set(publicIds.filter((pid) => esPublicIdEvidenciaValido(pid, tallerId))));
  await Promise.allSettled(unicos.map((pid) => destruirPublicIdSeguro(pid, 'evidencia', tallerId)));
}

module.exports = {
  cloudinaryConfigurado,
  subirBufferACloudinary,
  destruirPublicIdSeguro,
  destruirEvidenciasEnLote
};
