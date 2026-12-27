import { apiRequest } from "./queryClient";

/**
 * The filename in a `Content-Disposition` header. Only the last path segment is
 * kept, so a header can never name a directory.
 */
export function filenameFromContentDisposition(header: string | null, fallback: string): string {
  const match = header?.match(/;\s*filename\s*=\s*(?:"([^"]*)"|([^;]*))/i);
  const raw = (match?.[1] ?? match?.[2] ?? "").trim();
  const base = raw.split(/[/\\]/).pop() ?? "";
  return base && base !== "." && base !== ".." ? base : fallback;
}

/**
 * Save an API response as a file without leaving the page. A non-2xx answer
 * throws HttpError (from apiRequest) and nothing is saved.
 */
export async function downloadFile(url: string, fallbackName: string): Promise<void> {
  const response = await apiRequest("GET", url);
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filenameFromContentDisposition(response.headers.get("Content-Disposition"), fallbackName);
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Some browsers read the blob after click() returns.
  setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
}
