import { describe, it, expect, vi } from "vitest";
import { createImagePrinterApi, type PageApiState } from "../src/pageApi";
import { templateApiState } from "../src/appWiring";
import { createCommittedPage, statesFromTemplate } from "../src/pageSpecApply";
import { createTemplateStore, type TemplateStore } from "../src/templateStore";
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
 * It copies the facts that decide the contract:
 *
 * - an apply resolves the layout from the committed-page store at call time,
 *   and the commit writes that store at once;
 * - the saved templates live in a `TemplateStore`, and the API's template
 *   calls come from `templateApiState` — the same function `App` uses. A test
 *   cannot stand in a live array the real app never had.
 * - a render is a separate step. `state.templates` is the list the last render
 *   saw and it advances only when the test calls `render()`, so a read that
 *   comes from the render closure is one paint behind. That is the case the
 *   old code got wrong: `saveTemplate(name)` then `listTemplates()` or
 *   `apply({template: name})` in one tick answered "not found".
 */
function makeApp(seed: ComprehensiveTemplate[] = [], builtInTemplates: ComprehensiveTemplate[] = []) {
  const page = createCommittedPage({
    layoutMode: "current",
    canvasMargins: { top: 0, bottom: 0, left: 0, right: 0 },
    editorStates: initialStates(),
  });
  const builtIn = builtInTemplates;
  const state = {
    /** The layout each apply call saw when it started. */
    seen: [] as LayoutMode[],
    /** The template list the last render saw. Only `render()` moves it. */
    templates: [] as ComprehensiveTemplate[],
    builtIn,
    /** How many times the store asked for the list to be saved and drawn. */
    notified: 0,
    /** The list the last `onChange` reported. */
    persisted: [] as ComprehensiveTemplate[],
  };
  const store: TemplateStore = createTemplateStore(builtIn, seed, (userTemplates) => {
    // App saves this list to localStorage and asks React to draw it.
    state.notified += 1;
    state.persisted = userTemplates;
  });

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
      if (value?.template !== undefined) {
        // The resolver reads the list it is given at call time, so a template
        // saved earlier in this tick is found.
        const named = store.read().find((template) => template.name === value.template);
        if (!named) {
          return {
            ok: false,
            nothingToApply: true,
            errors: [`template "${value.template}": not found`],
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
        page.commit(
          {
            write: true,
            layoutMode: named.layoutMode,
            base: "template",
            baseStates: statesFromTemplate(named),
            baseMargins: named.canvasMargins,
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
    // The same three calls the app publishes: store reads, store writes.
    ...templateApiState(store),
  };

  return {
    state,
    page,
    store,
    /** The paint: the list a render would read advances now. */
    render: () => {
      state.templates = store.read();
    },
    read: () => impl,
  };
}

const instaxTemplate = {
  name: "instax-3",
  layoutMode: "4cards-portrait",
  canvasMargins: { top: 1, bottom: 2, left: 3, right: 4 },
  editorStates: initialStates(),
  createdAt: "2024-05-01T00:00:00.000Z",
} as ComprehensiveTemplate;

describe("one cached imagePrinter handle", () => {
  it("applies twice in one tick and the second call reads the page the first one committed", async () => {
    const app = makeApp([instaxTemplate]);
    const cached = createImagePrinterApi(app.read);

    // No render between the calls: this is two awaits in one tick.
    await cached.apply({ template: "instax-3" });
    const second = await cached.apply({ images: ["a", "b", "c", "d"] });

    expect(app.state.seen).toEqual(["current", "4cards-portrait"]);
    // The second call must not map its pictures onto the old "current" layout.
    expect(second.applied.layoutMode).toBe("4cards-portrait");
  });

  it("reads the page it just committed in the same tick", async () => {
    const app = makeApp([instaxTemplate]);
    const cached = createImagePrinterApi(app.read);

    expect(cached.get()).toEqual({ layoutMode: "current" });

    await cached.apply({ template: "instax-3" });

    expect(cached.get()).toEqual({ layoutMode: "4cards-portrait" });
  });

  it("builds a link from the page it just committed, in the same tick", async () => {
    const app = makeApp([instaxTemplate]);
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

describe("the templates the API reads", () => {
  it("lists the templates on offer now, not the ones at build time", () => {
    const app = makeApp();
    const cached = createImagePrinterApi(app.read);

    expect(cached.listTemplates()).toEqual({ comprehensive: [] });

    app.store.save(instaxTemplate);
    expect(cached.listTemplates()).toEqual({ comprehensive: ["instax-3"] });
  });

  it("models the render boundary: a save reaches the store before the paint", async () => {
    const app = makeApp();
    const cached = createImagePrinterApi(app.read);

    await cached.saveTemplate("garage-sale");

    // The render has not run, so the list a render would read is still empty.
    // The API must read the store, not that list.
    expect(app.state.templates).toEqual([]);
    expect(cached.listTemplates()).toEqual({ comprehensive: ["garage-sale"] });

    app.render();
    expect(app.state.templates.map((template) => template.name)).toEqual(["garage-sale"]);
  });

  it("names a template it saved in the same tick", async () => {
    const app = makeApp([instaxTemplate]);
    const cached = createImagePrinterApi(app.read);

    // Save a four-card page, then name that name at once, with no paint.
    const saved = await cached.saveTemplate("four-up", { template: "instax-3" });
    expect(saved.ok).toBe(true);

    const applied = await cached.apply({ template: "four-up" });

    expect(app.state.templates).toEqual([]);
    expect(applied.ok).toBe(true);
    expect(applied.applied.layoutMode).toBe("4cards-portrait");
  });

  it("asks for the saved list to be written and drawn, once per save", async () => {
    const app = makeApp();
    const cached = createImagePrinterApi(app.read);

    await cached.saveTemplate("garage-sale");

    // The API path goes through the store, and the store owns the persist and
    // the redraw. A save that skipped this would keep the name in memory only:
    // the controls list would not show it and a reload would lose it.
    expect(app.state.notified).toBe(1);
    expect(app.state.persisted.map((template) => template.name)).toEqual(["garage-sale"]);
  });

  it("reports a template it cannot find, with the names it does know", async () => {
    const app = makeApp([instaxTemplate]);
    const cached = createImagePrinterApi(app.read);

    const applied = await cached.apply({ template: "nope" });

    expect(applied.ok).toBe(false);
    expect(applied.errors).toEqual(['template "nope": not found']);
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
    const app = makeApp([instaxTemplate]);
    const cached = createImagePrinterApi(app.read);

    const saved = await cached.saveTemplate("instax-page", { template: "instax-3" });

    expect(saved.ok).toBe(true);
    expect(saved.saved?.layoutMode).toBe("4cards-portrait");
    expect(saved.saved?.cards).toHaveLength(4);
    expect(app.store.read()[0].layoutMode).toBe("4cards-portrait");
  });

  it("saves nothing when the spec is refused", async () => {
    const app = makeApp();
    const cached = createImagePrinterApi(app.read);

    const saved = await cached.saveTemplate("bad-page", { bad: true });

    expect(saved.ok).toBe(false);
    expect(saved.errors).toEqual(["spec.bad: nope"]);
    expect(saved.saved).toBeUndefined();
    expect(app.store.read()).toEqual([]);
  });

  it("replaces a template with the same name, so the list holds one entry", async () => {
    const app = makeApp();
    const cached = createImagePrinterApi(app.read);

    const first = await cached.saveTemplate("same-name");
    const second = await cached.saveTemplate("same-name");

    expect(first.saved?.replaced).toBe(false);
    expect(second.saved?.replaced).toBe(true);
    expect(app.store.read().filter((t) => t.name === "same-name")).toHaveLength(1);
  });

  it("refuses a blank name and a built-in name", async () => {
    const app = makeApp([], [instaxTemplate]);
    const cached = createImagePrinterApi(app.read);

    const blank = await cached.saveTemplate("   ");
    expect(blank.ok).toBe(false);
    expect(blank.errors[0]).toContain("name:");

    const shadow = await cached.saveTemplate("Instax-3");
    expect(shadow.ok).toBe(false);
    expect(shadow.errors[0]).toContain("built-in");

    // Nothing was stored by either refused call.
    expect(app.store.userTemplates()).toEqual([]);
  });

  it("trims the name it stores", async () => {
    const app = makeApp();
    const cached = createImagePrinterApi(app.read);

    const saved = await cached.saveTemplate("  tidy  ");

    expect(saved.name).toBe("tidy");
    expect(app.store.read()[0].name).toBe("tidy");
  });
});
