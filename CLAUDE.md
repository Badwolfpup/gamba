# Gamba, the app

Stryktipset / Europatipset systems as a Windows program (Electron + Velopack) and an Android app (Capacitor), one TypeScript code base. The rules of the systems are in `src/Rules.tsx`, as the user reads them, and in the comments of `engine/`. The engine is checked against answers from an earlier Python version, which lie in `referens/facit` (ignored by git, only on the user's computer; the Python code they came from is in `referens/python`, for reading, not for running).

## Working agreements

- The presentation is in two languages, `README.md` (English, shown first) and `README.sv.md`: a change goes into both.
- The user writes Swedish; reply in Swedish. The interface is Swedish; code, comments and commits are English.
- **The repository is public** (github.com/Badwolfpup/gamba). Commit, push and release only when the user says so ("släpp" = a release).
- **The signing key** `~/.gamba-nyckel` is made once, never regenerated, never in a repo. Without it no phone accepts an update.
- `appId` `app.badwolfpup.gamba` and the Velopack `packId` `Gamba` never change.
- Never place bets or automate a betting site: only public read APIs, and a block is not worked around.
- No results, rounds or personal data in the repo or in the packages: each app fetches the results itself. The rounds in `docs/bilder/` are made up.
- **Team names**: `lagnamn.json` (Svenska Spel's spelling -> the model's) is built into the app and also read from the main branch on GitHub every six hours, so a pushed correction reaches every installed app (1.1.0 and later) without a release. Never move or rename the file. The value must be the spelling the results use after `resultName`. The app never picks a team by itself: a wrong team gives wrong chances without a sign of it.
- No xG (Understat has been down since 2026-11-01).
- Systems are rebuilt only when the user presses Uppdatera, never on opening. A played or own system is never touched.
- The row file is made on the computer: Svenska Spel's upload does not work on a phone.

## Layout

| Folder | What |
|---|---|
| `engine/` | Pure calculation: Dixon-Coles, payout, m7h, U and P systems, the editor's optimisers, scoring. `jobs.ts` = what a worker runs |
| `core/` | The app without a screen: feeds, results, rounds as one JSON file each (`store.ts`), `api.ts` answers the same `/api/…` routes as the old server, `merge.ts` + `sync.ts` join two devices, `sealed.ts` seals what is said between them |
| `src/` | The page, shared by both devices. `device.ts` = what it asks of the machine. Phone width = 720 px, in `useNarrow` and `index.css` |
| `desktop/` | Electron: `start.ts` (folder, versions, copy before a new version), `main.ts` (window, `gamba://app/`), `phones.ts` (the port phones sync through, 8275), `updates.ts` |
| `phone/` | The phone's start (`main.tsx` answers `/api/` inside the page), `link.ts` (finds the computer), `android/` |
| `test/`, `scripts/` | Checks and builds |

Rounds lie in `Documents\Gamba` on the computer (`import.json` there is merged in at start), in the app's own folder on the phone.

## Commands

```bash
npm run typecheck
node test/build.mjs                                        # bundles the checks into dist-test/
node dist-test/reference.mjs referens/facit 1/7   # the engine against Python, part 1 of 7: run the parts side by side
node dist-test/flow.mjs <empty folder> [europatipset]      # a whole round on the open draw
node dist-test/sync.mjs <folder with rounds> <empty folder>
npm run desktop [-- test|publik]                           # the program; test = installer in versioner/dator/ (raises the version)
npm run phone                                              # the APK, in versioner/telefon/
npx tsx scripts/trial.ts <rounds> <pictures> <steps.mjs>   # the built program, unseen, on a copy
npx electron scripts/trial-phone.cjs <pictures> <steps.cjs>
```

An installed test program finds a new version in `versioner/dator/` within a minute; a connected phone gets the new app through the computer.
