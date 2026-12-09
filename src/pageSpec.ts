/**
 * Page spec: the JSON contract that an LLM (or a script, or a person pasting
 * JSON) uses to set the template, the settings, the images and the text of a
 * printed page in one call.
 *
 * Everything here is pure: no React, no DOM reads, no network. The app turns a
 * normalized spec into editor state; tests can cover the rules without a
 * browser.
 */
import type {
  CanvasMargins,
  EditorState,
  EditorStates,
  LayoutMode,
  QrCodeElement,
  Slot,
  TextElement,
} from "./types";
import { ALL_SLOTS, LIMITS } from "./types";

export const LAYOUT_MODES: LayoutMode[] = [
  "current",
  "2x3",
  "4cards",
  "4cards-portrait",
];

/** Cards that a layout shows, in reading order (left→right, top→bottom). */
export const LAYOUT_SLOTS: Record<LayoutMode, Slot[]> = {
  current: ["top-left"],
  "2x3": ["top-left", "top-right"],
  "4cards": ["top-left", "top-right", "bottom-left", "bottom-right"],
  "4cards-portrait": ["top-left", "top-right", "bottom-left", "bottom-right"],
};

export const DEFAULT_MARGINS: CanvasMargins = {
  top: 0,
  bottom: 0,
  left: 0,
  right: 0,
};

/** A text entry as accepted in JSON. `text`/`content` and `color`/`fill` are synonyms. */
export interface SpecTextInput {
  text?: string;
  content?: string;
  x?: number;
  y?: number;
  fontSize?: number;
  color?: string;
  fill?: string;
  fontFamily?: string;
  bold?: boolean;
  italic?: boolean;
  fontStyle?: string;
}

/** A QR entry: either a ready data URL, or content to encode at apply time. */
export interface SpecQrInput {
  content?: string;
  url?: string;
  dataUrl?: string;
  x?: number;
  y?: number;
  size?: number;
}

export interface SpecEditorInput {
  /** Image URL (http/https), data URL, or null to clear. */
  image?: string | null;
  scale?: number;
  rotation?: number;
  contrast?: number;
  brightness?: number;
  borderColor?: string;
  /** Shorthand: same thickness on all four sides. */
  borderThickness?: number;
  borderThicknessTop?: number;
  borderThicknessBottom?: number;
  borderThicknessLeft?: number;
  borderThicknessRight?: number;
  cornerRadius?: number;
  /** Replaces the card's whole text list. */
  texts?: SpecTextInput[];
  /** Replaces the card's whole QR list. */
  qrCodes?: SpecQrInput[];
  defaultTextContent?: string;
  defaultTextFontSize?: number;
  defaultTextColor?: string;
}

export interface PageSpecInput {
  version?: number;
  /** Name of a saved comprehensive template (layout + settings base). */
  template?: string;
  layoutMode?: LayoutMode | string;
  canvasMargins?: Partial<CanvasMargins>;
  /** Images for the visible cards, in reading order. */
  images?: string[];
  editors?: Partial<Record<Slot, SpecEditorInput>>;
  /** Clear the page before applying (keeps the chosen template). */
  reset?: boolean;
}

/** QR entry after validation: either resolved or left for the caller to encode. */
export interface SpecQrEntry {
  id: string;
  x: number;
  y: number;
  size: number;
  dataUrl?: string;
  content?: string;
}

export interface NormalizedEditor {
  image?: string | null;
  scale?: number;
  rotation?: number;
  contrast?: number;
  brightness?: number;
  borderColor?: string;
  borderThicknessTop?: number;
  borderThicknessBottom?: number;
  borderThicknessLeft?: number;
  borderThicknessRight?: number;
  cornerRadius?: number;
  texts?: TextElement[];
  qrCodes?: SpecQrEntry[];
  defaultTextContent?: string;
  defaultTextFontSize?: number;
  defaultTextColor?: string;
}

export interface NormalizedPage {
  reset: boolean;
  template?: string;
  layoutMode?: LayoutMode;
  canvasMargins?: Partial<CanvasMargins>;
  editors: Partial<Record<Slot, NormalizedEditor>>;
}

