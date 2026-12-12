---
name: appscreen-to-penpot
description: Turn a running web app's real screens into an importable Penpot (.penpot) file. Captures DOM geometry and computed CSS with a headless browser, converts every element to Penpot shapes linked to library colors and typographies (edit one style, every screen updates), and verifies the file imports into a real Penpot backend. Use when asked to mock up, export, or import an app's screens or HTML into Penpot, or to produce a .penpot file.
---

# appscreen-to-penpot

Penpot cannot import HTML. This skill captures the **real rendered app** and writes a Penpot v3 file (`.penpot`, a ZIP of JSON) whose fills, strokes and text are linked to **library colors and typographies**, so restyling is one edit in Penpot's Assets panel.

Pipeline: `screens.json` -> `capture.mjs` (Playwright) -> `capture/*.json` -> `build_penpot.py` -> `app.penpot` -> `verify_import.sh` (throwaway Penpot in Docker).

## When to use

- "Mock up all the screens in Penpot", "export the UI to Penpot", "I want to change the styles easily".
- Do **not** hand-write Penpot JSON from a spec when the app can be run: the capture route gives true geometry and styles. Fall back to hand-drawn shapes only if the app cannot run.

## Steps

1. **Run the app** with demo or synthetic data only. Never capture real personal data. If the app shares a database or ports with something already running, use separate ones and do not touch the existing stack.
2. **Write a config** (copy `examples/screens.example.json`): base URL, viewport width, optional login recipe, and a list of screens. Each screen has `id`, `name`, `path`, optional `user` (login) and optional `steps` to reach an interactive state (open a modal, submit a form, pick a preset). Capture one screen per meaningful state (empty, result, error, modal).
3. **Capture**: `node scripts/capture.mjs screens.json captures/` (needs `playwright` or `@playwright/test` resolvable from the working directory, plus a Chromium; set `CHROMIUM_PATH` to use an existing binary). It writes `<id>.json` and a reference `<id>.png` per screen. Open a few PNGs and check the state is the one you intended; a failed step is logged and the screen is still captured, so read the log.
4. **Build**: `python3 scripts/build_penpot.py --captures captures/ --out app.penpot --name "My app"`. Optional `--tokens tokens.json` names library colors and type sizes (`{"colors": {"#082D55": "brand/navy-900"}, "sizes": {"14": "body"}}`); unnamed colors become `other/#HEX`.
5. **Verify the import** (do this, never ship an unverified file): `scripts/verify_import.sh app.penpot`. It starts a disposable Penpot backend in Docker (separate compose project, `127.0.0.1:6061`), registers a throwaway profile, calls `import-binfile`, prints the result or the backend's validation explanation, then tears everything down (`KEEP=1` leaves it running). Docker may need `sudo` (`DOCKER="sudo docker"`).
6. **Report honestly**: what was imported, what the verify run showed, and the known limits below.

## What the converter does and does not do

Does: one board per screen at the real page size; a rectangle per element that has a background or border (per-side borders become thin rectangles); a text shape per text run with real position, size, color, weight, alignment, transform; form values, placeholders, radios and checkboxes; open `<dialog>` with a dimmed backdrop; library colors (every distinct color) and typographies (every distinct style) linked from every shape.

Does not: group or nest layers (flat, in paint order), auto-layout, shadows, gradients, images, SVG icons (placeholder boxes), clipping of scroll containers, pseudo-elements. Text shapes carry no pre-computed glyph layout, so Penpot lays them out on first edit or render; if text looks blank after import, click it once. Fonts are Inter and Roboto Mono (Google fonts), so Penpot must be able to load them.

## Format facts (verified against Penpot 2.18.7; details in `references/penpot-format.md`)

- Matrices are objects `{a,b,c,d,e,f}`, not arrays (the public format page shows arrays and is wrong for the importer).
- `files/<id>.json` must list **every** available migration in `migrations` (`scripts/migrations.json`). With an empty list Penpot re-runs them all on the data and fails with "invalid file data". Regenerate that list from `common/src/app/common/files/migrations.cljc` (`defmethod migrate-data "<name>"`) when targeting a newer Penpot, and re-run the verify step.
- Keys are camelCase in the JSON; the importer kebab-cases them.
- Fill link: `fillColorRefId` + `fillColorRefFile` (the file id). Stroke: `strokeColorRefId` + `strokeColorRefFile`. Text node: `typographyRefId` + `typographyRefFile`, with `fills[]` carrying the color link.

## Safety

Capture demo or synthetic data only. The PNGs and JSON are copies of what was on screen; review them before committing or sharing, and do not publish a `.penpot` made from real data.
