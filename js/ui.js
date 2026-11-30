/* Interfaz: SOLO pinta. Todo texto que viene de la red o del usuario se escribe con textContent (nunca innerHTML). */

import { figuraGesto } from './hand-figures.js';

const $ = (id) => document.getElementById(id);
const MAX_CONSOLA = 80;

export const NOMBRES_GESTO = Object.freeze({
  IZQ_ADELANTE: 'Inclinar hacia adelante', IZQ_ATRAS: 'Inclinar hacia atrás',
  IZQ_GIRO_IZQUIERDA: 'Inclinar a la izquierda', IZQ_GIRO_DERECHA: 'Inclinar a la derecha',
  DER_INDICE_IZQUIERDA: 'Índice a la izquierda', DER_INDICE_DERECHA: 'Índice a la derecha',
  DER_PINZA: 'Pinza', DER_PULGAR: 'Pulgar arriba', DER_V: 'Dedos en V', DER_TRES: 'Tres dedos',
  AMBOS_PUNOS: 'Ambos puños', NEUTRO: 'En reposo', SIN_MANOS: 'Sin manos', AMBIGUO: 'Ambiguo', CONFLICTO: 'Conflicto',
  PUNO: 'Puño',
});
export const nombreGesto = (g) => NOMBRES_GESTO[g] ?? g ?? '—';

function crear(etiqueta, atributos = {}, ...hijos) {
  const el = document.createElement(etiqueta);
  for (const [k, v] of Object.entries(atributos)) if (v != null) el.setAttribute(k, v);
  for (const h of hijos) if (h != null) el.append(h instanceof Node ? h : String(h));
  return el;
}

const hora = (t = Date.now()) => new Date(t).toLocaleTimeString('es-MX', { hour12: false }) + '.' + String(new Date(t).getMilliseconds()).padStart(3, '0');
export { hora };

export function indicador(nombre, tono, texto) {
  const li = document.querySelector(`.kpi[data-indicador="${nombre}"]`);
  if (!li) return;
  li.dataset.tono = tono;
  li.querySelector('[data-estado]').textContent = texto;
  if (nombre === 'ws') {                       // copias del estado del WSS sobre la cámara y en el panel en vivo
    for (const e of document.querySelectorAll('[data-ws-espejo]')) {
      e.dataset.tono = tono;
      e.querySelector('[data-ws-texto]').textContent = texto;
    }
  }
}

export function log(tipo, texto) {
  const lista = $('consola');
  const li = crear('li', { 'data-tipo': tipo }, crear('time', {}, hora()), crear('span', {}, texto));
  lista.append(li);
  while (lista.children.length > MAX_CONSOLA) lista.firstElementChild.remove();
  lista.scrollTop = lista.scrollHeight;
}
export const limpiarConsola = () => $('consola').replaceChildren();

export function aviso(tipo, texto, ms = 4500) {
  const el = crear('div', { class: 'aviso', 'data-tipo': tipo, role: tipo === 'error' ? 'alert' : 'status' }, texto);
  $('avisos').append(el);
  setTimeout(() => el.remove(), ms);
}

export function estadoControl(snap, { puedeReal }) {
  const e = $('estadoControl');
  e.dataset.estado = snap.estado;
  e.textContent = snap.estado === 'LOCAL' ? 'LOCAL (simulación)' : snap.estado;
  const armado = snap.estado !== 'DESARMADO' && snap.estado !== 'ERROR';
  const b = $('btnArmar');
  b.setAttribute('aria-pressed', String(armado));
  b.querySelector('span').textContent = armado ? 'Desarmar' : (snap.estado === 'ERROR' ? 'Rearmar' : 'Armar');
  b.disabled = !armado && snap.modo === 'REAL' && !puedeReal;
  $('modoLocal').checked = snap.modo === 'LOCAL';
  $('modoReal').checked = snap.modo === 'REAL';
  const hud = $('hudEstado');
  hud.dataset.estado = snap.estado;
  hud.textContent = snap.estado === 'LOCAL' ? 'LOCAL' : snap.estado;
}

export function notaControl(texto) { $('notaControl').textContent = texto; }

export function flujo(campo, texto, tono = '') {
  const dd = $(`flujo${campo}`);
  dd.textContent = texto;
  if (tono) dd.dataset.tono = tono; else delete dd.dataset.tono;
}

const f1 = (n) => (Number.isFinite(n) ? n.toFixed(1) : '—');

export function manos(resultado) {
  for (const lado of ['izquierda', 'derecha']) {
    const m = resultado?.[lado];
    const sufijo = lado === 'izquierda' ? 'Izquierda' : 'Derecha';
    if (!m) { $(`gesto${sufijo}`).textContent = '—'; $(`datos${sufijo}`).textContent = 'Sin detectar'; continue; }
    $(`gesto${sufijo}`).textContent = nombreGesto(m.gesto);
    const r = m.rasgos;
    const dedos = ['pulgar', 'indice', 'medio', 'anular', 'menique'].map((d) => (r.dedos[d] === 'estirado' ? '1' : r.dedos[d] === 'doblado' ? '0' : '·')).join('');
    $(`datos${sufijo}`).textContent = lado === 'izquierda'
      ? `Inclinación ${f1(r.inclinacion)}° · cabeceo ${f1(r.cabeceo)} · dedos ${dedos} · lateralidad ${Math.round((m.score ?? 0) * 100)}%`
      : `Forma ${m.forma.toLowerCase()} · pinza 4–8 ${f1(r.pinza)} · dedos ${dedos} · lateralidad ${Math.round((m.score ?? 0) * 100)}%`;
  }
}

