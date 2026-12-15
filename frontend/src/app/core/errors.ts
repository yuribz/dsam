/**
 * Turns an HttpClient error into a readable sentence. The API answers errors as
 * { "error": "..." }; with responseType 'blob' that JSON arrives as a Blob, so we read it.
 */
export async function describeError(err: unknown): Promise<string> {
  const e = err as { error?: unknown; message?: string };

  if (e?.error instanceof Blob) {
    try {
      const body = JSON.parse(await e.error.text());
      if (body?.error) return String(body.error);
    } catch {
      /* not JSON, fall through */
    }
  }
  if (e?.error && typeof e.error === 'object' && 'error' in e.error) {
    return String((e.error as { error: unknown }).error);
  }
  return e?.message ?? 'Unknown error';
}
