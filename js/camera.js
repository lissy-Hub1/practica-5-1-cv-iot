/* Cámara: getUserMedia (solo video, sin audio). El video NUNCA se graba ni se envía a la red: solo se
   procesa en el navegador. Requiere contexto seguro (https o localhost). */

export class ErrorCamara extends Error {}

const MENSAJES = {
  NotAllowedError: 'Permiso de cámara denegado. Actívalo en el candado de la barra de direcciones.',
  NotFoundError: 'No se encontró ninguna cámara.',
  NotReadableError: 'La cámara está ocupada por otra aplicación.',
  OverconstrainedError: 'La cámara no admite la resolución pedida.',
  SecurityError: 'El navegador bloqueó la cámara (se necesita https o localhost).',
};

export function camaraCompatible() {
  return Boolean(globalThis.isSecureContext && navigator.mediaDevices?.getUserMedia);
}

/** Abre la cámara y la vincula al <video>. Devuelve {ancho, alto, cerrar}. */
export async function abrirCamara(video) {
  if (!camaraCompatible()) throw new ErrorCamara('Este navegador o contexto no permite usar la cámara (usa https o localhost).');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 720 } },
      audio: false,
    });
  } catch (e) {
    throw new ErrorCamara(MENSAJES[e.name] ?? `No se pudo abrir la cámara (${e.name}).`);
  }
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  await new Promise((resolver) => {
    if (video.readyState >= 1) resolver();
    else video.addEventListener('loadedmetadata', resolver, { once: true });
  });
  await video.play();
  return {
    ancho: video.videoWidth,
    alto: video.videoHeight,
    cerrar() {
      for (const pista of stream.getTracks()) pista.stop();   // libera la cámara (se apaga el LED)
      video.pause();
      video.srcObject = null;
    },
  };
}