export interface NormalizeResult {
  page: NormalizedPage;
  errors: string[];
  warnings: string[];
}

const HEX_OR_CSS_COLOR = /^(#[0-9a-f]{3,8}|rgba?\([^)]*\)|[a-z]+)$/i;

export function isImageSource(value: string): boolean {
  return (
    /^data:image\/[a-z0-9.+-]+;base64,/i.test(value) ||
    /^https?:\/\/\S+$/i.test(value) ||
    /^blob:/i.test(value)
  );
}

export function isHttpUrl(value: string): boolean {
  return /^https?:\/\/\S+$/i.test(value);
}

function num(
  value: unknown,
  path: string,
  errors: string[],
  opts: { min?: number; max?: number; fallback?: number } = {},
): number | undefined {
  if (value === undefined || value === null) return opts.fallback;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    errors.push(`${path}: expected a number`);
    return opts.fallback;
  }
  if (opts.min !== undefined && value < opts.min) {
    errors.push(`${path}: must be >= ${opts.min}`);
    return opts.min;
  }
  if (opts.max !== undefined && value > opts.max) {
    errors.push(`${path}: must be <= ${opts.max}`);
    return opts.max;
  }
  return value;
}

function color(value: unknown, path: string, errors: string[]): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string" || !HEX_OR_CSS_COLOR.test(value.trim())) {
    errors.push(`${path}: expected a CSS color like "#111111"`);
    return undefined;
  }
  return value.trim();
}

function normalizeTexts(
  raw: unknown,
  path: string,
  idPrefix: string,
  errors: string[],
): TextElement[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    errors.push(`${path}: expected an array of text objects`);
    return undefined;
  }
  const out: TextElement[] = [];
  raw.forEach((item, index) => {
    const itemPath = `${path}[${index}]`;
    if (item === null || typeof item !== "object") {
      errors.push(`${itemPath}: expected an object`);
      return;
    }
    const entry = item as SpecTextInput;
    const content = entry.content ?? entry.text;
    if (typeof content !== "string" || content.length === 0) {
      errors.push(`${itemPath}.text: expected a non-empty string`);
      return;
    }
    const styleParts: string[] = [];
    if (entry.fontStyle) styleParts.push(entry.fontStyle);
    if (entry.bold) styleParts.push("bold");
    if (entry.italic) styleParts.push("italic");
    const fontStyle = styleParts.join(" ").trim() || undefined;
    out.push({
      id: `${idPrefix}-text-${index}`,
      x: num(entry.x, `${itemPath}.x`, errors, { fallback: 50 }) as number,
      y: num(entry.y, `${itemPath}.y`, errors, { fallback: 50 }) as number,
      content,
      fontSize: num(entry.fontSize, `${itemPath}.fontSize`, errors, {
        min: LIMITS.textFontSize.min,
        max: LIMITS.textFontSize.max,
        fallback: 20,
      }) as number,
      fontFamily:
        typeof entry.fontFamily === "string" && entry.fontFamily.trim()
          ? entry.fontFamily.trim()
          : "Arial",
      fill:
        color(entry.color ?? entry.fill, `${itemPath}.color`, errors) ?? "#000000",
      ...(fontStyle ? { fontStyle } : {}),
    });
  });
  return out;
}

function normalizeQrCodes(
  raw: unknown,
  path: string,
  idPrefix: string,
  errors: string[],
): SpecQrEntry[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    errors.push(`${path}: expected an array of QR objects`);
    return undefined;
  }
  const out: SpecQrEntry[] = [];
  raw.forEach((item, index) => {
    const itemPath = `${path}[${index}]`;
    if (item === null || typeof item !== "object") {
      errors.push(`${itemPath}: expected an object`);
      return;
    }
    const entry = item as SpecQrInput;
    const dataUrl =
      typeof entry.dataUrl === "string" && entry.dataUrl.startsWith("data:image/")
        ? entry.dataUrl
        : undefined;
    const content = entry.content ?? entry.url;
    if (!dataUrl && (typeof content !== "string" || content.length === 0)) {
      errors.push(`${itemPath}: expected "content" (or "url", or "dataUrl")`);
      return;
    }
    out.push({
      id: `${idPrefix}-qr-${index}`,
      x: num(entry.x, `${itemPath}.x`, errors, { fallback: 100 }) as number,
      y: num(entry.y, `${itemPath}.y`, errors, { fallback: 100 }) as number,
      size: num(entry.size, `${itemPath}.size`, errors, {
        min: LIMITS.qrSize.min,
        max: LIMITS.qrSize.max,
        fallback: 100,
      }) as number,
      ...(dataUrl ? { dataUrl } : {}),
      ...(!dataUrl && content ? { content } : {}),
    });
  });
  return out;
}

