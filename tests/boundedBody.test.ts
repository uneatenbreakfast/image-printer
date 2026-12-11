import { describe, it, expect } from "vitest";
import {
  readBoundedBody,
  boundedBodyText,
  boundedBodyBlob,
  overByteLimit,
} from "../src/boundedBody";

/** A body that arrives in chunks, and records how many were sent and cancelled. */
function chunkedResponse(chunkBytes: number, chunkCount: number) {
  const state = { sent: 0, cancelled: false };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (state.sent >= chunkCount) {
        controller.close();
        return;
      }
      state.sent += 1;
      controller.enqueue(new Uint8Array(chunkBytes));
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { state, response: new Response(stream) };
}

describe("readBoundedBody", () => {
  it("refuses a declared length over the cap before reading the body", async () => {
    const response = {
      ok: true,
      headers: new Headers({ "content-length": "4096" }),
      body: null,
      arrayBuffer: async () => {
        throw new Error("the body was read");
      },
    } as unknown as Response;

    const result = await readBoundedBody(response, 1024);

    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error).toBe(overByteLimit(4096, 1024));
  });

  it("cancels a chunked body at the cap instead of buffering the whole answer", async () => {
    // 1000 chunks of 64 bytes is 64 kB, far over the cap. A reader that took the
    // whole body first would send all 1000.
    const { state, response } = chunkedResponse(64, 1000);

    const result = await readBoundedBody(response, 100);

    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error).toContain("over the 100 byte limit");
    expect(state.cancelled).toBe(true);
    expect(state.sent).toBeLessThan(10);
  });

  it("keeps a body that fits, and decodes it as text", async () => {
    const response = new Response('{"layoutMode":"2x3"}', {
      headers: { "content-type": "application/json" },
    });

    const result = await readBoundedBody(response, 1024);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.byteLength).toBe(20);
    expect(boundedBodyText(result)).toBe('{"layoutMode":"2x3"}');
  });

  it("reads a response with no stream once, then applies the same cap", async () => {
    const small = {
      headers: new Headers(),
      body: null,
      arrayBuffer: async () => new TextEncoder().encode("ok").buffer,
    } as unknown as Response;
    const big = {
      headers: new Headers(),
      body: null,
      arrayBuffer: async () => new Uint8Array(4096).buffer,
    } as unknown as Response;

    const kept = await readBoundedBody(small, 1024);
    const refused = await readBoundedBody(big, 1024);

    expect(kept.ok).toBe(true);
    expect(kept.ok && boundedBodyText(kept)).toBe("ok");
    expect(refused.ok).toBe(false);
    expect(refused.ok === false && refused.error).toContain("over the 1024 byte limit");
  });
});

describe("boundedBodyBlob", () => {
  it("builds a blob of the declared type from the chunks", async () => {
    const body = await readBoundedBody(new Response(new Uint8Array(4)), 1024);
    expect(body.ok).toBe(true);
    if (!body.ok) return;

    const blob = boundedBodyBlob(body, "image/png");

    expect(blob.type).toBe("image/png");
    expect(blob.size).toBe(4);
  });
});
