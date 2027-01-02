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
- The model uses no xG (Understat has been down since 2026-11-01). football-data has had xG in its files since the season 2026/27, for all 17 leagues; it is kept with the results and shown in the match statistics. Measured 2027-01-02, walk-forward with a fit a week (log loss gained a match against no xG): half goals, half xG +0.0019 in the five biggest leagues over eight seasons (13 955 matches, seven seasons of eight better); this season with football-data's xG +0.0011 in all 17 leagues, not certain, and nothing in the English ones (-0.0010). Pure xG is no better than goals.
- **The odds are far better than the model**: 14 549 matches in 17 leagues over three seasons, +0.0193 with the average odds a few days ahead (margin taken out as in `fromOdds`), ten times what xG gives, and every share of the model mixed in makes them worse. Svenska Spel's own odds in the 369 saved matches: +0.004 ± 0.017, too few to tell. Since 1.1.7 the systems are therefore built on Svenska Spel's odds (`price` in `core/app.ts`; `startOdds` until there are others), and the model only prices a match without odds. Names are asked about only for such a match.
- Replayed 2027-01-02: 191 old rounds since August 2024 (Svenska Spel's old draws give folket, `startOdds` and dividends), all seven systems built on the model and on the opening odds. With the odds the chance of 13 right (by the closing odds) is higher in every system: m7h +37 %, P +41-51 %, U +6-16 %. The expected 13-payout per krona: P +7-13 %, m7h +5 %, U -5 %. Real money is still lost on average either way.
- **The model runs on in the background, for comparison** (the user's wish, 2027-01-02: not shown, looked at for instance when the season ends). What it says is saved as `own` on every match; a match whose team it lacks has null and is taken from the odds. `test/jamfor.ts` builds the seven systems on both from the saved rounds and scores them: same signs, same last update, same engine. So never drop `own`, and keep folket, odds, pool and dividends in the rounds. It needs no upkeep: it is trained from nothing each time. First run, 31 rounds to 2026-12-29: won 35 694 kr on the odds and 23 031 on the model, of about 106 400 staked each; nobody had 13 right, far too few rounds to judge by. Judge by the log loss it prints first.
- **ESPN's open feed** (`core/espn.ts`, the match statistics) shuts an address out for a while after many questions (403, 2027-01-02, after about 1 500 in a few minutes). The app asks at most four at a time, keeps the answers, and rests half an hour after a no. Run `test/stats.ts` on a folder whose `resultat/espn.json` is kept, one part at a time. Wait out a 403; never go round it. Without ESPN the page falls back on football-data's own shots, corners, fouls and cards (`counted`); cup ties, goalscorers, minutes, possession and deducted points are then missing. Other open sources were tried 2027-01-02 and cover too little (OpenLigaDB Germany only, TheSportsDB one match a team, openfootball months behind); API-Football would need an account from every user.
- **A moved guard changes nothing else** (the user's wish, 2027-01-02): in a system opened whole in the editor, a new guard takes the place of the one made a spike (`src/move.ts`: group or M, same condition), and "Före → nu" compares with the system as it was opened. Never optimise or regroup there unasked.
- Systems are rebuilt only when the user presses Uppdatera, never on opening. A played or own system is never touched.
- The row file is made on the computer: Svenska Spel's upload does not work on a phone.

## Layout

| Folder | What |
|---|---|
| `engine/` | Pure calculation: Dixon-Coles, payout, m7h, U and P systems, the editor's optimisers, scoring. `jobs.ts` = what a worker runs |
| `core/` | The app without a screen: feeds, results, rounds as one JSON file each (`store.ts`), `matchstats.ts` + `espn.ts` = the statistics behind a match, `api.ts` answers the same `/api/…` routes as the old server, `merge.ts` + `sync.ts` join two devices, `sealed.ts` seals what is said between them |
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
node dist-test/stats.mjs <folder with resultat/> [1/20]     # the match statistics, league by league, against ESPN: gently, see above
node dist-test/stats-utan.mjs <folder with resultat/>      # the same without ESPN
node dist-test/jamfor.mjs <data folder> [from date]        # odds against model on the scored rounds, only reads; a few minutes
npm run desktop [-- test|publik]                           # the program; test = installer in versioner/dator/ (raises the version)
npm run phone                                              # the APK, in versioner/telefon/
npx tsx scripts/trial.ts <rounds> <pictures> <steps.mjs>   # the built program, unseen, on a copy
npx electron scripts/trial-phone.cjs <pictures> <steps.cjs>
```

An installed test program finds a new version in `versioner/dator/` within a minute; a connected phone gets the new app through the computer.

## The user's own program and releases

- The user's computer always runs the local channel (`npm run desktop -- test`), never the public installer. Every finished change is built straight to it, and the program updates itself; the user is never asked to install anything.
- A release happens only when the user says so ("släpp"): commit, push, and `npm run desktop -- publik` with the version number the user has already tested, so that the public version is the one on the user's computer.
