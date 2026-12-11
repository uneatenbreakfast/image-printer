# Page API — set a whole printed page from JSON

The app exposes one JSON contract that sets the **template**, the **settings**,
the **images** and the **text** of a page in a single call. It exists so a
language model, a script, or a person can prepare a page without clicking
through the controls.

Three ways in, same spec:

1. `window.imagePrinter.apply(spec)` — from the browser console, a test, or an
   automation tool.
2. A link: `?page=<base64url JSON>` — opens the app with the page already built.
3. A remote file: `?specUrl=https://example.com/page.json` — the app fetches the
   JSON at load.

The spec is also available as `window.imagePrinter.get()`, so a caller can read
the current page, change part of it, and apply it back. `get()` lists only the
cards the layout shows, so that round trip returns no warning about hidden cards
and a real warning stays easy to see.

## Quick example

```js
await imagePrinter.apply({
  template: "instax-3",
  layoutMode: "4cards-portrait",
  canvasMargins: { top: 8, bottom: 8, left: 6, right: 6 },
  images: [
    "https://example.com/one.jpg",
    "https://example.com/two.jpg",
    "https://example.com/three.jpg",
    "https://example.com/four.jpg",
  ],
  editors: {
    "top-left": {
      borderColor: "#111111",
      borderThickness: 4,
      cornerRadius: 10,
      texts: [
        { text: "Garage sale", x: 12, y: 10, fontSize: 22, bold: true }
      ],
      qrCodes: [{ content: "https://example.com/sale", x: 8, y: 150, size: 60 }]
    }
  }
});
```

The call answers:

```json
{
  "ok": true,
  "superseded": false,
  "nothingToApply": false,
  "errors": [],
  "warnings": [],
  "applied": {
    "layoutMode": "4cards-portrait",
    "cards": ["top-left", "top-right", "bottom-left", "bottom-right"],
    "template": "instax-3",
    "images": 4,
    "texts": 1,
    "qrCodes": 1
  }
}
```

## Spec fields

| Key | Type | Meaning |
| --- | --- | --- |
| `version` | `1` | Optional. Any other value gives a warning. |
| `template` | string | Name of a saved comprehensive template. Sets layout, margins and card settings before the rest of the spec applies, so `images[]` fill the template's cards. Case-insensitive. |
| `layoutMode` | string | `current` (1 card), `2x3` (2 cards), `4cards` (4 cards), `4cards-portrait` (4 cards). Defaults to the template's layout, else the layout on screen. |
| `canvasMargins` | object | `{ top, bottom, left, right }` in canvas pixels, each 0 – 100. |
| `images` | string[] | Images for the visible cards, in reading order. |
| `editors` | object | Per-card settings, keyed by card name. |
| `reset` | boolean | Clear all four cards before applying. A template, if named, still applies after the clear. |

Card names: `top-left`, `top-right`, `bottom-left`, `bottom-right`.
Card order: left to right, then top to bottom.

| Layout | Cards shown |
| --- | --- |
| `current` | `top-left` |
| `2x3` | `top-left`, `top-right` |
| `4cards` | all four |
| `4cards-portrait` | all four |

### `editors.<card>`

| Key | Type | Meaning |
| --- | --- | --- |
| `image` | string \| null | `http(s)` URL, `data:image/...` URL, or `null` to clear. |
| `scale` | number | 0.1 – 3. The Scale slider holds the same range. |
| `rotation` | number | 0 – 360 degrees, clockwise. The Rotation slider holds the same range. |
| `contrast` | number | −100 – 100 |
| `brightness` | number | −1 – 1 |
| `borderColor` | string | CSS color, for example `#111111`. |
| `borderThickness` | number | 0 – 50. Shorthand: same thickness on all four sides. |
| `borderThicknessTop` / `Bottom` / `Left` / `Right` | number | 0 – 50 each. Per side. Wins over the shorthand. |
| `cornerRadius` | number | 0 – 100 |
| `texts` | array | Replaces the card's whole text list. |
| `qrCodes` | array | Replaces the card's whole QR list. |
| `defaultTextContent` | string | Text used when the UI adds a new text element. |
| `defaultTextFontSize` | number | 10 – 100. The Font Size slider holds the same range. |
| `defaultTextColor` | string | CSS color. |

Every range above comes from one table, `LIMITS` in `src/types.ts`. The spec
code and the sliders both read it, so the API cannot accept a value that a
control cannot show. A value outside its range is an error that names the path
and the bound, for example `spec.editors.top-left.scale: must be <= 3`.

Text entry:

