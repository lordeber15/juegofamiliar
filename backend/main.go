package main

import (
	"compress/gzip"
	"context"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io/fs"
	"log"
	"mime"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path"
	"regexp"
	"strings"
	"sync"
	"syscall"
	"time"
)

//go:embed all:web
var web embed.FS

type Servidor struct {
	bd     *Almacen
	salas  *Salas
	limite *Limite
}

func responder(w http.ResponseWriter, codigo int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(codigo)
	json.NewEncoder(w).Encode(v)
}

func fallar(w http.ResponseWriter, err error) {
	var ej errJuego
	msj := func(c int, t string) { responder(w, c, map[string]string{"error": t}) }
	switch {
	case errors.As(err, &ej):
		msj(http.StatusConflict, ej.Error())
	case errors.Is(err, errNoSala):
		msj(http.StatusNotFound, "No encontramos esa sala. Revisa el código.")
	case errors.Is(err, errNoToken):
		msj(http.StatusUnauthorized, "Ya no estás en esta sala. Entra otra vez.")
	default:
		log.Printf("error: %v", err)
		msj(http.StatusInternalServerError, "Algo falló en el servidor. Prueba otra vez.")
	}
}

func leer(w http.ResponseWriter, r *http.Request, v any) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10)).Decode(v); err != nil {
		responder(w, http.StatusBadRequest, map[string]string{"error": "La solicitud no es válida."})
		return false
	}
	return true
}

func dispositivoValido(d string) bool { return len(d) >= 16 && len(d) <= 64 }

type entrada struct {
	Nombre      string `json:"nombre"`
	Nivel       string `json:"nivel"`
	Dispositivo string `json:"dispositivo"`
}

func (s *Servidor) crearSala(w http.ResponseWriter, r *http.Request) {
	var e entrada
	if !leer(w, r, &e) {
		return
	}
	if _, err := limpiarNombre(e.Nombre); err != nil {
		fallar(w, err)
		return
	}
	sala, err := s.salas.crear()
	if err != nil {
		fallar(w, err)
		return
	}
	s.meter(w, sala, e)
}

func (s *Servidor) entrarSala(w http.ResponseWriter, r *http.Request) {
	var e entrada
	if !leer(w, r, &e) {
		return
	}
	sala, err := s.salas.buscar(r.PathValue("codigo"))
	if err != nil {
		fallar(w, err)
		return
	}
	s.meter(w, sala, e)
}

func (s *Servidor) meter(w http.ResponseWriter, sala *Sala, e entrada) {
	if !dispositivoValido(e.Dispositivo) {
		responder(w, http.StatusBadRequest, map[string]string{"error": "Falta el identificador del teléfono."})
		return
	}
	token, err := sala.entrar(e.Nombre, e.Nivel, huella(e.Dispositivo))
	if err != nil {
		fallar(w, err)
		return
	}
	responder(w, http.StatusOK, map[string]string{"codigo": sala.codigo, "token": token})
}

