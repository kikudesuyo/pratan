import { ApiError } from "@/services/api/client";

const MESSAGES: Record<string, string> = {
  password_reset_required: "Password reset required",
  email_taken: "This email is already registered",
  already_added: "This word is already in the list",
  not_found: "Word not found in the dictionary",
  invalid_credentials: "Invalid email or password",
  invalid_request: "Invalid input (password must be at least 8 characters)",
  network: "Network error",
};

export const toMessage = (e: unknown, fallback: string) =>
  e instanceof ApiError ? MESSAGES[e.code] ?? fallback : fallback;
