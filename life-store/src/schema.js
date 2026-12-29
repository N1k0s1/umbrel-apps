import { FEATURES } from './features/index.js';

/**
 * core: private. Raw records, logins, tokens, sync state. The reader role cannot see it.
 * life: readable. Everything here can be rebuilt from core.raw.
 * mine: what the owner typed. Nothing collects or rebuilds it, so it only ever changes through edits.js or, for the auto_ columns, people.js.
 */
const CORE = [
  `
CREATE SCHEMA core;
CREATE SCHEMA life;
CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public;

CREATE TABLE core.raw (
  id bigserial PRIMARY KEY, source text NOT NULL, account text NOT NULL DEFAULT '', kind text NOT NULL,
  ext_id text NOT NULL, area text NOT NULL DEFAULT 'personal', payload jsonb NOT NULL, hash text NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now(), UNIQUE (source, account, kind, ext_id));
CREATE TABLE core.settings (key text PRIMARY KEY, value jsonb NOT NULL);
CREATE TABLE core.logins (
  id bigserial PRIMARY KEY, provider text NOT NULL, label text NOT NULL, secrets text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (provider, label));
CREATE TABLE core.connections (
  id bigserial PRIMARY KEY, source text NOT NULL, label text NOT NULL, area text NOT NULL DEFAULT 'personal',
  login_id bigint REFERENCES core.logins ON DELETE CASCADE, config jsonb NOT NULL DEFAULT '{}', secrets text,
  state jsonb NOT NULL DEFAULT '{}', enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (source, label));
CREATE TABLE core.feeds (
  source text NOT NULL, account text NOT NULL DEFAULT '', live boolean NOT NULL DEFAULT true,
  every_min int NOT NULL DEFAULT 60, last_ok timestamptz, last_try timestamptz, last_error text, notice text, failures int NOT NULL DEFAULT 0,
  PRIMARY KEY (source, account));
CREATE TABLE core.runs (
  id bigserial PRIMARY KEY, source text NOT NULL, account text NOT NULL DEFAULT '', started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz, ok boolean, received int NOT NULL DEFAULT 0, changed int NOT NULL DEFAULT 0, detail text);
CREATE INDEX ON core.runs (started_at);
CREATE TABLE core.tokens (
  id bigserial PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('ingest','read','admin')), name text NOT NULL,
  hash text NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now(), last_used timestamptz);
CREATE TABLE core.timezones (from_ts timestamptz PRIMARY KEY, tz text NOT NULL);

CREATE FUNCTION life.tz_at(ts timestamptz) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = core AS
  $$ SELECT coalesce((SELECT tz FROM core.timezones WHERE from_ts <= ts ORDER BY from_ts DESC LIMIT 1), 'UTC') $$;
CREATE FUNCTION life.local_day(ts timestamptz) RETURNS date LANGUAGE sql STABLE AS
  $$ SELECT (ts AT TIME ZONE life.tz_at(ts))::date $$;

CREATE TABLE life.items (
  id bigserial PRIMARY KEY, raw_id bigint NOT NULL REFERENCES core.raw ON DELETE CASCADE,
  source text NOT NULL, account text NOT NULL, area text NOT NULL, kind text NOT NULL,
  at timestamptz, end_at timestamptz, title text, body text, people text, url text, meta jsonb NOT NULL DEFAULT '{}',
  tsv tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', left(coalesce(title,''), 2000)), 'A') ||
    setweight(to_tsvector('simple', left(coalesce(people,''), 5000)), 'B') ||
    setweight(to_tsvector('english', left(coalesce(body,''), 200000)), 'C')) STORED);
CREATE INDEX ON life.items (raw_id);
CREATE INDEX ON life.items (at);
CREATE INDEX ON life.items (source, kind, at);
CREATE INDEX ON life.items USING gin (tsv);
CREATE INDEX ON life.items USING gin (title gin_trgm_ops);

CREATE TABLE life.health_samples (
  raw_id bigint NOT NULL REFERENCES core.raw ON DELETE CASCADE, metric text NOT NULL, at timestamptz NOT NULL,
  end_at timestamptz, value double precision NOT NULL, unit text, device text NOT NULL DEFAULT '', source text NOT NULL);
CREATE INDEX ON life.health_samples (raw_id);
CREATE INDEX ON life.health_samples (metric, at);
CREATE TABLE life.workouts (
  raw_id bigint NOT NULL REFERENCES core.raw ON DELETE CASCADE, name text, at timestamptz NOT NULL, end_at timestamptz,
  minutes double precision, energy_kj double precision, distance_km double precision, source text NOT NULL);
CREATE INDEX ON life.workouts (raw_id);
CREATE INDEX ON life.workouts (at);

CREATE TABLE life.money_accounts (
  raw_id bigint NOT NULL REFERENCES core.raw ON DELETE CASCADE, account_id text NOT NULL, name text, institution text, type text,
  balance numeric, currency text NOT NULL, updated_at timestamptz, source text NOT NULL);
CREATE INDEX ON life.money_accounts (raw_id);
CREATE TABLE life.money_tx (
  raw_id bigint NOT NULL REFERENCES core.raw ON DELETE CASCADE, account_id text NOT NULL, at timestamptz NOT NULL,
  amount numeric NOT NULL, currency text NOT NULL, description text, merchant text, category text,
  is_transfer boolean NOT NULL DEFAULT false, source text NOT NULL);
CREATE INDEX ON life.money_tx (raw_id);
CREATE INDEX ON life.money_tx (at);
CREATE TABLE life.receipts (
  raw_id bigint NOT NULL REFERENCES core.raw ON DELETE CASCADE, vendor text NOT NULL, at timestamptz NOT NULL,
  total numeric, currency text, title text, meta jsonb NOT NULL DEFAULT '{}');
CREATE INDEX ON life.receipts (raw_id);

CREATE TABLE life.app_usage (
  raw_id bigint NOT NULL REFERENCES core.raw ON DELETE CASCADE, app text NOT NULL, at timestamptz NOT NULL, end_at timestamptz NOT NULL,
  seconds double precision NOT NULL, device text NOT NULL DEFAULT '', method text NOT NULL);
CREATE INDEX ON life.app_usage (raw_id);
CREATE INDEX ON life.app_usage (at);

CREATE TABLE life.plays (
  raw_id bigint NOT NULL REFERENCES core.raw ON DELETE CASCADE, at timestamptz NOT NULL, track text NOT NULL, artist text, album text,
  seconds double precision, url text, source text NOT NULL);
CREATE INDEX ON life.plays (raw_id);
CREATE INDEX ON life.plays (at);
CREATE TABLE life.coding (
  raw_id bigint NOT NULL REFERENCES core.raw ON DELETE CASCADE, day date NOT NULL, project text NOT NULL, seconds double precision NOT NULL, source text NOT NULL);
CREATE INDEX ON life.coding (raw_id);
CREATE TABLE life.school (
  raw_id bigint NOT NULL REFERENCES core.raw ON DELETE CASCADE, type text NOT NULL, day date, subject text, title text, result text, credits numeric, meta jsonb NOT NULL DEFAULT '{}');
CREATE INDEX ON life.school (raw_id);

CREATE TABLE life.days (
  day date PRIMARY KEY, sleep_hours double precision, sleep_start timestamptz, sleep_end timestamptz, steps double precision,
  resting_hr double precision, hrv double precision, active_kj double precision, workouts int, workout_minutes double precision,
  spent numeric, earned numeric, spent_by_currency jsonb, screen_minutes double precision, top_apps jsonb, pages int, top_sites jsonb,
  meetings int, meeting_minutes double precision, emails_received int, emails_sent int, commits int, messages int,
  songs int, coding_minutes double precision, refreshed_at timestamptz NOT NULL DEFAULT now());

CREATE VIEW life.timeline AS
  SELECT at, end_at, source, area, kind, title, left(body, 300) AS detail, url, id AS item_id FROM life.items WHERE at IS NOT NULL AND kind NOT IN ('playlist','top')
  UNION ALL SELECT at, end_at, source, 'personal', 'workout', name, concat_ws(', ', round(minutes::numeric) || ' min', round(distance_km::numeric, 1) || ' km'), NULL, NULL FROM life.workouts
  UNION ALL SELECT at, NULL, source, 'personal', CASE WHEN is_transfer THEN 'transfer' ELSE 'transaction' END, coalesce(merchant, description), amount || ' ' || currency, NULL, NULL FROM life.money_tx
  UNION ALL SELECT at, end_at, 'screen-time', 'personal', 'app', app, round((seconds/60)::numeric, 1) || ' min', NULL, NULL FROM life.app_usage WHERE seconds >= 60
  UNION ALL SELECT at, NULL, source, 'personal', 'song', track, artist, url, NULL FROM life.plays
  UNION ALL SELECT at, end_at, source, 'personal', 'sleep', 'Sleep', round(value::numeric, 1) || ' hours', NULL, NULL FROM life.health_samples WHERE metric = 'sleep_total';

CREATE VIEW life.source_status AS
  SELECT f.source, f.account, f.live, f.last_ok, f.last_error, f.notice, f.failures, f.every_min,
    CASE WHEN NOT f.live THEN 'snapshot'
         WHEN f.last_ok IS NULL AND f.last_error IS NULL THEN 'waiting'
         WHEN f.last_ok IS NULL THEN 'failing'
         WHEN now() - f.last_ok > make_interval(mins => greatest(f.every_min * 4, 180)) THEN 'stale'
         WHEN f.failures >= 3 THEN 'failing'
         ELSE 'ok' END AS status
  FROM core.feeds f;
`,
  `
CREATE SCHEMA mine;
CREATE TABLE mine.people (
  id bigserial PRIMARY KEY, name text, auto_name text, birthday text, auto_birthday date, company text, auto_company text, met text, note text,
  tags text[] NOT NULL DEFAULT '{}', favourite boolean NOT NULL DEFAULT false, hidden boolean NOT NULL DEFAULT false, is_me boolean NOT NULL DEFAULT false,
  added_by_me boolean NOT NULL DEFAULT false, merged_into bigint REFERENCES mine.people,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE TABLE mine.identities (
  id bigserial PRIMARY KEY, key text NOT NULL, person_id bigint REFERENCES mine.people, by_me boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE UNIQUE INDEX ON mine.identities (key) WHERE deleted_at IS NULL;
CREATE INDEX ON mine.identities (person_id);
CREATE TABLE mine.notes (
  id bigserial PRIMARY KEY, person_id bigint NOT NULL REFERENCES mine.people, body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE TABLE mine.fields (
  id bigserial PRIMARY KEY, person_id bigint NOT NULL REFERENCES mine.people, label text NOT NULL, value text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE TABLE mine.relationships (
  id bigserial PRIMARY KEY, person_id bigint NOT NULL REFERENCES mine.people, other_id bigint NOT NULL REFERENCES mine.people, type text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE TABLE mine.matches (
  id bigserial PRIMARY KEY, a bigint NOT NULL REFERENCES mine.people, b bigint NOT NULL REFERENCES mine.people, reason text NOT NULL, same boolean,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz, UNIQUE (a, b), CHECK (a < b));
CREATE TABLE mine.history (
  id bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), label text NOT NULL, people bigint[] NOT NULL DEFAULT '{}', changes jsonb NOT NULL, undone_at timestamptz);
CREATE INDEX ON mine.history USING gin (people);
`,
  `
CREATE TABLE life.links (
  raw_id bigint NOT NULL REFERENCES core.raw ON DELETE CASCADE, key text NOT NULL, name text, at timestamptz, kind text NOT NULL, source text NOT NULL,
  mine boolean NOT NULL DEFAULT false, few boolean NOT NULL DEFAULT false, sender boolean NOT NULL DEFAULT false);
CREATE INDEX ON life.links (raw_id);
CREATE INDEX ON life.links (key, at);
CREATE INDEX ON life.items ((meta->>'chat_id'), at) WHERE kind = 'message';
CREATE INDEX ON life.items ((meta->>'thread')) WHERE kind = 'email';
CREATE TABLE life.person_stats (
  person_id bigint PRIMARY KEY, last_at timestamptz, last_source text, messages int NOT NULL DEFAULT 0, emails int NOT NULL DEFAULT 0, calls int NOT NULL DEFAULT 0, meetings int NOT NULL DEFAULT 0, recent int NOT NULL DEFAULT 0);
CREATE VIEW life.people AS
  SELECT p.id, coalesce(p.name, p.auto_name) AS name, coalesce(p.birthday, p.auto_birthday::text) AS birthday, coalesce(p.company, p.auto_company) AS company, p.met, p.tags, p.favourite,
    s.last_at, s.last_source, coalesce(s.messages, 0) AS messages, coalesce(s.emails, 0) AS emails, coalesce(s.calls, 0) AS calls, coalesce(s.meetings, 0) AS meetings, coalesce(s.recent, 0) AS last_90_days
  FROM mine.people p LEFT JOIN life.person_stats s ON s.person_id = p.id WHERE p.deleted_at IS NULL AND p.merged_into IS NULL AND NOT p.is_me AND NOT p.hidden;
CREATE VIEW life.person_items AS
  SELECT DISTINCT i.person_id, l.raw_id, l.kind, l.source, l.at FROM mine.identities i JOIN life.links l USING (key) WHERE i.deleted_at IS NULL AND i.person_id IS NOT NULL;
CREATE VIEW life.person_notes AS
  SELECT person_id, 'note' AS label, body AS value, created_at FROM mine.notes WHERE deleted_at IS NULL
  UNION ALL SELECT person_id, label, value, created_at FROM mine.fields WHERE deleted_at IS NULL
  UNION ALL SELECT r.person_id, r.type, o.name, r.created_at FROM mine.relationships r JOIN life.people o ON o.id = r.other_id WHERE r.deleted_at IS NULL;
`,
  `
CREATE TABLE mine.threads (
  id bigserial PRIMARY KEY, key text NOT NULL, status text NOT NULL, until timestamptz, seen_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE UNIQUE INDEX ON mine.threads (key) WHERE deleted_at IS NULL;
CREATE TABLE mine.senders (
  id bigserial PRIMARY KEY, key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE UNIQUE INDEX ON mine.senders (key) WHERE deleted_at IS NULL;
`,
  `
CREATE TABLE mine.reminders (
  id bigserial PRIMARY KEY, ext_id text, person_id bigint REFERENCES mine.people, page text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE UNIQUE INDEX ON mine.reminders (ext_id);
CREATE TABLE mine.outbox (
  id bigserial PRIMARY KEY, reminder_id bigint NOT NULL REFERENCES mine.reminders, op text NOT NULL, fields jsonb NOT NULL, was jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'waiting', error text, device text, taken_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE INDEX ON mine.outbox (reminder_id);
CREATE INDEX ON mine.outbox (status, updated_at);
`,
  `
CREATE TABLE mine.rhythms (
  id bigserial PRIMARY KEY, person_id bigint NOT NULL REFERENCES mine.people, every_days int NOT NULL, snoozed_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE UNIQUE INDEX ON mine.rhythms (person_id) WHERE deleted_at IS NULL;
`,
  `
-- Channels and threads on Discord servers were taken for people, because their titles start with the server's name.
-- Anyone the owner has edited is left alone.
UPDATE mine.identities i SET deleted_at = now(), updated_at = now() WHERE i.deleted_at IS NULL AND NOT i.by_me AND i.key IN (SELECT key FROM life.links WHERE source = 'discord' AND name ~ '(^|[[:space:]])#[^[:space:]]')
  AND NOT EXISTS (SELECT 1 FROM mine.history h WHERE h.people @> ARRAY[i.person_id] AND h.undone_at IS NULL);
UPDATE mine.people p SET deleted_at = now(), updated_at = now() WHERE p.deleted_at IS NULL AND p.name IS NULL AND NOT p.added_by_me AND p.auto_name ~ '(^|[[:space:]])#[^[:space:]]'
  AND NOT EXISTS (SELECT 1 FROM mine.identities i WHERE i.person_id = p.id AND i.deleted_at IS NULL) AND NOT EXISTS (SELECT 1 FROM mine.history h WHERE h.people @> ARRAY[p.id] AND h.undone_at IS NULL);
DELETE FROM life.links WHERE source = 'discord' AND name ~ '(^|[[:space:]])#[^[:space:]]';
`,
  `
-- One name for every repeat of an event, and for its copies in other calendars.
CREATE FUNCTION life.series(source text, ext_id text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN source = 'ics' THEN regexp_replace(ext_id, '/[^/]*$', '') ELSE regexp_replace(regexp_replace(ext_id, '^[^/]*/', ''), '(_R\\d{8}(T\\d{6})?)?_\\d{8}(T\\d{6}Z)?$', '') END $$;
CREATE INDEX ON core.raw (life.series(source, ext_id)) WHERE kind = 'event';
CREATE TABLE mine.moments (
  id bigserial PRIMARY KEY, title text NOT NULL, day date NOT NULL, place text, body text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE TABLE mine.guests (
  id bigserial PRIMARY KEY, moment_id bigint REFERENCES mine.moments, series text, person_id bigint NOT NULL REFERENCES mine.people,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz, CHECK ((moment_id IS NULL) <> (series IS NULL)));
CREATE INDEX ON mine.guests (person_id);
CREATE INDEX ON mine.guests (series);
CREATE INDEX ON mine.guests (moment_id);
CREATE OR REPLACE VIEW life.person_items AS
  SELECT DISTINCT i.person_id, l.raw_id, l.kind, l.source, l.at FROM mine.identities i JOIN life.links l USING (key) WHERE i.deleted_at IS NULL AND i.person_id IS NOT NULL
  UNION SELECT g.person_id, r.id, 'event', r.source, i.at FROM mine.guests g JOIN core.raw r ON r.kind = 'event' AND life.series(r.source, r.ext_id) = g.series JOIN life.items i ON i.raw_id = r.id WHERE g.deleted_at IS NULL;
CREATE VIEW life.moments AS
  SELECT m.id, m.day, m.title, m.place, m.body, (SELECT string_agg(DISTINCT p.name, ', ') FROM mine.guests g JOIN life.people p ON p.id = g.person_id WHERE g.moment_id = m.id AND g.deleted_at IS NULL) AS people
  FROM mine.moments m WHERE m.deleted_at IS NULL;
-- Apple writes 1604 when the year is not known.
CREATE FUNCTION life.birthday(d date) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT regexp_replace(d::text, '^1604-', '--') $$;
-- Which part of life someone is from. null means not chosen, and the guess in person_stats shows instead.
ALTER TABLE mine.people ADD COLUMN areas text[];
ALTER TABLE life.person_stats ADD COLUMN areas text[] NOT NULL DEFAULT '{}';
CREATE OR REPLACE VIEW life.people AS
  SELECT p.id, coalesce(p.name, p.auto_name) AS name, coalesce(p.birthday, life.birthday(p.auto_birthday)) AS birthday, coalesce(p.company, p.auto_company) AS company, p.met, p.tags, p.favourite,
    s.last_at, s.last_source, coalesce(s.messages, 0) AS messages, coalesce(s.emails, 0) AS emails, coalesce(s.calls, 0) AS calls, coalesce(s.meetings, 0) AS meetings, coalesce(s.recent, 0) AS last_90_days, coalesce(p.areas, s.areas, '{}') AS areas
  FROM mine.people p LEFT JOIN life.person_stats s ON s.person_id = p.id WHERE p.deleted_at IS NULL AND p.merged_into IS NULL AND NOT p.is_me AND NOT p.hidden;
`,
  `
CREATE TABLE mine.budgets (id bigserial PRIMARY KEY, category text NOT NULL, amount numeric NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE UNIQUE INDEX ON mine.budgets (category) WHERE deleted_at IS NULL;
CREATE TABLE mine.tx_edits (id bigserial PRIMARY KEY, raw_id bigint NOT NULL, category text, left_out boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE UNIQUE INDEX ON mine.tx_edits (raw_id) WHERE deleted_at IS NULL;
CREATE TABLE mine.tx_rules (id bigserial PRIMARY KEY, shop text NOT NULL, category text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE UNIQUE INDEX ON mine.tx_rules (shop) WHERE deleted_at IS NULL;
CREATE TABLE mine.accounts (id bigserial PRIMARY KEY, account_id text NOT NULL, kind text, left_out boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE UNIQUE INDEX ON mine.accounts (account_id) WHERE deleted_at IS NULL;
-- Banks only say what is there now, so each day's balance is kept from here on.
CREATE TABLE life.balance_days (day date NOT NULL, account_id text NOT NULL, balance numeric NOT NULL, currency text NOT NULL, PRIMARY KEY (day, account_id));

-- Banks add a branch or trip number to the shop, so digits and what follows them are dropped.
CREATE FUNCTION life.shop(merchant text, description text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT coalesce(nullif(btrim(regexp_replace(lower(coalesce(nullif(merchant, ''), description, '')), '[^[:alpha:]]*[0-9#*].*$', '')), ''), lower(coalesce(nullif(merchant, ''), description, ''))) $$;
CREATE FUNCTION life.tidy_category(category text, shop text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN shop ~ '(burger|mcdonald|subway|kfc|domino|pizza|sushi|takeaway|cafe|coffee|bakery|kebab|dunkin|donut|churro|starbucks|restaurant|chicken|noodle|eatclub|uber eats|doordash)' THEN 'Eating out'
    WHEN lower(category) IN ('eats', 'eating out', 'restaurants', 'dining') THEN 'Eating out' WHEN lower(category) IN ('food', 'groceries') THEN 'Groceries' WHEN lower(category) IN ('lifestyle', 'entertainment') THEN 'Fun'
    WHEN category IS NULL OR lower(category) IN ('general', 'bank', 'services', 'uncategorised', 'uncategorized', '') THEN 'Other' ELSE upper(left(category, 1)) || substr(category, 2) END $$;
CREATE VIEW life.spending AS
  SELECT x.*, NOT x.left_out AND NOT x.is_transfer AS counts, x.category = 'Income' AS income FROM (
    SELECT t.raw_id, t.at, life.local_day(t.at) AS day, to_char(life.local_day(t.at), 'YYYY-MM') AS month, t.amount, t.currency, coalesce(nullif(t.merchant, ''), t.description) AS who, life.shop(t.merchant, t.description) AS shop,
      coalesce(e.category, r.category, CASE WHEN t.amount > 0 AND t.category IS NULL THEN 'Income' WHEN t.amount > 0 AND lower(t.category) IN ('income', 'salary', 'wages', 'tax', 'bank', 'general') THEN 'Income' ELSE life.tidy_category(t.category, life.shop(t.merchant, t.description)) END) AS category,
      CASE WHEN e.category IS NOT NULL THEN 'one' WHEN r.category IS NOT NULL THEN 'always' END AS filed, t.is_transfer, coalesce(e.left_out, false) OR coalesce(o.left_out, false) AS left_out, t.account_id AS account, t.source
    FROM life.money_tx t LEFT JOIN mine.tx_edits e ON e.raw_id = t.raw_id AND e.deleted_at IS NULL LEFT JOIN mine.tx_rules r ON r.shop = life.shop(t.merchant, t.description) AND r.deleted_at IS NULL LEFT JOIN mine.accounts o ON o.account_id = t.account_id AND o.deleted_at IS NULL) x;
CREATE VIEW life.accounts AS
  SELECT DISTINCT ON (a.account_id) a.account_id, a.name, a.institution, a.type, a.balance, a.currency, a.updated_at, coalesce(o.left_out, false) AS left_out,
    coalesce(o.kind, CASE WHEN upper(a.type) IN ('INVESTMENT', 'KIWISAVER', 'SHARES', 'STOCKS') THEN 'stocks' WHEN upper(a.type) IN ('SAVINGS', 'TERMDEPOSIT', 'TERM_DEPOSIT') THEN 'savings' WHEN upper(a.type) IN ('CREDITCARD', 'CREDIT_CARD', 'LOAN', 'MORTGAGE') THEN 'owed' WHEN upper(a.type) IN ('WALLET', 'FOREIGN') THEN 'wallets' ELSE 'everyday' END) AS kind
  FROM life.money_accounts a LEFT JOIN mine.accounts o ON o.account_id = a.account_id AND o.deleted_at IS NULL ORDER BY a.account_id, a.updated_at DESC NULLS LAST;
CREATE VIEW life.budgets AS
  SELECT m.month, b.category, b.amount AS budget, coalesce((SELECT -sum(s.amount) FROM life.spending s WHERE s.month = m.month AND s.category = b.category AND s.counts AND s.currency = coalesce((SELECT value #>> '{}' FROM core.settings WHERE key = 'currency'), 'NZD')), 0) AS spent
  FROM mine.budgets b, (SELECT DISTINCT month FROM life.spending) m WHERE b.deleted_at IS NULL;
`,
  `
-- What a small model made of the owner's messages. Kept apart from what they typed, with where it came from.
CREATE TABLE mine.learned (
  id bigserial PRIMARY KEY, person_id bigint NOT NULL REFERENCES mine.people, kind text NOT NULL, text text NOT NULL, day date, raw_id bigint, kept boolean NOT NULL DEFAULT false, hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE INDEX ON mine.learned (person_id);
CREATE TABLE mine.about (
  person_id bigint PRIMARY KEY REFERENCES mine.people, summary text, verdict text, reason text, by_me boolean NOT NULL DEFAULT false, read_to timestamptz, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE mine.insights (
  id bigserial PRIMARY KEY, key text NOT NULL UNIQUE, kind text NOT NULL, title text NOT NULL, detail text, person_id bigint REFERENCES mine.people, raw_id bigint, due date, weight int NOT NULL DEFAULT 2, status text NOT NULL DEFAULT 'new', until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE INDEX ON mine.insights (status);
CREATE TABLE mine.mail_notes (raw_id bigint PRIMARY KEY, needs boolean NOT NULL, ask text, weight int NOT NULL DEFAULT 1, by date, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE mine.ai_done (key text PRIMARY KEY, at timestamptz NOT NULL DEFAULT now());
CREATE VIEW life.learned AS SELECT l.person_id, p.name, l.kind, l.text, l.day, l.raw_id, l.kept, l.created_at FROM mine.learned l JOIN life.people p ON p.id = l.person_id WHERE l.deleted_at IS NULL;
CREATE VIEW life.about AS SELECT a.person_id, p.name, a.summary, a.verdict FROM mine.about a JOIN life.people p ON p.id = a.person_id;
`,
];
/** Each feature brings its own tables. They run after these, in the order of the list in features/index.js, so only ever add to the end. */
export const MIGRATIONS = [...CORE, ...FEATURES.flatMap((f) => f.migrations || [])];
