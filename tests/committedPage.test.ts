import { describe, it, expect } from "vitest";
import {
  applyToCommittedPage,
  createApplySequence,
  createCommittedPage,
  type PageSpecCommit,
} from "../src/pageSpecApply";
import { imagePrinterComprehensiveTemplatesDefaults } from "../src/defaultTemplates";
import { INITIAL_EDITOR_STATE } from "../src/types";
import type { ComprehensiveTemplate, EditorStates } from "../src/types";

const DATA_URL = "data:image/png;base64,iVBORw0KGgo=";

const templates = JSON.parse(
  imagePrinterComprehensiveTemplatesDefaults,
) as ComprehensiveTemplate[];

function initialStates(): EditorStates {
  return {
    "top-left": { ...INITIAL_EDITOR_STATE },
    "top-right": { ...INITIAL_EDITOR_STATE },
    "bottom-left": { ...INITIAL_EDITOR_STATE },
    "bottom-right": { ...INITIAL_EDITOR_STATE },
  };
}

function makePage() {
  return createCommittedPage({
    layoutMode: "current",
    canvasMargins: { top: 0, bottom: 0, left: 0, right: 0 },
    editorStates: initialStates(),
  });
}

function plan(overrides: Partial<PageSpecCommit> = {}): PageSpecCommit {
  return {
    write: true,
    // A plan names a layout only when the spec asked for one; otherwise the
    // commit keeps the layout on screen.
    base: "current",
    patches: {},
    qrDataUrls: {},
    ...overrides,
  };
}

describe("the committed page", () => {
  it("shows the new layout as soon as the commit returns, before any render", () => {
    const page = makePage();

    page.commit(plan({ layoutMode: "4cards-portrait" }), INITIAL_EDITOR_STATE);

    expect(page.read().layoutMode).toBe("4cards-portrait");
  });

  it("chains two commits in one tick, the second built on the first", () => {
    const page = makePage();

    page.commit(
      plan({ layoutMode: "2x3", margins: { top: 4, bottom: 5 } }),
      INITIAL_EDITOR_STATE,
    );
    // A commit always carries the whole resolved layout, so this one names 2x3
    // too. Its margins are merged against the page the first commit left.
    const second = page.commit(
      plan({ layoutMode: "2x3", margins: { left: 7 } }),
      INITIAL_EDITOR_STATE,
    );

    expect(second.layoutMode).toBe("2x3");
    expect(second.canvasMargins).toEqual({ top: 4, bottom: 5, left: 7, right: 0 });
  });

  it("keeps a card state the commit did not patch", () => {
    const page = makePage();
    const edited = initialStates();
    edited["top-left"] = { ...edited["top-left"], texts: [
      {
        id: "t1",
        x: 1,
        y: 2,
        content: "typed by the user",
        fontSize: 20,
        fontFamily: "Arial",
        fill: "#000000",
      },
    ] };
    // A user edit reached the page before the apply resolved.
    page.sync({
      layoutMode: "current",
      canvasMargins: { top: 0, bottom: 0, left: 0, right: 0 },
      editorStates: edited,
    });

    page.commit(
      plan({ layoutMode: "2x3", patches: { "top-right": { borderThicknessTop: 3 } } }),
      INITIAL_EDITOR_STATE,
    );

    expect(page.read().editorStates["top-left"].texts[0].content).toBe("typed by the user");
    expect(page.read().editorStates["top-right"].borderThicknessTop).toBe(3);
  });

  it("keeps the live layout when the plan names none", () => {
    const page = makePage();
    // The user changed the layout after the spec was resolved.
    page.sync({ ...page.read(), layoutMode: "4cards" });

    page.commit(plan(), INITIAL_EDITOR_STATE);

    expect(page.read().layoutMode).toBe("4cards");
  });

  it("adopts a page written by a Drive load or a template", () => {
    const page = makePage();
    const states = initialStates();

    page.sync({
      layoutMode: "4cards",
      canvasMargins: { top: 1, bottom: 2, left: 3, right: 4 },
      editorStates: states,
    });

    expect(page.read().layoutMode).toBe("4cards");
    expect(page.read().canvasMargins).toEqual({ top: 1, bottom: 2, left: 3, right: 4 });
    expect(page.read().editorStates).toBe(states);
  });
});

describe("an apply against the committed page", () => {
  it("maps the second call onto the layout the first call committed, in one tick", async () => {
    const page = makePage();
    const sequence = createApplySequence();
    const options = {
      templates,
      initialEditorState: INITIAL_EDITOR_STATE,
      encodeQr: async () => DATA_URL,
      inlineImage: async () => DATA_URL,
    };

    // No render between these awaits: the page has to come from the store.
    await applyToCommittedPage(page, sequence, { template: "instax-3" }, options);
    const second = await applyToCommittedPage(
      page,
      sequence,
      { images: ["https://x.test/a.jpg", "https://x.test/b.jpg", "https://x.test/c.jpg", "https://x.test/d.jpg"] },
      options,
    );

    // Before the fix these were ["top-left"] plus three "layout does not show
    // it" warnings, and the commit reverted the page to one card.
    expect(second.applied.layoutMode).toBe("4cards-portrait");
    expect(second.applied.cards).toEqual([
      "top-left",
      "top-right",
      "bottom-left",
      "bottom-right",
    ]);
    expect(second.applied.images).toBe(4);
    expect(second.warnings).toEqual([]);
    expect(page.read().layoutMode).toBe("4cards-portrait");
    expect(page.read().editorStates["bottom-right"].imageDataUrl).toBe(DATA_URL);
  });

  it("keeps a layout the user changed while one picture was downloading", async () => {
    const page = makePage();
    const sequence = createApplySequence();
    let releasePicture: () => void = () => undefined;
    const pictureGate = new Promise<void>((resolve) => {
      releasePicture = resolve;
    });
    const options = {
      templates,
      initialEditorState: INITIAL_EDITOR_STATE,
      encodeQr: async () => DATA_URL,
      inlineImage: async () => {
        await pictureGate;
        return DATA_URL;
      },
    };

    // The spec names no layout: its card settings and its picture only.
    const pending = applyToCommittedPage(
      page,
      sequence,
      { images: ["https://x.test/a.jpg"], editors: { "top-left": { scale: 2 } } },
      options,
    );

    // While the picture downloads, the user switches to the 4-card layout.
    page.sync({ ...page.read(), layoutMode: "4cards" });
    releasePicture();
    const result = await pending;

    expect(result.ok).toBe(true);
    // The call read "current" when it started. That read must not be written
    // back: the layout the user chose during the download survives.
    expect(page.read().layoutMode).toBe("4cards");
    expect(page.read().editorStates["top-left"].scale).toBe(2);
  });

  it("writes the layout the spec named even when the user changed it meanwhile", async () => {
    const page = makePage();
    const sequence = createApplySequence();

    const pending = applyToCommittedPage(
      page,
      sequence,
      { layoutMode: "2x3" },
      { templates, initialEditorState: INITIAL_EDITOR_STATE },
    );
    page.sync({ ...page.read(), layoutMode: "4cards" });
    await pending;

    expect(page.read().layoutMode).toBe("2x3");
  });

  it("reports the page it just wrote to a caller that reads in the same tick", async () => {
    const page = makePage();
    const sequence = createApplySequence();

    await applyToCommittedPage(
      page,
      sequence,
      { template: "instax-3" },
      { templates, initialEditorState: INITIAL_EDITOR_STATE },
    );

    expect(page.read().layoutMode).toBe("4cards-portrait");
  });
});
