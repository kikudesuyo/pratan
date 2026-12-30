// Temporary one-off script: Firestore + Firebase Auth -> Neon. Delete after migration.
// Usage: DATABASE_URL=... node migrate.mjs --dry-run | --apply
// Optional env: FIREBASE_GCLOUD_ACCOUNT (default h.kiku1224@gmail.com), GCLOUD_ACCESS_TOKEN
import { execFileSync } from "node:child_process";
import pg from "pg";

const PROJECT = "pratan-714";
const ACCOUNT = process.env.FIREBASE_GCLOUD_ACCOUNT || "h.kiku1224@gmail.com";
const args = process.argv.slice(2);
const apply = args.includes("--apply");
const dry = args.includes("--dry-run");
if (apply === dry) {
  console.error("specify exactly one of --dry-run / --apply");
  process.exit(2);
}

const token =
  process.env.GCLOUD_ACCESS_TOKEN ||
  execFileSync("gcloud", ["auth", "print-access-token", `--account=${ACCOUNT}`], { encoding: "utf8" }).trim();
const headers = { Authorization: `Bearer ${token}`, "x-goog-user-project": PROJECT };

async function getJson(url) {
  const r = await fetch(url, { headers });
  if (!r.ok) throw new Error(`GET ${url.split("?")[0]} -> ${r.status}`);
  return r.json();
}

const maskEmail = (e) => e.replace(/^(.)[^@]*(@.*)$/, "$1***$2");

// ---- Firestore value decoding ----
function dec(v) {
  if (v == null) return undefined;
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("nullValue" in v) return null;
  if ("referenceValue" in v) return v.referenceValue;
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(dec);
  if ("mapValue" in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, dec(x)]));
  return undefined;
}
const decodeDoc = (d) => Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, dec(v)]));
const lastSeg = (p) => {
  const s = p.split("/").pop();
  try { return decodeURIComponent(s); } catch { return s; }
};

async function listCollection(name) {
  const out = [];
  let pageToken = "";
  do {
    const u = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/${name}?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`;
    const j = await getJson(u);
    for (const d of j.documents || []) out.push({ id: lastSeg(d.name), data: decodeDoc(d) });
    pageToken = j.nextPageToken || "";
  } while (pageToken);
  return out;
}

async function listAuthUsers() {
  const out = [];
  let pageToken = "";
  do {
    const u = `https://identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:batchGet?maxResults=500${pageToken ? `&nextPageToken=${encodeURIComponent(pageToken)}` : ""}`;
    const j = await getJson(u);
    out.push(...(j.users || []));
    pageToken = j.nextPageToken || "";
  } while (pageToken);
  return out;
}

// ---- Fetch & transform ----
const [authUsers, fsUsers, fsWords] = await Promise.all([listAuthUsers(), listCollection("users"), listCollection("words")]);

const dedupe = args.includes("--dedupe-empty-email");
const fsRefCount = new Map(fsUsers.map((u) => [u.id, (u.data.wordsRefs ?? []).length]));
const byEmail = new Map();
for (const u of authUsers) {
  if (!u.email) throw new Error("auth user without email");
  if (!u.passwordHash || !u.salt) throw new Error(`auth user ${maskEmail(u.email)} has no password hash`);
  const email = u.email.trim().toLowerCase();
  if (!byEmail.has(email)) byEmail.set(email, []);
  byEmail.get(email).push({ uid: u.localId, email, hash: u.passwordHash, salt: u.salt });
}
const users = [];
const seenEmail = new Map();
for (const [email, list] of byEmail) {
  let pick = list[0];
  if (list.length > 1) {
    // Duplicate emails stop the run unless explicitly allowed. With --dedupe-empty-email, at most one
    // account per email may own words (that one is kept); if none do, the smallest localId is kept.
    if (!dedupe) throw new Error(`duplicate email after normalization (${list.length} accounts): ${maskEmail(email)} (use --dedupe-empty-email to keep one)`);
    const withWords = list.filter((x) => (fsRefCount.get(x.uid) ?? 0) > 0);
    if (withWords.length > 1) throw new Error(`duplicate email with several word-owning accounts: ${maskEmail(email)}`);
    pick = withWords[0] ?? [...list].sort((a, b) => (a.uid < b.uid ? -1 : 1))[0];
    console.warn(`WARN: ${list.length} accounts share ${maskEmail(email)}; kept 1 (${withWords.length ? "owns words" : "none own words, smallest localId"}), dropped ${list.length - 1}`);
  }
  seenEmail.set(email, pick.uid);
  users.push(pick);
}

const strArr = (a) => (Array.isArray(a) ? a.map((x) => String(x).trim()).filter(Boolean) : []);
const words = new Map(); // spell -> word
const docIdToSpell = new Map();
for (const { id, data } of fsWords) {
  const spell = String(data.spell ?? id).trim().toLowerCase();
  if (!spell) { console.warn(`WARN: word doc with empty spell skipped`); continue; }
  const syn = data.synonyms && typeof data.synonyms === "object" ? data.synonyms : {};
  const groups = Object.keys(syn)
    .sort((a, b) => Number(a) - Number(b))
    .map((k) => strArr(syn[k]))
    .filter((g) => g.length > 0);
  const w = {
    spell,
    pos: String(data.partOfSpeech ?? "").trim(),
    example: String(data.example ?? "").trim(),
    defs: strArr(data.definitions),
    ders: strArr(data.derivatives),
    syns: groups,
  };
  docIdToSpell.set(id, spell);
  docIdToSpell.set(id.trim(), spell);
  if (words.has(spell)) {
    console.warn(`WARN: duplicate spell merged (${spell})`);
    const old = words.get(spell);
    if (w.defs.length > old.defs.length) words.set(spell, w);
  } else words.set(spell, w);
}

