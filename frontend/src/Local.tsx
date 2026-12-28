import { useEffect, useState } from 'react'
import { cargarMazo, guardado, guardarPartida, uuid, type Mazo, type Nivel, type Partida } from './api'
import { NOTA_MUERTE, PantallaDedos, SEGUNDOS_MUERTE } from './desempate'
import { BotonesVoto, CambioDeTurno, Final, PantallaRelevo, PantallaReto, ResumenRonda, ordenar, type MarcaRonda, type PreguntaVisible } from './juego'
import { despertar } from './sonido'
import { Aviso, Boton, ElegirJuego, Enlace, Ficha, IconoX, Pantalla, Titulo, Volver, type Eleccion } from './ui'

interface Jugador {
  id: number
  nombre: string
  nivel: Nivel
  puntos: number
}
interface Estado {
  pantalla: 'jugadores' | 'juego' | 'turno' | 'pregunta' | 'resumen' | 'reto' | 'dedos' | 'final'
  jugadores: Jugador[]
  eleccion: Eleccion
  ronda: number
  turno: number // a quién le toca, en el orden de la lista
  retosHechos: number // en esta ronda
  jugados: number
  mazo: Mazo | null
  pregunta: (PreguntaVisible & { buena: number }) | null
  elegida: number
  tiempo: number
  segundos: number
  marcas: MarcaRonda[]
  reto: { texto: string; regla: string } | null
  desempate: Desempate | null
  partida: Partida | null // la última guardada, por si el desempate la corrige
}
/** De la pantalla final hasta que alguien gana. Las listas son de id de jugador. */
interface Desempate {
  vivos: number[]
  vuelta: number
  turno: number
  bien: number[] // quienes acertaron en esta vuelta
  nota: string
  elegidos: number[] // por el sorteo de dedos
}

const CLAVE = 'partida-local'
const inicial: Estado = {
  pantalla: 'jugadores',
  jugadores: [
    { id: 0, nombre: '', nivel: 'Grande', puntos: 0 },
    { id: 1, nombre: '', nivel: 'Grande', puntos: 0 },
  ],
  eleccion: { juego: 'mezcla', rondas: 3, tiempo: 40 },
  ronda: 1,
  turno: 0,
  retosHechos: 0,
  jugados: 0,
  mazo: null,
  pregunta: null,
  elegida: -1,
  tiempo: 45,
  segundos: 45,
  marcas: [],
  reto: null,
  desempate: null,
  partida: null,
}

export const hayPartidaLocal = () => ['turno', 'pregunta', 'resumen', 'reto', 'dedos'].includes(guardado.leer<Estado>(CLAVE)?.pantalla ?? '')

