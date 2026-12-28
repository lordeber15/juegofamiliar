package main

import (
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"net"
	"net/url"
	"os"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed esquema.sql
var esquema string

//go:embed semilla.json
var semilla []byte

//go:embed semilla2.json
var semilla2 []byte

//go:embed semilla3.json
var semilla3 []byte

type Pregunta struct {
	ID          int64    `json:"id"`
	Nivel       string   `json:"nivel"`
	Categoria   string   `json:"categoria"`
	Texto       string   `json:"texto"`
	Correcta    string   `json:"correcta"`
	Incorrectas []string `json:"incorrectas"`
	Dato        string   `json:"dato"`
}

type Reto struct {
	ID    int64  `json:"id"`
	Texto string `json:"texto"`
	Regla string `json:"regla"`
}

type Mazo struct {
	Preguntas []Pregunta `json:"preguntas"`
	Retos     []Reto     `json:"retos"`
}

type Puntaje struct {
	Nombre string `json:"nombre"`
	Puntos int    `json:"puntos"`
}

type Partida struct {
	ID        string    `json:"id"`
	Modo      string    `json:"modo"`
	Juego     string    `json:"juego"`
	Rondas    int       `json:"rondas"`
	Jugada    time.Time `json:"jugada"`
	Jugadores []Puntaje `json:"jugadores"`

	dispositivos [][]byte
}

type Almacen struct{ pool *pgxpool.Pool }

func entorno(clave, defecto string) string {
	if v := os.Getenv(clave); v != "" {
		return v
	}
	return defecto
}

func abrirAlmacen(ctx context.Context) (*Almacen, error) {
	dir := url.URL{
		Scheme:   "postgres",
		User:     url.UserPassword(os.Getenv("BD_USER"), os.Getenv("BD_PASSWORD")),
		Host:     net.JoinHostPort(entorno("BD_HOST", "postgres_db"), entorno("BD_PORT", "5432")),
		Path:     "/" + os.Getenv("BD_NAME"),
		RawQuery: "sslmode=" + url.QueryEscape(entorno("BD_SSLMODE", "disable")),
	}
	cfg, err := pgxpool.ParseConfig(dir.String())
	if err != nil {
		return nil, fmt.Errorf("los datos de conexión BD_* no son válidos")
	}
	cfg.MaxConns = 5
	cfg.MaxConnIdleTime = 5 * time.Minute
	cfg.ConnConfig.ConnectTimeout = 5 * time.Second
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, err
	}
	a := &Almacen{pool}
	if err := a.preparar(ctx); err != nil {
		pool.Close()
		return nil, err
	}
	return a, nil
}

// preparar crea las tablas y carga los lotes de preguntas que falten.
func (a *Almacen) preparar(ctx context.Context) error {
	if _, err := a.pool.Exec(ctx, esquema); err != nil {
		return err
	}
	return pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		// Bases creadas antes de que existieran los lotes: el inicial ya está dentro.
		if _, err := tx.Exec(ctx, `INSERT INTO trivia.lotes SELECT 'inicial' WHERE EXISTS (SELECT FROM trivia.preguntas) ON CONFLICT DO NOTHING`); err != nil {
			return err
		}
		for _, l := range []struct {
			id    string
			datos []byte
		}{{"inicial", semilla}, {"200-mas", semilla2}, {"retos-mas", semilla3}} {
			if err := cargarLote(ctx, tx, l.id, l.datos); err != nil {
				return fmt.Errorf("lote %s: %w", l.id, err)
			}
		}
		return nil
	})
}

