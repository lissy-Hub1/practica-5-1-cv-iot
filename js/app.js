/* Orquestador de la app de gestos (práctica 5.1). Conecta los módulos; la lógica vive en cada uno:
   camera.js (getUserMedia) → hand-tracker.js (MediaPipe) → gesture-engine.js (geometría pura)
   → command-controller.js (filtro, arbitraje, seguridad) → api-client.js (REST) / ws-client.js (WSS) → ui.js. */
import { CONFIG, MAPA_GESTOS } from './config.js';
import * as ui from './ui.js';
import { abrirCamara, camaraCompatible } from './camera.js';
import { crearDetector, iniciarCiclo, dibujarManos } from './hand-tracker.js';
import { interpretar, calibrar, ladoDeMano } from './gesture-engine.js';
import { crearControlador } from './command-controller.js';
import { crearClienteApi, mensajeDeError } from './api-client.js';
import { crearClienteWs } from './ws-client.js';
import { leerSesion, guardarSesion, borrarSesion, prepararBotonGoogle } from './auth.js';

const $ = (id) => document.getElementById(id);
const MP = CONFIG.MEDIAPIPE;
const ladoDe = (etiqueta) => ladoDeMano(etiqueta, estado.invertir);
const normal = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim().replace(/[\s-]+/g, '_');

const estado = {
  sesion: leerSesion(),
  invertir: MP.INVERTIR_LATERALIDAD,   // convención de lateralidad (se puede intercambiar o detectar al calibrar)
  catalogo: null,          // comandos reales de la unidad
  api: 'comprobando',      // 'ok' | 'error' | 'comprobando'
  ws: 'desconectado',
  camara: null, detector: null, ciclo: null,
  manos: [], calibracion: {}, previo: {},
  ultimaUi: 0,
  correlacion: null,       // { id_comando, fecha_hora, t } de la última solicitud aceptada
  eventos: [],             // últimos eventos `movimiento` (la API difunde por WSS ANTES de responder el 201)
  tSolicitud: 0,
  enEjecucion: null,       // último comando que el WSS reportó { comando, codigo, origen, recibido, gesto, lado, tipo }
};

// ------------------------------------------------------------------ catálogo real
function comandoDelCatalogo(g) {
  if (!estado.catalogo) return undefined;          // aún sin verificar (sin sesión o sin cargar)
  const nombres = [g.comando, ...g.alternativas].map(normal);
  return estado.catalogo.find((c) => c.activo && nombres.includes(normal(c.nombre))) ?? null;
}
/** gesto → comando. En REAL solo existe si está en el catálogo; en LOCAL se simula con el nombre propuesto. */
function resolver(gesto) {
  const g = MAPA_GESTOS.find((m) => m.gesto === gesto);
  if (!g) return null;
  const cat = comandoDelCatalogo(g) ?? null;
  if (cat) return { nombre: cat.nombre, tipo: g.tipo, id_comando: cat.id_comando };
  return controlador?.modo === 'LOCAL' ? { nombre: g.comando, tipo: g.tipo, simulado: true } : null;
}

// ------------------------------------------------------------------ REST
const api = crearClienteApi({
  base: CONFIG.API_BASE_URL,
  obtenerToken: () => estado.sesion?.token ?? '',
  alSesionVencida: () => cerrarSesion('Tu sesión venció. Vuelve a iniciar sesión.', { avisarApi: false }),
});

async function enviarComando(nombre, { esDetener }) {
  const cmd = estado.catalogo?.find((c) => c.activo && normal(c.nombre) === normal(nombre));
  if (!cmd) throw new Error(`«${nombre}» no está en el catálogo de la unidad`);
  return api.enviarMovimiento(CONFIG.VEHICULO_ID, cmd.id_comando, {
    origen: CONFIG.ORIGEN, timeout: esDetener ? CONFIG.CONTROL.DETENER_MS : CONFIG.CONTROL.PETICION_MS,
  });
}

