<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/mark-dark.svg">
  <img src="brand/mark.svg" width="120" alt="Trazo's mark: a T written in one stroke of the pen">
</picture>

# Trazo

**A quiet diary for your computer. Plain files, no account, nothing leaves your machine.**

*Trazo* is Spanish for the stroke a pen leaves on paper.

[Get started](#get-started) · [Five looks](#five-looks) · [Keys](#keys) · [The full guide](docs/guide.md)

<img src="docs/pictures/upland-light.png" width="820" alt="Trazo in the Upland look: today's entry over a row of hills at dusk, with a lit hut">

</div>

## Why it exists

Most diary apps want something from you: a streak, a subscription, your data. Trazo is one page that scrolls through
your days. You open it, today is there with the cursor in it, and you write.

- **Your words are yours.** Every day is a markdown file in a folder you choose. Open them in any editor, back them up
  any way you like, and keep them if you ever stop using Trazo.
- **It stays on your machine.** No account, no cloud, no tracking. Even the fonts are part of the app.
- **It saves by itself, carefully.** Before a save takes words out of a day, the earlier version is put aside.
- **It never writes for you.** There is an optional AI. It runs on your own computer, and all it does is ask a
  question now and then.

## Five looks

Each one comes in light and dark, and each is a place to write in, not only a set of colours.

| | |
|:---:|:---:|
| <img src="docs/pictures/almanac-dark.png" alt="Almanac"><br>**Almanac**: an engraved plate with the evening sky, and the moon as it stood each day | <img src="docs/pictures/terminal-dark.png" alt="Terminal"><br>**Terminal**: a lit tube in amber, copper, cream or green, with real keyboard sounds if you want them |
| <img src="docs/pictures/upland-dark.png" alt="Upland"><br>**Upland**: open sky over hills that follow the seasons, and a light in the hut after sunset | <img src="docs/pictures/loom-light.png" alt="Loom"><br>**Loom**: one long piece of cloth, with a dyed figure woven in for every date; sunlight, a breath of air or rain on the window can pass over it |
| <img src="docs/pictures/modern-light.png" alt="Modern in light"><br>**Modern**: paper cards, and nothing else | <img src="docs/pictures/modern-dark.png" alt="Modern in dark"><br>**Modern**, in the evening |

Sound and motion are off until you turn them on. Each look writes the opening stroke in its own material:

<img src="docs/pictures/openings.png" alt="The opening screens of Modern, Terminal, Almanac, Upland and Loom">

## Writing in it

Type `/` at the start of a line for everything a day can hold: headings, lists, tasks, tables, photos, quotes, a feeling,
a link to another day. It is all markdown underneath, so this:

```markdown
~ on the train, going north

The fields go by like someone turning pages too fast.

> [!feel] calm, a little proud

- [x] call Inés back
- [ ] the shelf, still
```

is a complete day, readable in any editor.

- **Several entries a day**, each on its own card with its time.
- **Notes** (`Ctrl+K`) for what stays: films to see, quotes, things for the house. Keep a line of any day in one.
- **Any day, quickly.** `Ctrl+G` opens the whole diary as a line of months. Type `14 mar 2025` and you are there.
- **Tags.** Click `#walks` to see only the days that mention it.
- **Your type.** Eight fonts come with it, or use any font on your computer, down to weight, spacing and page width.

## Keys

Trazo types like any other app until you ask for more. In Settings → Keys you can choose **vim**, with its modes, motions
and a cursor of your choice, or **Emacs** movement and editing.

| Key | Does |
|---|---|
| `/` at a line start | the menu of everything you can add |
| `Ctrl+K` | Notes |
| `Ctrl+G` | go to any day |
| `Ctrl+B`, `Ctrl+I` | bold, italic (in vim: while inserting or selecting) |
| `Ctrl+,` | Settings |
| `{` and `}` (vim) | the previous and the next card |
| `gt` (vim) | go to any day |

The rest are in [the guide](docs/guide.md#keys).

## The quiet AI

It is off until you pick a model in Settings. Trazo rates each one against your graphics card and memory, recommends one,
and downloads it only when you say so. From then on it runs on your computer and asks about one question a day, which
you can keep, answer or let go. Mark a day `> [!private]` and it never reads that day.

## Get started

You need Python 3 and Node.js.

```sh
npm install && npm run build     # puts the editor together
python3 server.py                # then open http://127.0.0.1:7450
```

Your days go to `~/diary`, one file each, such as `2026/2026-12-29.md`. To keep them somewhere else:

```sh
DIARY_DIR=~/Documents/diary python3 server.py
```

### The Windows app

`desktop/` holds a small [Tauri](https://tauri.app) app that puts the same diary in a window of its own. Building it takes
Visual Studio Build Tools and rustup; the steps are in [the guide](docs/guide.md#desktop-app-windows).

### Coming from Candlewick

Trazo was called Candlewick before. Your diary stays where it is. Close Candlewick before you open Trazo: on its first
start, Trazo moves the settings, models and earlier versions from `~/.candlewick` to `~/.trazo`.

## How it is made

```mermaid
flowchart LR
  P["The page<br>(CodeMirror, plain JavaScript)"] <--> S["server.py<br>(Python, standard library only)"]
  S <--> D["Your diary<br>(markdown files)"]
  S <-. "only if you turn it on" .-> A["llama.cpp<br>(a model on your computer)"]
```

| Where | What |
|---|---|
| `src/` | the page: the editor, the looks, Notes, the dates |
| `static/` | what the browser gets: styles, fonts, sounds |
| `server.py`, `ai_engine.py` | saving and reading days; the local model |
| `desktop/` | the Windows app |
| `brand/` | the mark. `python3 brand/mark.py` draws every icon and the opening stroke again |
| `tests/` | run one with `python3 tests/test_server.py`; the ones that open the real page need Chromium |

The keyboards and the rain are recordings by other people, credited in
[`static/sounds/CREDITS.md`](static/sounds/CREDITS.md).
