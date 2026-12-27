import { useState } from 'react'
import { EnLinea, haySala } from './EnLinea'
import { Historial } from './Historial'
import { hayPartidaLocal, Local } from './Local'
import { Boton, Enlace, Ficha, Opcion, Pantalla, Titulo } from './ui'

type Ruta = 'inicio' | 'local' | 'crear' | 'unirse' | 'historial'

// Un enlace compartido (?sala=GATO) abre la sala con el código puesto.
const codigoEnlace = (new URLSearchParams(location.search).get('sala') ?? '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4)
if (codigoEnlace) history.replaceState(null, '', '/')

export function App() {
  const [codigo, setCodigo] = useState(codigoEnlace)
  const [ruta, setRuta] = useState<Ruta>(() => (codigo || haySala() ? 'unirse' : hayPartidaLocal() ? 'local' : 'inicio'))
  const inicio = () => {
    setCodigo('')
    setRuta('inicio')
  }
  switch (ruta) {
    case 'local':
      return <Local salir={inicio} />
    case 'crear':
    case 'unirse':
      return <EnLinea modo={ruta} codigoInicial={codigo} salir={inicio} />
    case 'historial':
      return <Historial volver={inicio} />
    default:
      return (
        <Pantalla>
          <div className="flex flex-1 items-end justify-center pt-4">
            <Ficha id={0} ancho={78} encoge />
            <Ficha id={1} ancho={104} encoge />
            <Ficha id={2} ancho={92} encoge />
            <Ficha id={3} ancho={72} encoge />
          </div>
          <Titulo className="text-[46px] leading-[1.05]">Trivia familiar</Titulo>
          <div className="flex flex-col gap-2.5">
            <Opcion titulo="Un solo teléfono" texto="Se lo van pasando en cada turno." icono="M16 5H36V47H16ZM24 40H28" activa={false} onClick={() => setRuta('local')} />
            <Opcion titulo="Cada quien con el suyo" texto="Crea una sala y comparte el código." icono="M5 11H22V41H5ZM30 11H47V41H30ZM12 35H15M37 35H40" activa onClick={() => setRuta('crear')} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Boton borde onClick={() => setRuta('unirse')}>
              Unirme con un código
            </Boton>
            <Enlace onClick={() => setRuta('historial')}>Partidas anteriores</Enlace>
          </div>
        </Pantalla>
      )
  }
}
