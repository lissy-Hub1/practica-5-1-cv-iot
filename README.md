# RIG·OS · Control por gestos (Práctica 5.1 · Visión por computadora para IoT)

Aplicación web **independiente** que detecta **ambas manos** con MediaPipe Hand Landmarker (21 puntos por mano),
interpreta gestos y los convierte en **comandos reales** del vehículo IoT. Valida cada orden contra la API
existente en AWS: un **POST REST** y el **evento WSS** que difunde la API.
En esta práctica **no** se conecta el vehículo físico **ni** se modifica la app de CONTROL: la validación termina en el evento WSS.

- **Alumna:** Lisset Gutiérrez Cruz · Implementación de soluciones IoT · TecNM campus Pachuca
- **Sitio (Vercel):** `https://practica-5-1-cv-iot.vercel.app/` *(se completa al desplegar)*
- **API existente:** https://miwebiot.duckdns.org · Swagger https://miwebiot.duckdns.org/docs
- **App de CONTROL (4.1–4.3):** https://lissy-hub1.github.io/websocket_iot/

## Arquitectura y flujo

```
Cámara (getUserMedia, solo local)  →  hand-tracker.js (MediaPipe VIDEO, 2 manos)  →  gesture-engine.js (geometría PURA)
     → command-controller.js (filtro 250 ms, arbitraje, DETENER prioritario)  →  api-client.js  POST /vehiculos/1/movimientos
                                                                               ←  ws-client.js   wss://…/ws/vehiculos/1 (evento `movimiento`)
ui.js solo pinta (textContent). app.js conecta los módulos. El video nunca sale del navegador.
```

| Archivo | Responsabilidad | ¿Depende del DOM / red? |
|---|---|---|
| `index.html`, `css/styles.css` | Interfaz responsiva (Bootstrap 5.3.3 + identidad RIG·OS) | — |
| `js/config.js` | URL de la API, vehículo, versión de MediaPipe, umbrales y **tabla gesto → comando** | No (sin secretos) |
| `js/camera.js` | `getUserMedia({video, audio:false})`, libera las pistas al cerrar | DOM (video) |
| `js/hand-tracker.js` | Carga Hand Landmarker (WASM + modelo fijados), ciclo `requestAnimationFrame` + `detectForVideo`, dibujo | DOM (canvas) |
| `js/gesture-engine.js` | **Funciones puras**: rasgos (ángulos, distancias, inclinación), forma, gesto candidato, calibración | **No** |
| `js/command-controller.js` | Estados, filtro temporal, histéresis de envío, arbitraje, DETENER, errores | **No** (adaptador inyectado) |
| `js/api-client.js` | Fetch + async/await, timeout, errores HTTP/JSON, Bearer | Red |
| `js/ws-client.js` | WSS con autenticación, filtro por unidad, reconexión con espera creciente y límite | Red |
| `js/auth.js` | Login con Google de la plataforma (token de sesión en `sessionStorage`) | DOM + red |
| `js/ui.js` | Indicadores, consola con hora, flujo gesto → solicitud → evento, leyenda | DOM |
| `js/app.js` | Orquestación y eventos de la interfaz | DOM + red |
| `tests/*.test.mjs` | Pruebas unitarias con **landmarks sintéticos** (`node --test`) | No |

**Dependencias (CDN, versiones fijadas):** `@mediapipe/tasks-vision@0.10.21` (bundle ESM y WASM de la misma versión),
modelo oficial `hand_landmarker.task` (float16/1), Bootstrap 5.3.3 (CSS), Google Identity Services. Sin frameworks ni build.

## Contratos reales usados (de Swagger; no se inventaron rutas)

| Uso | Método y ruta | Notas |
|---|---|---|
| Salud de la API | `GET /auth/config` | Pública, no toca la BD |
| Diagnóstico RDS | `GET /salud` | 200 `{api, rds}` · 503 = RDS no disponible → «No disponible»; sin dato → «Sin verificar» |
| Login | `POST /auth/google {credential}` | → `{token, expira_en, usuario}`; el token va como `Authorization: Bearer` |
| Catálogo | `GET /vehiculos/1` | `comandos[]` con `id_comando`, `nombre`, `codigo`, `activo` |
| Enviar comando | `POST /vehiculos/1/movimientos {id_comando, origen:"CV_GESTOS"}` | 201 `{id_comando, comando, codigo, origen, conectado, fecha_hora, notificados}` · 401/403/404/409/422 |
| Eventos | `wss://miwebiot.duckdns.org/ws/vehiculos/1` | 1.er mensaje `{"tipo":"auth","token":…}` → `estado_inicial`; luego `movimiento`, `demo_*`. Cierres 4401/4403/4404 |

