export type Word = {
  spell: string;
  partOfSpeech: string;
  definitions: string[];
  synonyms: string[][];
  derivatives: string[];
  example: string;
};

export type Question = Pick<Word, "spell" | "example"> & {
  definition: string;
};
