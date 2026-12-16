const crypto = require('crypto');
const { SECRET_KEY, SUPERADMIN_VAULT_KEY } = require('../config/env');

const ALGO = 'aes-256-gcm';
const VAULT_KEY = crypto.scryptSync(
  String(SUPERADMIN_VAULT_KEY || SECRET_KEY),
  'tutallermecanicomx-vault-v1',
  32
);

function cifrarPasswordVault(textoPlano) {
  const plain = String(textoPlano || '');
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, VAULT_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function descifrarPasswordVault(valorCifrado) {
  const raw = String(valorCifrado || '').trim();
  if (!raw || !raw.startsWith('v1:')) return '';
  try {
    const partes = raw.split(':');
    if (partes.length !== 4) return '';
    const iv = Buffer.from(partes[1], 'hex');
    const tag = Buffer.from(partes[2], 'hex');
    const data = Buffer.from(partes[3], 'hex');
    const decipher = crypto.createDecipheriv(ALGO, VAULT_KEY, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return decrypted.toString('utf8');
  } catch (e) {
    return '';
  }
}

module.exports = {
  cifrarPasswordVault,
  descifrarPasswordVault
};
