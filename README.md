# Quiet diary

A very small diary: one page that scrolls through your days, full vim keys, a few markdown-style pieces, and a
local AI that only ever asks a question when you pause. It never writes for you.

## Run

```sh
npm install && npm run build     # bundles the editor into static/app.js
python3 server.py                # http://127.0.0.1:7450
```

Settings (environment variables): `DIARY_DIR` (default `~/diary`), `PORT` (7450), `HOST` (127.0.0.1),
`LLM_URL` (an OpenAI-compatible `/v1/chat/completions`, default `http://127.0.0.1:8091/v1/chat/completions`),
`LLM_MODEL` (default `qwen3.8-27b`). Any local server works, such as `llama-server` or Ollama with a small model.

## Writing

Each day is a markdown file, `DIARY_DIR/YYYY/YYYY-MM-DD.md`. The pieces:

| Type | Shows |
|---|---|
| `## A title` | a heading inside the day |
| `> [!feel] tense, proud` | a soft "Feeling" band |
| `> [!memory] 2026-11-03` | a link to that day |
| `---` | a pause, a breath of space |
| `~ in Lisbon, on the train` | a short note under the date |
| `> [!private]` | the AI never reads or quotes this day |
| `> [!q] …` | a question you kept from the AI, shown in its own colour |

Known dates go in `DIARY_DIR/dates.txt`, one per line: `12-03 your birthday` (every year) or
`2026-12-24 Christmas Eve in Madrid` (once). They show on the date line, or between cards on days with no entry.

## Keys

Full vim inside each day, plus:

| Key | Does |
|---|---|
| `Ctrl-y` / `Ctrl-e` | keep / let go of the AI's question |
| `[d` / `]d` | previous / next day |
| `]D` | jump to today |
| `:ai`, `:ai on`, `:ai off` | AI questions on or off |
| `:font`, `:font literata`, `:font newsreader` | switch the writing font |
| `:w` | save now (it also saves by itself) |

## The AI

After a few seconds of stillness it may ask one short question under the line you are on. It searches your past
entries (plain BM25 keyword search, no embeddings) for similar moments and may quote one; a quote is shown only if
it appears word for word in that day's file. Days marked `> [!private]` are skipped. On entries that sound like a
crisis it asks nothing and shows where to find help.
