import { describe, it, expect } from "vitest";
import { createTemplateStore } from "../src/templateStore";
import { INITIAL_EDITOR_STATE } from "../src/types";
import type { ComprehensiveTemplate } from "../src/types";

function template(name: string, layoutMode: ComprehensiveTemplate["layoutMode"] = "current") {
  return {
    name,
    layoutMode,
    canvasMargins: { top: 0, bottom: 0, left: 0, right: 0 },
    editorStates: {
      "top-left": { ...INITIAL_EDITOR_STATE },
      "top-right": { ...INITIAL_EDITOR_STATE },
      "bottom-left": { ...INITIAL_EDITOR_STATE },
      "bottom-right": { ...INITIAL_EDITOR_STATE },
    },
    createdAt: "2024-05-01T00:00:00.000Z",
  } satisfies ComprehensiveTemplate;
}

const builtIn = [template("instax-3", "4cards-portrait"), template("recipes", "2x3")];

describe("createTemplateStore", () => {
  it("reads a save at once, with no render in between", () => {
    const store = createTemplateStore(builtIn);

    expect(store.read().map((entry) => entry.name)).toEqual(["instax-3", "recipes"]);

    store.save(template("garage-sale"));

    // The point of the store: the save is visible to the very next read.
    expect(store.read().map((entry) => entry.name)).toEqual([
      "garage-sale",
      "instax-3",
      "recipes",
    ]);
  });

  it("puts the saved templates before the built-in ones", () => {
    const store = createTemplateStore(builtIn, [template("mine")]);

    expect(store.read().map((entry) => entry.name)).toEqual(["mine", "instax-3", "recipes"]);
    expect(store.userTemplates().map((entry) => entry.name)).toEqual(["mine"]);
    expect(store.builtIn().map((entry) => entry.name)).toEqual(["instax-3", "recipes"]);
  });

  it("reports a replacement only when a name was already saved", () => {
    const store = createTemplateStore(builtIn);

    expect(store.save(template("garage-sale"))).toBe(false);
    expect(store.save(template("garage-sale", "2x3"))).toBe(true);

    // One entry, and the newer value wins.
    expect(store.read().filter((entry) => entry.name === "garage-sale")).toHaveLength(1);
    expect(store.read()[0].layoutMode).toBe("2x3");
  });

  it("does not count a built-in name as a replacement, so a shadowing save is new", () => {
    const store = createTemplateStore(builtIn);

    // The API refuses a built-in name before it gets here; the store only says
    // what it did, so this must not claim to have replaced the built-in.
    expect(store.save(template("instax-3", "2x3"))).toBe(false);
    // The built-in is untouched and the saved one comes first.
    expect(store.read().map((entry) => entry.name)).toEqual(["instax-3", "instax-3", "recipes"]);
    expect(store.read()[1].layoutMode).toBe("4cards-portrait");
  });

  it("removes a saved template but never a built-in one", () => {
    const store = createTemplateStore(builtIn, [template("mine")]);

    store.remove("mine");
    expect(store.read().map((entry) => entry.name)).toEqual(["instax-3", "recipes"]);

    store.remove("instax-3");
    expect(store.read().map((entry) => entry.name)).toEqual(["instax-3", "recipes"]);
  });

  it("adopts a list from another path, so the reader sees it at once", () => {
    const store = createTemplateStore(builtIn);

    store.load([template("from-drive")]);

    expect(store.read().map((entry) => entry.name)).toEqual([
      "from-drive",
      "instax-3",
      "recipes",
    ]);
  });

  it("returns one array per state, so a render can compare identity", () => {
    const store = createTemplateStore(builtIn, [template("mine")]);

    const first = store.read();
    expect(store.read()).toBe(first);

    store.save(template("other"));
    const second = store.read();
    expect(second).not.toBe(first);
    expect(store.read()).toBe(second);
  });

  it("reports every change once, with the saved list, so one place persists it", () => {
    const reported: string[][] = [];
    const store = createTemplateStore(builtIn, [], (userTemplates) => {
      reported.push(userTemplates.map((entry) => entry.name));
    });

    store.save(template("garage-sale"));
    store.save(template("garage-sale", "2x3"));
    store.remove("garage-sale");
    store.load([template("from-drive")]);

    expect(reported).toEqual([
      ["garage-sale"],
      ["garage-sale"],
      [],
      ["from-drive"],
    ]);
  });

  it("does not report the list it was built with, only changes", () => {
    let calls = 0;
    createTemplateStore(builtIn, [template("mine")], () => {
      calls += 1;
    });

    expect(calls).toBe(0);
  });
});
