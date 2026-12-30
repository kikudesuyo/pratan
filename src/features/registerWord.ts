import { addWord } from "@/services/api";

export const registerWord = async (spell: string) => addWord(spell);
