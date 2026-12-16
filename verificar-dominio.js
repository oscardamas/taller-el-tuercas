// verificar-dominio.js - Herramienta de diagnóstico DNS y HTTPS para tu dominio
const dns = require('dns').promises;
const https = require('https');

// --- PARÁMETROS CONFIGURABLES (puedes pasar dominio como argumento o env APP_DOMAIN) ---
const DOMINIO_RAIZ = String(process.argv[2] || process.env.APP_DOMAIN || 'tutallermecanicomx.com').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
const DOMINIO_WWW = `www.${DOMINIO_RAIZ.replace(/^www\./i, '')}`;
const IP_ESPERADA_RENDER = String(process.env.RENDER_EXPECTED_IP || '216.24.57.1').trim();

async function diagnosticarDominio() {
  console.log('====================================================');
  console.log(`🔍 INICIANDO DIAGNÓSTICO PARA: ${DOMINIO_RAIZ}`);
  console.log('====================================================\n');

  // 1. Verificar registros IPv4 (A)
  try {
    const ipsV4 = await dns.resolve4(DOMINIO_RAIZ);
    console.log(`✅ Registros A (IPv4) encontrados para ${DOMINIO_RAIZ}:`, ipsV4);

    if (ipsV4.includes(IP_ESPERADA_RENDER) && ipsV4.length === 1) {
      console.log('   ✔ La IP apunta correctamente y de forma exclusiva a Render.');
    } else if (ipsV4.length > 1) {
      console.log('   ⚠️ ALERTA: Hay múltiples IPs configuradas. Borra en Hostinger las que no sean de Render.');
    } else {
      console.log(`   ❌ ERROR: El dominio apunta a ${ipsV4.join(', ')} en lugar de Render (${IP_ESPERADA_RENDER}).`);
    }
  } catch (err) {
    console.log(`❌ No se pudo resolver IPv4 para ${DOMINIO_RAIZ}: ${err.code}`);
  }

  // 2. Verificar registros IPv6 (AAAA) conflictivos
  try {
    const ipsV6 = await dns.resolve6(DOMINIO_RAIZ);
    if (ipsV6.length > 0) {
      console.log(`\n⚠️ ALERTA IPv6 (AAAA): Se encontraron registros IPv6:`, ipsV6);
      console.log('   👉 Borra los registros AAAA en Hostinger; suelen apuntar al servidor de parking y bloquean Render.');
    }
  } catch (err) {
    console.log('\n✅ Sin registros IPv6 (AAAA) conflictivos.');
  }

  // 3. Verificar subdominio WWW (CNAME)
  try {
    const cnames = await dns.resolveCname(DOMINIO_WWW);
    console.log(`\n✅ Registro CNAME para ${DOMINIO_WWW}:`, cnames);
  } catch (err) {
    console.log(`\n⚠️ Aviso en ${DOMINIO_WWW}: No se detectó CNAME (${err.code}). Verifica que exista en Hostinger.`);
  }

  // 4. Probar conexión HTTPS directa
  console.log(`\n🌐 Probando respuesta HTTPS en https://${DOMINIO_RAIZ} ...`);
  https.get(`https://${DOMINIO_RAIZ}`, (res) => {
    console.log(`✅ Conexión exitosa. Código HTTP recibido: ${res.statusCode}`);
    if (res.statusCode === 200 || res.statusCode === 301 || res.statusCode === 302) {
      console.log('🎉 ¡Tu dominio ya está respondiendo correctamente desde el servidor!');
    }
  }).on('error', (err) => {
    console.log(`❌ Fallo en conexión HTTPS: ${err.message}`);
  });
}

diagnosticarDominio();