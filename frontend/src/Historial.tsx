import { useEffect, useState } from 'react'
import { enviarPendientes, pedir, type Partida } from './api'
import { ordenar } from './juego'
import { Boton, NOMBRE_JUEGO, Pantalla, Titulo, Volver } from './ui'

const fecha = new Intl.DateTimeFormat('es', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

export function Historial({ volver }: { volver: () => void }) {
  const [partidas, setPartidas] = useState<Partida[] | null>(null)
  const [error, setError] = useState('')
  const [intento, setIntento] = useState(0)
  useEffect(() => {
    let vivo = true
    enviarPendientes()
      .then(() => pedir<Partida[]>('/partidas'))
      .then((p) => vivo && setPartidas(p))
      .catch((e: Error) => vivo && setError(e.message))
    return () => {
      vivo = false
    }
  }, [intento])
  return (
    <Pantalla>
      <Volver onClick={volver}>Inicio</Volver>
      <Titulo>Partidas anteriores</Titulo>
      {error ? (
        <>
          <p role="alert">{error}</p>
          <Boton
            borde
            onClick={() => {
              setError('')
              setIntento((x) => x + 1)
            }}
          >
            Probar otra vez
          </Boton>
        </>
      ) : !partidas ? (
        <p className="text-tenue">Cargando…</p>
      ) : !partidas.length ? (
        <p className="text-tenue">Aún no hay partidas. Las que juegues con este teléfono aparecerán aquí.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-panel2">
          {partidas.map((p) => (
            <li key={p.id} className="flex flex-col gap-1 py-4 first:pt-0">
              <div className="flex justify-between gap-3 text-sm text-tenue">
                <span>{fecha.format(new Date(p.jugada))}</span>
                <span>
                  {NOMBRE_JUEGO[p.juego]}, {p.rondas} rondas
                </span>
              </div>
              {ordenar(p.jugadores.map((j, id) => ({ ...j, id }))).map((j) => (
                <div key={j.id} className={`flex justify-between gap-3 ${j.puesto === 1 ? 'text-xl font-bold text-maiz' : ''}`}>
                  <span className="truncate">{j.nombre}</span>
                  <span className="tabular-nums">{j.puntos}</span>
                </div>
              ))}
            </li>
          ))}
        </ul>
      )}
    </Pantalla>
  )
}
