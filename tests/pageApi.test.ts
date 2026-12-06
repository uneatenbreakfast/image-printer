import { describe, it, expect, vi } from "vitest";
import { createImagePrinterApi, type PageApiState } from "../src/pageApi";
import type { ApplyResult } from "../src/pageSpec";
import type { ComprehensiveTemplate, LayoutMode } from "../src/types";

function result(layoutMode: LayoutMode): ApplyResult {
  return {
    ok: true,
    errors: [],
    warnings: [],
    applied: { layoutMode, cards: [], template: null, images: 0, texts: 0, qrCodes: 0 },
  };
}

/**
 * A stand-in for the app.
 *
 * It copies what React does: each render builds a new state object that closes
 * over that render's values. `rebuild()` is the next render. A handle that keeps
 * the first object therefore answers with the first render's layout, which is
 * the bug this file guards.
 */
function makeApp() {
  const state = {
    layoutMode: "current" as LayoutMode,
    /** The layout each apply call saw when it ran. */
    seen: [] as LayoutMode[],
    templates: [] as ComprehensiveTemplate[],
  };

  let impl: PageApiState;
  const rebuild = () => {
    const layoutNow = state.layoutMode;
    const templatesNow = state.templates;
    impl = {
      apply: vi.fn(async (spec: unknown) => {
        state.seen.push(layoutNow);
        const value = spec as { template?: string } | null;
        if (value?.template === "instax-3") state.layoutMode = "4cards-portrait";
        return result(state.layoutMode);
      }),
      get: () => ({ layoutMode: layoutNow }),
      href: () => "https://printer.test/app/?keep=1",
      templates: () => templatesNow,
    };
  };
  rebuild();

  return {
    state,
    rebuild,
    read: () => impl,
    applyMock: () => impl.apply as unknown as ReturnType<typeof vi.fn>,
  };
}

const instaxTemplate = { name: "instax-3" } as ComprehensiveTemplate;

describe("one cached imagePrinter handle", () => {
  it("applies twice through one reference and sees the layout the first call set", async () => {
    const app = makeApp();
    const cached = createImagePrinterApi(app.read);

    // A model or a console caches the handle, like this.
    await cached.apply({ template: "instax-3" });
    // The app re-rendered with the new layout; the handle must not care.
    app.rebuild();
    await cached.apply({ images: ["a", "b", "c", "d"] });

    expect(app.state.seen).toEqual(["current", "4cards-portrait"]);
  });

  it("reads the current page and the current address on every call", () => {
    const app = makeApp();
    const cached = createImagePrinterApi(app.read);

    expect(cached.get()).toEqual({ layoutMode: "current" });

    app.state.layoutMode = "4cards";
    app.rebuild();
    expect(cached.get()).toEqual({ layoutMode: "4cards" });

    expect(cached.toUrl()).toContain("page=");
  });

  it("lists the templates on offer now, not the ones at build time", () => {
    const app = makeApp();
    const cached = createImagePrinterApi(app.read);

    expect(cached.listTemplates()).toEqual({ comprehensive: [] });

    app.state.templates = [instaxTemplate];
    app.rebuild();
    expect(cached.listTemplates()).toEqual({ comprehensive: ["instax-3"] });
  });

  it("reads a spec out of a link against the current address", () => {
    const app = makeApp();
    const cached = createImagePrinterApi(app.read);

    expect(cached.specFromUrl().error).toContain("no ?page=");

    const link = cached.toUrl({ layoutMode: "2x3" });
    expect(cached.specFromUrl(link).spec).toEqual({ layoutMode: "2x3" });
  });

  it("resets through the apply of the app state", async () => {
    const app = makeApp();
    const cached = createImagePrinterApi(app.read);

    await cached.reset();

    expect(app.applyMock()).toHaveBeenCalledWith({ reset: true });
  });
});
