# Rules for every agent session

You are working on Memlet, a Windows desktop journal for tabletop RPG campaigns (Tauri 2 + React/TypeScript, thin Rust).
Read first: `docs/srs/00-INDEX.md`.

## Do
- Start commit messages with the IDs and prefixes depending on the task, e.g. `feat(CAMP-05): refuse folders that are not campaigns` or `fix(CAMP-05): whatever was fixed`.
- Write failing tests first, then the smallest code that passes. Strict TDD developement.
- Whenever plan mode is used, explain it using the law of triviality. Explanation must be trivial to understand so decisionmaking gets thought put into it. 
- Run `npm run check` before saying you are done. It must be green.
- Update the trace row, `docs/srs/04-ipc-commands.md` and `docs/dependencies.md` when you change what they describe.

## Never
- Never touch the user's real campaign folders.
- Never read or write disk, SQLite or network from the webview. UI calls Rust only through `src/api/`.
- Never use colour literals, `any`, `setInterval`, `console.log`, TODO or stub code in committed code.
- Never add comments other than traceability comments. Good: `DATA-01`. Bad: `DATA-01: Assumption was made that blah blah blah.` Or explaining what the code does or how it should behave. This leads to Agentic Drift.
- Never add a dependency, command or file outside your plan without stopping to ask.
- Never fix "something nearby". Write it down as a separate item.
- Co-author a commit, in the case anything has been commited. 

## Stop and ask when
Sources disagree; the requirement is ambiguous; you need something outside the plan.

## Commands
`npm install` · `npm run tauri dev` · `npm run check` · `npm run tauri build`
