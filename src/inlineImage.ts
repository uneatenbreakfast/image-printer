/**
 * Inline a remote picture as a data URL, with limits.
 *
 * The print canvas needs its pictures inside the document, so `http(s)` sources
 * are fetched and turned into data URLs. That fetch is bounded, because one
 * silent host must not hold an apply open:
 *
 * - a timeout aborts the download and keeps the URL, with a warning;
 * - the caller's signal aborts it when a newer apply starts;
 * - an oversize answer is refused instead of read into memory — the cap is
 *   enforced chunk by chunk while the body arrives, by `src/boundedBody.ts`.
 *
 * Every failure keeps the plain URL. The page still shows the picture, and the
 * warning says that printing may fail.
 */

import { boundedBodyBlob, readBoundedBody } from "./boundedBody";

/** How long one picture may take before the apply gives up on inlining it. */
export const INLINE_IMAGE_TIMEOUT_MS = 20_000;

/** Largest picture read into a data URL. A print card needs far less. */
export const MAX_INLINE_IMAGE_BYTES = 15 * 1024 * 1024;

export interface InlineImageOptions {
  /** Aborts the download. The apply passes the signal of its own call. */
  signal?: AbortSignal;
  timeoutMs?: number;
  maxBytes?: number;
  /** Reads the blob as a data URL. Tests override this; browsers use FileReader. */
  readAsDataUrl?: (blob: Blob) => Promise<string>;
}

/** Turn a blob into a `data:` URL. */
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsDataURL(blob);
  });
}

/**
 * Fetch `source` and return a data URL.
 *
 * Returns `source` unchanged when it is not `http(s)`, and on any failure —
 * after it pushes one warning that names the real cause.
 */
export async function inlineImageAsDataUrl(
  source: string,
  warnings: string[],
  options: InlineImageOptions = {},
): Promise<string> {
  if (!/^https?:/i.test(source)) return source;

  const timeoutMs = options.timeoutMs ?? INLINE_IMAGE_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? MAX_INLINE_IMAGE_BYTES;
  const readAsDataUrl = options.readAsDataUrl ?? blobToDataUrl;
  const outer = options.signal;
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const cancel = () => controller.abort();
  if (outer?.aborted) controller.abort();
  else outer?.addEventListener("abort", cancel);

  try {
    const response = await fetch(source, { mode: "cors", signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    // The cap is enforced while the body arrives, by the same reader the
    // hosted spec loader uses. `await response.blob()` read the whole answer
    // first, so a host that sends no `content-length` could fill the tab
    // before the `blob.size` check ran.
    const body = await readBoundedBody(response, maxBytes);
    if (!body.ok) throw new Error(body.error);
    const type = (response.headers.get("content-type") ?? "")
      .split(";")[0]
      .trim()
      .toLowerCase();
    if (!type.startsWith("image/")) {
      throw new Error(`server sent ${type || "an unknown type"}`);
    }
    return await readAsDataUrl(boundedBodyBlob(body, type));
  } catch (error) {
    const reason = timedOut
      ? `no answer within ${Math.round(timeoutMs / 1000)} s`
      : outer?.aborted
        ? "a newer apply replaced this one"
        : error instanceof Error
          ? error.message
          : String(error);
    warnings.push(
      `image ${source}: could not inline (${reason}) — used as-is, so printing may fail`,
    );
    return source;
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", cancel);
  }
}

