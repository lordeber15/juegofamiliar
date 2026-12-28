export type Nivel = 'Grande' | 'Peque'
export type Juego = 'trivia' | 'retos' | 'mezcla'

export interface PreguntaMazo {
  id: number
  nivel: Nivel
  categoria: string
  texto: string
  correcta: string
  incorrectas: string[]
  dato: string
}
export interface RetoMazo {
  id: number
  texto: string
  regla: string
}
export interface Mazo {
  preguntas: PreguntaMazo[]
  retos: RetoMazo[]
}
export interface Partida {
  id: string
  modo: 'local' | 'sala'
  juego: Juego
  rondas: number
  jugada: string
  jugadores: { nombre: string; puntos: number }[]
}

/** Lee y escribe en el teléfono sin romperse si el navegador lo bloquea. */
export const guardado = {
  leer<T>(clave: string): T | null {
    try {
      return JSON.parse(localStorage.getItem(clave) ?? 'null') as T | null
    } catch {
      return null
    }
  },
  poner(clave: string, valor: unknown) {
    try {
      if (valor == null) localStorage.removeItem(clave)
      else localStorage.setItem(clave, JSON.stringify(valor))
    } catch {
      /* sin espacio o bloqueado: la partida sigue en memoria */
    }
  },
}

// crypto.randomUUID solo existe con HTTPS; esto también funciona por http en la red de casa.
export function uuid() {
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join('-')
}

let idDispositivo = guardado.leer<string>('dispositivo')
export function dispositivo() {
  if (!idDispositivo) guardado.poner('dispositivo', (idDispositivo = uuid()))
  return idDispositivo
}

export class ErrorApi extends Error {
  constructor(
    mensaje: string,
    public estado: number,
  ) {
    super(mensaje)
  }
}

export async function pedir<T>(ruta: string, opciones: { cuerpo?: unknown; token?: string } = {}): Promise<T> {
  let r: Response
  try {
    r = await fetch('/api' + ruta, {
      method: opciones.cuerpo === undefined ? 'GET' : 'POST',
      body: opciones.cuerpo === undefined ? undefined : JSON.stringify(opciones.cuerpo),
      headers: {
        'X-Dispositivo': dispositivo(),
        ...(opciones.token ? { Authorization: 'Bearer ' + opciones.token } : {}),
      },
      signal: AbortSignal.timeout(8000),
    })
  } catch {
    throw new ErrorApi('No hay conexión con el servidor. Revisa tu internet y prueba otra vez.', 0)
  }
  if (r.status === 204) return undefined as T
  const datos = await r.json().catch(() => null)
  if (!r.ok) throw new ErrorApi(datos?.error ?? 'Algo falló en el servidor. Prueba otra vez.', r.status)
  return datos as T
}

/** Trae todas las preguntas de una vez; sin conexión usa las últimas descargadas. */
export async function cargarMazo(): Promise<Mazo> {
  try {
    const mazo = await pedir<Mazo>('/mazo')
    guardado.poner('mazo', mazo)
    return mazo
  } catch (e) {
    const previo = guardado.leer<Mazo>('mazo')
    if (previo) return previo
    throw e
  }
}

/** Tras un desempate se vuelve a guardar la misma partida, ya con el punto de oro. */
export function guardarPartida(p: Partida) {
  guardado.poner('pendientes', [...(guardado.leer<Partida[]>('pendientes') ?? []).filter((x) => x.id !== p.id), p])
  return enviarPendientes()
}

let enviando = false
export async function enviarPendientes() {
  if (enviando) return
  enviando = true
  try {
    for (const p of guardado.leer<Partida[]>('pendientes') ?? []) {
      try {
        await pedir('/partidas', { cuerpo: p })
      } catch (e) {
        // Un rechazo definitivo se descarta; lo demás se reintenta al volver a abrir.
        if (!(e instanceof ErrorApi) || e.estado !== 400) return
      }
      guardado.poner('pendientes', (guardado.leer<Partida[]>('pendientes') ?? []).filter((x) => JSON.stringify(x) !== JSON.stringify(p)))
    }
  } finally {
    enviando = false
  }
}
