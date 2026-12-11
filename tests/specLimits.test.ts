/**
 * Two contracts that a review found drifting apart:
 *
 * 1. One setting had two ranges. The spec API took `scale: 12`,
 *    `borderThickness: 2000` and `canvasMargins.top: 5000`, while the sliders in
 *    the controls stopped at 3, 50 and 100. The control then showed a number the
 *    page did not hold, and a margin of 5000 made the print area negative.
 *    `LIMITS` in `src/types.ts` is now the only range table: the resolver reads
 *    it, and every slider reads it.
 * 2. The advice for a spec too big for a `?page=` link was "host the JSON and
 *    open ?specUrl=", but the hosted loader refuses a body over 1 MB and one
 *    inlined photo already passes that. The message now names the two routes
 *    that work, and this file pins that the named route accepts the page.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  MAX_SPEC_URL_LENGTH,
  buildSpecUrl,
  normalizePageSpec,
} from "../src/pageSpec";
import type { NormalizedPage } from "../src/pageSpec";
import { MAX_SPEC_BYTES, loadRemoteSpec } from "../src/remoteSpec";
import { LIMITS } from "../src/types";
import type { LimitName } from "../src/types";

const CONTROLS_SOURCE = readFileSync(
  fileURLToPath(new URL("../src/components/Controls.tsx", import.meta.url)),
  "utf8",
);

/** Every `<input type="range" …>` in the controls, as its attribute text. */
function rangeInputs(source: string): string[] {
  return source
    .split("<input")
    .slice(1)
    .map((chunk) => chunk.slice(0, chunk.indexOf("/>")))
    .filter((attrs) => attrs.includes('type="range"'));
}

/** A spec that sets one setting to one value. */
const PATCH: Record<LimitName, (value: number) => Record<string, unknown>> = {
  scale: (value) => ({ editors: { "top-left": { scale: value } } }),
  rotation: (value) => ({ editors: { "top-left": { rotation: value } } }),
  contrast: (value) => ({ editors: { "top-left": { contrast: value } } }),
  brightness: (value) => ({ editors: { "top-left": { brightness: value } } }),
  borderThickness: (value) => ({
    editors: { "top-left": { borderThickness: value } },
  }),
  cornerRadius: (value) => ({ editors: { "top-left": { cornerRadius: value } } }),
  canvasMargins: (value) => ({ canvasMargins: { top: value } }),
  textFontSize: (value) => ({
    editors: { "top-left": { defaultTextFontSize: value } },
  }),
  qrSize: (value) => ({
    editors: {
      "top-left": { qrCodes: [{ content: "https://example.com", size: value }] },
    },
  }),
};

/** The value the normalized page holds for that setting. */
const READ: Record<LimitName, (page: NormalizedPage) => number | undefined> = {
  scale: (page) => page.editors["top-left"]?.scale,
  rotation: (page) => page.editors["top-left"]?.rotation,
  contrast: (page) => page.editors["top-left"]?.contrast,
  brightness: (page) => page.editors["top-left"]?.brightness,
  borderThickness: (page) => page.editors["top-left"]?.borderThicknessTop,
  cornerRadius: (page) => page.editors["top-left"]?.cornerRadius,
  canvasMargins: (page) => page.canvasMargins?.top,
  textFontSize: (page) => page.editors["top-left"]?.defaultTextFontSize,
  qrSize: (page) => page.editors["top-left"]?.qrCodes?.[0]?.size,
};

const LIMIT_NAMES = Object.keys(LIMITS) as LimitName[];

