# Pebble: design memory

Mood: quiet, smooth, exact. Dial: ENERGY 1 / RHYTHM 1 / MOTION 2.
Direction chosen by the agent (the owner said "decide yourself"): every surface is a smooth stone; no blur, no shadows.

## Tokens (src/style.css)
- Palette (dark / light): ground #121314 / #e9e7e3, sheet #1b1c1f / #f8f7f4, stone #26282c / #dcd9d3, ink #e8e6e3 / #1d1c1a, ink-2 #b9b4ab / #57534d, ink-3 #a3a09b / #5c5954.
- Agent marks (dark / light): wet #34363c / #dedbd4 (written in the agent's current turn), dry #24262a / #eeece7 (added since HEAD), groove #121314 / #e6e3de (removed lines, also inset fields).
- Accent rule: `--spark` #ff7a5c exists once on screen, on Run. Nothing else is coloured.
- Syntax: no hues. Keywords bold, function names semibold, strings ink-2, numbers ink-2 semibold, comments ink-3 italic.
- Type: UI Segoe UI Variable / system (native on the target OS); code Cascadia Code, then Consolas (ship with Windows 11).
- Radii: 6 small controls, 12 buttons/tabs/output, 18 the sheet. Spacing step 4 px. No shadows, no blur.
- Motion: 120 ms state changes, 200 ms movement; reduced-motion turns all of it off.

## Components
- Rail button: 44 px stone, icon only, aria-label + title; pressed = stone fill.
- Tab: selected tab is the sheet itself, joined by concave corners; unsaved = close mark becomes a solid dot.
- Run: the only coloured element; turns into Stop while running; disabled = stone.
- Output: a stone rising inside the sheet bottom; stderr is italic bold, not red.
- Toast: inverted ink pill-free rectangle (radius 12), 4 s, for file errors.
- Code marks: raised stone behind added lines (dry), wet stone for the current agent turn, drying over 6 s after the turn ends; the line the agent is writing has a hollow ink-3 outline (the "hand"). Gutter "+" on added lines.
- Groove: 4 px carved line where lines were removed, "−n" handle in the gutter opens a popover with the removed text and Restore.
- Side pane (320 px, radius 18 sheet): Agent (your prompt as a stone bubble, steps as rows "Verb target +a −d", failed step in bold italic, output in a groove block, pebble-thumb scrub slider) and Changes (branch, files with counts, message field, Commit and push). Below 760 px it floats over the editor.
- Syntax crack: a jagged ink line (mask, not a colour) under the bad token, at least 3 characters long; the message sits after the line end as an inverted ink chip (like the toast); the line number turns bold italic; the status bar gets a "Line n: message" button that jumps there. JS through `node --check`, Python through `ast.parse`, JSON through JSON.parse; checked 600 ms after typing stops.
- Ask: at the bottom of the Agent pane, "Ask" + agent select + groove field with a round ink pebble send button (Ctrl+Enter); while the agent runs the button becomes Stop. Why the agent stopped (signed out, model not available) stays in the log as a bold italic groove block.
- Replay: clicking a step or scrubbing shows the file as it was after that step, read-only; Esc or the newest step returns.

## Signature ledger
- Current-line pebble that rolls to the caret line (spring easing), doubling as the editor focus indicator.
- Active tab grown out of the sheet with concave joints.
- Cracked stone for syntax errors.
- Wet stone: the agent's fresh lines are wet and dry into raised stone; removed lines are carved grooves.

## Decisions
- 2026-12-19: owner approved the Pebble direction ("підходить").
- Rejected: VS Code-like flat tabs, glass panels, terminal green, colourful syntax theme.
- Icons are hand-drawn solid rounded glyphs (src/index.html sprite), not a line-icon library.
- References (search snippets only, pages not opened): VS Code "Modernizing the VS Code UI" (2026): pill tabs felt detached from the editor, so the active tab here merges into the sheet; Linear design refresh: separation by tone, not borders.
- 2026-12-19: owner approved the agent concept ("так, будуй") and asked for agents other than Claude. Claude Code and Codex logs are read; any other agent is shown through the files it changes ("Files" mode).
- 2026-12-19: owner asked to connect to the AI from Pebble and to highlight syntax errors. Prompts go to the installed CLI (claude -p with acceptEdits, codex exec in its workspace sandbox) on stdin; errors are not red, the one accent stays on Run.
