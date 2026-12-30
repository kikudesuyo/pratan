import { request, setToken, clearToken } from "@/services/api/client";
import { Word } from "@/utils/types";

type AuthResponse = { token: string; user: { id: string; email: string } };

export const signup = async (email: string, password: string) => {
  const res = await request<AuthResponse>("/auth/signup", {
    method: "POST",
    body: { email, password },
  });
  setToken(res.token);
  return res.user;
};

export const login = async (email: string, password: string) => {
  const res = await request<AuthResponse>("/auth/login", {
    method: "POST",
    body: { email, password },
  });
  setToken(res.token);
  return res.user;
};

export const logout = () => clearToken();

export const listWords = async () => {
  const res = await request<{ words: Word[] }>("/words", { auth: true });
  return res.words;
};

export const addWord = async (spell: string) => {
  const res = await request<{ word: Word }>("/words", {
    method: "POST",
    body: { spell },
    auth: true,
  });
  return res.word;
};

export { ApiError } from "@/services/api/client";
export type { ApiErrorCode } from "@/services/api/client";
