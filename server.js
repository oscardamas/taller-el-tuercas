// Punto de entrada principal del servidor
// Carga .env y valida configuración antes de inicializar BD y Express
const { PORT } = require('./src/config/env');
const { inicializarBaseDatos, closeDB } = require('./src/db');
const { crearApp } = require('./src/app');

const app = crearApp();
let server = null;
let cerrando = false;

async function cerrarServidorOrdenadamente(senal) {
  if (cerrando) return;
  cerrando = true;
  console.log(`\nRecibida señal ${senal}. Cerrando servidor y conexiones de base de datos...`);

  const cerrarHttp = () =>
    new Promise((resolve) => {
      if (!server) return resolve();
      const timer = setTimeout(resolve, 8000);
      timer.unref();
      server.close(() => {
        clearTimeout(timer);
        resolve();
      });
      if (typeof server.closeIdleConnections === 'function') {
        server.closeIdleConnections();
      }
    });

  try {
    await cerrarHttp();
    await closeDB();
    console.log('Servidor y base de datos cerrados correctamente.');
    process.exit(0);
  } catch (err) {
    console.error('Error durante el cierre ordenado:', err.message);
    process.exit(1);
  }
}

process.on('SIGTERM', () => cerrarServidorOrdenadamente('SIGTERM'));
process.on('SIGINT', () => cerrarServidorOrdenadamente('SIGINT'));
process.on('unhandledRejection', (reason) => {
  console.error('Promesa rechazada no controlada:', reason);
});

inicializarBaseDatos()
  .then(() => {
    server = app.listen(PORT, () => {
      console.log(`Servidor seguro activo en puerto ${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Error fatal al inicializar la base de datos:', err);
    process.exit(1);
  });