function normalizeEditor(
  raw: unknown,
  path: string,
  idPrefix: string,
  errors: string[],
): NormalizedEditor | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || typeof raw !== "object") {
    errors.push(`${path}: expected an object`);
    return undefined;
  }
  const entry = raw as SpecEditorInput;
  const editor: NormalizedEditor = {};

  if ("image" in entry) {
    if (entry.image === null || entry.image === "") {
      editor.image = null;
    } else if (typeof entry.image === "string" && isImageSource(entry.image)) {
      editor.image = entry.image;
    } else {
      errors.push(
        `${path}.image: expected an http(s) URL, a data:image URL, or null`,
      );
    }
  }

  const numbers: Array<[keyof SpecEditorInput, string, number | undefined, number | undefined]> = [
    ["scale", `${path}.scale`, LIMITS.scale.min, LIMITS.scale.max],
    ["rotation", `${path}.rotation`, LIMITS.rotation.min, LIMITS.rotation.max],
    ["contrast", `${path}.contrast`, LIMITS.contrast.min, LIMITS.contrast.max],
    ["brightness", `${path}.brightness`, LIMITS.brightness.min, LIMITS.brightness.max],
    ["cornerRadius", `${path}.cornerRadius`, LIMITS.cornerRadius.min, LIMITS.cornerRadius.max],
  ];
  for (const [key, label, min, max] of numbers) {
    const parsed = num(entry[key], label, errors, { min, max });
    if (parsed !== undefined) {
      (editor as Record<string, unknown>)[key as string] = parsed;
    }
  }

  const borderColor = color(entry.borderColor, `${path}.borderColor`, errors);
  if (borderColor) editor.borderColor = borderColor;

  const allThickness = num(entry.borderThickness, `${path}.borderThickness`, errors, {
    min: LIMITS.borderThickness.min,
    max: LIMITS.borderThickness.max,
  });
  const sides: Array<["Top" | "Bottom" | "Left" | "Right", string]> = [
    ["Top", `${path}.borderThicknessTop`],
    ["Bottom", `${path}.borderThicknessBottom`],
    ["Left", `${path}.borderThicknessLeft`],
    ["Right", `${path}.borderThicknessRight`],
  ];
  for (const [side, label] of sides) {
    const key = `borderThickness${side}` as const;
    const parsed = num(entry[key], label, errors, {
      min: LIMITS.borderThickness.min,
      max: LIMITS.borderThickness.max,
      fallback: allThickness,
    });
    if (parsed !== undefined) editor[key] = parsed;
  }

  const texts = normalizeTexts(entry.texts, `${path}.texts`, idPrefix, errors);
  if (texts) editor.texts = texts;
  const qrCodes = normalizeQrCodes(entry.qrCodes, `${path}.qrCodes`, idPrefix, errors);
  if (qrCodes) editor.qrCodes = qrCodes;

  const fontSize = num(entry.defaultTextFontSize, `${path}.defaultTextFontSize`, errors, {
    min: LIMITS.textFontSize.min,
    max: LIMITS.textFontSize.max,
  });
  if (fontSize !== undefined) editor.defaultTextFontSize = fontSize;
  if (typeof entry.defaultTextContent === "string") {
    editor.defaultTextContent = entry.defaultTextContent;
  }
  const defaultColor = color(
    entry.defaultTextColor,
    `${path}.defaultTextColor`,
    errors,
  );
  if (defaultColor) editor.defaultTextColor = defaultColor;

  return editor;
}

/**
 * Validate and canonicalize a page spec.
 *
 * Unknown keys are ignored. Bad values are reported in `errors` and skipped so
 * one typo cannot stop the rest of the page from applying.
 */
