/**
 * Resolve a page spec into a plan the app can commit.
 *
 * Two rules live here, and both were bugs when they lived in the React
 * component:
 *
 * 1. The template is resolved BEFORE `images[]` is mapped, because the template
 *    decides the layout, and the layout decides which cards exist.
 * 2. Every await (image inlining, QR encoding) finishes before the caller
 *    writes state, so a slow fetch cannot revert a newer call or throw away a
 *    user edit.
 *
 * Nothing here touches React, so the whole feature is testable without a DOM.
 */
import type {
  CanvasMargins,
  ComprehensiveTemplate,
  EditorState,
  EditorStates,
  LayoutMode,
  Slot,
} from "./types";
import { ALL_SLOTS, INITIAL_EDITOR_STATE, LIMITS } from "./types";
import {
  DEFAULT_MARGINS,
  LAYOUT_MODES,
  LAYOUT_SLOTS,
  SUPERSEDED_WARNING,
  mergeEditorState,
  normalizePageSpec,
  type ApplyResult,
  type NormalizedEditor,
} from "./pageSpec";

export { SUPERSEDED_WARNING };

/** Fetch an image and return a data URL. Pushes a warning when it cannot. */
export type InlineImageFn = (source: string, warnings: string[]) => Promise<string>;
/** Encode QR content into a data URL, at the size the card draws it. */
export type EncodeQrFn = (content: string, size: number) => Promise<string>;

export interface ResolvePageSpecInput {
  /** A spec object, or the JSON text of one. */
  spec: unknown;
  /** Comprehensive templates on offer, already merged with the defaults. */
  templates: ComprehensiveTemplate[];
  /** Layout on screen now; used when the spec names neither a template nor a layout. */
  layoutMode: LayoutMode;
  /** Used to fill a reset page. */
  initialEditorState: EditorState;
  inlineImage?: InlineImageFn;
  encodeQr?: EncodeQrFn;
  idPrefix?: string;
}

/** Where the card states start before the spec's patches go on top. */
export type PageSpecBase = "current" | "reset" | "template";

export interface PageSpecCommit {
  /** False when the spec changed nothing, so the caller must not write state. */
  write: boolean;
  /**
   * The layout the spec asked for: its own `layoutMode` or a template's.
   * `undefined` means the spec named none, and the commit keeps the layout on
   * screen — a layout the user changes while a picture downloads must survive.
   */
  layoutMode?: LayoutMode;
  base: PageSpecBase;
  /** Card states to start from when `base` is "template". */
  baseStates?: EditorStates;
  /** Margins to start from when `base` is "reset" or "template". */
  baseMargins?: CanvasMargins;
  /** Margins from the spec, applied last. */
  margins?: Partial<CanvasMargins>;
  patches: Partial<Record<Slot, NormalizedEditor>>;
  qrDataUrls: Partial<Record<Slot, Record<string, string>>>;
}

