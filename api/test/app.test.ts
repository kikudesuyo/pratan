import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.js";
import type { Config } from "../src/config.js";
import { createDb } from "../src/db.js";
import { createDictionary } from "../src/dictionary.js";
import { firebaseScryptHash, hashPassword, verifyFirebasePassword, verifyPassword } from "../src/password.js";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
if (!DATABASE_URL) throw new Error("TEST_DATABASE_URL (a Neon test branch) is required");

const fb = { signerKey: "superlongkey", saltSeparator: "separator", rounds: 1, memCost: 1 };
const baseCfg: Config = {
  databaseUrl: DATABASE_URL,
  jwtSecret: "test-secret",
  mwApiKey: "mwkey",
  wordnikApiKey: "wnkey",
  allowedOrigins: ["https://app.example.com"],
  mwBaseUrl: "https://mw.test",
  wordnikBaseUrl: "https://wn.test",
  firebaseScrypt: fb,
};

const sql = createDb(DATABASE_URL);
const run = `t${Date.now()}${Math.floor(Math.random() * 1e4)}`;
const email = (n: string) => `${n}-${run}@example.com`;
const word = (n: string) => `${n}${run}`.toLowerCase().replace(/[0-9]/g, (d) => "abcdefghij"[Number(d)]!);

const mwFixture = (fl = "noun") => [
  { fl, shortdef: ["def one", "def two"], meta: { stems: ["stem", "stems"], syns: [["a", "b"], ["c"]] } },
];

const fetchMock = vi.fn(async (input: string | URL | Request) => {
  const url = String(input);
  if (url.startsWith("https://mw.test/")) {
    if (url.includes("nosuchword")) return Response.json(["suggestion1", "suggestion2"]);
    return Response.json(mwFixture());
  }
  if (url.startsWith("https://wn.test/")) return Response.json({ examples: [{ text: "An example sentence." }] });
  throw new Error("unexpected fetch " + url);
});

const makeApp = (cfg: Config = baseCfg) =>
  createApp({ cfg, sql, dictionary: createDictionary(cfg) });
let app = makeApp();

const post = (path: string, body: unknown, token?: string, headers: Record<string, string> = {}) =>
  app.request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: JSON.stringify(body),
  });

beforeAll(() => {
  vi.stubGlobal("fetch", fetchMock);
});
afterAll(async () => {
  await sql`DELETE FROM users WHERE email LIKE ${"%-" + run + "@example.com"}`;
  await sql`DELETE FROM words WHERE spell LIKE ${"%" + word("") + "%"}`;
  await sql.end();
  vi.unstubAllGlobals();
});