export function normalizePageSpec(
  raw: unknown,
  options: { idPrefix?: string; layoutMode?: LayoutMode } = {},
): NormalizeResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const idPrefix = options.idPrefix ?? "api";
  const page: NormalizedPage = { reset: false, editors: {} };

  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      page,
      errors: ["spec: expected a JSON object"],
      warnings,
    };
  }
  const spec = raw as PageSpecInput;

  if (spec.version !== undefined && spec.version !== 1) {
    warnings.push(`spec.version ${String(spec.version)}: only version 1 is known`);
  }
  if (typeof spec.template === "string" && spec.template.trim()) {
    page.template = spec.template.trim();
  }
  page.reset = spec.reset === true;

  if (spec.layoutMode !== undefined) {
    if (
      typeof spec.layoutMode === "string" &&
      (LAYOUT_MODES as string[]).includes(spec.layoutMode)
    ) {
      page.layoutMode = spec.layoutMode as LayoutMode;
    } else {
      errors.push(
        `spec.layoutMode: expected one of ${LAYOUT_MODES.join(", ")}`,
      );
    }
  }

  if (spec.canvasMargins !== undefined) {
    if (spec.canvasMargins === null || typeof spec.canvasMargins !== "object") {
      errors.push("spec.canvasMargins: expected an object");
    } else {
      const margins: Partial<CanvasMargins> = {};
      for (const side of ["top", "bottom", "left", "right"] as const) {
        const parsed = num(spec.canvasMargins[side], `spec.canvasMargins.${side}`, errors, {
          min: LIMITS.canvasMargins.min,
          max: LIMITS.canvasMargins.max,
        });
        if (parsed !== undefined) margins[side] = parsed;
      }
      // Only a kept side counts. `{ canvasMargins: {} }` and a margins object
      // whose every side was rejected leave no patch at all, the same rule this
      // function already applies to a card whose values were all refused. A
      // value nobody kept must not read as a write.
      if (Object.keys(margins).length > 0) page.canvasMargins = margins;
    }
  }

  const images = spec.images;
  if (images !== undefined) {
    if (!Array.isArray(images)) {
      errors.push("spec.images: expected an array of image URLs");
    } else {
      const clean: string[] = [];
      images.forEach((image, index) => {
        if (typeof image === "string" && isImageSource(image)) {
          clean.push(image);
        } else {
          errors.push(
            `spec.images[${index}]: expected an http(s) URL or data:image URL`,
          );
        }
      });
      // The card order follows the layout that will be on screen. A caller that
      // names a template passes its layout here, because a template alone is
      // enough to decide which cards exist.
      const layout = page.layoutMode ?? options.layoutMode ?? "current";
      const slots = LAYOUT_SLOTS[layout];
      if (clean.length > slots.length) {
        warnings.push(
          `spec.images: ${clean.length} images given, layout "${layout}" shows ${slots.length}; extra images ignored`,
        );
      }
      slots.forEach((slot, index) => {
        const image = clean[index];
        if (!image) return;
        page.editors[slot] = { ...(page.editors[slot] ?? {}), image };
      });
    }
  }

  if (spec.editors !== undefined) {
    if (spec.editors === null || typeof spec.editors !== "object") {
      errors.push("spec.editors: expected an object keyed by card name");
    } else {
      for (const key of Object.keys(spec.editors)) {
        if (!(ALL_SLOTS as string[]).includes(key)) {
          errors.push(
            `spec.editors.${key}: unknown card; expected ${ALL_SLOTS.join(", ")}`,
          );
          continue;
        }
        const slot = key as Slot;
        const editor = normalizeEditor(
          (spec.editors as Record<string, unknown>)[slot],
          `spec.editors.${slot}`,
          idPrefix,
          errors,
        );
        // An editor object whose values were all rejected, or which held no
        // keys at all, is not a card patch. Keeping it would count a card the
        // page never touched and would make the spec report a write.
        if (editor && Object.keys(editor).length > 0) {
          page.editors[slot] = { ...(page.editors[slot] ?? {}), ...editor };
        }
      }
    }
  }

  return { page, errors, warnings };
}