export interface ResolvePageSpecResult {
  result: ApplyResult;
  commit: PageSpecCommit;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A layout the app can render, or `undefined` when the value is not one.
 *
 * The layout decides which cards exist (`LAYOUT_SLOTS`), so a value outside the
 * list must never reach the store. A template from localStorage or Drive is
 * never validated, and an `undefined` layout used to be written straight into
 * the committed page: every later apply then threw in
 * `LAYOUT_SLOTS[layout].includes`, and `get()` / `toUrl()` threw
 * `is not iterable` for the rest of the session.
 */
export function knownLayout(value: unknown): LayoutMode | undefined {
  return typeof value === "string" && (LAYOUT_MODES as string[]).includes(value)
    ? (value as LayoutMode)
    : undefined;
}

/**
 * Margins read from a saved page, with every side checked.
 *
 * `{ ...saved.canvasMargins }` turned a value saved without margins into `{}`,
 * so the print path computed `undefined * multiplier` = `NaN` and printed a
 * blank sheet with no error. Each side must be a finite number; a bad side falls
 * back to its default and the caller warns. `label` names the source in the
 * warning, for example `template "instax-3"` or `the saved page`.
 */
export function marginsFromValue(
  value: unknown,
  label: string,
  warnings: string[],
): CanvasMargins {
  const saved = value as Partial<CanvasMargins> | undefined;
  const margins: CanvasMargins = { ...DEFAULT_MARGINS };
  const bad: string[] = [];
  const { min, max } = LIMITS.canvasMargins;
  for (const side of ["top", "bottom", "left", "right"] as const) {
    const side_ = isRecord(saved) ? saved[side] : undefined;
    if (typeof side_ !== "number" || !Number.isFinite(side_)) {
      bad.push(side);
      continue;
    }
    // A number is not enough: the print path subtracts `left * 3` and
    // `right * 3` from the sheet width, so a stored 5000 printed a blank
    // sheet. The spec path already clamps to `LIMITS.canvasMargins`; a saved
    // template and a Drive file go through the same range here.
    if (side_ < min || side_ > max) {
      margins[side] = Math.min(max, Math.max(min, side_));
      warnings.push(
        `${label}: canvasMargins ${side} ${side_} is outside ${min}–${max}, so it is clamped to ${margins[side]}`,
      );
      continue;
    }
    margins[side] = side_;
  }
  if (bad.length > 0) {
    warnings.push(
      `${label}: canvasMargins ${bad.join(", ")} ${
        bad.length === 1 ? "is not a number" : "are not numbers"
      }, so ${bad.length === 1 ? "that side uses" : "those sides use"} the default ${
        DEFAULT_MARGINS[bad[0] as keyof CanvasMargins]
      }`,
    );
  }
  return margins;
}

/** The margins a stored template carries, through the same check. */
export function marginsFromTemplate(
  template: ComprehensiveTemplate,
  warnings: string[],
): CanvasMargins {
  return marginsFromValue(
    template.canvasMargins,
    `template "${template.name}"`,
    warnings,
  );
}

export interface SavedPageSettings {
  layoutMode: LayoutMode;
  /**
   * The layout the saved value named, and only when it is one the app can
   * render. Absent when the saved value named none, so a caller can tell "the
   * saved value asked for this" from "the layout on screen was kept".
   */
  layoutFromSaved?: LayoutMode;
  /** Absent when the saved value carries no margins, so the page keeps its own. */
  canvasMargins?: CanvasMargins;
  warnings: string[];
}

/**
 * The layout and margins a saved template gives the page.
 *
 * This is the rule the app uses when a person clicks a template thumbnail, and
 * the spec path uses it when a spec names a template, so the two entry points
 * cannot drift. A stored template is never validated on the way in, so a layout
 * the app cannot render keeps the layout on screen, and a missing or bad margin
 * side takes its default. `undefined` in either value used to reach the page:
 * `LAYOUT_SLOTS[undefined].includes` and `is not iterable` threw in `get()` /
 * `toUrl()`, and `undefined * multiplier` = `NaN` printed a blank sheet.
 *
 * `layoutFromSaved` is set only when the template named a layout the app can
 * render. A caller that must not overwrite the live layout with a fallback
 * reads that field, not `layoutMode`.
 */
export function templatePageSettings(
  template: ComprehensiveTemplate,
  current: LayoutMode,
): SavedPageSettings {
  const warnings: string[] = [];
  const layout = knownLayout(template.layoutMode);
  if (!layout) {
    const named =
      typeof template.layoutMode === "string" && template.layoutMode
        ? `"${template.layoutMode}" is not a known layout`
        : "is missing";
    warnings.push(
      `template "${template.name}": layoutMode ${named}, so the layout on screen ("${current}") is kept`,
    );
  }
  return {
    layoutMode: layout ?? current,
    layoutFromSaved: layout,
    canvasMargins: marginsFromTemplate(template, warnings),
    warnings,
  };
}

/**
 * The layout and margins a page saved to Drive gives the page.
 *
 * A Drive file can be old or damaged. An unknown layout keeps the layout on
 * screen, a bad margin side takes its default, and a file with no margins leaves
 * the page's own margins alone.
 */
export function savedPageSettings(
  saved: { layoutMode?: unknown; canvasMargins?: unknown },
  current: LayoutMode,
): SavedPageSettings {
  const warnings: string[] = [];
  const layout = knownLayout(saved.layoutMode);
  if (!layout && saved.layoutMode !== undefined) {
    warnings.push(
      `the saved page: layoutMode "${String(
        saved.layoutMode,
      )}" is not a known layout, so the layout on screen ("${current}") is kept`,
    );
  }
  return {
    layoutMode: layout ?? current,
    layoutFromSaved: layout,
    canvasMargins:
      saved.canvasMargins === undefined
        ? undefined
        : marginsFromValue(saved.canvasMargins, "the saved page", warnings),
    warnings,
  };
}

function nothingToWrite(): PageSpecCommit {
  // No layout is named, so a commit would keep the live one. This plan is never
  // committed (`write` is false), but its shape stays honest.
  return { write: false, base: "current", patches: {}, qrDataUrls: {} };
}

function emptyResult(layoutMode: LayoutMode, errors: string[]): ApplyResult {
  return {
    ok: false,
    // Nothing was written, so the message must not claim an apply.
    nothingToApply: true,
    errors,
    warnings: [],
    applied: {
      layoutMode,
      cards: [],
      template: null,
      images: 0,
      texts: 0,
      qrCodes: 0,
    },
  };
}

/** Copy one template card, with no picture and no shared nested arrays. */
function stateFromTemplate(state: unknown): EditorState {
  return { ...readableState(state), imageDataUrl: null };
}

/**
 * A saved card state, made safe to read.
 *
 * A card from localStorage or Drive is never validated. `Editor.tsx` maps over
 * `texts` and `qrCodes`, and `stateToPageSpec` maps over them again for `get()`
 * and `toUrl()`, so a card saved without those keys threw "Cannot read
 * properties of undefined (reading 'map')" and the page could not be read or
 * shared for the rest of the session. A missing key becomes `[]`, a missing
 * scalar takes its fresh default, and the nested arrays are copied so an edit
 * of the page cannot write back into the saved file.
 */
function readableState(value: unknown): EditorState {
  const saved = isRecord(value) ? (value as Partial<EditorState>) : {};
  const defined = Object.fromEntries(
    Object.entries(saved).filter(([, field]) => field !== undefined),
  );
  return {
    ...INITIAL_EDITOR_STATE,
    ...defined,
    imageDataUrl: typeof saved.imageDataUrl === "string" ? saved.imageDataUrl : null,
    texts: Array.isArray(saved.texts) ? saved.texts.map((text) => ({ ...text })) : [],
    qrCodes: Array.isArray(saved.qrCodes) ? saved.qrCodes.map((code) => ({ ...code })) : [],
  };
}

/**
 * Four card states from a saved map of cards.
 *
 * One rule for every saved source, so a template and a Drive file cannot
 * drift. A saved file is never validated, so a missing card must not throw: it
 * falls back to the first card the file holds, and then to a fresh card state.
 * `convert` is the one difference between the sources.
 */
function cardStatesFrom(
  saved: unknown,
  convert: (state: EditorState) => EditorState,
): EditorStates {
  const cards = isRecord(saved) ? (saved as Partial<EditorStates>) : {};
  const first = cards["top-left"];
  const card = (slot: Slot) => convert(readableState(isRecord(cards[slot]) ? cards[slot] : first));
  return {
    "top-left": card("top-left"),
    "top-right": card("top-right"),
    "bottom-left": card("bottom-left"),
    "bottom-right": card("bottom-right"),
  };
}

/**
 * Card states from a comprehensive template.
 *
 * The one rule for "a template becomes four cards": the layout settings are
 * copied and the picture is dropped. `loadComprehensiveTemplate` in the app and
 * `resolvePageSpec` here both call this, so the rule cannot drift.
 */
function statesFromTemplate(template: ComprehensiveTemplate): EditorStates {
  return cardStatesFrom(template.editorStates, stateFromTemplate);
}

export { statesFromTemplate };

/**
 * A page as a saved comprehensive template.
 *
 * One rule for "a page becomes a template", used by the controls button and by
 * `imagePrinter.saveTemplate`, so the two paths cannot save different shapes.
 * The picture is dropped, because a template never stores one, and every card
 * is copied through `stateFromTemplate` so an edit of the live page cannot
 * write back into the saved entry. `thumbnailDataUrl` is optional: a save made
 * from the API has no canvas to draw into, and the controls list shows its
 * "No Preview" placeholder for a template without one.
 */
export function comprehensiveTemplateFrom(
  name: string,
  page: CommittedPage,
  extra: { thumbnailDataUrl?: string; createdAt?: string } = {},
): ComprehensiveTemplate {
  return {
    name,
    layoutMode: page.layoutMode,
    canvasMargins: { ...page.canvasMargins },
    editorStates: cardStatesFrom(page.editorStates, stateFromTemplate),
    thumbnailDataUrl: extra.thumbnailDataUrl ?? "",
    createdAt: extra.createdAt ?? new Date().toISOString(),
  };
}

/**
 * Card states from a page saved to Drive.
 *
 * The same card check a template gets: a missing card or a card without
 * `texts`/`qrCodes` is repaired before it reaches the store. The picture is
 * kept, because a Drive file holds the whole page.
 */
export function statesFromSaved(saved: unknown): EditorStates {
  return cardStatesFrom(saved, (state) => state);
}

/** One apply call's ticket. `isCurrent()` says whether a newer call has started. */
export interface ApplySequenceTicket {
  id: number;
  isCurrent: () => boolean;
}

/** Tickets for apply calls, so an older call cannot write over a newer one. */
export interface ApplySequence {
  next: () => ApplySequenceTicket;
}

/**
 * A counter of apply calls.
 *
 * Each call takes a ticket. Only the newest ticket stays current, so a slow
 * call that resolves after a newer one can tell that it lost.
 */
export function createApplySequence(): ApplySequence {
  let current = 0;
  return {
    next() {
      current += 1;
      const id = current;
      return { id, isCurrent: () => id === current };
    },
  };
}

/** The result a superseded apply reports: its own plan, the warning, and a flag. */
export function supersededResult(result: ApplyResult): ApplyResult {
  return {
    ...result,
    superseded: true,
    // Nothing was written, so the write flag says so as well as `superseded`.
    nothingToApply: true,
    warnings: [...result.warnings, SUPERSEDED_WARNING],
  };
}

/**
 * Resolve and commit one apply, and refuse to commit a superseded one.
 *
 * This is the whole "a newer apply wins" rule, out of the React component so it
 * can be tested without a DOM. `work` does the slow part (template lookup,
 * image downloads, QR encoding). `commit` writes the page. When a newer apply
 * started while `work` ran, `commit` is not called at all.
 */
export async function applyInSequence(
  sequence: ApplySequence,
  work: () => Promise<ResolvePageSpecResult>,
  commit: (plan: PageSpecCommit) => void,
): Promise<ApplyResult> {
  const ticket = sequence.next();
  const { result, commit: plan } = await work();
  if (!ticket.isCurrent()) return supersededResult(result);
  if (plan.write) commit(plan);
  return result;
}

/**
 * Validate the spec, resolve the template, inline the images and encode the QR
 * codes. The caller commits the returned plan, and reports the returned result.
 */
export async function resolvePageSpec(
  input: ResolvePageSpecInput,
): Promise<ResolvePageSpecResult> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const idPrefix = input.idPrefix ?? `api-${Date.now()}`;

