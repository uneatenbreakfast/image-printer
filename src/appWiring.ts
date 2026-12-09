/**
 * The wiring steps `App` runs, as functions a test can call.
 *
 * Each step was a `useEffect` body or a closure in the render, so nothing could
 * exercise it: a refactor that dropped the `window.imagePrinter` install, or
 * that stopped syncing the committed-page store from React state, would leave
 * every other test green and only a browser check would notice. The rules live
 * here now, with the App effect reduced to a call.
 *
 * - `installImagePrinter` publishes the handle and returns its cleanup.
 * - `bootstrapFromSearch` reads the share link, applies it, and reports every
 *   failure as a notice. It never rejects, so a broken link is always visible.
 * - `syncCommittedPage` adopts page state that came from a user edit, a
 *   template load or a Drive load.
 * - `templateApiState` is the API's view of the saved templates: it reads the
 *   template store and writes through it, so a save is visible in that tick.
 */

import type { ApplyResult } from "./pageSpec";
import type { PageApiState } from "./pageApi";
import type { CommittedPage, CommittedPageStore } from "./pageSpecApply";
import type { RemoteSpecOptions } from "./remoteSpec";
import type { TemplateStore } from "./templateStore";
import type { CanvasMargins, EditorStates, LayoutMode, Slot } from "./types";
import {
  applyBootstrappedSpec,
  loadPageSpecFromSearch,
  type SpecBootstrap,
} from "./specBootstrap";

/**
 * Publish the handle on `target` (`window`) and return its cleanup.
 *
 * `read` is called once, at install time. The caller keeps the handle in a ref
 * built on the first render, so a caller that cached `window.imagePrinter` keeps
 * a handle whose methods still read the live page.
 */
export function installImagePrinter(
  target: Record<string, unknown>,
  read: () => unknown,
): () => void {
  const api = read();
  if (!api) return () => undefined;
  target.imagePrinter = api;
  return () => {
    // Only remove the handle this call installed: a newer install may have
    // replaced it while this effect was still mounted.
    if (target.imagePrinter === api) delete target.imagePrinter;
  };
}

export interface BootstrapOptions extends RemoteSpecOptions {
  /** Where the failure is logged. `console.error` by default. */
  log?: (message: string) => void;
  /** The link reader. Tests pass a stub; the app uses the real one. */
  load?: (search: string, options: RemoteSpecOptions) => Promise<SpecBootstrap>;
}

/**
 * Read `search`, apply what it names, and put the words on screen.
 *
 * Every branch that fails calls `setNotice`. A bad `?page=` value, a 404 on a
 * `?specUrl=`, an oversize file, an apply that throws and a load that throws all
 * end in the same place, so the person who opened the link is never left with an
 * unchanged page and no message. The promise never rejects.
 */
export async function bootstrapFromSearch(
  search: string,
  apply: (spec: unknown) => Promise<ApplyResult>,
  setNotice: (message: string) => void,
  options: BootstrapOptions = {},
): Promise<void> {
  const log = options.log ?? ((message: string) => console.error(message));
  const load = options.load ?? loadPageSpecFromSearch;
  try {
    const bootstrap = await load(search, options);
    if (bootstrap.kind === "none") return;
    if (bootstrap.kind === "failed") {
      log(`[imagePrinter] ${bootstrap.message}`);
      setNotice(bootstrap.message);
      return;
    }
    // A warning matters too: a picture that could not be inlined leaves a page
    // that will not print correctly, so the opener must see it.
    const notice = await applyBootstrappedSpec(bootstrap, apply);
    if (!notice) return;
    log(`[imagePrinter] ${notice}`);
    setNotice(notice);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const message = `The link's spec was not applied: ${reason}. The page was not changed.`;
    log(`[imagePrinter] ${message}`);
    setNotice(message);
  }
}

/**
 * Adopt page state that came from another path, so the committed-page store
 * stays the page on screen. A null store is a no-op, so the layout effect can
 * call this before the ref is filled.
 */
export function syncCommittedPage(
  store: CommittedPageStore | null,
  page: CommittedPage,
): void {
  store?.sync(page);
}

/**
 * The page API's view of the saved templates.
 *
 * The list is read from the store on every call, and `saveTemplate` writes that
 * store before React state. A save followed by `listTemplates()` or by
 * `apply({ template: name })` in the same tick therefore sees the new name; a
 * read of the render closure did not, and answered `template "<name>": not
 * found` until a paint.
 *
 * One function for the app and for the tests, so a test cannot stand in a live
 * array that the real app never had.
 */
export function templateApiState(
  store: TemplateStore,
): Pick<PageApiState, "templates" | "builtInTemplates" | "saveTemplate"> {
  return {
    templates: () => store.read(),
    builtInTemplates: () => store.builtIn(),
    saveTemplate: (template) => store.save(template),
  };
}

/** The React setters a page commit writes through. */
export interface PageCommitTarget {
  setLayoutMode: (mode: LayoutMode) => void;
  setCanvasMargins: (margins: CanvasMargins) => void;
  setEditorStates: (states: EditorStates) => void;
  setActiveEditor: (slot: Slot) => void;
  /** Drop the share-link notice. */
  clearNotice: () => void;
}

/**
 * Push a committed page into the state the render reads, and drop the notice.
 *
 * The step lived in the commit callback inside `App`, where no test could reach
 * it: delete the `setSpecNotice(null)` line and a red banner saying "The page
 * was not changed" stayed on top of a page that had just changed, with every
 * test still green.
 *
 * The notice states what the last apply did. A commit only runs when the page
 * was written, so the sentence is false by then and goes with the write. An
 * apply that writes nothing (a superseded call, or `{}`) does not commit, so
 * the notice stays true and stays on screen.
 */
export function commitPageToApp(next: CommittedPage, target: PageCommitTarget): void {
  target.setLayoutMode(next.layoutMode);
  target.setCanvasMargins(next.canvasMargins);
  target.setEditorStates(next.editorStates);
  if (next.layoutMode !== "current") target.setActiveEditor("top-left");
  target.clearNotice();
}
