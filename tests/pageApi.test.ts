import { describe, it, expect, vi } from "vitest";
import { createImagePrinterApi, type PageApiState } from "../src/pageApi";
import { createCommittedPage } from "../src/pageSpecApply";
import { INITIAL_EDITOR_STATE } from "../src/types";
import type { ApplyResult } from "../src/pageSpec";
import type {
  ComprehensiveTemplate,
  EditorStates,
  LayoutMode,
} from "../src/types";

function result(layoutMode: LayoutMode): ApplyResult {
  return {
    ok: true,
    errors: [],
    warnings: [],
    applied: { layoutMode, cards: [], template: null, images: 0, texts: 0, qrCodes: 0 },
  };
}

function initialStates(): EditorStates {
  return {
    "top-left": { ...INITIAL_EDITOR_STATE },
    "top-right": { ...INITIAL_EDITOR_STATE },
    "bottom-left": { ...INITIAL_EDITOR_STATE },
    "bottom-right": { ...INITIAL_EDITOR_STATE },
  };
}

/**
 * A stand-in for the app.
 *
 * It copies the two facts that matter: an apply resolves the layout from the
 * committed-page store at call time, and the commit writes that store at once.
 * A render happens later, so no test here renders between two applies — that is
 * the case the old code got wrong. A handle that closed over one render would
 * answer with the first render's layout and nothing below would catch it.
 */
function makeApp() {
  const page = createCommittedPage({
    layoutMode: "current",
    canvasMargins: { top: 0, bottom: 0, left: 0, right: 0 },
    editorStates: initialStates(),
  });
  const state = {
    /** The layout each apply call saw when it started. */
    seen: [] as LayoutMode[],
    templates: [] as ComprehensiveTemplate[],
    builtIn: [] as ComprehensiveTemplate[],
  };

  const impl: PageApiState = {
    apply: vi.fn(async (spec: unknown) => {
      // Read at call time, like App.tsx does, not from a render.
      const seen = page.read().layoutMode;
      state.seen.push(seen);
      const value = spec as { template?: string; bad?: boolean } | null;
      if (value?.bad) {
        return {
          ok: false,
          nothingToApply: true,
          errors: ["spec.bad: nope"],
          warnings: [],
          applied: {
            layoutMode: page.read().layoutMode,
            cards: [],
            template: null,
            images: 0,
            texts: 0,
            qrCodes: 0,
          },
        } satisfies ApplyResult;
      }
      if (value?.template === "instax-3") {
        page.commit(
          {
            write: true,
            layoutMode: "4cards-portrait",
            base: "current",
            patches: {},
            qrDataUrls: {},
          },
          INITIAL_EDITOR_STATE,
        );
      }
      return result(page.read().layoutMode);
    }),
    get: () => ({ layoutMode: page.read().layoutMode }),
    page: () => page.read(),
    href: () => "https://printer.test/app/?keep=1",
    templates: () => state.templates,
    builtInTemplates: () => state.builtIn,
    saveTemplate: (template: ComprehensiveTemplate) => {
      const index = state.templates.findIndex((saved) => saved.name === template.name);
      if (index > -1) {
        state.templates = [...state.templates];
        state.templates[index] = template;
        return true;
      }
      state.templates = [template, ...state.templates];
      return false;
    },
  };

  return { state, page, read: () => impl };
}

const instaxTemplate = { name: "instax-3" } as ComprehensiveTemplate;

