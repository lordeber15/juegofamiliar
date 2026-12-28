import { useEffect, useRef, useState, type ReactNode } from 'react'
import { BotonesDesempate, type Desempatar } from './desempate'
import { cuentaAtras, estaMudo, ponerMudo } from './sonido'
import { Boton, colorDe, Enlace, Ficha, Pantalla, Titulo } from './ui'

/** Pantallas que comparten el modo de un teléfono y el de salas. */

export interface JugadorVisible {
  id: number
  nombre: string
  puntos: number
}

export function CambioDeTurno({
  jugador,
  jugadores,
  ronda,
  frase,
  nota,
  terminar,
  listo,
}: {
  jugador: JugadorVisible
  jugadores: JugadorVisible[]
  ronda: string
  frase: string
  nota: string
  terminar?: { texto: string; hacer: () => void }
  listo?: () => void
}) {
  const color = colorDe(jugador.id)
  return (
    <Pantalla>
      <div className="flex min-h-11 items-center justify-between font-bold">
        <span>{ronda}</span>
        {terminar && <Enlace onClick={terminar.hacer}>{terminar.texto}</Enlace>}
      </div>
      <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
        <Ficha id={jugador.id} ancho={190} />
        <div>
          <p className="mb-1 text-lg text-tenue">{frase}</p>
          <Titulo className="text-[52px] leading-[1.05]" color={color}>
            {jugador.nombre}
          </Titulo>
          <p className="mt-2 font-bold">{nota}</p>
        </div>
      </div>
      <ul className="grid grid-cols-2 gap-x-6 gap-y-2 text-[15px]">
        {jugadores.map((j) => (
          <li key={j.id} className="flex justify-between gap-2">
            <span className="truncate" style={{ color: colorDe(j.id) }}>
              {j.nombre}
            </span>
            <strong className="tabular-nums">{j.puntos}</strong>
          </li>
        ))}
      </ul>
      {listo && (
        <Boton color={color} onClick={listo} className="min-h-16 text-2xl">
          Ya lo tengo
        </Boton>
      )}
    </Pantalla>
  )
}

export interface PreguntaVisible {
  categoria: string
  texto: string
  opciones: string[]
  correcta: number // -1 mientras no se responde
}
export interface Respuesta {
  texto: string
  correcta: string
  bien: boolean
}

export const notaTurno = (trivia: boolean, tiempo: number) => (trivia ? `${tiempo} segundos: responde todas las que puedas.` : 'Prepárate para un reto.')

