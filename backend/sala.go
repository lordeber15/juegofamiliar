package main

import (
	"crypto/rand"
	"crypto/subtle"
	"errors"
	"fmt"
	mrand "math/rand/v2"
	"slices"
	"strings"
	"sync"
	"time"
)

const (
	maxJugadores  = 6
	maxSalas      = 500
	puntosAcierto = 10
	maxTiempo     = 120
)

// Variables para que las pruebas puedan acortarlas.
var (
	tiempoTurno     = 30 * time.Second
	pausaBien       = 900 * time.Millisecond
	pausaMal        = 1800 * time.Millisecond // más larga, para que no convenga tocar al azar
	tiempoResultado = 25 * time.Second
	tiempoReto      = 90 * time.Second
	vidaSala        = 2 * time.Hour
)

// errJuego es un error que se le puede mostrar tal cual a quien juega.
type errJuego string

func (e errJuego) Error() string { return string(e) }

var (
	errNoSala  = errors.New("sala no encontrada")
	errNoToken = errors.New("jugador no encontrado")
)

type Jugador struct {
	id          int // también define la ficha y el color
	token       string
	dispositivo []byte
	nombre      string
	nivel       string
	puntos      int
	conexiones  int
	fuera       bool
}

type Sala struct {
	mu        sync.Mutex
	codigo    string
	jugadores []*Jugador
	fase      string // sala, turno, pregunta, reto, resultado, final, dedos
	juego     string
	rondas    int
	ronda     int
	pos       int
	jugadas   int

	mazo        Mazo
	vistas      map[int64]bool
	retosUsados int
	pregunta    *Pregunta
	opciones    []string
	correcta    int
	elegida     int
	reto        Reto
	esReto      bool
	votos       map[int]bool
	gano        bool
	tiempo      time.Duration // lo que dura un turno de trivia
	finTurno    time.Time
	respuestas  []VistaRespuesta
	desempate   *Desempate // nil salvo mientras se desempata
	guardada    Partida    // la última terminada, por si el desempate la corrige

	vence      time.Time
	seq        int
	timer      *time.Timer
	actividad  time.Time
	oyentes    map[chan struct{}]struct{}
	alTerminar func(Partida)
}

func uuid() string {
	b := make([]byte, 16)
	rand.Read(b)
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
}

func limpiarNombre(n string) (string, error) {
	n = strings.Join(strings.Fields(n), " ")
	if n == "" {
		return "", errJuego("Escribe tu nombre.")
	}
	if len([]rune(n)) > 12 {
		return "", errJuego("El nombre puede tener hasta 12 letras.")
	}
	return n, nil
}

// --- con s.mu tomado ---

func (s *Sala) avisar() {
	for c := range s.oyentes {
		select {
		case c <- struct{}{}:
		default: // ya hay un aviso pendiente; al leerlo verá el estado más nuevo
		}
	}
}

func (s *Sala) parar() {
	s.seq++
	s.vence = time.Time{}
	if s.timer != nil {
		s.timer.Stop()
	}
}

func (s *Sala) programar(d time.Duration, f func()) {
	s.parar()
	n := s.seq
	s.vence = time.Now().Add(d)
	s.timer = time.AfterFunc(d, func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		if n != s.seq {
			return
		}
		// Si nadie está mirando, la partida espera en vez de consumirse sola.
		if !slices.ContainsFunc(s.jugadores, func(j *Jugador) bool { return j.conexiones > 0 }) {
			s.programar(max(d, 5*time.Second), f)
			return
		}
		f()
		s.avisar()
	})
}

func (s *Sala) activos() int {
	n := 0
	for _, j := range s.jugadores {
		if !j.fuera {
			n++
		}
	}
	return n
}

// anfitrion es quien creó la sala o, si no está conectado, la primera persona que sí.
func (s *Sala) anfitrion() *Jugador {
	var primero *Jugador
	for _, j := range s.jugadores {
		if j.fuera {
			continue
		}
		if j.conexiones > 0 {
			return j
		}
		if primero == nil {
			primero = j
		}
	}
	return primero
}

func (s *Sala) actual() *Jugador { return s.jugadores[s.pos] }

func (s *Sala) siguienteActivo() *Jugador {
	for i := 1; i <= len(s.jugadores); i++ {
		if j := s.jugadores[(s.pos+i)%len(s.jugadores)]; !j.fuera {
			return j
		}
	}
	return s.actual()
}

