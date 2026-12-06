import { describe, it, expect, vi } from "vitest";
import { loadPageSpecFromSearch } from "../src/specBootstrap";
import { encodeSpecParam } from "../src/pageSpec";
import { REMOTE_SPEC_TIMEOUT_MS } from "../src/remoteSpec";

/** A response that answers with one JSON body. */
function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** A host that accepts the connection and never answers. */
function hangingFetch(signals: (AbortSignal | undefined)[]): typeof fetch {
  return ((_input: RequestInfo | URL, init?: RequestInit) => {
    signals.push(init?.signal ?? undefined);
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("aborted", "AbortError"));
      });
    });
  }) as typeof fetch;
}

const REMOTE = "?specUrl=https%3A%2F%2Fcdn.test%2Fpage.json";

describe("loadPageSpecFromSearch", () => {
  it("does nothing when the address asks for nothing", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const result = await loadPageSpecFromSearch("?other=1", { fetchImpl });
    expect(result).toEqual({ kind: "none" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("returns the decoded inline spec", async () => {
    const spec = { layoutMode: "2x3", images: ["https://cdn.test/a.jpg"] };
    const result = await loadPageSpecFromSearch(`?page=${encodeSpecParam(spec)}`);
    expect(result).toEqual({ kind: "ready", spec, from: "inline" });
  });

  it("names a page value that is not base64url JSON, and loads nothing", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const result = await loadPageSpecFromSearch("?page=!!!not-base64!!!", { fetchImpl });
    expect(result.kind).toBe("failed");
    if (result.kind !== "failed") return;
    expect(result.message).toContain("not base64url-encoded JSON");
    expect(result.message).toContain("The page was not changed.");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("names a specUrl that is not http(s)", async () => {
    const result = await loadPageSpecFromSearch("?specUrl=ftp%3A%2F%2Fcdn.test%2Fp.json");
    expect(result.kind).toBe("failed");
    if (result.kind !== "failed") return;
    expect(result.message).toContain("is not an http(s) URL");
  });

  it("loads a hosted spec file and reports where it came from", async () => {
    const spec = { template: "instax-3", images: ["https://cdn.test/a.jpg"] };
    const fetchImpl = vi.fn(async () => jsonResponse(spec)) as unknown as typeof fetch;
    const result = await loadPageSpecFromSearch(REMOTE, { fetchImpl });
    expect(result).toEqual({ kind: "ready", spec, from: "remote" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("reports a 404 with the status, not a silent empty page", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response("not found", { status: 404 }),
    ) as unknown as typeof fetch;
    const result = await loadPageSpecFromSearch(REMOTE, { fetchImpl });
    expect(result.kind).toBe("failed");
    if (result.kind !== "failed") return;
    expect(result.message).toContain("The spec file did not load");
    expect(result.message).toContain("HTTP 404");
  });

  it("reports a body that is not JSON", async () => {
    const fetchImpl = vi.fn(
      async () => new Response("<html>login</html>", { status: 200 }),
    ) as unknown as typeof fetch;
    const result = await loadPageSpecFromSearch(REMOTE, { fetchImpl });
    expect(result.kind).toBe("failed");
    if (result.kind !== "failed") return;
    expect(result.message).toContain("the answer is not JSON");
  });

  it("gives up on a host that never answers, inside the deadline", async () => {
    const signals: (AbortSignal | undefined)[] = [];
    const started = Date.now();
    const result = await loadPageSpecFromSearch(REMOTE, {
      fetchImpl: hangingFetch(signals),
      timeoutMs: 40,
    });
    const elapsed = Date.now() - started;

    expect(result.kind).toBe("failed");
    if (result.kind !== "failed") return;
    expect(result.message).toContain("no answer within");
    expect(result.message).toContain("The page was not changed.");
    // The fetch was given a signal, and that signal was the one aborted.
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(true);
    expect(elapsed).toBeLessThan(1000);
  });

  it("bounds the remote fetch with the same deadline as a picture download", () => {
    expect(REMOTE_SPEC_TIMEOUT_MS).toBe(20_000);
  });
});
