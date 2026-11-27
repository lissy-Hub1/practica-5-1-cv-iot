/* Pruebas del controlador: filtro de 250 ms, DETENER prioritario, sin ráfagas, errores y respuestas tardías.
   El tiempo se simula pasando `ahora` (ms) a actualizar(); el envío es un adaptador falso. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, MAPA_GESTOS } from '../js/config.js';
import { crearControlador, ESTADOS } from '../js/command-controller.js';

const cfg = CONFIG.CONTROL;
const resolver = (gesto) => {
  const m = MAPA_GESTOS.find((g) => g.gesto === gesto);
  return m ? { nombre: m.comando, tipo: m.tipo } : null;
};
const tick = () => new Promise((r) => setTimeout(r, 0));

function preparar({ modo = 'REAL', enviar } = {}) {
  const enviados = [];
  const eventos = [];
  const c = crearControlador({
    cfg, resolver,
    enviar: enviar ?? (async (nombre) => { enviados.push(nombre); return { comando: nombre }; }),
    alEvento: (e) => eventos.push(e),
  });
  c.cambiarModo(modo);
  return { c, enviados, eventos };
}
/** Mantiene un candidato de `desde` a `hasta` ms, un fotograma cada 33 ms. */
async function mantener(c, candidato, desde, hasta) {
  for (let t = desde; t <= hasta; t += 33) { c.actualizar({ candidato }, t); await tick(); }
}

test('inicia DESARMADO y no envía aunque haya gestos', async () => {
  const { c, enviados } = preparar();
  assert.equal(c.estado, ESTADOS.DESARMADO);
  await mantener(c, 'IZQ_ADELANTE', 0, 1000);
  assert.deepEqual(enviados, []);
});

test('modo LOCAL simula y no llama a la API', async () => {
  const { c, enviados, eventos } = preparar({ modo: 'LOCAL' });
  c.armar();
  assert.equal(c.estado, ESTADOS.LOCAL);
  await mantener(c, 'IZQ_ADELANTE', 0, 600);
  assert.deepEqual(enviados, []);
  assert.equal(eventos.filter((e) => e.tipo === 'simulado' && e.comando === 'AVANZAR').length, 1);
});

test('un gesto estable 250 ms se envía UNA sola vez (sin ráfagas)', async () => {
  const { c, enviados } = preparar();
  c.armar();
  await mantener(c, 'IZQ_ADELANTE', 0, 2000);
  assert.deepEqual(enviados, ['AVANZAR']);
});

test('un gesto que parpadea menos de 250 ms no se envía', async () => {
  const { c, enviados } = preparar();
  c.armar();
  for (let t = 0; t < 1500; t += 33) {
    c.actualizar({ candidato: Math.floor(t / 150) % 2 ? 'IZQ_ADELANTE' : 'NEUTRO' }, t);
    await tick();
  }
  assert.deepEqual(enviados, []);
});

test('cambio de dirección: DETENER y luego el nuevo movimiento', async () => {
  const { c, enviados } = preparar();
  c.armar();
  await mantener(c, 'IZQ_ADELANTE', 0, 400);
  await mantener(c, 'IZQ_GIRO_DERECHA', 433, 900);
  assert.deepEqual(enviados, ['AVANZAR', 'DETENER', 'GIRAR_DERECHA']);
  assert.equal(c.activo, 'GIRAR_DERECHA');
});

test('pérdida de manos 200 ms con movimiento activo → DETENER (una vez)', async () => {
  const { c, enviados } = preparar();
  c.armar();
  await mantener(c, 'IZQ_ADELANTE', 0, 400);
  await mantener(c, 'SIN_MANOS', 433, 1200);
  assert.deepEqual(enviados, ['AVANZAR', 'DETENER']);
});

test('pérdida breve (< 200 ms) no detiene', async () => {
  const { c, enviados } = preparar();
  c.armar();
  await mantener(c, 'IZQ_ADELANTE', 0, 400);
  await mantener(c, 'SIN_MANOS', 433, 566);
  await mantener(c, 'IZQ_ADELANTE', 599, 1000);
  assert.deepEqual(enviados, ['AVANZAR']);
});