| Key | Type | Meaning |
| --- | --- | --- |
| `text` or `content` | string | Required. |
| `x`, `y` | number | Position in card pixels. Default 50, 50. |
| `fontSize` | number | 10 – 100. Default 20. |
| `color` or `fill` | string | Default `#000000`. |
| `fontFamily` | string | Default `Arial`. |
| `bold`, `italic`, `fontStyle` | boolean / string | Merged into font style. |

QR entry: `content` (or `url`) to encode, **or** a ready `dataUrl`; plus `x`,
`y` (default 100, 100) and `size` (8 – 1000, default 100). The QR bitmap is
generated at `size` pixels, so a code the card draws at 300 px is encoded at
300 px and does not come from a stretched 100 px raster.

## Images

`images` fills the visible cards in reading order. The card order comes from the
layout that will be on screen: a `template`'s layout, else `layoutMode`, else the
layout on screen now. So `{ "template": "instax-3", "images": [a, b, c, d] }`
fills all four instax cards. An explicit `editors.<card>.image` wins for that
card.

A spec that names no `layoutMode` and no template leaves the layout alone. The
pictures are still mapped onto the layout on screen when the call starts, but the
commit does not write that layout back: a layout the user changes while the
pictures download is kept, the same way a card edit or a margin change during the
download is kept. Name `layoutMode` or a `template` to change the layout.

`http(s)` images are fetched and inlined as data URLs so the print canvas stays
clean. If the fetch fails (no CORS header, 404, offline) the URL is used as-is
and a warning is returned — the page still shows the image, but printing may
fail. The same happens when a host never answers (the download is dropped after
20 s), when a newer `apply` replaces the call, or when the picture is larger than
15 MB.

## Other API calls

| Call | Result |
| --- | --- |
| `imagePrinter.apply(spec)` / `imagePrinter.set(spec)` | Applies the spec. Takes an object or a JSON string. Returns a `Promise` of the result above. |
| `imagePrinter.saveTemplate(name, spec?)` | Saves the page as a comprehensive template, so `spec.template` can name it and the controls list shows it after a reload. With a spec: apply it, then save the page it made. Returns a `Promise` of `{ ok, name, errors, warnings, saved }`. |
| `imagePrinter.get()` | The current page as a spec. Change it, then apply it back. |
| `imagePrinter.toUrl(spec?)` | Link that opens the app with that spec. Uses the current page when no spec is given. Throws when the spec is too big for a link; see Limits. |
| `imagePrinter.specFromUrl(url?)` | Reads a spec out of a `?page=` link. |
| `imagePrinter.listTemplates()` | `{ comprehensive: [...] }` — the only names `template` accepts. A saved single-card template is not a page template. |
| `imagePrinter.reset()` | Clears the page. |
| `imagePrinter.help()` | Prints a short version of this contract. |

## Save a page as a template

`saveTemplate` writes the page into the same saved-template list the controls
use, so a later spec can name it and the list shows it after a reload.

```js
// Build the page and keep it in one call.
await imagePrinter.saveTemplate("garage-sale", {
  layoutMode: "4cards-portrait",
  images: ["https://example.com/a.jpg"],
  editors: { "top-left": { texts: [{ text: "Garage sale" }] } },
});

// Or save the page as it is on screen now.
await imagePrinter.saveTemplate("what-i-see");
```

The answer:

```json
{
  "ok": true,
  "name": "garage-sale",
  "errors": [],
  "warnings": [],
  "saved": {
    "layoutMode": "4cards-portrait",
    "canvasMargins": { "top": 0, "bottom": 0, "left": 0, "right": 0 },
    "cards": ["top-left", "top-right", "bottom-left", "bottom-right"],
    "texts": 1,
    "qrCodes": 0,
    "replaced": false
  }
}
```

What a saved template holds:

| Holds | Does not hold |
| --- | --- |
| Layout, canvas margins, card settings, texts, QR codes, `createdAt` | Pictures |

A template never stores a picture, so loading one asks for the images again.
Apply `images[]` with `template: "<name>"` to print the same page.

Rules:

- A blank name is refused: `name: a template name is required`.
- A name over 80 characters is refused.
- A name a built-in template already uses is refused, case-insensitively:
  `name: "instax-3" is a built-in template`. Two templates with one name would
  list twice and the built-in would be unreachable.
- The name is trimmed before it is stored.
- A spec that fails, or that loses to a newer `apply`, saves nothing and returns
  that spec's `errors`.
