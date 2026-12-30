export type Config = {
  databaseUrl: string;
  jwtSecret: string;
  mwApiKey: string;
  wordnikApiKey: string;
  allowedOrigins: string[];
  mwBaseUrl: string;
  wordnikBaseUrl: string;
  firebaseScrypt: {
    signerKey: string;
    saltSeparator: string;
    rounds: number;
    memCost: number;
  } | null;
};

export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config => {
  const need = (k: string): string => {
    const v = env[k];
    if (!v) throw new Error(`missing env: ${k}`);
    return v;
  };
  const { FIREBASE_SCRYPT_SIGNER_KEY: signerKey, FIREBASE_SCRYPT_SALT_SEPARATOR: saltSeparator } = env;
  const rounds = Number(env.FIREBASE_SCRYPT_ROUNDS);
  const memCost = Number(env.FIREBASE_SCRYPT_MEM_COST);
  const hasFirebase =
    !!signerKey &&
    !!saltSeparator &&
    env.FIREBASE_SCRYPT_ROUNDS !== undefined &&
    env.FIREBASE_SCRYPT_ROUNDS !== "" &&
    env.FIREBASE_SCRYPT_MEM_COST !== undefined &&
    env.FIREBASE_SCRYPT_MEM_COST !== "" &&
    Number.isInteger(rounds) &&
    Number.isInteger(memCost);
  return {
    databaseUrl: need("DATABASE_URL"),
    jwtSecret: need("JWT_SECRET"),
    mwApiKey: env.MW_API_KEY ?? "",
    wordnikApiKey: env.WORDNIK_API_KEY ?? "",
    allowedOrigins: (env.ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    // overridable so that tests / local runs can point at a mock server
    mwBaseUrl: env.MW_BASE_URL ?? "https://dictionaryapi.com",
    wordnikBaseUrl: env.WORDNIK_BASE_URL ?? "https://api.wordnik.com",
    firebaseScrypt: hasFirebase
      ? { signerKey: signerKey!, saltSeparator: saltSeparator!, rounds, memCost }
      : null,
  };
};
