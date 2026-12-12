# appscreen-to-penpot

A [Claude Code](https://claude.com/claude-code) skill that turns a **running web app's real screens** into an importable **Penpot** (`.penpot`) file, with every colour and text style linked to Penpot's library so you can restyle all screens by editing one asset.

Penpot cannot import HTML. This skill captures the rendered DOM and computed CSS with a headless browser, converts each element to a Penpot shape, and then proves the file imports by loading it into a throwaway Penpot backend in Docker.

```
screens.json --capture.mjs--> captures/*.json --build_penpot.py--> app.penpot --verify_import.sh--> "IMPORT OK" or the exact schema error
```

## Install

Copy or clone this repo into your skills folder, for example:

```
git clone https://github.com/rpfilomeno/appscreen-to-penpot ~/.claude/skills/appscreen-to-penpot
```

Then ask Claude to "mock up this app's screens in Penpot". Claude follows `SKILL.md`.

## Use by hand

```
npm i -D playwright && npx playwright install chromium        # once, in the project being captured
cp examples/screens.example.json screens.json                 # edit: base URL, login, screens, steps
node scripts/capture.mjs screens.json captures/
python3 scripts/build_penpot.py --captures captures/ --out app.penpot --name "My app" [--tokens tokens.json]
DOCKER="sudo docker" scripts/verify_import.sh app.penpot      # optional: needs Docker
```

Import in Penpot: dashboard -> **Import Penpot files**. Restyle: **Assets** -> Colors / Typographies.

## Limits

Flat layers (no groups or auto-layout), no shadows, gradients or images, SVG icons become placeholder boxes, scroll-container clipping is ignored, text has no pre-computed layout (click a text once if it looks blank). Fonts are Inter and Roboto Mono (Google fonts). Capture demo or synthetic data only.

## Why the verify step exists

The public Penpot format page is wrong in two ways that make the importer reject a file (array matrices, empty `migrations`). See [references/penpot-format.md](references/penpot-format.md).

Tested against Penpot 2.18.7.
