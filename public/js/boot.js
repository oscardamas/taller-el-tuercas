// Arranque sincrono previo al primer render (compatible con CSP estricta 'self'):
// aplica el tema guardado y evita el parpadeo de la pantalla de login al recargar con sesion activa.
(function () {
  try {
    var temasValidos = { light: true, dark: true, slate: true };
    var tema = localStorage.getItem('taller_tema');
    if (tema && temasValidos[tema]) {
      document.documentElement.setAttribute('data-theme', tema);
    }
    var tieneToken = Boolean(localStorage.getItem('taller_token'));
    document.documentElement.classList.add(tieneToken ? 'auth-checking' : 'auth-guest');
  } catch (e) {
    document.documentElement.classList.add('auth-guest');
  }
})();
