# Memlet

A Windows desktop journal for tabletop RPG campaigns.

> **Status:** v1 is out! Work on v2 is already underway :D

## Check it out
https://github.com/user-attachments/assets/d768f10a-a82c-4f09-8b5f-b3a9b26fcf12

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