  let raw: unknown = input.spec;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw) as unknown;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return {
        result: emptyResult(input.layoutMode, [`spec: not valid JSON (${reason})`]),
        commit: nothingToWrite(),
      };
    }
  }

  let base: PageSpecBase = "current";
  // The layout has three doors: the screen, a saved template and the spec. The
  // first two are not validated where they are stored, so each one is checked
  // here before it can reach the committed page.
  let baseLayout: LayoutMode = knownLayout(input.layoutMode) ?? "current";
  if (baseLayout !== input.layoutMode) {
    warnings.push(
      `layout on screen "${String(input.layoutMode)}": not a known layout, so "current" is used`,
    );
  }
  let baseStates: EditorStates | undefined;
  let baseMargins: CanvasMargins | undefined;
  // The layout this spec asked for. Left unset when it names none, so the commit
  // can keep the layout the user puts on screen while the pictures download.
  let askedLayout: LayoutMode | undefined;
  let usedTemplate: string | null = null;

  const askedTemplate =
    isRecord(raw) && typeof raw.template === "string" && raw.template.trim()
      ? raw.template.trim()
      : undefined;

  if (askedTemplate) {
    const wanted = askedTemplate.toLowerCase();
    const template = input.templates.find(
      (candidate) => candidate.name.toLowerCase() === wanted,
    );
    if (!template) {
      errors.push(
        `template "${askedTemplate}": not found. Known templates: ${input.templates
          .map((candidate) => candidate.name)
          .join(", ")}`,
      );
    } else {
      usedTemplate = template.name;
      base = "template";
      // One rule for the thumbnail click and the spec: `templatePageSettings`
      // checks the saved layout and margins. `layoutFromSaved` is the layout the
      // template actually named, so a bad one keeps the live layout instead of
      // overwriting it during a download.
      const fromTemplate = templatePageSettings(template, baseLayout);
      warnings.push(...fromTemplate.warnings);
      if (fromTemplate.layoutFromSaved) {
        baseLayout = fromTemplate.layoutFromSaved;
        askedLayout = fromTemplate.layoutFromSaved;
      }
      baseMargins = fromTemplate.canvasMargins;
      // Comprehensive templates never store images; they come from the spec.
      baseStates = statesFromTemplate(template);
    }
  }

  // The template layout is known now, so `images[]` maps to the right cards.
  const {
    page,
    errors: specErrors,
    warnings: specWarnings,
  } = normalizePageSpec(raw, { idPrefix, layoutMode: baseLayout });
  errors.push(...specErrors);
  warnings.push(...specWarnings);

  if (page.reset && base !== "template") {
    base = "reset";
    baseMargins = { ...DEFAULT_MARGINS };
  }

  // A layout the spec names itself outranks the template's.
  if (page.layoutMode !== undefined) askedLayout = page.layoutMode;

  const layout = askedLayout ?? baseLayout;
  const visibleSlots = LAYOUT_SLOTS[layout];
  const cards = Object.keys(page.editors) as Slot[];
  for (const slot of cards) {
    if (!visibleSlots.includes(slot)) {
      warnings.push(
        `card "${slot}": layout "${layout}" does not show it, so it stays hidden`,
      );
    }
  }

  const patches: Partial<Record<Slot, NormalizedEditor>> = {};
  const qrDataUrls: Partial<Record<Slot, Record<string, string>>> = {};

  // Pictures are downloaded at the same time, one card each. The wait is then
  // the slowest picture, not the sum of all of them: four cards on slow hosts
  // cost one deadline, not four. Each card keeps its own warning list, appended
  // below in card order, so the warnings a caller reads do not depend on which
  // download finished first.
  const cardWarnings: Partial<Record<Slot, string[]>> = {};
  await Promise.all(
    cards.map(async (slot) => {
      const patch: NormalizedEditor = { ...page.editors[slot]! };
      if (typeof patch.image === "string" && input.inlineImage) {
        const own: string[] = [];
        patch.image = await input.inlineImage(patch.image, own);
        cardWarnings[slot] = own;
      }
      patches[slot] = patch;
    }),
  );

  for (const slot of cards) {
    warnings.push(...(cardWarnings[slot] ?? []));
    const qrMap: Record<string, string> = {};
    for (const qr of patches[slot]?.qrCodes ?? []) {
      if (qr.dataUrl) {
        qrMap[qr.id] = qr.dataUrl;
        continue;
      }
      if (!qr.content) continue;
      if (!input.encodeQr) {
        errors.push(`qr "${qr.content}": no QR encoder is available`);
        continue;
      }
      try {
        // Encoded at the card's own size: the canvas draws the bitmap at
        // `size`, so a 100 px raster stretched to 300 px may not scan.
        qrMap[qr.id] = await input.encodeQr(qr.content, qr.size);
      } catch {
        errors.push(`qr "${qr.content}": could not be encoded`);
      }
    }
    qrDataUrls[slot] = qrMap;
  }

  const write =
    cards.length > 0 ||
    page.layoutMode !== undefined ||
    page.canvasMargins !== undefined ||
    page.reset ||
    base === "template";

  const result: ApplyResult = {
    ok: errors.length === 0,
    // The commit is skipped when this is true, so the result says so too. The
    // flag is on every result, both ways round: the caller reports the write
    // from it, not from a card count, because a template, a layout, the
    // margins or a reset rewrite the page with no card patches at all.
    nothingToApply: !write,
    errors,
    warnings,
    applied: {
      layoutMode: layout,
      cards,
      template: usedTemplate,
      images: cards.filter((slot) => typeof patches[slot]?.image === "string").length,
      texts: cards.reduce(
        (total, slot) => total + (patches[slot]?.texts?.length ?? 0),
        0,
      ),
      qrCodes: cards.reduce(
        (total, slot) => total + Object.keys(qrDataUrls[slot] ?? {}).length,
        0,
      ),
    },
  };

  return {
    result,
    commit: {
      write,
      // Only a layout the spec asked for, so a spec that names none keeps the
      // live layout instead of writing back the value read at call time.
      ...(askedLayout ? { layoutMode: askedLayout } : {}),
      base,
      ...(baseStates ? { baseStates } : {}),
      ...(baseMargins ? { baseMargins } : {}),
      ...(page.canvasMargins ? { margins: page.canvasMargins } : {}),
      patches,
      qrDataUrls,
    },
  };
}