/** Apply a normalized patch on top of one card's state. */
export function mergeEditorState(
  base: EditorState,
  patch: NormalizedEditor,
  qrDataUrls: Record<string, string> = {},
): EditorState {
  const next: EditorState = { ...base };
  if (patch.image !== undefined) next.imageDataUrl = patch.image;
  if (patch.scale !== undefined) next.scale = patch.scale;
  if (patch.rotation !== undefined) next.rotation = patch.rotation;
  if (patch.contrast !== undefined) next.contrast = patch.contrast;
  if (patch.brightness !== undefined) next.brightness = patch.brightness;
  if (patch.borderColor !== undefined) next.borderColor = patch.borderColor;
  if (patch.borderThicknessTop !== undefined)
    next.borderThicknessTop = patch.borderThicknessTop;
  if (patch.borderThicknessBottom !== undefined)
    next.borderThicknessBottom = patch.borderThicknessBottom;
  if (patch.borderThicknessLeft !== undefined)
    next.borderThicknessLeft = patch.borderThicknessLeft;
  if (patch.borderThicknessRight !== undefined)
    next.borderThicknessRight = patch.borderThicknessRight;
  if (patch.cornerRadius !== undefined) next.cornerRadius = patch.cornerRadius;
  if (patch.defaultTextContent !== undefined)
    next.defaultTextContent = patch.defaultTextContent;
  if (patch.defaultTextFontSize !== undefined)
    next.defaultTextFontSize = patch.defaultTextFontSize;
  if (patch.defaultTextColor !== undefined)
    next.defaultTextColor = patch.defaultTextColor;
  if (patch.texts !== undefined) next.texts = patch.texts;
  if (patch.qrCodes !== undefined) {
    next.qrCodes = patch.qrCodes
      .map((entry): QrCodeElement | null => {
        const dataUrl = entry.dataUrl ?? qrDataUrls[entry.id];
        if (!dataUrl) return null;
        return { id: entry.id, x: entry.x, y: entry.y, size: entry.size, dataUrl };
      })
      .filter((entry): entry is QrCodeElement => entry !== null);
  }
  return next;
}

export interface ApplyResult {
  ok: boolean;
  /**
   * True when a newer apply call started before this one could write.
   *
   * `applied` still describes the page this call resolved, but nothing was
   * written, so the result must never read as "Applied".
   */
  superseded?: boolean;
  /**
   * True when the app wrote nothing. The resolver sets it from the commit's own
   * `write` decision on every result, so `nothingToApply: false` means the page
   * changed.
   *
   * An empty spec, an empty `images` list, an empty `editors` object or a
   * `version` alone all resolve to `ok: true` with an empty `applied.cards`.
   * `ok` alone would then read as success, so the write decision travels with
   * the result and every message asks it before it claims "Applied". The flag
   * also carries the other direction: a template-only or layout-only spec
   * writes the page with no card patches, and must not read as "Not applied".
   */
  nothingToApply?: boolean;
  errors: string[];
  warnings: string[];
  applied: {
    layoutMode: LayoutMode;
    cards: Slot[];
    template: string | null;
    images: number;
    texts: number;
    qrCodes: number;
  };
}

/**
 * Warning a superseded apply reports. It lives here, beside the result shape,
 * so both the resolver and `applyResultMessage` can name it without importing
 * each other.
 */
export const SUPERSEDED_WARNING =
  "a newer apply call replaced this one, so nothing here was written";

/**
 * True when a newer apply replaced this one, so nothing was written.
 *
 * `superseded` is the flag the resolver sets. The warning is also checked,
 * because a result built before the flag existed carries only the warning.
 */
export function isSuperseded(result: ApplyResult): boolean {
  return result.superseded === true || result.warnings.includes(SUPERSEDED_WARNING);
}

/**
 * True when this apply wrote the page.
 *
 * The commit's write decision is the whole answer, so a spec that set only a
 * template, a layout, the margins or a reset counts as a write even when it
 * carried no card patch and reported problems. `ok` is not part of it: a call
 * with problems still writes the values it could read. A superseded call is the
 * one case where `ok` and a full plan mean nothing was written.
 *
 * A result built without the flag falls back to the old evidence: a failure
 * with no card patches wrote nothing.
 */
