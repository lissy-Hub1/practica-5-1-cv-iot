/* Sesión con el login de Google de la plataforma (autenticación prevista por el backend 4.3).
   - El Client ID se pide a la API (GET /auth/config); no se escribe en el código.
   - Google entrega un ID token que la API verifica (POST /auth/google) y cambia por un token de sesión opaco.
   - El token vive solo en sessionStorage de esta pestaña. No hay claves ni contraseñas en el navegador.
   Requisito: el dominio de Vercel debe estar en «Orígenes de JavaScript autorizados» del cliente OAuth y
   en CORS_ORIGINS del .env del servidor. */

const LLAVE = 'cv_sesion';
const SCRIPT_GOOGLE = 'https://accounts.google.com/gsi/client';

export function leerSesion() {
  try {
    const s = JSON.parse(sessionStorage.getItem(LLAVE));
    if (s?.token && (!s.expira_en || Date.parse(s.expira_en) > Date.now())) return s;
  } catch { /* almacenamiento bloqueado o dañado */ }
  return null;
}

export function guardarSesion(sesion) {
  try { sessionStorage.setItem(LLAVE, JSON.stringify(sesion)); } catch { /* queda en memoria */ }
}

export function borrarSesion() {
  try { sessionStorage.removeItem(LLAVE); } catch { /* nada */ }
}

function cargarScriptGoogle() {
  return new Promise((resolver, rechazar) => {
    if (globalThis.google?.accounts?.id) { resolver(); return; }
    const s = document.createElement('script');
    s.src = SCRIPT_GOOGLE; s.async = true;
    s.onload = resolver;
    s.onerror = () => rechazar(new Error('No se pudo cargar el botón de Google.'));
    document.head.append(s);
  });
}

/** Pinta el botón oficial de Google; al iniciar sesión llama a `alCredencial(idToken)`. */
export async function prepararBotonGoogle(contenedor, clientId, alCredencial) {
  if (!clientId) throw new Error('El servidor no tiene configurado GOOGLE_CLIENT_ID.');
  await cargarScriptGoogle();
  google.accounts.id.initialize({ client_id: clientId, callback: (r) => alCredencial(r.credential), ux_mode: 'popup' });
  const ancho = Math.round(Math.max(200, Math.min(320, contenedor.clientWidth || 260)));
  google.accounts.id.renderButton(contenedor, { theme: 'outline', size: 'large', shape: 'pill', text: 'signin_with', locale: 'es', width: ancho });
}
