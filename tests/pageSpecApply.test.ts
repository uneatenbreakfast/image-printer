import { describe, it, expect, vi } from "vitest";
import { imagePrinterComprehensiveTemplatesDefaults } from "../src/defaultTemplates";
import {
  applyResultMessage,
  applyResultView,
  buildSpecUrl,
  DEFAULT_MARGINS,
  LAYOUT_SLOTS,
  MAX_SPEC_URL_LENGTH,
  decodeSpecParam,
  isSuperseded,
  stateToPageSpec,
  wasWritten,
  type ApplyResult,
} from "../src/pageSpec";
import {
  applyInSequence,
  applyToCommittedPage,
  comprehensiveTemplateFrom,
  createApplySequence,
  createCommittedPage,
  knownLayout,
  marginsAfterCommit,
  marginsFromValue,
  resolvePageSpec,
  savedPageSettings,
  statesAfterCommit,
  statesFromSaved,
  statesFromTemplate,
  SUPERSEDED_WARNING,
  supersededResult,
  templatePageSettings,
  type PageSpecCommit,
} from "../src/pageSpecApply";
import type {
  ComprehensiveTemplate,
  EditorState,
  EditorStates,
  LayoutMode,
} from "../src/types";
import { LIMITS } from "../src/types";

const DATA_URL = "data:image/png;base64,iVBORw0KGgo=";

const TEXT = {
  id: "one",
  x: 1,
  y: 1,
  content: "one",
  fontSize: 10,
  fontFamily: "Arial",
  fill: "#000000",
};

const baseState: EditorState = {
  imageDataUrl: null,
  borderColor: "#000000",
  borderThicknessTop: 0,
  borderThicknessBottom: 0,
  borderThicknessLeft: 0,
  borderThicknessRight: 0,
  cornerRadius: 0,
  texts: [],
  qrCodes: [],
  scale: 1,
  rotation: 0,
  contrast: 0,
  brightness: 0,
  defaultTextContent: "New Text",
  defaultTextFontSize: 20,
  defaultTextColor: "#FF0000",
};

const baseStates: EditorStates = {
  "top-left": { ...baseState },
  "top-right": { ...baseState },
  "bottom-left": { ...baseState },
  "bottom-right": { ...baseState },
};

const templates = JSON.parse(
  imagePrinterComprehensiveTemplatesDefaults,
) as ComprehensiveTemplate[];

/** Resolve and commit in one step, the way the panel does. */
async function apply(
  spec: unknown,
  overrides: Partial<Parameters<typeof resolvePageSpec>[0]> = {},
  prevStates: EditorStates = baseStates,
) {
  const { result, commit } = await resolvePageSpec({
    spec,
    templates,
    layoutMode: "current",
    initialEditorState: baseState,
    ...overrides,
  });
  return {
    result,
    commit,
    states: statesAfterCommit(prevStates, commit, baseState),
  };
}

describe("resolvePageSpec template and image order", () => {
  it("fills the template's four cards when the spec names only a template", async () => {
    // This is the headline contract: "template: layout + settings base".
    // No layoutMode, exactly as the docs advertise.
    const images = ["https://x.test/a.jpg", "https://x.test/b.jpg", "https://x.test/c.jpg", "https://x.test/d.jpg"];
    const { result, states } = await apply({ template: "instax-3", images });

    expect(result.errors).toEqual([]);
    expect(result.applied.template).toBe("instax-3");
    expect(result.applied.layoutMode).toBe("4cards-portrait");
    expect(result.applied.cards).toEqual([
      "top-left",
      "top-right",
      "bottom-left",
      "bottom-right",
    ]);
    expect(states["top-left"].imageDataUrl).toBe(images[0]);
    expect(states["top-right"].imageDataUrl).toBe(images[1]);
    expect(states["bottom-left"].imageDataUrl).toBe(images[2]);
    expect(states["bottom-right"].imageDataUrl).toBe(images[3]);
    // The template's card settings are the base, not the state on screen.
    expect(states["top-right"].borderThicknessTop).toBe(8);
    expect(states["top-right"].borderThicknessBottom).toBe(50);
    // The old code warned "layout \"current\" shows 1" here. It must not.
    expect(result.warnings.join(" ")).not.toContain("shows");
  });

  it("fills the cards of the layout on screen when the spec names no layout", async () => {
    const images = ["https://x.test/a.jpg", "https://x.test/b.jpg"];
    const { result, states } = await apply(
      { images },
      { layoutMode: "2x3" },
    );
    expect(result.errors).toEqual([]);
    expect(result.applied.layoutMode).toBe("2x3");
    expect(states["top-left"].imageDataUrl).toBe(images[0]);
    expect(states["top-right"].imageDataUrl).toBe(images[1]);
    expect(result.warnings).toEqual([]);
  });

  it("lets an explicit layoutMode win over the template layout", async () => {
    const images = ["https://x.test/a.jpg", "https://x.test/b.jpg"];
    const { result, states } = await apply({
      template: "instax-3",
      layoutMode: "2x3",
      images,
    });
    expect(result.applied.layoutMode).toBe("2x3");
    expect(states["top-left"].imageDataUrl).toBe(images[0]);
    expect(states["bottom-right"].imageDataUrl).toBeNull();
  });

  it("warns that a card the layout hides stays hidden", async () => {
    const { result } = await apply(
      { layoutMode: "current", editors: { "bottom-right": { cornerRadius: 4 } } },
      { layoutMode: "current" },
    );
    expect(result.warnings.join(" ")).toContain(
      'card "bottom-right": layout "current" does not show it',
    );
  });

  it("reports a template it cannot find and still applies the rest", async () => {
    const { result, states, commit } = await apply({
      template: "no-such-template",
      images: ["https://x.test/a.jpg"],
    });
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain('template "no-such-template": not found');
    expect(result.errors[0]).toContain("instax-3");
    expect(result.applied.template).toBeNull();
    // Falls back to the layout on screen, so the image still lands. The commit
    // names no layout — the spec asked for none — so the live one is kept.
    expect(commit.layoutMode).toBeUndefined();
    expect(result.applied.layoutMode).toBe("current");
    expect(states["top-left"].imageDataUrl).toBe("https://x.test/a.jpg");
    expect(commit.write).toBe(true);
  });
});