func (s *Servidor) accion(w http.ResponseWriter, r *http.Request) {
	var a Accion
	if !leer(w, r, &a) {
		return
	}
	sala, err := s.salas.buscar(r.PathValue("codigo"))
	if err == nil {
		token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		err = sala.actuar(token, a, func() (Mazo, error) { return s.bd.mazo(r.Context()) })
	}
	if err != nil {
		fallar(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// eventos mantiene una sola conexión por teléfono y solo escribe cuando algo cambia.
func (s *Servidor) eventos(w http.ResponseWriter, r *http.Request) {
	sala, err := s.salas.buscar(r.PathValue("codigo"))
	if err != nil {
		fallar(w, err)
		return
	}
	yo, avisos := sala.conectar(r.URL.Query().Get("token"))
	if yo == nil {
		fallar(w, errNoToken)
		return
	}
	defer sala.desconectar(yo, avisos)

	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Accel-Buffering", "no")
	rc := http.NewResponseController(w)
	escribir := func(b []byte) bool {
		rc.SetWriteDeadline(time.Now().Add(10 * time.Second))
		if _, err := w.Write(b); err != nil {
			return false
		}
		return rc.Flush() == nil
	}
	latido := time.NewTicker(45 * time.Second)
	defer latido.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-latido.C:
			if !escribir([]byte(":\n\n")) {
				return
			}
		case <-avisos:
			sala.mu.Lock()
			salio := sala.buscar(yo.token) == nil
			var b []byte
			if !salio {
				b, _ = json.Marshal(sala.vista(yo))
			}
			sala.mu.Unlock()
			if salio || !escribir([]byte("data: "+string(b)+"\n\n")) {
				return
			}
		}
	}
}

func (s *Servidor) mazo(w http.ResponseWriter, r *http.Request) {
	m, err := s.bd.mazo(r.Context())
	if err != nil {
		fallar(w, err)
		return
	}
	b, _ := json.Marshal(m)
	suma := sha256.Sum256(b)
	etag := `"` + hex.EncodeToString(suma[:8]) + `"`
	w.Header().Set("ETag", etag)
	w.Header().Set("Cache-Control", "no-cache")
	if r.Header.Get("If-None-Match") == etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Vary", "Accept-Encoding")
	if strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
		w.Header().Set("Content-Encoding", "gzip")
		z := gzip.NewWriter(w)
		defer z.Close()
		z.Write(b)
		return
	}
	w.Write(b)
}

var esUUID = regexp.MustCompile(`^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`)

func (s *Servidor) guardarPartida(w http.ResponseWriter, r *http.Request) {
	var p Partida
	d := r.Header.Get("X-Dispositivo")
	if !leer(w, r, &p) {
		return
	}
	ok := dispositivoValido(d) && esUUID.MatchString(p.ID) && p.Rondas >= 1 && p.Rondas <= 8 &&
		len(p.Jugadores) >= 2 && len(p.Jugadores) <= maxJugadores &&
		(p.Juego == "trivia" || p.Juego == "retos" || p.Juego == "mezcla")
	for i := range p.Jugadores {
		n, err := limpiarNombre(p.Jugadores[i].Nombre)
		pts := p.Jugadores[i].Puntos
		ok = ok && err == nil && pts >= 0 && pts <= 8*maxTiempo*puntosAcierto // más de una respuesta por segundo no es posible
		p.Jugadores[i].Nombre = n
	}
	if !ok {
		responder(w, http.StatusBadRequest, map[string]string{"error": "La partida no es válida."})
		return
	}
	// Puede llegar tarde si se jugó sin conexión, pero nunca del futuro.
	if ahora := time.Now(); p.Jugada.IsZero() || p.Jugada.After(ahora) {
		p.Jugada = ahora
	}
	p.Modo, p.dispositivos = "local", [][]byte{huella(d)}
	if err := s.bd.guardar(r.Context(), p); err != nil {
		fallar(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Servidor) historial(w http.ResponseWriter, r *http.Request) {
	d := r.Header.Get("X-Dispositivo")
	if !dispositivoValido(d) {
		responder(w, http.StatusOK, []Partida{})
		return
	}
	ps, err := s.bd.historial(r.Context(), d)
	if err != nil {
		fallar(w, err)
		return
	}
	if ps == nil {
		ps = []Partida{}
	}
	responder(w, http.StatusOK, ps)
}

// Limite frena a quien intente adivinar códigos o llenar la base.
type Limite struct {
	mu     sync.Mutex
	cuenta map[string]int
	desde  time.Time
}

func (l *Limite) permitir(ip string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if time.Since(l.desde) > time.Minute {
		l.cuenta, l.desde = map[string]int{}, time.Now()
	}
	l.cuenta[ip]++
	return l.cuenta[ip] <= 40
}

func ipDe(r *http.Request) string {
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	if p := net.ParseIP(ip); p != nil && (p.IsPrivate() || p.IsLoopback()) { // viene de un proxy propio
		if x := r.Header.Get("X-Forwarded-For"); x != "" {
			partes := strings.Split(x, ",")
			return strings.TrimSpace(partes[len(partes)-1])
		}
	}
	return ip
}

func (s *Servidor) limitado(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !s.limite.permitir(ipDe(r)) {
			responder(w, http.StatusTooManyRequests, map[string]string{"error": "Demasiados intentos. Espera un minuto."})
			return
		}
		h(w, r)
	}
}

// estaticos sirve la PWA; cada archivo de texto ya viene comprimido desde el build.
func estaticos(raiz fs.FS) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		n := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
		if i, err := fs.Stat(raiz, n); n == "" || err != nil || i.IsDir() {
			if path.Ext(n) != "" {
				http.NotFound(w, r)
				return
			}
			n = "index.html"
		}
		h := w.Header()
		if t := mime.TypeByExtension(path.Ext(n)); t != "" {
			h.Set("Content-Type", t)
		}
		if strings.HasSuffix(n, ".webmanifest") {
			h.Set("Content-Type", "application/manifest+json")
		}
		if strings.HasPrefix(n, "assets/") {
			h.Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			h.Set("Cache-Control", "no-cache")
		}
		h.Set("Vary", "Accept-Encoding")
		if strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
			if b, err := fs.ReadFile(raiz, n+".gz"); err == nil {
				h.Set("Content-Encoding", "gzip")
				w.Write(b)
				return
			}
		}
		b, err := fs.ReadFile(raiz, n)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Write(b)
	}
}

