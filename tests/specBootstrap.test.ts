import { describe, it, expect, vi } from "vitest";
import {
  applyBootstrappedSpec,
  linkApplyNotice,
  loadPageSpecFromSearch,
} from "../src/specBootstrap";
import { encodeSpecParam, type ApplyResult } from "../src/pageSpec";
import { supersededResult } from "../src/pageSpecApply";
import { MAX_SPEC_BYTES, REMOTE_SPEC_TIMEOUT_MS } from "../src/remoteSpec";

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

describe("linkApplyNotice", () => {
  const applyResult = (over: Partial<ApplyResult> = {}): ApplyResult => ({
    ok: true,
    nothingToApply: false,
    errors: [],
    warnings: [],
    applied: {
      layoutMode: "current",
      cards: [],
      template: null,
      images: 0,
      texts: 0,
      qrCodes: 0,
    },
    ...over,
  });

  it("says nothing for a clean apply", () => {
    expect(linkApplyNotice("inline", applyResult())).toBeNull();
    expect(linkApplyNotice("remote", applyResult())).toBeNull();
  });

  it("reports a warning-only apply, so the opener sees a page that will not print right", () => {
    // The documented example uses https://example.com/*.jpg, which is exactly
    // the host a browser cannot inline, so this is the common link result.
    const result = applyResult({
      applied: {
        layoutMode: "2x3",
        cards: ["top-left", "top-right"],
        template: null,
        images: 2,
        texts: 0,
        qrCodes: 0,
      },
      warnings: ["image https://example.com/a.jpg: could not inline (the host refused)"],
    });

    const notice = linkApplyNotice("inline", result);

    expect(notice).toContain("The link's spec was applied, with warnings.");
    expect(notice).toContain("could not inline");
    // The same sentence the panel prints for a manual apply.
    expect(notice).toContain("Applied to 2 card(s).");
  });

  it("names the errors of a failed apply", () => {
    const result = applyResult({
      ok: false,
      nothingToApply: true,
      errors: ["spec.images[0]: expected an http(s) URL"],
    });
    const notice = linkApplyNotice("inline", result);
    expect(notice).toContain("The link's spec was not fully applied.");
    expect(notice).toContain("spec.images[0]");
    expect(notice).toContain("Not applied.");
  });

  it("names the spec file, not the link, for a hosted spec", () => {
    const result = applyResult({
      ok: false,
      nothingToApply: true,
      errors: ["spec.layoutMode: expected one of current"],
    });
    expect(linkApplyNotice("remote", result)).toContain("The spec file was not fully applied.");
  });

  it("keeps a real write with problems out of the Not applied wording", () => {
    // A template alone rewrites the page with no card patch. The notice must
    // not call that a failure.
    const result = applyResult({
      ok: false,
      errors: ["spec.editors.top-left.scale: expected a number"],
      applied: {
        layoutMode: "4cards-portrait",
        cards: [],
        template: "instax-3",
        images: 0,
        texts: 0,
        qrCodes: 0,
      },
    });
    const notice = linkApplyNotice("inline", result);
    expect(notice).toContain("the page changed");
    expect(notice).not.toContain("Not applied.");
  });

  it("does not claim a write for an apply a newer call replaced", () => {
    // The label asked `errors.length` only before, so this result read "was
    // applied, with warnings" above "Not applied", and printed the supersede
    // warning twice.
    const result = supersededResult(
      applyResult({
        applied: {
          layoutMode: "4cards-portrait",
          cards: ["top-left", "top-right", "bottom-left", "bottom-right"],
          template: null,
          images: 4,
          texts: 0,
          qrCodes: 0,
        },
      }),
    );

    const notice = linkApplyNotice("inline", result);

    expect(notice).toBe(
      "The link's spec was not applied: a newer apply call replaced it.",
    );
    expect(notice).not.toContain("was applied, with warnings");
    expect(notice).not.toContain("Applied to 4 card(s).");
    // The fact appears once, not in the label and again in the details.
    expect(notice?.match(/newer apply call/g)).toHaveLength(1);
  });

  it("keeps a real warning beside the replaced sentence", () => {
    const result = supersededResult(
      applyResult({
        warnings: ["image https://example.com/a.jpg: could not inline (the host refused)"],
      }),
    );

    const notice = linkApplyNotice("remote", result);

    expect(notice).toContain("The spec file was not applied: a newer apply call replaced it.");
    expect(notice).toContain("could not inline");
    expect(notice?.match(/newer apply call/g)).toHaveLength(1);
  });

  it("reports a link that changed nothing, and does not call it applied", () => {
    const result = applyResult({ nothingToApply: true });

    const notice = linkApplyNotice("inline", result);

    expect(notice).toBe("The link's spec changed nothing. Nothing to apply.");
    expect(notice).not.toContain("was applied");
  });
});

