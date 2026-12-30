import {
  createCipheriv,
  randomBytes,
  scrypt as scryptCb,
  timingSafeEqual,
  type ScryptOptions,
} from "node:crypto";

const scrypt = (
  password: string | Buffer,
  salt: Buffer,
  keylen: number,
  opts: ScryptOptions
): Promise<Buffer> =>
  new Promise((resolve, reject) =>
    scryptCb(password, salt, keylen, opts, (e, k) => (e ? reject(e) : resolve(k)))
  );

// Stored format: scrypt$N$r$p$<salt b64>$<hash b64>
const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 64;

export const hashPassword = async (password: string): Promise<string> => {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, KEYLEN, { N, r: R, p: P, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${N}$${R}$${P}$${salt.toString("base64")}$${key.toString("base64")}`;
};

export const verifyPassword = async (password: string, stored: string): Promise<boolean> => {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, salt, hash] = parts as [string, string, string, string, string, string];
  const expected = Buffer.from(hash, "base64");
  const key = await scrypt(password, Buffer.from(salt, "base64"), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: 256 * 1024 * 1024,
  });
  return key.length === expected.length && timingSafeEqual(key, expected);
};

// Accepts both standard and URL-safe base64 (CLI export vs Admin SDK export)
const b64 = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");

export type FirebaseScryptParams = {
  signerKey: string;
  saltSeparator: string;
  rounds: number;
  memCost: number;
};

/** Firebase modified scrypt (same as github.com/firebase/scrypt, firebase-scrypt npm). */
export const firebaseScryptHash = async (
  password: string,
  salt: string,
  p: FirebaseScryptParams
): Promise<string> => {
  const bSalt = Buffer.concat([b64(salt), b64(p.saltSeparator)]);
  const derived = await scrypt(password, bSalt, 32, {
    N: 2 ** p.memCost,
    r: p.rounds,
    p: 1,
    maxmem: 512 * 1024 * 1024,
  });
  const cipher = createCipheriv("aes-256-ctr", derived, Buffer.alloc(16, 0));
  return Buffer.concat([cipher.update(b64(p.signerKey)), cipher.final()]).toString("base64");
};

export const verifyFirebasePassword = async (
  password: string,
  salt: string,
  hash: string,
  p: FirebaseScryptParams
): Promise<boolean> => {
  const generated = b64(await firebaseScryptHash(password, salt, p));
  const known = b64(hash);
  return generated.length === known.length && timingSafeEqual(generated, known);
};
