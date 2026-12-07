# Saved Templates (Quick & Comprehensive)

## Overview
Save the current styling as a reusable template — either per-card styling only, or the whole sheet including layout and all four cards.

## Entry Points & Preconditions
- **Route / Command:** `/` (single page). Dev server `bun dev` → `http://localhost:5280`.
- **Auth / Role:** None.
- **Flags / Setup:** `Templates` and `Comprehensive Templates` groups are both **collapsed** by default. Storage is `localStorage` only.

## Core User Flows
1. **Save a quick template:** Expand `Templates` -> type `Template Name:` -> `role=button[name="Save Template"]` -> a 100x100 thumbnail is generated offscreen and the template is prepended to the grid.
2. **Load a quick template:** Click a thumbnail tile in `Saved Templates:` -> border, radius, contrast, brightness, default text settings and saved text elements are applied to the **active card** only.
3. **Delete a quick template:** Click the `×` button (title `Delete <name>`) on a user template -> `window.confirm` -> removed from `localStorage`.
4. **Save everything:** Expand `Comprehensive Templates` -> type a name -> `role=button[name="Save Everything"]` -> `layoutMode`, `canvasMargins` and all four `editorStates` are stored (image data stripped).
5. **Load a comprehensive template:** Click its thumbnail -> layout, margins and all cards are restored, then a blocking `alert` reminds the user to re-upload images.
6. **Delete a comprehensive template:** `×` button (title `Delete <name>`) -> confirm -> removed.

## Key Selectors & Endpoints
- Section headers: `role=heading` elements whose text starts with `Templates` / `Comprehensive Templates` (an `<h3>` plus a `+` / `−` glyph; match with `[name*="Templates"]` / `[name*="Comprehensive Templates"]`)
- Quick save: `input` with placeholder `Enter template name` + `role=button[name="Save Template"]`
- Comprehensive save: `input` with placeholder `Enter comprehensive template name` + `role=button[name="Save Everything"]`
- Template tiles: `.template-thumbnail-item` (a `div` with `onClick`, `title` = template name); name in `.template-name`; delete button `.delete-template-btn`
- No HTTP endpoints.

## Edge Cases & Traps
- Saving with an existing name **overwrites** that template silently (matched by `name`).
- Empty name -> blocking `alert("Template name cannot be empty.")`.
- Deleting a built-in template -> `alert("Cannot delete default templates.")`; `×` is not rendered for defaults at all.
- Built-in quick templates come from `src/defaultTemplates.ts`: `recipe-text`, `recipe-photo`, `instax`. Built-in comprehensive templates: `recipes`, `instax-3`. Defaults ship with empty `thumbnailDataUrl`, so they render `No Preview` instead of an image.
- Quick templates deliberately **drop** `imageDataUrl`, `scale`, `rotation` and `qrCodes` — loading one keeps the current photo, zoom, rotation and QR codes.
- Comprehensive templates drop `imageDataUrl` for every card and force `imageDataUrl: null` on load — images must be re-uploaded per card.
- Quick template load only touches the active card, so in multi-card layouts you must switch cards and load again for each one.
- Templates are per-browser: stored under `localStorage["imagePrinterTemplates"]` and `localStorage["imagePrinterComprehensiveTemplates"]`; no export/import path.
- Quota errors are swallowed to `console.error` (thumbnail data URLs are stored inline), so a save can appear to succeed while nothing persists.
- Tiles are `div`s with `onClick`, so loading is mouse-only (no role, no keyboard activation).
- Opening a template tile can be intercepted by the `×` button — the delete handler calls `stopPropagation`.

## Code Ownership
- **UI / Entry:** `src/components/Controls.tsx` (Templates, Comprehensive Templates groups), `src/defaultTemplates.ts`
- **State / Logic:** `src/App.tsx` (`saveTemplate`, `loadTemplate`, `deleteTemplate`, `saveComprehensiveTemplate`, `loadComprehensiveTemplate`, `deleteComprehensiveTemplate`, `generateThumbnail`)
- **Tests:** None (only `tests/driveSlots.test.ts` exists)
