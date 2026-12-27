package main

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func mazoPrueba() (Mazo, error) {
	var s struct{ Preguntas, Retos [][]string }
	if err := json.Unmarshal(semilla, &s); err != nil {
		return Mazo{}, err
	}
	var m Mazo
	for i, p := range s.Preguntas {
		m.Preguntas = append(m.Preguntas, Pregunta{int64(i + 1), p[0], p[1], p[2], p[3], p[4:7], p[7]})
	}
	for i, r := range s.Retos {
		m.Retos = append(m.Retos, Reto{int64(i + 1), r[0], r[1]})
	}
	return m, nil
}

type mesa struct {
	t       *testing.T
	s       *Sala
	tokens  map[int]string
	guardar chan Partida
}

func armar(t *testing.T, nombres ...string) *mesa {
	m := &mesa{t: t, tokens: map[int]string{}, guardar: make(chan Partida, 1)}
	s, err := nuevasSalas(func(p Partida) { m.guardar <- p }).crear()
	if err != nil {
		t.Fatal(err)
	}
	m.s = s
	for i, n := range nombres {
		tok, err := s.entrar(n, "Grande", []byte(n))
		if err != nil {
			t.Fatal(err)
		}
		m.tokens[i] = tok
		s.conectar(tok)
	}
	return m
}

func (m *mesa) hacer(id int, a Accion) {
	m.t.Helper()
	if err := m.s.actuar(m.tokens[id], a, mazoPrueba); err != nil {
		m.t.Fatalf("%s: %v", a.Tipo, err)
	}
}

func (m *mesa) ver(id int) Vista {
	m.s.mu.Lock()
	defer m.s.mu.Unlock()
	return m.s.vista(m.s.buscar(m.tokens[id]))
}