// ------------------------------------------------------------------ controlador
const controlador = crearControlador({
  cfg: CONFIG.CONTROL,
  resolver,
  enviar: enviarComando,
  alEvento: alEventoControl,
});

function puedeReal() {
  return Boolean(estado.sesion && estado.catalogo && estado.api === 'ok' && estado.ws === 'en_linea');
}
function motivoNoReal() {
  if (!estado.sesion) return 'Inicia sesión con Google.';
  if (estado.api !== 'ok') return 'La API de AWS no está disponible.';
  if (!estado.catalogo) return 'No se cargó el catálogo del vehículo.';
  if (estado.ws !== 'en_linea') return 'El WebSocket no está en línea.';
  return '';
}
function refrescarControl() {
  ui.estadoControl(controlador.instantanea(), { puedeReal: puedeReal() });
  $('modoReal').disabled = !estado.sesion;
  const snap = controlador.instantanea();
  if (snap.modo === 'REAL' && !puedeReal() && snap.estado === 'DESARMADO') ui.notaControl(`Envío real no disponible: ${motivoNoReal()}`);
  else if (snap.estado === 'ERROR') ui.notaControl('Hubo un fallo: se desarmó. Revisa la consola y vuelve a armar a mano.');
  else ui.notaControl(snap.modo === 'LOCAL' ? 'Modo local: los gestos se simulan, no se envía nada. Esc o Espacio = DETENER.' : 'Envío real: cada gesto estable hace un POST a la API. Esc o Espacio = DETENER.');
}

function alEventoControl(e) {
  switch (e.tipo) {
    case 'estado':
      ui.log(e.estado === 'ERROR' ? 'error' : 'aviso', `Estado → ${e.estado}${e.motivo ? ` (${e.motivo})` : ''}`);
      refrescarControl();
      break;
    case 'modo':
      ui.log('aviso', `Modo → ${e.modo === 'LOCAL' ? 'local (simulación)' : 'envío real'}`);
      refrescarControl();
      break;
    case 'solicitado':
      estado.tSolicitud = performance.now();
      if (e.gesto && !['DETENER', 'CAMBIO', 'DESARME'].includes(e.gesto)) ui.flujo('Gesto', `${ui.nombreGesto(e.gesto)} · ${ui.hora(e.t)}`);
      ui.flujo('Comando', `${e.comando} · ${ui.hora(e.t)}`, e.comando === 'DETENER' ? 'mal' : 'espera');
      ui.log(e.comando === 'DETENER' ? 'detener' : 'info', `Solicitado: ${e.comando}${e.gesto ? ` (gesto ${ui.nombreGesto(e.gesto)})` : ''}`);
      break;
    case 'simulado':
      ui.flujo('Http', 'Simulado · modo local (no se envió)', 'espera');
      break;
    case 'aceptado': {
      const r = e.respuesta ?? {};
      const ms = Math.round(performance.now() - estado.tSolicitud);
      ui.flujo('Http', `201 Creado · ${r.comando ?? e.comando} (código ${r.codigo ?? '—'}) · ${ms} ms · notificados ${r.notificados ?? '—'}`, 'bien');
      ui.log('ok', `HTTP 201: ${r.comando ?? e.comando} registrado (id_comando ${r.id_comando}, ${r.fecha_hora ?? ''})`);
      estado.correlacion = { id_comando: r.id_comando, fecha_hora: r.fecha_hora, t: estado.tSolicitud };
      const previo = estado.eventos.find((ev) => coincide(ev, estado.correlacion));
      if (previo) mostrarCorrelacion(previo);
      break;
    }
    case 'error': {
      const texto = mensajeDeError(e.error);
      ui.flujo('Http', `Error · ${texto}`, 'mal');
      ui.log('error', `Falló ${e.comando}: ${texto}`);
      ui.aviso('error', `No se pudo enviar ${e.comando}: ${texto}`);
      break;
    }
    case 'ignorado':
      ui.log('aviso', `${e.comando}: ${e.motivo}`);
      break;
    case 'detener':
      ui.candidato('DETENER', 'detener');
      ui.log('detener', `DETENER: ${e.motivo}`);
      break;
    case 'sin_comando':
      ui.log('aviso', `El gesto «${ui.nombreGesto(e.gesto)}» no tiene comando en el catálogo de la unidad.`);
      break;
    default: break;
  }
}

