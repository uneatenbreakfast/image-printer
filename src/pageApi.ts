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
  buildSpecUrl,
  specSourceFor,
  type ApplyResult,
} from "./pageSpec";
import type { ComprehensiveTemplate } from "./types";

/** The app state the handle reads, resolved fresh on every call. */
export interface PageApiState {
  /** Apply a spec and write the page. */
  apply: (spec: unknown) => Promise<ApplyResult>;
  /** The current page as a spec. */
  get: () => unknown;
  /** Address of the page now, used to build and read share links. */
  href: () => string;
  /** Comprehensive templates on offer now. */
  templates: () => ComprehensiveTemplate[];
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
  reset: () => Promise<ApplyResult>;
  help: () => string;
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
    reset: () => read().apply({ reset: true }),
    help: () => {
      console.info(API_HELP);
      return API_HELP;
    },
  };
}
