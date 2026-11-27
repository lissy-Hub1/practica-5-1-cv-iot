/* Motor de gestos (práctica 5.1). FUNCIONES PURAS: sin DOM, sin red, sin MediaPipe.
   Entrada: landmarks de MediaPipe (21 puntos {x,y,z} normalizados) + lateralidad + configuración.
   Salida: rasgos geométricos y un gesto CANDIDATO. El filtro temporal y el envío viven en command-controller.js.
   Así este módulo se puede reutilizar tal cual en la app de CONTROL.

   Puntos: 0 muñeca · 1–4 pulgar · 5–8 índice · 9–12 medio · 13–16 anular · 17–20 meñique.
   Coordenadas: MediaPipe entrega x,y en [0,1] de la imagen SIN espejar. Para que «izquierda/derecha» signifique
   lo mismo que ve la persona en pantalla (vista espejo), se usa x' = 1 − x. Para no deformar ángulos, x y z se
   multiplican por el aspecto (ancho/alto) del video. */

export const PUNTOS = Object.freeze({
  MUNECA: 0, PULGAR: [1, 2, 3, 4], INDICE: [5, 6, 7, 8], MEDIO: [9, 10, 11, 12], ANULAR: [13, 14, 15, 16], MENIQUE: [17, 18, 19, 20],
});

/** Conexiones de la mano (para dibujar). */
export const CONEXIONES = Object.freeze([
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
]);

const GRADOS = 180 / Math.PI;
const resta = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const norma = (v) => Math.hypot(v.x, v.y, v.z);
const distancia = (a, b) => norma(resta(a, b));

/** Ángulo (grados) en el vértice b formado por a–b–c. */
export function anguloEn(a, b, c) {
  const u = resta(a, b); const v = resta(c, b);
  const nu = norma(u); const nv = norma(v);
  if (!nu || !nv) return 0;
  const coseno = Math.max(-1, Math.min(1, (u.x * v.x + u.y * v.y + u.z * v.z) / (nu * nv)));
  return Math.acos(coseno) * GRADOS;
}

/** Pasa los landmarks a la «vista espejo» con escala uniforme (x', y, z'). */
export function normalizarPuntos(landmarks, aspecto = 4 / 3) {
  return landmarks.map((p) => ({ x: (1 - p.x) * aspecto, y: p.y, z: (p.z ?? 0) * aspecto }));
}

/** Lado real de la mano según la etiqueta de MediaPipe ('Left'/'Right'). */
export function ladoDeMano(etiqueta, invertir = true) {
  const izquierda = etiqueta === 'Left';
  return (izquierda !== invertir) ? 'izquierda' : 'derecha';
}

function estadoDedo(angulo, cfg) {
  if (angulo >= cfg.DEDO_EXTENDIDO_GRADOS) return 'estirado';
  if (angulo <= cfg.DEDO_DOBLADO_GRADOS) return 'doblado';
  return 'intermedio';
}

/** Rasgos geométricos de una mano (ya normalizada). */
export function rasgosDeMano(p, cfg) {
  const palma = distancia(p[0], p[9]) || 1e-6;                // longitud de palma 0–9: escala de la mano
  const dedo = ([mcp, pip, , punta]) => estadoDedo(anguloEn(p[mcp], p[pip], p[punta]), cfg);
  const anguloPulgar = anguloEn(p[2], p[3], p[4]);
  const pulgarAbierto = anguloPulgar >= 150 && distancia(p[4], p[5]) / palma > 0.45;
  const dedos = {
    pulgar: pulgarAbierto ? 'estirado' : 'doblado',
    indice: dedo(PUNTOS.INDICE), medio: dedo(PUNTOS.MEDIO), anular: dedo(PUNTOS.ANULAR), menique: dedo(PUNTOS.MENIQUE),
  };
  // Inclinación (roll): ángulo del vector 0→9 respecto a la vertical. 0° = dedos arriba; + = hacia la derecha de la persona.
  const v = resta(p[9], p[0]);
  const inclinacion = Math.atan2(v.x, -v.y) * GRADOS;
  // Cabeceo: profundidad de la punta del medio respecto a la muñeca, normalizada. − = dedos hacia la cámara.
  const cabeceo = (p[12].z - p[0].z) / palma;
  // Dirección del índice (5→8): 0° = hacia la derecha de la persona, ±180° = izquierda, −90° = arriba.
  const i = resta(p[8], p[5]);
  const direccionIndice = Math.atan2(i.y, i.x) * GRADOS;
  // Pulgar hacia arriba: vector 2→4 cerca de la vertical.
  const t = resta(p[4], p[2]);
  const pulgarVertical = Math.atan2(t.x, -t.y) * GRADOS;
  return {
    palma, dedos, inclinacion, cabeceo, direccionIndice, pulgarVertical,
    pinza: distancia(p[4], p[8]) / palma,                     // distancia 4–8 / palma
  };
}

