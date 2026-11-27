/* Pruebas unitarias del motor de gestos con landmarks sintéticos. Ejecutar: node --test tests/ */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../js/config.js';
import { interpretar, calibrar, ladoDeMano, anguloEn } from '../js/gesture-engine.js';
import { manoSintetica as mano, PUNO } from './manos-sinteticas.mjs';

const cfg = CONFIG.GESTOS;
const ver = (manos, extra = {}) => interpretar(manos, { cfg, ...extra }).candidato;
const abiertaIzq = (o = {}) => mano({ lado: 'izquierda', ...o });
const derecha = (dedos, o = {}) => mano({ lado: 'derecha', dedos, ...o });

test('geometría básica: ángulo recto y llano', () => {
  assert.equal(Math.round(anguloEn({ x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 })), 90);
  assert.equal(Math.round(anguloEn({ x: -1, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 })), 180);
});

test('lateralidad: con video sin espejar, «Left» de MediaPipe es la mano derecha', () => {
  assert.equal(ladoDeMano('Left', true), 'derecha');
  assert.equal(ladoDeMano('Right', true), 'izquierda');
  assert.equal(ladoDeMano('Left', false), 'izquierda');
});

test('sin manos → SIN_MANOS; mano izquierda abierta y recta → NEUTRO', () => {
  assert.equal(ver([]), 'SIN_MANOS');
  assert.equal(ver([abiertaIzq()]), 'NEUTRO');
});

test('mano izquierda: inclinación a la derecha/izquierda → GIRAR', () => {
  assert.equal(ver([abiertaIzq({ inclinacion: 40 })]), 'IZQ_GIRO_DERECHA');
  assert.equal(ver([abiertaIzq({ inclinacion: -40 })]), 'IZQ_GIRO_IZQUIERDA');
});

test('mano izquierda: zona muerta (5°) no mueve', () => {
  assert.equal(ver([abiertaIzq({ inclinacion: 5 })]), 'NEUTRO');
});

test('histéresis: a 22° se mantiene el giro si ya estaba activo, pero no entra desde reposo', () => {
  assert.equal(ver([abiertaIzq({ inclinacion: 22 })]), 'NEUTRO');
  assert.equal(ver([abiertaIzq({ inclinacion: 22 })], { previo: { izquierda: 'IZQ_GIRO_DERECHA' } }), 'IZQ_GIRO_DERECHA');
});

test('mano izquierda: cabeceo hacia la cámara → AVANZAR; hacia atrás → RETROCEDER', () => {
  assert.equal(ver([abiertaIzq({ cabeceo: 35 })]), 'IZQ_ADELANTE');
  assert.equal(ver([abiertaIzq({ cabeceo: -35 })]), 'IZQ_ATRAS');
});

test('el tamaño de la mano (distancia a la cámara) no cambia el gesto', () => {
  for (const escala of [0.07, 0.14, 0.25]) {
    assert.equal(ver([abiertaIzq({ inclinacion: 40, escala })]), 'IZQ_GIRO_DERECHA');
    assert.equal(ver([derecha({ medio: 'doblado', anular: 'doblado', menique: 'doblado' }, { dirIndice: [1, 0], escala })]), 'DER_INDICE_DERECHA');
  }
});

test('mano derecha: índice a la derecha/izquierda → TORRETA', () => {
  const soloIndice = { medio: 'doblado', anular: 'doblado', menique: 'doblado' };
  assert.equal(ver([derecha(soloIndice, { dirIndice: [1, 0] })]), 'DER_INDICE_DERECHA');
  assert.equal(ver([derecha(soloIndice, { dirIndice: [-1, 0] })]), 'DER_INDICE_IZQUIERDA');
  assert.equal(ver([derecha(soloIndice)]), 'AMBIGUO');           // índice hacia arriba: no es torreta
});

test('mano derecha: pinza, pulgar arriba, V y tres dedos', () => {
  assert.equal(ver([derecha({ pulgar: 'pinza' })]), 'DER_PINZA');
  assert.equal(ver([derecha({ ...PUNO, pulgar: 'arriba' })]), 'DER_PULGAR');
  assert.equal(ver([derecha({ anular: 'doblado', menique: 'doblado', pulgar: 'doblado' })]), 'DER_V');
  assert.equal(ver([derecha({ menique: 'doblado', pulgar: 'doblado' })]), 'DER_TRES');
  assert.equal(ver([derecha({})]), 'NEUTRO');                    // abierta = reposo
});

test('ambos puños → AMBOS_PUNOS (DETENER prioritario)', () => {
  assert.equal(ver([mano({ lado: 'izquierda', dedos: PUNO }), derecha(PUNO)]), 'AMBOS_PUNOS');
});

test('las dos manos piden comandos → CONFLICTO', () => {
  const soloIndice = { medio: 'doblado', anular: 'doblado', menique: 'doblado' };
  assert.equal(ver([abiertaIzq({ inclinacion: 40 }), derecha(soloIndice, { dirIndice: [1, 0] })]), 'CONFLICTO');
});

test('mano izquierda girando + derecha abierta → solo el giro', () => {
  assert.equal(ver([abiertaIzq({ inclinacion: -40 }), derecha({})]), 'IZQ_GIRO_IZQUIERDA');
});

test('dos manos con la misma lateralidad → AMBIGUO', () => {
  assert.equal(ver([abiertaIzq(), abiertaIzq({ inclinacion: 40 })]), 'AMBIGUO');
});

test('mano invertida (dedos hacia abajo) no se confunde con un comando de la derecha', () => {
  const r = interpretar([abiertaIzq({ inclinacion: 180 })], { cfg });
  assert.ok(['IZQ_GIRO_DERECHA', 'IZQ_GIRO_IZQUIERDA', 'NEUTRO'].includes(r.candidato));
  assert.equal(r.derecha, null);
});

test('calibración: la postura calibrada se vuelve el centro', () => {
  const r = calibrar([abiertaIzq({ inclinacion: 15 })], { cfg });
  assert.ok(r.ok);
  assert.equal(ver([abiertaIzq({ inclinacion: 15 })], { calibracion: r.calibracion }), 'NEUTRO');
  assert.equal(ver([abiertaIzq({ inclinacion: 15 + 40 })], { calibracion: r.calibracion }), 'IZQ_GIRO_DERECHA');
});

test('calibración rechaza la mano izquierda cerrada o muy inclinada', () => {
  assert.equal(calibrar([mano({ lado: 'izquierda', dedos: PUNO })], { cfg }).ok, false);
  assert.equal(calibrar([abiertaIzq({ inclinacion: 60 })], { cfg }).ok, false);
  assert.equal(calibrar([], { cfg }).ok, false);
});
