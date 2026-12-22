// src/recorder.ts
// Records GPS points about once a second, even with the screen locked,
// and saves every point to a small database on the phone.

import * as Location from 'expo-location';
import * as SQLite from 'expo-sqlite';
import * as TaskManager from 'expo-task-manager';
import { SHORT_GAP_MS } from './stats';

export const GPS_TASK = 'redline-gps-recording';
const MPS_TO_MPH = 2.23694;

// Starts as true every time the app process starts (variables reset on launch).
// The first GPS batch after a launch flips it to false. So "still true" means
// "the app was just (re)started": the only time we check whether a drive went stale.
// Signal gaps while the app keeps running (tunnels, garages) never trigger the check.
let firstBatchSinceLaunch = true;

// ---------- 1. The local database (the "buffer") ----------
// One file on the phone. If signal drops, nothing is lost: it all waits here.
const db = SQLite.openDatabaseSync('redline.db');

db.execSync(`
  CREATE TABLE IF NOT EXISTS gps_points (
    session_id   TEXT    NOT NULL,
    recorded_at  INTEGER NOT NULL,          -- milliseconds since 1970
    lat          REAL    NOT NULL,
    lng          REAL    NOT NULL,
    speed_mps    REAL,                      -- meters per second, may be null
    accuracy_m   REAL,                      -- how far off this reading might be
    heading      REAL,                      -- degrees clockwise from north
    PRIMARY KEY (session_id, recorded_at)   -- same point twice = ignored
  );
  CREATE TABLE IF NOT EXISTS app_state (
    key   TEXT PRIMARY KEY,
    value TEXT
  );
  CREATE TABLE IF NOT EXISTS session_names (
    session_id TEXT PRIMARY KEY,           -- one name per drive
    name       TEXT NOT NULL
  );
`);

export type GpsPoint = {
  session_id: string;
  recorded_at: number;
  lat: number;
  lng: number;
  speed_mps: number | null;
  accuracy_m: number | null;
  heading: number | null;
};

// The active session id lives in the database, not in a variable,
// because iOS can relaunch the app in the background with fresh memory.
export function getActiveSessionId(): string | null {
  const row = db.getFirstSync<{ value: string }>(
    'SELECT value FROM app_state WHERE key = ?',
    ['active_session']
  );
  return row?.value ?? null;
}

