/* Figuras de manos para el catálogo de gestos. Se dibujan con SVG creado por DOM (sin innerHTML).
   Cada dedo es una línea gruesa de punta redonda: primero se pinta el contorno de todas las piezas y luego el
   relleno encima, así la mano se ve como una sola silueta. La mano base es la DERECHA vista en espejo
   (como en la cámara): pulgar hacia la izquierda de la pantalla. La izquierda es su reflejo. */

const NS = 'http://www.w3.org/2000/svg';
const ANCHO_DEDO = 9;

function el(nombre, atributos = {}, ...hijos) {
  const n = document.createElementNS(NS, nombre);
  for (const [k, v] of Object.entries(atributos)) n.setAttribute(k, v);
  for (const h of hijos) n.append(h);
  return n;
}

// Base de cada dedo (sobre la palma) y punta cuando está estirado.
const DEDOS = {
  indice: { base: [37.5, 50], punta: [37.5, 22] },
  medio: { base: [47, 49], punta: [47, 16] },
  anular: { base: [56.5, 50], punta: [56.5, 20] },
  menique: { base: [65, 53], punta: [65, 30] },
};
const PULGAR = { estirado: [[35, 69], [17, 50]], arriba: [[32, 62], [27, 42], [27, 24]] };

/** Piezas de una mano a partir de la postura. Cada pieza = { pts: [[x, y]…], w } (polilínea gruesa). */
function piezas(p) {
  const lista = [{ pts: [[51, 80], [51, 94]], w: 19 }];          // muñeca
  for (const [nombre, d] of Object.entries(DEDOS)) {
    const [bx, by] = d.base;
    let pts;
    if (p.trazos?.[nombre]) pts = p.trazos[nombre];
    else if (p[nombre] === 'estirado') pts = [d.base, [d.punta[0] + (p.abrir?.[nombre] ?? 0), d.punta[1]]];
    else pts = [d.base, [bx, by - 5]];                            // doblado: solo asoma el nudillo
    lista.push({ pts, w: ANCHO_DEDO });
  }
  const pulgar = p.trazos?.pulgar ?? PULGAR[p.pulgar];
  if (pulgar) lista.push({ pts: pulgar, w: 10 });
  return { lista, plegado: !pulgar };
}

const linea = ({ pts, w }, extra) => el('polyline', { points: pts.map((q) => q.join(',')).join(' '), 'stroke-width': w + extra });

function capa(lista, { contorno }) {
  const g = el('g', { class: contorno ? 'fig-contorno' : 'fig-relleno' });
  const extra = contorno ? 4.5 : 0;
  g.append(el('rect', { x: 31 - extra / 2, y: 45 - extra / 2, width: 40 + extra, height: 37 + extra, rx: 13 + extra / 2 }));
  for (const pieza of lista) g.append(linea(pieza, extra));
  return g;
}

/** Una mano completa en un <g>. lado: 'izquierda' | 'derecha'. */
function mano(postura, lado) {
  const { lista, plegado } = piezas(postura);
  const g = el('g', {}, capa(lista, { contorno: true }), capa(lista, { contorno: false }));
  if (plegado) {                                                  // pulgar doblado sobre la palma
    const pulgar = { pts: [[35, 68], [53, 64]], w: 10 };
    g.append(el('g', { class: 'fig-contorno' }, linea(pulgar, 4.5)), el('g', { class: 'fig-relleno' }, linea(pulgar, 0)));
  } else {
    g.append(el('path', { class: 'fig-detalle', d: 'M41 73 q10 4 21 0' }));   // pliegue de la palma
  }
  if (postura.pinza) g.append(el('circle', { class: 'fig-chispa', cx: postura.pinza[0], cy: postura.pinza[1], r: 3.6 }));
  return lado === 'izquierda' ? el('g', { transform: 'translate(100 0) scale(-1 1)' }, g) : g;
}

const ABIERTA = { indice: 'estirado', medio: 'estirado', anular: 'estirado', menique: 'estirado', pulgar: 'estirado' };
const PUNO = { indice: 'doblado', medio: 'doblado', anular: 'doblado', menique: 'doblado', pulgar: 'doblado' };

/** Flechas que indican el movimiento (en coordenadas de pantalla). */
function flecha(d) {
  return el('g', { class: 'fig-flecha' }, el('path', { d: d.trazo }), el('path', { d: d.punta, class: 'fig-flecha-punta' }));
}
const FLECHAS = {
  adelante: { trazo: 'M86 18 Q96 40 86 66', punta: 'M80 61 L86 69 L92 61' },
  atras: { trazo: 'M86 66 Q96 44 86 18', punta: 'M80 23 L86 15 L92 23' },
  izquierda: { trazo: 'M72 9 Q50 0 28 9', punta: 'M32 3 L25 10 L34 14' },
  derecha: { trazo: 'M28 9 Q50 0 72 9', punta: 'M68 3 L75 10 L66 14' },
};

const FIGURAS = {
  IZQ_ADELANTE: () => [el('g', { transform: 'translate(0 10) scale(1 .82)' }, mano(ABIERTA, 'izquierda')), flecha(FLECHAS.adelante)],
  IZQ_ATRAS: () => [el('g', { transform: 'translate(0 10) scale(1 .82)' }, mano(ABIERTA, 'izquierda')), flecha(FLECHAS.atras)],
  IZQ_GIRO_IZQUIERDA: () => [el('g', { transform: 'rotate(-28 50 70)' }, mano(ABIERTA, 'izquierda')), flecha(FLECHAS.izquierda)],
  IZQ_GIRO_DERECHA: () => [el('g', { transform: 'rotate(28 50 70)' }, mano(ABIERTA, 'izquierda')), flecha(FLECHAS.derecha)],
  DER_INDICE_IZQUIERDA: () => [el('g', { transform: 'translate(4 0) rotate(-90 50 60)' }, mano({ ...PUNO, indice: 'estirado' }, 'derecha'))],
  DER_INDICE_DERECHA: () => [el('g', { transform: 'translate(-4 0) rotate(90 50 60)' }, mano({ ...PUNO, indice: 'estirado' }, 'derecha'))],
  DER_PINZA: () => [mano({
    ...ABIERTA,
    trazos: { indice: [[37.5, 50], [35, 28], [19.5, 34.5]], pulgar: [[35, 69], [15, 55], [17.5, 38]] },
    pinza: [18.5, 36.5],
  }, 'derecha')],
  DER_PULGAR: () => [mano({ ...PUNO, pulgar: 'arriba' }, 'derecha')],
  DER_V: () => [mano({ ...PUNO, indice: 'estirado', medio: 'estirado', abrir: { indice: -7, medio: 6 } }, 'derecha')],
  DER_TRES: () => [mano({ ...PUNO, indice: 'estirado', medio: 'estirado', anular: 'estirado' }, 'derecha')],
  AMBOS_PUNOS: () => [
    el('g', { transform: 'translate(-9 2) scale(.74)' }, mano(PUNO, 'izquierda')),
    el('g', { transform: 'translate(35 2) scale(.74)' }, mano(PUNO, 'derecha')),
  ],
};

/** Devuelve un <svg> con la figura del gesto, o null si no hay figura. */
export function figuraGesto(gesto, lado) {
  const dibujar = FIGURAS[gesto];
  if (!dibujar) return null;
  return el('svg', { viewBox: '0 0 100 100', class: 'figura', 'data-lado': lado, 'aria-hidden': 'true', focusable: 'false' }, ...dibujar());
}
