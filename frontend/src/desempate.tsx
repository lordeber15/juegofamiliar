import { useEffect, useState, type ReactNode } from 'react'
import type { JugadorVisible } from './juego'
import { Boton, colorDe, Enlace, Ficha, Pantalla, Titulo } from './ui'

export type Desempatar = (juego: 'muerte' | 'dedos') => void

export const SEGUNDOS_MUERTE = 20
export const NOTA_MUERTE = `Una pregunta, ${SEGUNDOS_MUERTE} segundos. Quien falla queda fuera.`

const unir = (js: JugadorVisible[]) => new Intl.ListFormat('es').format(js.map((j) => j.nombre))

/** Con muchos empatados conviene primero el sorteo, que deja a dos finalistas. */
export function BotonesDesempate({ cuantos, desempatar }: { cuantos: number; desempatar: Desempatar }) {
  const muchos = cuantos > 2
  const muerte = (
    <Boton key="muerte" borde={muchos} onClick={() => desempatar('muerte')}>
      {muchos ? 'Muerte súbita entre todos' : 'Muerte súbita'}
    </Boton>
  )
  const dedos = (
    <Boton key="dedos" borde={!muchos} onClick={() => desempatar('dedos')}>
      {muchos ? 'Sorteo de dedos: quedan dos' : 'Sorteo de dedos'}
    </Boton>
  )
  return <>{muchos ? [dedos, muerte] : [muerte, dedos]}</>
}

/** Cada quien pone el dedo en su color; la luz salta de uno a otro y se queda en quien salió. */
export function PantallaDedos({
  jugadores,
  dedos,
  quedan,
  sorteando,
  elegidos,
  mantener,
  puede,
  poner,
  quitar,
  terminar,
  children,
}: {
  jugadores: JugadorVisible[]
  dedos: number[]
  quedan: number
  sorteando: boolean
  elegidos: number[]
  mantener?: boolean
  puede: (id: number) => boolean
  poner: (id: number) => void
  quitar?: (id: number) => void
  terminar?: { texto: string; hacer: () => void }
  children?: ReactNode
}) {
  const [foco, setFoco] = useState(0)
  useEffect(() => {
    if (!sorteando || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const salto = setInterval(() => setFoco((x) => x + 1), 180)
    return () => clearInterval(salto)
  }, [sorteando])

  const hecho = elegidos.length > 0
  const ganan = jugadores.filter((j) => elegidos.includes(j.id))
  return (
    <Pantalla>
      <div className="flex min-h-11 items-center justify-between font-bold">
        <span>Sorteo de dedos</span>
        {terminar && !hecho && <Enlace onClick={terminar.hacer}>{terminar.texto}</Enlace>}
      </div>
      <div role="status">
        <Titulo className="text-[28px] leading-[1.1]">
          {hecho ? (quedan === 1 ? `¡Ganó ${unir(ganan)}!` : `Pasan ${unir(ganan)}`) : sorteando ? (mantener ? 'No suelten…' : 'Sorteando…') : 'Cada quien pone un dedo en su color'}
        </Titulo>
        <p className="mt-1 text-tenue">{quedan === 1 ? 'El sorteo decide quién gana.' : 'Quedan dos, que se juegan la muerte súbita.'}</p>
      </div>
      <div className="grid flex-1 touch-none auto-rows-fr grid-cols-2 gap-2.5 select-none [-webkit-touch-callout:none]" onContextMenu={(ev) => ev.preventDefault()}>
        {jugadores.map((j, i) => {
          const puesto = dedos.includes(j.id)
          const encendido = hecho ? elegidos.includes(j.id) : sorteando ? foco % jugadores.length === i : puesto
          return (
            <button
              key={j.id}
              type="button"
              aria-pressed={puesto}
              disabled={hecho || !puede(j.id)}
              onPointerDown={(ev) => {
                // En el dedo que se mantiene, salirse del recuadro no cuenta como soltar.
                if (mantener) ev.currentTarget.setPointerCapture(ev.pointerId)
                poner(j.id)
              }}
              onPointerUp={() => quitar?.(j.id)}
              onPointerCancel={() => quitar?.(j.id)}
              onClick={(ev) => ev.detail === 0 && !mantener && poner(j.id)}
              className={`flex min-h-19 touch-none flex-col items-center justify-center gap-0.5 rounded-[28px] border-4 p-2 ${encendido ? 'text-black' : 'bg-panel'} ${hecho && !encendido ? 'opacity-40' : ''} ${jugadores.length % 2 && i === jugadores.length - 1 ? 'col-span-2' : ''}`}
              style={{ borderColor: colorDe(j.id), background: encendido ? colorDe(j.id) : undefined }}
            >
              {!encendido && jugadores.length < 5 && <Ficha id={j.id} ancho={44} />}
              <span className="max-w-full truncate font-titulo text-[26px]">{j.nombre}</span>
              {!hecho && <span className="text-sm font-bold">{puesto ? 'Listo' : 'Falta'}</span>}
            </button>
          )
        })}
      </div>
      {children}
    </Pantalla>
  )
}