export function Opciones({ pregunta, elegida, marca, elegir, enCuadro }: { pregunta: PreguntaVisible; elegida: number; marca: string; elegir?: (i: number) => void; enCuadro?: boolean }) {
  const respondida = pregunta.correcta >= 0
  return (
    <ul className={`grid gap-2.5 ${enCuadro ? 'grid-cols-2' : ''}`}>
      {pregunta.opciones.map((texto, i) => {
        const bien = i === pregunta.correcta
        const mal = respondida && !bien && i === elegida
        const clase = `flex w-full rounded-2xl border-2 px-4 py-2 text-left text-lg leading-tight font-bold ${enCuadro ? 'h-full min-h-18 flex-col justify-center' : 'min-h-15 items-center justify-between gap-3'} ${
          bien ? 'border-menta bg-menta text-black' : mal ? 'border-coral' : 'border-panel bg-panel'
        }`
        const contenido = (
          <>
            <span className="min-w-0 [overflow-wrap:anywhere]">{texto}</span>
            {(bien || mal) && <span className="text-sm">{bien ? 'Correcta' : marca}</span>}
          </>
        )
        return (
          <li key={texto}>
            {elegir && !respondida ? (
              <button type="button" className={clase} onClick={() => elegir(i)}>
                {contenido}
              </button>
            ) : (
              <div className={clase}>{contenido}</div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function BotonSonido({ mudo, cambiar }: { mudo: boolean; cambiar: () => void }) {
  return (
    <button type="button" aria-label="Sonido" aria-pressed={!mudo} onClick={cambiar} className="grid size-11 place-items-center text-tenue">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={'M4 9H8L13 5V19L8 15H4Z' + (mudo ? 'M17 9.5L22 14.5M22 9.5L17 14.5' : 'M17 9Q19 12 17 15M20 6.5Q23.5 12 20 17.5')} />
      </svg>
    </button>
  )
}

/** Reloj, barra y tic-tac. Debe seguir montado mientras corre el tiempo. */
function Reloj({ segundos, tiempo, color, children }: { segundos: number; tiempo: number; color: string; children: ReactNode }) {
  const [mudo, setMudo] = useState(estaMudo)
  const resta = useRef(segundos)
  resta.current = segundos

  useEffect(() => {
    if (mudo) return
    let parar = document.hidden ? undefined : cuentaAtras(resta.current)
    const visibilidad = () => {
      parar?.()
      parar = document.hidden ? undefined : cuentaAtras(resta.current)
    }
    document.addEventListener('visibilitychange', visibilidad)
    return () => {
      document.removeEventListener('visibilitychange', visibilidad)
      parar?.()
    }
  }, [mudo])

  return (
    <>
      <div className="flex items-center gap-2.5 font-titulo">
        {children}
        <BotonSonido
          mudo={mudo}
          cambiar={() => {
            ponerMudo(!mudo)
            setMudo(!mudo)
          }}
        />
        <span role="timer" aria-label={`Quedan ${segundos} segundos`} className={`min-w-11 text-right text-4xl tabular-nums ${segundos <= 10 ? 'text-coral' : ''}`}>
          {segundos}
        </span>
      </div>
      <div aria-hidden="true" className="grid grid-cols-10 gap-1">
        {Array.from({ length: 10 }, (_, i) => (
          <span key={i} className="h-1.5 rounded-full bg-panel2" style={i < Math.ceil((segundos * 10) / tiempo) ? { background: color } : undefined} />
        ))}
      </div>
    </>
  )
}

/** Dura todo el turno: las preguntas van cambiando hasta que se acaba el tiempo. */
export function PantallaPregunta({
  jugador,
  pregunta,
  segundos,
  tiempo,
  aciertos,
  elegida,
  elegir,
  muerte,
}: {
  jugador: JugadorVisible
  pregunta: PreguntaVisible
  segundos: number
  tiempo: number
  aciertos: number
  elegida: number
  elegir: (i: number) => void
  muerte?: boolean
}) {
  const color = colorDe(jugador.id)
  const respondida = pregunta.correcta >= 0
  return (
    <Pantalla>
      <Reloj segundos={segundos} tiempo={tiempo} color={color}>
        <Ficha id={jugador.id} ancho={32} />
        <span className="min-w-0 flex-1 truncate text-[22px]" style={{ color }}>
          {jugador.nombre}
        </span>
      </Reloj>
      <div className="flex flex-1 flex-col justify-center gap-2.5">
        <span className="font-bold text-tenue">{pregunta.categoria}</span>
        <Titulo key={pregunta.texto} className="text-[32px] leading-[1.15]">
          {pregunta.texto}
        </Titulo>
      </div>
      <Opciones pregunta={pregunta} elegida={elegida} marca="Tu respuesta" elegir={elegir} />
      <p role="status" className="min-h-9 text-center font-titulo text-[22px]">
        {respondida ? (elegida === pregunta.correcta ? (muerte ? '¡Sigues dentro!' : '¡Bien! +10') : muerte ? FALLO_MUERTE : 'Casi. Va la siguiente') : aciertos > 0 && `${aciertos} ${aciertos === 1 ? 'acierto' : 'aciertos'}`}
      </p>
    </Pantalla>
  )
}

const FALLO_MUERTE = 'Te salvas solo si fallan todos'

/** Un solo reloj para todos: cada respuesta pasa el teléfono. Solo dice si acertó, no cuál era la correcta. */
export function PantallaRelevo({
  jugador,
  siguiente,
  pregunta,
  segundos,
  tiempo,
  resultado,
  elegir,
  muerte,
}: {
  jugador: JugadorVisible
  siguiente: JugadorVisible
  pregunta: PreguntaVisible
  segundos: number
  tiempo: number
  resultado: boolean | null
  elegir: (i: number) => void
  muerte?: boolean
}) {
  const color = colorDe(jugador.id)
  return (
    <Pantalla>
      <Reloj segundos={segundos} tiempo={tiempo} color={color}>
        <span className="flex-1 text-[22px]">{muerte ? 'Muerte súbita' : `${jugador.puntos} puntos`}</span>
      </Reloj>
      <div className="flex items-center gap-4">
        <Ficha id={jugador.id} ancho={64} />
        <div className="min-w-0">
          <p className="font-bold text-tenue">Turno de</p>
          <p className="truncate font-titulo text-5xl leading-tight" style={{ color }}>
            {jugador.nombre}
          </p>
        </div>
      </div>
      {resultado === null ? (
        <>
          <div className="flex flex-1 flex-col justify-center gap-2">
            <span className="font-bold text-tenue">{pregunta.categoria}</span>
            <Titulo key={pregunta.texto} className="text-[30px] leading-[1.15]">
              {pregunta.texto}
            </Titulo>
          </div>
          <Opciones pregunta={pregunta} elegida={-1} marca="" elegir={elegir} />
        </>
      ) : (
        <div role="status" className="flex flex-1 flex-col items-center justify-center gap-5 text-center">
          <svg width="150" height="150" viewBox="0 0 100 100" fill="none" stroke="#000" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="50" cy="50" r="50" stroke="none" className={resultado ? 'fill-menta' : 'fill-coral'} />
            <path d={resultado ? 'M28 52L44 68L73 35' : 'M33 33L67 67M67 33L33 67'} />
          </svg>
          <p className="font-titulo text-4xl">{!resultado ? 'Incorrecto' : muerte ? 'Correcto' : 'Correcto +10'}</p>
          <p className="text-xl font-bold">
            {muerte ? (
              resultado ? (
                '¡Sigues dentro!'
              ) : (
                FALLO_MUERTE
              )
            ) : (
              <>
                Pasa a <span style={{ color: colorDe(siguiente.id) }}>{siguiente.nombre}</span>
              </>
            )}
          </p>
        </div>
      )}
    </Pantalla>
  )
}

export interface MarcaRonda {
  id: number
  bien: boolean
}

export function ResumenRonda({ ronda, jugadores, marcas, siguiente, textoSiguiente }: { ronda: number; jugadores: JugadorVisible[]; marcas: MarcaRonda[]; siguiente: () => void; textoSiguiente: string }) {
  return (
    <Pantalla>
      <div>
        <p className="font-bold text-tenue">Ronda {ronda}</p>
        <Titulo>Se acabó el tiempo</Titulo>
      </div>
      <ul className="flex flex-1 flex-col justify-center gap-2">
        {ordenar(jugadores).map((j) => {
          const suyas = marcas.filter((m) => m.id === j.id)
          return (
            <li key={j.id} className="flex min-h-17 items-center gap-3 rounded-2xl bg-panel px-3 py-2">
              <Ficha id={j.id} ancho={34} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-lg leading-tight font-bold" style={{ color: colorDe(j.id) }}>
                  {j.nombre}
                </p>
                <p className="text-sm text-tenue">
                  {suyas.length ? `${suyas.filter((m) => m.bien).length} de ${suyas.length} correctas` : 'No alcanzó a responder'}
                </p>
              </div>
              <span className="font-titulo text-3xl tabular-nums">{j.puntos}</span>
            </li>
          )
        })}
      </ul>
      <Boton onClick={siguiente}>{textoSiguiente}</Boton>
    </Pantalla>
  )
}

export function PantallaResumen({ jugador, respuestas, siguiente, textoSiguiente }: { jugador: JugadorVisible; respuestas: Respuesta[]; siguiente?: () => void; textoSiguiente: string }) {
  const color = colorDe(jugador.id)
  const aciertos = respuestas.filter((r) => r.bien).length
  return (
    <Pantalla>
      <div className="flex items-center gap-4">
        <Ficha id={jugador.id} ancho={72} />
        <div className="min-w-0">
          <p className="truncate font-titulo text-[22px]" style={{ color }}>
            {jugador.nombre}
          </p>
          <Titulo className="text-[34px] leading-[1.05]">{respuestas.length ? `${aciertos} de ${respuestas.length}: +${aciertos * 10}` : 'Se acabó el tiempo'}</Titulo>
        </div>
      </div>
      <ul className="flex flex-1 flex-col divide-y divide-panel2">
        {respuestas.map((r) => (
          <li key={r.texto} className="py-2.5">
            <p className="text-[15px] leading-snug text-tenue">{r.texto}</p>
            <p className="flex justify-between gap-3 font-bold">
              <span>{r.correcta}</span>
              <span className={r.bien ? 'text-menta' : 'text-coral'}>{r.bien ? '+10' : 'Falló'}</span>
            </p>
          </li>
        ))}
      </ul>
      {siguiente && (
        <Boton color={color} onClick={siguiente} className="sticky bottom-[max(24px,env(safe-area-inset-bottom))]">
          {textoSiguiente}
        </Boton>
      )}
    </Pantalla>
  )
}

export function PantallaReto({ jugador, texto, regla, children }: { jugador: JugadorVisible; texto: string; regla: string; children: ReactNode }) {
  return (
    <Pantalla>
      <div className="flex flex-1 flex-col justify-between gap-6 rounded-[28px] px-6 py-[26px] text-black" style={{ background: colorDe(jugador.id) }}>
        <span className="font-titulo text-2xl">Reto para {jugador.nombre}</span>
        <Titulo className="text-[40px] leading-[1.1]">{texto}</Titulo>
        <span className="text-[17px] font-bold">{regla}</span>
      </div>
      {children}
    </Pantalla>
  )
}

export function BotonesVoto({ votar, elegido }: { votar: (si: boolean) => void; elegido?: boolean | null }) {
  return (
    <div className="grid grid-cols-2 gap-2.5">
      <Boton borde onClick={() => votar(false)} aria-pressed={elegido === false} className={elegido === false ? 'border-crema!' : ''}>
        No esta vez
      </Boton>
      <Boton color="#fff8ec" onClick={() => votar(true)} aria-pressed={elegido === true}>
        Sí, +10
      </Boton>
    </div>
  )
}

export function ordenar<T extends JugadorVisible>(jugadores: T[]) {
  return jugadores
    .map((j) => ({ ...j, puesto: 1 + jugadores.filter((x) => x.puntos > j.puntos).length }))
    .sort((a, b) => a.puesto - b.puesto)
}

/** empatados: cuántas personas pueden desempatar el primer lugar; sin desempatar, no se ofrece. */
export function Final({ jugadores, empatados = 0, desempatar, children }: { jugadores: JugadorVisible[]; empatados?: number; desempatar?: Desempatar; children: ReactNode }) {
  const tabla = ordenar(jugadores)
  const primeros = tabla.filter((j) => j.puesto === 1)
  const podio = primeros.length > 3 ? primeros : [tabla[1], tabla[0], tabla[2]].filter(Boolean)
  const nadie = tabla[0].puntos === 0
  return (
    <Pantalla>
      <Titulo className="text-[44px] leading-[1.05]">
        {nadie ? 'Esta vez nadie sumó' : primeros.length > 1 ? '¡Empate en el primer lugar!' : `¡Ganó ${primeros[0].nombre}!`}
      </Titulo>
      <div aria-hidden="true" className="grid flex-1 items-end gap-1.5" style={{ gridTemplateColumns: `repeat(${Math.max(3, podio.length)}, minmax(0, 1fr))` }}>
        {podio.map((j) => (
          <div key={j.id} className="flex flex-col items-center">
            <Ficha id={j.id} ancho={88} encoge />
            <div className="w-full rounded-t-[14px] bg-panel2 pt-2 text-center font-titulo text-[34px]" style={{ height: [130, 92, 60][j.puesto - 1] }}>
              {j.puesto}
            </div>
          </div>
        ))}
      </div>
      <ol className="flex flex-col gap-1 text-lg font-bold">
        {tabla.map((j) => (
          <li key={j.id} className="flex gap-3">
            <span className="w-5 text-tenue">{j.puesto}</span>
            <span className="min-w-0 flex-1 truncate" style={{ color: colorDe(j.id) }}>
              {j.nombre}
            </span>
            <span className="tabular-nums">{j.puntos}</span>
          </li>
        ))}
      </ol>
      <div className="flex flex-col gap-2">
        {desempatar && empatados > 1 && <BotonesDesempate cuantos={empatados} desempatar={desempatar} />}
        {children}
      </div>
    </Pantalla>
  )
}
