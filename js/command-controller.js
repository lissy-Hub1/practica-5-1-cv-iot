/* Controlador de comandos (práctica 5.1). Sin DOM y sin red: recibe el gesto candidato de cada fotograma,
   aplica el filtro temporal, arbitra y decide CUÁNDO pedir un comando. El envío real lo hace un adaptador
   inyectado (`enviar`), que en CONTROL podrá ser su propio cliente REST.

   Estados: DESARMADO · LOCAL (simulación, no envía) · ARMADO (envía a la API) · ENVIANDO · ERROR.
   Reglas de seguridad:
   - Inicia DESARMADO y en modo local. Para enviar hay que armar en modo real de forma explícita.
   - Un gesto se envía solo si se mantiene ESTABLE_MS (250 ms) y solo en la TRANSICIÓN (nunca por fotograma).
   - DETENER tiene prioridad: ambos puños o el botón lo piden de inmediato, sin filtro, y anulan lo pendiente.
   - Pérdida de manos, gesto ambiguo o conflicto durante PERDIDA_MS (200 ms) con un movimiento activo → DETENER.
   - Un solo movimiento activo: cambiar de dirección manda DETENER y luego el nuevo comando.
   - Si un envío falla: ERROR, se intenta DETENER y hay que rearmar a mano. Respuestas tardías se ignoran.
   - Un evento WSS o un 201 NO es ejecución física: aquí solo se habla de «solicitado» y «aceptado». */

export const ESTADOS = Object.freeze({ DESARMADO: 'DESARMADO', LOCAL: 'LOCAL', ARMADO: 'ARMADO', ENVIANDO: 'ENVIANDO', ERROR: 'ERROR' });
const INSEGUROS = new Set(['SIN_MANOS', 'AMBIGUO', 'CONFLICTO']);

/**
 * @param {object} o
 * @param {{ESTABLE_MS:number, PERDIDA_MS:number}} o.cfg
 * @param {(gesto:string) => ({nombre:string, tipo:'movimiento'|'pulso'|'detener'}|null)} o.resolver  gesto → comando del catálogo
 * @param {(nombre:string, info:{esDetener:boolean, seq:number}) => Promise<any>} [o.enviar]  adaptador REST (modo real)
 * @param {(evento:object) => void} [o.alEvento]  bitácora: solicitado, aceptado, simulado, error, ignorado, estado
 */
