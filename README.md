# Trivia familiar

PWA de trivia y retos por turnos, sin login. React + Tailwind, Go y Postgres.

## Arrancar

1. Crea la base (una sola vez), con tu usuario de Postgres:
   `docker exec -it postgres_db createdb -U TU_USUARIO trivia`
2. `cp .env.example .env` y completa `BD_USER` y `BD_PASSWORD`. Si tu Postgres está en otro contenedor
   o red de Docker, cambia también `BD_HOST` y `BD_RED`.
3. `docker compose up -d --build`

Abre http://localhost:8095. Desde otro teléfono de la casa: `http://IP-DE-TU-MAQUINA:8095`.

Las tablas se crean solas en el esquema `trivia`; las preguntas incluidas se cargan una sola vez, así que lo que borres no vuelve.

## Modos de juego

- **Un solo teléfono:** en trivia hay un reloj común de 40 a 50 segundos por ronda; cada respuesta pasa el turno.
- **Cada quien con el suyo:** se crea una sala con código; cada jugador responde todas las que pueda en su turno.

Si hay empate en el primer lugar, la pantalla final ofrece desempatar:

- **Sorteo de dedos:** cada quien pone el dedo en su color. Con tres o más empatados pasan dos; con dos, decide.
- **Muerte súbita:** una pregunta de 20 segundos por persona; quien falla queda fuera y, si fallan todos, se repite.

Quien gana el desempate suma un punto de oro.

## A distancia e instalación como app

Instalar la app, jugar sin conexión y el botón nativo de compartir necesitan HTTPS. Pon un dominio
con un proxy (Caddy, Nginx, Cloudflare Tunnel) hacia el puerto 8095. El proxy no debe acumular
la respuesta de `/api/salas/*/eventos` y tiene que permitir al menos 60 s sin datos.

## Agregar preguntas

    INSERT INTO trivia.preguntas (nivel, categoria, texto, correcta, incorrectas, dato)
    VALUES ('Peque', 'Animales', '¿Qué dice la vaca?', 'Muu', ARRAY['Miau','Guau','Pío'], 'Las vacas se reconocen por la voz.');

    -- {x} se cambia por el nombre de otro jugador
    INSERT INTO trivia.retos (texto, regla) VALUES ('Dile un piropo a {x}', 'Tienes 10 segundos.');

## Desarrollo

- Pruebas: `docker run --rm -v "$PWD/backend":/src -w /src golang:1.27 go test ./...`
- Frontend con recarga: `cd frontend && npm ci && npm run dev` (usa la API del puerto 8095)

Las salas viven en memoria: si reinicias el contenedor, las partidas en curso se cierran.
El historial se asocia a cada teléfono; nadie ve las partidas de otros.