export function wasWritten(result: ApplyResult): boolean {
  return !isSuperseded(result) && !wroteNothing(result);
}

/**
 * The commit's write decision.
 *
 * The resolver sets `nothingToApply` on every result, so the sentence and the
 * green summary read one value and cannot tell different stories.
 */
function wroteNothing(result: ApplyResult): boolean {
  return (
    result.nothingToApply ??
    (!result.ok && result.applied.cards.length === 0)
  );
}

/**
 * One sentence that tells the user what the last apply did.
 *
 * The write decision comes from `nothingToApply`, which the resolver sets from
 * the commit's own `write` flag. The card count is not a proxy for it: a spec
 * that only sets a template, a layout, the margins or a reset rewrites the page
 * with no card patches at all, so counting cards would call that real write
 * "Not applied". An apply with problems still writes the values it could read,
 * so it must not claim "Not applied" when the page changed. The reverse also
 * holds: an apply that was replaced wrote nothing, so it must not claim
 * "Applied".
 */
export function applyResultMessage(result: ApplyResult): string {
  const cards = result.applied.cards.length;
  if (isSuperseded(result)) {
    return "Not applied. A newer apply call replaced this one.";
  }
  // The commit's own decision, so the sentence and the write agree.
  if (wroteNothing(result)) {
    return result.ok ? "Nothing to apply." : `Not applied. ${result.errors.length} error(s) below.`;
  }
  if (result.ok) {
    return cards > 0 ? `Applied to ${cards} card(s).` : "Applied.";
  }
  return cards > 0
    ? `Applied to ${cards} card(s) with ${result.errors.length} problem(s) — the page changed. See below.`
    : `Applied with ${result.errors.length} problem(s) — the page changed. See below.`;
}

/**
 * The result block of the panel: its warnings and the green applied summary.
 *
 * The summary is `null` unless the page was written, so a superseded apply
 * cannot show a green "Template ... · N image(s)" line under a "Not applied"
 * sentence. The superseded warning is dropped from `warnings` because the
 * sentence already carries it.
 */
export function applyResultView(result: ApplyResult): {
  warnings: string[];
  summary: string | null;
} {
  const applied = result.applied;
  return {
    warnings: isSuperseded(result)
      ? result.warnings.filter((warning) => warning !== SUPERSEDED_WARNING)
      : result.warnings,
    summary:
      wasWritten(result) && applied.template
        ? `Template "${applied.template}" · ${applied.images} image(s) · ${applied.texts} text(s) · ${applied.qrCodes} QR code(s)`
        : null,
  };
}

/**
 * Snapshot the app state as a spec, so a caller can read and edit it.
 *
 * Only the cards the current layout shows are written. A card the layout hides
 * has no place on the page, so a snapshot that listed all four would warn on
 * its own round trip ("layout does not show it, so it stays hidden") and bury a
 * real warning, such as a picture the browser could not inline.
 */
export function stateToPageSpec(input: {
  layoutMode: LayoutMode;
  canvasMargins: CanvasMargins;
  editorStates: EditorStates;
}): PageSpecInput & { editors: Partial<Record<Slot, SpecEditorInput>> } {
  const editors: Partial<Record<Slot, SpecEditorInput>> = {};
  for (const slot of LAYOUT_SLOTS[input.layoutMode]) {
    const state = input.editorStates[slot];
    editors[slot] = {
      image: state.imageDataUrl,
      scale: state.scale,
      rotation: state.rotation,
      contrast: state.contrast,
      brightness: state.brightness,
      borderColor: state.borderColor,
      borderThicknessTop: state.borderThicknessTop,
      borderThicknessBottom: state.borderThicknessBottom,
      borderThicknessLeft: state.borderThicknessLeft,
      borderThicknessRight: state.borderThicknessRight,
      cornerRadius: state.cornerRadius,
      defaultTextContent: state.defaultTextContent,
      defaultTextFontSize: state.defaultTextFontSize,
      defaultTextColor: state.defaultTextColor,
      texts: state.texts.map((text) => ({
        text: text.content,
        x: text.x,
        y: text.y,
        fontSize: text.fontSize,
        fontFamily: text.fontFamily,
        color: text.fill,
        ...(text.fontStyle ? { fontStyle: text.fontStyle } : {}),
      })),
      qrCodes: state.qrCodes.map((qr) => ({
        dataUrl: qr.dataUrl,
        x: qr.x,
        y: qr.y,
        size: qr.size,
      })),
    };
  }
  return {
    version: 1,
    layoutMode: input.layoutMode,
    canvasMargins: { ...input.canvasMargins },
    editors,
  };
}