func (s *Sala) esUltimo() bool {
	if s.ronda < s.rondas {
		return false
	}
	for _, j := range s.jugadores[s.pos+1:] {
		if !j.fuera {
			return false
		}
	}
	return true
}

func (s *Sala) iniciarTurno() {
	s.fase = "turno"
	s.pregunta, s.votos, s.gano, s.elegida, s.respuestas = nil, nil, false, -1, nil
	// En mezcla alterna por ronda, para que todos jueguen lo mismo y sea parejo.
	s.esReto = s.juego == "retos" || s.juego == "mezcla" && s.ronda%2 == 0
	s.programar(tiempoTurno, s.avanzar)
}

func (s *Sala) avanzar() {
	if s.activos() < 2 {
		s.terminar()
		return
	}
	for {
		s.pos++
		if s.pos >= len(s.jugadores) {
			s.pos = 0
			s.ronda++
		}
		if s.ronda > s.rondas {
			s.pos, s.ronda = len(s.jugadores)-1, s.rondas
			s.terminar()
			return
		}
		if !s.actual().fuera {
			break
		}
	}
	s.iniciarTurno()
}

func (s *Sala) sacarPregunta(nivel string) *Pregunta {
	for vuelta := 0; vuelta < 2; vuelta++ {
		for i := range s.mazo.Preguntas {
			if p := &s.mazo.Preguntas[i]; p.Nivel == nivel && !s.vistas[p.ID] {
				s.vistas[p.ID] = true
				return p
			}
		}
		for _, p := range s.mazo.Preguntas { // se acabaron: se reciclan las de este nivel
			if p.Nivel == nivel {
				delete(s.vistas, p.ID)
			}
		}
	}
	return nil
}

func (s *Sala) listo() error {
	if s.desempate != nil {
		s.desempate.jugo = true
	} else {
		s.jugadas++
	}
	if s.esReto {
		if len(s.mazo.Retos) == 0 {
			return errJuego("No hay retos cargados.")
		}
		r := s.mazo.Retos[s.retosUsados%len(s.mazo.Retos)]
		s.retosUsados++
		var otros []string
		for _, j := range s.jugadores {
			if !j.fuera && j != s.actual() {
				otros = append(otros, j.nombre)
			}
		}
		x := otros[mrand.IntN(len(otros))]
		r.Texto, r.Regla = strings.ReplaceAll(r.Texto, "{x}", x), strings.ReplaceAll(r.Regla, "{x}", x)
		s.reto, s.votos, s.fase = r, map[int]bool{}, "reto"
		s.programar(tiempoReto, s.resolverReto)
		return nil
	}
	s.finTurno = time.Now().Add(s.tiempoTrivia())
	return s.siguientePregunta()
}

func (s *Sala) tiempoTrivia() time.Duration {
	if s.desempate != nil {
		return tiempoMuerte
	}
	return s.tiempo
}

func (s *Sala) siguientePregunta() error {
	p := s.sacarPregunta(s.actual().nivel)
	if p == nil {
		return errJuego("No hay preguntas cargadas para este nivel.")
	}
	s.pregunta = p
	s.opciones = append([]string{p.Correcta}, p.Incorrectas...)
	mrand.Shuffle(len(s.opciones), func(i, j int) { s.opciones[i], s.opciones[j] = s.opciones[j], s.opciones[i] })
	s.correcta = slices.Index(s.opciones, p.Correcta)
	s.fase, s.elegida = "pregunta", -1
	s.programar(time.Until(s.finTurno), s.cerrarTrivia)
	return nil
}

func (s *Sala) resolverPregunta(i int) {
	if s.desempate != nil {
		s.responderMuerte(i)
		return
	}
	bien := i == s.correcta
	pausa := pausaMal
	if bien {
		s.actual().puntos += puntosAcierto
		pausa = pausaBien
	}
	s.elegida = i
	s.respuestas = append(s.respuestas, VistaRespuesta{s.pregunta.Texto, s.pregunta.Correcta, bien})
	s.programar(min(pausa, time.Until(s.finTurno)), func() {
		if !time.Now().Before(s.finTurno) || s.siguientePregunta() != nil {
			s.cerrarTrivia()
		}
	})
}

func (s *Sala) cerrarTrivia() {
	if s.desempate != nil {
		s.fallarMuerte()
		return
	}
	s.fase = "resultado"
	s.programar(tiempoResultado, s.avanzar)
}

func (s *Sala) resultado(gano bool) {
	s.gano = gano
	if gano {
		s.actual().puntos += puntosAcierto
	}
	s.fase = "resultado"
	s.programar(tiempoResultado, s.avanzar)
}

