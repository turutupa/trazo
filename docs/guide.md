# The Trazo guide

Everything Trazo does, in detail. For a first look, see [the front page](../README.md).

Trazo is a very small diary: one page that scrolls through your days, vim keys if you want them, a few markdown-style pieces, and a
local AI that only ever asks a question, about one a day. It never writes for you.

## Run

```sh
npm install && npm run build     # bundles the editor into static/app.js
python3 server.py                # http://127.0.0.1:7450
```

Settings (environment variables): `DIARY_DIR` (default `~/diary`), `PORT` (7450), `HOST` (127.0.0.1).

The diary answers only its own page. A request that another website's page sends to it is refused, and so is one sent to a
name it does not know: it knows `localhost`, any address in numbers and what `HOST` says. If you open it under another
name, or through another server that does, give that name in `DIARY_HOSTS` (several with commas between).

The AI runs on this machine. Open Settings (`Ctrl-,` or `:settings`) and pick a model: the list
(`catalog.json`) is rated against your graphics card and memory, one is marked recommended, and the ones that
don't fit are grouped under "Too big for this PC". Picking one downloads it (and llama.cpp's `llama-server` on
Windows) into `~/.trazo`; "Cancel download" stops it and goes back to the model you had. The diary then starts `llama-server` on 127.0.0.1:7460 while it is open, and stops it when you close the diary or
after the idle time you choose. "Off" turns the AI off.

To use a model server you already run instead, set `LLM_URL` (one that answers `/v1/chat/completions`, as `llama-server` does) and
`LLM_MODEL`; the diary then leaves model management alone.

## Writing

Each day is a markdown file, `DIARY_DIR/YYYY/YYYY-MM-DD.md`. The pieces:

| Type | Shows |
|---|---|
| `# A title`, `## A title`, `### A label` | a heading inside the day: large, medium, or a small label in capitals |
| `- `, `1. `, `a. `, `- [ ] ` | a bulleted, numbered, lettered or task list (two more spaces nest a point) |
| `> [!feel] tense, proud` | a soft "Feeling" card; Enter goes on inside it (`> ` lines), Enter on an empty line leaves it |
| `> [!memory] 2026-11-03` | a link to that day |
| `---` | a pause, a breath of space |
| `~ in Lisbon, on the train` | a short note under the date |
| `> [!private]` | the AI never reads or quotes this day |
| `> [!q] …` | a question you kept from the AI, shown in its own colour |
| `@ 21:40` | another entry in the same day, started at that time (its own card) |
| `\| Day \| Sleep \|` + `\| --- \| --- \|` | a table (see below) |
| `![The weir, just before four.](2026-12-20/weir.jpg)` | a photo with its caption (`"small"` after the path: half width) |
| `> The river is everywhere…` / `> — Hesse, Siddhartha` | a quote: someone else's words behind a fine rule, the source under it |
| `https://…` or `[the tide tables](https://…)` | a link, shown as its site (`theguardian.com ↗`) or your own words |
| `#walks` | a tag |
| `**bold**`, `*italic*`, `~~struck~~`, `` `code` `` | **bold**, *italic*, ~~struck~~ and `code`; the marks go as soon as you type the one that closes them (see "Writing without marks" below) |

**Writing without marks.** You type markdown, the page shows what it means, and the file keeps the markdown. `# ` is a
heading as soon as you type the space, `~ ` the note under the date, `> ` a quote. `**hey**` turns bold as you write the last
star, and the letter after it is plain again. If you meant the stars themselves, press Backspace right away, or `Ctrl+Z`:
they come back as letters. (In vim the first `u` gives them back, the second takes the insert away.)

The cursor stays in the words. Backspace before the first of them makes a heading, a quote or a feeling plain text, and
another mark typed there changes it: `## ` in front of a large heading makes it a medium one. A pause is one thing to stand
on, like a photo: Delete or Backspace takes it away (vim: `x` or `dd`), and what you type goes on a line under it.

`Ctrl+B` and `Ctrl+I` are for the words you selected, the word the cursor is in, or what you write next. For that the
cursor turns a little heavier (bold) or leans (italic), and Backspace before the first letter turns it back.

