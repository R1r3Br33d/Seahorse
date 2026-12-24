---
name: run-seahorse
description: Run, start, drive, screenshot or check the Seahorse web app (launcher, chat, image generator, settings). Use whenever asked to run Seahorse, try a change in the real app, look at its web design on desktop or phone width, or test a chat or /command, even without a model or API key.
---

# Run Seahorse

Seahorse is a Python server (`seahorse_app.py`) that serves a web page on
127.0.0.1. Drive it with `driver.cjs`, which starts the server, opens the page
in headless Chromium, runs your commands and shuts everything down.
Paths are relative to the repository root.

## Prerequisites

Python 3 and Node with Playwright and Chromium. All were already present in a
Claude Code cloud container (Python 3.13); nothing was installed and there is no
build step. There are no Swift or Xcode files in this repository.

## Run (agent path)

```bash
timeout 200 node .claude/skills/run-seahorse/driver.cjs <<'EOF'
ss launcher
tab chat
send Hello Captain
send /calc 1250*(1+0.045/12)**60
ss chat
tab images
ss images
tab settings
click text=Models & limits
ss settings
size 390 844
tab chat
overflow
ss phone
EOF
```

It exits 0 and ends with `OK: no page errors`, or exits 1 and lists what broke.
Screenshots go to `$SHOTS` (default: `seahorse-shots` in the system temp
folder), and each path is printed. Open them and look. Set `SCALE=2` for sharp
screenshots that a person will see.

| Command | Does |
|---|---|
| `tab launcher\|chat\|images\|settings` | switch screen |
| `send <text or /command>` | send from the chat box, wait, print the reply |
| `click <selector>` | click (any Playwright selector) |
| `fill <css-without-spaces> <text>` | type into a field without sending |
| `text <selector>` | print an element's text |
| `eval <js>` | print the value of an expression in the page |
| `size <w> <h>` | change the window size |
| `overflow` | say whether the page scrolls sideways |
| `ss <name>` | screenshot |

## Direct invocation

For a change inside one module, skip the server:

```bash
HOME=$(mktemp -d) PYTHONDONTWRITEBYTECODE=1 python3 -c 'from skills import calculate, format_results; from units import convert; print(format_results(calculate(["1250*(1+0.045/12)**60"]))); print(convert(3, "furlongs", "m"))'
```

## Run (human path)

The README's `python3 seahorse_app.py` opens an app window and needs a real
model or API key. It was not run here: there is no display.

## Test

The repository has no test suite. Syntax checks:

```bash
python3 -c 'import ast,pathlib; f=list(pathlib.Path(".").glob("*.py")); [ast.parse(p.read_text(), str(p)) for p in f]; print(len(f), "Python files parse")'
for f in app/*.js; do node --check $f && echo "ok $f"; done
```

## Gotchas

- **The model is a stand-in.** Every chat reply is the same fixed line, so this
  checks the app and the page, not answer quality. Requests for JSON get `{}`,
  so memory filing and reflection are not really exercised.
- **Data lives in `~/.seahorse`.** The driver gives the server a temporary
  `HOME` and deletes it afterwards. Set a temporary `HOME` yourself if you start
  the server by hand, or you will write to real memories.
- **The driver never calls Claude.** It passes `--local` and removes
  `ANTHROPIC_API_KEY`, so a run can't spend API credit.
- **`/api/...` returns 403 to plain `curl`.** It needs the `X-Seahorse-Token`
  header, whose per-run value is in a `<meta>` tag of the page.
- **Commands don't disable the Send button**, so the driver waits on the page's
  `busy` variable instead.
- **At 860px wide or less the agent list is hidden** (`app/style.css`), so
  agent buttons can't be clicked at phone width.
