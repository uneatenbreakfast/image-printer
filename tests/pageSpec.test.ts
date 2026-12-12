import { describe, it, expect } from "vitest";
import {
  LAYOUT_MODES,
  LAYOUT_SLOTS,
  decodeSpecParam,
  encodeSpecParam,
  extractSpecSource,
  isImageSource,
  mergeEditorState,
  normalizePageSpec,
  specSourceFor,
  stateToPageSpec,
} from "../src/pageSpec";
import { resolvePageSpec } from "../src/pageSpecApply";
import type { EditorState, EditorStates, Slot } from "../src/types";

const DATA_URL = "data:image/png;base64,iVBORw0KGgo=";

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

describe("isImageSource", () => {
  it("accepts https, http and data image URLs", () => {
    expect(isImageSource("https://example.com/a.jpg")).toBe(true);
    expect(isImageSource("http://example.com/a.jpg")).toBe(true);
    expect(isImageSource(DATA_URL)).toBe(true);
  });

  it("rejects other strings", () => {
    expect(isImageSource("javascript:alert(1)")).toBe(false);
    expect(isImageSource("file:///etc/passwd")).toBe(false);
    expect(isImageSource("data:text/html,<b>x</b>")).toBe(false);
    expect(isImageSource("")).toBe(false);
  });
});