export function crearControlador({ cfg, resolver, enviar = async () => {}, alEvento = () => {} }) {
  let estado = ESTADOS.DESARMADO;
  let modo = 'LOCAL';            // 'LOCAL' | 'REAL'
  let activo = null;             // comando de MOVIMIENTO activo (nombre) o null
  let ultimoGesto = null;        // último gesto ya disparado (para no repetir pulsos)
  let pendiente = { intento: null, desde: 0 };
  let enVuelo = 0;               // peticiones en curso (no DETENER)
  let seq = 0;                   // invalida respuestas tardías

  const emitir = (e) => alEvento({ ...e, estado, modo, activo, t: Date.now() });
  const cambiarEstado = (nuevo, motivo) => { if (estado !== nuevo) { estado = nuevo; emitir({ tipo: 'estado', motivo }); } };
  const armado = () => estado === ESTADOS.LOCAL || estado === ESTADOS.ARMADO || estado === ESTADOS.ENVIANDO;

  async function solicitar(nombre, { esDetener = false, gesto = null } = {}) {
    const mio = esDetener ? ++seq : seq;
    emitir({ tipo: 'solicitado', comando: nombre, gesto });
    if (modo === 'LOCAL') { emitir({ tipo: 'simulado', comando: nombre, gesto }); return true; }
    if (!esDetener) { enVuelo++; cambiarEstado(ESTADOS.ENVIANDO); }
    try {
      const respuesta = await enviar(nombre, { esDetener, seq: mio });
      if (mio !== seq && !esDetener) { emitir({ tipo: 'ignorado', comando: nombre, motivo: 'Respuesta tardía tras DETENER' }); return false; }
      emitir({ tipo: 'aceptado', comando: nombre, respuesta });
      return true;
    } catch (error) {
      emitir({ tipo: 'error', comando: nombre, error });
      if (!esDetener && mio === seq) fallar(`Falló el envío de ${nombre}`);
      return false;
    } finally {
      if (!esDetener) {
        enVuelo = Math.max(0, enVuelo - 1);
        if (estado === ESTADOS.ENVIANDO && enVuelo === 0) cambiarEstado(ESTADOS.ARMADO);
      }
    }
  }

  /** DETENER prioritario: no pasa por el filtro y anula lo pendiente. */
  async function detener(motivo = 'DETENER') {
    const comando = resolver('AMBOS_PUNOS');
    seq++;
    const habia = activo;
    activo = null;
    ultimoGesto = 'DETENER';
    pendiente = { intento: null, desde: 0 };
    emitir({ tipo: 'detener', motivo, habia });
    if (!comando) { emitir({ tipo: 'error', comando: 'DETENER', error: new Error('El catálogo no tiene DETENER') }); return false; }
    if (estado === ESTADOS.DESARMADO && modo === 'LOCAL') return true;  // nada que detener en simulación desarmada
    return solicitar(comando.nombre, { esDetener: true, gesto: 'DETENER' });
  }

  function fallar(motivo) {
    const estabaReal = modo === 'REAL';
    activo = null;
    pendiente = { intento: null, desde: 0 };
    seq++;
    cambiarEstado(ESTADOS.ERROR, motivo);
    // Si REST sigue accesible se intenta DETENER; si no hay red, NO se afirma que se haya detenido.
    if (estabaReal) {
      const c = resolver('AMBOS_PUNOS');
      if (c) solicitar(c.nombre, { esDetener: true, gesto: 'DETENER' });
    }
  }

  async function disparar(gesto) {
    const comando = resolver(gesto);
    if (!comando) { emitir({ tipo: 'sin_comando', gesto }); ultimoGesto = gesto; return; }
    if (comando.tipo === 'pulso') { ultimoGesto = gesto; await solicitar(comando.nombre, { gesto }); return; }
    if (activo === comando.nombre) { ultimoGesto = gesto; return; }      // ya activo: no se duplica
    if (enVuelo > 0) return;                                             // uno a la vez; se reintenta en el siguiente fotograma
    ultimoGesto = gesto;
    if (activo) {                                                        // cambio de dirección: primero DETENER
      const d = resolver('AMBOS_PUNOS');
      activo = null;
      if (d) await solicitar(d.nombre, { esDetener: true, gesto: 'CAMBIO' });
      if (!armado() || ultimoGesto !== gesto) return;                    // algo cambió mientras se detenía
    }
    activo = comando.nombre;
    const ok = await solicitar(comando.nombre, { gesto });
    if (!ok && activo === comando.nombre) activo = null;
  }

  return {
    get estado() { return estado; },
    get modo() { return modo; },
    get activo() { return activo; },
    instantanea: () => ({ estado, modo, activo, pendiente: { ...pendiente }, ultimoGesto }),

    /** Cambia entre simulación local y envío real. Siempre desarma (exige volver a armar). */
    cambiarModo(nuevo) {
      if (nuevo !== 'LOCAL' && nuevo !== 'REAL') return;
      this.desarmar('Cambio de modo');
      modo = nuevo;
      emitir({ tipo: 'modo' });
    },
    armar() {
      if (estado === ESTADOS.ENVIANDO) return;
      activo = null; ultimoGesto = null; pendiente = { intento: null, desde: 0 };
      cambiarEstado(modo === 'LOCAL' ? ESTADOS.LOCAL : ESTADOS.ARMADO, 'Armado manual');
    },
    /** Desarma; si había un movimiento activo pide DETENER (best effort). */
    desarmar(motivo = 'Desarmado') {
      const habia = activo;
      seq++;
      activo = null; pendiente = { intento: null, desde: 0 };
      if (habia && modo === 'REAL') {
        const c = resolver('AMBOS_PUNOS');
        if (c) solicitar(c.nombre, { esDetener: true, gesto: 'DESARME' });
      }
      cambiarEstado(ESTADOS.DESARMADO, motivo);
    },
    detener,
    fallar,

    /** Se llama con el resultado de interpretar() en cada fotograma nuevo. `ahora` en ms (monotónico). */
    actualizar(resultado, ahora) {
      const candidato = resultado?.candidato ?? 'SIN_MANOS';
      if (!armado()) return;
      if (candidato === 'AMBOS_PUNOS') {
        if (ultimoGesto !== 'DETENER' || activo) detener('Ambos puños');
        return;
      }
      const intento = INSEGUROS.has(candidato) ? 'INSEGURO' : candidato;
      if (pendiente.intento !== intento) pendiente = { intento, desde: ahora };
      const estable = ahora - pendiente.desde;

      if (intento === 'INSEGURO') {
        if (activo && estable >= cfg.PERDIDA_MS) detener(`${candidato === 'SIN_MANOS' ? 'Pérdida de seguimiento' : candidato === 'CONFLICTO' ? 'Conflicto entre manos' : 'Gesto ambiguo'} (${cfg.PERDIDA_MS} ms)`);
        if (estable >= cfg.ESTABLE_MS) ultimoGesto = null;
        return;
      }
      if (intento === 'NEUTRO') {
        if (estable >= cfg.ESTABLE_MS) {
          if (activo) detener('Mano en reposo');
          ultimoGesto = null;                                           // permite repetir un pulso después del reposo
        }
        return;
      }
      if (estable >= cfg.ESTABLE_MS && intento !== ultimoGesto) disparar(intento);
    },
  };
}