describe("one cached imagePrinter handle", () => {
  it("applies twice in one tick and the second call reads the page the first one committed", async () => {
    const app = makeApp();
    const cached = createImagePrinterApi(app.read);

    // No render between the calls: this is two awaits in one tick.
    await cached.apply({ template: "instax-3" });
    const second = await cached.apply({ images: ["a", "b", "c", "d"] });

    expect(app.state.seen).toEqual(["current", "4cards-portrait"]);
    // The second call must not map its pictures onto the old "current" layout.
    expect(second.applied.layoutMode).toBe("4cards-portrait");
  });

  it("reads the page it just committed in the same tick", async () => {
    const app = makeApp();
    const cached = createImagePrinterApi(app.read);

    expect(cached.get()).toEqual({ layoutMode: "current" });

    await cached.apply({ template: "instax-3" });

    expect(cached.get()).toEqual({ layoutMode: "4cards-portrait" });
  });

  it("builds a link from the page it just committed, in the same tick", async () => {
    const app = makeApp();
    const cached = createImagePrinterApi(app.read);

    await cached.apply({ template: "instax-3" });
    const link = cached.toUrl();

    expect(cached.specFromUrl(link).spec).toEqual({ layoutMode: "4cards-portrait" });
  });

  it("adopts a page state written by another path, so a later call sees it", async () => {
    const app = makeApp();
    const cached = createImagePrinterApi(app.read);

    // A Drive load or a template load writes React state, and the app adopts it.
    app.page.sync({
      layoutMode: "2x3",
      canvasMargins: { top: 0, bottom: 0, left: 0, right: 0 },
      editorStates: initialStates(),
    });

    await cached.apply({ images: ["a", "b"] });

    expect(app.state.seen).toEqual(["2x3"]);
  });

  it("lists the templates on offer now, not the ones at build time", () => {
    const app = makeApp();
    const cached = createImagePrinterApi(app.read);

    expect(cached.listTemplates()).toEqual({ comprehensive: [] });

    app.state.templates = [instaxTemplate];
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

    expect(app.read().apply).toHaveBeenCalledWith({ reset: true });
  });
});

describe("imagePrinter.saveTemplate", () => {
  it("saves the page as committed now, and the name can be named in a spec", async () => {
    const app = makeApp();
    const cached = createImagePrinterApi(app.read);

    const saved = await cached.saveTemplate("garage-sale");

    expect(saved.ok).toBe(true);
    expect(saved.name).toBe("garage-sale");
    expect(saved.errors).toEqual([]);
    expect(saved.saved).toEqual({
      layoutMode: "current",
      canvasMargins: { top: 0, bottom: 0, left: 0, right: 0 },
      cards: ["top-left"],
      texts: 0,
      qrCodes: 0,
      replaced: false,
    });
    expect(cached.listTemplates()).toEqual({ comprehensive: ["garage-sale"] });
  });

  it("applies the spec first, then saves the page that call made", async () => {
    const app = makeApp();
    const cached = createImagePrinterApi(app.read);

    const saved = await cached.saveTemplate("instax-page", { template: "instax-3" });

    expect(saved.ok).toBe(true);
    expect(saved.saved?.layoutMode).toBe("4cards-portrait");
    expect(saved.saved?.cards).toHaveLength(4);
    expect(app.state.templates[0].layoutMode).toBe("4cards-portrait");
  });

  it("saves nothing when the spec is refused", async () => {
    const app = makeApp();
    const cached = createImagePrinterApi(app.read);

    const saved = await cached.saveTemplate("bad-page", { bad: true });

    expect(saved.ok).toBe(false);
    expect(saved.errors).toEqual(["spec.bad: nope"]);
    expect(saved.saved).toBeUndefined();
    expect(app.state.templates).toEqual([]);
  });

  it("replaces a template with the same name, so the list holds one entry", async () => {
    const app = makeApp();
    const cached = createImagePrinterApi(app.read);

    const first = await cached.saveTemplate("same-name");
    const second = await cached.saveTemplate("same-name");

    expect(first.saved?.replaced).toBe(false);
    expect(second.saved?.replaced).toBe(true);
    expect(app.state.templates.filter((t) => t.name === "same-name")).toHaveLength(1);
  });

  it("refuses a blank name and a built-in name", async () => {
    const app = makeApp();
    const cached = createImagePrinterApi(app.read);

    const blank = await cached.saveTemplate("   ");
    expect(blank.ok).toBe(false);
    expect(blank.errors[0]).toContain("name:");

    app.state.builtIn = [instaxTemplate];
    const shadow = await cached.saveTemplate("Instax-3");
    expect(shadow.ok).toBe(false);
    expect(shadow.errors[0]).toContain("built-in");

    // Nothing was stored by either refused call.
    expect(app.state.templates).toEqual([]);
  });

  it("trims the name it stores", async () => {
    const app = makeApp();
    const cached = createImagePrinterApi(app.read);

    const saved = await cached.saveTemplate("  tidy  ");

    expect(saved.name).toBe("tidy");
    expect(app.state.templates[0].name).toBe("tidy");
  });
});