// ------------------------------------------------------------------ panel «En ejecución» (verdad del WSS)
function gestoDeComando(nombre) {
  if (!nombre) return null;
  return MAPA_GESTOS.find((g) => [g.comando, ...g.alternativas].map(normal).includes(normal(nombre))) ?? null;
}
function registrarEjecucion(e, { inicial = false } = {}) {
  const g = gestoDeComando(e.comando);
  const detener = g?.tipo === 'detener';
  estado.enEjecucion = {
    comando: detener ? 'DETENIDO' : e.comando, codigo: e.codigo, origen: e.origen, recibido: e.recibido ?? Date.now(),
    gesto: g?.gesto ?? null, lado: g?.mano ?? null, pulso: g?.tipo === 'pulso', inicial,
  };
  const tono = detener ? 'detenido' : g?.tipo === 'pulso' ? 'pulso' : e.origen && e.origen !== CONFIG.ORIGEN ? 'externo' : 'activo';
  ui.enVivo({ ...estado.enEjecucion, tono });
  ui.marcarEjecucion(detener ? null : g?.gesto);
  refrescarDetalleEnVivo();
}
const hace = (t) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 60 ? `hace ${s} s` : `hace ${Math.floor(s / 60)} min`;
};
function refrescarDetalleEnVivo() {
  const x = estado.enEjecucion;
  if (!estado.sesion) { ui.detalleEnVivo('Inicia sesión para escuchar el WebSocket'); return; }
  if (!x) {
    ui.detalleEnVivo(estado.ws === 'en_linea' ? 'Escuchando el WSS… haz un gesto con el envío real armado' : 'Esperando conexión con el WSS');
    return;
  }
  const partes = [x.inicial ? 'estado inicial' : hace(x.recibido)];
  if (x.origen) partes.push(x.origen === CONFIG.ORIGEN ? 'origen tus gestos' : `origen ${x.origen}`);
  if (x.codigo != null) partes.push(`código ${x.codigo}`);
  if (x.pulso) partes.push('pulso');
  if (estado.ws !== 'en_linea') partes.push('WSS sin conexión: puede estar desactualizado');
  ui.detalleEnVivo(partes.join(' · '));
}

