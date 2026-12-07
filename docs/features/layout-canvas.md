# Layout Canvas & Card Modes

## Overview
Choose how the printable sheet is divided — one full canvas, a two-up split, or four cards — and select which card the sidebar controls edit.

## Entry Points & Preconditions
- **Route / Command:** `/` (single-page app, no router). Dev server: `bun dev` → `http://localhost:5280` (vite.config.ts sets port 5280; README still says 5173).
- **Auth / Role:** None. Everything runs client-side.
- **Flags / Setup:** None. The `Layout` control group is expanded by default.

## Core User Flows
1. **Switch mode:** In the `Layout` section click `role=button[name="4 Cards Portrait"]` -> editor panel re-renders as a 2x2 grid of 200x300 Konva stages, and that button becomes `disabled`.
2. **Select the active card:** Click anywhere inside a card wrapper in the editor panel -> wrapper gets the `active-editor-wrapper` class (highlight border) and all sidebar edits target that card.
3. **Fit a narrow window:** Resize the browser -> the editor content is CSS-`scale`d down to the panel width (never above 1.0, `transform 0.15s ease`).
4. **Fullscreen:** Click `role=button[name="Enter full screen"]` -> `document.documentElement.requestFullscreen()`; the label flips to `Exit full screen`.

## Key Selectors & Endpoints
- Mode buttons: `role=button[name="Single"]`, `role=button[name="2x3 Split"]`, `role=button[name="4 Cards"]`, `role=button[name="4 Cards Portrait"]` (each disabled while active)
- Active card marker: CSS class `.active-editor-wrapper` (no `data-testid`, no `aria-selected`)
- Card canvas: `.canvas-stage` (Konva `<Stage>`)
- Fullscreen toggle: `role=button[name="Enter full screen"]` / `role=button[name="Exit full screen"]`
- No network endpoints — all state lives in React state and `localStorage`.

## Edge Cases & Traps
- Canvas sizes are fixed: Single/2x3 sheet is 600x400; portrait sheet is 400x600. 2x3 cards are 300x400, 4 Cards 300x200, 4 Cards Portrait 200x300.
- `Single` always reads/writes `editorStates["top-left"]`; in `2x3` a write for a `bottom-*` key is clamped to `top-left`. Only `top-left`/`top-right` stages exist in 2x3.
- Card selection is a CSS class + `onPointerDown` div only — there is no button role, so keyboard/screen-reader users cannot switch cards.
- Layout choice is **not** persisted by itself: a reload resets to `Single` unless it is saved in a Comprehensive Template or a Drive slot.
- Switching modes keeps every card's state in memory (`editorStates` is keyed by the four card ids), but cards not currently rendered have no live Konva stage.
- The whole editor sits inside a scaled wrapper, so DOM bounding boxes do not equal canvas coordinates when `fitScale < 1`.

## Code Ownership
- **UI / Entry:** `src/App.tsx` (`editorPanelContent`, layout buttons wired via `Controls`), `src/components/Editor.tsx`
- **State / Logic:** `src/App.tsx` (`layoutMode`, `activeEditor`, `editorStates`, `fitScale`)
- **Tests:** None for layout — the only test file is `tests/driveSlots.test.ts`