const todos = (d, nombres, valor) => nombres.every((n) => d[n] === valor);
const CUATRO = ['indice', 'medio', 'anular', 'menique'];

/** Forma de la mano independiente del lado. */
export function formaDeMano(r, cfg) {
  const d = r.dedos;
  if (todos(d, CUATRO, 'doblado')) {
    return d.pulgar === 'estirado' && Math.abs(r.pulgarVertical) < 40 ? 'PULGAR_ARRIBA' : 'PUNO';
  }
  if (r.pinza < cfg.PINZA_MAX && todos(d, ['medio', 'anular', 'menique'], 'estirado')) return 'PINZA';
  if (todos(d, CUATRO, 'estirado')) return 'ABIERTA';
  if (d.indice === 'estirado' && todos(d, ['medio', 'anular', 'menique'], 'doblado')) return 'INDICE';
  if (todos(d, ['indice', 'medio'], 'estirado') && todos(d, ['anular', 'menique'], 'doblado')) return 'V';
  if (todos(d, ['indice', 'medio', 'anular'], 'estirado') && d.menique === 'doblado') return 'TRES';
  return 'AMBIGUA';
}

/** Mano izquierda: desplazamiento por inclinación (con zona muerta e histéresis respecto al gesto previo). */
export function gestoIzquierda(r, cfg, cal = {}, previo = null) {
  const forma = formaDeMano(r, cfg);
  if (forma === 'PUNO') return 'PUNO';
  if (forma !== 'ABIERTA') return 'AMBIGUO';
  const roll = r.inclinacion - (cal.inclinacion ?? 0);
  const pitch = r.cabeceo - (cal.cabeceo ?? 0);
  const umbral = (gesto, entra, sale) => (previo === gesto ? sale : entra);
  const candidatos = [];
  if (Math.abs(roll) > cfg.ZONA_MUERTA_GRADOS) {
    if (roll <= -umbral('IZQ_GIRO_IZQUIERDA', cfg.INCLINACION_ENTRA, cfg.INCLINACION_SALE)) candidatos.push(['IZQ_GIRO_IZQUIERDA', -roll / cfg.INCLINACION_ENTRA]);
    if (roll >= umbral('IZQ_GIRO_DERECHA', cfg.INCLINACION_ENTRA, cfg.INCLINACION_SALE)) candidatos.push(['IZQ_GIRO_DERECHA', roll / cfg.INCLINACION_ENTRA]);
  }
  if (pitch <= -umbral('IZQ_ADELANTE', cfg.CABECEO_ENTRA, cfg.CABECEO_SALE)) candidatos.push(['IZQ_ADELANTE', -pitch / cfg.CABECEO_ENTRA]);
  if (pitch >= umbral('IZQ_ATRAS', cfg.CABECEO_ENTRA, cfg.CABECEO_SALE)) candidatos.push(['IZQ_ATRAS', pitch / cfg.CABECEO_ENTRA]);
  if (!candidatos.length) return 'NEUTRO';
  candidatos.sort((a, b) => b[1] - a[1]);                     // el eje más marcado gana
  return candidatos[0][0];
}

