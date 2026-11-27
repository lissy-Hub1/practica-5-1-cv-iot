/* Cliente WebSocket seguro (WSS) de la API existente: wss://<api>/ws/vehiculos/{id}.
   Contrato real (backend 4.3): el PRIMER mensaje debe autenticar en < 10 s: {"tipo":"auth","token":"<sesión>"}.
   La API responde con `estado_inicial` y luego difunde `movimiento` y `demo_*` de esa unidad.
   Cierres: 4401 sesión inválida · 4403 sin permiso · 4404 vehículo inexistente → NO se reintenta.
   Otros cierres: reconexión con espera creciente (1, 2, 4, 8, 16 s) y LÍMITE de intentos; luego queda detenido
   hasta que la persona reconecte. Un evento recibido NO confirma que el vehículo físico se haya movido. */

const NO_REINTENTAR = { 4401: 'Sesión vencida o inválida', 4403: 'Sin permiso sobre esta unidad', 4404: 'El vehículo no existe' };
const TIPOS = new Set(['estado_inicial', 'movimiento', 'demo_inicio', 'demo_movimiento', 'demo_fin', 'demo_cancelada', 'demo_error']);

/**
 * @param {{url: string, idVehiculo: number, obtenerToken: () => string, tiempos: object,
 *          alEstado: (estado: string, info?: object) => void, alEvento: (evento: object) => void}} o
 * Estados: 'desconectado' | 'conectando' | 'autenticando' | 'en_linea' | 'reconectando' | 'rechazado'
 */
export function crearClienteWs({ url, idVehiculo, obtenerToken, tiempos, alEstado, alEvento }) {
  let ws = null;
  let intentos = 0;
  let reintento = null;
  let latido = null;
  let cerradoAMano = true;

  const limpiar = () => { clearTimeout(reintento); clearInterval(latido); reintento = null; latido = null; };

  function abrir() {
    limpiar();
    const token = obtenerToken();
    if (!token) { alEstado('rechazado', { motivo: 'Inicia sesión para abrir el WebSocket' }); return; }
    alEstado(intentos ? 'reconectando' : 'conectando', { intento: intentos });
    try { ws = new WebSocket(url); } catch (e) { programar(e.message); return; }
    const este = ws;
    este.onopen = () => {
      alEstado('autenticando');
      este.send(JSON.stringify({ tipo: 'auth', token }));
    };
    este.onmessage = (m) => {
      if (este !== ws) return;
      if (m.data === 'pong') return;
      let evento;
      try { evento = JSON.parse(m.data); } catch { alEvento({ tipo: 'invalido', crudo: String(m.data).slice(0, 120) }); return; }
      if (!evento || typeof evento !== 'object' || !TIPOS.has(evento.tipo)) { alEvento({ tipo: 'desconocido', crudo: evento }); return; }
      if (Number(evento.id_vehiculo) !== Number(idVehiculo)) return;    // filtra por unidad
      if (evento.tipo === 'estado_inicial') {
        intentos = 0;
        alEstado('en_linea');
        latido = setInterval(() => { if (este.readyState === WebSocket.OPEN) este.send('ping'); }, tiempos.WS_LATIDO_MS);
      }
      alEvento({ ...evento, recibido: Date.now() });
    };
    este.onerror = () => { /* el detalle llega en onclose */ };
    este.onclose = (e) => {
      if (este !== ws) return;
      limpiar();
      ws = null;
      if (cerradoAMano) { alEstado('desconectado', { codigo: e.code }); return; }
      if (NO_REINTENTAR[e.code]) { cerradoAMano = true; alEstado('rechazado', { codigo: e.code, motivo: NO_REINTENTAR[e.code] }); return; }
      programar(e.reason || `Código ${e.code}`, e.code);
    };
  }

  function programar(motivo, codigo) {
    if (intentos >= tiempos.WS_REINTENTOS) {
      cerradoAMano = true;
      alEstado('desconectado', { codigo, motivo: `Sin conexión tras ${intentos} intentos. Reconecta a mano.` });
      return;
    }
    const espera = tiempos.WS_ESPERA_BASE_MS * 2 ** intentos;
    intentos++;
    alEstado('reconectando', { intento: intentos, espera, motivo, codigo });
    reintento = setTimeout(abrir, espera);
  }

  return {
    conectar() { cerradoAMano = false; intentos = 0; abrir(); },
    cerrar() {
      cerradoAMano = true; limpiar();
      if (ws) { try { ws.close(1000, 'Cierre normal'); } catch { /* ya cerrado */ } }
      ws = null;
      alEstado('desconectado');
    },
    get abierto() { return ws?.readyState === WebSocket.OPEN; },
  };
}