// ------------------------------------------------------------------ WSS
const ws = crearClienteWs({
  url: `${CONFIG.API_BASE_URL.replace(/^http/, 'ws')}/ws/vehiculos/${CONFIG.VEHICULO_ID}`,
  idVehiculo: CONFIG.VEHICULO_ID,
  obtenerToken: () => estado.sesion?.token ?? '',
  tiempos: CONFIG.TIEMPOS,
  alEstado(nuevo, info = {}) {
    const antes = estado.ws;
    estado.ws = nuevo;
    const textos = {
      conectando: ['espera', 'Conectando…'], autenticando: ['espera', 'Autenticando…'], en_linea: ['bien', 'En línea'],
      reconectando: ['espera', `Reconectando (${info.intento ?? ''})…`], desconectado: ['neutro', 'Desconectado'],
      rechazado: ['mal', info.motivo ?? 'Rechazado'],
    };
    const [tono, texto] = textos[nuevo] ?? ['neutro', nuevo];
    ui.indicador('ws', tono, texto);
    if (nuevo !== antes) ui.log(nuevo === 'en_linea' ? 'ok' : nuevo === 'rechazado' ? 'error' : 'aviso', `WSS: ${texto}${info.motivo && nuevo !== 'rechazado' ? ` (${info.motivo})` : ''}${info.codigo ? ` · cierre ${info.codigo}` : ''}`);
    // Seguridad: si se cae el WSS con envío real armado → desarmar, intentar DETENER y exigir rearme.
    if (antes === 'en_linea' && nuevo !== 'en_linea' && controlador.modo === 'REAL' && ['ARMADO', 'ENVIANDO'].includes(controlador.estado)) {
      controlador.fallar('Se perdió el WebSocket');
      ui.aviso('error', 'Se perdió el WebSocket: se desarmó y se pidió DETENER. Vuelve a armar cuando regrese.');
    }
    refrescarDetalleEnVivo();
    if (nuevo === 'rechazado' && info.codigo === 4401) cerrarSesion('La API rechazó la sesión en el WebSocket (4401).', { avisarApi: false });
    refrescarControl();
  },
  alEvento(e) {
    if (e.tipo === 'invalido' || e.tipo === 'desconocido') { ui.log('aviso', 'WSS: mensaje con formato desconocido (se ignora).'); return; }
    if (e.tipo === 'movimiento') registrarEjecucion(e);
    if (e.tipo === 'estado_inicial' && e.comando) registrarEjecucion(e, { inicial: true });
    if (e.tipo === 'movimiento') {
      e.t = performance.now();
      estado.eventos = [e, ...estado.eventos].slice(0, 10);
      if (coincide(e, estado.correlacion)) { mostrarCorrelacion(e); return; }
    }
    let texto = `${e.tipo}${e.comando ? ` · ${e.comando}` : ''}${e.codigo != null ? ` (código ${e.codigo})` : ''} · ${ui.hora(e.recibido)}`;
    let tono = 'bien';
    if (e.tipo === 'movimiento' && e.origen && e.origen !== CONFIG.ORIGEN) {
      texto += ` · origen ${e.origen}`;
      tono = 'espera';
    }
    if (e.tipo === 'estado_inicial') { texto = `estado_inicial · último: ${e.comando ?? 'sin estado'}`; tono = ''; }
    ui.flujo('Ws', texto, tono);
    ui.log('evento', `WSS ${texto}`);
  },
});

/** Un evento `movimiento` corresponde a la solicitud si coinciden id_comando y la fecha que devolvió el 201. */
function coincide(e, c) {
  return Boolean(c && e && e.tipo === 'movimiento' && e.id_comando === c.id_comando && String(e.timestamp) === String(c.fecha_hora));
}
function mostrarCorrelacion(e) {
  const c = estado.correlacion;
  const ms = Math.round(e.t - c.t);
  const texto = `movimiento · ${e.comando} (código ${e.codigo}) · ${ui.hora(e.recibido)} · coincide con tu solicitud (${ms} ms desde la solicitud)`;
  ui.flujo('Ws', texto, 'bien');
  ui.log('evento', `WSS ${texto}`);
  estado.correlacion = null;
}

// ------------------------------------------------------------------ salud API / RDS
async function revisarSalud() {
  try {
    await api.saludApi(CONFIG.TIEMPOS.SALUD_MS);
    estado.api = 'ok';
    ui.indicador('api', 'bien', 'Disponible');
  } catch (e) {
    const antes = estado.api;
    estado.api = 'error';
    ui.indicador('api', 'mal', 'No disponible');
    if (antes !== 'error') ui.log('error', `API AWS no disponible: ${mensajeDeError(e)}`);
    if (controlador.modo === 'REAL' && ['ARMADO', 'ENVIANDO'].includes(controlador.estado)) controlador.fallar('La API no responde');
  }
  if (estado.api === 'ok') {
    try {
      const rds = await api.saludRds(CONFIG.TIEMPOS.SALUD_MS);
      ui.indicador('rds', rds === 'disponible' ? 'bien' : rds === 'no_disponible' ? 'mal' : 'neutro',
        rds === 'disponible' ? 'Disponible' : rds === 'no_disponible' ? 'No disponible' : 'Sin verificar');
    } catch { ui.indicador('rds', 'neutro', 'Sin verificar'); }
  } else {
    ui.indicador('rds', 'neutro', 'Sin verificar');
  }
  refrescarControl();
}

