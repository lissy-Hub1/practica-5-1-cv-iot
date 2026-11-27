/* Detector de manos con MediaPipe Tasks Vision · Hand Landmarker (modo VIDEO, 2 manos).
   - Versión del bundle y del WASM fijadas en config.js (deben coincidir).
   - Bucle con requestAnimationFrame; solo se infiere si el video tiene un fotograma NUEVO (currentTime cambió),
     con marca de tiempo monotónica (performance.now()), para no duplicar inferencias.
   - Dibuja los 21 puntos y sus conexiones en un Canvas del mismo tamaño que el video. */
import { CONEXIONES } from './gesture-engine.js';

let modulo = null;

/** Carga MediaPipe y crea el detector (asíncrono). */
export async function crearDetector(cfg) {
  modulo ??= await import(/* @vite-ignore */ cfg.BUNDLE);
  const { FilesetResolver, HandLandmarker } = modulo;
  const vision = await FilesetResolver.forVisionTasks(cfg.WASM);
  const opciones = (delegate) => ({
    baseOptions: { modelAssetPath: cfg.MODELO, delegate },
    runningMode: 'VIDEO',
    numHands: cfg.NUM_MANOS,
    minHandDetectionConfidence: cfg.CONFIANZA_DETECCION,
    minHandPresenceConfidence: cfg.CONFIANZA_PRESENCIA,
    minTrackingConfidence: cfg.CONFIANZA_SEGUIMIENTO,
  });
  try {
    return { detector: await HandLandmarker.createFromOptions(vision, opciones('GPU')), delegado: 'GPU' };
  } catch {
    return { detector: await HandLandmarker.createFromOptions(vision, opciones('CPU')), delegado: 'CPU' };  // sin WebGL
  }
}

/** Convierte el resultado de MediaPipe al formato del motor de gestos. */
export function manosDeResultado(resultado) {
  const marcas = resultado?.landmarks ?? [];
  const lados = resultado?.handedness ?? resultado?.handednesses ?? [];
  return marcas.map((landmarks, i) => ({
    landmarks,
    etiqueta: lados[i]?.[0]?.categoryName ?? 'Desconocida',
    score: lados[i]?.[0]?.score ?? 0,                       // confianza de LATERALIDAD (no del gesto)
  }));
}

/**
 * Inicia el ciclo de inferencia. Devuelve {detener()}.
 * @param {{video: HTMLVideoElement, detector: object, alFotograma: (manos, ahora) => void, alError: (e) => void}} o
 */
export function iniciarCiclo({ video, detector, alFotograma, alError }) {
  let id = null;
  let ultimoTiempoVideo = -1;
  let ultimaMarca = 0;
  let activo = true;
  const paso = () => {
    if (!activo) return;
    id = requestAnimationFrame(paso);
    if (video.readyState < 2 || video.currentTime === ultimoTiempoVideo) return;   // sin fotograma nuevo
    ultimoTiempoVideo = video.currentTime;
    let ahora = performance.now();
    if (ahora <= ultimaMarca) ahora = ultimaMarca + 1;                            // marca estrictamente creciente
    ultimaMarca = ahora;
    try {
      const resultado = detector.detectForVideo(video, ahora);
      alFotograma(manosDeResultado(resultado), ahora);
    } catch (e) {
      activo = false; cancelAnimationFrame(id); alError(e);
    }
  };
  id = requestAnimationFrame(paso);
  return { detener() { activo = false; cancelAnimationFrame(id); } };
}

const COLORES = { izquierda: '#C4B5FD', derecha: '#F9A8D4' };

/**
 * Dibuja manos en el canvas. El canvas se muestra espejado con CSS igual que el video, así que aquí se dibuja
 * en coordenadas crudas; las etiquetas de texto se contra-espejan para que se lean bien.
 */
export function dibujarManos(ctx, manos, ladoDe) {
  const { width: w, height: h } = ctx.canvas;
  ctx.clearRect(0, 0, w, h);
  for (const m of manos) {
    const lado = ladoDe(m.etiqueta);
    const color = COLORES[lado] ?? '#FFFFFF';
    const p = m.landmarks;
    ctx.lineWidth = Math.max(2, w / 320);
    ctx.strokeStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.beginPath();
    for (const [a, b] of CONEXIONES) { ctx.moveTo(p[a].x * w, p[a].y * h); ctx.lineTo(p[b].x * w, p[b].y * h); }
    ctx.stroke();
    ctx.shadowBlur = 0;
    for (let i = 0; i < p.length; i++) {
      const r = i === 0 ? w / 110 : (i % 4 === 0 ? w / 150 : w / 200);
      ctx.beginPath();
      ctx.arc(p[i].x * w, p[i].y * h, Math.max(2.5, r), 0, Math.PI * 2);
      ctx.fillStyle = i % 4 === 0 ? '#FFFFFF' : color;
      ctx.fill();
    }
    // Etiqueta legible (se contra-espeja el texto)
    const x = p[0].x * w; const y = Math.min(h - 8, p[0].y * h + w / 25);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(-1, 1);
    ctx.font = `700 ${Math.max(12, w / 45)}px Nunito, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(19, 14, 44, .75)';
    const texto = `Mano ${lado} · ${Math.round(m.score * 100)}%`;
    const ancho = ctx.measureText(texto).width + 14;
    ctx.fillRect(-ancho / 2, -w / 40, ancho, w / 30);
    ctx.fillStyle = color;
    ctx.fillText(texto, 0, 0);
    ctx.restore();
  }
}
