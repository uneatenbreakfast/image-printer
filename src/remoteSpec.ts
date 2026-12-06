/**
 * Load a page spec from a hosted JSON file, with one deadline.
 *
 * `?specUrl=https://…` points at a spec file. That fetch is bounded for the
 * same reason the picture downloads are (`src/inlineImage.ts`): one silent host
 * must not leave the page half-built with no message. A host that accepts the
 * connection and never answers is aborted after `REMOTE_SPEC_TIMEOUT_MS`.
 *
 * Every failure comes back as a message. The caller shows it, so the person who
 * opened the link learns that the link failed instead of seeing an empty page.
 */

import { INLINE_IMAGE_TIMEOUT_MS } from "./inlineImage";

/** How long the spec file may take before the load gives up. One number. */
export const REMOTE_SPEC_TIMEOUT_MS = INLINE_IMAGE_TIMEOUT_MS;

export interface RemoteSpecOptions {
  timeoutMs?: number;
  /** Tests pass a stub. The browser uses the global `fetch`. */
  fetchImpl?: typeof fetch;
}

/** A loaded spec, or the reason the load failed. */
export type RemoteSpecLoad =
  | { ok: true; spec: unknown }
  | { ok: false; error: string };

/**
 * Fetch `url` and parse it as JSON.
 *
 * The answer must be `ok` and must parse. A timeout, a 404, a CORS block and a
 * body that is not JSON all return `{ ok: false, error }` and never throw.
 */
export async function loadRemoteSpec(
  url: string,
  options: RemoteSpecOptions = {},
): Promise<RemoteSpecLoad> {
  const timeoutMs = options.timeoutMs ?? REMOTE_SPEC_TIMEOUT_MS;
  const doFetch = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await doFetch(url, { signal: controller.signal });
    if (!response.ok) return { ok: false, error: `the host answered HTTP ${response.status}` };
    try {
      return { ok: true, spec: (await response.json()) as unknown };
    } catch {
      return { ok: false, error: "the answer is not JSON" };
    }
  } catch (error) {
    if (timedOut) {
      return { ok: false, error: `no answer within ${Math.round(timeoutMs / 1000)} s` };
    }
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    clearTimeout(timer);
  }
}
