export type Config = {
  databaseUrl: string;
  jwtSecret: string;
  mwApiKey: string;
  wordnikApiKey: string;
  allowedOrigins: string[];
  mwBaseUrl: string;
  wordnikBaseUrl: string;
};

export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config => {
  const need = (k: string): string => {
    const v = env[k];
    if (!v) throw new Error(`missing env: ${k}`);
    return v;
  };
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
  };
};
