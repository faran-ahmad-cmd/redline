// src/stats.ts
// Pure math: a drive's GPS points go in, its stats come out.
// No database, no phone features, just numbers.

import type { GpsPoint } from './recorder';

const MPS_TO_MPH = 2.23694;
const METERS_PER_MILE = 1609.344;

// ---------- Tuning knobs ----------
const MAX_ACCURACY_M = 30;     // drop readings the phone says could be more than 30 m off
const MAX_PLAUSIBLE_MPS = 90;  // ~200 mph: a faster "jump" between two points is a glitch
const MAX_ACCEL_MPS2 = 12;     // ~1.2 g: no street car speeds up or brakes harder than this
const MOVING_MPS = 1;          // under ~2 mph counts as stopped (red lights, traffic)
const MAX_GAP_MS = 10_000;     // over 10 s between points = a "data gap" (no readings came in)

// Gaps up to 2 minutes are "short": we know where you were before and after,
// so we bridge them with the straight-line distance. Longer gaps are left out.
// recorder.ts uses the same number to decide when to ask Resume / Finish.
export const SHORT_GAP_MS = 2 * 60 * 1000;
const MAX_REJECT_STREAK = 3;   // 3 rejections in a row = the *previous* point was the bad one
const G = 9.80665;             // 1 g in m/s²
// Peak g compares the speed 1 s before and 1 s after each point (about 2 s apart).
// Spreading it over 2 s smooths out GPS jitter that would fake a spike.
const G_WINDOW_MIN_S = 1.5;
const G_WINDOW_MAX_S = 3;

export type SessionStats = {
  pointsTotal: number;
  pointsKept: number;
  distanceMi: number;
  durationSec: number;
  movingSec: number;
  gapSec: number; // total time with no readings (gaps over 10 s), bridged or not
  avgMph: number | null;
  topMph: number | null;
  peakAccelG: number | null;  // hardest speeding up, in g (null = not enough data)
  peakBrakeG: number | null;  // hardest slowing down, in g, as a positive number
  accuracyM: number | null;   // typical (median) GPS accuracy of the kept points
};

// ---------- 1. Distance between two GPS points ----------
// Haversine formula: straight-line distance across the curved Earth, in meters.
export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000; // Earth's radius in meters
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// ---------- 2. The speed at one point ----------
// Does this point carry the phone's own speed reading? (iOS sends -1 or nothing when it has none.)
function hasMeasuredSpeed(p: GpsPoint): boolean {
  return p.speed_mps != null && p.speed_mps >= 0;
}

// Use the phone's own speed when it has one; otherwise work it out
// from distance ÷ time since the previous point.
function pointSpeed(p: GpsPoint, prev: GpsPoint | undefined): number {
  if (hasMeasuredSpeed(p)) return p.speed_mps as number;
  if (!prev) return 0;
  const seconds = (p.recorded_at - prev.recorded_at) / 1000;
  if (seconds <= 0) return 0;
  const meters = haversineMeters(prev.lat, prev.lng, p.lat, p.lng);
  // If the "move" is smaller than how far off the two readings could be,
  // it's GPS wobble, not movement. (Standing still indoors with ±12 m
  // readings that land 7 m apart half a second later = fake 20 mph.)
  const wobbleM = (prev.accuracy_m ?? 0) + (p.accuracy_m ?? 0);
  if (meters <= wobbleM) return 0;
  return meters / seconds;
}

// ---------- 3. Cleaning ----------
// Walk through the points in order and keep only the believable ones.
// Returns the kept points plus the speed at each one (same order).
export function cleanPoints(points: GpsPoint[]): { kept: GpsPoint[]; speeds: number[] } {
  const kept: GpsPoint[] = [];
  const speeds: number[] = [];
  let rejectStreak = 0;

  for (const p of points) {
    // Check 1: the phone itself says this reading is too fuzzy.
    if (p.accuracy_m != null && p.accuracy_m > MAX_ACCURACY_M) continue;

    const prev = kept[kept.length - 1];
    const speed = pointSpeed(p, prev);

    if (prev) {
      const seconds = (p.recorded_at - prev.recorded_at) / 1000;
      if (seconds <= 0) continue; // duplicate or out-of-order timestamp

      // Check 2 (position): how fast would you have to go to get here?
      const impliedMps = haversineMeters(prev.lat, prev.lng, p.lat, p.lng) / seconds;

      // Check 3 (speed): how hard would you have to accelerate or brake?
      const accel = Math.abs(speed - speeds[speeds.length - 1]) / seconds;

      if (impliedMps > MAX_PLAUSIBLE_MPS || accel > MAX_ACCEL_MPS2) {
        rejectStreak++;
        if (rejectStreak < MAX_REJECT_STREAK) continue;
        // Several good-looking points in a row all "fail" against prev,
        // so prev was the glitch (e.g. a bad very first reading). Drop it instead.
        kept.pop();
        speeds.pop();
      }
    }

    rejectStreak = 0;
    kept.push(p);
    speeds.push(speed);
  }
  return { kept, speeds };
}