- Saving a name that already exists replaces it, and `saved.replaced` is `true`.
- The controls list and the API share one store (`src/templateStore.ts`, saved
  in `localStorage` under `imagePrinterComprehensiveTemplates`), so a save by
  hand and a save by a model cannot disagree. The store is written before React
  state, so a save is visible in the same tick: `await
  imagePrinter.saveTemplate("garage-sale")` then `listTemplates()` or
  `apply({ template: "garage-sale" })` works with no paint between the calls.
  A read of the rendered list answered `template "garage-sale": not found` until
  the next render.
- A save from the API has no preview picture, because it has no canvas to draw
  into; the controls show their "No Preview" placeholder for it. The "Save
  Everything" button still draws one.

## Errors

Bad values do not stop the call. Each problem is reported in `errors` with its
path, for example:

```json
{ "ok": false, "errors": ["spec.editors.top-left.scale: expected a number"] }
```

The rest of the valid spec still applies. `ok` is `true` only when `errors` is
empty. Read `errors` before you claim the page is set.

A spec can also ask for no change. `{}`, `{"images": []}`, `{"editors": {}}`,
`{"editors": {"top-left": {}}}`, `{"version": 1}` and `{"canvasMargins": {}}`
all write nothing, because they name no template, no layout, no kept margin, no
reset and no card patch. A card whose values were all rejected holds no patch
either, so it is not counted; the same rule covers a margins object whose every
side was rejected. Such a result is `ok: true` with an empty `applied.cards`,
and it carries `"nothingToApply": true`. The panel says "Nothing to apply." and
hides the green summary.

`nothingToApply` is on every result, and it carries the commit's own `write`
decision. `"nothingToApply": false` means the page changed, so do not infer the
write from `applied.cards`: a spec that sets only a template, a layout, the
margins or a reset rewrites the page with no card patches at all. Such a call
reports "the page changed", even when it also reports problems. A failed call
with `"nothingToApply": true` reports "Not applied." and its errors. A replaced
call still reports `superseded` before either rule applies.

A newer call can start before an older one finishes. The older call writes
nothing: its result carries `"superseded": true` and a warning, and `applied`
describes the page it resolved, not the page on screen. Read `superseded`
before you claim the page is set, and never read `applied` as proof that the
write happened. The panel shows "Not applied. A newer apply call replaced this
one." for such a result, it hides the green applied summary, and it prints the
supersede warning once, in that sentence.

## Limits

- Images must be `http(s)`, `data:image/...`, or `blob:` URLs. Other schemes are
  rejected.
- `?page=` carries the whole spec in the URL. The app refuses a link longer than
  60,000 characters (`MAX_SPEC_URL_LENGTH`) and says so, because a page with
  `data:` images is several MB and no browser or chat app keeps such a link.
  The message names the two routes that work: use `http(s)` image URLs so the
  spec stays small, or apply the spec directly.
- Hosting the JSON is **not** a way around that for a page with `data:` images.
  `?specUrl=` must be `http(s)` and must allow CORS, because the app fetches it
  from the browser. That fetch gives up after 20 s (`REMOTE_SPEC_TIMEOUT_MS`,
  the same deadline as a picture download), so a host that accepts the
  connection and never answers cannot leave the page unbuilt. The file is also
  capped at 1 MB (`MAX_SPEC_BYTES`): a declared `content-length` over the cap is
  refused before a byte is read, and a body that passes the cap with no declared
  length is read in chunks and cancelled at the cap. Base64 of one 800 KB photo
  is about 1.1 MB, so the cap fits a spec with `http(s)` image URLs (a few
  kilobytes) and small inlined thumbnails, but not a spec with a real photo
  inlined. A test pins this: the spec that trips the link limit is also over the
  cap, and the same page with `http(s)` image URLs loads through
  `loadRemoteSpec`.
- A link the app cannot use is reported, not ignored: a `?page=` value that is
  not base64url JSON, a `?specUrl=` value that is not `http(s)`, a spec file
  that answers 404, CORS-blocked, not JSON or over the 1 MB cap, or a spec that
  fails to apply — each one opens the "AI / API setup (JSON)" panel with the
  reason in a red notice, and logs one `[imagePrinter]` error.
  `loadPageSpecFromSearch` in `src/specBootstrap.ts` makes the decision and the
  load, `loadRemoteSpec` in `src/remoteSpec.ts` owns the deadline and the cap,
  and tests cover nothing, inline, remote, 404, not-JSON, broken-value, an
  oversize answer and a host that never answers. An apply that throws — a bug in
  the app, not a bad spec — is turned into the same notice by
  `applyBootstrappedSpec`, so a failed link is never silent. The notice is
  dropped as soon as an apply writes the page: it states what the last apply
  did, so "The page was not changed" must not sit over a page that changed.
  `commitPageToApp` in `src/appWiring.ts` does that on every write, and a call
  that writes nothing (a replaced call, or `{}`) leaves the notice alone.
