const { detectarTipoImagenPorBytes } = require('../utils/validators');

let multer = null;
try {
  multer = require('multer');
} catch (e) {
  console.warn('Aviso: multer no instalado. Ejecuta npm install para habilitar subida de imágenes.');
}

const MIME_PERMITIDOS = ['image/jpeg', 'image/png', 'image/webp'];

const uploadMiddleware = multer
  ? multer({
      storage: multer.memoryStorage(),
      limits: { fileSize: 8 * 1024 * 1024 }, // Máximo 8 MB por archivo recibido
      fileFilter: (req, file, cb) => {
        if (MIME_PERMITIDOS.includes(file.mimetype)) {
          cb(null, true);
        } else {
          cb(new Error('Formato de imagen no válido. Solo JPG, PNG o WEBP.'));
        }
      }
    })
  : null;

function validarImagenReal(file) {
  if (!file || !Buffer.isBuffer(file.buffer)) {
    return { valida: false, error: 'No se recibió una imagen válida.' };
  }
  const mimeReal = detectarTipoImagenPorBytes(file.buffer);
  if (!mimeReal || !MIME_PERMITIDOS.includes(mimeReal)) {
    return { valida: false, error: 'El archivo no corresponde a una imagen JPG, PNG o WEBP válida.' };
  }
  return { valida: true, mimeReal };
}

module.exports = {
  uploadMiddleware,
  validarImagenReal
};
