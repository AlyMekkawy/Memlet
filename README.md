# Memlet

A Windows desktop journal for tabletop RPG campaigns. Everything is stored as plain files in one folder per campaign.

> **Status:** everything planned for version 1 is built. There is no public release yet, so you build it yourself.

## Roadmap

| Milestone | Scope | State |
|---|---|---|
| M0 | Compiles, installs and launches | Done |
| M1 | Campaigns: open, create, lock, recents, reconcile, safe writes | Done |
| M2 | Write path: editor, autosave, sessions and reflections | Done |
| M3 | Entities and `[[references]]`, safe key rename | Done |
| M4 | Workspace: focus mode, side panes, pop-outs, shortcuts | Done |
| M5 | Portraits and maps | Done |
| M6 | Search, import, recovery | Done |
| M7 | Hardening: big campaigns, upgrades from older versions, clear errors, offline, installer | Done |

Later: more themes, audio transcription of sessions (v2), shared Google notes (v3).

## Tech stack

| Layer | Choice |
|---|---|
| Shell | [Tauri 2](https://tauri.app) on the system WebView2 |
| Core | Rust: all disk, SQLite and OS access |
| UI | React (strict)TypeScript + Vite |
| Storage | SQLite (bundled, with FTS5) + Markdown files |
| Tests | `cargo test`, Vitest  |


## Compiling

### Prerequisites (Windows)

- [Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/), with "Desktop development with C++"
- [Rust](https://rustup.rs) via rustup, MSVC toolchain
- [Node.js](https://nodejs.org) (developed on 26)
- WebView2 runtime

### Run it

```sh
npm install
npm run tauri dev
```

The first Rust build takes a few minutes.

### Commands

| Command | What it does |
|---|---|
| `npm run tauri dev` | Run the app with hot reload |
| `npm run check` | Everything that must pass before a commit: ESLint, `tsc`, Vitest, tool tests, drift check, `cargo fmt`, `clippy -D warnings`, `cargo test` |
| `npm run test` | Frontend tests only |
| `npm run lint` | ESLint and `tsc --noEmit` |
| `npm run tauri build` | Build the installer into `src-tauri/target/release/bundle/nsis/` |

## Project layout

```
src/                 React UI
  api/               the only place that calls Rust
  styles/            design tokens and the component stylesheet
src-tauri/           Rust core
  src/store/         SQLite access
  src/error.rs       error type shared with the UI
  tests/             integration tests on copies of example/Campaign
tools/
  check-drift.mjs    fails on unlisted dependencies, colour literals, any, console.log, setInterval, TODO
  csv-to-issues.mjs  turns the requirements trace into GitHub issues
AGENTS.md            rules for AI coding agents working in this repo
```