// ---- URL transport -------------------------------------------------------
// A spec can travel in the URL so an LLM only needs to hand over one link.
// Query name: page=<base64url(JSON)> or specUrl=<https URL to JSON>.

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function encodeSpecParam(spec: unknown): string {
  const json = JSON.stringify(spec);
  return toBase64Url(new TextEncoder().encode(json));
}

export function decodeSpecParam(param: string): { value?: unknown; error?: string } {
  try {
    const json = new TextDecoder().decode(fromBase64Url(param.trim()));
    return { value: JSON.parse(json) };
  } catch {
    return { error: "page: value is not base64url-encoded JSON" };
  }
}

export type SpecSource =
  | { type: "inline"; raw: string }
  | { type: "remote"; url: string };

/** Find a spec reference in a query string. */
export function extractSpecSource(search: string): SpecSource | null {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const inline = params.get("page");
  if (inline) return { type: "inline", raw: inline };
  const remote = params.get("specUrl");
  if (remote && isHttpUrl(remote)) return { type: "remote", url: remote };
  return null;
}

/**
 * What the page must do with the address it was opened at.
 *
 * The app calls this once at load; `window.imagePrinter.specFromUrl` calls it
 * for a link it was handed. One rule for both, and no DOM needed to test it.
 */
export type SpecSourceDecision =
  | { kind: "none" }
  | { kind: "inline"; spec: unknown }
  | { kind: "remote"; url: string }
  | { kind: "broken"; error: string };

/** Read a query string into the one decision the caller must act on. */
export function specSourceFor(search: string): SpecSourceDecision {
  const source = extractSpecSource(search);
  if (!source) {
    const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
    const remote = params.get("specUrl");
    // A specUrl that is not http(s) is a mistake worth naming, not a silence.
    if (remote) return { kind: "broken", error: `specUrl: "${remote}" is not an http(s) URL` };
    return { kind: "none" };
  }
  if (source.type === "remote") return { kind: "remote", url: source.url };
  const decoded = decodeSpecParam(source.raw);
  if (decoded.error) return { kind: "broken", error: decoded.error };
  return { kind: "inline", spec: decoded.value };
}

/**
 * Longest `?page=` link the app hands out.
 *
 * The link carries the whole spec, so a page with `data:` images (one phone
 * photo is several MB) makes a link that browsers and chat apps refuse. Above
 * this length the app refuses the link and says what works instead: http(s)
 * image URLs, or a direct apply. Hosting the JSON and opening `?specUrl=` is not
 * a way out for these pages: that file is capped at `MAX_SPEC_BYTES` (1 MB), and
 * one inlined photo already passes the cap, so the same spec is refused there
 * for the same reason.
 */
export const MAX_SPEC_URL_LENGTH = 60_000;

export interface SpecUrlResult {
  url?: string;
  error?: string;
}

/** The longest name a saved page template may take. */
export const MAX_TEMPLATE_NAME_LENGTH = 80;

/**
 * Why a template name cannot be saved, or `undefined` when it can.
 *
 * One rule for the controls button and for `imagePrinter.saveTemplate`. A save
 * must not shadow a built-in name: the template list would show the name twice,
 * and the built-in would become unreachable.
 */
export function templateNameError(
  name: unknown,
  builtInNames: readonly string[],
): string | undefined {
  const clean = typeof name === "string" ? name.trim() : "";
  if (!clean) return "name: a template name is required";
  if (clean.length > MAX_TEMPLATE_NAME_LENGTH) {
    return `name: must be ${MAX_TEMPLATE_NAME_LENGTH} characters or fewer`;
  }
  if (builtInNames.some((builtIn) => builtIn.toLowerCase() === clean.toLowerCase())) {
    return `name: "${clean}" is a built-in template`;
  }
  return undefined;
}

