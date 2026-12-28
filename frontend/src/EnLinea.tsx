import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { dispositivo, ErrorApi, guardado, pedir, type Nivel } from './api'
import { NOTA_MUERTE, PantallaDedos } from './desempate'
import { BotonesVoto, CambioDeTurno, Final, notaTurno, Opciones, PantallaPregunta, PantallaResumen, PantallaReto, type PreguntaVisible, type Respuesta } from './juego'
import { despertar } from './sonido'
import { Aviso, Boton, colorDe, ElegirJuego, Enlace, Ficha, Pantalla, Titulo, Volver, type Eleccion } from './ui'

interface Sesion {
  codigo: string
  token: string
}
interface JugadorSala {
  id: number
  nombre: string
  nivel: Nivel
  puntos: number
  conectado: boolean
}
interface Vista {
  codigo: string
  fase: 'sala' | 'turno' | 'pregunta' | 'reto' | 'resultado' | 'final' | 'dedos'
  yo: number
  anfitrion: number
  jugadores: JugadorSala[]
  rondas: number
  ronda: number
  turno: number
  siguiente: number
  ultimo: boolean
  restante: number
  pregunta?: PreguntaVisible
  respuestas: Respuesta[] | null
  trivia: boolean
  tiempo: number
  elegida: number
  reto?: { texto: string; regla: string; emitidos: number; total: number; miVoto: boolean | null }
  gano: boolean
  empatados: number[] | null
  desempate?: { vivos: number[]; vuelta: number; nota: string; dedos: number[]; quedan: number; sorteando: boolean; elegidos: number[] }
}

const CLAVE = 'sala'
export const haySala = () => guardado.leer<Sesion>(CLAVE) !== null

export function EnLinea({ modo, codigoInicial, salir }: { modo: 'crear' | 'unirse'; codigoInicial: string; salir: () => void }) {
  const [sesion, setSesion] = useState<Sesion | null>(() => (codigoInicial ? null : guardado.leer<Sesion>(CLAVE)))
  const [aviso, setAviso] = useState('')
  const cambiarSesion = useCallback((s: Sesion | null, mensaje = '') => {
    guardado.poner(CLAVE, s)
    setSesion(s)
    setAviso(mensaje)
  }, [])
  if (!sesion) return <Entrar modo={modo} codigoInicial={codigoInicial} aviso={aviso} entrar={cambiarSesion} volver={salir} />
  return (
    <EnSala
      sesion={sesion}
      perdida={(mensaje) => cambiarSesion(null, mensaje)}
      salir={() => {
        guardado.poner(CLAVE, null)
        salir()
      }}
    />
  )
}