describe("resolvePageSpec work and counters", () => {
  it("inlines an http image and keeps the warning the fetch added", async () => {
    const inlineImage = vi.fn(async (_source: string, warnings: string[]) => {
      warnings.push("image https://x.test/b.jpg: could not inline (offline)");
      return "https://x.test/b.jpg";
    });
    const { result, states } = await apply(
      { layoutMode: "2x3", images: ["https://x.test/a.jpg", "https://x.test/b.jpg"] },
      { inlineImage },
    );
    expect(inlineImage).toHaveBeenCalledTimes(2);
    expect(result.warnings.join(" ")).toContain("could not inline");
    expect(states["top-right"].imageDataUrl).toBe("https://x.test/b.jpg");
  });

  it("downloads the card pictures at the same time, not one after another", async () => {
    let started = 0;
    let releaseBoth = () => {};
    const bothStarted = new Promise<void>((resolve) => {
      releaseBoth = resolve;
    });
    const inlineImage = vi.fn(async (source: string) => {
      started += 1;
      // A later card starts before this one finishes. In a one-at-a-time loop
      // the second call never runs, so this await never ends.
      if (started === 2) releaseBoth();
      await bothStarted;
      return `data:image/png;base64,${source.slice(-5)}`;
    });
    const { result, states } = await apply(
      { layoutMode: "2x3", images: ["https://x.test/a.jpg", "https://x.test/b.jpg"] },
      { inlineImage },
    );
    expect(started).toBe(2);
    expect(inlineImage).toHaveBeenCalledTimes(2);
    expect(result.applied.images).toBe(2);
    expect(states["top-left"].imageDataUrl).toContain("data:image/png");
    expect(states["top-right"].imageDataUrl).toContain("data:image/png");
  });

  it("reports picture warnings in card order, whatever answers first", async () => {
    const inlineImage = vi.fn(async (source: string, warnings: string[]) => {
      // The second card answers first, so a shared warning list would swap them.
      const wait = source.includes("a.jpg") ? 20 : 0;
      await new Promise((resolve) => setTimeout(resolve, wait));
      warnings.push(`image ${source}: could not inline (offline)`);
      return source;
    });
    const { result } = await apply(
      { layoutMode: "2x3", images: ["https://x.test/a.jpg", "https://x.test/b.jpg"] },
      { inlineImage },
    );
    expect(result.warnings).toEqual([
      "image https://x.test/a.jpg: could not inline (offline)",
      "image https://x.test/b.jpg: could not inline (offline)",
    ]);
  });

  it("counts the cards, images, texts and QR codes it applied", async () => {
    const encodeQr = vi.fn(async () => DATA_URL);
    const { result, states } = await apply(
      {
        layoutMode: "2x3",
        images: [DATA_URL, DATA_URL],
        editors: {
          "top-left": {
            texts: [{ text: "one" }, { text: "two" }],
            qrCodes: [{ content: "https://x.test" }],
          },
        },
      },
      { encodeQr },
    );
    expect(result.ok).toBe(true);
    expect(result.applied.images).toBe(2);
    expect(result.applied.texts).toBe(2);
    expect(result.applied.qrCodes).toBe(1);
    expect(encodeQr).toHaveBeenCalledWith("https://x.test", 100);
    expect(states["top-left"].qrCodes).toHaveLength(1);
    expect(states["top-left"].qrCodes[0].dataUrl).toBe(DATA_URL);
  });

  it("encodes each QR code at the size the card draws it", async () => {
    // The raster used to be 100 px and stretched, so a 300 px code on screen
    // came from a 100 px bitmap and could fail to scan.
    const encodeQr = vi.fn(async (_content: string, size: number) => `data:${size}`);
    const { result, states } = await apply(
      {
        editors: {
          "top-left": {
            qrCodes: [
              { content: "https://x.test/big", size: 300 },
              { content: "https://x.test/small" },
            ],
          },
        },
      },
      { encodeQr },
    );

    expect(result.errors).toEqual([]);
    expect(encodeQr).toHaveBeenNthCalledWith(1, "https://x.test/big", 300);
    // The default stays 100, so the button path and a plain spec agree.
    expect(encodeQr).toHaveBeenNthCalledWith(2, "https://x.test/small", 100);
    expect(states["top-left"].qrCodes.map((qr) => qr.dataUrl)).toEqual([
      "data:300",
      "data:100",
    ]);
    expect(states["top-left"].qrCodes.map((qr) => qr.size)).toEqual([300, 100]);
  });

  it("reports a QR code it cannot encode", async () => {
    const encodeQr = vi.fn(async () => {
      throw new Error("boom");
    });
    const { result, states } = await apply(
      { editors: { "top-left": { qrCodes: [{ content: "https://x.test" }] } } },
      { encodeQr },
    );
    expect(result.ok).toBe(false);
    expect(result.errors.join(" ")).toContain("could not be encoded");
    expect(states["top-left"].qrCodes).toEqual([]);
  });

  it("writes nothing when the text is not JSON", async () => {
    const { result, commit } = await apply("{ this is not json");
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain("not valid JSON");
    expect(commit.write).toBe(false);
  });

  it("clears all four cards for reset", async () => {
    const dirty: EditorStates = {
      "top-left": { ...baseState, imageDataUrl: DATA_URL, borderColor: "#ff0000" },
      "top-right": { ...baseState, imageDataUrl: DATA_URL },
      "bottom-left": { ...baseState, imageDataUrl: DATA_URL },
      "bottom-right": { ...baseState, imageDataUrl: DATA_URL, borderColor: "#ff0000" },
    };
    const { commit, states } = await apply({ reset: true }, {}, dirty);
    expect(commit.base).toBe("reset");
    expect(commit.write).toBe(true);
    expect(states["top-left"].imageDataUrl).toBeNull();
    expect(states["top-left"].borderColor).toBe("#000000");
    expect(states["bottom-right"].imageDataUrl).toBeNull();
    expect(states["bottom-right"].borderColor).toBe("#000000");
  });
});

