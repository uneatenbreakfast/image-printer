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
import { ALL_SLOTS, INITIAL_EDITOR_STATE } from "./types";
import {
  DEFAULT_MARGINS,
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
/** Encode QR content into a data URL. */
export type EncodeQrFn = (content: string) => Promise<string>;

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
  layoutMode: LayoutMode;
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

function nothingToWrite(layoutMode: LayoutMode): PageSpecCommit {
  return { write: false, layoutMode, base: "current", patches: {}, qrDataUrls: {} };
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
function stateFromTemplate(state: EditorState): EditorState {
  return {
    ...state,
    // Images are not saved in a template; they come from the spec or the user.
    imageDataUrl: null,
    // Copied, so an edit of the page cannot write back into the template.
    texts: (state.texts ?? []).map((text) => ({ ...text })),
    qrCodes: (state.qrCodes ?? []).map((code) => ({ ...code })),
  };
}

/**
 * Card states from a comprehensive template.
 *
 * The one rule for "a template becomes four cards": the layout settings are
 * copied and the picture is dropped. `loadComprehensiveTemplate` in the app and
 * `resolvePageSpec` here both call this, so the rule cannot drift.
 *
 * A saved template comes from localStorage or Drive and is never validated, so
 * a missing card must not throw. A card the file does not hold falls back to
 * the first card it does hold, and then to a fresh card state.
 */
function statesFromTemplate(template: ComprehensiveTemplate): EditorStates {
  const saved = template.editorStates as Partial<EditorStates> | undefined;
  const fallback = saved?.["top-left"] ?? INITIAL_EDITOR_STATE;
  const card = (slot: Slot) => stateFromTemplate(saved?.[slot] ?? fallback);
  return {
    "top-left": card("top-left"),
    "top-right": card("top-right"),
    "bottom-left": card("bottom-left"),
    "bottom-right": card("bottom-right"),
  };
}

export { statesFromTemplate };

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
        commit: nothingToWrite(input.layoutMode),
      };
    }
  }

  let base: PageSpecBase = "current";
  let baseLayout: LayoutMode = input.layoutMode;
  let baseStates: EditorStates | undefined;
  let baseMargins: CanvasMargins | undefined;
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
      baseLayout = template.layoutMode;
      baseMargins = { ...template.canvasMargins };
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

  const layout = page.layoutMode ?? baseLayout;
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

  for (const slot of cards) {
    const patch: NormalizedEditor = { ...page.editors[slot]! };
    if (typeof patch.image === "string" && input.inlineImage) {
      patch.image = await input.inlineImage(patch.image, warnings);
    }
    const qrMap: Record<string, string> = {};
    for (const qr of patch.qrCodes ?? []) {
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
        qrMap[qr.id] = await input.encodeQr(qr.content);
      } catch {
        errors.push(`qr "${qr.content}": could not be encoded`);
      }
    }
    patches[slot] = patch;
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
      layoutMode: layout,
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
