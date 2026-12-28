import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import type { Juego } from './api'

const FICHAS = [
  { color: '#ff7a59', cabeza: 'M50 6a28 28 0 1 1 0 56a28 28 0 1 1 0-56Z' },
  { color: '#6db8ff', cabeza: 'M22 4L38 13Q50 10 62 13L78 4V38a28 24 0 0 1-56 0Z' },
  { color: '#ffd04a', cabeza: 'M50 0C58 13 78 25 78 40a28 23 0 0 1-56 0C22 25 42 13 50 0Z' },
  { color: '#67d6a8', cabeza: 'M30 8h40q8 0 8 8v36q0 8-8 8H30q-8 0-8-8V16q0-8 8-8Z' },
  { color: '#ff9fce', cabeza: 'M50 3L77 18V48L50 63L23 48V18Z' },
  { color: '#c3b1ff', cabeza: 'M34 12h32a24 24 0 0 1 0 48H34a24 24 0 0 1 0-48Z' },
]
export const colorDe = (id: number) => FICHAS[id % 6].color

export function Ficha({ id, ancho, encoge }: { id: number; ancho: number; encoge?: boolean }) {
  const { color, cabeza } = FICHAS[id % 6]
  return (
    <svg width={ancho} height={ancho * 1.4} viewBox="0 0 100 140" aria-hidden="true" className={encoge ? 'h-auto max-w-full min-w-0' : 'flex-none'}>
      <path
        fill={color}
        d="M50 52C62 52 64 70 68 88C72 104 88 108 88 124V132Q88 136 84 136H16Q12 136 12 132V124C12 108 28 104 32 88C36 70 38 52 50 52Z"
      />
      <path fill={color} d={cabeza} />
      <path
        fillOpacity=".18"
        d="M56 62C62 66 64 76 68 88C72 104 88 108 88 124V132Q88 136 84 136H62C70 118 58 96 56 62Z"
      />
      <circle cx="40" cy="35" r="4.5" />
      <circle cx="60" cy="35" r="4.5" />
      <path d="M42 45Q50 52 58 45" fill="none" stroke="#000" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}

export function Pantalla({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-[430px] flex-col gap-5 pt-[max(24px,env(safe-area-inset-top))] pr-[max(20px,env(safe-area-inset-right))] pb-[max(24px,env(safe-area-inset-bottom))] pl-[max(20px,env(safe-area-inset-left))]">
      {children}
    </main>
  )
}

/** Título de pantalla: recibe el foco al entrar para que el lector de pantalla lo anuncie. */
export function Titulo({ children, className = 'text-[40px] leading-[1.05]', color }: { children: ReactNode; className?: string; color?: string }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => ref.current?.focus({ preventScroll: true }), [])
  return (
    <h1 ref={ref} tabIndex={-1} className={'font-titulo ' + className} style={{ color }}>
      {children}
    </h1>
  )
}

type PropsBoton = ButtonHTMLAttributes<HTMLButtonElement> & { color?: string; borde?: boolean }
export function Boton({ color = '#ff7a59', borde, className = '', ...resto }: PropsBoton) {
  return (
    <button
      type="button"
      className={`min-h-15 flex-none rounded-[18px] px-4 font-titulo text-[22px] leading-tight disabled:opacity-50 ${borde ? 'border-2 border-linea text-crema' : 'text-black'} ${className}`}
      style={borde ? undefined : { background: color }}
      {...resto}
    />
  )
}

export function Enlace({ className = '', ...resto }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className={`min-h-11 font-bold text-tenue ${className}`} {...resto} />
}

export function Volver({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <Enlace onClick={onClick} className="flex items-center gap-2 self-start pr-3">
      <svg width="18" height="18" viewBox="0 0 18 18" {...trazo} strokeWidth="2.2">
        <path d="M11 3L5 9L11 15" />
      </svg>
      {children}
    </Enlace>
  )
}

export function Aviso({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="text-sm text-tenue empty:hidden">
      {children}
    </p>
  )
}

const trazo = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 4,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const

export function IconoX() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" {...trazo} strokeWidth="2.2">
      <path d="M4 4L14 14M14 4L4 14" />
    </svg>
  )
}