describe("resolvePageSpec no-op specs", () => {
  // These are the calls a model really makes to "clear the page": an empty
  // spec, or an empty picture list. Both write nothing, so neither may read as
  // a success that changed the page.
  const noOps: Array<[string, unknown]> = [
    ["an empty spec", {}],
    ["an empty images list", { images: [] }],
    ["an empty editors object", { editors: {} }],
    ["an editor object with no usable key", { editors: { "top-left": {} } }],
    ["a version alone", { version: 1 }],
    ["an empty margins object", { canvasMargins: {} }],
  ];

  for (const [label, spec] of noOps) {
    it(`reports nothing to apply for ${label}`, async () => {
      const { result, commit } = await apply(spec);
      expect(commit.write).toBe(false);
      expect(result.ok).toBe(true);
      expect(result.nothingToApply).toBe(true);
      expect(result.applied.cards).toEqual([]);
      expect(wasWritten(result)).toBe(false);
      expect(applyResultMessage(result)).toBe("Nothing to apply.");
      expect(applyResultView(result).summary).toBeNull();
    });
  }

  it("still reports a write for a layout-only spec", async () => {
    const { result, commit } = await apply({ layoutMode: "2x3" });
    expect(commit.write).toBe(true);
    expect(result.nothingToApply).toBe(false);
    expect(wasWritten(result)).toBe(true);
    expect(applyResultMessage(result)).toBe("Applied.");
  });

  it("does not count a card whose only value was rejected", async () => {
    const { result, commit } = await apply({ editors: { "top-left": { scale: "x" } } });
    // The value is rejected, so the card holds no patch: no card, no write.
    expect(result.ok).toBe(false);
    expect(result.errors.join(" ")).toContain("spec.editors.top-left.scale");
    expect(result.applied.cards).toEqual([]);
    expect(commit.write).toBe(false);
    expect(result.nothingToApply).toBe(true);
    expect(wasWritten(result)).toBe(false);
    expect(applyResultMessage(result)).toBe("Not applied. 1 error(s) below.");
  });

  it("does not count margins whose every side was rejected", async () => {
    const { result, commit } = await apply({ canvasMargins: { top: "8" } });
    // The value is rejected, so no side is kept: no margins, no write.
    expect(result.ok).toBe(false);
    expect(result.errors.join(" ")).toContain("spec.canvasMargins.top");
    expect(commit.write).toBe(false);
    expect(commit.margins).toBeUndefined();
    expect(result.nothingToApply).toBe(true);
    expect(wasWritten(result)).toBe(false);
    expect(applyResultMessage(result)).toBe("Not applied. 1 error(s) below.");
  });
});

describe("resolvePageSpec write reporting", () => {
  // A template, a layout, the margins or a reset rewrite the page with no card
  // patches at all. The card count is therefore not a proxy for "the page
  // changed", and the message must not read a real write as "Not applied".
  it("says the page changed when a template alone wrote it, even with a bad value", async () => {
    const { result, commit } = await apply({
      template: "instax-3",
      editors: { "top-left": { scale: "big" } },
    });

    expect(commit.write).toBe(true);
    expect(commit.base).toBe("template");
    expect(result.nothingToApply).toBe(false);
    // No card patch landed, so the old card-count proxy called this a failure.
    expect(result.applied.cards).toEqual([]);
    expect(result.ok).toBe(false);
    expect(wasWritten(result)).toBe(true);
    expect(applyResultMessage(result)).toBe(
      "Applied with 1 problem(s) — the page changed. See below.",
    );
  });

  it("says the page changed when only the margins were set", async () => {
    const { result, commit } = await apply({ canvasMargins: { left: 6 } });
    expect(commit.write).toBe(true);
    expect(result.applied.cards).toEqual([]);
    expect(result.nothingToApply).toBe(false);
    expect(applyResultMessage(result)).toBe("Applied.");
  });

  it("counts margins as a write when at least one side was kept", async () => {
    const { result, commit } = await apply({ canvasMargins: { top: 8, bottom: "x" } });
    expect(commit.write).toBe(true);
    expect(commit.margins).toEqual({ top: 8 });
    expect(result.nothingToApply).toBe(false);
    expect(applyResultMessage(result)).toBe(
      "Applied with 1 problem(s) — the page changed. See below.",
    );
  });
});

describe("commit helpers", () => {
  it("keeps a user edit made while the images were fetching", async () => {
    const { commit } = await resolvePageSpec({
      spec: { layoutMode: "4cards", editors: { "top-left": { scale: 2 } } },
      templates,
      layoutMode: "current",
      initialEditorState: baseState,
    });
    // The user typed into the bottom-right card during the await.
    const edited: EditorStates = {
      ...baseStates,
      "bottom-right": { ...baseState, imageDataUrl: "user-edit" },
    };
    const next = statesAfterCommit(edited, commit, baseState);
    expect(next["bottom-right"].imageDataUrl).toBe("user-edit");
    expect(next["top-left"].scale).toBe(2);
  });

  it("keeps margins the user changed and applies the spec margins on top", async () => {
    const { commit } = await resolvePageSpec({
      spec: { canvasMargins: { left: 6 } },
      templates,
      layoutMode: "current",
      initialEditorState: baseState,
    });
    const next = marginsAfterCommit({ top: 1, bottom: 2, left: 3, right: 4 }, commit);
    expect(next).toEqual({ top: 1, bottom: 2, left: 6, right: 4 });
  });

  it("takes the template margins, then the spec margins", async () => {
    const { commit } = await resolvePageSpec({
      spec: { template: "instax-3", canvasMargins: { left: 9 } },
      templates,
      layoutMode: "current",
      initialEditorState: baseState,
    });
    const next = marginsAfterCommit({ top: 99, bottom: 99, left: 99, right: 99 }, commit);
    expect(next).toEqual({ top: 4, bottom: 10, left: 9, right: 4 });
  });

  it("uses the default margins for a reset", async () => {
    const { commit } = await resolvePageSpec({
      spec: { reset: true },
      templates,
      layoutMode: "current",
      initialEditorState: baseState,
    });
    expect(marginsAfterCommit({ top: 9, bottom: 9, left: 9, right: 9 }, commit)).toEqual({
      top: 0,
      bottom: 0,
      left: 0,
      right: 0,
    });
  });
});