describe("normalizePageSpec", () => {
  it("rejects a non-object spec", () => {
    const result = normalizePageSpec("nope");
    expect(result.errors).toEqual(["spec: expected a JSON object"]);
  });

  it("reads the whole page in one spec", () => {
    const { page, errors } = normalizePageSpec({
      version: 1,
      template: "instax-3",
      layoutMode: "4cards-portrait",
      canvasMargins: { top: 12, left: 4 },
      images: ["https://example.com/1.jpg", "https://example.com/2.jpg"],
      editors: {
        "top-left": {
          image: "https://example.com/override.jpg",
          scale: 1.2,
          rotation: 4,
          contrast: 10,
          brightness: 0.1,
          borderColor: "#ff0000",
          borderThickness: 6,
          cornerRadius: 8,
          texts: [
            { text: "Garage sale", x: 10, y: 20, fontSize: 24, color: "#111111", bold: true },
          ],
          qrCodes: [{ content: "https://example.com", x: 5, y: 5, size: 40 }],
          defaultTextContent: "Headline",
          defaultTextFontSize: 18,
          defaultTextColor: "#222222",
        },
      },
    });

    expect(errors).toEqual([]);
    expect(page.template).toBe("instax-3");
    expect(page.layoutMode).toBe("4cards-portrait");
    expect(page.canvasMargins).toEqual({ top: 12, left: 4 });
    // images fill cards in reading order, the explicit editor wins
    expect(page.editors["top-left"]?.image).toBe("https://example.com/override.jpg");
    expect(page.editors["top-right"]?.image).toBe("https://example.com/2.jpg");
    const patch = page.editors["top-left"]!;
    expect(patch.scale).toBe(1.2);
    expect(patch.rotation).toBe(4);
    expect(patch.contrast).toBe(10);
    expect(patch.brightness).toBe(0.1);
    expect(patch.borderColor).toBe("#ff0000");
    expect(patch.borderThicknessTop).toBe(6);
    expect(patch.borderThicknessBottom).toBe(6);
    expect(patch.cornerRadius).toBe(8);
    expect(patch.texts).toHaveLength(1);
    expect(patch.texts![0]).toMatchObject({
      content: "Garage sale",
      x: 10,
      y: 20,
      fontSize: 24,
      fill: "#111111",
      fontStyle: "bold",
    });
    expect(patch.qrCodes![0]).toMatchObject({
      x: 5,
      y: 5,
      size: 40,
      content: "https://example.com",
    });
    expect(patch.defaultTextContent).toBe("Headline");
    expect(patch.defaultTextFontSize).toBe(18);
    expect(patch.defaultTextColor).toBe("#222222");
  });

  it("keeps single-card layouts to one image", () => {
    const { page, warnings } = normalizePageSpec({
      layoutMode: "current",
      images: ["https://example.com/1.jpg", "https://example.com/2.jpg"],
    });
    expect(page.editors["top-left"]?.image).toBe("https://example.com/1.jpg");
    expect(page.editors["top-right"]).toBeUndefined();
    expect(warnings.join(" ")).toContain("layout \"current\" shows 1");
  });

  it("defaults the image slot order from the layout that is given", () => {
    const { page } = normalizePageSpec({
      layoutMode: "2x3",
      images: ["https://example.com/a.jpg", "https://example.com/b.jpg"],
    });
    expect(page.editors["top-left"]?.image).toBe("https://example.com/a.jpg");
    expect(page.editors["top-right"]?.image).toBe("https://example.com/b.jpg");
  });

  it("reports bad values but keeps the good ones", () => {
    const { page, errors } = normalizePageSpec({
      layoutMode: "portrait",
      canvasMargins: { top: -5 },
      images: ["javascript:alert(1)"],
      editors: {
        "top-left": { scale: "big", borderColor: "not a color" },
        nowhere: { image: DATA_URL },
      },
    });
    expect(errors.join("\n")).toContain("spec.layoutMode");
    expect(errors.join("\n")).toContain("spec.canvasMargins.top: must be >= 0");
    expect(errors.join("\n")).toContain("spec.images[0]");
    expect(errors.join("\n")).toContain("spec.editors.top-left.scale");
    expect(errors.join("\n")).toContain("spec.editors.top-left.borderColor");
    expect(errors.join("\n")).toContain("spec.editors.nowhere");
    expect(page.layoutMode).toBeUndefined();
    // Both of this card's values were rejected, so it holds no patch: it is not
    // an applied card and must not make the spec report a write.
    expect(page.editors["top-left"]).toBeUndefined();
  });

  it("keeps the good values of a card and drops the bad ones", () => {
    const { page, errors } = normalizePageSpec({
      editors: { "top-left": { scale: "big", cornerRadius: 12 } },
    });
    expect(errors.join("\n")).toContain("spec.editors.top-left.scale");
    expect(page.editors["top-left"]).toEqual({ cornerRadius: 12 });
  });

  it("clears an image with null", () => {
    const { page } = normalizePageSpec({ editors: { "top-left": { image: null } } });
    expect(page.editors["top-left"]?.image).toBeNull();
  });

  it("requires text content", () => {
    const { errors } = normalizePageSpec({
      editors: { "top-left": { texts: [{ x: 1, y: 2 }] } },
    });
    expect(errors[0]).toContain("spec.editors.top-left.texts[0].text");
  });

  it("takes a ready QR data URL without content", () => {
    const { page, errors } = normalizePageSpec({
      editors: { "top-left": { qrCodes: [{ dataUrl: DATA_URL }] } },
    });
    expect(errors).toEqual([]);
    expect(page.editors["top-left"]?.qrCodes?.[0]).toMatchObject({
      dataUrl: DATA_URL,
      x: 100,
      y: 100,
      size: 100,
    });
  });

  it("marks reset", () => {
    const { page } = normalizePageSpec({ reset: true });
    expect(page.reset).toBe(true);
  });

  it("accepts fill and content as aliases", () => {
    const { page } = normalizePageSpec({
      editors: {
        "top-left": { texts: [{ content: "Alias", fill: "#00ff00" }] },
      },
    });
    expect(page.editors["top-left"]?.texts?.[0]).toMatchObject({
      content: "Alias",
      fill: "#00ff00",
    });
  });
});

describe("mergeEditorState", () => {
  it("applies only the keys that are given", () => {
    const merged = mergeEditorState(baseState, { scale: 2, borderColor: "#123456" });
    expect(merged.scale).toBe(2);
    expect(merged.borderColor).toBe("#123456");
    expect(merged.rotation).toBe(0);
    expect(merged.texts).toEqual([]);
  });

  it("replaces texts and clears the image", () => {
    const withText = mergeEditorState(baseState, {
      image: null,
      texts: [
        { id: "t1", x: 1, y: 2, content: "Hi", fontSize: 12, fontFamily: "Arial", fill: "#000" },
      ],
    });
    expect(withText.imageDataUrl).toBeNull();
    expect(withText.texts).toHaveLength(1);
    expect(withText.texts[0].content).toBe("Hi");
  });

  it("drops QR entries that have no encoded data", () => {
    const merged = mergeEditorState(
      baseState,
      { qrCodes: [{ id: "q1", x: 0, y: 0, size: 50, content: "https://x.test" }] },
      { q1: DATA_URL },
    );
    expect(merged.qrCodes).toEqual([
      { id: "q1", x: 0, y: 0, size: 50, dataUrl: DATA_URL },
    ]);
  });
});