- A saved template is data, and nothing validates it. A template with no
  `layoutMode`, or one that names an unknown layout, keeps the layout on screen
  and returns a warning; a template with a missing or non-numeric
  `canvasMargins` side uses the default `0` for that side and returns a warning.
  A side outside `0–100` is clamped, with a warning: the print path subtracts
  `left * 3` and `right * 3` from the sheet width, so a stored `top: 5000`
  printed a blank sheet. So a damaged template cannot write `undefined` into the
  page, which used to make every later `apply`, `get()` and `toUrl()` throw.
- The same rule guards every path a saved template reaches the page by.
  `templatePageSettings` in `src/pageSpecApply.ts` runs both when a template
  thumbnail is clicked and when a spec names a template, so the two entry points
  print the same words and cannot drift. `savedPageSettings` does the same for a
  page loaded from Drive. An unknown layout keeps the layout on screen, a bad
  margin side takes its default, and a Drive file with no margins leaves the
  page's own margins alone. `layoutFromSaved` is the layout the saved value
  actually named and is absent when it named none, so the spec path never asks
  for a fallback layout and cannot overwrite the live one while pictures
  download. Each path warns once per damaged value, and a module test proves the
  committed page stays readable by `get()`, `toUrl()` and the print margins.
- A saved card is data as well. `statesFromSaved` runs on the card states of a
  Drive file, and `statesFromTemplate` on the cards of a template: a card the
  file does not hold falls back to the first card it does hold, and then to a
  fresh card; a card without `texts` or `qrCodes` gets `[]`, and a missing
  number takes its fresh default. Without that check, a partial Drive card
  reached the store and `stateToPageSpec` (`get()`, `toUrl()`) and the editor
  render threw `Cannot read properties of undefined (reading 'map')` for the
  rest of the session. A Drive file keeps its pictures; a template drops them.
- A link that applies but warns also opens that panel. The common case is the
  example spec above: `https://example.com/*.jpg` refuses a browser fetch, so
  the picture keeps its URL and the page will not print correctly. The notice
  uses the same sentence as a manual apply (`applyResultMessage`), so both entry
  points report one result the same way. `linkApplyNotice` in
  `src/specBootstrap.ts` builds it, and a test covers the warning-only result.
  The label follows the write, like the panel: a replaced call reads "was not
  applied: a newer apply call replaced it", and a spec that changed nothing
  reads "changed nothing". The supersede warning prints once, not twice.
- A card that a hand-written spec names but the chosen layout does not show is
  still stored, and a warning is returned. `get()` never writes such a card, so
  a snapshot applied back produces that warning only for a spec you wrote.
- A picture download gives up after 20 s (`INLINE_IMAGE_TIMEOUT_MS`) and a
  picture larger than 15 MB (`MAX_INLINE_IMAGE_BYTES`) is not read. The cap is
  enforced while the body arrives: a declared `content-length` over the cap is
  refused before a byte is read, and a chunked answer with no declared length is
  cancelled at the cap. So the tab never holds an oversize answer. Both keep the
  plain URL and return a warning, so one slow or huge picture cannot hold the
  call open. The card pictures download at the same time, so four slow pictures
  cost one 20 s deadline, not four: the wait for pictures does not grow with the
  card count. The hosted `?specUrl=` file is read by the same cap-and-cancel
  reader (`src/boundedBody.ts`).
- A newer `apply` aborts the picture downloads of the older one. The older call
  still resolves, with the warning "a newer apply replaced this one".
- `window.imagePrinter` is one handle for the life of the page, and every call
  reads the page as it is now — including inside one tick. The app keeps the
  committed page in the store from `src/pageSpecApply.ts`
  (`createCommittedPage`), and the commit writes
  that store synchronously, so `await p.apply({template: "instax-3"})` then
  `await p.apply({images: [a, b, c, d]})` with no render between them maps the
  four pictures onto the template's four cards. `get()` and `toUrl()` right
  after an apply also see the page that apply wrote, so a link is built from the
  new page, not the previous one.
- The saved templates are read from their own store (`src/templateStore.ts`) for
  the same reason, and `saveTemplate` writes it before React state. So
  `await p.saveTemplate("garage-sale")` then `p.listTemplates()` or
  `p.apply({template: "garage-sale"})` in the same tick sees the name. The
  controls list reads that store too, so the list on screen and the list the API
  answers with are one list.