func (m *mesa) hasta(f func(Vista) bool) {
	m.t.Helper()
	for range 400 {
		if f(m.ver(0)) {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	m.t.Fatal("no llegó al estado esperado")
}

func TestPartidaCompleta(t *testing.T) {
	pausaBien, pausaMal = 10*time.Millisecond, 20*time.Millisecond
	for _, juego := range []string{"trivia", "retos", "mezcla"} {
		m := armar(t, "Rosa", "Mateo", "Lucía")
		m.hacer(0, Accion{Tipo: "empezar", Juego: juego, Rondas: 3, Tiempo: 40})
		esperado := map[int]int{}
		vistos := map[string]int{}
		for range 9 {
			v := m.ver(0)
			yo := v.Turno
			m.hacer((yo+1)%3, Accion{Tipo: "listo"}) // no es su turno: se ignora
			if m.ver(0).Fase != "turno" {
				t.Fatal("empezó el turno de otra persona")
			}
			m.hacer(yo, Accion{Tipo: "listo"})
			v = m.ver(yo)
			vistos[v.Fase]++
			if v.Fase == "pregunta" {
				if v.Pregunta.Correcta != -1 || v.Restante < 39000 {
					t.Fatal("la respuesta viaja antes de tiempo")
				}
				for i := range 4 { // tres bien y una mal en el mismo turno
					m.hasta(func(v Vista) bool { return v.Pregunta.Correcta == -1 && len(v.Respuestas) == i })
					o := m.s.correcta
					if i == 3 {
						o = (o + 1) % 4
					}
					m.hacer(yo, Accion{Tipo: "responder", Opcion: o})
					m.hacer(yo, Accion{Tipo: "responder", Opcion: o}) // doble toque
				}
				esperado[yo] += 30
				m.s.mu.Lock()
				m.s.finTurno = time.Now() // se acaba el tiempo
				m.s.mu.Unlock()
				m.hasta(func(v Vista) bool { return v.Fase == "resultado" })
				if v = m.ver(yo); len(v.Respuestas) != 4 || v.Respuestas[3].Bien {
					t.Fatalf("respuestas: %+v", v.Respuestas)
				}
			} else {
				if strings.Contains(v.Reto.Texto+v.Reto.Regla, "{x}") {
					t.Fatal("falta el nombre en el reto")
				}
				m.hacer(yo, Accion{Tipo: "votar", Si: true}) // no vota por sí
				m.hacer((yo+1)%3, Accion{Tipo: "votar", Si: true})
				if m.ver(yo).Fase != "reto" {
					t.Fatal("no esperó todos los votos")
				}
				m.hacer((yo+2)%3, Accion{Tipo: "votar", Si: false}) // empate: vale
				esperado[yo] += 10
				if !m.ver(yo).Gano {
					t.Fatal("el empate debe valer")
				}
			}
			if v = m.ver(yo); v.Fase != "resultado" {
				t.Fatalf("resultado inesperado: %+v", v)
			}
			m.hacer(yo, Accion{Tipo: "siguiente"})
		}
		v := m.ver(0)
		if v.Fase != "final" {
			t.Fatalf("no terminó: %s", v.Fase)
		}
		if juego == "mezcla" && (vistos["pregunta"] == 0 || vistos["reto"] == 0) {
			t.Fatal("mezcla no alterna")
		}
		p := <-m.guardar
		for i, j := range p.Jugadores {
			if j.Puntos != esperado[i] || j.Puntos != p.Jugadores[0].Puntos {
				t.Fatalf("puntos: %+v", p.Jugadores)
			}
		}
		m.hacer(0, Accion{Tipo: "revancha"})
		if v := m.ver(1); v.Fase != "sala" || v.Jugadores[0].Puntos != 0 {
			t.Fatal("la revancha no reinicia")
		}
	}
}

func TestTiempoYSalidas(t *testing.T) {
	tiempoTurno, tiempoResultado = 30*time.Millisecond, 30*time.Millisecond
	defer func() {
		tiempoTurno, tiempoResultado = 30*time.Second, 25*time.Second
	}()
	m := armar(t, "Rosa", "Mateo", "Lucía")
	m.hacer(0, Accion{Tipo: "empezar", Juego: "trivia", Rondas: 1, Tiempo: 40})
	m.s.mu.Lock()
	m.s.tiempo = 30 * time.Millisecond
	m.s.mu.Unlock()
	m.hacer(0, Accion{Tipo: "listo"})
	p := <-m.guardar // nadie más toca nada: los turnos se saltan solos
	if m.ver(0).Fase != "final" || p.Jugadores[0].Puntos != 0 {
		t.Fatal("el tiempo no hizo avanzar la partida")
	}

	tiempoTurno = time.Minute
	m = armar(t, "Rosa", "Mateo", "Lucía")
	m.hacer(0, Accion{Tipo: "empezar", Juego: "trivia", Rondas: 3, Tiempo: 40})
	m.hacer(0, Accion{Tipo: "salir"})
	if v := m.ver(1); v.Turno != 1 || v.Anfitrion != 1 {
		t.Fatalf("al salir no pasó el turno: %+v", v)
	}
	m.hacer(1, Accion{Tipo: "salir"})
	if m.ver(2).Fase != "final" {
		t.Fatal("con una sola persona debe terminar")
	}
}

func TestEntrar(t *testing.T) {
	m := armar(t, "Rosa")
	for _, n := range []string{"rosa", "  ", "NombreDemasiadoLargo"} {
		if _, err := m.s.entrar(n, "Peque", nil); err == nil {
			t.Fatalf("aceptó %q", n)
		}
	}
	if err := m.s.actuar(m.tokens[0], Accion{Tipo: "empezar", Juego: "trivia", Rondas: 3, Tiempo: 40}, mazoPrueba); err == nil {
		t.Fatal("empezó con una sola persona")
	}
	if err := m.s.actuar("otro", Accion{Tipo: "salir"}, mazoPrueba); err != errNoToken {
		t.Fatal("aceptó un token ajeno")
	}
}
