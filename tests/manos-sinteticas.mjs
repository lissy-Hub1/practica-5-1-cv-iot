/* Generador de manos sintéticas (21 landmarks) para probar el motor de gestos sin cámara.
   Se construye la mano en la «vista espejo» (como la ve la persona): muñeca en el origen, dedos hacia arriba
   (y negativa), palma 0–9 de longitud 1. Luego se rota (inclinación), se cabecea (hacia/lejos de la cámara),
   se escala y se convierte al formato crudo de MediaPipe (x sin espejar, normalizado a [0,1]). */

const ARRIBA = [0, -1];
const MCP = { indice: [0.35, -0.95], medio: [0, -1], anular: [-0.22, -0.95], menique: [-0.42, -0.85] };
const LARGO = [0.42, 0.26, 0.22];                         // MCP→PIP, PIP→DIP, DIP→punta

function dedo(base, estado, dir = ARRIBA) {
  const [bx, by] = base;
  if (estado === 'estirado') {
    const pts = []; let x = bx; let y = by;
    for (const l of LARGO) { x += dir[0] * l; y += dir[1] * l; pts.push([x, y, 0]); }
    return pts;
  }
  // doblado: sube a la PIP y regresa hacia la palma
  const pip = [bx, by - 0.32, -0.05];
  const dip = [bx, by - 0.16, -0.22];
  const punta = [bx, by + 0.02, -0.2];
  return [pip, dip, punta];
}

function pulgar(estado) {
  const cmc = [0.3, -0.18, 0];
  if (estado === 'estirado') return [cmc, [0.55, -0.35, 0], [0.72, -0.52, 0], [0.9, -0.7, 0]];
  if (estado === 'arriba') return [cmc, [0.45, -0.45, 0], [0.45, -0.95, 0], [0.45, -1.5, 0]];
  if (estado === 'pinza') return [cmc, [0.55, -0.45, 0], [0.62, -0.85, 0], [0.5, -1.12, 0]];
  return [cmc, [0.45, -0.35, 0], [0.35, -0.55, 0], [0.15, -0.6, 0]];  // doblado sobre la palma
}

/**
 * @param {object} o
 * @param {'izquierda'|'derecha'} o.lado  mano REAL de la persona
 * @param {{pulgar?, indice?, medio?, anular?, menique?}} o.dedos  'estirado' | 'doblado' (pulgar: 'arriba' | 'pinza')
 * @param {number} [o.inclinacion]  grados; + hacia la derecha de la persona
 * @param {number} [o.cabeceo]  grados; + dedos hacia la cámara
 * @param {[number, number]} [o.dirIndice]  dirección del índice en vista espejo (p. ej. [1,0] = a la derecha)
 * @param {number} [o.escala]  tamaño de la mano en la imagen
 * @param {boolean} [o.invertir]  convención de lateralidad de MediaPipe (true = video sin espejar)
 */
export function manoSintetica({
  lado, dedos = {}, inclinacion = 0, cabeceo = 0, dirIndice = ARRIBA, escala = 0.14,
  centro = [0.5, 0.75], aspecto = 4 / 3, invertir = true, score = 0.95,
}) {
  const d = { pulgar: 'estirado', indice: 'estirado', medio: 'estirado', anular: 'estirado', menique: 'estirado', ...dedos };
  let pts = [[0, 0, 0], ...pulgar(d.pulgar)];
  pts.push([...MCP.indice, 0], ...dedo(MCP.indice, d.indice, dirIndice));
  if (d.pulgar === 'pinza') pts[8] = [0.52, -1.14, 0];      // la punta del índice toca la del pulgar
  pts.push([...MCP.medio, 0], ...dedo(MCP.medio, d.medio));
  pts.push([...MCP.anular, 0], ...dedo(MCP.anular, d.anular));
  pts.push([...MCP.menique, 0], ...dedo(MCP.menique, d.menique));

  const t = (inclinacion * Math.PI) / 180;
  const f = (cabeceo * Math.PI) / 180;
  pts = pts.map(([x, y, z]) => {
    const yc = y * Math.cos(f); const zc = z + y * Math.sin(f);               // cabeceo: dedos hacia la cámara → z negativa
    return [x * Math.cos(t) - yc * Math.sin(t), x * Math.sin(t) + yc * Math.cos(t), zc];
  });
  const landmarks = pts.map(([x, y, z]) => {
    const X = centro[0] * aspecto + x * escala;            // vista espejo, unidades uniformes
    return { x: 1 - X / aspecto, y: centro[1] + y * escala, z: (z * escala) / aspecto };
  });
  const etiquetaEspejo = lado === 'izquierda' ? 'Left' : 'Right';
  const etiqueta = invertir ? (etiquetaEspejo === 'Left' ? 'Right' : 'Left') : etiquetaEspejo;
  return { landmarks, etiqueta, score };
}

export const PUNO = { pulgar: 'doblado', indice: 'doblado', medio: 'doblado', anular: 'doblado', menique: 'doblado' };
