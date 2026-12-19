# Pebble

A small code editor for watching a coding agent work. Open a folder where Claude Code, Codex or any other agent is editing, and Pebble shows each line as it arrives, what the agent removed, and the step that did it. When you like the result, commit and push from the same window.

![Pebble while Claude Code edits rates.js: new lines on a lighter background, a "-3" mark where lines were removed, and the agent's steps on the right](docs/agent.png)

```
git clone https://github.com/small-mini-dev/pebble.git
cd pebble
npm install
npm start
```

You need Node.js and git. Pebble is built and tested on Windows 11. It should run on macOS and Linux too, but nobody has tried yet.

## Watching an agent

Open a folder with Ctrl+Shift+O. Pebble looks for the agent that last wrote to its log for that folder:

| Agent | Where Pebble reads it |
|---|---|
| Claude Code | `~/.claude/projects/<folder>/*.jsonl` |
| Codex | `~/.codex/sessions/**/rollout-*.jsonl` whose `cwd` is the folder |
| Anything else | No log needed. Every file change on disk becomes a step, and a turn ends after 6 seconds of quiet. |

Lines the agent writes in the current turn sit on a stronger, "wet" background and fade to the normal "changed" tone a few seconds after the turn ends. That tone marks everything added since your last commit. Removed lines leave a thin groove with a "−n" mark in the gutter; click it to see the old lines or put them back.

The panel on the right lists your prompt and every step ("Edit src/rates.js +7 −4", "Ran npm test", with the output when a command fails). Click a step, or drag the slider under the list, to see the file as it was after that step. Esc brings you back.

## Asking from Pebble

Type a prompt in the field at the bottom of the agent panel and press Ctrl+Enter. Pebble saves your open files and runs the agent's own CLI in the folder:

- Claude Code: `claude -p --permission-mode acceptEdits`, which lets it edit files but not run commands
- Codex: `codex exec -s workspace-write --skip-git-repo-check`

The agent has to be installed and signed in. If it stops without doing anything (signed out, or a model your account can't use), the reason stays in the panel.

## Syntax errors

JavaScript, Python and JSON are checked as you type, using Node's own parser, Python's `ast` module (if Python 3 is installed) and `JSON.parse`. A jagged line appears under the bad token, the message sits at the end of the line, and a button in the status bar jumps to it. Mistakes the agent writes get flagged the same way.

![Light theme with a syntax error: a jagged underline under the stray semicolon and the message "Unexpected token ';'"](docs/syntax.png)

## Git

Ctrl+Shift+G opens the changes panel: current branch, commits waiting to be pushed, changed files with line counts, and a message box. "Commit and push" runs `git add -A`, `git commit` and `git push` (with `-u` the first time a branch is pushed). If the folder has no remote, it only commits.

## Keys

| Keys | |
|---|---|
| Ctrl+N / Ctrl+O | new file / open file |
| Ctrl+Shift+O | open folder |
| Ctrl+S / Ctrl+Shift+S | save / save as |
| Ctrl+W | close tab |
| Ctrl+Enter | run the file (.js with Electron's Node, .py with Python) |
| Ctrl+J | show or hide output |
| Ctrl+Shift+I / Ctrl+Shift+G | agent panel / changes panel |
| Ctrl+Enter in the prompt field | send to the agent |
| Ctrl+Tab | next tab |
| Tab / Shift+Tab | indent / outdent |
| Esc | close a popup, leave a replayed step, leave the editor |

## How it's built

Plain Electron with no other runtime dependencies. The editor is a transparent textarea over a highlighted copy of the text, so typing, selection and undo are the browser's own. `lib/agents.js` tails the agent logs, `lib/git.js` calls the `git` command, `lib/ask.js` starts the agent CLIs, and `lib/syntax.js` runs the parsers. The design rules (colours, radii, why errors are not red) are in [DESIGN.md](DESIGN.md).

To work on the interface without Electron, `node preview-server.js` serves `src/` on port 5178 and replays a recorded agent turn at `http://localhost:5178/index.html#demo`.

## Tests

```
npx electron test/smoke.js
npx electron test/smoke-agent.js
npx electron test/smoke-ask.js none
```

The first runs a file. The second fakes an agent in a temporary git repo and commits its change. The third checks syntax errors in JS, JSON and Python; pass `claude` or `codex` instead of `none` to also send one real prompt to that agent.

## License

[MIT](LICENSE)
