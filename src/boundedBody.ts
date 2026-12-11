/**
 * One bounded body read, shared by every network answer in the page API.
 *
 * Two callers download a body from a host this app does not control: the
 * picture inliner (`src/inlineImage.ts`) and the hosted spec loader
 * (`src/remoteSpec.ts`). Both must stop at a byte cap *while the body arrives*,
 * not after it is in memory. A host that declares no `content-length` can send
 * 500 MB in chunks, and `await response.blob()` would hold all of it before the
 * `blob.size` check ever ran.
 *
 * So the rule lives here, once:
 *
 * - a declared `content-length` over the cap is refused before a byte is read;
 * - otherwise the stream is read in chunks and cancelled the moment the total
 *   passes the cap, so the tab never holds the whole answer;
 * - a `Response` with no readable stream is read once and then checked, which
 *   keeps old stand-ins working.
 *
 * The caller decides what the bytes mean: text for a spec, a blob for a picture.
 */

/** A body that fits the cap, as the chunks it arrived in. */
export interface BoundedBodyBytes {
  ok: true;
  /** The chunks in arrival order. Join them only when the caller needs one buffer. */
  chunks: Uint8Array[];
  byteLength: number;
}

/** A body that does not fit the cap, or could not be read. */
export interface BoundedBodyError {
  ok: false;
  error: string;
}

export type BoundedBody = BoundedBodyBytes | BoundedBodyError;

/** The one sentence both callers report for an oversized answer. */
export function overByteLimit(byteLength: number, maxBytes: number): string {
  return `the answer is ${byteLength} bytes, over the ${maxBytes} byte limit`;
}

/**
 * Read `response` and stop at `maxBytes`.
 *
 * Never throws for a size problem: an oversize answer comes back as
 * `{ ok: false, error }` so the caller can report it the same way it reports a
 * 404 or a CORS block.
 */
export async function readBoundedBody(
  response: Response,
  maxBytes: number,
): Promise<BoundedBody> {
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { ok: false, error: overByteLimit(declared, maxBytes) };
  }

  const body = response.body;
  if (!body || typeof body.getReader !== "function") {
    // No stream to cancel — an older response stand-in, or a body already
    // consumed. Read it once, then apply the same cap.
    const buffer = new Uint8Array(await response.arrayBuffer());
    return buffer.byteLength > maxBytes
      ? { ok: false, error: overByteLimit(buffer.byteLength, maxBytes) }
      : { ok: true, chunks: buffer.byteLength ? [buffer] : [], byteLength: buffer.byteLength };
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        // Cancel the download now: the rest of the answer is never buffered.
        await reader.cancel().catch(() => undefined);
        return { ok: false, error: overByteLimit(total, maxBytes) };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock?.();
  }

  return { ok: true, chunks, byteLength: total };
}

/** Decode a bounded body as UTF-8 text, without joining the chunks first. */
export function boundedBodyText(body: BoundedBodyBytes): string {
  const decoder = new TextDecoder();
  let text = "";
  for (const chunk of body.chunks) text += decoder.decode(chunk, { stream: true });
  return text + decoder.decode();
}

/** Build a `Blob` of `type` from a bounded body, for the picture reader. */
export function boundedBodyBlob(body: BoundedBodyBytes, type: string): Blob {
  return new Blob(body.chunks as BlobPart[], { type });
}
