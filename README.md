# Story Manager

Story Manager is a local writing workspace. Browse the plot, cast, relationships,
character knowledge, lore, world rules and author notes by chapter. Keep a
book-wide World Bible, draft revision briefs, and edit a separate reading copy.

## Start with Codex

1. Download or clone this repository into a fresh folder and open it as a local
   project in Codex. Install Node.js 24 with npm if needed.
2. Attach your manuscript in chat (or give Codex its local path) and say:

   > Set up Story Manager with this manuscript. Read every chapter, build the
   > story trackers and World Bible, and open the app. Keep my prose unchanged.

The [Codex instructions](AGENTS.md) cover setup, chapter checks, close reading and
verification. Codex works on local files; the app has no chat connection or API
key. Sharing a document with Codex is separate from local import.

## Start without Codex

With Node.js 24, in this folder:

```sh
npm ci
npm run dev -- --host 127.0.0.1
```

Open the printed local URL. Drop a file into **Import manuscript** or click to
browse. Check the chapter list, enter the title, then select **Create project**.
This route uses simple text patterns, not AI. Treat the results as suggestions.
For a closer read later, ask Codex to review the existing import using AGENTS.md.

- Input: DOCX, ODT, UTF-8 Markdown or plain text. Maximum 10 MB, 1 MB per chapter.
  Office documents import main-body text, not formatting, comments or footnotes.
  Keep your original. Square-bracketed notes in the body are collected separately.
- Use headings such as `Chapter 1`, `Chapter Two`, `Chapter III`, `Prologue`
  or `Epilogue`. Without chapter labels the importer tries repeated Markdown
  headings, then one section. If the preview is wrong, cancel and adjust a copy.
- Use one folder per book. Import refuses to replace an existing project.
  Use a different port or browser profile for each book to separate browser state.

## Editing and backups

The original input file is never changed. Back up the entire `story-data/`
folder separately. Imported files live under `story-data/imported/`:

- `chapters/` is the Workshop source. **Save source** edits these Markdown files.
- `current/` starts as a separate copy. In **Reworked book**, double-click a
  passage or use its pencil, then save. The local dev server writes the Markdown.
- `book.json` holds the ordered chapter list. `analysis/` holds the per-chapter
  records and World Bible. After changing these, run `npm run index:story` and
  reload the page. This rebuilds the indexes and Markdown guides (plot, characters,
  lore, rules, relationships, notes and World Bible), **not** the prose. It does
  not reread or reinterpret edits. Review the analysis when the story changes.
- Revision requests in the Workshop use browser storage. Download important
  briefs before reloading a disk project. They are not manuscript edits.

Keep private files in `story-data/` (including `story-data/inbox/` for inputs).
Git ignores this folder and `public/story-data/`. The latter is for legacy
projects only: Vite copies public assets to static builds. Do not publish a
build containing writing. The import and save APIs require the local dev server,
not a static deployment. Keep it on loopback.

## Command line

```sh
npm run import -- --preview "path/to/manuscript.docx"
npm run import -- "path/to/manuscript.docx" "Title"
npm run index:story
```

Existing projects can still use `public/story-data/project.json` and reader indexes
`current.json` and `rework.json` with chapter source paths under `story-data/`.
Run `npm test`, `npm run build` and `npm run lint` for app changes. Optional browser
tests in `tests/*.browser.mjs` require Playwright and Edge (override with
`PLAYWRIGHT_CHANNEL`).