// electores cuenta los votos ya emitidos y cuántos se esperan en total.
func (s *Sala) electores() (emitidos, total int) {
	for _, j := range s.jugadores {
		if j == s.actual() {
			continue
		}
		if _, voto := s.votos[j.id]; voto {
			emitidos++
			total++
		} else if !j.fuera && j.conexiones > 0 {
			total++
		}
	}
	return
}

func (s *Sala) revisarVotos() {
	if s.fase != "reto" {
		return
	}
	if e, t := s.electores(); e > 0 && e == t {
		s.resolverReto()
	}
}

func (s *Sala) resolverReto() {
	si := 0
	for _, v := range s.votos {
		if v {
			si++
		}
	}
	s.resultado(si > 0 && si*2 >= len(s.votos))
}

func (s *Sala) puntajes() []Puntaje {
	var r []Puntaje
	for _, j := range s.jugadores {
		r = append(r, Puntaje{j.nombre, j.puntos})
	}
	return r
}

func (s *Sala) terminar() {
	s.parar()
	s.fase, s.desempate = "final", nil
	if s.jugadas == 0 || s.alTerminar == nil {
		return
	}
	p := Partida{ID: uuid(), Modo: "sala", Juego: s.juego, Rondas: s.rondas, Jugada: time.Now()}
	p.Jugadores = s.puntajes()
	for _, j := range s.jugadores {
		p.dispositivos = append(p.dispositivos, j.dispositivo)
	}
	s.jugadas, s.guardada = 0, p
	go s.alTerminar(p)
}

func (s *Sala) buscar(token string) *Jugador {
	for _, j := range s.jugadores {
		if !j.fuera && subtle.ConstantTimeCompare([]byte(j.token), []byte(token)) == 1 {
			return j
		}
	}
	return nil
}

// --- operaciones públicas ---