describe("applyResultMessage", () => {
  const make = (
    ok: boolean,
    cards: ApplyResult["applied"]["cards"],
    errors: string[],
  ): ApplyResult => ({
    ok,
    errors,
    warnings: [],
    applied: { layoutMode: "current", cards, template: null, images: 0, texts: 0, qrCodes: 0 },
  });

  it("says what happened when a page changed but had problems", () => {
    const result = make(false, ["top-left", "top-right"], [
      "spec.editors.top-left.scale: expected a number",
    ]);
    expect(applyResultMessage(result)).toBe(
      "Applied to 2 card(s) with 1 problem(s) — the page changed. See below.",
    );
  });

  it("says not applied only when nothing was written", () => {
    expect(applyResultMessage(make(false, [], ["spec: not valid JSON (x)"]))).toBe(
      "Not applied. 1 error(s) below.",
    );
    expect(applyResultMessage(make(true, [], []))).toBe("Applied.");
    expect(applyResultMessage(make(true, ["top-left"], []))).toBe("Applied to 1 card(s).");
  });

  it("says nothing to apply when the spec asked for no change", () => {
    const noOp: ApplyResult = { ...make(true, [], []), nothingToApply: true };
    expect(wasWritten(noOp)).toBe(false);
    expect(applyResultMessage(noOp)).toBe("Nothing to apply.");
    expect(applyResultView(noOp).summary).toBeNull();

    // An error names the problem, not the empty spec.
    expect(applyResultMessage({ ...noOp, ok: false, errors: ["spec: bad"] })).toBe(
      "Not applied. 1 error(s) below.",
    );
    // A replacement outranks the empty spec too.
    expect(applyResultMessage(supersededResult(noOp))).toBe(
      "Not applied. A newer apply call replaced this one.",
    );
  });

  it("says not applied when a newer apply replaced this one", () => {
    // The older call resolved a full page, but the commit never ran, so the
    // result must not read as "Applied to 4 card(s)."
    const resolved = make(true, ["top-left", "top-right", "bottom-left", "bottom-right"], []);
    const superseded = supersededResult(resolved);
    expect(superseded.superseded).toBe(true);
    expect(applyResultMessage(superseded)).toBe(
      "Not applied. A newer apply call replaced this one.",
    );
  });

  it("counts a result as written only when it applied and was not replaced", () => {
    const full: ApplyResult = {
      ok: true,
      errors: [],
      warnings: [],
      applied: {
        layoutMode: "4cards-portrait",
        cards: ["top-left", "top-right", "bottom-left", "bottom-right"],
        template: "instax-3",
        images: 4,
        texts: 0,
        qrCodes: 0,
      },
    };
    expect(wasWritten(full)).toBe(true);
    expect(isSuperseded(full)).toBe(false);

    const replaced = supersededResult(full);
    // `ok` is true, so `ok` alone would claim a write that never happened.
    expect(replaced.ok).toBe(true);
    expect(isSuperseded(replaced)).toBe(true);
    expect(wasWritten(replaced)).toBe(false);

    // A result that carries only the warning, no flag, is still a replacement.
    expect(wasWritten({ ...full, warnings: [SUPERSEDED_WARNING] })).toBe(false);
    // A call with problems still writes what it could read, so `ok` alone does
    // not decide whether the page changed.
    const withProblems: ApplyResult = {
      ...full,
      ok: false,
      errors: ["spec.editors.top-left.scale: expected a number"],
    };
    expect(wasWritten(withProblems)).toBe(true);
    expect(applyResultMessage(withProblems)).toBe(
      "Applied to 4 card(s) with 1 problem(s) — the page changed. See below.",
    );
  });

  it("shows no green summary for a replaced apply, and its warning only once", () => {
    const full = make(true, ["top-left", "top-right", "bottom-left", "bottom-right"], []);
    full.applied.template = "instax-3";
    full.applied.images = 4;
    full.applied.qrCodes = 1;
    full.warnings = ["top-right: could not inline https://x.test/b.jpg"];

    expect(applyResultView(full)).toEqual({
      warnings: ["top-right: could not inline https://x.test/b.jpg"],
      summary: 'Template "instax-3" · 4 image(s) · 0 text(s) · 1 QR code(s)',
    });

    const replaced = supersededResult(full);
    const view = applyResultView(replaced);
    // The result sentence already says the apply was replaced, so the summary
    // must not contradict it and the warning must not repeat it.
    expect(view.summary).toBeNull();
    expect(view.warnings).toEqual(["top-right: could not inline https://x.test/b.jpg"]);
    expect(view.warnings).not.toContain(SUPERSEDED_WARNING);
    expect(applyResultMessage(replaced)).toBe("Not applied. A newer apply call replaced this one.");
  });

  it("shows no summary when the template was not set", () => {
    expect(applyResultView(make(true, ["top-left"], [])).summary).toBeNull();
  });
});

describe("buildSpecUrl", () => {
  it("round-trips a small spec", () => {
    const spec = { layoutMode: "2x3", images: ["https://x.test/a.jpg"] };
    const built = buildSpecUrl("http://localhost:5280/?old=1#hash", spec);
    expect(built.error).toBeUndefined();
    expect(built.url).toMatch(/^http:\/\/localhost:5280\/\?page=/);
    const param = built.url!.split("page=")[1];
    expect(decodeSpecParam(param).value).toEqual(spec);
  });

  it("refuses a link that a data: image makes too big", () => {
    const spec = {
      editors: {
        "top-left": { image: `data:image/jpeg;base64,${"A".repeat(MAX_SPEC_URL_LENGTH)}` },
      },
    };
    const built = buildSpecUrl("http://localhost:5280/", spec);
    expect(built.url).toBeUndefined();
    expect(built.error).toContain(String(MAX_SPEC_URL_LENGTH));
    expect(built.error).toContain("specUrl");
  });
});

