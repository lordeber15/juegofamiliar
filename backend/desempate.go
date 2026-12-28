package main

import (
	"math/rand/v2"
	"slices"
	"strings"
	"time"
)

// Variables para que las pruebas puedan acortarlas.
var (
	tiempoMuerte = 20 * time.Second
	tiempoDedos  = 20 * time.Second        // para que todos pongan el dedo
	sorteoDedos  = 2500 * time.Millisecond // suspenso
	pausaDedos   = 4 * time.Second         // para ver a quién le tocó
)

// Desempate dura desde que se elige en la pantalla final hasta que alguien gana.
type Desempate struct {
	vivos  []*Jugador
	vuelta int
	hechos map[*Jugador]bool // en muerte súbita: quién ya respondió en esta vuelta y si acertó
	jugo   bool              // alguien respondió en esta vuelta
	nota   string

	dedos     map[*Jugador]bool
	sorteando bool
	elegidos  []*Jugador
}

type VistaDesempate struct {
	Vivos     []int  `json:"vivos"`
	Vuelta    int    `json:"vuelta"`
	Nota      string `json:"nota"`
	Dedos     []int  `json:"dedos"`
	Quedan    int    `json:"quedan"`
	Sorteando bool   `json:"sorteando"`
	Elegidos  []int  `json:"elegidos"`
}

func ids(js []*Jugador) []int {
	r := []int{}
	for _, j := range js {
		r = append(r, j.id)
	}
	return r
}

// quedan: con muchos empatados el sorteo deja a dos finalistas; con dos, decide.
func (d *Desempate) quedan() int {
	if d.elegidos != nil {
		return len(d.elegidos)
	}
	if len(d.vivos) > 2 {
		return 2
	}
	return 1
}

func (d *Desempate) vista() *VistaDesempate {
	v := &VistaDesempate{Vivos: ids(d.vivos), Vuelta: d.vuelta, Nota: d.nota, Dedos: []int{}, Quedan: d.quedan(), Sorteando: d.sorteando, Elegidos: ids(d.elegidos)}
	for _, j := range d.vivos {
		if d.dedos[j] {
			v.Dedos = append(v.Dedos, j.id)
		}
	}
	return v
}

// --- con s.mu tomado ---

// empatados son quienes comparten el primer lugar y siguen en la sala.
func (s *Sala) empatados() []*Jugador {
	var r []*Jugador
	mejor := 0
	for _, j := range s.jugadores {
		mejor = max(mejor, j.puntos)
	}
	for _, j := range s.jugadores {
		if j.puntos == mejor && !j.fuera {
			r = append(r, j)
		}
	}
	return r
}

func (s *Sala) desempatar(juego string) error {
	vivos := s.empatados()
	if len(vivos) < 2 {
		return errJuego("No hay empate en el primer lugar.")
	}
	switch juego {
	case "muerte":
		s.empezarMuerte(vivos)
	case "dedos":
		s.fase = "dedos"
		s.desempate = &Desempate{vivos: vivos, dedos: map[*Jugador]bool{}}
		s.programar(tiempoDedos, s.sortear)
	default:
		return errJuego("Desempate desconocido.")
	}
	return nil
}

func (s *Sala) empezarMuerte(vivos []*Jugador) {
	s.desempate = &Desempate{vivos: vivos, vuelta: 1, hechos: map[*Jugador]bool{}}
	s.siguienteMuerte()
}

// siguienteMuerte da el turno a quien falte en la vuelta o, si ya jugaron todos, decide quién sigue.
func (s *Sala) siguienteMuerte() {
	d := s.desempate
	for {
		d.vivos = slices.DeleteFunc(d.vivos, func(j *Jugador) bool { return j.fuera })
		if len(d.vivos) == 0 {
			s.terminar()
			return
		}
		if len(d.vivos) == 1 {
			s.ganar(d.vivos[0])
			return
		}
		for _, j := range d.vivos {
			if _, ya := d.hechos[j]; !ya {
				s.pos = slices.Index(s.jugadores, j)
				s.fase, s.esReto = "turno", false
				s.pregunta, s.elegida, s.respuestas = nil, -1, nil
				s.programar(tiempoTurno, s.fallarMuerte)
				return
			}
		}
		if !d.jugo { // nadie respondió: no se repite sola para siempre
			s.terminar()
			return
		}
		var siguen []*Jugador
		var caen []string
		for _, j := range d.vivos {
			if d.hechos[j] {
				siguen = append(siguen, j)
			} else {
				caen = append(caen, j.nombre)
			}
		}
		switch {
		case len(siguen) == 0:
			d.nota = "Fallaron todos: se repite."
		case len(caen) == 0:
			d.nota = "Acertaron todos: otra vuelta."
		default:
			d.nota = "Fuera: " + strings.Join(caen, ", ") + "."
			d.vivos = siguen
		}
		d.vuelta++
		d.hechos, d.jugo = map[*Jugador]bool{}, false
	}
}

func (s *Sala) fallarMuerte() {
	s.desempate.hechos[s.actual()] = false
	s.siguienteMuerte()
}

func (s *Sala) responderMuerte(i int) {
	s.elegida = i
	s.desempate.hechos[s.actual()] = i == s.correcta
	s.programar(pausaMal, s.siguienteMuerte)
}

func (s *Sala) ponerDedo(j *Jugador) {
	d := s.desempate
	if d.sorteando || d.elegidos != nil || !slices.Contains(d.vivos, j) {
		return
	}
	d.dedos[j] = true
	s.revisarDedos()
}

// revisarDedos sortea en cuanto están todos los dedos de quienes siguen conectados.
func (s *Sala) revisarDedos() {
	if s.fase != "dedos" || s.desempate.sorteando || s.desempate.elegidos != nil || len(s.desempate.dedos) == 0 {
		return
	}
	for _, j := range s.desempate.vivos {
		if !s.desempate.dedos[j] && j.conexiones > 0 {
			return
		}
	}
	s.sortear()
}

func (s *Sala) sortear() {
	s.desempate.sorteando = true
	s.programar(sorteoDedos, func() {
		d := s.desempate
		azar := slices.Clone(d.vivos)
		rand.Shuffle(len(azar), func(i, j int) { azar[i], azar[j] = azar[j], azar[i] })
		d.sorteando, d.elegidos = false, azar[:d.quedan()]
		// Con una sola persona elegida, gana; con dos, se juegan la muerte súbita.
		s.programar(pausaDedos, func() { s.empezarMuerte(d.elegidos) })
	})
}

// salirDesempate se llama cuando j ya está fuera.
func (s *Sala) salirDesempate(j *Jugador) {
	d := s.desempate
	if s.fase != "dedos" {
		if quedan := slices.DeleteFunc(slices.Clone(d.vivos), func(x *Jugador) bool { return x.fuera }); j == s.actual() || len(quedan) < 2 {
			s.siguienteMuerte()
		}
		return
	}
	if d.elegidos != nil { // al terminar la pausa se descarta a quien se fue
		return
	}
	d.vivos = slices.DeleteFunc(d.vivos, func(x *Jugador) bool { return x.fuera })
	if len(d.vivos) < 2 {
		s.empezarMuerte(d.vivos)
		return
	}
	s.revisarDedos()
}

// ganar suma el punto de oro, que deja a una sola persona en el primer lugar, y corrige el historial.
func (s *Sala) ganar(j *Jugador) {
	j.puntos++
	s.terminar()
	if s.alTerminar == nil || s.guardada.ID == "" {
		return
	}
	p := s.guardada
	p.Jugadores = s.puntajes()
	go s.alTerminar(p)
}