func (s *Sala) entrar(nombre, nivel string, dispositivo []byte) (string, error) {
	nombre, err := limpiarNombre(nombre)
	if err != nil {
		return "", err
	}
	if nivel != "Peque" {
		nivel = "Grande"
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.fase != "sala" {
		return "", errJuego("La partida ya empezó. Espera a que termine para entrar.")
	}
	if len(s.jugadores) >= maxJugadores {
		return "", errJuego("La sala está llena: caben 6 jugadores.")
	}
	usados := map[int]bool{}
	for _, j := range s.jugadores {
		if strings.EqualFold(j.nombre, nombre) {
			return "", errJuego("Ya hay alguien con ese nombre. Prueba con otro.")
		}
		usados[j.id] = true
	}
	id := 0
	for usados[id] {
		id++
	}
	j := &Jugador{id: id, token: rand.Text(), dispositivo: dispositivo, nombre: nombre, nivel: nivel}
	s.jugadores = append(s.jugadores, j)
	s.actividad = time.Now()
	s.avisar()
	return j.token, nil
}

type Accion struct {
	Tipo   string `json:"tipo"`
	Juego  string `json:"juego"`
	Rondas int    `json:"rondas"`
	Tiempo int    `json:"tiempo"`
	Opcion int    `json:"opcion"`
	Si     bool   `json:"si"`
	Nivel  string `json:"nivel"`
}

// actuar aplica una acción. Las repetidas o tardías (doble toque, red lenta) se ignoran.
func (s *Sala) actuar(token string, a Accion, traerMazo func() (Mazo, error)) error {
	var mazo Mazo
	if a.Tipo == "empezar" {
		s.mu.Lock()
		j := s.buscar(token)
		permitido := j != nil && j == s.anfitrion()
		s.mu.Unlock()
		if j == nil {
			return errNoToken
		}
		if !permitido {
			return errJuego("Solo quien creó la sala puede empezar.")
		}
		var err error
		if mazo, err = traerMazo(); err != nil { // sin el candado: consulta la base
			return err
		}
		mazo.barajar()
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	yo := s.buscar(token)
	if yo == nil {
		return errNoToken
	}
	s.actividad = time.Now()
	defer s.avisar()
	jugando := s.fase != "sala" && s.fase != "final"
	esMiTurno := jugando && yo == s.actual()

	switch a.Tipo {
	case "nivel":
		if s.fase == "sala" && (a.Nivel == "Peque" || a.Nivel == "Grande") {
			yo.nivel = a.Nivel
		}
	case "empezar":
		if s.fase != "sala" {
			return nil
		}
		if len(s.jugadores) < 2 {
			return errJuego("Hacen falta al menos dos jugadores.")
		}
		if a.Juego != "trivia" && a.Juego != "retos" && a.Juego != "mezcla" || a.Rondas < 1 || a.Rondas > 8 || a.Tiempo < 10 || a.Tiempo > maxTiempo {
			return errJuego("Elige un juego y el número de rondas.")
		}
		s.juego, s.rondas, s.ronda, s.pos, s.jugadas = a.Juego, a.Rondas, 1, 0, 0
		s.guardada = Partida{}
		s.mazo, s.retosUsados, s.tiempo = mazo, 0, time.Duration(a.Tiempo)*time.Second
		s.iniciarTurno()
	case "listo":
		if esMiTurno && s.fase == "turno" {
			return s.listo()
		}
	case "responder":
		if esMiTurno && s.fase == "pregunta" && s.elegida < 0 && a.Opcion >= 0 && a.Opcion < len(s.opciones) {
			s.resolverPregunta(a.Opcion)
		}
	case "votar":
		if s.fase == "reto" && !esMiTurno {
			s.votos[yo.id] = a.Si
			s.revisarVotos()
		}
	case "siguiente":
		if esMiTurno && s.fase == "resultado" {
			s.avanzar()
		}
	case "terminar":
		if jugando && yo == s.anfitrion() {
			s.terminar()
		}
	case "desempatar":
		if s.fase == "final" && yo == s.anfitrion() {
			return s.desempatar(a.Juego)
		}
	case "dedo":
		if s.fase == "dedos" {
			s.ponerDedo(yo)
		}
	case "revancha":
		if s.fase == "final" && yo == s.anfitrion() {
			s.jugadores = slices.DeleteFunc(s.jugadores, func(j *Jugador) bool { return j.fuera })
			for _, j := range s.jugadores {
				j.puntos = 0
			}
			s.fase = "sala"
		}
	case "salir":
		if s.fase == "sala" {
			s.jugadores = slices.DeleteFunc(s.jugadores, func(j *Jugador) bool { return j == yo })
			return nil
		}
		yo.fuera = true
		if s.desempate != nil {
			s.salirDesempate(yo)
		} else if jugando && s.activos() < 2 {
			s.terminar()
		} else if esMiTurno {
			s.avanzar()
		} else {
			s.revisarVotos()
		}
	default:
		return errJuego("Acción desconocida.")
	}
	return nil
}

// --- lo que ve cada teléfono ---

type VistaJugador struct {
	ID        int    `json:"id"`
	Nombre    string `json:"nombre"`
	Nivel     string `json:"nivel"`
	Puntos    int    `json:"puntos"`
	Conectado bool   `json:"conectado"`
}

type VistaPregunta struct {
	Categoria string   `json:"categoria"`
	Texto     string   `json:"texto"`
	Opciones  []string `json:"opciones"`
	Correcta  int      `json:"correcta"` // -1 hasta que se responde
}

type VistaRespuesta struct {
	Texto    string `json:"texto"`
	Correcta string `json:"correcta"`
	Bien     bool   `json:"bien"`
}

type VistaReto struct {
	Texto    string `json:"texto"`
	Regla    string `json:"regla"`
	Emitidos int    `json:"emitidos"`
	Total    int    `json:"total"`
	MiVoto   *bool  `json:"miVoto"`
}

type Vista struct {
	Codigo     string           `json:"codigo"`
	Fase       string           `json:"fase"`
	Yo         int              `json:"yo"`
	Anfitrion  int              `json:"anfitrion"`
	Jugadores  []VistaJugador   `json:"jugadores"`
	Rondas     int              `json:"rondas"`
	Ronda      int              `json:"ronda"`
	Turno      int              `json:"turno"`
	Siguiente  int              `json:"siguiente"`
	Ultimo     bool             `json:"ultimo"`
	Restante   int64            `json:"restante"` // milisegundos; relativo para no depender del reloj del teléfono
	Pregunta   *VistaPregunta   `json:"pregunta,omitempty"`
	Respuestas []VistaRespuesta `json:"respuestas"`
	Trivia     bool             `json:"trivia"`
	Tiempo     int              `json:"tiempo"` // segundos por turno de trivia
	Elegida    int              `json:"elegida"`
	Reto       *VistaReto       `json:"reto,omitempty"`
	Gano       bool             `json:"gano"`
	Empatados  []int            `json:"empatados"` // en la final: quienes pueden desempatar
	Desempate  *VistaDesempate  `json:"desempate,omitempty"`
}

func (s *Sala) vista(yo *Jugador) Vista {
	v := Vista{Codigo: s.codigo, Fase: s.fase, Yo: yo.id, Rondas: s.rondas, Ronda: s.ronda, Elegida: s.elegida, Gano: s.gano}
	if a := s.anfitrion(); a != nil {
		v.Anfitrion = a.id
	}
	for _, j := range s.jugadores {
		v.Jugadores = append(v.Jugadores, VistaJugador{j.id, j.nombre, j.nivel, j.puntos, j.conexiones > 0 && !j.fuera})
	}
	if s.fase == "final" {
		v.Empatados = ids(s.empatados())
	}
	if s.fase == "sala" || s.fase == "final" {
		return v
	}
	v.Turno, v.Siguiente, v.Ultimo = s.actual().id, s.siguienteActivo().id, s.esUltimo()
	if s.desempate != nil {
		v.Desempate, v.Ultimo = s.desempate.vista(), true
	}
	if !s.vence.IsZero() {
		v.Restante = max(0, time.Until(s.vence).Milliseconds())
	}
	v.Trivia, v.Tiempo = !s.esReto, int(s.tiempoTrivia().Seconds())
	if s.fase == "turno" || s.fase == "dedos" {
		return v
	}
	if s.esReto {
		r := &VistaReto{Texto: s.reto.Texto, Regla: s.reto.Regla}
		r.Emitidos, r.Total = s.electores()
		if m, ok := s.votos[yo.id]; ok {
			r.MiVoto = &m
		}
		v.Reto = r
	} else if s.pregunta != nil {
		p := &VistaPregunta{Categoria: s.pregunta.Categoria, Texto: s.pregunta.Texto, Opciones: s.opciones, Correcta: -1}
		if s.elegida >= 0 { // la respuesta no viaja antes: nadie puede mirarla en la red
			p.Correcta = s.correcta
		}
		v.Pregunta, v.Respuestas = p, append([]VistaRespuesta{}, s.respuestas...)
		if s.fase == "pregunta" {
			v.Restante = max(0, time.Until(s.finTurno).Milliseconds())
		}
	}
	return v
}

func (s *Sala) conectar(token string) (*Jugador, chan struct{}) {
	s.mu.Lock()
	defer s.mu.Unlock()
	j := s.buscar(token)
	if j == nil {
		return nil, nil
	}
	j.conexiones++
	c := make(chan struct{}, 1)
	s.oyentes[c] = struct{}{}
	s.actividad = time.Now()
	s.avisar()
	return j, c
}

func (s *Sala) desconectar(j *Jugador, c chan struct{}) {
	s.mu.Lock()
	defer s.mu.Unlock()
	j.conexiones--
	delete(s.oyentes, c)
	s.revisarVotos()
	s.revisarDedos()
	s.avisar()
}

// --- todas las salas ---

type Salas struct {
	mu         sync.Mutex
	por        map[string]*Sala
	alTerminar func(Partida)
}

func nuevasSalas(alTerminar func(Partida)) *Salas {
	return &Salas{por: map[string]*Sala{}, alTerminar: alTerminar}
}

func (t *Salas) crear() (*Sala, error) {
	const letras = "ABCDEFGHJKLMNPRSTUVXYZ" // sin I, O ni Q, que se confunden
	t.mu.Lock()
	defer t.mu.Unlock()
	if len(t.por) >= maxSalas {
		return nil, errJuego("Hay demasiadas salas abiertas. Prueba en un rato.")
	}
	for {
		b := make([]byte, 4)
		for i := range b {
			b[i] = letras[mrand.IntN(len(letras))]
		}
		if _, existe := t.por[string(b)]; existe {
			continue
		}
		s := &Sala{codigo: string(b), fase: "sala", elegida: -1, vistas: map[int64]bool{}, actividad: time.Now(),
			oyentes: map[chan struct{}]struct{}{}, alTerminar: t.alTerminar}
		t.por[s.codigo] = s
		return s, nil
	}
}

func (t *Salas) buscar(codigo string) (*Sala, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if s := t.por[strings.ToUpper(strings.TrimSpace(codigo))]; s != nil {
		return s, nil
	}
	return nil, errNoSala
}

func (t *Salas) limpiar() {
	t.mu.Lock()
	defer t.mu.Unlock()
	for c, s := range t.por {
		s.mu.Lock()
		if len(s.oyentes) == 0 && (len(s.jugadores) == 0 || time.Since(s.actividad) > vidaSala) {
			s.parar()
			delete(t.por, c)
		}
		s.mu.Unlock()
	}
}