export function candidato(texto, tipo = '') {
  const el = $('lienzoCandidato');
  el.textContent = texto;
  if (tipo) el.dataset.tipo = tipo; else delete el.dataset.tipo;
}

/** Catálogo: figura de la mano, gesto, cómo hacerlo, comando y si existe en el catálogo REAL de la unidad. */
export function leyenda(mapa, resolverCatalogo) {
  const LADOS = { izquierda: 'Mano izquierda', derecha: 'Mano derecha', ambas: 'Ambas manos' };
  $('leyenda').replaceChildren(...mapa.map((g) => {
    const cat = resolverCatalogo(g);
    return crear('li', { class: 'gesto', 'data-gesto': g.gesto, 'data-comando': g.comando, 'data-lado': g.mano },
      crear('div', { class: 'gesto-figura' }, figuraGesto(g.gesto, g.mano)),
      crear('div', { class: 'gesto-info' },
        crear('span', { class: 'mano-chip', 'data-lado': g.mano }, LADOS[g.mano] ?? g.mano),
        crear('span', { class: 'gesto-nombre' }, nombreGesto(g.gesto)),
        crear('span', { class: 'gesto-como' }, g.como),
        crear('span', { class: 'gesto-cmd' },
          crear('span', { class: 'cmd' }, cat?.nombre ?? g.comando),
          cat ? crear('span', { class: 'cat' }, `id ${cat.id_comando} · código ${cat.codigo ?? '—'}`)
            : cat === undefined ? crear('span', { class: 'cat', 'data-falta': 'pendiente' }, 'Inicia sesión para verificar')
              : crear('span', { class: 'cat', 'data-falta': 'true' }, 'No está en el catálogo'))),
    );
  }));
}

/** Gesto que la cámara detecta ahora (contorno) y comando que el WSS reporta en ejecución (relleno). */
export function resaltarLeyenda(gesto) {
  for (const li of document.querySelectorAll('#leyenda .gesto')) li.dataset.activo = String(li.dataset.gesto === gesto);
}
export function marcarEjecucion(gesto) {
  for (const li of document.querySelectorAll('#leyenda .gesto')) li.dataset.ejecutando = String(li.dataset.gesto === gesto);
}

/** Panel «En ejecución»: SOLO lo que llegó por el WebSocket (no lo que se simula en local). */
export function enVivo(datos) {
  const caja = $('envivo');
  if (!datos) {
    caja.dataset.tono = 'neutro';
    $('envivoComando').textContent = 'Sin movimientos';
    $('envivoFigura').replaceChildren();
    return;
  }
  const { comando, gesto, lado, tono } = datos;
  caja.dataset.tono = tono;
  $('envivoComando').textContent = comando ?? '—';
  $('envivoFigura').replaceChildren(figuraGesto(gesto, lado) ?? crear('span', { class: 'envivo-sin' }, '•'));
  caja.classList.remove('pulso'); void caja.offsetWidth; caja.classList.add('pulso');
}
export function detalleEnVivo(texto) { $('envivoDetalle').textContent = texto; }

export function cuenta(sesion) {
  $('cuenta').hidden = !sesion;
  $('login').hidden = Boolean(sesion);
  if (!sesion) return;
  const nombre = sesion.usuario?.nombre || sesion.usuario?.email || 'Cuenta';
  $('cuentaAvatar').textContent = nombre.charAt(0).toUpperCase();
  $('cuentaNombre').textContent = nombre;
  $('cuentaNombre').title = sesion.usuario?.email ?? '';
  $('cuentaRol').textContent = { ADMIN: 'Administrador', USUARIO: 'Usuario' }[sesion.usuario?.rol] ?? sesion.usuario?.rol ?? '';
}

export function camara(activa, { cargando = false } = {}) {
  $('lienzo').dataset.activo = String(activa);
  const b = $('btnCamara');
  b.disabled = cargando;
  b.querySelector('use').setAttribute('href', activa ? '#i-camara-off' : '#i-camara');
  b.querySelector('span').textContent = cargando ? 'Cargando modelo…' : activa ? 'Cerrar cámara' : 'Iniciar cámara';
  $('btnCalibrar').disabled = !activa;
  $('btnIntercambiar').disabled = !activa;
}

export function ajustarLienzo(ancho, alto) {
  $('lienzo').style.aspectRatio = `${ancho} / ${alto}`;
  const c = $('canvas');
  c.width = ancho; c.height = alto;
}