func cargarLote(ctx context.Context, tx pgx.Tx, id string, datos []byte) error {
	res, err := tx.Exec(ctx, `INSERT INTO trivia.lotes VALUES ($1) ON CONFLICT DO NOTHING`, id)
	if err != nil || res.RowsAffected() == 0 {
		return err
	}
	var s struct{ Preguntas, Retos [][]string }
	if err := json.Unmarshal(datos, &s); err != nil {
		return err
	}
	var b pgx.Batch
	for _, p := range s.Preguntas {
		b.Queue(`INSERT INTO trivia.preguntas (nivel, categoria, texto, correcta, incorrectas, dato) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
			p[0], p[1], p[2], p[3], p[4:7], p[7])
	}
	for _, r := range s.Retos {
		b.Queue(`INSERT INTO trivia.retos (texto, regla) VALUES ($1,$2) ON CONFLICT DO NOTHING`, r[0], r[1])
	}
	return tx.SendBatch(ctx, &b).Close()
}

func (a *Almacen) mazo(ctx context.Context) (Mazo, error) {
	var m Mazo
	filas, err := a.pool.Query(ctx, `SELECT id, nivel, categoria, texto, correcta, incorrectas, dato FROM trivia.preguntas ORDER BY id`)
	if err != nil {
		return m, err
	}
	if m.Preguntas, err = pgx.CollectRows(filas, pgx.RowToStructByPos[Pregunta]); err != nil {
		return m, err
	}
	filas, err = a.pool.Query(ctx, `SELECT id, texto, regla FROM trivia.retos ORDER BY id`)
	if err != nil {
		return m, err
	}
	m.Retos, err = pgx.CollectRows(filas, pgx.RowToStructByPos[Reto])
	return m, err
}

func (m Mazo) barajar() {
	rand.Shuffle(len(m.Preguntas), func(i, j int) { m.Preguntas[i], m.Preguntas[j] = m.Preguntas[j], m.Preguntas[i] })
	rand.Shuffle(len(m.Retos), func(i, j int) { m.Retos[i], m.Retos[j] = m.Retos[j], m.Retos[i] })
}

// Solo se guarda la huella del identificador del teléfono, no el identificador.
func huella(dispositivo string) []byte {
	h := sha256.Sum256([]byte(dispositivo))
	return h[:]
}

// guardar es idempotente: reenviar la misma partida no la duplica. Tras un desempate llega otra vez
// con el punto de oro: solo pueden subir los puntos, y solo desde un teléfono que ya estaba en ella.
func (a *Almacen) guardar(ctx context.Context, p Partida) error {
	return pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		res, err := tx.Exec(ctx, `INSERT INTO trivia.partidas (id, modo, juego, rondas, jugada) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
			p.ID, p.Modo, p.Juego, p.Rondas, p.Jugada)
		if err != nil {
			return err
		}
		if res.RowsAffected() == 0 {
			for i, j := range p.Jugadores {
				if _, err := tx.Exec(ctx, `
					UPDATE trivia.partida_jugadores SET puntos = $4
					WHERE partida_id = $1 AND orden = $2 AND nombre = $3 AND puntos < $4
					  AND EXISTS (SELECT FROM trivia.partida_dispositivos WHERE partida_id = $1 AND dispositivo = ANY($5))`,
					p.ID, i, j.Nombre, j.Puntos, p.dispositivos); err != nil {
					return err
				}
			}
			return nil
		}
		for i, j := range p.Jugadores {
			if _, err := tx.Exec(ctx, `INSERT INTO trivia.partida_jugadores VALUES ($1,$2,$3,$4)`, p.ID, i, j.Nombre, j.Puntos); err != nil {
				return err
			}
		}
		for _, d := range p.dispositivos {
			if _, err := tx.Exec(ctx, `INSERT INTO trivia.partida_dispositivos VALUES ($1,$2) ON CONFLICT DO NOTHING`, d, p.ID); err != nil {
				return err
			}
		}
		return nil
	})
}

func (a *Almacen) historial(ctx context.Context, dispositivo string) ([]Partida, error) {
	filas, err := a.pool.Query(ctx, `
		SELECT p.id::text, p.modo, p.juego, p.rondas, p.jugada,
		       json_agg(json_build_object('nombre', j.nombre, 'puntos', j.puntos) ORDER BY j.puntos DESC, j.orden)
		FROM trivia.partida_dispositivos d
		JOIN trivia.partidas p ON p.id = d.partida_id
		JOIN trivia.partida_jugadores j ON j.partida_id = p.id
		WHERE d.dispositivo = $1
		GROUP BY p.id ORDER BY p.jugada DESC LIMIT 30`, huella(dispositivo))
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(filas, func(f pgx.CollectableRow) (Partida, error) {
		var p Partida
		err := f.Scan(&p.ID, &p.Modo, &p.Juego, &p.Rondas, &p.Jugada, &p.Jugadores)
		return p, err
	})
}
