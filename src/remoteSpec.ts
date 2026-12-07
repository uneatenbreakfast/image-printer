/**
 * Load a page spec from a hosted JSON file, with one deadline and one size cap.
 *
 * `?specUrl=https://…` points at a spec file. That fetch is bounded for the
 * same reason the picture downloads are (`src/inlineImage.ts`): one silent host
 * must not leave the page half-built with no message, and one hostile host must
 * not fill the tab. A host that accepts the connection and never answers is
 * aborted after `REMOTE_SPEC_TIMEOUT_MS`. A host that answers with more than
 * `MAX_SPEC_BYTES` is stopped at the cap instead of read into memory.
 *
 * Every failure comes back as a message. The caller shows it, so the person who
 * opened the link learns that the link failed instead of seeing an empty page.
 */

import { boundedBodyText, readBoundedBody } from "./boundedBody";
import { INLINE_IMAGE_TIMEOUT_MS } from "./inlineImage";

/** How long the spec file may take before the load gives up. One number. */
export const REMOTE_SPEC_TIMEOUT_MS = INLINE_IMAGE_TIMEOUT_MS;

/**
 * Largest spec file read.
 *
 * The cap fits a spec whose pictures are `http(s)` URLs, which is a few
 * kilobytes, plus small inlined thumbnails. It does not fit a spec with a real
 * photo inlined: base64 of one 800 KB photo is about 1.1 MB, already over the
 * cap. That is why a spec too big for a `?page=` link is told to use `http(s)`
 * image URLs or a direct apply, not to host the same JSON — the hosted file
 * would be refused here for the same reason.
 */
export const MAX_SPEC_BYTES = 1024 * 1024;

export interface RemoteSpecOptions {
  timeoutMs?: number;
  maxBytes?: number;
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
 * The answer must be `ok`, must fit the cap and must parse. A timeout, a 404, a
 * CORS block, an oversize body and a body that is not JSON all return
 * `{ ok: false, error }` and never throw.
 */
export async function loadRemoteSpec(
  url: string,
  options: RemoteSpecOptions = {},
): Promise<RemoteSpecLoad> {
  const timeoutMs = options.timeoutMs ?? REMOTE_SPEC_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? MAX_SPEC_BYTES;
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
    // The cap is enforced while the body arrives, by the same reader the
    // picture inliner uses. One rule for every network answer in this API.
    const body = await readBoundedBody(response, maxBytes);
    if (!body.ok) return body;
    try {
      return { ok: true, spec: JSON.parse(boundedBodyText(body)) as unknown };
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
