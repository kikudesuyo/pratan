-- pratan schema (Neon / PostgreSQL)
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  password_hash text,            -- argon2id or scrypt string; NULL until set
  legacy_hash   text,            -- Firebase scrypt hash (base64), migrated accounts only
  legacy_salt   text,            -- Firebase salt (base64)
  firebase_uid  text UNIQUE,     -- migrated accounts only
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_email_lower CHECK (email = lower(email)),
  CONSTRAINT users_has_credential CHECK (password_hash IS NOT NULL OR legacy_hash IS NOT NULL)
);
CREATE UNIQUE INDEX users_email_key ON users (email);

CREATE TABLE words (
  id             bigserial PRIMARY KEY,
  spell          text NOT NULL,
  part_of_speech text NOT NULL DEFAULT '',
  example        text NOT NULL DEFAULT '',
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT words_spell_lower_trim CHECK (spell = lower(btrim(spell)) AND spell <> '')
);
CREATE UNIQUE INDEX words_spell_key ON words (spell);

CREATE TABLE word_definitions (
  word_id    bigint NOT NULL REFERENCES words(id) ON DELETE CASCADE,
  position   int    NOT NULL,
  definition text   NOT NULL,
  PRIMARY KEY (word_id, position)
);

-- Word.synonyms is string[][] (groups). group_no keeps the order of the groups.
CREATE TABLE word_synonyms (
  word_id  bigint NOT NULL REFERENCES words(id) ON DELETE CASCADE,
  group_no int    NOT NULL,
  position int    NOT NULL,
  synonym  text   NOT NULL,
  PRIMARY KEY (word_id, group_no, position)
);

CREATE TABLE word_derivatives (
  word_id    bigint NOT NULL REFERENCES words(id) ON DELETE CASCADE,
  position   int    NOT NULL,
  derivative text   NOT NULL,
  PRIMARY KEY (word_id, position)
);

CREATE TABLE user_words (
  user_id  uuid   NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  word_id  bigint NOT NULL REFERENCES words(id) ON DELETE CASCADE,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, word_id)
);
CREATE INDEX user_words_user_added ON user_words (user_id, added_at);
