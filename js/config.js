/* Configuración de la app de visión por computadora (práctica 5.1).
   Este archivo se publica tal cual en Vercel: NUNCA pongas aquí claves de AWS, RDS, la X-API-Key ni tokens.
   La sesión se obtiene con el login de Google de la plataforma (POST /auth/google) y vive en sessionStorage. */

export const CONFIG = Object.freeze({
  // API existente (prácticas 4.1–4.3). HTTPS para REST y WSS para eventos.
  API_BASE_URL: 'https://miwebiot.duckdns.org',
  VEHICULO_ID: 1,
  ORIGEN: 'CV_GESTOS',            // campo `origen` del POST de movimiento (máx. 30 caracteres)
  SWAGGER_URL: 'https://miwebiot.duckdns.org/docs',

  ALUMNA: 'Lisset Gutiérrez Cruz',
  ANIO: 2026,

  // MediaPipe Tasks Vision: versión fijada (el WASM debe ser de la MISMA versión que el bundle).
  MEDIAPIPE: Object.freeze({
    VERSION: '0.10.21',
    BUNDLE: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/vision_bundle.mjs',
    WASM: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm',
    MODELO: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
    NUM_MANOS: 2,
    CONFIANZA_DETECCION: 0.6,
    CONFIANZA_PRESENCIA: 0.6,
    CONFIANZA_SEGUIMIENTO: 0.5,
    // MediaPipe etiqueta la lateralidad suponiendo imagen de selfie (espejada). Como le pasamos el video
    // SIN espejar, su «Left» es la mano DERECHA de la persona. Se puede comprobar en «Calibrar».
    INVERTIR_LATERALIDAD: true,
  }),

  // Umbrales del motor de gestos (valores iniciales ajustables). Distancias normalizadas por la palma 0–9.
  GESTOS: Object.freeze({
    DEDO_EXTENDIDO_GRADOS: 155,   // ángulo en la articulación PIP para considerar un dedo estirado
    DEDO_DOBLADO_GRADOS: 115,     // por debajo, el dedo está doblado
    PINZA_MAX: 0.32,              // distancia 4–8 / palma para «pinza»
    INCLINACION_ENTRA: 28,        // grados de giro (roll) para entrar a GIRAR_*
    INCLINACION_SALE: 18,         // histéresis: grados para salir
    CABECEO_ENTRA: 0.32,          // (z12 − z0) / palma respecto a la calibración para AVANZAR / RETROCEDER
    CABECEO_SALE: 0.2,
    ZONA_MUERTA_GRADOS: 10,       // movimientos menores se ignoran
    PUNTERO_HORIZONTAL_GRADOS: 40 // el índice apunta a un lado si se aleja menos de esto de la horizontal
  }),

  // Filtro temporal y seguridad del controlador de comandos.
  CONTROL: Object.freeze({
    ESTABLE_MS: 250,              // un gesto debe mantenerse este tiempo para enviarse
    PERDIDA_MS: 200,              // pérdida de manos o ambigüedad con movimiento activo → DETENER
    PETICION_MS: 6000,            // timeout de cada POST
    DETENER_MS: 5000,
  }),

  TIEMPOS: Object.freeze({
    SALUD_MS: 5000,
    CICLO_SALUD_MS: 20000,
    WS_LATIDO_MS: 25000,
    WS_REINTENTOS: 5,             // reconexión con espera creciente y límite
    WS_ESPERA_BASE_MS: 1000,
  }),
});

/* Correspondencia gesto → comando del catálogo. El comando se busca por NOMBRE en el catálogo real
   (GET /vehiculos/{id}); si la unidad no lo tiene, el gesto queda deshabilitado (no se inventan comandos).
   `alternativas` acepta otros nombres equivalentes del catálogo. */
export const MAPA_GESTOS = Object.freeze([
  // Mano IZQUIERDA → desplazamiento por inclinación
  { gesto: 'IZQ_ADELANTE', mano: 'izquierda', tipo: 'movimiento', comando: 'AVANZAR', alternativas: ['ADELANTE'],
    como: 'Mano izquierda abierta, inclina los dedos hacia la cámara' },
  { gesto: 'IZQ_ATRAS', mano: 'izquierda', tipo: 'movimiento', comando: 'RETROCEDER', alternativas: ['ATRAS', 'REVERSA'],
    como: 'Mano izquierda abierta, inclina los dedos hacia atrás (lejos de la cámara)' },
  { gesto: 'IZQ_GIRO_IZQUIERDA', mano: 'izquierda', tipo: 'movimiento', comando: 'GIRAR_IZQUIERDA', alternativas: ['IZQUIERDA', 'ORUGAS_IZQUIERDA'],
    como: 'Mano izquierda abierta, inclínala hacia tu izquierda' },
  { gesto: 'IZQ_GIRO_DERECHA', mano: 'izquierda', tipo: 'movimiento', comando: 'GIRAR_DERECHA', alternativas: ['DERECHA', 'ORUGAS_DERECHA'],
    como: 'Mano izquierda abierta, inclínala hacia tu derecha' },
  // Mano DERECHA → funciones mecánicas
  { gesto: 'DER_INDICE_IZQUIERDA', mano: 'derecha', tipo: 'movimiento', comando: 'TORRETA_IZQUIERDA', alternativas: [],
    como: 'Mano derecha: solo el índice, apuntando a tu izquierda' },
  { gesto: 'DER_INDICE_DERECHA', mano: 'derecha', tipo: 'movimiento', comando: 'TORRETA_DERECHA', alternativas: [],
    como: 'Mano derecha: solo el índice, apuntando a tu derecha' },
  { gesto: 'DER_PINZA', mano: 'derecha', tipo: 'movimiento', comando: 'EXCAVAR', alternativas: ['BAJAR_BRAZO', 'CERRAR_PALA'],
    como: 'Mano derecha: une pulgar e índice (pinza), demás dedos estirados' },
  { gesto: 'DER_PULGAR', mano: 'derecha', tipo: 'movimiento', comando: 'DESCARGAR', alternativas: ['SUBIR_BRAZO', 'ABRIR_PALA'],
    como: 'Mano derecha: pulgar arriba, demás dedos doblados' },
  { gesto: 'DER_V', mano: 'derecha', tipo: 'pulso', comando: 'LUCES', alternativas: ['LUZ'],
    como: 'Mano derecha: índice y medio en «V»' },
  { gesto: 'DER_TRES', mano: 'derecha', tipo: 'pulso', comando: 'MUSICA', alternativas: ['CLAXON', 'BOCINA'],
    como: 'Mano derecha: índice, medio y anular estirados' },
  // Ambas manos
  { gesto: 'AMBOS_PUNOS', mano: 'ambas', tipo: 'detener', comando: 'DETENER', alternativas: ['PARAR', 'ALTO', 'STOP'],
    como: 'Ambas manos en puño: DETENER inmediato' },
]);
