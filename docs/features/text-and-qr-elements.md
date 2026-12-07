# Text & QR Code Elements

## Overview
Overlay draggable text blocks and QR codes on the active card, with per-element editing, bold toggling and removal.

## Entry Points & Preconditions
- **Route / Command:** `/` (single page). Dev server `bun dev` → `http://localhost:5280`.
- **Auth / Role:** None.
- **Flags / Setup:** `Text Controls` expanded by default; `QR Code Controls` collapsed by default. Elements are added to the **active card** only.

## Core User Flows
1. **Add text:** In `Text Controls` type the `Content:` textarea -> set `Font Size:` (10–100) and `Color:` -> click `role=button[name="Add Text"]` -> a Konva `Text` node appears at (50, 50) on the active card using the current default size/color.
2. **Edit text in place:** Each added element row renders its own textarea; typing updates the canvas live (no save button).
3. **Toggle bold:** `role=button[name="Bold"]` -> label becomes `Bold ✓` and `fontStyle` flips to `bold`.
4. **Move on canvas:** Drag a text block or QR code on the canvas -> position is committed on `dragend`.
5. **Remove text:** `role=button[name="Remove"]` inside the element row -> element deleted immediately.
6. **Add QR code:** Expand `QR Code Controls` -> type `URL for QR Code:` -> click `role=button[name="Generate QR Code"]` -> a 100x100 QR image (error correction level H) is placed at (100, 100) and listed as `QR Code 1`.
7. **Remove QR code:** `role=button[name="Remove"]` in the `Added QR Codes:` list.

## Key Selectors & Endpoints
- Add text: `role=button[name="Add Text"]`; content field is the `<textarea>` under label `Content:`
- Element rows: textarea + `role=button[name="Bold"]` / `role=button[name="Remove"]` inside `Added Text Elements:`
- QR input: `input[type="text"]` with placeholder `Enter URL`; add button `role=button[name="Generate QR Code"]`
- QR rows: label `QR Code <n>` + `role=button[name="Remove"]` inside `Added QR Codes:`
- No network calls — QR encoding is local (`qrcode` → `QRCode.toDataURL`).

## Edge Cases & Traps
- **Duplicate accessible names:** every text row and every QR row has a button named `Remove`. Scope by the surrounding `Added Text Elements:` / `Added QR Codes:` block, never by name alone.
- Empty QR URL -> blocking `alert("QR Code URL cannot be empty.")`; encode failure -> `alert("Failed to generate QR code. Please check the URL.")`.
- QR codes are **stripped when saving a quick template** (`saveTemplate` destructures `qrCodes` out) but are saved in Drive slots and comprehensive templates.
- Text elements *are* saved in quick templates, including position, size, fill and bold.
- There is no delete confirmation and no undo; removal is immediate state loss.
- Konva `Text` width is clamped to `canvasWidth - margins - x - 10`, so long text wraps instead of shrinking.
- The `Content:` placeholder says "use Shift+Enter for new line", but it is a `<textarea>` — plain Enter also inserts a newline.
- Added elements keep absolute canvas coordinates, so switching layout mode does not rescale them; they can land outside a smaller card.
- Canvas-side dragging has no keyboard equivalent and no DOM handles — the elements must be located by their sidebar rows.

## Code Ownership
- **UI / Entry:** `src/components/Controls.tsx` (Text Controls, QR Code Controls), `src/components/Editor.tsx` (`Text`, `QrCodeImage`)
- **State / Logic:** `src/App.tsx` (`handleAddText`, `handleEditText`, `handleToggleTextBold`, `handleRemoveText`, `handleAddQrCode`, `onQrCodeDragEnd`, `handleTextDragEnd`)
- **Tests:** None (only `tests/driveSlots.test.ts` exists)
