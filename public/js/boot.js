// Arranque sincrono previo al primer render (compatible con CSP estricta 'self'):
// aplica el tema del taller guardado y evita el parpadeo de la pantalla de login al recargar con sesion activa.
(function () {
  try {
    var temasValidos = { light: true, dark: true, slate: true };
    var lastTallerId = localStorage.getItem('taller_last_id') || '';
    var temaTaller = lastTallerId ? localStorage.getItem('taller_tema_' + lastTallerId) : '';
    var tema = temaTaller || localStorage.getItem('taller_tema');
    if (tema && temasValidos[tema]) {
      document.documentElement.setAttribute('data-theme', tema);
    }
    var tieneToken = Boolean(localStorage.getItem('taller_token'));
    document.documentElement.classList.add(tieneToken ? 'auth-checking' : 'auth-guest');
    // Watchdog de seguridad: nunca dejar #boot-loader congelado si un script o red falla
    if (tieneToken) {
      setTimeout(function () {
        if (document.documentElement.classList.contains('auth-checking')) {
          document.documentElement.classList.remove('auth-checking');
        }
      }, 10000);
    }
  } catch (e) {
    document.documentElement.classList.add('auth-guest');
  }
})();