/**
 * Card states after a commit, built from the state on screen at commit time.
 *
 * Reading the previous state here (inside the React updater) is what keeps an
 * edit the user made while the images were fetching.
 */
export function statesAfterCommit(
  prevStates: EditorStates,
  commit: PageSpecCommit,
  initialEditorState: EditorState,
): EditorStates {
  const baseStates: EditorStates =
    commit.base === "template" && commit.baseStates
      ? commit.baseStates
      : commit.base === "reset"
        ? {
            "top-left": initialEditorState,
            "top-right": initialEditorState,
            "bottom-left": initialEditorState,
            "bottom-right": initialEditorState,
          }
        : prevStates;

  const next: EditorStates = { ...baseStates };
  for (const slot of ALL_SLOTS) {
    const patch = commit.patches[slot];
    if (!patch) continue;
    next[slot] = mergeEditorState(baseStates[slot], patch, commit.qrDataUrls[slot] ?? {});
  }
  return next;
}

/** Canvas margins after a commit, built from the margins on screen now. */
export function marginsAfterCommit(
  prevMargins: CanvasMargins,
  commit: PageSpecCommit,
): CanvasMargins {
  const baseMargins =
    commit.base === "current" ? prevMargins : commit.baseMargins ?? DEFAULT_MARGINS;
  return { ...baseMargins, ...(commit.margins ?? {}) };
}

