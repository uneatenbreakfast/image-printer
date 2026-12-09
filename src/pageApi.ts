/**
 * The `window.imagePrinter` handle.
 *
 * One handle is built for the life of the page and it is never replaced. Every
 * method reads the app state at call time through `read()`, so a caller can
 * cache the handle — `const p = window.imagePrinter` — and still see the page
 * as it is now. A handle that closed over one render used to answer with the
 * layout and the cards of that render: a second `apply` after a template change
 * mapped its pictures onto the old layout.
 */
import {
  API_HELP,
  LAYOUT_SLOTS,
  buildSpecUrl,
  specSourceFor,
  templateNameError,
  type ApplyResult,
} from "./pageSpec";
import { comprehensiveTemplateFrom, type CommittedPage } from "./pageSpecApply";
import type {
  CanvasMargins,
  ComprehensiveTemplate,
  LayoutMode,
  Slot,
} from "./types";

/** What `saveTemplate` wrote, so a caller can report it without reading again. */
export interface SavedTemplateSummary {
  layoutMode: LayoutMode;
  canvasMargins: CanvasMargins;
  cards: Slot[];
  texts: number;
  qrCodes: number;
  /** True when a template with that name was replaced. */
  replaced: boolean;
}

/** The answer of `imagePrinter.saveTemplate`. */
export interface SaveTemplateResult {
  ok: boolean;
  name: string;
  errors: string[];
  warnings: string[];
  saved?: SavedTemplateSummary;
}

/** The app state the handle reads, resolved fresh on every call. */
export interface PageApiState {
  /** Apply a spec and write the page. */
  apply: (spec: unknown) => Promise<ApplyResult>;
  /** The current page as a spec. */
  get: () => unknown;
  /** The page as committed now, with the pictures it holds. */
  page: () => CommittedPage;
  /** Address of the page now, used to build and read share links. */
  href: () => string;
  /** Comprehensive templates on offer now. */
  templates: () => ComprehensiveTemplate[];
  /** The built-in templates, which a save may not overwrite. */
  builtInTemplates: () => ComprehensiveTemplate[];
  /** Store that template, replacing one with the same name. True when it did. */
  saveTemplate: (template: ComprehensiveTemplate) => boolean;
}

export interface SpecFromUrlResult {
  spec?: unknown;
  error?: string;
}

/** What `window.imagePrinter` offers. Documented in docs/PAGE_API.md. */
export interface ImagePrinterApi {
  version: number;
  apply: (spec: unknown) => Promise<ApplyResult>;
  set: (spec: unknown) => Promise<ApplyResult>;
  get: () => unknown;
  toUrl: (spec?: unknown) => string;
  specFromUrl: (url?: string) => SpecFromUrlResult;
  listTemplates: () => { comprehensive: string[] };
  saveTemplate: (name: string, spec?: unknown) => Promise<SaveTemplateResult>;
  reset: () => Promise<ApplyResult>;
  help: () => string;
}

function saveFailure(name: string, errors: string[], warnings: string[] = []): SaveTemplateResult {
  return { ok: false, name, errors, warnings };
}

/**
 * Build the handle once. `read` returns the state as it is at call time, so the
 * handle stays valid across renders, template changes and layout switches.
 */
export function createImagePrinterApi(read: () => PageApiState): ImagePrinterApi {
  return {
    version: 1,
    apply: (spec) => read().apply(spec),
    set: (spec) => read().apply(spec),
    get: () => read().get(),
    toUrl: (spec) => {
      const state = read();
      const built = buildSpecUrl(state.href(), spec ?? state.get());
      if (!built.url) throw new Error(built.error ?? "could not build a link");
      return built.url;
    },
    specFromUrl: (url) => {
      const state = read();
      const target = url ? new URL(url, state.href()) : new URL(state.href());
      const source = specSourceFor(target.search);
      switch (source.kind) {
        case "inline":
          return { spec: source.spec };
        case "broken":
          return { spec: undefined, error: source.error };
        case "remote":
          return {
            spec: undefined,
            error: `remote spec: fetch ${source.url} and apply the JSON`,
          };
        default:
          return { spec: undefined, error: "no ?page= or ?specUrl= in that URL" };
      }
    },
    // Only comprehensive templates can be named in spec.template, so only
    // those are listed. A saved single-card template is not a page template.
    listTemplates: () => ({
      comprehensive: read()
        .templates()
        .map((template) => template.name),
    }),
    /**
     * Save the page as a comprehensive template, so `spec.template` can name it
     * and the controls list shows it after a reload.
     *
     * `spec` is optional: with one, this is "apply, then save", and a spec that
     * fails or loses to a newer call saves nothing. Without one, the page as
     * committed now is saved. A built-in name is refused, because a second
     * template with one name would list twice and the built-in would be
     * unreachable.
     */
    saveTemplate: async (name, spec) => {
      const clean = typeof name === "string" ? name.trim() : "";
      const refused = templateNameError(
        clean,
        read().builtInTemplates().map((template) => template.name),
      );
      if (refused) return saveFailure(clean, [refused]);

      let warnings: string[] = [];
      if (spec !== undefined) {
        const applied = await read().apply(spec);
        if (applied.superseded) {
          return saveFailure(clean, ["spec: a newer apply call replaced this one"], applied.warnings);
        }
        if (!applied.ok) {
          return saveFailure(clean, applied.errors, applied.warnings);
        }
        warnings = applied.warnings;
      }

      // Read again: the apply above wrote the page, and the page is what a
      // caller asked to save.
      const live = read();
      const page = live.page();
      const template = comprehensiveTemplateFrom(clean, page);
      const cards = LAYOUT_SLOTS[page.layoutMode];
      const replaced = live.saveTemplate(template);
      return {
        ok: true,
        name: clean,
        errors: [],
        warnings,
        saved: {
          layoutMode: page.layoutMode,
          canvasMargins: { ...page.canvasMargins },
          cards: [...cards],
          texts: cards.reduce((total, slot) => total + page.editorStates[slot].texts.length, 0),
          qrCodes: cards.reduce((total, slot) => total + page.editorStates[slot].qrCodes.length, 0),
          replaced,
        },
      };
    },
    reset: () => read().apply({ reset: true }),
    help: () => {
      console.info(API_HELP);
      return API_HELP;
    },
  };
}