describe("statesFromTemplate", () => {
  const template = templates.find((candidate) => candidate.name === "instax-3")!;

  it("drops every picture and keeps the card settings", () => {
    const withPicture: ComprehensiveTemplate = {
      ...template,
      editorStates: {
        ...template.editorStates,
        "top-left": {
          ...template.editorStates["top-left"],
          imageDataUrl: "data:image/png;base64,AAAA",
        },
      },
    };

    const states = statesFromTemplate(withPicture);

    expect(states["top-left"].imageDataUrl).toBeNull();
    expect(states["top-right"].imageDataUrl).toBeNull();
    expect(states["top-left"].borderThicknessBottom).toBe(
      template.editorStates["top-left"].borderThicknessBottom,
    );
    expect(states["top-right"].scale).toBe(template.editorStates["top-right"].scale);
  });

  it("copies the nested text and QR arrays, so an edit cannot reach the template", () => {
    const source = template.editorStates["top-left"];
    const copy = statesFromTemplate(template)["top-left"];

    expect(copy.texts).not.toBe(source.texts);
    expect(copy.texts[0]).not.toBe(source.texts[0]);
    expect(copy.qrCodes).not.toBe(source.qrCodes);

    const textCount = source.texts.length;
    copy.texts.push({
      id: "later",
      x: 1,
      y: 1,
      content: "x",
      fontSize: 10,
      fontFamily: "Arial",
      fill: "#000000",
    });
    copy.qrCodes.push({
      id: "later",
      x: 1,
      y: 1,
      dataUrl: "data:image/png;base64,AAAA",
      size: 10,
    });

    expect(source.texts).toHaveLength(textCount);
    expect(source.qrCodes).toHaveLength(0);
  });

  it("fills a card the saved template does not hold, instead of throwing", () => {
    // Templates come from localStorage and Drive, and are never validated, so a
    // file with one card is a real input. The old code dereferenced every slot
    // and threw `Cannot read properties of undefined (reading 'texts')`.
    const oneCard = {
      ...template,
      editorStates: {
        "top-left": template.editorStates["top-left"],
      } as EditorStates,
    };

    const states = statesFromTemplate(oneCard);

    // Every card is a full state, taken from the one card the file does hold.
    for (const slot of ["top-left", "top-right", "bottom-left", "bottom-right"] as const) {
      expect(states[slot]).toBeDefined();
      expect(states[slot].imageDataUrl).toBeNull();
      expect(states[slot].scale).toBe(template.editorStates["top-left"].scale);
      expect(states[slot].texts).not.toBe(template.editorStates["top-left"].texts);
    }
    expect(states["top-right"].borderColor).toBe(
      template.editorStates["top-left"].borderColor,
    );
  });

  it("falls back to a fresh card when the template holds no card at all", () => {
    const none = {
      ...template,
      editorStates: undefined as unknown as EditorStates,
    };
    const states = statesFromTemplate(none);
    expect(states["bottom-right"].borderColor).toBe("#000000");
    expect(states["bottom-right"].scale).toBe(1);
    expect(states["bottom-right"].texts).toEqual([]);
  });
});

describe("applyInSequence", () => {
  it("retires the older ticket as soon as a newer call starts", () => {
    const sequence = createApplySequence();
    const first = sequence.next();
    expect(first.isCurrent()).toBe(true);

    const second = sequence.next();
    expect(second.id).toBeGreaterThan(first.id);
    expect(first.isCurrent()).toBe(false);
    expect(second.isCurrent()).toBe(true);
  });

  it("writes the page when no newer call started", async () => {
    let layoutMode: LayoutMode = "current";
    const result = await applyInSequence(
      createApplySequence(),
      () =>
        resolvePageSpec({
          spec: { layoutMode: "2x3", images: ["https://x.test/a.jpg"] },
          templates,
          layoutMode: "current",
          initialEditorState: baseState,
        }),
      (plan) => {
        layoutMode = plan.layoutMode;
      },
    );

    expect(layoutMode).toBe("2x3");
    expect(result.warnings).toEqual([]);
  });

  it("writes nothing when an older apply resolves after a newer one", async () => {
    const sequence = createApplySequence();
    // The page as the app holds it: layout plus the four card states.
    const page: { layoutMode: LayoutMode; states: EditorStates } = {
      layoutMode: "current",
      states: baseStates,
    };
    const commit = (plan: PageSpecCommit) => {
      page.layoutMode = plan.layoutMode;
      page.states = statesAfterCommit(page.states, plan, baseState);
    };

    // The older call finishes its downloads only when the test says so, so the
    // newer call wins the race exactly as it does in the app.
    let releaseOlder = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseOlder = resolve;
    });

    const older = applyInSequence(
      sequence,
      async () => {
        const resolved = await resolvePageSpec({
          spec: {
            layoutMode: "2x3",
            images: ["https://x.test/old-1.jpg", "https://x.test/old-2.jpg"],
          },
          templates,
          layoutMode: "current",
          initialEditorState: baseState,
        });
        await gate;
        return resolved;
      },
      commit,
    );

    const newer = await applyInSequence(
      sequence,
      () =>
        resolvePageSpec({
          spec: {
            template: "instax-3",
            images: [
              "https://x.test/new-1.jpg",
              "https://x.test/new-2.jpg",
              "https://x.test/new-3.jpg",
              "https://x.test/new-4.jpg",
            ],
          },
          templates,
          layoutMode: "current",
          initialEditorState: baseState,
        }),
      commit,
    );

    releaseOlder();
    const superseded = await older;

    // The newer layout and the newer cards are still on the page.
    expect(newer.warnings).toEqual([]);
    expect(page.layoutMode).toBe("4cards-portrait");
    expect(page.states["top-left"].imageDataUrl).toBe("https://x.test/new-1.jpg");
    expect(page.states["top-right"].imageDataUrl).toBe("https://x.test/new-2.jpg");
    expect(page.states["bottom-left"].imageDataUrl).toBe("https://x.test/new-3.jpg");
    expect(page.states["bottom-right"].imageDataUrl).toBe("https://x.test/new-4.jpg");

    // The older call reports its own result and says it wrote nothing.
    expect(superseded.applied.layoutMode).toBe("2x3");
    expect(superseded.warnings).toContain(SUPERSEDED_WARNING);
    expect(superseded.superseded).toBe(true);
    expect(applyResultMessage(superseded)).toBe(
      "Not applied. A newer apply call replaced this one.",
    );
    expect(applyResultMessage(newer)).toBe("Applied to 4 card(s).");
  });
});

