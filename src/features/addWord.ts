import useUserStore from "@/stores/user";
import { useWordsStore } from "@/stores/words";
import { registerWord } from "@/features/registerWord";
import { addWord as addWordWithZustand } from "@/stores/words";
import { toMessage } from "@/services/api/errorMessage";

export const addWord = async (spell: string) => {
  const userId = useUserStore.getState().userId;
  const words = useWordsStore.getState().words;
  if (!userId) {
    console.error("User is not logged in");
    throw new Error("User is not logged in");
  }
  if (words.some((word) => word.spell.toLowerCase() === spell.toLowerCase())) {
    alert("This word is already in the list");
    throw new Error("This word is already in the list");
  }
  try {
    const word = await registerWord(spell);
    addWordWithZustand(word);
  } catch (e) {
    console.error(e);
    alert(toMessage(e, "Failed to add the word"));
    throw e;
  }
};