describe("one limit table for the API and the controls", () => {
  const sliders = rangeInputs(CONTROLS_SOURCE);

  it("gives every slider its bounds from LIMITS", () => {
    expect(sliders.length).toBe(15);
    for (const attrs of sliders) {
      const key = /data-limit="(\w+)"/.exec(attrs)?.[1];
      const where = attrs.trim().split("\n")[0];
      expect(key, `slider without data-limit: ${where}`).toBeTruthy();
      expect(LIMIT_NAMES).toContain(key);

      expect(attrs).toContain(`min={LIMITS.${key}.min}`);
      expect(attrs).toContain(`max={LIMITS.${key}.max}`);
      expect(attrs).toContain(`step={LIMITS.${key}.step}`);

      // A literal bound is the drift this test exists to stop. The API and the
      // control must read the same number, not two numbers that look alike.
      expect(attrs).not.toMatch(/\b(min|max|step)="/);
    }
  });

  it("covers every setting that has a control", () => {
    const keys = new Set(
      sliders.map((attrs) => /data-limit="(\w+)"/.exec(attrs)?.[1]),
    );
    for (const key of [
      "scale",
      "rotation",
      "contrast",
      "brightness",
      "borderThickness",
      "cornerRadius",
      "canvasMargins",
      "textFontSize",
    ]) {
      expect(keys.has(key), `no control reads LIMITS.${key}`).toBe(true);
    }
    // No lazy coverage: the QR list has no size slider, so its range is API-only.
    expect(keys.has("qrSize")).toBe(false);
  });

  it("accepts exactly the bounds the control holds, and keeps them", () => {
    for (const key of LIMIT_NAMES) {
      const { min, max } = LIMITS[key];

      const atMin = normalizePageSpec(PATCH[key](min));
      expect(atMin.errors, `${key} at its min`).toEqual([]);
      expect(READ[key](atMin.page)).toBe(min);

      const atMax = normalizePageSpec(PATCH[key](max));
      expect(atMax.errors, `${key} at its max`).toEqual([]);
      expect(READ[key](atMax.page)).toBe(max);
    }
  });

  it("refuses one step past either bound", () => {
    for (const key of LIMIT_NAMES) {
      const { min, max, step } = LIMITS[key];

      const below = normalizePageSpec(PATCH[key](min - step));
      expect(below.errors.join("\n"), `${key} below its min`).toContain(
        `must be >= ${min}`,
      );

      const above = normalizePageSpec(PATCH[key](max + step));
      expect(above.errors.join("\n"), `${key} above its max`).toContain(
        `must be <= ${max}`,
      );
    }
  });

  it("refuses the values the review measured, and never stores them", () => {
    // Measured in the built app: the margin label read "Top: 5000px" while the
    // slider was clamped to 100, and the print area was negative.
    const { page, errors } = normalizePageSpec({
      canvasMargins: { top: 5000 },
      editors: { "top-left": { borderThickness: 2000, scale: 12 } },
    });

    expect(errors).toEqual(
      expect.arrayContaining([
        "spec.canvasMargins.top: must be <= 100",
        "spec.editors.top-left.borderThickness: must be <= 50",
        "spec.editors.top-left.scale: must be <= 3",
      ]),
    );

    // A rejected value is clamped to the control's bound, so the page and the
    // slider agree even after an error.
    expect(page.canvasMargins?.top).toBe(LIMITS.canvasMargins.max);
    expect(page.editors["top-left"]?.scale).toBe(LIMITS.scale.max);
    expect(page.editors["top-left"]?.borderThicknessTop).toBe(
      LIMITS.borderThickness.max,
    );
  });
});

describe("the advice for a spec too big for a link", () => {
  const photo = `data:image/jpeg;base64,${"A".repeat(800 * 1024)}`;
  const spec = {
    version: 1,
    canvasMargins: { top: 4, left: 6 },
    images: [photo, photo, photo, photo],
    editors: { "top-left": { borderThickness: 4, scale: 1.2 } },
  };

  const bytesOf = (value: unknown) =>
    new TextEncoder().encode(JSON.stringify(value)).byteLength;

  it("names routes that work instead of a dead end", async () => {
    const refused = buildSpecUrl("https://app.test/", spec);

    expect(refused.url).toBeUndefined();
    expect(refused.error).toContain(`${MAX_SPEC_URL_LENGTH} character limit`);
    expect(refused.error).toContain("http(s) image URLs");
    expect(refused.error).toContain("apply the spec directly");
    // The message must not promise the hosted file for a spec it cannot hold.
    expect(refused.error).not.toMatch(/host the JSON/i);

    // Why the old advice failed: hosting this spec would be refused too.
    expect(bytesOf(spec)).toBeGreaterThan(MAX_SPEC_BYTES);

    // The route the message names is accepted by the hosted loader.
    const withUrls = {
      ...spec,
      images: spec.images.map((_, index) => `https://cdn.test/${index}.jpg`),
    };
    const json = JSON.stringify(withUrls);
    expect(new TextEncoder().encode(json).byteLength).toBeLessThan(MAX_SPEC_BYTES);

    const load = await loadRemoteSpec("https://cdn.test/page.json", {
      fetchImpl: async () => new Response(json),
    });
    expect(load.ok).toBe(true);
    expect(load.ok && (load.spec as { images?: unknown[] }).images?.length).toBe(4);
  });

  it("still builds a link for a page that fits", () => {
    const small = {
      version: 1,
      layoutMode: "2x3",
      images: ["https://cdn.test/a.jpg", "https://cdn.test/b.jpg"],
    };
    const built = buildSpecUrl("https://app.test/", small);
    expect(built.error).toBeUndefined();
    expect(built.url?.length).toBeLessThanOrEqual(MAX_SPEC_URL_LENGTH);
  });
});