describe("resolvePageSpec hardens a saved template", () => {
  // Templates come from localStorage and Drive and are never validated, so a
  // file without a layout or without margins is a real input. Both used to be
  // copied straight into the committed page: `layoutMode: undefined` reached
  // the store, and every later apply threw in `LAYOUT_SLOTS[layout].includes`
  // while `get()` / `toUrl()` threw "is not iterable".
  const instax = templates.find((candidate) => candidate.name === "instax-3")!;

  function brokenTemplate(over: Record<string, unknown>): ComprehensiveTemplate {
    return { ...instax, ...over } as ComprehensiveTemplate;
  }

  it("keeps the layout on screen when a template has no layoutMode", async () => {
    const broken = brokenTemplate({ layoutMode: undefined });
    const images = ["https://x.test/a.jpg"];

    const { result, commit } = await apply({ template: "instax-3", images }, {
      templates: [broken],
      layoutMode: "2x3",
    });

    // No `undefined` may reach the store or the result. The commit names no
    // layout, so the store keeps the live one; the result reports the resolved
    // layout the pictures were mapped onto.
    expect(commit.layoutMode).toBeUndefined();
    expect(result.applied.layoutMode).toBe("2x3");
    expect(Object.keys(LAYOUT_SLOTS)).toContain(result.applied.layoutMode);
    expect(LAYOUT_SLOTS[result.applied.layoutMode]).toEqual(["top-left", "top-right"]);
    expect(result.warnings.join(" ")).toContain("layoutMode is missing");
    expect(result.warnings.join(" ")).toContain("2x3");
    expect(result.errors).toEqual([]);
  });

  it("keeps the layout on screen when a template names an unknown layout", async () => {
    const broken = brokenTemplate({ layoutMode: "banana" });

    const { result, commit } = await apply({ template: "instax-3" }, {
      templates: [broken],
      layoutMode: "current",
    });

    expect(commit.layoutMode).toBeUndefined();
    expect(result.applied.layoutMode).toBe("current");
    expect(LAYOUT_SLOTS[result.applied.layoutMode]).toEqual(["top-left"]);
    expect(result.warnings.join(" ")).toContain('"banana" is not a known layout');
  });

  it("applies a spec after a broken template without throwing", async () => {
    // The reported failure: apply({template:"broken"}) wrote an undefined
    // layout, then the next apply threw while mapping the pictures.
    const broken = brokenTemplate({ layoutMode: undefined });
    const store = createCommittedPage({
      layoutMode: "2x3",
      canvasMargins: { ...DEFAULT_MARGINS },
      editorStates: baseStates,
    });

    const first = await applyToCommittedPage(
      store,
      createApplySequence(),
      { template: "instax-3" },
      { templates: [broken], initialEditorState: baseState },
    );
    expect(first.ok).toBe(true);

    const second = await applyToCommittedPage(
      store,
      createApplySequence(),
      { images: ["https://x.test/a.jpg", "https://x.test/b.jpg"] },
      { templates: [broken], initialEditorState: baseState },
    );

    expect(second.errors).toEqual([]);
    expect(second.applied.layoutMode).toBe("2x3");
    expect(second.applied.cards).toEqual(["top-left", "top-right"]);
    expect(store.read().editorStates["top-right"].imageDataUrl).toBe(
      "https://x.test/b.jpg",
    );
  });

  it("uses the default margins when a template has no canvasMargins", async () => {
    const broken = brokenTemplate({ canvasMargins: undefined });

    const { result, commit } = await apply({ template: "instax-3" }, {
      templates: [broken],
    });

    expect(commit.baseMargins).toEqual(DEFAULT_MARGINS);
    // No `undefined * multiplier` = NaN in the print path.
    for (const side of ["top", "bottom", "left", "right"] as const) {
      expect(Number.isFinite(commit.baseMargins![side])).toBe(true);
    }
    expect(result.warnings.join(" ")).toContain("canvasMargins");
  });

  it("keeps the margins it can read and defaults only the bad sides", async () => {
    const broken = brokenTemplate({
      canvasMargins: { top: 8, bottom: "6", left: Number.NaN } as never,
    });

    const { result, commit } = await apply({ template: "instax-3" }, {
      templates: [broken],
    });

    expect(commit.baseMargins).toEqual({ top: 8, bottom: 0, left: 0, right: 0 });
    const warning = result.warnings.find((line) => line.includes("canvasMargins"));
    expect(warning).toContain("bottom, left, right");
    expect(warning).toContain("default 0");
  });
});

/**
 * The app has two more doors for a saved layout and saved margins: the template
 * thumbnail a person clicks (`loadComprehensiveTemplate`) and a Drive file
 * (`handleLoadFromDrive`). Both call `knownLayout` / `marginsFromTemplate` /
 * `marginsFromValue`, the same checks the spec path uses. This describe runs
 * that wiring as a module, because a stored template or Drive file is never
 * validated on the way in: a layout the app cannot render used to reach the
 * committed page and made `get()`, `toUrl()` and the panel's "Load current page"
 * throw "is not iterable", and an empty margins object printed a blank sheet
 * because `undefined * multiplier` is `NaN`.
 */