> La API difunde el evento WSS **antes** de responder el 201. La app correlaciona ambos por `id_comando` + `fecha_hora`
> en cualquier orden.

## Gestos (valores iniciales ajustables en `config.js`)

| Mano | Gesto | Geometría | Comando |
|---|---|---|---|
| Izquierda | Abierta e inclinada a tu izquierda / derecha | Inclinación del vector 0→9 respecto a la vertical calibrada (entra ±28°, sale ±18°, zona muerta 10°) | `GIRAR_IZQUIERDA` / `GIRAR_DERECHA` |
| Izquierda | Abierta, dedos hacia la cámara / hacia atrás | Cabeceo (z12 − z0) / palma(0–9) respecto a la calibración (entra ±0.32, sale ±0.2) | `AVANZAR` / `RETROCEDER` |
| Derecha | Solo el índice, apuntando a tu izquierda / derecha | Ángulos PIP (estirado ≥155°, doblado ≤115°) y dirección 5→8 a ±40° de la horizontal | `TORRETA_IZQUIERDA` / `TORRETA_DERECHA` |
| Derecha | Pinza (pulgar con índice, demás estirados) | distancia 4–8 / palma < 0.32 | `EXCAVAR` |
| Derecha | Pulgar arriba | Pulgar estirado y vertical, 4 dedos doblados | `DESCARGAR` |
| Derecha | V (índice y medio) | Índice y medio estirados, anular y meñique doblados | `LUCES` (pulso) |
| Derecha | Tres dedos | Índice, medio y anular estirados | `MUSICA` (pulso) |
| Ambas | Puños | 4 dedos doblados en las dos manos | `DETENER` inmediato |
| Cualquiera | Mano abierta (reposo) | — | Si había movimiento → `DETENER` |

El comando se busca **por nombre en el catálogo real** (con alternativas, p. ej. `ADELANTE` ≈ `AVANZAR`). Si la unidad
no lo tiene, la leyenda lo marca «No está en el catálogo» y ese gesto no envía nada.
Lateralidad: MediaPipe etiqueta las manos según si la imagen viene espejada. La app usa `INVERTIR_LATERALIDAD` y la
corrige al **calibrar** con la mano izquierda, o con el botón **Intercambiar manos**. El porcentaje que se muestra es
la confianza de **lateralidad** de MediaPipe, no la del gesto.

## Seguridad del control

- Inicia **DESARMADO** y en **modo local** (simula, no envía). El envío real exige sesión, API disponible,
  catálogo cargado, WSS en línea y armar a mano.
- Un gesto se envía solo si se mantiene **250 ms** y solo en la **transición** (nunca por fotograma). Los pulsos se
  repiten solo después de pasar por reposo.
- **DETENER** (botón, `Esc`, `Espacio` o ambos puños) no pasa por el filtro y anula lo pendiente. Las respuestas
  tardías se ignoran.
- Pérdida de manos, gesto ambiguo o conflicto entre manos durante **200 ms** con un movimiento activo → DETENER.
- Un solo movimiento activo: cambiar de dirección manda DETENER y luego el nuevo comando.
- Si falla un POST, se cae el WSS o la API deja de responder: **ERROR**, se desarma, se intenta DETENER (solo si
  REST sigue accesible) y hay que **rearmar a mano**. Tras reconectar no se reenvía nada.
- Cerrar la cámara, ocultar o cerrar la página → desarma y pide DETENER. **No se promete detención física**: sin
  red no llega, y una conexión física futura necesita un *watchdog* en el ESP32.
- Un 201 o un evento WSS significan «la API registró y difundió», **no** «el vehículo lo ejecutó».

### Checklist de seguridad
- [x] HTTPS (Vercel) y WSS; sin contenido mixto.
- [x] Sin claves AWS/RDS, X-API-Key ni tokens en el código; la sesión vive en `sessionStorage`.
- [x] Autenticación prevista por el backend (login Google → Bearer; WSS con mensaje `auth`).
- [x] Mensajes remotos con `textContent` (sin `innerHTML`); IDs validados antes de enviar.
- [x] El video no se graba ni se envía; `Permissions-Policy: camera=(self)`.
- [x] CORS no es autenticación: solo autoriza el origen de Vercel en el backend.