describe("spec URL transport", () => {
  it("round-trips a spec", () => {
    const spec = { layoutMode: "2x3", editors: { "top-left": { texts: [{ text: "ünïcode ✅" }] } } };
    const param = encodeSpecParam(spec);
    expect(param).not.toMatch(/[+/=]/);
    expect(decodeSpecParam(param).value).toEqual(spec);
  });
  it("round-trips a large payload", () => {
    const spec = { editors: { "top-left": { image: `data:image/png;base64,${"A".repeat(200_000)}` } } };
    const decoded = decodeSpecParam(encodeSpecParam(spec));
    expect((decoded.value as typeof spec).editors["top-left"].image).toBe(
      spec.editors["top-left"].image,
    );
  });

  it("round-trips every padding remainder with no unsafe characters", () => {
    // The codec is shared from src/base64url.ts; pageSpec must not grow a
    // private copy again. A copy with different padding math breaks on some
    // lengths only, so walk enough JSON lengths to hit all three remainders of
    // unpadded base64 (0, 2 and 3), and check padded input still opens.
    const seen = new Set<number>();
    for (let length = 1; length <= 12; length += 1) {
      const spec = { t: "x".repeat(length) };
      const param = encodeSpecParam(spec);
      seen.add(param.length % 4);
      expect(param).not.toMatch(/[+/=]/);
      expect(decodeSpecParam(param).value).toEqual(spec);
      const padding = "=".repeat((4 - (param.length % 4)) % 4);
      expect(decodeSpecParam(`${param}${padding}`).value).toEqual(spec);
    }
    expect([...seen].sort()).toEqual([0, 2, 3]);
  });

  it("reports a broken param", () => {
    expect(decodeSpecParam("!!!not-base64!!!").error).toContain("base64url");
  });

  it("finds inline and remote sources", () => {
    expect(extractSpecSource("?page=abc")).toEqual({ type: "inline", raw: "abc" });
    expect(extractSpecSource("?specUrl=https://example.com/spec.json")).toEqual({
      type: "remote",
      url: "https://example.com/spec.json",
    });
    expect(extractSpecSource("?specUrl=javascript:alert(1)")).toBeNull();
    expect(extractSpecSource("")).toBeNull();
  });
});

describe("specSourceFor", () => {
  it("says nothing when the address holds no spec", () => {
    expect(specSourceFor("")).toEqual({ kind: "none" });
    expect(specSourceFor("?keep=1")).toEqual({ kind: "none" });
    expect(specSourceFor("?page=")).toEqual({ kind: "none" });
  });

  it("decodes an inline ?page= link", () => {
    const spec = { layoutMode: "2x3", images: ["https://x.test/a.jpg"] };
    const decision = specSourceFor(`?page=${encodeSpecParam(spec)}&keep=1`);
    expect(decision).toEqual({ kind: "inline", spec });
  });

  it("names a remote ?specUrl= link", () => {
    expect(specSourceFor("?specUrl=https://example.com/spec.json")).toEqual({
      kind: "remote",
      url: "https://example.com/spec.json",
    });
  });

  it("reports a ?page= value that is not base64url JSON", () => {
    const decision = specSourceFor("?page=!!!not-base64!!!");
    expect(decision.kind).toBe("broken");
    expect(decision.kind === "broken" && decision.error).toContain("base64url");
  });

  it("reports a ?specUrl= value that is not http(s)", () => {
    const decision = specSourceFor("?specUrl=javascript:alert(1)");
    expect(decision.kind).toBe("broken");
    expect(decision.kind === "broken" && decision.error).toContain("not an http(s) URL");
  });
});