/** Build a `?page=` link, or explain why the spec is too big for one. */
export function buildSpecUrl(baseHref: string, spec: unknown): SpecUrlResult {
  const base = baseHref.split("?")[0].split("#")[0];
  const url = `${base}?page=${encodeSpecParam(spec)}`;
  if (url.length > MAX_SPEC_URL_LENGTH) {
    return {
      error:
        `the link would be ${url.length} characters, over the ` +
        `${MAX_SPEC_URL_LENGTH} character limit. A page with data: images is too big for a link, ` +
        `and too big for a hosted ?specUrl= file (capped at 1 MB): ` +
        `use http(s) image URLs, or apply the spec directly.`,
    };
  }
  return { url };
}

/** Short usage text for `window.imagePrinter.help()`. */
export const API_HELP = `window.imagePrinter — set the page from JSON.

  await imagePrinter.apply(spec)   apply a page spec; returns {ok, errors, warnings, applied}
  imagePrinter.get()               current page as a spec (cards the layout shows)
  await imagePrinter.saveTemplate(name, spec?)
                                   save the page as a comprehensive template;
                                   with a spec: apply it, then save. Returns
                                   {ok, name, errors, warnings, saved}
  imagePrinter.toUrl(spec?)        link (?page=<base64url>); throws when the spec is too big
  imagePrinter.specFromUrl(url?)   read a spec out of a link
  imagePrinter.listTemplates()     comprehensive template names usable in spec.template
  imagePrinter.reset()             clear the page

Spec keys: template, layoutMode, canvasMargins, images[], reset,
editors { "top-left" | "top-right" | "bottom-left" | "bottom-right": {
  image, scale, rotation, contrast, brightness, borderColor,
  borderThickness, borderThicknessTop/Bottom/Left/Right, cornerRadius,
  texts [{text, x, y, fontSize, color, fontFamily, bold, italic}],
  qrCodes [{content, x, y, size}],
  defaultTextContent, defaultTextFontSize, defaultTextColor } }

layoutMode: current (1 card) | 2x3 (2 cards) | 4cards (4) | 4cards-portrait (4).
template sets layout and card settings first, so images[] fill the template's
cards; layoutMode overrides it. Images fill cards in reading order. texts and
qrCodes replace that card's list.
A saved template holds the layout, the margins, the card settings, the texts
and the QR codes. It does not hold the pictures: re-apply images[] to print the
page again. A built-in template name is refused, so a save cannot shadow one.
A saved name is usable at once: listTemplates() and spec.template see it in the
same tick, with no render between the calls.
Ranges (LIMITS in src/types.ts, the same numbers as the controls):
scale ${LIMITS.scale.min}–${LIMITS.scale.max}, rotation ${LIMITS.rotation.min}–${LIMITS.rotation.max},
contrast ${LIMITS.contrast.min}–${LIMITS.contrast.max}, brightness ${LIMITS.brightness.min}–${LIMITS.brightness.max},
borderThickness ${LIMITS.borderThickness.min}–${LIMITS.borderThickness.max}, cornerRadius ${LIMITS.cornerRadius.min}–${LIMITS.cornerRadius.max},
canvasMargins ${LIMITS.canvasMargins.min}–${LIMITS.canvasMargins.max}, fontSize ${LIMITS.textFontSize.min}–${LIMITS.textFontSize.max},
QR size ${LIMITS.qrSize.min}–${LIMITS.qrSize.max}. A value outside its range is an error.
A spec that names no change ({}, empty images[], empty canvasMargins) writes
nothing: the result is ok with nothingToApply: true and the panel says "Nothing
to apply." A spec with no layoutMode and no template keeps the layout on screen.
A link holds the whole spec: links over ${MAX_SPEC_URL_LENGTH} characters are refused, and a hosted
?specUrl= file is capped at 1 MB, so a spec with data: images fits neither.
Use http(s) image URLs, or apply the spec directly. A link that fails says why.
A saved template is never validated: one with no layoutMode keeps the layout on
screen, and one with a missing margin side gets the default 0, each with a
warning, so a damaged template cannot break the page.
Full guide: docs/PAGE_API.md`;