function barajar<T>(lista: T[]) {
  const a = [...lista]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/** Saca una carta que este teléfono no haya visto; cuando se acaban, vuelve a empezar. */
function sacar<T extends { id: number }>(clave: string, cartas: T[]): T | undefined {
  let vistas = guardado.leer<number[]>(clave) ?? []
  let libres = cartas.filter((c) => !vistas.includes(c.id))
  if (!libres.length) {
    const deEstas = new Set(cartas.map((c) => c.id))
    vistas = vistas.filter((id) => !deEstas.has(id))
    libres = cartas
  }
  const carta = libres[Math.floor(Math.random() * libres.length)]
  if (carta) guardado.poner(clave, [...vistas, carta.id])
  return carta
}

/** Cada ronda tiene un reloj común, sorteado entre 40 y 50 segundos. */
const nuevaRonda = (ronda: number) => ({ ronda, retosHechos: 0, marcas: [], tiempo: 40 + Math.floor(Math.random() * 11), pantalla: 'turno' as const })

export function Local({ salir }: { salir: () => void }) {
  const [e, setE] = useState<Estado>(() => {
    const previo = guardado.leer<Estado>(CLAVE) // puede venir de una versión anterior
    // Una partida a medias de antes de los relevos no se puede continuar: se conservan los jugadores.
    if (previo && previo.ronda === undefined) previo.pantalla = 'jugadores'
    return { ...inicial, ...previo, mazo: guardado.leer<Mazo>('mazo'), eleccion: { ...inicial.eleccion, ...previo?.eleccion } }
  })
  const [aviso, setAviso] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const cambiar = (parte: Partial<Estado>) => setE((x) => ({ ...x, ...parte }))
  // El mazo ya está guardado aparte: no se reescribe entero en cada segundo del reloj.
  useEffect(() => guardado.poner(CLAVE, { ...e, mazo: null }), [e])

  const n = e.jugadores.length
  const d = e.desempate
  const actual = (d && e.jugadores.find((j) => j.id === d.vivos[d.turno])) || e.jugadores[e.turno % n]
  const proximo = e.jugadores[(e.turno + 1) % n]
  const contando = e.pantalla === 'pregunta'
  const respondida = contando && e.pregunta !== null && e.pregunta.correcta >= 0
  const tocaReto = !d && e.eleccion.juego === 'mezcla' ? e.ronda % 2 === 0 : e.eleccion.juego === 'retos'

  useEffect(() => {
    if (!contando) return
    const reloj = setInterval(() => {
      if (document.hidden) return
      setE((x) => {
        if (x.pantalla !== 'pregunta') return x
        if (x.desempate && x.pregunta && x.pregunta.correcta >= 0) return x // ya respondió: solo se muestra el resultado
        if (x.segundos > 1) return { ...x, segundos: x.segundos - 1 }
        if (x.desempate && x.pregunta) return { ...x, segundos: 0, pregunta: { ...x.pregunta, correcta: x.pregunta.buena } } // sin responder cuenta como fallo
        return { ...x, segundos: 0, pantalla: 'resumen', jugados: x.jugados + 1 }
      })
    }, 1000)
    return () => clearInterval(reloj)
  }, [contando])

  // El check o la x se ve un momento y le toca a la siguiente persona; el reloj no se detiene.
  useEffect(() => {
    if (!respondida) return
    const pausa = setTimeout(() => {
      if (d) return seguirMuerte(d)
      const nueva = nuevaPregunta(proximo)
      setE((x) => (x.pantalla === 'pregunta' && nueva ? { ...x, ...nueva, turno: (x.turno + 1) % n } : x))
    }, d ? 1800 : 1000)
    return () => clearTimeout(pausa)
  }, [respondida]) // eslint-disable-line react-hooks/exhaustive-deps

  function nuevaPregunta(para: Jugador) {
    const carta = sacar('preguntas-vistas', (e.mazo?.preguntas ?? []).filter((p) => p.nivel === para.nivel))
    if (!carta) return null
    const opciones = barajar([carta.correcta, ...carta.incorrectas])
    return { elegida: -1, pregunta: { categoria: carta.categoria, texto: carta.texto, opciones, correcta: -1, buena: opciones.indexOf(carta.correcta) } }
  }

  const editar = (id: number, parte: Partial<Jugador>) => {
    setAviso('')
    cambiar({ jugadores: e.jugadores.map((j) => (j.id === id ? { ...j, ...parte } : j)) })
  }

  function irAJuegos() {
    const jugadores = e.jugadores.map((j) => ({ ...j, nombre: j.nombre.trim() }))
    const nombres = jugadores.map((j) => j.nombre.toLocaleLowerCase('es'))
    if (nombres.includes('')) return setAviso('Falta un nombre. Escríbelo o quita a ese jugador.')
    if (new Set(nombres).size < n) return setAviso('Hay dos nombres iguales. Cambia uno para no confundir los turnos.')
    setAviso('')
    cambiar({ jugadores, pantalla: 'juego' })
  }

  async function empezar() {
    setAviso('')
    setOcupado(true)
    try {
      const mazo = await cargarMazo()
      setE((x) => ({ ...x, mazo, ...nuevaRonda(1), turno: 0, jugados: 0, jugadores: x.jugadores.map((j) => ({ ...j, puntos: 0 })) }))
    } catch (err) {
      setAviso((err as Error).message)
    } finally {
      setOcupado(false)
    }
  }

  function listo() {
    if (tocaReto) {
      const carta = sacar('retos-vistos', e.mazo?.retos ?? [])
      if (!carta) return
      const otros = e.jugadores.filter((j) => j !== actual)
      const x = otros[Math.floor(Math.random() * otros.length)].nombre
      cambiar({ pantalla: 'reto', reto: { texto: carta.texto.replaceAll('{x}', x), regla: carta.regla.replaceAll('{x}', x) } })
    } else {
      const nueva = nuevaPregunta(actual)
      if (!nueva) return
      void despertar()
      cambiar({ ...nueva, pantalla: 'pregunta', segundos: d ? SEGUNDOS_MUERTE : e.tiempo, marcas: [] })
    }
  }

  const premiar = (gano: boolean) => (gano ? e.jugadores.map((j) => (j === actual ? { ...j, puntos: j.puntos + 10 } : j)) : e.jugadores)

  function elegir(i: number) {
    if (!e.pregunta || !contando || respondida) return
    void despertar()
    const { buena } = e.pregunta
    if (d) return cambiar({ elegida: i, pregunta: { ...e.pregunta, correcta: buena } })
    cambiar({
      elegida: i,
      jugados: e.jugados + 1,
      jugadores: premiar(i === buena),
      pregunta: { ...e.pregunta, correcta: buena },
      marcas: [...e.marcas, { id: actual.id, bien: i === buena }],
    })
  }

  function terminar(jugadores: Jugador[], jugados: number) {
    const partida: Partida | null = jugados
      ? { id: uuid(), modo: 'local', ...e.eleccion, jugada: new Date().toISOString(), jugadores: jugadores.map(({ nombre, puntos }) => ({ nombre, puntos })) }
      : null
    cambiar({ pantalla: 'final', jugadores, partida, desempate: null })
    if (partida) void guardarPartida(partida)
  }

  const primeros = ordenar(e.jugadores).filter((j) => j.puesto === 1)

  function desempatar(juego: 'muerte' | 'dedos', vivos = primeros.map((j) => j.id)) {
    cambiar({ pantalla: juego === 'dedos' ? 'dedos' : 'turno', desempate: { vivos, vuelta: 1, turno: 0, bien: [], nota: '', elegidos: [] } })
  }

  function seguirMuerte(d: Desempate) {
    const bien = e.elegida === e.pregunta?.buena ? [...d.bien, actual.id] : d.bien
    if (d.turno + 1 < d.vivos.length) return cambiar({ pantalla: 'turno', desempate: { ...d, bien, turno: d.turno + 1 } })
    if (bien.length === 1) return ganar(bien[0])
    const caen = e.jugadores.filter((j) => d.vivos.includes(j.id) && !bien.includes(j.id)).map((j) => j.nombre)
    const nota = !bien.length ? 'Fallaron todos: se repite.' : caen.length ? `Fuera: ${caen.join(', ')}.` : 'Acertaron todos: otra vuelta.'
    cambiar({ pantalla: 'turno', desempate: { ...d, vivos: bien.length ? bien : d.vivos, vuelta: d.vuelta + 1, turno: 0, bien: [], nota } })
  }

  /** El punto de oro deja a una sola persona en el primer lugar, también en el historial. */
  function ganar(id: number) {
    const jugadores = e.jugadores.map((j) => (j.id === id ? { ...j, puntos: j.puntos + 1 } : j))
    const partida = e.partida && { ...e.partida, jugadores: jugadores.map(({ nombre, puntos }) => ({ nombre, puntos })) }
    cambiar({ pantalla: 'final', jugadores, partida, desempate: null })
    if (partida) void guardarPartida(partida)
  }

  const dejarEnEmpate = { texto: 'Dejar en empate', hacer: () => cambiar({ pantalla: 'final', desempate: null }) }
  const ultimaRonda = e.ronda >= e.eleccion.rondas

  function seguirTrivia() {
    if (ultimaRonda) return terminar(e.jugadores, e.jugados)
    // Quien se quedó con la pregunta sin responder empieza la próxima ronda.
    cambiar({ ...nuevaRonda(e.ronda + 1), turno: (e.pregunta?.correcta ?? -1) >= 0 ? (e.turno + 1) % n : e.turno })
  }

  function calificarReto(gano: boolean) {
    const jugadores = premiar(gano)
    const jugados = e.jugados + 1
    const turno = (e.turno + 1) % n
    if (e.retosHechos + 1 < n) cambiar({ jugadores, jugados, turno, retosHechos: e.retosHechos + 1, pantalla: 'turno' })
    else if (ultimaRonda) terminar(jugadores, jugados)
    else cambiar({ jugadores, jugados, turno, ...nuevaRonda(e.ronda + 1) })
  }

  switch (e.pantalla) {
    case 'jugadores':
      return (
        <Pantalla>
          <Volver onClick={salir}>Inicio</Volver>
          <div className="flex flex-col gap-1.5">
            <Titulo>¿Quiénes juegan?</Titulo>
            <p className="text-tenue">Escribe los nombres en el orden de los turnos.</p>
          </div>
          <div className="flex flex-col gap-2">
            {e.jugadores.map((j, i) => (
              <div key={j.id} className="flex h-16 items-center gap-2 rounded-2xl bg-panel pr-1 pl-3">
                <Ficha id={j.id} ancho={34} />
                <input
                  aria-label={`Nombre del jugador ${i + 1}`}
                  value={j.nombre}
                  onChange={(ev) => editar(j.id, { nombre: ev.target.value })}
                  maxLength={12}
                  autoComplete="off"
                  autoCapitalize="words"
                  enterKeyHint="done"
                  placeholder="Nombre"
                  className="h-12 min-w-0 flex-1 bg-transparent px-1 text-lg font-bold placeholder:text-tenue"
                />
                <button
                  type="button"
                  aria-label={`Preguntas de nivel ${j.nivel}. Cambiar`}
                  onClick={() => editar(j.id, { nivel: j.nivel === 'Peque' ? 'Grande' : 'Peque' })}
                  className="h-11 rounded-xl border-[1.5px] border-linea px-3 text-sm font-bold"
                >
                  {j.nivel}
                </button>
                <button
                  type="button"
                  aria-label={`Quitar a ${j.nombre || `jugador ${i + 1}`}`}
                  onClick={() => (n > 2 ? cambiar({ jugadores: e.jugadores.filter((x) => x !== j) }) : setAviso('Hacen falta al menos dos jugadores.'))}
                  className="grid size-11 place-items-center text-tenue"
                >
                  <IconoX />
                </button>
              </div>
            ))}
            {n < 6 && (
              <button
                type="button"
                className="h-13 rounded-2xl border-2 border-dashed border-linea font-bold"
                onClick={() => {
                  let id = 0
                  while (e.jugadores.some((j) => j.id === id)) id++
                  cambiar({ jugadores: [...e.jugadores, { id, nombre: '', nivel: 'Grande', puntos: 0 }] })
                }}
              >
                Agregar jugador
              </button>
            )}
          </div>
          <div className="mt-auto flex flex-col gap-2.5">
            <Aviso>{aviso || 'Toca Peque o Grande para ajustar la dificultad.'}</Aviso>
            <Boton onClick={irAJuegos}>Elegir juego</Boton>
          </div>
        </Pantalla>
      )
    case 'juego':
      return (
        <ElegirJuego
          eleccion={e.eleccion}
          cambiar={(eleccion) => cambiar({ eleccion })}
          volver={() => cambiar({ pantalla: 'jugadores' })}
          empezar={empezar}
          ocupado={ocupado}
          aviso={aviso}
        />
      )
    case 'turno':
      return (
        <CambioDeTurno
          key={d ? `d${d.vuelta}-${d.turno}` : `${e.ronda}-${e.turno}`}
          jugador={actual}
          jugadores={d ? e.jugadores.filter((j) => d.vivos.includes(j.id)) : e.jugadores}
          ronda={d ? `Muerte súbita, vuelta ${d.vuelta}` : `Ronda ${e.ronda} de ${e.eleccion.rondas}`}
          frase="Pásale el teléfono a"
          nota={d ? d.nota || NOTA_MUERTE : tocaReto ? 'Prepárate para un reto.' : `${e.tiempo} segundos entre todos. Responde y pasa el teléfono.`}
          terminar={d ? dejarEnEmpate : { texto: 'Terminar', hacer: () => terminar(e.jugadores, e.jugados) }}
          listo={listo}
        />
      )
    case 'pregunta':
      return (
        e.pregunta && (
          <PantallaRelevo
            jugador={actual}
            siguiente={proximo}
            pregunta={e.pregunta}
            segundos={e.segundos}
            tiempo={d ? SEGUNDOS_MUERTE : e.tiempo}
            resultado={respondida ? e.elegida === e.pregunta.buena : null}
            elegir={elegir}
            muerte={d !== null}
          />
        )
      )
    case 'dedos':
      return (
        d && (
          <Dedos
            jugadores={e.jugadores.filter((j) => d.vivos.includes(j.id))}
            elegidos={d.elegidos}
            elegir={(elegidos) => cambiar({ desempate: { ...d, elegidos } })}
            seguir={() => (d.elegidos.length === 1 ? ganar(d.elegidos[0]) : desempatar('muerte', d.elegidos))}
            terminar={dejarEnEmpate}
          />
        )
      )
    case 'resumen':
      return <ResumenRonda ronda={e.ronda} jugadores={e.jugadores} marcas={e.marcas} siguiente={seguirTrivia} textoSiguiente={ultimaRonda ? 'Ver resultado' : 'Siguiente ronda'} />
    case 'reto':
      return (
        e.reto && (
          <PantallaReto jugador={actual} {...e.reto}>
            <p className="text-center text-lg font-bold">La familia decide: ¿lo logró?</p>
            <BotonesVoto votar={calificarReto} />
          </PantallaReto>
        )
      )
    case 'final':
      return (
        <Final jugadores={e.jugadores} empatados={primeros.length} desempatar={desempatar}>
          <Aviso>{aviso}</Aviso>
          <Boton borde={primeros.length > 1} onClick={empezar} disabled={ocupado}>
            {ocupado ? 'Cargando…' : 'Jugar la revancha'}
          </Boton>
          <div className="flex justify-between">
            <Enlace onClick={() => cambiar({ pantalla: 'jugadores' })}>Cambiar jugadores</Enlace>
            <Enlace
              onClick={() => {
                guardado.poner(CLAVE, { ...e, mazo: null, pantalla: 'jugadores' })
                salir()
              }}
            >
              Inicio
            </Enlace>
          </div>
        </Final>
      )
  }
}

const SORTEO = 2500
const MAX_DEDOS = 5 // el iPhone no sigue más de cinco toques a la vez: con seis personas basta con tocar

function Dedos({ jugadores, elegidos, elegir, seguir, terminar }: { jugadores: Jugador[]; elegidos: number[]; elegir: (ids: number[]) => void; seguir: () => void; terminar: { texto: string; hacer: () => void } }) {
  const [dedos, setDedos] = useState<number[]>([])
  const [sinDedos, setSinDedos] = useState(false)
  const n = jugadores.length
  const mantener = n <= MAX_DEDOS
  const quedan = elegidos.length || (n > 2 ? 2 : 1)
  const hecho = elegidos.length > 0
  const sorteando = !hecho && (sinDedos || dedos.length === n)
  useEffect(() => {
    if (!sorteando) return
    const fin = setTimeout(() => {
      navigator.vibrate?.(200)
      elegir(barajar(jugadores.map((j) => j.id)).slice(0, quedan))
    }, SORTEO)
    return () => clearTimeout(fin) // si alguien suelta antes, vuelve a empezar
  }, [sorteando]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <PantallaDedos
      jugadores={jugadores}
      dedos={dedos}
      quedan={quedan}
      sorteando={sorteando}
      elegidos={elegidos}
      mantener={mantener && !sinDedos}
      puede={() => true}
      poner={(id) => setDedos((x) => (x.includes(id) ? x : [...x, id]))}
      quitar={mantener ? (id) => setDedos((x) => x.filter((y) => y !== id)) : undefined}
      terminar={terminar}
    >
      {hecho ? (
        <Boton onClick={seguir}>{quedan === 1 ? 'Ver resultado' : 'Ir a la muerte súbita'}</Boton>
      ) : (
        <Boton borde disabled={sorteando} onClick={() => setSinDedos(true)}>
          Sortear sin dedos
        </Boton>
      )}
    </PantallaDedos>
  )
}
