import { Hono } from "hono";
import { cors } from "hono/cors";
import { sign, verify } from "hono/jwt";
import type { Config } from "./config.js";
import type { Sql } from "./db.js";
import type { Dictionary, Word } from "./dictionary.js";
import { hashPassword, verifyFirebasePassword, verifyPassword } from "./password.js";

type Deps = { cfg: Config; sql: Sql; dictionary: Dictionary };
type Env = { Variables: { userId: string } };

const TOKEN_TTL_SEC = 60 * 60 * 24 * 30;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const pgCode = (e: unknown): string | undefined =>
  typeof e === "object" && e !== null && "code" in e ? String((e as { code: unknown }).code) : undefined;

export const createApp = ({ cfg, sql, dictionary }: Deps) => {
  const app = new Hono<Env>();

  app.use(
    "*",
    cors({
      origin: (origin) => (cfg.allowedOrigins.includes(origin) ? origin : null),
      allowMethods: ["GET", "POST", "OPTIONS"],
      allowHeaders: ["Authorization", "Content-Type"],
      maxAge: 86400,
    })
  );

  const issueToken = (id: string, email: string) =>
    sign({ sub: id, email, exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SEC }, cfg.jwtSecret, "HS256");

  const readCreds = async (c: { req: { json: () => Promise<unknown> } }) => {
    const body = (await c.req.json().catch(() => null)) as { email?: unknown; password?: unknown } | null;
    if (!body || typeof body.email !== "string" || typeof body.password !== "string") return null;
    return { email: body.email.trim().toLowerCase(), password: body.password };
  };

  app.get("/health", (c) => c.json({ ok: true }));

  app.post("/auth/signup", async (c) => {
    const creds = await readCreds(c);
    if (!creds || !EMAIL_RE.test(creds.email) || creds.password.length < 8) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const passwordHash = await hashPassword(creds.password);
    try {
      const [user] = await sql<{ id: string; email: string }[]>`
        INSERT INTO users (email, password_hash) VALUES (${creds.email}, ${passwordHash})
        RETURNING id, email`;
      return c.json({ token: await issueToken(user!.id, user!.email), user: { id: user!.id, email: user!.email } }, 201);
    } catch (e) {
      if (pgCode(e) === "23505") return c.json({ error: "email_taken" }, 409);
      throw e;
    }
  });

  app.post("/auth/login", async (c) => {
    const creds = await readCreds(c);
    if (!creds) return c.json({ error: "invalid_credentials" }, 401);
    const [user] = await sql<
      { id: string; email: string; password_hash: string | null; legacy_hash: string | null; legacy_salt: string | null }[]
    >`SELECT id, email, password_hash, legacy_hash, legacy_salt FROM users WHERE email = ${creds.email}`;
    if (!user) return c.json({ error: "invalid_credentials" }, 401);

    if (user.password_hash) {
      if (!(await verifyPassword(creds.password, user.password_hash))) {
        return c.json({ error: "invalid_credentials" }, 401);
      }
    } else {
      if (!cfg.firebaseScrypt || !user.legacy_hash || !user.legacy_salt) {
        return c.json({ error: "password_reset_required" }, 401);
      }
      const ok = await verifyFirebasePassword(creds.password, user.legacy_salt, user.legacy_hash, cfg.firebaseScrypt);
      if (!ok) return c.json({ error: "invalid_credentials" }, 401);
      const newHash = await hashPassword(creds.password);
      await sql`UPDATE users SET password_hash = ${newHash}, legacy_hash = NULL, legacy_salt = NULL WHERE id = ${user.id}`;
    }
    return c.json({ token: await issueToken(user.id, user.email), user: { id: user.id, email: user.email } });
  });

  const requireAuth = async (
    c: import("hono").Context<Env>,
    next: import("hono").Next
  ): Promise<Response | void> => {
    const m = /^Bearer (.+)$/.exec(c.req.header("Authorization") ?? "");
    if (!m) return c.json({ error: "unauthorized" }, 401);
    try {
      const payload = await verify(m[1]!, cfg.jwtSecret, "HS256");
      if (typeof payload.sub !== "string") throw new Error("no sub");
      c.set("userId", payload.sub);
    } catch {
      return c.json({ error: "unauthorized" }, 401);
    }
    await next();
  };

  const loadWord = async (spell: string, userId?: string): Promise<Word[]> => {
    const rows = await sql<{ id: string; spell: string; part_of_speech: string; example: string }[]>`
      SELECT w.id, w.spell, w.part_of_speech, w.example
      FROM words w ${userId ? sql`JOIN user_words uw ON uw.word_id = w.id AND uw.user_id = ${userId}` : sql``}
      ${userId ? sql`` : sql`WHERE w.spell = ${spell}`}
      ORDER BY ${userId ? sql`uw.added_at, w.id` : sql`w.id`}`;
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const [defs, syns, ders] = await Promise.all([
      sql<{ word_id: string; definition: string }[]>`
        SELECT word_id, definition FROM word_definitions WHERE word_id IN ${sql(ids)} ORDER BY word_id, position`,
      sql<{ word_id: string; group_no: number; synonym: string }[]>`
        SELECT word_id, group_no, synonym FROM word_synonyms WHERE word_id IN ${sql(ids)} ORDER BY word_id, group_no, position`,
      sql<{ word_id: string; derivative: string }[]>`
        SELECT word_id, derivative FROM word_derivatives WHERE word_id IN ${sql(ids)} ORDER BY word_id, position`,
    ]);
    return rows.map((r) => {
      const groups = new Map<number, string[]>();
      for (const s of syns.filter((x) => x.word_id === r.id)) {
        const g = groups.get(s.group_no) ?? [];
        g.push(s.synonym);
        groups.set(s.group_no, g);
      }
      return {
        spell: r.spell,
        partOfSpeech: r.part_of_speech,
        definitions: defs.filter((x) => x.word_id === r.id).map((x) => x.definition),
        synonyms: [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v),
        derivatives: ders.filter((x) => x.word_id === r.id).map((x) => x.derivative),
        example: r.example,
      };
    });
  };

  app.get("/words", requireAuth, async (c) => c.json({ words: await loadWord("", c.get("userId")) }));

  app.post("/words", requireAuth, async (c) => {
    const body = (await c.req.json().catch(() => null)) as { spell?: unknown } | null;
    const spell = typeof body?.spell === "string" ? body.spell.trim().toLowerCase() : "";
    if (!spell || spell.length > 100) return c.json({ error: "invalid_request" }, 400);
    const userId = c.get("userId");

    let [word] = await loadWord(spell);
    if (!word) {
      let fetched: Word | null;
      try {
        fetched = await dictionary(spell);
      } catch (e) {
        console.error("dictionary error", e instanceof Error ? e.message : e);
        return c.json({ error: "dictionary_unavailable" }, 502);
      }
      if (!fetched) return c.json({ error: "not_found" }, 404);
      const w = fetched;
      await sql.begin(async (tx) => {
        const [row] = await tx<{ id: string }[]>`
          INSERT INTO words (spell, part_of_speech, example) VALUES (${spell}, ${w.partOfSpeech}, ${w.example})
          ON CONFLICT (spell) DO NOTHING RETURNING id`;
        if (!row) return; // someone else inserted it concurrently
        const id = row.id;
        const defs = w.definitions.map((definition, position) => ({ word_id: id, position, definition }));
        const syns = w.synonyms.flatMap((g, group_no) =>
          g.map((synonym, position) => ({ word_id: id, group_no, position, synonym }))
        );
        const ders = w.derivatives.map((derivative, position) => ({ word_id: id, position, derivative }));
        if (defs.length) await tx`INSERT INTO word_definitions ${tx(defs)}`;
        if (syns.length) await tx`INSERT INTO word_synonyms ${tx(syns)}`;
        if (ders.length) await tx`INSERT INTO word_derivatives ${tx(ders)}`;
      });
      [word] = await loadWord(spell);
    }
    if (!word) return c.json({ error: "internal_error" }, 500);

    try {
      const inserted = await sql`
        INSERT INTO user_words (user_id, word_id)
        SELECT ${userId}, id FROM words WHERE spell = ${spell}
        ON CONFLICT DO NOTHING RETURNING word_id`;
      if (inserted.length === 0) return c.json({ error: "already_added" }, 409);
    } catch (e) {
      if (pgCode(e) === "23503") return c.json({ error: "unauthorized" }, 401);
      throw e;
    }
    return c.json({ word }, 201);
  });

  app.onError((e, c) => {
    console.error("unhandled", e instanceof Error ? e.message : e);
    return c.json({ error: "internal_error" }, 500);
  });

  return app;
};