## Ejecutar en local

```bash
cd practica-5-1-cv-iot
python3 -m http.server 5500 --bind 127.0.0.1     # o Live Server en el puerto 5500
```
Abre `http://localhost:5500` (contexto seguro → la cámara funciona). `localhost:5500` ya es un origen autorizado en
Google OAuth. Pruebas unitarias (Node 18+): `npm test` (31 pruebas: geometría y controlador).

## Desplegar en Vercel

1. Sube el repo a GitHub (`practica-5-1-cv-iot`).
2. Vercel → **Add New… → Project** → importa el repo → *Framework Preset*: **Other**, sin *Build Command*,
   *Output Directory* vacío (raíz) → **Deploy**.
3. Autoriza el nuevo origen (sin cambiar código del backend):
   - **EC2** `.env`: agrega el dominio a `CORS_ORIGINS` (separado por coma), p. ej.
     `CORS_ORIGINS=https://lissy-hub1.github.io,https://<tu-proyecto>.vercel.app`, y reinicia la tarea `IoT-API`.
   - **Google Cloud** → Credenciales → cliente OAuth → *Orígenes de JavaScript autorizados* → agrega
     `https://<tu-proyecto>.vercel.app`.
4. Abre la URL, permite la cámara y verifica: modelo cargado, indicadores, login, gestos, DETENER y consola.

## Pruebas funcionales (tabla para evidencias)

| Prueba | Qué hacer | Esperado | Observado | Resultado | Evidencia |
|---|---|---|---|---|---|
| A | Modo local, ambas manos | 21 puntos por mano, etiqueta izquierda/derecha correcta, espejo | | | |
| B | Cada gesto de la tabla en envío real + cliente WSS externo (Postman) | Gesto → POST 201 → evento `movimiento` igual (vehículo, código, id, hora) | | | |
| C | Cambiar dirección, perder una mano, cerrar cámara, ambos puños | DETENER en cada caso, sin ráfagas | | | |
| D | Cortar WSS / error HTTP / sin red | Desarma, no reenvía, rearme manual; sin red no se afirma DETENER remoto | | | |
| E | Escritorio y celular, permisos, URL HTTPS | Interfaz completa y cámara funcionando en Vercel | | | |

**Cliente WSS independiente (Postman):** New → WebSocket → `wss://miwebiot.duckdns.org/ws/vehiculos/1` → Connect →
envía `{"tipo":"auth","token":"<tu token de sesión>"}`. El token se puede copiar de DevTools → Application → Session
Storage → `cv_sesion`; **no lo publiques**. Mantén el hardware desconectado.

## Guía de integración posterior con CONTROL (sin modificarlo ahora)

1. Copiar `gesture-engine.js` y `command-controller.js` **tal cual** (son puros) y `hand-tracker.js` + `camera.js`.
2. En CONTROL, crear un adaptador `enviar(nombre)` que use **su** `api/vehiculo.js` (`registrarMovimiento`) y su
   catálogo ya cargado: así no se duplican contratos ni clientes REST/WSS.
3. Agregar un selector exclusivo de **fuente de control**: *Joystick* | *Gestos*. Al cambiar de fuente se envía
   **DETENER** y se desarma el controlador de gestos; solo una fuente puede mandar comandos.
4. Reutilizar los indicadores y la conexión WSS existentes de CONTROL (no abrir un segundo WebSocket).
5. Mantener DETENER del mando con prioridad sobre ambos.
6. Antes de conectar el vehículo físico, agregar un *watchdog* en el ESP32 (si no recibe órdenes o latidos en X ms, se detiene).

## Limitaciones conocidas
- Iluminación pobre, manos muy lejanas o parcialmente fuera de cuadro bajan la detección. La calibración ayuda,
  pero los umbrales se ajustan en `config.js`.
- El cabeceo (AVANZAR/RETROCEDER) usa la profundidad relativa `z` de MediaPipe, que es más ruidosa que x/y.
- Si se cierra la pestaña de golpe, el DETENER puede no llegar. Por eso hace falta el *watchdog* físico.