// ------------------------------------------------------------------ sesión
async function cargarVehiculo() {
  try {
    const v = await api.vehiculo(CONFIG.VEHICULO_ID);
    estado.catalogo = v.comandos;
    const activos = v.comandos.filter((c) => c.activo).length;
    $('vehiculoInfo').textContent = `Vehículo ${CONFIG.VEHICULO_ID} · ${v.nombre ?? ''} · ${activos} comandos activos en el catálogo`;
    ui.log('ok', `Catálogo cargado: ${v.comandos.map((c) => `${c.nombre}(${c.codigo})`).join(', ')}`);
  } catch (e) {
    estado.catalogo = null;
    $('vehiculoInfo').textContent = `Vehículo ${CONFIG.VEHICULO_ID}: ${mensajeDeError(e)}`;
    ui.log('error', `No se pudo cargar el vehículo: ${mensajeDeError(e)}`);
  }
  ui.leyenda(MAPA_GESTOS, comandoDelCatalogo);
  if (estado.enEjecucion?.gesto && estado.enEjecucion.comando !== 'DETENIDO') ui.marcarEjecucion(estado.enEjecucion.gesto);
  refrescarControl();
}

async function iniciarSesionCon(credential) {
  $('loginEstado').textContent = 'Verificando tu cuenta…';
  try {
    const s = await api.loginGoogle(credential);
    estado.sesion = { token: s.token, expira_en: s.expira_en, usuario: s.usuario };
    guardarSesion(estado.sesion);
    $('loginEstado').textContent = '';
    ui.cuenta(estado.sesion);
    refrescarDetalleEnVivo();
    ui.log('ok', `Sesión iniciada: ${s.usuario?.email ?? ''} (${s.usuario?.rol ?? ''})`);
    await cargarVehiculo();
    ws.conectar();
  } catch (e) {
    $('loginEstado').textContent = mensajeDeError(e);
  }
}

async function prepararLogin() {
  ui.cuenta(null);
  try {
    const config = await api.configPublica();
    await prepararBotonGoogle($('googleBoton'), config.google_client_id, iniciarSesionCon);
  } catch (e) {
    $('loginEstado').textContent = `No se pudo preparar el login: ${mensajeDeError(e)}`;
  }
}

async function cerrarSesion(motivo, { avisarApi = true } = {}) {
  if (controlador.modo === 'REAL') controlador.desarmar('Sesión cerrada');
  controlador.cambiarModo('LOCAL');
  if (avisarApi && estado.sesion) { try { await api.logout(); } catch { /* ya no era válida */ } }
  ws.cerrar();
  estado.sesion = null;
  estado.catalogo = null;
  estado.enEjecucion = null;
  ui.enVivo(null);
  borrarSesion();
  if (motivo) ui.aviso('info', motivo);
  ui.log('aviso', motivo ?? 'Sesión cerrada');
  $('vehiculoInfo').textContent = 'Vehículo: sin cargar (inicia sesión)';
  ui.leyenda(MAPA_GESTOS, comandoDelCatalogo);
  refrescarDetalleEnVivo();
  prepararLogin();
  refrescarControl();
}

// ------------------------------------------------------------------ cámara y ciclo
function alFotograma(manos, ahora) {
  estado.manos = manos;
  const video = $('video');
  const resultado = interpretar(manos, {
    cfg: CONFIG.GESTOS, invertir: estado.invertir,
    aspecto: (video.videoWidth || 4) / (video.videoHeight || 3),
    calibracion: estado.calibracion, previo: estado.previo,
  });
  estado.previo = { izquierda: resultado.izquierda?.gesto };
  dibujarManos($('canvas').getContext('2d'), manos, ladoDe);
  controlador.actualizar(resultado, ahora);
  if (ahora - estado.ultimaUi > 100) {                     // la UI se actualiza ~10 veces/s, no por fotograma
    estado.ultimaUi = ahora;
    ui.manos(resultado);
    const c = resultado.candidato;
    ui.candidato(c === 'NEUTRO' ? '' : ui.nombreGesto(c), c === 'AMBOS_PUNOS' ? 'detener' : '');
    ui.resaltarLeyenda(c);
  }
}