func (s *Servidor) rutas() http.Handler {
	m := http.NewServeMux()
	m.HandleFunc("GET /api/salud", func(w http.ResponseWriter, r *http.Request) {
		if err := s.bd.pool.Ping(r.Context()); err != nil {
			fallar(w, err)
			return
		}
		responder(w, http.StatusOK, map[string]bool{"ok": true})
	})
	m.HandleFunc("GET /api/mazo", s.mazo)
	m.HandleFunc("GET /api/partidas", s.historial)
	m.HandleFunc("POST /api/partidas", s.limitado(s.guardarPartida))
	m.HandleFunc("POST /api/salas", s.limitado(s.crearSala))
	m.HandleFunc("POST /api/salas/{codigo}/entrar", s.limitado(s.entrarSala))
	m.HandleFunc("POST /api/salas/{codigo}/accion", s.accion)
	m.HandleFunc("GET /api/salas/{codigo}/eventos", s.eventos)
	m.HandleFunc("/api/", http.NotFound)
	raiz, _ := fs.Sub(web, "web")
	m.HandleFunc("/", estaticos(raiz))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
		m.ServeHTTP(w, r)
	})
}

func main() {
	if len(os.Args) > 1 && os.Args[1] == "salud" { // para el healthcheck: la imagen no trae curl
		c := http.Client{Timeout: 3 * time.Second}
		r, err := c.Get("http://127.0.0.1:8080/api/salud")
		if err != nil || r.StatusCode != http.StatusOK {
			os.Exit(1)
		}
		return
	}
	ctx, fin := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer fin()

	bd, err := abrirAlmacen(ctx)
	if err != nil {
		log.Fatalf("no se pudo usar la base de datos: %v", err)
	}
	defer bd.pool.Close()

	var guardando sync.WaitGroup
	salas := nuevasSalas(func(p Partida) {
		guardando.Add(1)
		defer guardando.Done()
		for i := range 3 {
			c, cancelar := context.WithTimeout(context.Background(), 5*time.Second)
			err := bd.guardar(c, p)
			cancelar()
			if err == nil {
				return
			}
			log.Printf("no se guardó la partida %s (intento %d): %v", p.ID, i+1, err)
			time.Sleep(time.Second)
		}
	})
	go func() {
		for range time.Tick(10 * time.Minute) {
			salas.limpiar()
		}
	}()

	srv := &http.Server{
		Addr:              ":8080",
		Handler:           (&Servidor{bd: bd, salas: salas, limite: &Limite{}}).rutas(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		IdleTimeout:       2 * time.Minute,
	}
	go func() {
		<-ctx.Done()
		srv.Close() // las conexiones de eventos no terminan solas
	}()
	log.Print("escuchando en :8080")
	if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
	guardando.Wait()
}