function Entrar({ modo, codigoInicial, aviso, entrar, volver }: { modo: 'crear' | 'unirse'; codigoInicial: string; aviso: string; entrar: (s: Sesion) => void; volver: () => void }) {
  const [codigo, setCodigo] = useState(codigoInicial)
  const [nombre, setNombre] = useState(() => guardado.leer<string>('nombre') ?? '')
  const [nivel, setNivel] = useState<Nivel>('Grande')
  const [error, setError] = useState(aviso)
  const [ocupado, setOcupado] = useState(false)
  const uniendo = modo === 'unirse'

  async function enviar(ev: FormEvent) {
    ev.preventDefault()
    if (uniendo && codigo.length !== 4) return setError('El código tiene 4 letras.')
    if (!nombre.trim()) return setError('Escribe tu nombre.')
    setError('')
    setOcupado(true)
    try {
      const s = await pedir<Sesion>(uniendo ? `/salas/${codigo}/entrar` : '/salas', { cuerpo: { nombre, nivel, dispositivo: dispositivo() } })
      guardado.poner('nombre', nombre.trim())
      entrar(s)
    } catch (e) {
      setError((e as Error).message)
      setOcupado(false)
    }
  }

  const campo = 'w-full rounded-2xl border-2 border-linea bg-panel px-4 font-bold'
  return (
    <Pantalla>
      <Volver onClick={volver}>Inicio</Volver>
      <Titulo>{uniendo ? 'Únete a la sala' : 'Crea una sala'}</Titulo>
      <p className="text-tenue">
        {uniendo ? 'Pide el código a quien creó la partida. Si abriste su enlace, ya viene puesto.' : 'Al entrar verás un código para compartir con tu familia.'}
      </p>
      <form onSubmit={enviar} className="flex flex-1 flex-col gap-5">
        {uniendo && (
          <label className="flex flex-col gap-2 font-bold">
            Código de la sala
            <input
              value={codigo}
              onChange={(e) => setCodigo(e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4))}
              autoComplete="off"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              className={`${campo} h-21 text-center font-titulo text-[40px] font-normal tracking-[0.2em]`}
            />
          </label>
        )}
        <label className="flex flex-col gap-2 font-bold">
          Tu nombre
          <input value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={12} autoComplete="off" autoCapitalize="words" className={`${campo} h-16 text-xl`} />
        </label>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 font-bold">Tus preguntas</legend>
          <div className="grid grid-cols-2 gap-2">
            {(['Peque', 'Grande'] as const).map((x) => (
              <button key={x} type="button" aria-pressed={nivel === x} onClick={() => setNivel(x)} className={`h-13 rounded-[14px] font-bold ${nivel === x ? 'bg-maiz text-black' : 'bg-panel'}`}>
                {x}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="mt-auto flex flex-col gap-2.5">
          <Aviso>{error}</Aviso>
          <Boton type="submit" disabled={ocupado}>
            {ocupado ? 'Conectando…' : uniendo ? 'Entrar' : 'Crear sala'}
          </Boton>
        </div>
      </form>
    </Pantalla>
  )
}

/** Una sola conexión que se cierra al ocultar la app y vuelve sola: el teléfono nunca consulta a cada rato. */
function useSala(sesion: Sesion, perdida: (mensaje: string) => void) {
  const [vista, setVista] = useState<{ v: Vista; fin: number } | null>(null)
  const [enLinea, setEnLinea] = useState(true)
  useEffect(() => {
    let fuente: EventSource | null = null
    let espera: ReturnType<typeof setTimeout> | undefined
    let vivo = true
    const ruta = `/salas/${sesion.codigo}`
    const cerrar = () => {
      clearTimeout(espera)
      fuente?.close()
      fuente = null
    }
    const abrir = () => {
      cerrar()
      fuente = new EventSource(`/api${ruta}/eventos?token=${encodeURIComponent(sesion.token)}`)
      fuente.onmessage = (m) => {
        const v = JSON.parse(m.data) as Vista
        setEnLinea(true)
        setVista({ v, fin: Date.now() + v.restante })
      }
      fuente.onerror = async () => {
        setEnLinea(false)
        if (fuente?.readyState !== EventSource.CLOSED) return // el navegador reintenta solo
        try {
          await pedir(`${ruta}/accion`, { cuerpo: { tipo: 'nivel' }, token: sesion.token }) // no cambia nada: solo pregunta si sigo dentro
        } catch (e) {
          if (vivo && e instanceof ErrorApi && (e.estado === 404 || e.estado === 401)) return perdida('Esa sala ya se cerró. Crea otra o entra con un código nuevo.')
        }
        if (vivo && !document.hidden) espera = setTimeout(abrir, 3000)
      }
    }
    const visibilidad = () => (document.hidden ? cerrar() : abrir())
    if (!document.hidden) abrir()
    document.addEventListener('visibilitychange', visibilidad)
    return () => {
      vivo = false
      cerrar()
      document.removeEventListener('visibilitychange', visibilidad)
    }
  }, [sesion, perdida])
  return { vista, enLinea }
}

function useSegundos(fin: number, activo: boolean) {
  const calcular = () => Math.max(0, Math.ceil((fin - Date.now()) / 1000))
  const [, pintar] = useState(0)
  useEffect(() => {
    if (!activo) return
    const reloj = setInterval(() => pintar((x) => x + 1), 1000)
    return () => clearInterval(reloj)
  }, [fin, activo])
  return calcular()
}

function EnSala({ sesion, perdida, salir }: { sesion: Sesion; perdida: (mensaje: string) => void; salir: () => void }) {
  const alPerder = useCallback((m: string) => perdida(m), []) // eslint-disable-line react-hooks/exhaustive-deps
  const { vista, enLinea } = useSala(sesion, alPerder)
  const [error, setError] = useState('')
  const [eligiendo, setEligiendo] = useState(false)
  const [eleccion, setEleccion] = useState<Eleccion>({ juego: 'mezcla', rondas: 3, tiempo: 40 })
  const [ocupado, setOcupado] = useState(false)
  const v = vista?.v
  const segundos = useSegundos(vista?.fin ?? 0, v?.fase === 'pregunta' && v.turno === v.yo)

  async function hacer(tipo: string, extra: object = {}) {
    setError('')
    try {
      await pedir(`/salas/${sesion.codigo}/accion`, { cuerpo: { tipo, ...extra }, token: sesion.token })
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    }
  }
  async function abandonar() {
    void hacer('salir')
    salir()
  }

  if (!v)
    return (
      <Pantalla>
        <div className="flex flex-1 flex-col justify-center gap-3">
          <Titulo>{enLinea ? 'Entrando a la sala…' : 'Sin conexión'}</Titulo>
          {!enLinea && <p className="text-tenue">Seguimos intentando. Revisa tu internet.</p>}
        </div>
        <Boton borde onClick={salir}>
          Volver al inicio
        </Boton>
      </Pantalla>
    )

  const soyAnfitrion = v.anfitrion === v.yo
  const jugador = v.jugadores.find((j) => j.id === v.turno) ?? v.jugadores[0]
  const siguiente = v.jugadores.find((j) => j.id === v.siguiente) ?? jugador
  const miTurno = v.turno === v.yo
  const problema = error || (enLinea ? '' : 'Sin conexión. Reconectando…')
  const barra = problema && (
    <p role="alert" className="fixed inset-x-0 bottom-0 bg-maiz px-5 pt-2 pb-[max(8px,env(safe-area-inset-bottom))] text-center text-sm font-bold text-black">
      {problema}
    </p>
  )
  const textoSiguiente = v.ultimo ? 'Ver resultado' : `Turno de ${siguiente.nombre}`

  if (v.fase === 'sala') {
    if (eligiendo && soyAnfitrion)
      return (
        <ElegirJuego
          eligeTiempo
          eleccion={eleccion}
          cambiar={setEleccion}
          volver={() => setEligiendo(false)}
          ocupado={ocupado}
          aviso={problema}
          empezar={async () => {
            setOcupado(true)
            if (await hacer('empezar', eleccion)) setEligiendo(false)
            setOcupado(false)
          }}
        />
      )
    return <Espera v={v} soyAnfitrion={soyAnfitrion} aviso={problema} elegir={() => setEligiendo(true)} salir={abandonar} />
  }

  const d = v.desempate
  const vivos = d ? v.jugadores.filter((j) => d.vivos.includes(j.id)) : v.jugadores
  const empatados = v.empatados?.length ?? 0
  const terminar = soyAnfitrion ? { texto: d ? 'Dejar en empate' : 'Terminar', hacer: () => void hacer('terminar') } : { texto: 'Salir', hacer: abandonar }

  if (v.fase === 'final')
    return (
      <>
        <Final jugadores={v.jugadores} empatados={empatados} desempatar={soyAnfitrion ? (juego) => void hacer('desempatar', { juego }) : undefined}>
          {soyAnfitrion ? (
            <Boton borde={empatados > 1} onClick={() => hacer('revancha')}>
              Jugar otra vez
            </Boton>
          ) : (
            <Aviso>{`${v.jugadores.find((j) => j.id === v.anfitrion)?.nombre} puede empezar ${empatados > 1 ? 'el desempate o la revancha' : 'la revancha'}.`}</Aviso>
          )}
          <Enlace onClick={abandonar}>Salir de la sala</Enlace>
        </Final>
        {barra}
      </>
    )

  if (d && v.fase === 'dedos')
    return (
      <>
        <PantallaDedos jugadores={vivos} {...d} puede={(id) => id === v.yo && !d.dedos.includes(id)} poner={() => void hacer('dedo')} terminar={terminar}>
          <p role="status" className="min-h-6 text-center font-bold">
            {d.elegidos.length || d.sorteando ? '' : !d.vivos.includes(v.yo) ? 'Mira quién sale.' : d.dedos.includes(v.yo) ? 'Faltan los demás.' : 'Toca tu color.'}
          </p>
        </PantallaDedos>
        {barra}
      </>
    )

  const ronda = d ? `Muerte súbita, vuelta ${d.vuelta}` : `Ronda ${v.ronda} de ${v.rondas}`
  if (v.fase === 'turno')
    return (
      <>
        <CambioDeTurno
          key={d ? `d${d.vuelta}-${v.turno}` : v.turno}
          jugador={jugador}
          jugadores={vivos}
          ronda={ronda}
          frase={miTurno ? 'Te toca a ti,' : jugador.conectado ? 'Le toca a' : 'Esperando que vuelva'}
          nota={d ? d.nota || NOTA_MUERTE : notaTurno(v.trivia, v.tiempo)}
          terminar={terminar}
          listo={
            miTurno
              ? () => {
                  if (v.trivia) void despertar()
                  void hacer('listo')
                }
              : undefined
          }
        />
        {barra}
      </>
    )

  const respuestas = v.respuestas ?? []
  const aciertos = respuestas.filter((r) => r.bien).length
  if (v.pregunta && v.fase === 'resultado')
    return (
      <>
        <PantallaResumen jugador={jugador} respuestas={respuestas} siguiente={miTurno ? () => hacer('siguiente') : undefined} textoSiguiente={textoSiguiente} />
        {barra}
      </>
    )

  if (v.pregunta && miTurno)
    return (
      <>
        <PantallaPregunta
          jugador={jugador}
          pregunta={v.pregunta}
          segundos={segundos}
          elegida={v.elegida}
          elegir={(opcion) => {
            void despertar()
            void hacer('responder', { opcion })
          }}
          tiempo={Math.max(1, v.tiempo)}
          aciertos={aciertos}
          muerte={d !== undefined}
        />
        {barra}
      </>
    )

  const cabecera = (
    <div className="flex justify-between gap-3 font-bold">
      <span>{ronda}</span>
      <span className="text-tenue">Eres {v.jugadores.find((j) => j.id === v.yo)?.nombre}</span>
    </div>
  )

  if (v.pregunta)
    return (
      <Pantalla>
        {cabecera}
        <div className="flex items-center gap-4">
          <Ficha id={jugador.id} ancho={84} />
          <div className="min-w-0">
            <p className="text-lg text-tenue">Le toca a</p>
            <p className="truncate font-titulo text-5xl leading-tight" style={{ color: colorDe(jugador.id) }}>
              {jugador.nombre}
            </p>
          </div>
        </div>
        <div className="flex flex-1 flex-col justify-center gap-3.5">
          <span className="font-bold text-tenue">{v.pregunta.categoria}</span>
          <Titulo key={v.pregunta.texto} className="text-[30px] leading-[1.15]">{v.pregunta.texto}</Titulo>
          <Opciones pregunta={v.pregunta} elegida={v.elegida} marca="Eligió" enCuadro />
        </div>
        <div role="status" className="min-h-20">
          <p className="text-lg font-bold">
            {respuestas.length ? `Lleva ${aciertos} de ${respuestas.length}.` : 'Piensa tu respuesta, pero no la digas.'}
            {v.siguiente === v.yo && !v.ultimo ? ' Después te toca a ti.' : ''}
          </p>
        </div>
        {barra}
      </Pantalla>
    )

  if (!v.reto) return null
  if (v.fase === 'resultado')
    return (
      <Pantalla>
        {cabecera}
        <div className="flex flex-1 flex-col items-center justify-center gap-5 text-center">
          <Ficha id={jugador.id} ancho={150} />
          <Titulo>{v.gano ? `¡${jugador.nombre} lo logró! +10` : `${jugador.nombre} no lo logró esta vez`}</Titulo>
        </div>
        {miTurno && (
          <Boton color={colorDe(jugador.id)} onClick={() => hacer('siguiente')}>
            {textoSiguiente}
          </Boton>
        )}
        {barra}
      </Pantalla>
    )
  const votos = v.reto.total ? `Ya votaron ${v.reto.emitidos} de ${v.reto.total}. Con empate, el reto vale.` : 'Nadie más está conectado para votar.'
  if (miTurno)
    return (
      <>
        <PantallaReto jugador={jugador} texto={v.reto.texto} regla={v.reto.regla}>
          <p role="status" className="text-center font-bold">
            Los demás votan desde su teléfono. {votos}
          </p>
        </PantallaReto>
        {barra}
      </>
    )
  return (
    <Pantalla>
      {cabecera}
      <div className="flex flex-1 flex-col items-center justify-center gap-5 text-center">
        <Ficha id={jugador.id} ancho={130} />
        <Titulo>¿{jugador.nombre} logró el reto?</Titulo>
        <p className="text-lg">
          {v.reto.texto}. <span className="text-tenue">{v.reto.regla}</span>
        </p>
      </div>
      <p role="status" className="text-center text-tenue">
        {v.reto.miVoto == null ? votos : `Votaste ${v.reto.miVoto ? 'sí' : 'no'}. ${votos}`}
      </p>
      <BotonesVoto votar={(si) => hacer('votar', { si })} elegido={v.reto.miVoto} />
      {barra}
    </Pantalla>
  )
}

function Espera({ v, soyAnfitrion, aviso, elegir, salir }: { v: Vista; soyAnfitrion: boolean; aviso: string; elegir: () => void; salir: () => void }) {
  const [compartido, setCompartido] = useState('')
  const enlace = `${location.origin}/?sala=${v.codigo}`
  async function compartir() {
    try {
      if (navigator.share) await navigator.share({ title: 'Trivia familiar', text: `Entra a la sala ${v.codigo}`, url: enlace })
      else {
        await navigator.clipboard.writeText(enlace)
        setCompartido('Enlace copiado.')
      }
    } catch (e) {
      // Sin HTTPS el navegador no deja copiar: se muestra para copiarlo a mano.
      if ((e as Error).name !== 'AbortError') setCompartido(enlace)
    }
  }
  const pocos = v.jugadores.length < 2
  const anfitrion = v.jugadores.find((j) => j.id === v.anfitrion)?.nombre
  return (
    <Pantalla>
      <div className="flex min-h-11 items-center justify-end">
        <Enlace onClick={salir}>Salir</Enlace>
      </div>
      <Titulo>Que entren todos</Titulo>
      <div className="flex flex-col items-center gap-1 rounded-3xl bg-maiz p-5 text-black">
        <span className="font-bold">Código de la sala</span>
        <span className="font-titulo text-7xl leading-none tracking-wider">{v.codigo}</span>
      </div>
      <Boton borde onClick={compartir}>
        Compartir enlace
      </Boton>
      {compartido && (
        <p role="status" className="text-center text-sm break-all text-tenue select-all">
          {compartido}
        </p>
      )}
      <ul className="flex flex-col gap-2">
        {v.jugadores.map((j) => (
          <li key={j.id} className="flex h-15 items-center gap-3 rounded-2xl bg-panel pr-4 pl-3">
            <Ficha id={j.id} ancho={32} />
            <span className="min-w-0 flex-1 truncate text-lg font-bold">
              {j.nombre}
              {j.id === v.yo && <span className="font-medium text-tenue"> (tú)</span>}
            </span>
            <span className="text-sm text-tenue">{j.conectado ? j.nivel : 'Reconectando'}</span>
          </li>
        ))}
      </ul>
      <div className="mt-auto flex flex-col gap-2.5">
        <Aviso>{aviso || (soyAnfitrion ? (pocos ? 'Falta al menos una persona más.' : '') : `Espera a que ${anfitrion} elija el juego.`)}</Aviso>
        {soyAnfitrion && (
          <Boton onClick={elegir} disabled={pocos}>
            Elegir juego
          </Boton>
        )}
      </div>
    </Pantalla>
  )
}
