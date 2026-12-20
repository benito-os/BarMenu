/**
 * Turn a failed API call into a sentence for a toast.
 *
 * apiRequest throws an Error whose message is the raw response body. The
 * server answers errors as JSON, `{ "error": "...", "details": [...] }`, so
 * showing the message as-is puts braces and quotes in front of the owner.
 *
 * Preference: the first validation detail (it names the field and the fix),
 * then the server's `error` text, then the fallback.
 */
export function apiErrorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof Error) || !error.message) return fallback;
  try {
    const parsed = JSON.parse(error.message) as { error?: unknown; details?: unknown };
    if (Array.isArray(parsed.details)) {
      const first = parsed.details[0] as { message?: unknown } | undefined;
      if (first && typeof first.message === "string" && first.message.trim()) return first.message;
    }
    if (typeof parsed.error === "string" && parsed.error.trim()) return parsed.error;
    return fallback;
  } catch {
    // Not JSON. A short plain-text body is usable; HTML or a long dump is not.
    const text = error.message.trim();
    return text.length <= 200 && !text.startsWith("<") ? text : fallback;
  }
}