async function iniciarCamara() {
  ui.camara(false, { cargando: true });
  ui.indicador('camara', 'espera', 'Iniciando…');
  try {
    if (!estado.detector) {
      $('chipModelo').textContent = `Cargando MediaPipe ${MP.VERSION}…`;
      const { detector, delegado } = await crearDetector(MP);
      estado.detector = detector;
      $('chipModelo').textContent = `MediaPipe ${MP.VERSION} · ${delegado}`;
      $('chipModelo').dataset.tono = 'bien';
      ui.log('ok', `Hand Landmarker listo (modo VIDEO, ${MP.NUM_MANOS} manos, ${delegado}).`);
    }
    const video = $('video');
    estado.camara = await abrirCamara(video);
    ui.ajustarLienzo(estado.camara.ancho, estado.camara.alto);
    estado.ciclo = iniciarCiclo({
      video, detector: estado.detector, alFotograma,
      alError: (e) => { ui.log('error', `Falló la inferencia: ${e.message}`); cerrarCamara('Error del detector'); },
    });
    ui.camara(true);
    ui.indicador('camara', 'bien', `Activa · ${estado.camara.ancho}×${estado.camara.alto}`);
    ui.log('ok', `Cámara activa (${estado.camara.ancho}×${estado.camara.alto}). El video no sale del navegador.`);
  } catch (e) {
    $('chipModelo').dataset.tono = estado.detector ? 'bien' : 'mal';
    if (!estado.detector) $('chipModelo').textContent = 'Modelo no disponible';
    ui.camara(false);
    ui.indicador('camara', 'mal', 'Error');
    ui.log('error', e.message);
    ui.aviso('error', e.message);
  }
}

function cerrarCamara(motivo = 'Cámara cerrada') {
  estado.ciclo?.detener(); estado.ciclo = null;
  estado.camara?.cerrar(); estado.camara = null;
  estado.manos = [];
  const c = $('canvas'); c.getContext('2d').clearRect(0, 0, c.width, c.height);
  if (controlador.estado !== 'DESARMADO') controlador.desarmar(motivo);
  ui.camara(false);
  ui.candidato('');
  ui.manos(null);
  ui.indicador('camara', 'neutro', 'Apagada');
  ui.log('aviso', motivo);
}

// ------------------------------------------------------------------ eventos de la interfaz
$('btnCamara').addEventListener('click', () => (estado.camara ? cerrarCamara() : iniciarCamara()));

function intercambiarManos(motivo) {
  estado.invertir = !estado.invertir;
  estado.calibracion = {};
  estado.previo = {};
  if (controlador.estado !== 'DESARMADO') controlador.desarmar('Cambio de lateralidad');
  ui.log('aviso', `Lateralidad intercambiada (${motivo}). Vuelve a calibrar.`);
}

$('btnIntercambiar').addEventListener('click', () => intercambiarManos('manual'));

$('btnCalibrar').addEventListener('click', () => {
  const opciones = { cfg: CONFIG.GESTOS, aspecto: ($('video').videoWidth || 4) / ($('video').videoHeight || 3) };
  let r = calibrar(estado.manos, { ...opciones, invertir: estado.invertir });
  // Si solo hay UNA mano abierta y salió como «derecha», la convención de lateralidad está al revés: se corrige.
  if (!r.ok && estado.manos.length === 1) {
    const otra = calibrar(estado.manos, { ...opciones, invertir: !estado.invertir });
    if (otra.ok) { intercambiarManos('detectado al calibrar con la mano izquierda'); r = otra; }
  }
  if (!r.ok) { ui.aviso('error', r.motivo); ui.log('aviso', `Calibración: ${r.motivo}`); return; }
  estado.calibracion = r.calibracion;
  const i = r.calibracion.izquierda;
  $('notaCalibracion').textContent = `Calibrado: inclinación neutra ${i.inclinacion.toFixed(1)}°, cabeceo ${i.cabeceo.toFixed(2)}. Si alguna mano sale con el lado equivocado, usa «Intercambiar manos».`;
  ui.log('ok', `Calibración guardada (mano izquierda neutra ${i.inclinacion.toFixed(1)}°).`);
});