describe("stateToPageSpec", () => {
  it("snapshots the cards the layout shows, so a caller can edit and re-apply", () => {
    const states: EditorStates = {
      ...baseStates,
      "top-left": {
        ...baseState,
        imageDataUrl: DATA_URL,
        borderThicknessTop: 3,
        texts: [
          {
            id: "text-1",
            x: 4,
            y: 5,
            content: "Caption",
            fontSize: 14,
            fontFamily: "Arial",
            fill: "#010101",
            fontStyle: "bold",
          },
        ],
        qrCodes: [{ id: "qr-1", x: 1, y: 2, size: 30, dataUrl: DATA_URL }],
      },
    };
    const spec = stateToPageSpec({
      layoutMode: "2x3",
      canvasMargins: { top: 1, bottom: 2, left: 3, right: 4 },
      editorStates: states,
    });
    expect(spec.layoutMode).toBe("2x3");
    expect(spec.canvasMargins).toEqual({ top: 1, bottom: 2, left: 3, right: 4 });
    const first = spec.editors["top-left"]!;
    expect(first.image).toBe(DATA_URL);
    expect(first.borderThicknessTop).toBe(3);
    expect(first.texts?.[0]).toMatchObject({
      text: "Caption",
      x: 4,
      y: 5,
      fontSize: 14,
      color: "#010101",
      fontStyle: "bold",
    });
    expect(first.qrCodes?.[0]).toMatchObject({ dataUrl: DATA_URL, size: 30 });
    // "2x3" shows two cards. A snapshot of a hidden card would warn on its own
    // round trip, so it is not written at all.
    expect(Object.keys(spec.editors)).toEqual(["top-left", "top-right"]);
  });

  it("writes one record for every card in the 4-card layouts", () => {
    const spec = stateToPageSpec({
      layoutMode: "4cards",
      canvasMargins: { top: 0, bottom: 0, left: 0, right: 0 },
      editorStates: baseStates,
    });
    expect(Object.keys(spec.editors)).toEqual(LAYOUT_SLOTS["4cards"]);
  });

  it("round-trips through the resolver with no warning on every layout", async () => {
    // The documented "read the current page, change part of it, apply it back"
    // flow. A hidden-card warning here would bury a real warning, such as a
    // picture the browser could not inline.
    for (const layoutMode of LAYOUT_MODES) {
      const spec = stateToPageSpec({
        layoutMode,
        canvasMargins: { top: 1, bottom: 2, left: 3, right: 4 },
        editorStates: {
          ...baseStates,
          "top-left": {
            ...baseState,
            imageDataUrl: DATA_URL,
            texts: [
              {
                id: "text-1",
                x: 4,
                y: 5,
                content: "Caption",
                fontSize: 14,
                fontFamily: "Arial",
                fill: "#010101",
              },
            ],
          },
        },
      });
      const { result } = await resolvePageSpec({
        spec,
        templates: [],
        layoutMode,
        initialEditorState: baseState,
      });
      expect({ layoutMode, errors: result.errors }).toEqual({
        layoutMode,
        errors: [],
      });
      expect({ layoutMode, warnings: result.warnings }).toEqual({
        layoutMode,
        warnings: [],
      });
      expect(result.applied.cards).toEqual(LAYOUT_SLOTS[layoutMode]);
    }
  });

  it("survives a snapshot then normalize round trip", () => {
    const spec = stateToPageSpec({
      layoutMode: "4cards",
      canvasMargins: { top: 0, bottom: 0, left: 0, right: 0 },
      editorStates: baseStates,
    });
    const { errors } = normalizePageSpec(spec);
    expect(errors).toEqual([]);
  });
});

describe("LAYOUT_SLOTS", () => {
  it("keeps reading order", () => {
    const order: Slot[] = ["top-left", "top-right", "bottom-left", "bottom-right"];
    expect(LAYOUT_SLOTS["4cards"]).toEqual(order);
    expect(LAYOUT_SLOTS.current).toEqual(["top-left"]);
  });
});
