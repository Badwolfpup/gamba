# Gamba

**English** · [Svenska](README.sv.md)

Works out Sweden's football pools, Stryktipset and Europatipset: how likely each match outcome is, which systems can be
built from that, and what they are expected to pay. A Windows program and an Android app that keep each other up to date.

It only works with these two games, which are run by Svenska Spel, Sweden's state-owned betting company. The app is in
Swedish and mainly of use to people who play in Sweden.

**[Download for Windows](https://github.com/Badwolfpup/gamba/releases/latest/download/Gamba-win-Setup.exe)** ·
**[Download for Android](https://github.com/Badwolfpup/gamba/releases/latest/download/Gamba.apk)**

![An open round: the systems on the left, the chosen system's matches and signs on the right](docs/bilder/vecka.webp)

The rounds in the pictures are made up.

## The game, in short

A round has 13 matches, and you guess home win (1), draw (X) or away win (2) in each. A row is one guess for all 13, and
costs 1 krona. A *system* is a set of rows that covers more than one outcome in some of the matches. Everyone who gets all
13 right shares the same prize, so a good row is not only likely: it is also one that few others have picked.

## What it does

- **Works out the chances.** Svenska Spel's odds, with the bookmaker's margin removed, give every match its chances for 1, X and 2.
- **Builds systems.** Seven for each round, from 128 to about 1,000 rows. They weigh the chance of 13 right against what the
  row is expected to pay.
- **Lets you build your own.** Set what you are sure about and let the app optimise the rest, with groups, conditions, a
  guarantee and a lowest payout.
- **Shows what lies behind each match.** League table, form, recent matches and earlier meetings, home and away, with goals, red
  cards and statistics for every match.
- **Follows the round.** Live scores, what each system still has left, and what it would pay if everything ended now.
- **Checks the result and keeps statistics**, so you can see how close the systems really come.

The app never places a bet. It makes a file with the rows, which you upload to Svenska Spel yourself if you want to play.

| Building a system | A round being played |
|---|---|
| ![The editor for a system of your own](docs/bilder/editor.webp) | ![Two systems side by side while the matches are played](docs/bilder/live.webp) |

![On the phone: the round, one system and the editor](docs/bilder/telefon.webp)

## Installing it

**Windows:** run the installer. The program isn't signed, so Windows may warn you the first time: choose *More info*, then
*Run anyway*. It updates itself.

**Android 8 or later:** open the file on the phone. The app isn't in Google Play, so Android asks whether your browser may
install apps. The app tells you when there is a new version.

The first time, the app fetches the results behind the match statistics and its own model. To pair the phone with the computer, *Inställningar*
(Settings) on the computer shows a code for the phone to scan. They sync over the home network, encrypted, with no account
and no server.

## What it can't handle

Most rounds work straight away. If a match has no odds yet, the app's own model works it out. If Svenska Spel spells a team in a
way the results don't, the app then asks which team it is, with the closest names first, and remembers the answer.

The systems haven't been tested on rounds with many cup ties or internationals, so the app advises against those.
And if Svenska Spel or football-data.co.uk rebuild their pages, a new version of the app may be needed.

## Where the data comes from

- **Match results:** [football-data.co.uk](https://www.football-data.co.uk/). This season and the three before it.
- **Rounds, the public's picks, odds, live scores and payouts:** Svenska Spel's open game pages.
- **Cup ties, goals, cards and match statistics:** ESPN's open pages.
- **Corrected team names:** [`lagnamn.json`](lagnamn.json) here, so that a name put right reaches every app.

Every installation fetches the data itself, straight from there. No results or rounds are stored here or in the installers.
Gamba is an independent hobby project with no connection to Svenska Spel, football-data.co.uk or ESPN. If you represent either of
them and have concerns, open an issue here and I will correct or remove it.

## How it works

**The chances** come from Svenska Spel's odds with the bookmaker's margin removed. Replaying 191 old rounds, that gave all seven
systems a better chance of 13 right than the app's own model did.

**The model** steps in for a match without odds. It is a Dixon-Coles model: each team's strength in attack and defence is
estimated from the results of 17 leagues, with the most weight on the latest, and the home advantage is estimated per league. It
is trained inside the app, on the phone too, every time a round is created or updated, and what it says is saved with the round,
so that odds and model can be compared afterwards.

**The payout** is estimated from the public's picks and the expected turnover: how many others are likely to have the same row?

**The systems** are found with a greedy search followed by simulated annealing, under rules for the number of rows, the
guarantee and the lowest payout.

These are estimates, not a way to earn money. Of every krona staked, 65 öre goes back to the players, and 13 right is rare
even with a large system.

## How it is built

One code base in TypeScript for both apps.

| Folder | What is in it |
|---|---|
| `engine/` | Pure calculation: the model, the payout, the systems, the optimiser and the scoring |
| `core/` | The app without a screen: fetching, storing and syncing |
| `src/` | The interface in React, the same for computer and phone |
| `desktop/` | The Windows program: Electron, updated with Velopack |
| `phone/` | The Android app: Capacitor, with the calculations inside the app |
| `test/`, `scripts/` | Checks and builds |

```bash
npm install
npm run typecheck
npm run desktop      # the program, in dist-desktop/
```

The Android app is built with `npm run phone` and needs the Android SDK, JDK 21 and a signing key of your own.

### Built with AI

I decided what the app should do, tried it on real rounds and steered how it turned out. The code is written by
[Claude Code](https://claude.com/claude-code). The instructions it works from are in `CLAUDE.md`.

## Play responsibly

The age limit is 18. If gambling feels like a problem, there is help in Sweden at [stodlinjen.se](https://www.stodlinjen.se/).

## Licence

[MIT](LICENSE). The typefaces Inter and Space Grotesk are under the SIL Open Font License.
