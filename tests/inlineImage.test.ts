import { describe, it, expect, vi, afterEach } from "vitest";
import {
  INLINE_IMAGE_TIMEOUT_MS,
  MAX_INLINE_IMAGE_BYTES,
  inlineImageAsDataUrl,
} from "../src/inlineImage";

const SOURCE = "https://cdn.test/one.png";

/** A response that answers with one picture blob. */
function imageResponse(type = "image/png", bytes = 4): Response {
  return new Response(new Blob([new Uint8Array(bytes)], { type }), {
    status: 200,
    headers: { "content-type": type },
  });
}

/** A fetch that never answers, but rejects when its signal aborts. */
function hangingFetch(): typeof fetch {
  return vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        const error = new Error("aborted");
        error.name = "AbortError";
        reject(error);
      });
    });
  }) as unknown as typeof fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("inlineImageAsDataUrl limits", () => {
  it("inlines a picture as a data URL", async () => {
    const fetchStub = vi.fn(async () => imageResponse());
    vi.stubGlobal("fetch", fetchStub);
    const warnings: string[] = [];

    const result = await inlineImageAsDataUrl(SOURCE, warnings, {
      readAsDataUrl: async () => "data:image/png;base64,AAAA",
    });

    expect(result).toBe("data:image/png;base64,AAAA");
    expect(warnings).toEqual([]);
    expect(fetchStub).toHaveBeenCalledTimes(1);
  });

  it("gives up on a host that never answers and keeps the URL", async () => {
    vi.stubGlobal("fetch", hangingFetch());
    const warnings: string[] = [];

    const result = await inlineImageAsDataUrl(SOURCE, warnings, { timeoutMs: 20 });

    expect(result).toBe(SOURCE);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("could not inline");
    expect(warnings[0]).toContain("no answer within");
    expect(warnings[0]).toContain("used as-is");
  });

  it("stops when a newer apply aborts the download", async () => {
    vi.stubGlobal("fetch", hangingFetch());
    const warnings: string[] = [];
    const abort = new AbortController();

    const pending = inlineImageAsDataUrl(SOURCE, warnings, {
      signal: abort.signal,
      timeoutMs: INLINE_IMAGE_TIMEOUT_MS,
    });
    abort.abort();
    const result = await pending;

    expect(result).toBe(SOURCE);
    expect(warnings[0]).toContain("a newer apply replaced this one");
  });

  it("refuses an answer that declares itself too big, without reading it", async () => {
    const blob = vi.fn(async () => new Blob([]));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        headers: new Headers({ "content-length": String(MAX_INLINE_IMAGE_BYTES + 1) }),
        blob,
      })) as unknown as typeof fetch,
    );
    const warnings: string[] = [];

    const result = await inlineImageAsDataUrl(SOURCE, warnings, {
      readAsDataUrl: async () => "data:image/png;base64,AAAA",
    });

    expect(result).toBe(SOURCE);
    expect(blob).not.toHaveBeenCalled();
    expect(warnings[0]).toContain("over the");
    expect(warnings[0]).toContain(String(MAX_INLINE_IMAGE_BYTES));
  });

  it("refuses a body that turns out too big", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => imageResponse("image/png", 64)));
    const warnings: string[] = [];

    const result = await inlineImageAsDataUrl(SOURCE, warnings, { maxBytes: 8 });

    expect(result).toBe(SOURCE);
    expect(warnings[0]).toContain("over the 8 byte limit");
  });

  it("cancels a chunked picture at the cap, without buffering the whole answer", async () => {
    // No content-length: the only way to bound this body is to stop reading it.
    // 2000 kB of chunks would be buffered by `await response.blob()` before any
    // size check could refuse it.
    const state = { sent: 0, cancelled: false };
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (state.sent >= 2000) {
          controller.close();
          return;
        }
        state.sent += 1;
        controller.enqueue(new Uint8Array(1024));
      },
      cancel() {
        state.cancelled = true;
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(stream, { headers: { "content-type": "image/png" } })),
    );
    const warnings: string[] = [];

    const result = await inlineImageAsDataUrl(SOURCE, warnings, { maxBytes: 4096 });

    expect(result).toBe(SOURCE);
    expect(state.cancelled).toBe(true);
    expect(state.sent).toBeLessThan(20);
    expect(warnings[0]).toContain("over the 4096 byte limit");
  });

  it("refuses a response that is not a picture", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => imageResponse("text/html")));
    const warnings: string[] = [];

    const result = await inlineImageAsDataUrl(SOURCE, warnings, {
      readAsDataUrl: async () => "data:image/png;base64,AAAA",
    });

    expect(result).toBe(SOURCE);
    expect(warnings[0]).toContain("server sent text/html");
  });

  it("passes a source it cannot fetch through untouched", async () => {
    const fetchStub = vi.fn();
    vi.stubGlobal("fetch", fetchStub);
    const warnings: string[] = [];

    const result = await inlineImageAsDataUrl("data:image/png;base64,AAAA", warnings);

    expect(result).toBe("data:image/png;base64,AAAA");
    expect(warnings).toEqual([]);
    expect(fetchStub).not.toHaveBeenCalled();
  });
});
