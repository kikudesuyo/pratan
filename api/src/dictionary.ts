import type { Config } from "./config.js";

export type Word = {
  spell: string;
  partOfSpeech: string;
  definitions: string[];
  synonyms: string[][];
  derivatives: string[];
  example: string;
};

export type Dictionary = (spell: string) => Promise<Word | null>;

const TIMEOUT_MS = 5000;

const getJson = async (url: string): Promise<unknown> => {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`upstream ${res.status}`);
  return res.json();
};

type RawWord = {
  fl: string;
  shortdef: string[];
  meta: { stems: string[]; syns: string[][] };
};

// Same calls as the former browser code (src/services/merriamWebster, src/services/wordnik).
export const createDictionary =
  (cfg: Pick<Config, "mwApiKey" | "wordnikApiKey" | "mwBaseUrl" | "wordnikBaseUrl">): Dictionary =>
  async (spell) => {
    const w = encodeURIComponent(spell);
    const datas = (await getJson(
      `${cfg.mwBaseUrl}/api/v3/references/thesaurus/json/${w}?key=${encodeURIComponent(cfg.mwApiKey)}`
    )) as unknown[];
    const first = Array.isArray(datas) ? datas[0] : undefined;
    // Merriam-Webster returns [] or an array of suggestion strings when there is no entry
    if (!first || typeof first !== "object") return null;
    const raw = first as RawWord;

    let example = "";
    try {
      const ex = (await getJson(
        `${cfg.wordnikBaseUrl}/v4/word.json/${w}/examples?includeDuplicates=false&useCanonical=false&limit=3&api_key=${encodeURIComponent(cfg.wordnikApiKey)}`
      )) as { examples?: { text: string }[] };
      example = ex.examples?.[0]?.text ?? "";
    } catch {
      // an example is optional; do not fail the registration
    }

    return {
      spell,
      partOfSpeech: raw.fl ?? "",
      definitions: raw.shortdef ?? [],
      synonyms: raw.meta?.syns ?? [],
      derivatives: raw.meta?.stems ?? [],
      example,
    };
  };
