import { env } from "@/env";
import useUserStore from "@/stores/user";
import { useWordsStore } from "@/stores/words";
import { PATHS } from "@/utils/constants/Paths";

const TOKEN_KEY = "pratan_token";

export type ApiErrorCode =
  | "invalid_credentials"
  | "password_reset_required"
  | "email_taken"
  | "already_added"
  | "not_found"
  | "unauthorized"
  | "invalid_request"
  | "network"
  | "unknown";

export class ApiError extends Error {
  code: ApiErrorCode;
  status: number;
  constructor(code: ApiErrorCode, status: number) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (token: string) =>
  localStorage.setItem(TOKEN_KEY, token);
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

const KNOWN: ApiErrorCode[] = [
  "invalid_credentials",
  "password_reset_required",
  "email_taken",
  "already_added",
  "not_found",
];

// 401 でログアウト扱いにする (ログイン失敗の 401 は除く)
const forceLogout = () => {
  clearToken();
  useUserStore.getState().clearUserId();
  useWordsStore.getState().setWords([]);
  if (window.location.pathname !== PATHS.LOGIN) {
    window.location.assign(PATHS.LOGIN);
  }
};

export const request = async <T>(
  path: string,
  options: { method?: string; body?: unknown; auth?: boolean } = {}
): Promise<T> => {
  const { method = "GET", body, auth = false } = options;
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (auth) {
    const token = getToken();
    if (token) headers["Authorization"] = `Bearer ${token}`;
  }
  let res: Response;
  try {
    res = await fetch(`${env.API_BASE_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("network", 0);
  }
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data as T;

  const code = (data as { error?: string }).error as ApiErrorCode | undefined;
  if (res.status === 401 && auth) {
    forceLogout();
    throw new ApiError("unauthorized", 401);
  }
  if (code && KNOWN.includes(code)) throw new ApiError(code, res.status);
  throw new ApiError(
    res.status === 400 ? "invalid_request" : "unknown",
    res.status
  );
};