describe("a saved template or Drive file loaded by the app", () => {
  const instax = templates.find((candidate) => candidate.name === "instax-3")!;

  function stored(over: Record<string, unknown>): ComprehensiveTemplate {
    return { ...instax, ...over } as ComprehensiveTemplate;
  }

  /** What `loadComprehensiveTemplate` writes, in the same order. */
  function loadTemplate(template: ComprehensiveTemplate, current: LayoutMode) {
    const settings = templatePageSettings(template, current);
    const store = createCommittedPage({
      layoutMode: settings.layoutMode,
      canvasMargins: settings.canvasMargins ?? DEFAULT_MARGINS,
      editorStates: statesFromTemplate(template),
    });
    return { store, warnings: settings.warnings, settings };
  }

  const damaged: Array<[string, Record<string, unknown>]> = [
    ["an unknown layoutMode and empty margins", { layoutMode: "4card", canvasMargins: {} }],
    ["no layoutMode and no canvasMargins", { layoutMode: undefined, canvasMargins: undefined }],
  ];

  it.each(damaged)(
    "leaves a valid committed page with %s",
    async (_label, over) => {
      const { store, warnings } = loadTemplate(stored(over), "2x3");
      const page = store.read();

      // The layout on screen is kept, so every later read has real slots.
      expect(page.layoutMode).toBe("2x3");
      expect(LAYOUT_SLOTS[page.layoutMode]).toEqual(["top-left", "top-right"]);
      expect(warnings.join(" ")).toContain("instax-3");

      // The print path multiplies each side, so no side may be undefined or NaN.
      expect(Object.keys(page.canvasMargins).sort()).toEqual([
        "bottom",
        "left",
        "right",
        "top",
      ]);
      for (const side of ["top", "bottom", "left", "right"] as const) {
        expect(Number.isFinite(page.canvasMargins[side])).toBe(true);
        expect(Number.isFinite(page.canvasMargins[side] * 3)).toBe(true);
      }

      // `get()` on the committed page, the call that used to throw.
      const snapshot = stateToPageSpec(page);
      expect(snapshot.layoutMode).toBe("2x3");
      expect(Object.keys(snapshot.editors)).toEqual(["top-left", "top-right"]);

      // `toUrl()`, the other call that used to throw.
      const url = buildSpecUrl("https://example.test/index.html", snapshot);
      expect(url.error).toBeUndefined();
      expect(url.url).toContain("?page=");

      // The page keeps working: a later apply still maps pictures onto the slots.
      const second = await applyToCommittedPage(
        store,
        createApplySequence(),
        { images: ["https://x.test/a.jpg", "https://x.test/b.jpg"] },
        { templates, initialEditorState: baseState },
      );
      expect(second.errors).toEqual([]);
      expect(second.applied.cards).toEqual(["top-left", "top-right"]);
      expect(store.read().editorStates["top-right"].imageDataUrl).toBe(
        "https://x.test/b.jpg",
      );
    },
  );

  it("keeps a sound stored template exactly as saved", async () => {
    const { store, warnings } = loadTemplate(instax, "current");

    expect(warnings).toEqual([]);
    expect(store.read().layoutMode).toBe(instax.layoutMode);
    expect(store.read().canvasMargins).toEqual(instax.canvasMargins);
  });

  /**
   * A finite number is not a usable margin. `preparePrintContent` computes
   * `contentWidth = highResWidth - left * 3 - right * 3`, so a stored 5000 made
   * the print area negative and printed a blank sheet, with only a console
   * warning. The spec path already clamps to `LIMITS.canvasMargins`; a stored
   * template and a Drive file must land in the same range.
   */
  it("clamps a margin side outside the slider range instead of printing blank", async () => {
    const warnings: string[] = [];

    const margins = marginsFromValue(
      { top: 5000, bottom: -5, left: 7, right: 8 },
      "the saved page",
      warnings,
    );

    expect(margins).toEqual({ top: LIMITS.canvasMargins.max, bottom: LIMITS.canvasMargins.min, left: 7, right: 8 });
    expect(warnings.join(" ")).toContain("top 5000");
    expect(warnings.join(" ")).toContain("clamped to 100");
    expect(warnings.join(" ")).toContain("bottom -5");
    expect(warnings.join(" ")).toContain("clamped to 0");
  });

  it("keeps the print area positive for a template saved with a huge margin", async () => {
    const { store, warnings } = loadTemplate(
      stored({ canvasMargins: { top: 5000, bottom: -5, left: 9, right: 4 } }),
      "current",
    );
    const page = store.read();

    expect(page.canvasMargins).toEqual({
      top: LIMITS.canvasMargins.max,
      bottom: LIMITS.canvasMargins.min,
      left: 9,
      right: 4,
    });
    expect(warnings.join(" ")).toContain("clamped");

    // The same arithmetic `preparePrintContent` does.
    const sheetWidth = 1200;
    const contentWidth = sheetWidth - page.canvasMargins.left * 3 - page.canvasMargins.right * 3;
    expect(contentWidth).toBeGreaterThan(0);
  });

  it("clamps a Drive file's margin sides through the same check", () => {
    const settings = savedPageSettings(
      { layoutMode: "2x3", canvasMargins: { top: -5, bottom: 5000, left: 4, right: 6 } },
      "current",
    );

    expect(settings.canvasMargins).toEqual({
      top: LIMITS.canvasMargins.min,
      bottom: LIMITS.canvasMargins.max,
      left: 4,
      right: 6,
    });
    expect(settings.warnings.join(" ")).toContain("clamped");
  });

  /**
   * The two doors must share one rule. If the spec path grows its own copy of
   * the template check, the words it prints drift from the words the thumbnail
   * click prints, and a fix lands on one path only.
   */
  it("gives the spec path and the template button the same words", async () => {
    const damagedTemplates: Array<[string, Record<string, unknown>]> = [
      ["an unknown layout and one bad side", { layoutMode: "4card", canvasMargins: { top: 3 } }],
      ["no layout and no margins", { layoutMode: undefined, canvasMargins: undefined }],
      ["a layout and a quoted side", { layoutMode: "2x3", canvasMargins: { bottom: "6" } }],
    ];

    for (const [label, over] of damagedTemplates) {
      const template = stored(over);
      const direct = templatePageSettings(template, "current");
      const { result, commit } = await apply(
        { template: "instax-3" },
        { templates: [template], layoutMode: "current" },
      );

      // Same words, same layout, same margins: one rule, two callers.
      expect({ label, warnings: result.warnings }).toEqual({
        label,
        warnings: direct.warnings,
      });
      expect(result.applied.layoutMode).toBe(direct.layoutMode);
      expect(commit.baseMargins).toEqual(direct.canvasMargins);
      expect(result.errors).toEqual([]);
    }

    // The fallback layout belongs to the screen, not to the template, so the
    // spec must not ask for it and overwrite the live layout on commit.
    const broken = stored({ layoutMode: "4card" });
    const { commit } = await apply(
      { template: "instax-3" },
      { templates: [broken], layoutMode: "2x3" },
    );
    expect(templatePageSettings(broken, "2x3").layoutFromSaved).toBeUndefined();
    expect(commit.layoutMode).toBeUndefined();
    expect(commit.base).toBe("template");

    // A sound template does name its layout, so the commit carries it.
    const sound = templatePageSettings(instax, "current");
    expect(sound.layoutFromSaved).toBe(instax.layoutMode);
    const applied = await apply({ template: "instax-3" }, { templates: [instax] });
    expect(applied.commit.layoutMode).toBe(instax.layoutMode);
    expect(applied.result.warnings).toEqual([]);
  });

  it("reads a Drive file's layout and margins through the same check", () => {
    // A Drive file saved by an older build: unknown layout, a quoted margin.
    const damaged = savedPageSettings(
      { layoutMode: "4card", canvasMargins: { top: 8, bottom: "6" } },
      "current",
    );
    expect(damaged.layoutMode).toBe("current");
    expect(damaged.canvasMargins).toEqual({ top: 8, bottom: 0, left: 0, right: 0 });
    expect(damaged.warnings.join(" ")).toContain("the saved page");
    expect(damaged.warnings.join(" ")).toContain('"4card" is not a known layout');

    // A file with no margins leaves the page's own margins alone.
    expect(savedPageSettings({ layoutMode: "2x3" }, "current").canvasMargins).toBeUndefined();

    // A sound file is adopted whole, with no warning.
    const clean = savedPageSettings(
      { layoutMode: "4cards-portrait", canvasMargins: { top: 1, bottom: 2, left: 3, right: 4 } },
      "current",
    );
    expect(clean).toEqual({
      layoutMode: "4cards-portrait",
      layoutFromSaved: "4cards-portrait",
      canvasMargins: { top: 1, bottom: 2, left: 3, right: 4 },
      warnings: [],
    });

    // The raw checks the app used to call are still sound on their own.
    expect(knownLayout("4card")).toBeUndefined();
    expect(knownLayout("4cards-portrait")).toBe("4cards-portrait");
  });

  /**
   * A Drive file is never validated, and the app used to adopt its card states
   * raw. A card saved without `texts`/`qrCodes`, or a file missing a whole
   * card, wrote an incomplete card into React state and the committed store:
   * `stateToPageSpec` threw on `texts.map` for `get()` and `toUrl()`, and
   * `Editor.tsx` threw on the same arrays for the render. It is the same class
   * of failure as a damaged layout or margins, one field away.
   */
  it("repairs a Drive file's partial cards before they reach the page", async () => {
    const saved = {
      "top-left": {
        ...baseState,
        imageDataUrl: DATA_URL,
        defaultTextContent: "first",
        // A truncated card: the two arrays are gone.
        texts: undefined,
        qrCodes: undefined,
      },
      "top-right": { ...baseState, defaultTextContent: "second" },
      "bottom-left": { ...baseState, defaultTextContent: "third" },
      // No `bottom-right` card at all.
    } as unknown as EditorStates;

    const settings = savedPageSettings({ layoutMode: "4cards", canvasMargins: {} }, "current");
    const store = createCommittedPage({
      layoutMode: settings.layoutMode,
      canvasMargins: settings.canvasMargins ?? DEFAULT_MARGINS,
      editorStates: statesFromSaved(saved),
    });
    const page = store.read();

    for (const slot of ["top-left", "top-right", "bottom-left", "bottom-right"] as const) {
      const card = page.editorStates[slot];
      // What `Editor.tsx` renders, the calls that used to throw.
      expect(() => card.texts.map((text) => text.content)).not.toThrow();
      expect(() => card.qrCodes.map((code) => code.dataUrl)).not.toThrow();
      // Every scalar holds a real value, so the controls and the print path read one.
      expect(typeof card.defaultTextContent).toBe("string");
      expect(Number.isFinite(card.scale)).toBe(true);
      expect(Number.isFinite(card.cornerRadius)).toBe(true);
    }

    // A card the file does not hold falls back to the first card it does hold.
    expect(page.editorStates["bottom-right"].defaultTextContent).toBe("first");
    expect(page.editorStates["top-left"].texts).toEqual([]);
    // A Drive file keeps the picture; a template drops it.
    expect(page.editorStates["top-left"].imageDataUrl).toBe(DATA_URL);

    // `get()` and `toUrl()`, the two calls that used to throw for the session.
    const snapshot = stateToPageSpec(page);
    expect(snapshot.layoutMode).toBe("4cards");
    expect(Object.keys(snapshot.editors)).toEqual([
      "top-left",
      "top-right",
      "bottom-left",
      "bottom-right",
    ]);
    const url = buildSpecUrl("https://example.test/index.html", snapshot);
    expect(url.error).toBeUndefined();
    expect(url.url).toContain("?page=");

    // The repaired page still takes a later apply.
    const second = await applyToCommittedPage(
      store,
      createApplySequence(),
      { editors: { "top-left": { texts: [{ text: "after" }] } } },
      { templates, initialEditorState: baseState },
    );
    expect(second.errors).toEqual([]);
    expect(store.read().editorStates["top-left"].texts[0].content).toBe("after");
  });

  it("gives a Drive file with no usable cards four fresh ones, and copies shared arrays", () => {
    for (const saved of [undefined, null, "not cards", 42, {}]) {
      const states = statesFromSaved(saved);
      for (const slot of ["top-left", "top-right", "bottom-left", "bottom-right"] as const) {
        expect(states[slot]).toEqual(baseState);
      }
    }

    // Two cards that fall back to the same saved card must not share its arrays,
    // or an edit of one card would edit the other.
    const states = statesFromSaved({
      "top-left": { ...baseState, texts: [{ ...TEXT }] },
    });
    states["top-right"].texts.push({ ...TEXT, id: "second" });
    expect(states["top-left"].texts).toHaveLength(1);
    expect(states["top-left"].texts[0].id).toBe("one");
  });
});

