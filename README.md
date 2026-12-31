<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/mark-dark.svg">
  <img src="brand/mark.svg" width="112" alt="Trazo's mark: a T written in one stroke of the pen">
</picture>

# Trazo

### A quiet place to write your days.

Plain files. No account. Nothing leaves your computer.

**[Download for Windows](https://github.com/turutupa/trazo/releases/latest)** &nbsp;·&nbsp; [Get started](#get-started) &nbsp;·&nbsp; [Five looks](#five-looks) &nbsp;·&nbsp; [Writing](#writing) &nbsp;·&nbsp; [Your words are yours](#your-words-are-yours) &nbsp;·&nbsp; [The full guide](docs/guide.md)

<br>

https://github.com/user-attachments/assets/1b74a4cb-9a20-4886-8069-6389b685ab1b

<sub>Half a minute, best with the sound on.</sub>

</div>

<br>

*Trazo* is Spanish for the stroke a pen leaves on paper.

The app is one page that scrolls through your days. You open it, today is already there with the cursor in it, and you write.
There are no streaks to keep, no prompts to fill in and nothing to organise first. When you scroll up, you are reading
last week.

## Five looks

Each one is a place to write in, not only a set of colours. All five come in light and dark.

<table>
<tr>
<td width="50%" valign="top"><img src="docs/pictures/upland-dark.webp" alt="Upland in the dark: hills under an evening sky, with a lit hut"><br><b>Upland</b><br>Open sky over hills that follow the seasons. After sunset there is a light in the hut.</td>
<td width="50%" valign="top"><img src="docs/pictures/almanac-dark.webp" alt="Almanac in the dark: an engraved frame of months around a night sky"><br><b>Almanac</b><br>An engraved plate with the year around its edge, and beside each date the moon as it stood that day.</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/pictures/terminal-dark.webp" alt="Terminal: green words on a curved glass screen"><br><b>Terminal</b><br>A curved glass tube in green, amber, copper or cream, with the sound of real keyboards if you want it.</td>
<td width="50%" valign="top"><img src="docs/pictures/loom-light.webp" alt="Loom in the light: words on undyed cloth, with a woven figure by each date"><br><b>Loom</b><br>One long piece of cloth, with a dyed figure woven in for every date. Sunlight, a draught or rain on the window can pass over it.</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/pictures/modern-light.webp" alt="Modern in the light: white paper cards"><br><b>Modern</b><br>Paper cards, and nothing else.</td>
<td width="50%" valign="top"><img src="docs/pictures/modern-dark.webp" alt="Modern in the dark"><br><b>Modern</b>, in the evening.</td>
</tr>
</table>

Trazo opens with a single stroke, and each look writes it in its own material: ink, phosphor, engraving, dusk and thread.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/pictures/strokes-still.png">
  <img src="docs/pictures/strokes.webp" alt="The opening stroke being written in Modern, Terminal, Almanac, Upland and Loom">
</picture>

The first time, you pick the look on the page itself, trying each with a line of your own, and whether it is alive, with
gentle motion and the sound of keys, or still. Settings has all of it for later.

## Writing

<table>
<tr>
<td width="33%" valign="top"><img src="docs/pictures/menu.webp" alt="The menu that opens when you type a slash"><br><b>Type <code>/</code> for anything</b><br>Headings, lists, tasks, tables, photos, quotes, a feeling, a memory of another day.</td>
<td width="33%" valign="top"><img src="docs/pictures/notes.webp" alt="Notes, open beside the day"><br><b><code>Ctrl+K</code> for Notes</b><br>For what outlives a day: films to see, lines worth keeping, things for the house.</td>
<td width="33%" valign="top"><img src="docs/pictures/timeline.webp" alt="The whole diary as a line of months, with a calendar"><br><b>Any day, quickly</b><br>Click “Days”, or press <code>Ctrl+G</code>, and the whole diary opens beside the page. Type <code>14 mar 2025</code> and you are there.</td>
</tr>
</table>

- **No marks in the way.** Type `**hey**` and it turns bold, `# ` and the line is a heading. The page shows the words, the file keeps
  the markdown. If you like to see the marks, there is a setting for that.
- **Several entries a day**, each on a card of its own.
- **Tags.** Click `#walks` to read only the days that mention it.
- **Your type.** Eight fonts come with it, or use any font on your computer. Weight, size, spacing and page width are yours too.
- **Your hands.** It types like any other app. If you would rather, Settings → Keys has **vim**, with its modes, motions and
  visual blocks, and **Emacs** movement and editing.
- **A page that keeps up.** The line you are writing stays at the height you like, and when you move about, the page
  follows before you reach its edge.

<details>
<summary><b>The keys worth knowing</b></summary>

<br>

| Key | Does |
|---|---|
| `/` at the start of a line | the menu of everything you can add |
| `Ctrl+K` | Notes |
| `Ctrl+G` | go to any day |
| `Ctrl+B`, `Ctrl+I` | bold, italic (in vim: while inserting or selecting) |
| `Ctrl+,` | Settings |
| `{` and `}` in vim | the previous and the next card |
| `[d` and `]d` in vim | the previous and the next day |
| `zz` in vim | this line to the middle of the window |

With Emacs keys, `Ctrl+K` and `Ctrl+G` keep their Emacs meaning. Every key is in [the guide](docs/guide.md#keys).

</details>

## Your words are yours

A day is a markdown file in a folder on your disk. This is a whole one, `~/diary/2026/2026-12-29.md`:

```markdown
~ on the train, going north

The fields go by like someone turning pages too fast.

> [!feel] calm, a little proud

- [x] call Inés back
- [ ] the shelf, still
```

Any editor can read it, any backup can hold it, and it will still open in thirty years. If you stop using Trazo, there is
nothing to export.

- **It saves by itself, carefully.** Before a save takes words out of a day, the earlier version is put aside in a folder
  of its own.
- **Nothing is sent anywhere.** There is no account, no cloud and no tracking, and even the fonts are part of the app.
- **It works offline.** The one thing Trazo can download is an AI model, and only if you pick one.

## The quiet question

Trazo never writes for you. If you like, it can ask.

Pick a model in Settings and, about once a day, when you have finished a thought and gone still, a small **?** appears at
the edge of the card. Open it and there is one question about what you just wrote. Answer it, keep it, or let it go.

The model runs on your own computer. Trazo rates each one against your graphics card and memory and recommends one that
fits. It is off until you choose, and a day marked `> [!private]` is never read.

## Get started

### On Windows

[Download the installer](https://github.com/turutupa/trazo/releases/latest) and open it. It is for Windows 10 and 11 (x64), installs for you alone and asks for no
administrator rights. It is not signed yet, so Windows may warn about it: choose **More info**, then **Run anyway**. With
Smart App Control on, Windows may not let it run at all.

### From the source

You need [Python 3](https://www.python.org) and [Node.js](https://nodejs.org).

```sh
npm install && npm run build
python3 server.py
```

Open <http://127.0.0.1:7450> and write something.

Your days go to `~/diary`. To keep them somewhere else:

```sh
DIARY_DIR=~/Documents/diary python3 server.py
```

### Building the Windows app

`desktop/` is a small [Tauri](https://tauri.app) app that puts the same diary in its own window, starts everything it
needs and stops it when you close it. Building it takes Visual Studio Build Tools and rustup:

```powershell
desktop\build.ps1
```

[The guide](docs/guide.md#desktop-app-windows) says where to put what comes out.
Trazo is used on Windows and tested on Linux. It has not been tried on a Mac.

## How it is made

```mermaid
flowchart LR
  P["<b>The page</b><br>CodeMirror and plain JavaScript"] <--> S["<b>server.py</b><br>Python, nothing to install"]
  S <--> D[("<b>Your diary</b><br>markdown files")]
  S <-. "only if you turn it on" .-> A["<b>llama.cpp</b><br>a model on your computer"]
```

There is no framework and no database. The server uses only Python's standard library, and listens only to your own
computer.

| Where | What |
|---|---|
| `src/` | the page: the editor, the looks, Notes, the dates |
| `static/` | styles, fonts and sounds |
| `server.py` | reading and saving days |
| `ai_engine.py`, `catalog.json` | the local model |
| `desktop/` | the Windows app |
| `brand/` | the mark; `python3 brand/mark.py` draws every icon and the opening stroke again |
| `tests/` | more than 500 tests; many of them write in the real page, in a real browser |

Run one file of tests with `cd tests && python3 -m unittest test_server`. The ones that open the page need Chromium.

## Thanks

The keyboards, the fan and the rain are recordings by zrrion, adamlenhart, Hai Nguyen, khenshom, taure, sammerz_, vicleb,
Brikaro, nicoproson and Cinetony, each credited in [`static/sounds/CREDITS.md`](static/sounds/CREDITS.md). The editor is
[CodeMirror](https://codemirror.net), with the vim and Emacs keys by [Replit](https://github.com/replit).

The diary in the pictures is made up.