// ---------- 4. Put it all together ----------
export function computeStats(points: GpsPoint[]): SessionStats {
  const { kept: clean, speeds } = cleanPoints(points);

  let distanceM = 0;
  let movingMs = 0;
  let gapMs = 0;
  for (let i = 1; i < clean.length; i++) {
    const a = clean[i - 1];
    const b = clean[i];
    const stepMs = b.recorded_at - a.recorded_at;

    if (stepMs > MAX_GAP_MS) {
      gapMs += stepMs; // no readings for a while: record it as a data gap
      if (stepMs > SHORT_GAP_MS) continue; // long gap: too unsure what happened, leave it out
      // Short gap: bridge it. Straight line slightly undercounts curves, but beats counting zero.
      distanceM += haversineMeters(a.lat, a.lng, b.lat, b.lng);
      // Count it as moving only if you were moving on BOTH sides of the gap.
      if (speeds[i - 1] > MOVING_MPS && speeds[i] > MOVING_MPS) movingMs += stepMs;
      continue;
    }

    // Normal step (about 1 s apart). Only count it when you're actually moving:
    // while you're stopped, GPS wobble would slowly add fake distance.
    const stretchMps = (speeds[i - 1] + speeds[i]) / 2;
    if (stretchMps > MOVING_MPS) {
      distanceM += haversineMeters(a.lat, a.lng, b.lat, b.lng);
      movingMs += stepMs;
    }
  }

  const durationSec =
    clean.length >= 2 ? (clean[clean.length - 1].recorded_at - clean[0].recorded_at) / 1000 : 0;
  const movingSec = movingMs / 1000;

  // Top speed: the highest speed that survived cleaning, using only the phone's
  // own speed readings (much more precise than distance ÷ time).
  // Worked-out speeds count only if the phone never gave us any reading at all.
  const anyMeasured = clean.some(hasMeasuredSpeed);
  let top: number | null = null;
  for (let i = 0; i < speeds.length; i++) {
    if (anyMeasured && !hasMeasuredSpeed(clean[i])) continue;
    if (top === null || speeds[i] > top) top = speeds[i];
  }

  // Peak g: for each point, (speed 1 s later - speed 1 s before) / time between them.
  // Only uses the phone's own speed readings, and skips stretches with gaps.
  let peakAccel: number | null = null;
  let peakBrake: number | null = null;
  for (let i = 1; i < clean.length - 1; i++) {
    const before = clean[i - 1];
    const after = clean[i + 1];
    if (!hasMeasuredSpeed(before) || !hasMeasuredSpeed(after)) continue;
    const seconds = (after.recorded_at - before.recorded_at) / 1000;
    if (seconds < G_WINDOW_MIN_S || seconds > G_WINDOW_MAX_S) continue;
    const g = (speeds[i + 1] - speeds[i - 1]) / seconds / G;
    if (g > 0 && (peakAccel === null || g > peakAccel)) peakAccel = g;
    if (g < 0 && (peakBrake === null || -g > peakBrake)) peakBrake = -g;
  }

  // Typical accuracy: the middle value, so one bad reading doesn't skew it.
  const accuracies = clean
    .map((p) => p.accuracy_m)
    .filter((a): a is number => a != null)
    .sort((a, b) => a - b);
  const accuracyM = accuracies.length > 0 ? accuracies[Math.floor(accuracies.length / 2)] : null;

  return {
    pointsTotal: points.length,
    pointsKept: clean.length,
    distanceMi: distanceM / METERS_PER_MILE,
    durationSec,
    movingSec,
    gapSec: gapMs / 1000,
    avgMph: movingSec > 0 ? (distanceM / movingSec) * MPS_TO_MPH : null,
    topMph: top === null ? null : top * MPS_TO_MPH,
    peakAccelG: peakAccel,
    peakBrakeG: peakBrake,
    accuracyM,
  };
}

// ---------- 5. Display helpers ----------
// 848 seconds -> "14:08", 3723 seconds -> "1:02:03"
export function formatDuration(totalSec: number): string {
  const s = Math.round(totalSec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}