A few signs stay in sight. In code, between two backticks or between two lines of ```` ``` ````, every sign is a letter, also
while the code is still being written. When bold words come to the start of a line, where they would read as a time, a title
or a bullet, their marks show, so that they stay words. A line of more than 20,000 letters shows all of its marks.

A line you do not touch is saved exactly as it was written, `_so_` or `*so*`. A sign that is meant as a letter gets a `\`
before it in the file where it would be read as a mark. What you copy is markdown, and markdown you paste is shown as what it
means, except in code and in tables.

To see the marks while you write, set Settings → Text → "Show marks" to "Near the cursor": those of the line, and those
around the words, that your cursor is in then show, faint, and so does a `\` before a sign.

**A new paragraph** is one Enter: the cursor goes to a line with the paragraph gap already over it, and its first letter
moves nothing. Each further Enter goes down again, and Backspace takes them back one by one. (An empty line left between
two paragraphs is their gap when the day is opened again.)

**Photos.** Paste a picture (Ctrl+V) or drag one onto a day: a line shows where it will land, and it goes in on its
own line with the caret in its caption. The file is copied next to the day's file, in a folder named after the day
(`DIARY_DIR/2026/2026-12-20/weir.jpg`, from the picture's own name, or `photo-1.jpg`), and the markdown points at it,
so other markdown viewers show it too. A tall photo is drawn no higher than 60% of the window, never cropped: a click on
it, or Space on any selected photo, shows all of it, another click as large as it is, and Esc goes back. Photos are jpg, png, gif, webp or avif, 25 MB at most. Click a photo or move
the caret onto it to select it: Enter edits the caption, Delete or Backspace removes it (Ctrl+Z brings it back), and
the ⋯ on its corner (or `Ctrl+.`) has Edit caption, See it whole, Size (Small or Full width; two Small photos in a row sit side by
side), Replace…, Copy image, Show in folder and Remove photo. A photo taken out of the day goes to
`DIARY_DIR/.trash/<day>/` at once (undo brings it straight back), and from there to the system's trash (the Recycle
Bin on Windows, the desktop trash on Linux) the next time the diary starts; where there is no trash it stays in
`DIARY_DIR/.trash`.

**Private days.** A line `> [!private]` anywhere in the day, in any of its entries, keeps all of that day from the AI.
Small differences in how it is written do not matter: `>[!private]` or `> [!Private]` count too, and the line shows its
lock whenever it counts. No key takes it away in passing: Backspace, Delete, joining lines, `dw`, `dG` or a `:` command
leave it where it is, and a note says so. To open the day again, type `/private` and choose "Make readable again", or
delete that line on purpose (select all of it and press Delete; vim: `dd`, or `V` and `d`). With "Near the cursor" the
line is text like any other while you are in it, and can be edited away.

**Quotes.** A line starting `> ` is a quote, behind a fine rule. Enter continues the quote; Enter on an empty line of it
ends it.

**Links.** An address shows as its site's name and a small arrow; nothing is fetched. A click opens it in your browser
(the desktop app hands it to the system browser), as do `Ctrl+Enter` with the caret on it, or `gx` with vim keys. The
cursor passes over a link in one step, and Backspace right after it takes it away whole (Ctrl+Z brings it back); to vim it
is one letter, so `x` deletes it and `cw` writes in its place. `Ctrl+.` on it (vim: `g.`), or Edit in the note that shows
when the mouse rests on it, opens a small box with its words and its address: Enter keeps them, Esc leaves it as it was.
What you type turns into a link when you go on, with a space or by moving away; an address you paste is one at once.
Pasting an address over selected words makes `[words](https://…)`. A word written right after an address does not become
part of it: the file then has the link as `[site](https://…)`.

**Tags.** `#` and a word (not a number, and not `# ` with a space) is a tag. Click it (or `Ctrl+Enter` / `gx` on it)
and the page shows only the days that carry it, each reduced to the lines with the tag, newest first. ↑ ↓ (or j k)
move, Enter opens that day at the line, Esc ("All days") goes back to where you were.

Type `/` at the start of a line for the menu of pieces, in four groups that keep their order: Diary (Feeling,
Memory, Line under the date), Write (Heading, Bullet list, Numbered list, Task, Quote, Pause), Add (Photo, Table) and
This day (New entry, Private day, Keep this). It opens on the piece you used last. A line under the list says what the
highlighted piece does, with the keys of your key mode (↑ ↓, or `Ctrl+J/K` with vim, `Ctrl+N/P` with emacs; all of
them always work), `Enter` to insert and `Esc` to close. Typing after the `/` filters, with short names (`/h1` `/h2`
`/h3`, `/ul`, `/ol`, `/todo`, `/mood`, `/img`, `/new`) and room for a typo (`/bulet`); when nothing matches the menu
says so and steps aside at the next space, leaving your words as they are. On the Heading row `←` `→` pick the size.
Memory asks which day (a small calendar, yesterday to start; arrows move, `Enter` picks). On a private day the last
row reads "Make readable again" and takes the mark away. On a short window the menu opens above the line, or its list
scrolls, and is never cut off.

Click a list's bullet or number (or press `Ctrl+Shift+L` on a list line, in any key mode) to turn the list into
bullets, numbers, letters or tasks. The change applies to the points at that level; nested points keep theirs.
Markers sit in a fixed gutter, so the text never moves, and "Undo" in the note that follows (or `Ctrl+Z`, vim `u`)
puts the old list back.

A day is one card unless you ask for more. To start another entry today, press "New entry" under today's last
card, type `/new` at the start of a line, or with vim keys type `:entry`. It opens as a card of its own under the
same date, showing only its time; the arrow keys run on from one card of a day into the next. A new card left
without words goes away again, and Backspace in an empty one takes it away. On disk the day stays one file: each
later entry starts with a line `@ 21:40`. Only today offers "New entry", since the time would be wrong on a past day
(a line typed by hand works on any day). The AI's search of past days never reads the marker.

**Tables.** A GitHub-style pipe table shows as a table with fine lines, a small header and numbers on the right. Typing one
by hand shows its markdown in a sunk well while you write it, with the columns lined up as you type (Tab goes to the
next cell, Enter starts a row, Enter on an empty row ends the table); once the cursor leaves, it is a table. Click a
cell, or move onto the table with the arrows or vim's `j` `k`, to write in it: Tab / Shift+Tab next and previous
cell (Tab in the last cell adds a row), the arrows move between cells at a cell's edges (vim normal mode: `h j k l`;
Emacs: `C-n C-p C-f C-b`), Enter adds a row below (Shift+Enter is a line break in the cell), Esc leaves the table
(vim: Esc to normal mode, then Esc again). With the mouse, a "+" along the bottom adds a row and one down the right
edge adds a column. The ⋯ button by the header, `Ctrl+.` from a cell, or vim's `g.` open the table's menu: Copy as
Markdown, Edit as Markdown (back with Esc or "Show as table"), add or remove a row or column, delete the table.
Ctrl+Z undoes any of it. On disk the table stays plain markdown, re-padded on every change so it reads well in any
editor, and a column of numbers gets `----:` (right-aligned) by itself.

