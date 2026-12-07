# Google Drive Save & Load

## Overview
Persist the entire sheet — layout, margins, every card's photo and text — into named slots inside a single Google Drive file, and restore them later.

## Entry Points & Preconditions
- **Route / Command:** `/` (single page). Dev server `bun dev` → `http://localhost:5280`.
- **Auth / Role:** No user sign-in. Requires a **Google service account JSON** containing `client_email` and `private_key`, pasted or uploaded into the panel (stored in `localStorage["imagePrinter.serviceAccountJson"]`).
- **Flags / Setup:** `Google Drive` group is expanded by default and the config panel auto-opens when no key is stored. The target Drive file must be shared with the service account email. File ID is stored in `localStorage["imagePrinter.driveFileId"]`, prefilled with `1Sf7TYXBT7Oghfms4U3diKjzRvjvDY2Ge` when unset.

## Core User Flows
1. **Configure key:** In `Google Drive` -> paste the JSON into the monospace textarea -> `role=button[name="Save Key"]` -> header flips from `⚠ Not configured` to `✓ Configured`. (`Upload JSON file` accepts `.json`, `Clear Key` removes it.)
2. **Set the file:** Type the Drive `Drive File ID:` -> `role=button[name="Save File ID"]`.
3. **Save a slot:** Type a `Save slot:` name (prefilled from `localStorage["imagePrinter.lastSaveSlot"]`, default `default`) -> `role=button[name="Save to Drive"]` -> button shows `Saving…` while in flight, then a status line reads `Saved "<slot>" at <time>`.
4. **List slots:** `role=button[name="Load from Drive"]` -> a modal (`role=dialog[name="Select a save to load"]`) lists every slot with its saved timestamp, or `No saves found in Drive.`
5. **Load a slot:** Click a slot row in the modal -> the modal closes, layout/margins/all four `editorStates` (images included) are restored, and the status line reads `Loaded "<slot>"`.
6. **Dismiss the modal:** Click the backdrop or `role=button[name="Cancel"]`.

## Key Selectors & Endpoints
- Drive group header: `role=heading` with text `Google Drive` (`<h3>` + `+`/`−` glyph, match with `[name*="Google Drive"]`); status text `✓ Configured` / `⚠ Not configured`; expander toggles `▶ Show` / `▼ Hide`
- Key controls: textarea placeholder `{"type":"service_account","project_id":"...","...}`, `role=button[name="Save Key"]`, `role=button[name="Clear Key"]`, `role=button[name="Upload JSON file"]`
- Slot controls: `input` placeholder `slot name, e.g. project-a`, `role=button[name="Save to Drive"]`, `role=button[name="Load from Drive"]`
- Load modal: `role=dialog[name="Select a save to load"]`; slot buttons are plain `<button>` named after the slot
- Drive REST (called directly from the browser):
  - `GET https://www.googleapis.com/drive/v3/files/{fileId}?alt=media`
  - `PATCH https://www.googleapis.com/upload/drive/v3/files/{fileId}?uploadType=media`
  - `POST <token_uri>` (default `https://oauth2.googleapis.com/token`) with `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer`

## Edge Cases & Traps
- `Load from Drive` only opens the modal and lists slots — the read happens **after** a slot row is clicked (`lastLoadedSlotRef`). Clicking the button alone never loads anything.
- Storage format is `{ "slots": { "<name>": <state> } }`. A legacy flat payload (`layoutMode` / `editorStates` at the root) is treated as the implicit slot `default` and preserved on write.
- Save is a read-modify-write of the **whole file**: two browsers saving different slots concurrently will clobber each other (no ETag/If-Match).
- Drive slots save full `editorStates` including base64 images, so payloads grow fast; comprehensive templates by contrast strip images.
- A malformed private key (stray non-base64 character, e.g. `&`) throws a message naming the invalid characters and telling the user to re-download the key — not a generic crypto error.
- Missing configuration surfaces as `Service account not configured` / `Drive file ID not set`; HTTP failures surface as `Drive write failed (<status>): ...` in the status line.
- A 404 or empty file is treated as "no saves yet" (valid empty slot list), not an error.
- The key lives in `localStorage`, so a different browser, profile or device starts unconfigured; there is no OAuth user flow and no per-user isolation.
- The key is a full service-account credential in browser storage — anyone with access to the profile can read it.
- Slot names are free text (trimmed); an empty name is rejected client-side with `Error: enter a slot name`.

## Code Ownership
- **UI / Entry:** `src/components/Controls.tsx` (Google Drive group, config form, load modal)
- **State / Logic:** `src/App.tsx` (`handleSaveToDrive`, `handleLoadFromDrive`, `handleListDriveSlots`, `lastLoadedSlotRef`), `src/drive.ts` (JWT signing, Drive REST), `src/driveSlots.ts` (slot merge/extract)
- **Tests:** `tests/driveSlots.test.ts` (vitest — legacy payload detection, slot extraction, merge-preserves-other-slots, round-trip)