describe("applyBootstrappedSpec", () => {
  const okResult: ApplyResult = {
    ok: true,
    nothingToApply: false,
    errors: [],
    warnings: [],
    applied: {
      layoutMode: "2x3",
      cards: ["top-left"],
      template: null,
      images: 0,
      texts: 0,
      qrCodes: 0,
    },
  };

  it("says nothing for a link that applied cleanly", async () => {
    const apply = vi.fn(async () => okResult);
    const notice = await applyBootstrappedSpec(
      { kind: "ready", spec: { layoutMode: "2x3" }, from: "inline" },
      apply,
    );
    expect(notice).toBeNull();
    expect(apply).toHaveBeenCalledWith({ layoutMode: "2x3" });
  });

  it("turns a rejection into a notice, so the opener always sees the failure", async () => {
    // The reported bug: `apply(...).then(...)` had no rejection handler, so a
    // throw inside apply left the page unchanged with no message at all.
    const apply = vi.fn(async () => {
      throw new Error(
        "Cannot read properties of undefined (reading 'includes')",
      );
    });

    const notice = await applyBootstrappedSpec(
      { kind: "ready", spec: { template: "broken" }, from: "inline" },
      apply,
    );

    expect(notice).toContain("The link's spec was not applied:");
    expect(notice).toContain("Cannot read properties of undefined");
    expect(notice).toContain("The page was not changed.");
  });

  it("names the spec file for a hosted link that throws", async () => {
    const notice = await applyBootstrappedSpec(
      { kind: "ready", spec: {}, from: "remote" },
      async () => {
        throw new Error("boom");
      },
    );
    expect(notice).toContain("The spec file was not applied: boom.");
  });

  it("does nothing when the address asked for nothing", async () => {
    const apply = vi.fn(async () => okResult);
    expect(await applyBootstrappedSpec({ kind: "none" }, apply)).toBeNull();
    expect(apply).not.toHaveBeenCalled();
  });

  it("does nothing for a link that failed before an apply could start", async () => {
    const apply = vi.fn(async () => okResult);
    const notice = await applyBootstrappedSpec(
      { kind: "failed", message: "The link was not used: bad value." },
      apply,
    );
    expect(notice).toBeNull();
    expect(apply).not.toHaveBeenCalled();
  });

  it("reports a replaced apply instead of calling it applied", async () => {
    const notice = await applyBootstrappedSpec(
      { kind: "ready", spec: {}, from: "inline" },
      async () => supersededResult(okResult),
    );
    expect(notice).toBe(
      "The link's spec was not applied: a newer apply call replaced it.",
    );
  });
});

describe("loadRemoteSpec size cap", () => {
  /** A response that declares a length over the cap and holds no body. */
  function declaredOversize(bytes: number): Response {
    return {
      ok: true,
      status: 200,
      headers: new Headers({ "content-length": String(bytes) }),
      body: null,
      text: async () => "{}",
      json: async () => ({}),
    } as unknown as Response;
  }

  it("refuses an answer that declares itself too big, before reading it", async () => {
    const fetchImpl = vi.fn(async () =>
      declaredOversize(MAX_SPEC_BYTES + 1),
    ) as unknown as typeof fetch;

    const result = await loadPageSpecFromSearch(REMOTE, { fetchImpl });

    expect(result.kind).toBe("failed");
    if (result.kind !== "failed") return;
    expect(result.message).toContain("The spec file did not load");
    expect(result.message).toContain(`${MAX_SPEC_BYTES} byte limit`);
    expect(result.message).toContain("The page was not changed.");
  });

  it("stops reading a body that passes the cap with no declared length", async () => {
    const fetchImpl = vi.fn(
      async () => new Response("x".repeat(5000)),
    ) as unknown as typeof fetch;

    const result = await loadPageSpecFromSearch(REMOTE, {
      fetchImpl,
      maxBytes: 256,
    });

    expect(result.kind).toBe("failed");
    if (result.kind !== "failed") return;
    expect(result.message).toContain("byte limit");
  });

  it("still loads a spec that fits the cap", async () => {
    const spec = { layoutMode: "2x3" };
    const fetchImpl = vi.fn(async () =>
      jsonResponse(spec),
    ) as unknown as typeof fetch;

    const result = await loadPageSpecFromSearch(REMOTE, {
      fetchImpl,
      maxBytes: 4096,
    });

    expect(result).toEqual({ kind: "ready", spec, from: "remote" });
  });

  it("keeps the cap well above a spec with four data: pictures", () => {
    expect(MAX_SPEC_BYTES).toBeGreaterThanOrEqual(512 * 1024);
  });
});
