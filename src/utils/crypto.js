const crypto = require('crypto');
const { SECRET_KEY, SUPERADMIN_VAULT_KEY, SUPERADMIN_VAULT_KEY_PREV } = require('../config/env');

const ALGO = 'aes-256-gcm';
const SALT = 'tutallermecanicomx-vault-v1';

function derivarClaveVault(secreto) {
  return crypto.scryptSync(String(secreto), SALT, 32);
}

const PRIMARY_SECRET = String(SUPERADMIN_VAULT_KEY || SECRET_KEY);
const VAULT_KEY = derivarClaveVault(PRIMARY_SECRET);

// Claves de respaldo para rotación sin pérdida (SUPERADMIN_VAULT_KEY_PREV y fallback a SECRET_KEY si antes no había SUPERADMIN_VAULT_KEY)
const FALLBACK_SECRETS = [];
if (SUPERADMIN_VAULT_KEY_PREV && SUPERADMIN_VAULT_KEY_PREV !== PRIMARY_SECRET) {
  FALLBACK_SECRETS.push(SUPERADMIN_VAULT_KEY_PREV);
}
if (SUPERADMIN_VAULT_KEY && SECRET_KEY && SECRET_KEY !== PRIMARY_SECRET && !FALLBACK_SECRETS.includes(SECRET_KEY)) {
  FALLBACK_SECRETS.push(SECRET_KEY);
}
const FALLBACK_KEYS = FALLBACK_SECRETS.map(derivarClaveVault);

function cifrarPasswordVault(textoPlano) {
  const plain = String(textoPlano || '');
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, VAULT_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function intentarDescifrarConClave(raw, key) {
  const partes = raw.split(':');
  if (partes.length !== 4) return null;
  const iv = Buffer.from(partes[1], 'hex');
  const tag = Buffer.from(partes[2], 'hex');
  const data = Buffer.from(partes[3], 'hex');
  const decipher = crypto.createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return decrypted.toString('utf8');
}

function descifrarPasswordVault(valorCifrado) {
  const raw = String(valorCifrado || '').trim();
  if (!raw || !raw.startsWith('v1:')) return '';
  try {
    const res = intentarDescifrarConClave(raw, VAULT_KEY);
    if (res !== null) return res;
  } catch (e) {}

  for (const fallbackKey of FALLBACK_KEYS) {
    try {
      const res = intentarDescifrarConClave(raw, fallbackKey);
      if (res !== null) return res;
    } catch (e) {}
  }
  return '';
}

// Indica si el valor guardado está vacío, corrupto o cifrado con una clave anterior y conviene re-cifrarlo al autenticar
function necesitaRecifradoVault(valorCifrado) {
  const raw = String(valorCifrado || '').trim();
  if (!raw || !raw.startsWith('v1:')) return true;
  try {
    const res = intentarDescifrarConClave(raw, VAULT_KEY);
    return !res;
  } catch (e) {
    return true;
  }
}

module.exports = {
  cifrarPasswordVault,
  descifrarPasswordVault,
  necesitaRecifradoVault
};