// ---------- 2. The background task ----------
// iOS calls this every time it has new location readings.
// It MUST be defined at the top level of a file (not inside a component).
TaskManager.defineTask(GPS_TASK, async ({ data, error }) => {
  if (error) {
    // "Code=0" = location unknown: no fix right now (tunnel, no simulated location).
    // Expected and temporary, so skip it quietly. Warn about anything else.
    if (!error.message.includes('kCLErrorDomain Code=0')) {
      console.warn('GPS task error:', error.message);
    }
    return;
  }
  const { locations } = (data ?? {}) as { locations?: Location.LocationObject[] };
  const sessionId = getActiveSessionId();
  if (!sessionId || !locations || locations.length === 0) return;

  // Stale check, only on the first batch after the app (re)started:
  // was the app dead for longer than a short gap?
  if (firstBatchSinceLaunch) {
    firstBatchSinceLaunch = false;
    // A Resume counts as "hearing from it", so a just-resumed drive isn't caught by this.
    const lastHeard = Math.max(
      getLastPointTime(sessionId) ?? Number(sessionId.slice(2)), // no points yet: use the start time in the ID
      Number(getState('resumed_at') ?? 0)
    );
    if (locations[0].timestamp - lastHeard > SHORT_GAP_MS) {
      // Long gap: don't glue this onto the old drive. Turn GPS off;
      // the Live screen will show the Resume / Finish banner.
      await Location.stopLocationUpdatesAsync(GPS_TASK);
      return;
    }
    // Short gap: carry on silently. stats.ts bridges the gap.
  }

  // Save the whole batch in one transaction (fast, and all-or-nothing).
  // It's SYNC on purpose: JavaScript runs one thing at a time, so a sync block can't be
  // interrupted halfway. The async version could interleave with a second batch arriving
  // right behind it, and one batch would try to commit the other's transaction.
  db.withTransactionSync(() => {
    for (const loc of locations) {
      db.runSync(
        `INSERT OR IGNORE INTO gps_points
           (session_id, recorded_at, lat, lng, speed_mps, accuracy_m, heading)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          sessionId,
          loc.timestamp,
          loc.coords.latitude,
          loc.coords.longitude,
          loc.coords.speed,
          loc.coords.accuracy,
          loc.coords.heading,
        ]
      );
    }
  });
});

// ---------- 3. Start / stop / resume a session ----------
async function requestPermissions(): Promise<void> {
  const foreground = await Location.requestForegroundPermissionsAsync();
  if (foreground.status !== 'granted') {
    throw new Error('Location permission was denied.');
  }
  const background = await Location.requestBackgroundPermissionsAsync();
  if (background.status !== 'granted') {
    throw new Error('Redline needs "Always" location access to record with the screen locked.');
  }
}

// Tell iOS to start sending GPS readings to our background task.
async function startUpdates(): Promise<void> {
  await Location.startLocationUpdatesAsync(GPS_TASK, {
    accuracy: Location.Accuracy.BestForNavigation, // most precise mode
    distanceInterval: 0,                           // report even tiny movements
    timeInterval: 1000,                            // Android only: 1 per second
    activityType: Location.ActivityType.AutomotiveNavigation, // iOS: "this is driving"
    pausesUpdatesAutomatically: false,             // don't stop at red lights
    showsBackgroundLocationIndicator: true,        // blue pill so users know
    foregroundService: {                           // Android's required notification
      notificationTitle: 'Redline is recording',
      notificationBody: 'Tracking your drive',
    },
  });
}

// Small helpers for the app_state notepad.
function getState(key: string): string | null {
  const row = db.getFirstSync<{ value: string }>('SELECT value FROM app_state WHERE key = ?', [key]);
  return row?.value ?? null;
}
function setState(key: string, value: string): void {
  db.runSync('INSERT OR REPLACE INTO app_state (key, value) VALUES (?, ?)', [key, value]);
}
function clearState(key: string): void {
  db.runSync('DELETE FROM app_state WHERE key = ?', [key]);
}

// Timestamp of this drive's newest point (null if it has none yet).
function getLastPointTime(sessionId: string): number | null {
  const row = db.getFirstSync<{ t: number | null }>(
    'SELECT MAX(recorded_at) AS t FROM gps_points WHERE session_id = ?',
    [sessionId]
  );
  return row?.t ?? null;
}

export async function startSession(): Promise<string> {
  await requestPermissions();
  const sessionId = `s_${Date.now()}`;
  setState('active_session', sessionId);
  clearState('resumed_at');
  await startUpdates();
  return sessionId;
}

export async function stopSession(): Promise<void> {
  if (await isRecording()) {
    await Location.stopLocationUpdatesAsync(GPS_TASK);
  }
  clearState('active_session');
  clearState('resumed_at');
}

// Is iOS currently sending GPS readings to our task?
export async function isRecording(): Promise<boolean> {
  return Location.hasStartedLocationUpdatesAsync(GPS_TASK);
}

// A drive got cut off (force-quit, phone died). Pick it back up under the same ID,
// so new points join the old ones as one drive.
export async function resumeSession(sessionId: string): Promise<void> {
  await requestPermissions();
  setState('active_session', sessionId);
  // Note when we resumed, so the stale check doesn't immediately stop GPS again
  // because of the (expected) gap since the drive's last point.
  setState('resumed_at', String(Date.now()));
  await startUpdates();
}

// A drive got cut off and the user doesn't want to continue it:
// keep its points as a finished drive, just clear the notepad.
export function finishInterruptedSession(): void {
  clearState('active_session');
  clearState('resumed_at');
}

// ---------- 4. Reading the data back ----------
export function getSessionPoints(sessionId: string): GpsPoint[] {
  return db.getAllSync<GpsPoint>(
    'SELECT * FROM gps_points WHERE session_id = ? ORDER BY recorded_at',
    [sessionId]
  );
}

export function getLatestSpeedMph(sessionId: string): number | null {
  const row = db.getFirstSync<{ speed_mps: number | null }>(
    'SELECT speed_mps FROM gps_points WHERE session_id = ? ORDER BY recorded_at DESC LIMIT 1',
    [sessionId]
  );
  const mps = row?.speed_mps;
  // iOS reports a negative speed when it doesn't know it yet.
  return mps != null && mps >= 0 ? mps * MPS_TO_MPH : null;
}

export type SessionSummary = {
  session_id: string;
  started_at: number;
  point_count: number;
  name: string | null; // null = not renamed yet
};

// One row per drive, newest first, with its name if it has one.
// LEFT JOIN = "attach the name if there is one, but keep drives without a name too".
export function listSessions(): SessionSummary[] {
  return db.getAllSync<SessionSummary>(
    `SELECT p.session_id, MIN(p.recorded_at) AS started_at, COUNT(*) AS point_count, n.name
       FROM gps_points p
       LEFT JOIN session_names n ON n.session_id = p.session_id
      GROUP BY p.session_id
      ORDER BY started_at DESC`
  );
}

// When did this drive start? (null if it has no points yet)
export function getSessionStartedAt(sessionId: string): number | null {
  const row = db.getFirstSync<{ t: number | null }>(
    'SELECT MIN(recorded_at) AS t FROM gps_points WHERE session_id = ?',
    [sessionId]
  );
  return row?.t ?? null;
}

// ---------- 5. Managing sessions ----------
export function renameSession(sessionId: string, name: string): void {
  const trimmed = name.trim();
  if (trimmed === '') {
    // Empty name = go back to showing the date.
    db.runSync('DELETE FROM session_names WHERE session_id = ?', [sessionId]);
  } else {
    db.runSync('INSERT OR REPLACE INTO session_names (session_id, name) VALUES (?, ?)', [
      sessionId,
      trimmed,
    ]);
  }
}

// Permanently remove a drive: its points and its name, together.
export function deleteSession(sessionId: string): void {
  if (getActiveSessionId() === sessionId) {
    throw new Error('End this drive before deleting it.');
  }
  db.withTransactionSync(() => {
    db.runSync('DELETE FROM gps_points WHERE session_id = ?', [sessionId]);
    db.runSync('DELETE FROM session_names WHERE session_id = ?', [sessionId]);
  });
}

export function countPoints(sessionId: string): number {
  const row = db.getFirstSync<{ n: number }>(
    'SELECT COUNT(*) AS n FROM gps_points WHERE session_id = ?',
    [sessionId]
  );
  return row?.n ?? 0;
}