**Notes.** Beside the days there is a place for what stays: films to see, quotes, things for the cottage, or a page
about anything. Click "Notes" at the foot of the window (or press `Ctrl+K`) to open it, and again to close it; the small cross in its corner
closes it too. It lies on the left: beside the day when the window has room, over it when not, and the day never moves.

- **All your notes** come first, a row for each, with how many things it holds. Click one to open it; its name at the top
  is the way back to all of them. With keys: `j` `k` (or the arrows), `Enter` to open, `Ctrl+H` to go back.
  `Ctrl+L` goes back to the day, where you were, even in the middle of a word, and `Ctrl+H` to the note you left.
- **To start one,** click "New note", the last row, or press `o`. Write its name, and `Enter` opens it with its first
  point begun. `Esc` lets it go. Two notes cannot have the same name.
- **To put them in your order,** drag a row, or press `J` / `K` (or `Alt+↓` / `Alt+↑`). **To rename or delete one,** use the
  … on its row, or `r` (`F2`) and `dd` (`Delete`). Deleting asks nothing: "Undo" in the message at the foot, or `u`,
  brings it back, and `u` takes back a move or a new name too.
- **Inside a note** you write as in a day, with all of vim if you use it. From the first line, `k` (or `↑`) goes on up to the
  note's name: `Enter` there goes back to all notes, `j` (or `↓`) returns to the text. `Esc` goes back to all
  notes too, once there is nothing left for it to end (in vim: from normal mode), and from there to the day. `# ` in a note makes a small heading
  (between two lines of ```` ``` ```` it stays as it is).
- **To keep a line of a day,** type `/keep` at the start of the empty line under it, or, with vim keys, put the cursor
  on it, or select some words, and press `Ctrl+Shift+K`. The ⋯ of a table or a photo has "Keep this" too: it keeps that
  row, or the photo's caption. Pick the note, or "New note", and it goes at the end of it with a small date after it, while the day
  itself is left exactly as it was. Click that date (vim: `gx` on the line) to go back to the day it came from.

A note holds whatever a day can: plain text, lists, tasks, quotes, tables, photos. A click on a task's box, or `Ctrl+Enter` on its line, ticks it. In a very small
window the word count at the foot makes room for "Notes". All of it is a single file, `DIARY_DIR/kept.md`, made the
first time you write something there: each `# ` heading starts a note, `## ` is a small heading inside one. What
you write there by hand above the first heading is shown as "Not in a note"; give it a name and it is one. (In earlier
versions every heading was one. The first time such a file is read, its `##` and `###` headings become `#`, after a
copy of it is put with the earlier versions of your days; what stands between two lines of ```` ``` ```` is left alone. A small
hidden file beside it, `.lists-named`, says that this was done: when you move the diary, move it along.) It saves as a day does: with two windows open at once, each keeps what
the other wrote. It is never part of the diary's days: it is not counted, not tagged, not searched, and the AI never
reads it.

Known dates go in `DIARY_DIR/dates.txt`, one per line: `12-03 your birthday` (every year) or
`2026-12-24 Christmas Eve in Madrid` (once). They show on the date line, or between cards on days with no entry.

There is no scrollbar: the day you are reading stands at the middle right, with the entries before and after it, and
the three roll on as you scroll into another day. Click a date to open that day, click the middle one to go back to
today, and turn the wheel over them to move a day at a time. In narrow windows they shrink to the day's number and
weekday, beside the card.

For a day further back, click "Days" at the foot of the window (or press `Ctrl+G`, or `gt` in vim, or rest the pointer
on those dates) and the whole diary opens up the right side in their place: a thread with the years on it, oldest at the
top and today at the foot. Beside it stand a month, with the days you wrote on, and the first words of the one you are
on. Move up and down the thread (or `j` / `k`, `J` / `K` a month, `g` / `G` the first day and today), or just
type a date: `14`, `14 mar`, `14 mar 2025`, `14/3/25`, `2025-03`. Enter or a click goes there, Esc or "Days" closes it.
A diary younger than a month gets a line a day instead, and one of about a year or less has its months on the thread. The day opens where it is, years back if need be, without loading
everything in between: the days on either side come in as you read on from there. Opened by the pointer, it never
takes your keys: go on writing and it closes.

Scrolling is ordinary scrolling; cards fade in and rise a few pixels as they come up into view (in browsers that
have scroll-driven animations). Going to the next or previous card (vim's `{` / `}`), or to a day up to three days away,
slides the page there; it never fades, and a held `{` or `}` slides on past the cards. A jump to a day further off (the
dates, `]D`, memory links) is one breath of about 0.4 s, however far it goes: the page fades with a small drift, and the
day comes in, its date first, then its words, then the days around it. A wheel, touch or click takes over at once, and any key but another `{` or
`}` finishes the jump, so the page is never moving while you type. With reduced motion set in the system, jumps are
instant with a short fade and cards don't fade in. (The other styles have their own way: see The look.) `j` and `k`
(the arrows, `Ctrl+N` and `Ctrl+P`) run on over a card's edge into the next card; the page follows the cursor line by
line and never slides, and going into another day sounds the switch, as `{` and `}` do, when typing is heard.

Settings (the button at the bottom right, `Ctrl-,` or `:settings`) → Text controls the writing text, with a live
sample of your own latest words: eight fonts (Literata, Newsreader, Source Serif, Atkinson Hyperlegible, and the
monospaced Atkinson Hyperlegible Mono, Monaspace Xenon, Courier Prime and IBM Plex Mono), any whole weight from 200
to 800 or 900 (variable fonts; arrow keys move it by 1; Courier Prime has only 400 and 700, IBM Plex Mono steps of 100
up to 700), size, line height, letter spacing,
paragraph gap, page width, ink strength (soft, regular, strong) and left or justified lines. Settings → Keys
switches between standard typing (the default), vim and emacs, and with vim picks its cursor outside insert mode
(soft, block or line) and what the card you edit looks like: "While you edit a card" keeps the same font (the
default) or turns the card you are in monospaced (Atkinson Mono, Monaspace Xenon, Courier Prime or IBM Plex Mono)
while every other card stays in your reading font. Only the card's text switches, not its date. The mono is sized
from your own words so each line is as wide as in the reading font, with the same line height, so the lines break
where they did and the card keeps its height; a paragraph that would still gain or lose a line gets a slightly
different letter spacing. A card switches when you click in it, write in it (or press `i`), or once the caret rests on it for a moment (120 ms),
so holding `j` or `k` doesn't flash each card; it switches back when you leave it, never between insert and
normal mode, with a short fade (none with reduced motion), and the line you are on stays where it is on screen. It
is a vim choice only: with standard or emacs keys it is hidden and off (kept for when vim comes back), and nothing
switches when the reading font is already monospaced. The mono never goes below 14 px; at a small size in a narrow
font Settings says that some lines will break differently.

Any font installed on this PC can be the writing font too: "Your own…" under the eight in Settings → Text opens a list of
them, each name in its own letters, or takes a name you type (`:font Georgia` does the same). The list keeps the
monospaced fonts together under a heading, Monospaced, before the others, Regular; the arrow keys pass over the
headings. The font's name is kept while you use another font, and separately from the mono's own font below. The Weight
slider stops only at the weights the font has; with a single weight there is nothing to move. If the font is ever
removed, Literata stands in and your choice is kept.

The mono can also look the way you want. "Your own…" takes any font installed on this PC, from a list of its
monospaced ones or by name (if the font is ever removed, IBM Plex Mono stands in and your choice is kept). Weight is
Match (the weight of your reading font), Light, Regular, Medium or Bold, as far as the font has them. "Fine-tune" opens
Size (14 to 28 px), Line spacing (1.2 to 2.2) and Letter spacing (-0.05 to +0.1 em); each starts on Match, as described
above, and goes back to it with its own button, or all at once with "Match everything". With a size or spacing of its
own the text can wrap differently in the mono; the line you are on still stays where it is on screen.

"Writing line" (Settings → Text, under "While writing") is how far down the window the line being written stays: the middle by default. When
you write at the end of a card, the page moves up or down to keep it there (down only as far as there are days above).
When you change something further up in a card, the page moves only if the line would sink below that height. Clicking moves
nothing, and in vim only insert mode does. "Off", at the right end, lets the line go down to the window's edge.

"Follow the cursor" (Settings → Text, under "Writing line") is for when you only move about, with the arrows or with
vim or Emacs keys: how near the window's edge the cursor comes before the page moves along. "Early", the default, keeps about
four lines in sight above and below it, "Earlier" about eight, "Centred" keeps the cursor's line in the middle, and "Edge"
waits as long as it can. In a low window it is less, so there is always room to move. On the
way down it goes on past the end of today, so the last line has clear room under it too. A click never moves the page.

"Cursor while writing" (Settings → Text, with any keys) is Smooth, the default, or Instant. Smooth: the cursor glides
to its place as you type, delete, move or click, in every vim mode too, in about a tenth of a second (a little longer
across the card), and keeps up with a held key. Scrolling and changes of font stay instant, and so does everything with
reduced motion set in the system.

"Show marks" (Settings → Text) is Never, the default, or "Near the cursor": then the `#` of a heading, the `>` of a quote,
a pause's dashes, a link's address and the stars around bold words show, faint, where your cursor is.

Settings → The quiet AI shows the models as a row of candles: the taller the flame, the more
thoughtful the questions (set by hand from model size and public tests). Picking a candle only shows it; nothing
downloads until you press Download. Once a model has answered a few questions, its speed on this PC appears next to
it.

**The first start.** A new diary opens on today's empty page with a tray at its foot: the five looks, Still or Alive, and a
button that keeps the look you are on. While the page is empty, `←` and `→` go through the looks and `Tab` goes to the tray;
once there are words, `F6` does. What you write is today's page and stays. Close it before you keep a look and it asks again
the next time. A diary that has days or settings already is never asked.

**The look.** Settings → Look has five styles, each in light, dark or automatic. Modern, the default, is paper cards.
Terminal is the same diary on a lit tube: a curved bezel, fine scan lines, square corners, a block cursor that turns
into an underline while you write, photos in one colour until you select them, and a status bar along the bottom. Each
day is a thin frame with its date set into the top edge, today's a brighter one; a further entry of the day stands in
the same frame under a line with its time. All three headings are in the text's own font, larger and brighter. Its Glow
is Amber, Copper, Cream or Green, in light and in dark. In Terminal every jump slides, near or far (up to 0.9 s), and nothing fades.

Almanac is an engraved plate with the evening sky in it. Every date carries the moon as it stood that day, named when it
is new, half or full. The edge of the window is the year, filled in up to the day you are reading; it can also be the
month or the moon (Settings → Look → The edge). In a wide window the constellations of the season stand beside the
words, and as you scroll back through the diary the sky goes back through the year, more slowly than the page. The words
fade out before they reach the frame. In the dark it has three nights to choose from: Midnight, Verdigris and Ink. All of
the sky is worked out from the dates, on this PC. Jumps slide as in Terminal. With reduced motion set in the system, the sky stands still.

Upland is one landscape at the foot of the window and open sky over it, where the words are. The hills take the colours
of the season of the day you are reading, and the words go down behind them. Each date stands in the colour of the light
over the hills, larger than the words. Beside it fly the birds of that week, one for every day written: wild
geese in the dark half of the year, swallows in the light half. A hut on the nearest hill has a light in its window from
sunset to sunrise, and all night in the dark look; the time of sunset comes from your clock's time zone, on this PC.
Settings → Look → The view is Pinewood, Moor or Coast, or one of two in the mountains. Valley is a great granite wall, two
towers across from it and a fall between them; at night the light is a climbers' lantern on the wall. Tarn is one horn
of rock over a small lake, with a tent on the shore where the hut would be. In a wide window the rock rises beside the
words, and the line you write stays a little higher. In the dark there are four nights: Northern, Last light,
Spruce and Umber. Nothing in the picture moves unless you turn Gentle motion on (below), and jumps slide as in Terminal.

Loom is one long piece of plain cloth. At each day a dyed thread comes in from the edge and weaves that date's figure:
five rings, counted from the middle as 1, 2, 4, 8 and 16, and the ones that are dyed add up to the day. At the foot of the
window the cloth is not finished yet and the warp is still bare. The words fade into the cloth before they reach either
end. Its Dye is Madder, Indigo or Walnut, in light and in dark. The cloth is woven thread by thread by the diary itself,
on this PC. Jumps slide as in Terminal.

**Sound.** At the first start, Alive gives typing its sound and Still leaves it silent; Settings → Sound has it from then
on. Nothing is heard before you press a key or click. Typing is one switch and one volume for every look: each key
is heard as it goes down and as it comes up, at half that when you only move about or give vim a command, and a key you
hold is heard once. Going to another day has its sound too, a switch in Terminal and a leaf turned over in the others.
Each look begins with what suits it and keeps what you choose in it: Spring is an old IBM with buckling springs, Thock a
deep, padded keyboard, Hush a soft one for the evening, Flat a laptop's, Felt dark and muffled, Wood a small wooden piece
set down on a board, and Pen a nib on paper. The room is apart from it, with a switch and a volume of its own: in Terminal
the quiet fan of the set, in Loom the rain, while it rains there. The keyboards, the fan and the rain are recordings,
listed with their authors and licences in `static/sounds/CREDITS.md`, and nothing of them loads while it is off.

Gentle motion (Settings → Look, one switch for every style) goes with Alive at the first start. While it is on, the date answers when
you come to another day, by `{` and `}`, `[d` and `]d`, the dates, a link, or `j` and `k` over a card's edge: in Terminal
the bar of light passes over it letter by letter, in Modern a short line slides under it, in Loom the thread comes in
again and weaves its figure, and in Almanac a star runs along its rule. It happens only at the date, never in the words,
and only once the date is in sight (going up with `k`, when you have read up to it); never for the wheel or a held key,
and when you pass several days quickly only the one you stop at has it. Writing, a click or the wheel ends it at once.

Three styles are also a little alive at rest while it is on. In Terminal, letters you write glow and cool, the cursor
leaves a short warm trace, a day you come to is brighter for a moment, and now and then a faint flaw crosses the glass.
In Almanac the sky has depth: its stars stand at three distances, drift very slowly and breathe, the nearer ones pass
faster as you scroll, the constellations sway a little, a star that comes near a word goes out, and in the dark a
shooting star now and then crosses where there are no words. In Upland the land below the words lives: the trees and
grass sway in a wind that crosses the picture, mist drifts between the ridges, smoke rises from the hut and its lamp
breathes, the sea glints on the Coast, the fall comes down in the Valley, and now and then birds cross the sky (dark at
night; the birds by the dates keep their colour). Modern and Loom rest.

All of it goes quiet while you write and stops while the window is hidden. While another window is in use, Terminal
stops and Almanac and Upland hold still. With reduced motion set in the system it stays off and says so. Off, nothing of
it runs at all.

What stands beside each date is yours to choose, in every style (Settings → Look → By the date): one thing or several
together, each turned on or off by itself, and each style keeps its own. Where a date's line has no room for all of them,
some step aside until the window is wider; Upland first writes the date shorter, Tue 29 Dec. The moon is the moon as it stood that day, drawn the style's way: a disc of light in Modern and Upland, a
moon of a few lit pixels in the Terminal's frame, woven in Loom. Day is the day of the year, Day 60 of 366 on a
leap day. Words is how many words you wrote that day, all its entries together, counted as the footer counts them: 142
words. The Terminal can also show a day's Size, the way a directory listing shows a file's: 842, 1.2K, 14K. A day with
nothing written shows neither, and neither ever ticks while you write: the number changes when you stop, on leaving
insert mode or the card, or after a pause of a few seconds. Almanac can also show the sun at noon over its horizon, low in December and high in June. Almanac keeps its
moon, Upland its birds and Loom its rings until you turn them off, and Modern and Terminal show nothing until you turn
something on. With all of them off it is the plain date. Whatever you choose, the words of a day stay where they are, and all of it is worked
out on this PC, from the date and from what you wrote.

In Terminal you also choose, beside that switch, what kind of old screen it is; picking one turns gentle motion on. Soft
is the quiet tube with a flaw now and then. Retro has fine rows and letters that glow a little. Shelter, which you get
unless you choose, is a set that has been on since 1957: static behind the words, a swell of light that rolls down it
twice a minute, a line that slips. Monitor is the screen beside a hospital bed: a sweep crosses it from left to right, and
a heart beats in the bar below. All of it lies behind your words, which keep their font, size and place, and it holds
still while you write or use another window.

The small ember at the bottom right shows whether the AI is awake. Click it to put the model to sleep at once (its
memory is freed, and it stays asleep until you wake it or open the diary again).

Everything saves by itself: 0.7 s after you stop typing, and at once when the diary loses focus, hides or closes.
Fonts are part of the diary, so it never loads anything from the web.

## Desktop app (Windows)

`desktop/` is a small [Tauri](https://tauri.app) app around the same page. It starts the diary server with its own
copy of Python, shows the diary in one window titled "Trazo", colours the title bar like the page (light or dark, or the style's own frame or sky),
opens outside links in your browser, and stops the server and the AI model when the window closes. Only one copy
runs at a time. Entries stay in `~/diary`; choices made in Settings are kept in `~/.trazo/prefs.json`.

Earlier versions: before a save takes words out of a day or out of Notes, or removes a day, what was there is kept as
plain markdown in `~/.trazo/earlier/<the diary's 12 signs>/<the day, or kept>/<date and time>.md`, never in the diary's
folder (a save that could not be written is there too, as `... not written.md`). To bring something back, open the
file and copy from it; they are thinned to everything of the last two days, then the newest of each day for 90 days.

Build (Windows with Visual Studio Build Tools and rustup; x64 or Arm64): `desktop\build.ps1` makes
`desktop\target\x86_64-pc-windows-msvc\release\trazo.exe`. Install it next to two folders:

    %LOCALAPPDATA%\Programs\Trazo\
      trazo.exe
      python\   the Windows embeddable Python 3.12 (python.org), with `..\app` added to its python312._pth
      app\      server.py, ai_engine.py, catalog.json, static\

The app writes `%LOCALAPPDATA%\trazo\server.log` and `app.log` (start-up timings). Folders of the
app's earlier names (`~/.candlewick`, `~/.quiet-diary`, and the ones in `%LOCALAPPDATA%`) move to the new one on the
first start, unless the earlier app is still open.

### The installer

`.github/workflows/installer.yml` makes `Trazo-<version>-setup.exe` on GitHub, then installs it on a new machine, opens it,
updates it, removes it and checks that the diary is still there. Run it by hand from the Actions page and the installer is
kept with the run. For a new version, put the number in `desktop/tauri.conf.json`, `desktop/Cargo.toml` and
`package.json`, then push a tag with the same number (`v0.1.0`): the installer also goes into a draft release, to be
published by hand. On your own computer it is `desktop\pack.ps1`, after `npm ci`, `npm run build` and
`desktop\build.ps1`, with [Inno Setup 6](https://jrsoftware.org/isinfo.php).

It installs for one person and asks for no administrator rights. Neither an update nor an uninstall touches `~/diary` or
`~/.trazo`. The installer is not signed yet, so Windows warns about it the first time ("More info", then "Run anyway").

## Keys

Standard typing by default; with Settings → Keys → Vim, full vim inside each day, or → Emacs for emacs movement and
editing (`Ctrl+A/E/F/B/N/P/K/Y`). Either way:

| Key | Does |
|---|---|
| `Ctrl+?` (vim: `g?`) | open the question that waits, or ask for one now (also `/ask`) |
| `Ctrl+Y` / `Ctrl+E` | keep / let go of the AI's question while its bubble is open (otherwise they do what they always do) |
| `Ctrl+,` | open Settings (text, keys, model, idle time, look) |
| `/` at a line start | the menu of pieces (headings, lists, feelings, memories, photos, tables…) |
| `Ctrl+B`, `Ctrl+I`, `Ctrl+Shift+X` | bold, italic, struck: the selected words or the word under the cursor, and the same key takes it off again. On empty space, or at the end of the words, it changes how the next letters look, and moving away forgets it. Vim: in insert and visual mode (`.` and `gv` work; in normal mode `Ctrl+B` and `Ctrl+I` stay vim's). Emacs: `M-o b`, `M-o i` and `Ctrl+Shift+X` |
| `Ctrl+Shift+L` | change the list under the cursor: bullets, numbers, letters or tasks |
| `Ctrl+.` | the ⋯ menu of the block under the caret (a table or a photo), or the words and address of the link there; vim: `g.` too |
| `Ctrl+Enter` | open the link or the tag under the caret; vim: `gx` |
| `Ctrl+K` | open or close your notes (with Emacs keys `Ctrl+K` stays kill-line: click "Notes" at the foot instead) |
| `Ctrl+H` / `Ctrl+L` | go to the notes / back to the day; in a note, `Ctrl+H` goes back to all of them. With Emacs keys both stay Emacs's |
| on all notes | `Enter` open, `o` new, `r` or `F2` rename, `dd` or `Delete` delete, `u` undo, `J` / `K` or `Alt+↓` / `Alt+↑` move |
| `↑` on a note's first line | its name; `Enter` there goes back to all notes, `↓` to the text (vim: `k` and `j`) |
| `Esc` in the notes | from a note back to all of them (in vim: from normal mode), and from there back to the day |
| `/keep` at a line start | keep the line in one of your notes (on an empty line, the line above) |
| `Ctrl+G` (vim: `gt` too) | the timeline: the whole diary up the right side, to go to any day (see above). Not with Emacs keys, where `Ctrl+G` stays "quit": click "Days" instead |

With vim on, also:

| Key | Does |
|---|---|
| `{` / `}` | start of the previous / next card, from anywhere in a card (a table too); `3}` goes three cards on. After an operator (`d}`) and in visual mode they stay paragraph motions inside the card |
| `Ctrl+V` | select a block: the same columns on several lines. `d` `x` `c` `s` `y` `r` `~` `u` `U` `>` `<`, `I` and `A` to write on every line at once, `p` to put a copied block in; `$` takes every line to its end. Tables, photos and pauses inside it are left alone |
| `[d` / `]d` | previous / next day |
| `]D` | jump to today |
| `gt` | the timeline, to go to any day |
| `:settings`, `:ai` | open Settings |
| `:ai off` | turn the AI off |
| `:font`, `:font newsreader`, `:font mono` | next font, or the one whose name starts so |
| `:font Georgia`, `:font own` | any font on this PC by its name; back to the last one picked so |
| `:weight 450`, `:size 20` | set the text weight or size (no number: show it) |
| `:w` | save now (it also saves by itself) |
| `:entry` | start another entry today, in a card of its own |
| `Ctrl+Shift+K` | keep the line, or the selected words, in one of your notes |
| `{` / `}` in a note | the previous / next note; `gO` goes back to all of them |
| `gx` in the notes | on a kept line, go back to the day it came from |

## The AI

One question a day may come on its own: once you have finished a thought (an empty line under it, a finished sentence, or
vim's normal mode) and been still for about 15 seconds. It waits as a small `?` at the card's edge and opens when you
click it or press `Ctrl+?` (vim: `g?`). If you keep it and answer it, one more may follow up on your answer, and then
it is quiet for the day; a question you ignore counts too. `/ask` (or `Ctrl+?` when none is waiting) asks for one at
any time, outside that limit.
In your first week, and whenever the model is asleep, loading or failing, the questions are hand-written starters
instead; they look the same and say so with a quiet "a starter question" on their key line. On an empty day a starter
waits as a `?` about 1.5 s after the diary opens, and counts only if you open it.
It searches your past entries (plain BM25 keyword search, no embeddings) for similar moments; a quote is shown only
if it appears word for word in that day's file, and only when the question asks how a similar day passed. Days
marked `> [!private]` are skipped. The bubble floats over the page and moves no text: typing
or moving on folds it to a small `?` at the card's edge, and a click on that opens it again. On entries
that sound like a crisis it asks nothing and, whatever the day's count, shows where to find help: the local crisis line and emergency number
for Spain, the UK, Ireland and the US (picked from your time zone), and findahelpline.com everywhere else.

Each question has one job, and never the same one twice running, even from one day to the next: make sense of it, or see
it from a distance (or, when a similar past day exists, how that one passed). If you ask for more, it may help name the
feeling (never once you wrote a `> [!feel]` line), then turn outward to the people and things around you. If you have written about the same thing on three of the last 21 days, it stops asking
what it means and asks something concrete instead. Now and then, when you ask for another (about one
time in seven, once a day at most), it asks about a part of life you haven't mentioned for a week. Those parts are people close to you, body, sleep and
food, and things you enjoyed. You can replace them with `DIARY_DIR/topics.txt`, one per line:
`your climbing: climb, climbing, wall`.

### Why the AI asks what it asks

- Writing helps most when it builds understanding, not when it only vents. Health gains followed a rise in cause
  and insight words over the days people wrote
  ([Pennebaker 1993](https://www.sciencedirect.com/science/article/pii/0005796793901054)), while dwelling on anger
  increased it ([Bushman 2002](https://journals.sagepub.com/doi/10.1177/0146167202289002)).
- The effects are small. Short, self-directed writing showed no lasting effect on depressive symptoms, but more
  sessions and more specific topics did better
  ([Reinhold et al. 2018](https://onlinelibrary.wiley.com/doi/full/10.1111/cpsp.12224)). This is a diary, not a
  treatment.
- Naming a feeling calms the brain's alarm response
  ([Lieberman et al. 2007](https://pubmed.ncbi.nlm.nih.gov/17576282/)). Concrete "what/how" thinking beats abstract
  "why" in depression ([Watkins & Moulds 2005](https://psycnet.apa.org/record/2005-11380-007)); "why" is safer from
  an observer's distance ([Ayduk & Kross 2010](https://pmc.ncbi.nlm.nih.gov/articles/PMC2881638/)).
- Remembering that a feeling passes lowers distress
  ([Bruehlman-Senecal & Ayduk 2015](https://psycnet.apa.org/record/2015-02331-009)). But people stuck searching
  for meaning did worse after expressive writing
  ([Sbarra et al. 2013](https://journals.sagepub.com/doi/10.1177/2167702612469801)), hence the circling rule.
- Gratitude-style exercises help a little, and less against real comparison groups
  ([Cregg & Cheavens 2021](https://link.springer.com/article/10.1007/s10902-020-00236-6)), hence nudges are rare.
- People who used an emotional chatbot more felt lonelier and more dependent
  ([MIT Media Lab 2025](https://www.media.mit.edu/publications/how-ai-and-human-behaviors-shape-psychosocial-effects-of-chatbot-use-a-longitudinal-controlled-study/)),
  and the [APA](https://www.apa.org/topics/artificial-intelligence-machine-learning/health-advisory-ai-chatbots-wellness-apps-mental-health.pdf)
  warns about agreeable, validating AI. So the AI asks few questions, never praises or agrees, and points to the
  people in your life rather than to itself.

Tests for these rules: `python3 -m unittest discover tests`.