export function Opcion({ titulo, texto, icono, activa, ...resto }: { titulo: string; texto: string; icono: string; activa: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={`flex min-h-26 items-center gap-4 rounded-[20px] px-[18px] py-4 text-left ${activa ? 'bg-maiz text-black' : 'bg-panel'}`}
      {...resto}
    >
      <svg width="48" height="48" viewBox="0 0 52 52" className="flex-none" {...trazo}>
        <path d={icono} />
      </svg>
      <span className="flex flex-col gap-1">
        <span className="font-titulo text-2xl leading-tight">{titulo}</span>
        <span className="text-[15px] leading-snug">{texto}</span>
      </span>
    </button>
  )
}

export const NOMBRE_JUEGO: Record<Juego, string> = { trivia: 'Trivia', retos: 'Retos', mezcla: 'Mezcla' }
const JUEGOS: { id: Juego; texto: string; icono: string }[] = [
  { id: 'trivia', texto: 'Responde todas las que puedas antes de que acabe el tiempo.', icono: 'M16 18a10 10 0 1 1 14 9c-3 1.5-4 3-4 7M26 43v.1' },
  { id: 'retos', texto: 'Imitar, dibujar, hacer reír. La familia juzga.', icono: 'M29 5L11 29H25L22 47L41 22H27Z' },
  {
    id: 'mezcla',
    texto: 'Una ronda de trivia, una ronda de retos.',
    icono: 'M6 15H14C26 15 26 37 38 37H46M6 37H14C18 37 21 34 23 31M29 21C31 18 34 15 38 15H46M40 9L46 15L40 21M40 31L46 37L40 43',
  },
]

export interface Eleccion {
  juego: Juego
  rondas: number
  tiempo: number
}

function Selector({ titulo, valores, actual, elegir }: { titulo: string; valores: number[]; actual: number; elegir: (n: number) => void }) {
  return (
    <fieldset>
      <legend className="mb-2 font-bold">{titulo}</legend>
      <div className="grid grid-cols-3 gap-2">
        {valores.map((n) => (
          <button
            key={n}
            type="button"
            aria-pressed={actual === n}
            onClick={() => elegir(n)}
            className={`h-12 rounded-[14px] font-titulo text-[22px] ${actual === n ? 'bg-maiz text-black' : 'bg-panel'}`}
          >
            {n}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

export function ElegirJuego({
  eleccion,
  cambiar,
  volver,
  empezar,
  ocupado,
  aviso,
  eligeTiempo,
}: {
  eleccion: Eleccion
  cambiar: (e: Eleccion) => void
  volver: () => void
  empezar: () => void
  ocupado: boolean
  aviso: string
  eligeTiempo?: boolean
}) {
  return (
    <Pantalla>
      <Volver onClick={volver}>Jugadores</Volver>
      <Titulo>¿A qué jugamos?</Titulo>
      <div className="flex flex-col gap-2.5">
        {JUEGOS.map((j) => (
          <Opcion
            key={j.id}
            titulo={NOMBRE_JUEGO[j.id]}
            texto={j.texto}
            icono={j.icono}
            activa={eleccion.juego === j.id}
            aria-pressed={eleccion.juego === j.id}
            onClick={() => cambiar({ ...eleccion, juego: j.id })}
          />
        ))}
      </div>
      <Selector titulo="Rondas" valores={[3, 5, 8]} actual={eleccion.rondas} elegir={(rondas) => cambiar({ ...eleccion, rondas })} />
      {eligeTiempo && eleccion.juego !== 'retos' && (
        <Selector titulo="Segundos por turno de trivia" valores={[30, 40, 60]} actual={eleccion.tiempo} elegir={(tiempo) => cambiar({ ...eleccion, tiempo })} />
      )}
      <div className="mt-auto flex flex-col gap-2.5">
        <Aviso>{aviso}</Aviso>
        <Boton onClick={empezar} disabled={ocupado}>
          {ocupado ? 'Cargando…' : 'Empezar'}
        </Boton>
      </div>
    </Pantalla>
  )
}