describe("health / CORS", () => {
  it("GET /health", async () => {
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
  it("allows listed origin and answers preflight", async () => {
    const res = await app.request("/words", {
      method: "OPTIONS",
      headers: { Origin: "https://app.example.com", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type" },
    });
    expect(res.headers.get("access-control-allow-origin")).toBe("https://app.example.com");
    expect(res.headers.get("access-control-allow-headers")?.toLowerCase()).toContain("authorization");
  });
  it("does not allow unlisted origin", async () => {
    const res = await app.request("/health", { headers: { Origin: "https://evil.example.com" } });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("auth", () => {
  it("signup, duplicate, login", async () => {
    const e = email("alice");
    const res = await post("/auth/signup", { email: `  ${e.toUpperCase()} `, password: "password123" });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { token: string; user: { id: string; email: string } };
    expect(body.user.email).toBe(e);
    expect(body.token.split(".")).toHaveLength(3);

    expect((await post("/auth/signup", { email: e, password: "password123" })).status).toBe(409);

    const ok = await post("/auth/login", { email: e, password: "password123" });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { user: { id: string } }).user.id).toBe(body.user.id);

    const bad = await post("/auth/login", { email: e, password: "wrongpassword" });
    expect(bad.status).toBe(401);
    expect(await bad.json()).toEqual({ error: "invalid_credentials" });
    expect((await post("/auth/login", { email: email("nobody"), password: "password123" })).status).toBe(401);
  });
  it("rejects invalid signup", async () => {
    expect((await post("/auth/signup", { email: email("short"), password: "short" })).status).toBe(400);
    expect((await post("/auth/signup", { email: "not-an-email", password: "password123" })).status).toBe(400);
    expect((await post("/auth/signup", {})).status).toBe(400);
  });
});

describe("legacy firebase accounts", () => {
  // github.com/firebase/scrypt の README にある公開テスト値
  it("matches the published firebase/scrypt vector", async () => {
    const p = {
      signerKey: "jxspr8Ki0RYycVU8zykbdLGjFQ3McFUH0uiiTvC8pVMXAn210wjLNmdZJzxUECKbm0QsEmYUSDzZvpjeJ9WmXA==",
      saltSeparator: "Bw==",
      rounds: 8,
      memCost: 14,
    };
    const hash = "lSrfV15cpx95/sZS2W9c9Kp6i/LVgQNDNC/qzrCnh1SAyZvqmZqAjTdn3aoItz+VHjoZilo78198JAdRuid5lQ==";
    expect(await firebaseScryptHash("user1password", "42xEC+ixf3L2lw==", p)).toBe(hash);
    expect(await verifyFirebasePassword("user1password", "42xEC+ixf3L2lw==", hash, p)).toBe(true);
    expect(await verifyFirebasePassword("user2password", "42xEC+ixf3L2lw==", hash, p)).toBe(false);
  });
  it("round trip with a realistic parameter set", async () => {
    const p = { signerKey: Buffer.from("k".repeat(64)).toString("base64"), saltSeparator: Buffer.from("Bw==", "base64").toString("base64"), rounds: 8, memCost: 14 };
    const salt = Buffer.from("saltsaltsalt").toString("base64");
    const h = await firebaseScryptHash("hunter2hunter2", salt, p);
    expect(await verifyFirebasePassword("hunter2hunter2", salt, h, p)).toBe(true);
    expect(await verifyFirebasePassword("hunter2hunter3", salt, h, p)).toBe(false);
  });
  const insertLegacy = async (e: string, pw: string) => {
    const salt = Buffer.from("legacysalt").toString("base64");
    const hash = await firebaseScryptHash(pw, salt, fb);
    await sql`INSERT INTO users (email, legacy_hash, legacy_salt, firebase_uid) VALUES (${e}, ${hash}, ${salt}, ${"uid-" + e})`;
  };
  it("logs in and upgrades the hash", async () => {
    const e = email("legacy");
    await insertLegacy(e, "oldpassword1");
    expect((await post("/auth/login", { email: e, password: "wrongpass99" })).status).toBe(401);
    const res = await post("/auth/login", { email: e, password: "oldpassword1" });
    expect(res.status).toBe(200);
    const [u] = await sql`SELECT password_hash, legacy_hash, legacy_salt FROM users WHERE email = ${e}`;
    expect(u!.password_hash).toMatch(/^scrypt\$/);
    expect(u!.legacy_hash).toBeNull();
    expect(u!.legacy_salt).toBeNull();
    expect((await post("/auth/login", { email: e, password: "oldpassword1" })).status).toBe(200);
  });
  it("returns password_reset_required when firebase params are not configured", async () => {
    const e = email("legacy2");
    await insertLegacy(e, "oldpassword1");
    app = makeApp({ ...baseCfg, firebaseScrypt: null });
    const res = await post("/auth/login", { email: e, password: "oldpassword1" });
    app = makeApp();
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "password_reset_required" });
  });
});

describe("password hashing", () => {
  it("verifies own hashes only", async () => {
    const h = await hashPassword("password123");
    expect(await verifyPassword("password123", h)).toBe(true);
    expect(await verifyPassword("password124", h)).toBe(false);
    expect(await verifyPassword("x", "garbage")).toBe(false);
  });
});

describe("words", () => {
  const signup = async (n: string) => {
    const res = await post("/auth/signup", { email: email(n), password: "password123" });
    return ((await res.json()) as { token: string }).token;
  };

  it("requires auth", async () => {
    expect((await app.request("/words")).status).toBe(401);
    expect((await post("/words", { spell: "x" })).status).toBe(401);
    expect((await app.request("/words", { headers: { Authorization: "Bearer bad.token.here" } })).status).toBe(401);
  });

  it("adds, lists, rejects duplicates, shares rows across users", async () => {
    const t1 = await signup("w1");
    const t2 = await signup("w2");
    const spell = word("Happy");
    fetchMock.mockClear();

    const add = await post("/words", { spell: `  ${spell.toUpperCase()} ` }, t1);
    expect(add.status).toBe(201);
    expect(await add.json()).toEqual({
      word: {
        spell,
        partOfSpeech: "noun",
        definitions: ["def one", "def two"],
        synonyms: [["a", "b"], ["c"]],
        derivatives: ["stem", "stems"],
        example: "An example sentence.",
      },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0]![0])).toContain(`/api/v3/references/thesaurus/json/${spell}?key=mwkey`);
    expect(String(fetchMock.mock.calls[1]![0])).toContain(`/v4/word.json/${spell}/examples?`);

    const dup = await post("/words", { spell }, t1);
    expect(dup.status).toBe(409);
    expect(await dup.json()).toEqual({ error: "already_added" });

    const list = await app.request("/words", { headers: { Authorization: `Bearer ${t1}` } });
    expect(((await list.json()) as { words: { spell: string }[] }).words.map((w) => w.spell)).toEqual([spell]);

    fetchMock.mockClear();
    expect((await post("/words", { spell }, t2)).status).toBe(201);
    expect(fetchMock).not.toHaveBeenCalled(); // shared row, no upstream calls
    const list2 = await app.request("/words", { headers: { Authorization: `Bearer ${t2}` } });
    expect(((await list2.json()) as { words: unknown[] }).words).toHaveLength(1);
  });

  it("keeps added order", async () => {
    const t = await signup("order");
    const [a, b] = [word("Zeta"), word("Alpha")];
    await post("/words", { spell: a }, t);
    await post("/words", { spell: b }, t);
    const list = (await (await app.request("/words", { headers: { Authorization: `Bearer ${t}` } })).json()) as { words: { spell: string }[] };
    expect(list.words.map((w) => w.spell)).toEqual([a, b]);
  });

  it("404 when the dictionary has no entry", async () => {
    const t = await signup("nf");
    const res = await post("/words", { spell: "nosuchword" }, t);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
  });

  it("tolerates a missing example", async () => {
    const t = await signup("noex");
    fetchMock.mockImplementationOnce(async () => Response.json(mwFixture("verb")));
    fetchMock.mockImplementationOnce(async () => new Response("err", { status: 500 }));
    const res = await post("/words", { spell: word("Quiet") }, t);
    expect(res.status).toBe(201);
    expect(((await res.json()) as { word: { example: string } }).word.example).toBe("");
  });

  it("400 on empty spell", async () => {
    const t = await signup("empty");
    expect((await post("/words", { spell: "  " }, t)).status).toBe(400);
  });
});
