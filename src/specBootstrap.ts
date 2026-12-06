/**
 * Turn the address bar into one page apply.
 *
 * The share link is one of the three things a spec caller relies on, so the
 * whole step — read the query, decide, load the file, report — is here as one
 * function that takes its `fetch` as an argument. The load effect in `App` only
 * acts on the answer, and a test can drive every branch without a browser.
 *
 * One rule for every branch that fails: return the words to show. The caller
 * puts them on screen, so the person who opened the link sees that it failed.
 */

import { applyResultMessage, specSourceFor, type ApplyResult } from "./pageSpec";
import { loadRemoteSpec, type RemoteSpecOptions } from "./remoteSpec";

/** What the address bar asks the app to do. */
export type SpecBootstrap =
  | { kind: "none" }
  | { kind: "ready"; spec: unknown; from: "inline" | "remote" }
  | { kind: "failed"; message: string };

/**
 * The words to show for a share link whose apply did not go cleanly, or `null`
 * when it did.
 *
 * A link can apply and still warn: a picture the browser could not inline
 * (CORS, 404, or over the 15 MB cap) or a card the layout hides. The opener
 * must see that, so warnings alone open the panel too. The sentence comes from
 * `applyResultMessage`, the same one the panel prints for a manual apply, so
 * both entry points report the same result the same way.
 */
export function linkApplyNotice(
  from: "inline" | "remote",
  result: ApplyResult,
): string | null {
  if (result.errors.length === 0 && result.warnings.length === 0) return null;
  const hasErrors = result.errors.length > 0;
  const subject = from === "remote" ? "The spec file" : "The link's spec";
  const label = hasErrors
    ? `${subject} was not fully applied.`
    : `${subject} was applied, with warnings.`;
  const details = hasErrors ? result.errors : result.warnings;
  return `${label} ${applyResultMessage(result)} ${details.join(" ")}`.trim();
}

/** Read `search`, decode an inline spec or load a hosted one, bounded. */
export async function loadPageSpecFromSearch(
  search: string,
  options: RemoteSpecOptions = {},
): Promise<SpecBootstrap> {
  const source = specSourceFor(search);
  if (source.kind === "none") return { kind: "none" };
  if (source.kind === "broken") {
    return {
      kind: "failed",
      message: `The link was not used: ${source.error}. The page was not changed.`,
    };
  }
  if (source.kind === "inline") {
    return { kind: "ready", spec: source.spec, from: "inline" };
  }
  const loaded = await loadRemoteSpec(source.url, options);
  if (!loaded.ok) {
    return {
      kind: "failed",
      message: `The spec file did not load: ${loaded.error}. The page was not changed.`,
    };
  }
  return { kind: "ready", spec: loaded.spec, from: "remote" };
}