const userWords = []; // {uid, spell, idx}
const fsUserByUid = new Map(fsUsers.map((u) => [u.id, u.data]));
for (const u of users) {
  const refs = fsUserByUid.get(u.uid)?.wordsRefs ?? [];
  const seen = new Set();
  let idx = 0;
  for (const ref of refs) {
    const id = lastSeg(String(ref));
    const spell = docIdToSpell.get(id) ?? docIdToSpell.get(id.trim());
    if (!spell) { console.warn(`WARN: dangling word ref skipped (user ${maskEmail(u.email)})`); continue; }
    if (seen.has(spell)) { console.warn(`WARN: duplicate word ref skipped (user ${maskEmail(u.email)}, ${spell})`); continue; }
    seen.add(spell);
    userWords.push({ uid: u.uid, spell, idx: idx++ });
  }
}
const keptUids = new Set(users.map((u) => u.uid));
for (const id of fsUserByUid.keys()) if (!keptUids.has(id)) console.warn(`WARN: Firestore user doc not migrated (${fsRefCount.get(id)} refs)`);

const exp = { users: users.length, words: words.size, userWords: userWords.length };
console.log(`source: auth=${authUsers.length} fsUsers=${fsUsers.length} fsWords=${fsWords.length}`);
console.log(`expected: users=${exp.users} words=${exp.words} user_words=${exp.userWords}`);
for (const u of users) console.log(`  user ${maskEmail(u.email)}`);

if (dry) { console.log("dry-run: no writes"); process.exit(0); }

// ---- Apply ----
if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is required"); process.exit(2); }
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query("BEGIN");
  const uidToId = new Map();
  for (const u of users) {
    const r = await client.query(
      `INSERT INTO users (email, legacy_hash, legacy_salt, firebase_uid)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (firebase_uid) DO UPDATE SET email = EXCLUDED.email
       RETURNING id`,
      [u.email, u.hash, u.salt, u.uid],
    );
    uidToId.set(u.uid, r.rows[0].id);
  }
  // Note: users already migrated and having password_hash keep it; legacy_* only set on insert.
  const spellToId = new Map();
  for (const w of words.values()) {
    const r = await client.query(
      `INSERT INTO words (spell, part_of_speech, example) VALUES ($1,$2,$3)
       ON CONFLICT (spell) DO UPDATE SET part_of_speech = EXCLUDED.part_of_speech, example = EXCLUDED.example
       RETURNING id`,
      [w.spell, w.pos, w.example],
    );
    const id = r.rows[0].id;
    spellToId.set(w.spell, id);
    await client.query("DELETE FROM word_definitions WHERE word_id=$1", [id]);
    await client.query("DELETE FROM word_synonyms WHERE word_id=$1", [id]);
    await client.query("DELETE FROM word_derivatives WHERE word_id=$1", [id]);
    for (const [i, d] of w.defs.entries())
      await client.query("INSERT INTO word_definitions (word_id, position, definition) VALUES ($1,$2,$3)", [id, i, d]);
    for (const [i, d] of w.ders.entries())
      await client.query("INSERT INTO word_derivatives (word_id, position, derivative) VALUES ($1,$2,$3)", [id, i, d]);
    for (const [g, grp] of w.syns.entries())
      for (const [i, s] of grp.entries())
        await client.query("INSERT INTO word_synonyms (word_id, group_no, position, synonym) VALUES ($1,$2,$3,$4)", [id, g + 1, i, s]);
  }
  const base = Date.now();
  for (const uw of userWords) {
    await client.query(
      `INSERT INTO user_words (user_id, word_id, added_at) VALUES ($1,$2,$3)
       ON CONFLICT (user_id, word_id) DO UPDATE SET added_at = EXCLUDED.added_at`,
      [uidToId.get(uw.uid), spellToId.get(uw.spell), new Date(base + uw.idx * 1000)],
    );
  }
  await client.query("COMMIT");
  console.log("apply: committed");

  // ---- Verify ----
  const uids = users.map((u) => u.uid);
  const spells = [...words.keys()];
  const q = async (sql, p) => Number((await client.query(sql, p)).rows[0].n);
  const act = {
    users: await q("SELECT count(*) n FROM users WHERE firebase_uid = ANY($1)", [uids]),
    words: await q("SELECT count(*) n FROM words WHERE spell = ANY($1)", [spells]),
    userWords: await q("SELECT count(*) n FROM user_words uw JOIN users u ON u.id=uw.user_id WHERE u.firebase_uid = ANY($1)", [uids]),
    noDefs: await q(
      "SELECT count(*) n FROM words w WHERE w.spell = ANY($1) AND NOT EXISTS (SELECT 1 FROM word_definitions d WHERE d.word_id=w.id)", [spells]),
  };
  const expNoDefs = [...words.values()].filter((w) => w.defs.length === 0).length;
  console.log(`actual:   users=${act.users} words=${act.words} user_words=${act.userWords} words_without_definitions=${act.noDefs}`);
  const bad = [];
  if (act.users !== exp.users) bad.push("users");
  if (act.words !== exp.words) bad.push("words");
  if (act.userWords !== exp.userWords) bad.push("user_words");
  if (act.noDefs !== 0) bad.push(`words without definitions (source has ${expNoDefs})`);
  if (bad.length) { console.error(`VERIFY FAILED: ${bad.join(", ")}`); process.exitCode = 1; }
  else console.log("VERIFY OK");
} catch (e) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("apply failed:", e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