/**
 * The page as it was last committed.
 *
 * React state is only readable on the next render. Two `await apply(...)` calls
 * in one tick both saw the page from before the first call: the second call
 * mapped its pictures onto the old layout and committed the page back. The
 * commit callback writes this store synchronously, so every read — the next
 * apply, `get()`, `toUrl()` — sees the page the last commit wrote, before React
 * renders.
 */
export interface CommittedPage {
  layoutMode: LayoutMode;
  canvasMargins: CanvasMargins;
  editorStates: EditorStates;
}

export interface CommittedPageStore {
  /** The page as committed now. */
  read: () => CommittedPage;
  /** Apply one commit plan and return the page it produced. Synchronous. */
  commit: (plan: PageSpecCommit, initialEditorState: EditorState) => CommittedPage;
  /**
   * Adopt page state that came from another path — a user edit, a Drive load or
   * a template load — so the store stays the same page as the screen.
   */
  sync: (next: CommittedPage) => void;
}

export function createCommittedPage(initial: CommittedPage): CommittedPageStore {
  let page = initial;
  return {
    read: () => page,
    commit(plan, initialEditorState) {
      page = {
        // A plan that names no layout keeps the live one: the user may have
        // changed it while the pictures downloaded, and that edit wins.
        layoutMode: plan.layoutMode ?? page.layoutMode,
        // Merged against the page the last commit made, never against a render,
        // so a chain of commits in one tick builds up correctly.
        canvasMargins: marginsAfterCommit(page.canvasMargins, plan),
        editorStates: statesAfterCommit(page.editorStates, plan, initialEditorState),
      };
      return page;
    },
    sync(next) {
      page = next;
    },
  };
}

/**
 * Resolve one apply against the page as committed now, then write it back
 * through the same store.
 *
 * This is the composition the app uses, out of the React component so a test
 * can run two applies in one tick with no render between them. The layout is
 * read from the store at call time: a second call therefore maps its pictures
 * onto the layout the first call committed, instead of the layout of the last
 * render.
 *
 * That read only decides which cards the call maps onto. A spec that names no
 * layout leaves the commit's layout unset, so a layout the user changes while
 * the pictures download is kept: the read must not become a write.
 */
export async function applyToCommittedPage(
  store: CommittedPageStore,
  sequence: ApplySequence,
  input: unknown,
  options: Omit<ResolvePageSpecInput, "spec" | "layoutMode">,
  onCommit?: (page: CommittedPage) => void,
): Promise<ApplyResult> {
  return applyInSequence(
    sequence,
    () =>
      resolvePageSpec({
        ...options,
        spec: input,
        layoutMode: store.read().layoutMode,
      }),
    (plan) => {
      const next = store.commit(plan, options.initialEditorState);
      onCommit?.(next);
    },
  );
}
