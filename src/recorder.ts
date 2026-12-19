// src/recorder.ts
// Records GPS points about once a second, even with the screen locked,
// and saves every point to a small database on the phone.

import * as Location from 'expo-location';
import * as SQLite from 'expo-sqlite';
import * as TaskManager from 'expo-task-manager';

export const GPS_TASK = 'redline-gps-recording';
const MPS_TO_MPH = 2.23694;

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
function getActiveSessionId(): string | null {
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
    console.warn('GPS task error:', error.message);
    return;
  }
  const { locations } = (data ?? {}) as { locations?: Location.LocationObject[] };
  const sessionId = getActiveSessionId();
  if (!sessionId || !locations || locations.length === 0) return;

  // Save the whole batch in one transaction (fast, and all-or-nothing).
  await db.withTransactionAsync(async () => {
    for (const loc of locations) {
      await db.runAsync(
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

// ---------- 3. Start / stop a session ----------
export async function startSession(): Promise<string> {
  const foreground = await Location.requestForegroundPermissionsAsync();
  if (foreground.status !== 'granted') {
    throw new Error('Location permission was denied.');
  }
  const background = await Location.requestBackgroundPermissionsAsync();
  if (background.status !== 'granted') {
    throw new Error('Redline needs "Always" location access to record with the screen locked.');
  }

  const sessionId = `s_${Date.now()}`;
  db.runSync('INSERT OR REPLACE INTO app_state (key, value) VALUES (?, ?)', [
    'active_session',
    sessionId,
  ]);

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

  return sessionId;
}

export async function stopSession(): Promise<void> {
  if (await Location.hasStartedLocationUpdatesAsync(GPS_TASK)) {
    await Location.stopLocationUpdatesAsync(GPS_TASK);
  }
  db.runSync('DELETE FROM app_state WHERE key = ?', ['active_session']);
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
};

// One row per drive, newest first.
export function listSessions(): SessionSummary[] {
  return db.getAllSync<SessionSummary>(
    `SELECT session_id, MIN(recorded_at) AS started_at, COUNT(*) AS point_count
       FROM gps_points
      GROUP BY session_id
      ORDER BY started_at DESC`
  );
}

export function countPoints(sessionId: string): number {
  const row = db.getFirstSync<{ n: number }>(
    'SELECT COUNT(*) AS n FROM gps_points WHERE session_id = ?',
    [sessionId]
  );
  return row?.n ?? 0;
}