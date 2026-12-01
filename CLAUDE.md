# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Overview, layout, setup and troubleshooting: @README.md
How it works in depth (model/prompt findings, physics, rendering, metrics): `blog/how-it-works.md`

## Ground rules

- This is a deliberately wasteful joke app: every physics step is an LLM call instead of `x += vx`. Do not "fix" the inefficiency or the LLM's arithmetic errors; scattering is the point.
- UI text, code comments, docs and blog are in Japanese. LLM prompts are in English.
- `js/app.js` must stay a classic `<script>` (no ES modules) so that double-clicking `index.html` (`file://`) keeps working. No bundler, build step or tests; run `node --check js/app.js` after JS edits.

## Before changing the prompt or physics

- **Prompt**: small models copy a number that appears in the prompt instead of computing. That is why `promptAxis` is a bare English expression with no other numbers. Adding numbers (ranges, examples, noise) to raise the error rate was rejected by the user as "prompt injection, not inference".
- **Velocity feeds back from the observed move**, so a model that echoes the position makes particles slow down and stop.