describe("comprehensiveTemplateFrom — a page as a saved template", () => {
  function pageWithPicture() {
    const store = createCommittedPage({
      layoutMode: "4cards",
      canvasMargins: { top: 3, bottom: 4, left: 5, right: 6 },
      editorStates: {
        "top-left": {
          ...baseState,
          imageDataUrl: DATA_URL,
          texts: [{ ...TEXT }],
          qrCodes: [{ id: "qr-one", x: 2, y: 3, dataUrl: DATA_URL, size: 40 }],
        },
        "top-right": { ...baseState, imageDataUrl: DATA_URL },
        "bottom-left": { ...baseState },
        "bottom-right": { ...baseState },
      },
    });
    return store.read();
  }

  it("keeps the layout, the margins, the texts and the QR codes, and drops the pictures", () => {
    const saved = comprehensiveTemplateFrom("my-page", pageWithPicture());

    expect(saved.name).toBe("my-page");
    expect(saved.layoutMode).toBe("4cards");
    expect(saved.canvasMargins).toEqual({ top: 3, bottom: 4, left: 5, right: 6 });
    expect(saved.editorStates["top-left"].texts).toHaveLength(1);
    expect(saved.editorStates["top-left"].qrCodes).toHaveLength(1);
    // A template never stores a picture, which is why the controls say so.
    for (const slot of ["top-left", "top-right", "bottom-left", "bottom-right"] as const) {
      expect(saved.editorStates[slot].imageDataUrl).toBeNull();
    }
    expect(saved.thumbnailDataUrl).toBe("");
    expect(typeof saved.createdAt).toBe("string");
  });

  it("can carry a thumbnail, for the controls of a save made by hand", () => {
    const saved = comprehensiveTemplateFrom("thumb", pageWithPicture(), {
      thumbnailDataUrl: DATA_URL,
      createdAt: "2026-01-02T03:04:05.000Z",
    });
    expect(saved.thumbnailDataUrl).toBe(DATA_URL);
    expect(saved.createdAt).toBe("2026-01-02T03:04:05.000Z");
  });

  it("copies the cards, so an edit of the live page cannot rewrite the saved template", () => {
    const page = pageWithPicture();
    const saved = comprehensiveTemplateFrom("snapshot", page);

    page.editorStates["top-left"].texts.push({ ...TEXT, id: "second" });
    page.canvasMargins.top = 99;

    expect(saved.editorStates["top-left"].texts).toHaveLength(1);
    expect(saved.canvasMargins.top).toBe(3);
  });
});
