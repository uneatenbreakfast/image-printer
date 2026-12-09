/**
 * The comprehensive templates as a synchronous store.
 *
 * React state is only readable on the next render, so a read that came from the
 * render closure saw the list from before a save: `await
 * imagePrinter.saveTemplate("garage-sale")` then `imagePrinter.listTemplates()`
 * or `apply({ template: "garage-sale" })` in the same tick answered `template
 * "garage-sale": not found`. The name appeared only after a paint.
 *
 * One writer (`save`, `remove`, `load`) and one reader (`read`) for the same
 * list, so the API, the controls and the replaced flag cannot disagree. A save
 * writes this store before React state, so every read in that tick sees it, and
 * the `onChange` hook reports the new list once — that is what saves it to
 * `localStorage` and asks React to draw it. The button and the API both go
 * through here, so neither can persist a list the other cannot see.
 */

import type { ComprehensiveTemplate } from "./types";

export interface TemplateStore {
  /** Every template on offer now: the saved ones, then the built-in ones. */
  read: () => ComprehensiveTemplate[];
  /** The saved ones only, so they can be written to `localStorage`. */
  userTemplates: () => ComprehensiveTemplate[];
  /** The built-in ones, which a save may not overwrite. */
  builtIn: () => ComprehensiveTemplate[];
  /** Store one template, replacing one with the same name. True when it did. */
  save: (template: ComprehensiveTemplate) => boolean;
  /** Remove one saved template by name. */
  remove: (name: string) => void;
  /**
   * Adopt a saved list that came from another path — the first render from
   * `localStorage`, or a list a person emptied.
   */
  load: (userTemplates: ComprehensiveTemplate[]) => void;
}

/**
 * Build the store once.
 *
 * `onChange` runs after every change, with the saved list as it now is. That is
 * the one place the list is persisted and the one place React is asked to draw
 * it, so the list on screen, the list in `localStorage` and the list the API
 * answers with are the same list.
 */
export function createTemplateStore(
  builtIn: ComprehensiveTemplate[],
  initialUserTemplates: ComprehensiveTemplate[] = [],
  onChange?: (userTemplates: ComprehensiveTemplate[]) => void,
): TemplateStore {
  let user = initialUserTemplates;
  // Built once per change, so a render can read `read()` without a new array
  // and without making a memoised child re-render.
  let combined = [...user, ...builtIn];

  const adopt = (next: ComprehensiveTemplate[]) => {
    user = next;
    combined = [...user, ...builtIn];
    onChange?.(user);
  };

  return {
    read: () => combined,
    userTemplates: () => user,
    builtIn: () => builtIn,
    save(template) {
      const index = user.findIndex((saved) => saved.name === template.name);
      if (index > -1) {
        const next = [...user];
        next[index] = template;
        adopt(next);
        return true;
      }
      adopt([template, ...user]);
      return false;
    },
    remove(name) {
      adopt(user.filter((saved) => saved.name !== name));
    },
    load(next) {
      adopt(next);
    },
  };
}