/** Mano derecha: funciones mecánicas por forma de la mano. */
export function gestoDerecha(r, cfg) {
  const forma = formaDeMano(r, cfg);
  switch (forma) {
    case 'PUNO': return 'PUNO';
    case 'ABIERTA': return 'NEUTRO';
    case 'PINZA': return 'DER_PINZA';
    case 'PULGAR_ARRIBA': return 'DER_PULGAR';
    case 'V': return 'DER_V';
    case 'TRES': return 'DER_TRES';
    case 'INDICE': {
      const a = r.direccionIndice;                              // 0 = derecha, ±180 = izquierda
      if (Math.abs(a) <= cfg.PUNTERO_HORIZONTAL_GRADOS) return 'DER_INDICE_DERECHA';
      if (Math.abs(a) >= 180 - cfg.PUNTERO_HORIZONTAL_GRADOS) return 'DER_INDICE_IZQUIERDA';
      return 'AMBIGUO';
    }
    default: return 'AMBIGUO';
  }
}

const ACTIVOS = (g) => g && !['NEUTRO', 'PUNO', 'AMBIGUO'].includes(g);

/**
 * Interpreta las manos de UN fotograma.
 * @param {Array<{landmarks: Array<{x,y,z}>, etiqueta: 'Left'|'Right', score?: number}>} manos
 * @param {{cfg, invertir?: boolean, aspecto?: number, calibracion?: object, previo?: object}} opciones
 * @returns {{candidato: string, izquierda: object|null, derecha: object|null, motivo: string}}
 *   candidato ∈ gesto de MAPA_GESTOS | 'NEUTRO' | 'SIN_MANOS' | 'AMBIGUO' | 'CONFLICTO'
 */
export function interpretar(manos, { cfg, invertir = true, aspecto = 4 / 3, calibracion = {}, previo = {} }) {
  const porLado = { izquierda: null, derecha: null };
  let duplicada = false;
  for (const m of [...(manos ?? [])].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))) {
    const lado = ladoDeMano(m.etiqueta, invertir);
    if (porLado[lado]) { duplicada = true; continue; }        // dos manos con la misma etiqueta: ambigüedad
    const rasgos = rasgosDeMano(normalizarPuntos(m.landmarks, aspecto), cfg);
    const gesto = lado === 'izquierda'
      ? gestoIzquierda(rasgos, cfg, calibracion.izquierda, previo.izquierda)
      : gestoDerecha(rasgos, cfg);
    porLado[lado] = { lado, gesto, rasgos, forma: formaDeMano(rasgos, cfg), score: m.score ?? null };
  }
  const { izquierda, derecha } = porLado;
  const resultado = (candidato, motivo) => ({ candidato, izquierda, derecha, motivo });

  if (!izquierda && !derecha) return resultado('SIN_MANOS', 'No se detectan manos');
  if (izquierda?.gesto === 'PUNO' && derecha?.gesto === 'PUNO') return resultado('AMBOS_PUNOS', 'Ambas manos en puño');
  if (duplicada) return resultado('AMBIGUO', 'Dos manos con la misma lateralidad');
  const activos = [izquierda, derecha].filter((m) => ACTIVOS(m?.gesto));
  if (activos.length > 1) return resultado('CONFLICTO', 'Las dos manos piden comandos distintos');
  if (activos.length === 1) return resultado(activos[0].gesto, `Mano ${activos[0].lado}`);
  if ([izquierda, derecha].some((m) => m?.gesto === 'AMBIGUO')) return resultado('AMBIGUO', 'Gesto no reconocido');
  return resultado('NEUTRO', 'Manos en reposo');
}

/** Toma la postura actual como neutra (mano izquierda abierta y recta). Devuelve la calibración o un error. */
export function calibrar(manos, { cfg, invertir = true, aspecto = 4 / 3 }) {
  const calibracion = {};
  for (const m of manos ?? []) {
    const lado = ladoDeMano(m.etiqueta, invertir);
    const r = rasgosDeMano(normalizarPuntos(m.landmarks, aspecto), cfg);
    if (formaDeMano(r, cfg) !== 'ABIERTA') continue;
    calibracion[lado] = { inclinacion: r.inclinacion, cabeceo: r.cabeceo, palma: r.palma };
  }
  if (!calibracion.izquierda) {
    return { ok: false, motivo: 'Muestra la mano IZQUIERDA abierta y recta frente a la cámara para calibrar.' };
  }
  if (Math.abs(calibracion.izquierda.inclinacion) > 35) {
    return { ok: false, motivo: 'Endereza la mano izquierda (dedos hacia arriba) y vuelve a calibrar.' };
  }
  return { ok: true, calibracion };
}