for (const radio of document.querySelectorAll('input[name="modo"]')) {
  radio.addEventListener('change', () => {
    if (radio.value === 'REAL' && !estado.sesion) { ui.aviso('error', 'Inicia sesión para usar el envío real.'); refrescarControl(); return; }
    controlador.cambiarModo(radio.value);
  });
}

$('btnArmar').addEventListener('click', () => {
  const snap = controlador.instantanea();
  if (snap.estado !== 'DESARMADO' && snap.estado !== 'ERROR') { controlador.desarmar('Desarmado manual'); return; }
  if (!estado.camara) { ui.aviso('error', 'Inicia la cámara antes de armar.'); return; }
  if (snap.modo === 'REAL' && !puedeReal()) { ui.aviso('error', `No se puede armar el envío real: ${motivoNoReal()}`); return; }
  controlador.armar();
});

const pedirDetener = (origen) => {
  controlador.detener(origen);
  ui.aviso('info', 'DETENER solicitado.', 2000);
};
$('btnDetener').addEventListener('click', () => pedirDetener('Botón DETENER'));
$('btnDetenerRapido').addEventListener('click', () => pedirDetener('Botón DETENER (barra en vivo)'));
document.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  const escribiendo = e.target.closest?.('input[type="text"], textarea, [contenteditable]');
  if (e.key === 'Escape' || (e.code === 'Space' && !escribiendo && !e.target.closest?.('button, input'))) {
    e.preventDefault();
    pedirDetener(`Tecla ${e.key === 'Escape' ? 'Esc' : 'Espacio'}`);
  }
});

$('btnLimpiar').addEventListener('click', ui.limpiarConsola);
$('cuentaSalir').addEventListener('click', () => cerrarSesion('Cerraste sesión.'));

// Página oculta o cerrada: se desarma y se pide DETENER (sin prometer que llegue: no hay watchdog en el vehículo).
document.addEventListener('visibilitychange', () => {
  if (document.hidden && controlador.estado !== 'DESARMADO') controlador.desarmar('Página oculta');
});
globalThis.addEventListener('pagehide', () => {
  if (controlador.estado !== 'DESARMADO') controlador.desarmar('Página cerrada');
  estado.camara?.cerrar();
});

// ------------------------------------------------------------------ inicio
(async function iniciar() {
  ui.leyenda(MAPA_GESTOS, comandoDelCatalogo);
  refrescarControl();
  ui.log('info', `RIG·OS gestos · vehículo ${CONFIG.VEHICULO_ID} · API ${CONFIG.API_BASE_URL}`);
  if (!camaraCompatible()) {
    ui.indicador('camara', 'mal', 'No compatible');
    ui.aviso('error', 'Este navegador o contexto no permite la cámara (usa https o localhost).');
    $('btnCamara').disabled = true;
  }
  refrescarDetalleEnVivo();
  setInterval(refrescarDetalleEnVivo, 1000);             // «hace N s» del panel en vivo
  revisarSalud();
  setInterval(revisarSalud, CONFIG.TIEMPOS.CICLO_SALUD_MS);
  if (estado.sesion) {
    try {
      const yo = await api.yo();
      estado.sesion.usuario = yo;
      guardarSesion(estado.sesion);
      ui.cuenta(estado.sesion);
      await cargarVehiculo();
      ws.conectar();
    } catch (e) {
      ui.log('aviso', `La sesión guardada ya no sirve: ${mensajeDeError(e)}`);
      estado.sesion = null; borrarSesion();
      prepararLogin();
    }
  } else {
    prepararLogin();
  }
})();
