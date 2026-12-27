import { guardado } from './api'

let ctx: AudioContext | null = null
let dormir: ReturnType<typeof setTimeout> | undefined

export const estaMudo = () => guardado.leer<boolean>('mudo') === true
export const ponerMudo = (mudo: boolean) => guardado.poner('mudo', mudo)

/** Los navegadores solo dejan sonar tras un toque: se llama desde los botones. */
export function despertar() {
  if (estaMudo()) return
  try {
    clearTimeout(dormir)
    ctx ??= new AudioContext()
    return ctx.resume().catch(() => {})
  } catch {
    /* sin audio, el juego sigue igual */
  }
}

/**
 * Tic-tac de los últimos 15 segundos, cada vez más rápido y agudo, y un aviso al final.
 * Se agenda todo de una vez en el audio: no despierta al procesador en cada tic.
 */
export function cuentaAtras(segundos: number) {
  const limite = performance.now() + segundos * 1000
  let volumen: GainNode | null = null
  let fin = 0
  let cancelado = false

  void despertar()?.then(() => {
    if (cancelado || !ctx || ctx.state !== 'running') return
    const c = ctx
    fin = c.currentTime + (limite - performance.now()) / 1000
    const salida = (volumen = c.createGain())
    salida.connect(c.destination)
    const nota = (cuando: number, hz: number, dura: number, fuerza: number) => {
      if (cuando < c.currentTime) return
      const o = c.createOscillator()
      const g = c.createGain()
      o.type = 'triangle'
      o.frequency.value = hz
      g.gain.setValueAtTime(fuerza, cuando)
      g.gain.exponentialRampToValueAtTime(0.001, cuando + dura)
      o.connect(g).connect(salida)
      o.start(cuando)
      o.stop(cuando + dura)
    }
    for (let resta = 15; resta > 0.15; resta -= Math.max(0.15, resta / 12)) nota(fin - resta, 1300 - resta * 40, 0.06, 0.35)
    nota(fin, 220, 0.6, 0.5)
  })

  return () => {
    cancelado = true
    if (!ctx) return
    // Si terminó el tiempo se deja sonar el aviso final; luego se apaga el audio para no gastar batería.
    const acabo = volumen && ctx.currentTime > fin - 0.5
    if (!acabo) volumen?.disconnect()
    clearTimeout(dormir)
    dormir = setTimeout(() => void ctx?.suspend(), acabo ? 1500 : 0)
  }
}
