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

import {
  SUPERSEDED_WARNING,
  applyResultMessage,
  isSuperseded,
  specSourceFor,
  wasWritten,
  type ApplyResult,
} from "./pageSpec";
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
 *
 * The label asks `wasWritten` and `isSuperseded`, exactly as `applyResultView`
 * does. A replaced apply wrote nothing, so its label must not say "was applied"
 * above a sentence that says "Not applied". The supersede warning is dropped
 * from the details because `applyResultMessage` already prints that sentence.
 */
export function linkApplyNotice(
  from: "inline" | "remote",
  result: ApplyResult,
): string | null {
  const superseded = isSuperseded(result);
  const hasErrors = result.errors.length > 0;
  const written = wasWritten(result);
  if (!superseded && !hasErrors && result.warnings.length === 0 && written) {
    return null;
  }
  const subject = from === "remote" ? "The spec file" : "The link's spec";
  const details = (hasErrors ? result.errors : result.warnings).filter(
    (detail) => detail !== SUPERSEDED_WARNING,
  );
  const head = superseded
    ? // One sentence for one fact: `applyResultMessage` would repeat it.
      `${subject} was not applied: a newer apply call replaced it.`
    : `${
        hasErrors
          ? `${subject} was not fully applied.`
          : !written
            ? `${subject} changed nothing.`
            : `${subject} was applied, with warnings.`
      } ${applyResultMessage(result)}`;
  return `${head} ${details.join(" ")}`.trim();
}

/**
 * Apply the spec a link named, and return the words to show, or `null`.
 *
 * `applyPageSpec` reports a bad spec as a result, but it can still throw — a
 * resolver bug, a stored template the code does not expect. Before this, the
 * load effect called `apply(...).then(...)` with no rejection handler, so that
 * throw left the opener with an unchanged page and no message at all. A throw
 * is a failed link like any other, so it becomes a notice.
 */
export async function applyBootstrappedSpec(
  bootstrap: SpecBootstrap,
  apply: (spec: unknown) => Promise<ApplyResult>,
): Promise<string | null> {
  if (bootstrap.kind !== "ready") return null;
  try {
    return linkApplyNotice(bootstrap.from, await apply(bootstrap.spec));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const subject = bootstrap.from === "remote" ? "The spec file" : "The link's spec";
    return `${subject} was not applied: ${reason}. The page was not changed.`;
  }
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
