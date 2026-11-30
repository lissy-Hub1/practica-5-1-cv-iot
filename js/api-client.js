/* Cliente REST (Fetch + async/await) contra la API existente de AWS. Centraliza URL, timeout, errores,
   validación de JSON y la sesión (Bearer). GET solo consulta; el comando se envía con POST según Swagger.
   Contratos usados (sin inventar rutas):
     GET  /auth/config                      → { google_client_id, invitado_minutos }   (pública, sin BD)
     POST /auth/google  { credential }      → { token, expira_en, usuario{ id_usuario, email, nombre, rol } }
     GET  /auth/yo                          → usuario de la sesión
     POST /auth/logout                      → revoca la sesión
     GET  /salud                            → { api, rds }  (200 = RDS ejecutó sp_salud; 503 = RDS no disponible)
     GET  /vehiculos/{id}                   → detalle con `comandos` del catálogo real
     POST /vehiculos/{id}/movimientos { id_comando, origen } → 201 { id_vehiculo, id_comando, comando, codigo, origen,
                                                                   conectado, fecha_hora, notificados }
   Abortar por timeout NO garantiza que el servidor no haya aplicado la orden. */

export class ErrorApi extends Error {
  constructor(mensaje, { tipo = 'http', status = 0, detalle = null } = {}) {
    super(mensaje);
    this.name = 'ErrorApi';
    this.tipo = tipo;          // 'red' | 'timeout' | 'http' | 'json'
    this.status = status;
    this.detalle = detalle;
  }
}

/** Texto seguro para mostrar al usuario (siempre se pinta con textContent). */
export function mensajeDeError(error) {
  if (!(error instanceof ErrorApi)) return error?.message ?? 'Error desconocido';
  if (error.tipo === 'red') return 'No se pudo contactar a la API (red, CORS o servidor apagado).';
  if (error.tipo === 'timeout') return 'La API tardó demasiado en responder.';
  if (error.tipo === 'json') return 'La API respondió algo que no es JSON válido.';
  const detalle = typeof error.detalle === 'string' ? error.detalle : null;
  switch (error.status) {
    case 401: return detalle ?? 'Sesión vencida: vuelve a iniciar sesión.';
    case 403: return detalle ?? 'Tu cuenta no tiene permiso sobre esta unidad.';
    case 404: return detalle ?? 'No existe ese recurso.';
    case 409: return detalle ?? 'Otra sesión está operando esta unidad.';
    case 422: return 'La API rechazó los datos enviados (422).';
    case 503: return detalle ?? 'La base de datos no está disponible.';
    default: return detalle ?? `HTTP ${error.status}`;
  }
}

/**
 * @param {{base: string, obtenerToken: () => string, alSesionVencida?: () => void, timeoutMs?: number}} o
 */
export function crearClienteApi({ base, obtenerToken, alSesionVencida = () => {}, timeoutMs = 8000 }) {
  async function solicitar(ruta, { metodo = 'GET', cuerpo, timeout = timeoutMs, auth = true, aceptar = [] } = {}) {
    const control = new AbortController();
    const temporizador = setTimeout(() => control.abort(), timeout);
    const encabezados = { Accept: 'application/json' };
    if (cuerpo !== undefined) encabezados['Content-Type'] = 'application/json';
    const token = auth ? obtenerToken() : '';
    if (token) encabezados.Authorization = `Bearer ${token}`;
    let respuesta;
    try {
      respuesta = await fetch(`${base}${ruta}`, {
        method: metodo, headers: encabezados, signal: control.signal, cache: 'no-store',
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
      });
    } catch (e) {
      throw new ErrorApi(e.name === 'AbortError' ? 'timeout' : 'red', { tipo: e.name === 'AbortError' ? 'timeout' : 'red' });
    } finally {
      clearTimeout(temporizador);
    }
    let datos = null;
    const texto = await respuesta.text();
    if (texto) {
      try { datos = JSON.parse(texto); } catch { throw new ErrorApi('json', { tipo: 'json', status: respuesta.status }); }
    }
    if (!respuesta.ok && !aceptar.includes(respuesta.status)) {
      if (respuesta.status === 401 && auth && token) alSesionVencida();
      throw new ErrorApi(`HTTP ${respuesta.status}`, { status: respuesta.status, detalle: datos?.detail ?? null });
    }
    return { status: respuesta.status, datos };
  }

  const json = async (...a) => (await solicitar(...a)).datos;

  return {
    solicitar,
    configPublica: () => json('/auth/config', { auth: false, timeout: 5000 }),
    // El primer login tras reiniciar la API es lento: el servidor descarga los certificados de Google y abre la BD.
    loginGoogle: (credential) => json('/auth/google', { metodo: 'POST', cuerpo: { credential }, auth: false, timeout: 25000 }),
    yo: () => json('/auth/yo'),
    logout: () => json('/auth/logout', { metodo: 'POST' }),

    /** Salud de la API: /auth/config responde sin tocar la base de datos. */
    async saludApi(timeout = 5000) {
      await solicitar('/auth/config', { auth: false, timeout });
      return true;
    },
    /** Diagnóstico real de RDS desde el backend: 'disponible' | 'no_disponible' | 'sin_verificar'. */
    async saludRds(timeout = 5000) {
      const { status, datos } = await solicitar('/salud', { auth: false, timeout, aceptar: [503] });
      if (status === 503) return 'no_disponible';
      return datos?.rds === 'disponible' ? 'disponible' : 'sin_verificar';
    },

    /** Vehículo + catálogo real. Valida la forma mínima antes de usarlo. */
    async vehiculo(id) {
      const v = await json(`/vehiculos/${encodeURIComponent(id)}`);
      if (!v || typeof v !== 'object' || !Array.isArray(v.comandos)) {
        throw new ErrorApi('json', { tipo: 'json', detalle: 'El vehículo no trae su catálogo de comandos' });
      }
      const comandos = v.comandos
        .filter((c) => Number.isInteger(c?.id_comando) && typeof c?.nombre === 'string')
        .map((c) => ({ id_comando: c.id_comando, nombre: c.nombre, codigo: c.codigo, activo: c.activo !== false, descripcion: c.descripcion ?? '' }));
      return { ...v, comandos };
    },

    /** Envía UN comando existente del catálogo (POST, nunca GET). */
    async enviarMovimiento(idVehiculo, idComando, { origen, timeout } = {}) {
      if (!Number.isInteger(idComando) || idComando < 1) throw new ErrorApi('id_comando inválido', { tipo: 'json' });
      return json(`/vehiculos/${encodeURIComponent(idVehiculo)}/movimientos`, {
        metodo: 'POST', cuerpo: { id_comando: idComando, origen: String(origen).slice(0, 30) }, timeout,
      });
    },
  };
}