test('ambos puños → DETENER inmediato, sin esperar el filtro', async () => {
  const { c, enviados } = preparar();
  c.armar();
  await mantener(c, 'IZQ_ADELANTE', 0, 400);
  c.actualizar({ candidato: 'AMBOS_PUNOS' }, 433);
  await tick();
  assert.deepEqual(enviados, ['AVANZAR', 'DETENER']);
  await mantener(c, 'AMBOS_PUNOS', 466, 1200);           // mantenerlos no repite DETENER
  assert.equal(enviados.filter((n) => n === 'DETENER').length, 1);
});

test('mano en reposo tras un movimiento → DETENER', async () => {
  const { c, enviados } = preparar();
  c.armar();
  await mantener(c, 'DER_PINZA', 0, 400);
  await mantener(c, 'NEUTRO', 433, 900);
  assert.deepEqual(enviados, ['EXCAVAR', 'DETENER']);
});

test('conflicto sostenido con movimiento activo → DETENER', async () => {
  const { c, enviados } = preparar();
  c.armar();
  await mantener(c, 'IZQ_ADELANTE', 0, 400);
  await mantener(c, 'CONFLICTO', 433, 900);
  assert.deepEqual(enviados, ['AVANZAR', 'DETENER']);
});

test('pulso (LUCES) se envía una vez y se repite solo tras pasar por reposo', async () => {
  const { c, enviados } = preparar();
  c.armar();
  await mantener(c, 'DER_V', 0, 900);
  await mantener(c, 'NEUTRO', 933, 1400);
  await mantener(c, 'DER_V', 1433, 2000);
  assert.deepEqual(enviados, ['LUCES', 'LUCES']);
});

test('error HTTP: pasa a ERROR, intenta DETENER y no vuelve a enviar hasta rearmar', async () => {
  const enviados = [];
  const { c } = preparar({
    enviar: async (nombre) => { enviados.push(nombre); if (nombre !== 'DETENER') throw new Error('HTTP 500'); return {}; },
  });
  c.armar();
  await mantener(c, 'IZQ_ADELANTE', 0, 400);
  await tick();
  assert.equal(c.estado, ESTADOS.ERROR);
  assert.deepEqual(enviados, ['AVANZAR', 'DETENER']);
  await mantener(c, 'IZQ_GIRO_DERECHA', 433, 1500);
  assert.deepEqual(enviados, ['AVANZAR', 'DETENER']);    // no se reanuda solo
  c.armar();
  assert.equal(c.estado, ESTADOS.ARMADO);
});

test('respuesta tardía después de DETENER se ignora', async () => {
  let liberar;
  const eventos = [];
  const c = crearControlador({
    cfg, resolver, alEvento: (e) => eventos.push(e),
    enviar: (nombre) => (nombre === 'DETENER' ? Promise.resolve({}) : new Promise((r) => { liberar = () => r({}); })),
  });
  c.cambiarModo('REAL');
  c.armar();
  await mantener(c, 'IZQ_ADELANTE', 0, 400);              // AVANZAR queda «en vuelo»
  await c.detener('Botón DETENER');
  liberar();
  await tick(); await tick();
  assert.ok(eventos.some((e) => e.tipo === 'ignorado' && e.comando === 'AVANZAR'));
  assert.equal(c.activo, null);
});

test('desarmar con movimiento activo pide DETENER y queda DESARMADO', async () => {
  const { c, enviados } = preparar();
  c.armar();
  await mantener(c, 'IZQ_GIRO_IZQUIERDA', 0, 400);
  c.desarmar('Cámara cerrada');
  await tick();
  assert.equal(c.estado, ESTADOS.DESARMADO);
  assert.deepEqual(enviados, ['GIRAR_IZQUIERDA', 'DETENER']);
});
