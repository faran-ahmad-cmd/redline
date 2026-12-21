# Redline

An iPhone app for car enthusiasts that records your drives with GPS and turns the raw location data into trustworthy stats: distance, moving time, average speed, and top speed.

Built with React Native, Expo, and TypeScript.



## Features

- **Background GPS recording**: tracks a drive at roughly one reading per second, including with the screen locked or the app in the background
- **Local-first storage**: every reading is saved to an on-device SQLite database, so nothing is lost if signal drops or iOS relaunches the app
- **GPS data cleaning**: filters out inaccurate and physically impossible readings before any stats are calculated (see below)
- **Drive stats**: distance, duration, moving time, average speed, and top speed for every session
- **Session history**: browse past drives and inspect the raw points behind each one

## How it works

```
iPhone GPS ──► background task ──► SQLite (raw points) ──► cleaning ──► stats ──► Sessions screen
```

1. **Recording** (`src/recorder.ts`): `expo-location` delivers location updates to a background task registered with `expo-task-manager`. Each batch is written to SQLite inside a single transaction. The active session ID is stored in the database rather than in memory, so recording survives iOS terminating and relaunching the app in the background.
2. **Cleaning** (`src/stats.ts`): raw points pass through three checks before they count toward any stat.
3. **Stats** (`src/stats.ts`): computed from the cleaned points only.

### Cleaning raw GPS data

Phone GPS is noisy: readings can be fuzzy near tall buildings, jump hundreds of meters in a second, or report a speed spike that never happened. A single bad point could otherwise become a fake top speed. Each point is checked against the last point that was kept:

| Check | Rejects a point when… | Threshold |
|---|---|---|
| Accuracy | the phone reports the reading may be far off | > 30 m |
| Position | reaching it would require an impossible speed | > 90 m/s (~200 mph) |
| Acceleration | the speed change is beyond what a street car can do | > 12 m/s² (~1.2 g) |

If three readings in a row all fail against the previous kept point, the *previous* point is treated as the glitch and dropped instead. This keeps a bad first reading from invalidating the rest of a drive.

### Stats

| Stat | Method |
|---|---|
| Distance | sum of haversine distances between consecutive cleaned points |
| Moving time | time spent above ~2 mph, so stops don't drag down the average |
| Average speed | distance ÷ moving time |
| Top speed | maximum cleaned speed (the phone's Doppler-based speed when available, otherwise distance ÷ time) |

Gaps longer than 10 seconds are treated as lost signal and excluded from both distance and moving time.

## Tech stack

- [Expo](https://expo.dev) SDK 58 and React Native
- TypeScript
- Expo Router (file-based navigation)
- `expo-location` and `expo-task-manager` for background location
- `expo-sqlite` for on-device storage

## Project structure

```
src/
├── recorder.ts        # background GPS task, SQLite schema, session start/stop, queries
├── stats.ts           # cleaning pipeline and stat calculations (pure functions)
├── app/
│   ├── _layout.tsx    # root layout; imports the recorder so the task is registered at launch
│   ├── index.tsx      # Live screen: start/stop a session, live speed
│   └── sessions.tsx   # Sessions screen: past drives, stats, raw points
└── components/
    └── app-tabs.tsx   # bottom tab bar
```

## Running it locally

**Requirements:** a Mac with Xcode, Node.js (LTS), and CocoaPods.

```bash
git clone https://github.com/faran-ahmad-cmd/redline.git
cd redline
npm install
npx expo run:ios
```

Background location needs a development build, so the app won't work fully in Expo Go.

**Testing without driving:** in the iOS simulator, turn on a simulated moving location (such as the built-in freeway drive) from the simulator's location settings, then start a session on the Live tab.

## Status and roadmap

Recording, cleaning, and stats work end to end in the iOS simulator. Validation on real drives is in progress.

- [x] Background GPS recording to SQLite
- [x] Cleaning pipeline and drive stats
- [x] Session history with raw point inspection
- [ ] Route drawn on a map for each drive
- [ ] Delete and rename sessions; recover drives interrupted by a force-quit
- [ ] Garage home screen and car profiles
- [ ] Accounts and cloud sync
- [ ] Route matching to compare drives on the same route, with leaderboards based on smoothness, time, and efficiency (sessions over the speed limit excluded)

## Author

Faran Ahmad · [GitHub](https://github.com/faran-ahmad-cmd)