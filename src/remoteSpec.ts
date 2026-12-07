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

type BodyRead = { ok: true; text: string } | { ok: false; error: string };

/**
 * Read the body as text, and stop at `maxBytes`.
 *
 * A declared `content-length` over the cap is refused before a byte is read.
 * Without one — or when the host lies — the stream is read in chunks and
 * cancelled the moment the total passes the cap, so the tab never holds the
 * whole answer.
 */
async function readBoundedText(
  response: Response,
  maxBytes: number,
): Promise<BodyRead> {
  const tooBig = `the answer is over the ${maxBytes} byte limit`;
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) {
    return {
      ok: false,
      error: `the answer is ${declared} bytes, over the ${maxBytes} byte limit`,
    };
  }

  const body = response.body;
  if (!body || typeof body.getReader !== "function") {
    const text = await response.text();
    return new TextEncoder().encode(text).byteLength > maxBytes
      ? { ok: false, error: tooBig }
      : { ok: true, text };
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value || value.byteLength === 0) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return { ok: false, error: tooBig };
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(bytes) };
}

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
    const body = await readBoundedText(response, maxBytes);
    if (!body.ok) return body;
    try {
      return { ok: true, spec: JSON.parse(body.text) as unknown };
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
