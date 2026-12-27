CREATE SCHEMA IF NOT EXISTS trivia;

CREATE TABLE IF NOT EXISTS trivia.preguntas (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nivel       text NOT NULL CHECK (nivel IN ('Grande', 'Peque')),
  categoria   text NOT NULL,
  texto       text NOT NULL UNIQUE,
  correcta    text NOT NULL,
  incorrectas text[] NOT NULL CHECK (cardinality(incorrectas) = 3),
  dato        text NOT NULL DEFAULT ''
);

-- {x} se reemplaza por el nombre de otro jugador.
CREATE TABLE IF NOT EXISTS trivia.retos (
  id    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  texto text NOT NULL UNIQUE,
  regla text NOT NULL
);

CREATE TABLE IF NOT EXISTS trivia.partidas (
  id     uuid PRIMARY KEY,
  modo   text NOT NULL CHECK (modo IN ('local', 'sala')),
  juego  text NOT NULL CHECK (juego IN ('trivia', 'retos', 'mezcla')),
  rondas smallint NOT NULL,
  jugada timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS trivia.partida_jugadores (
  partida_id uuid NOT NULL REFERENCES trivia.partidas ON DELETE CASCADE,
  orden      smallint NOT NULL,
  nombre     text NOT NULL,
  puntos     integer NOT NULL,
  PRIMARY KEY (partida_id, orden)
);

-- Sin login: cada teléfono solo ve las partidas en las que participó.
CREATE TABLE IF NOT EXISTS trivia.partida_dispositivos (
  dispositivo bytea NOT NULL,
  partida_id  uuid NOT NULL REFERENCES trivia.partidas ON DELETE CASCADE,
  PRIMARY KEY (dispositivo, partida_id)
);

-- Lotes de preguntas ya cargados: cada uno entra una sola vez, así lo que borres no vuelve.
CREATE TABLE IF NOT EXISTS trivia.lotes (
  id text PRIMARY KEY
);
