// src/app/index.tsx
// The Live screen: Start, watch your speed and point count tick up, End.
// On open, it also checks for a drive that was still recording or got cut off.

import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  countPoints,
  finishInterruptedSession,
  getActiveSessionId,
  getLatestSpeedMph,
  getSessionStartedAt,
  isRecording,
  resumeSession,
  startSession,
  stopSession,
} from '../recorder';

export default function LiveScreen() {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [interruptedId, setInterruptedId] = useState<string | null>(null); // a cut-off drive
  const [speedMph, setSpeedMph] = useState<number | null>(null);
  const [pointCount, setPointCount] = useState(0);
  const [error, setError] = useState<string | null>(null);

  // On open: is there a drive the notepad says is active?
  useEffect(() => {
    async function checkForActiveDrive() {
      const active = getActiveSessionId();
      if (!active) return; // normal: nothing in progress
      if (await isRecording()) {
        setSessionId(active); // iOS relaunched us mid-drive: just reconnect the screen
      } else {
        setInterruptedId(active); // GPS stopped without End: ask what to do
      }
    }
    checkForActiveDrive();
  }, []);

  // While recording, check the database once a second for the newest point.
  useEffect(() => {
    if (!sessionId) return;
    const timer = setInterval(async () => {
      setSpeedMph(getLatestSpeedMph(sessionId));
      setPointCount(countPoints(sessionId));

      // GPS turned off without End (the stale check in recorder.ts does this):
      // switch from "Recording" to the Resume / Finish banner.
      if (getActiveSessionId() === sessionId && !(await isRecording())) {
        setSessionId(null);
        setInterruptedId(sessionId);
      }
    }, 1000);
    return () => clearInterval(timer); // stop checking when recording stops
  }, [sessionId]);

  async function handlePress() {
    setError(null);
    try {
      if (sessionId) {
        await stopSession();
        setSessionId(null);
      } else {
        setPointCount(0);
        setSpeedMph(null);
        setSessionId(await startSession());
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function handleResume() {
    if (!interruptedId) return;
    setError(null);
    try {
      await resumeSession(interruptedId);
      setPointCount(countPoints(interruptedId));
      setSessionId(interruptedId);
      setInterruptedId(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  function handleFinish() {
    finishInterruptedSession(); // points stay saved as a finished drive
    setInterruptedId(null);
  }

  const recording = sessionId !== null;

  // Banner text: "Unfinished drive from 2:10 PM"
  let interruptedLabel = 'Unfinished drive';
  if (interruptedId) {
    const startedAt = getSessionStartedAt(interruptedId);
    if (startedAt !== null) {
      interruptedLabel += ` from ${new Date(startedAt).toLocaleTimeString(undefined, {
        hour: 'numeric',
        minute: '2-digit',
      })}`;
    }
  }

  return (
    <View style={styles.screen}>
      {interruptedId && (
        <View style={styles.banner}>
          <Text style={styles.bannerTitle}>{interruptedLabel}</Text>
          <Text style={styles.bannerBody}>
            Recording stopped before you hit End. Pick up where you left off, or keep it as a finished drive.
          </Text>
          <View style={styles.bannerButtons}>
            <Pressable onPress={handleResume} style={[styles.smallButton, styles.smallButtonRed]} accessibilityRole="button">
              <Text style={styles.smallButtonTextDark}>Resume</Text>
            </Pressable>
            <Pressable onPress={handleFinish} style={styles.smallButton} accessibilityRole="button">
              <Text style={styles.smallButtonText}>Finish</Text>
            </Pressable>
          </View>
        </View>
      )}

      <Text style={styles.speed}>{speedMph === null ? '--' : Math.round(speedMph)}</Text>
      <Text style={styles.unit}>MPH</Text>
      <Text style={styles.meta}>
        {recording ? `Recording · ${pointCount} points saved` : 'Not recording'}
      </Text>

      {/* Hide Start while a cut-off drive is waiting for an answer, so you can't start a second one by accident */}
      {!interruptedId && (
        <Pressable
          onPress={handlePress}
          style={[styles.button, recording && styles.buttonStop]}
          accessibilityRole="button"
        >
          <Text style={[styles.buttonText, recording && styles.buttonTextStop]}>
            {recording ? 'End session' : 'Start session'}
          </Text>
        </Pressable>
      )}

      {error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0B0B0C', alignItems: 'center', justifyContent: 'center', padding: 24 },
  speed: { color: '#F2F2F2', fontSize: 120, fontWeight: '700' },
  unit: { color: '#9A9AA3', fontSize: 14, letterSpacing: 3, fontWeight: '600' },
  meta: { color: '#9A9AA3', fontSize: 14, marginTop: 24 },
  button: { marginTop: 40, height: 64, alignSelf: 'stretch', borderRadius: 16, backgroundColor: '#FF4D3D', alignItems: 'center', justifyContent: 'center' },
  buttonStop: { backgroundColor: '#26262C' },
  buttonText: { color: '#0B0B0C', fontSize: 20, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 1 },
  buttonTextStop: { color: '#F2F2F2' },
  error: { color: '#FF4D3D', marginTop: 16, textAlign: 'center' },

  banner: {
    position: 'absolute',
    top: 72,
    left: 20,
    right: 20,
    backgroundColor: '#1A1314',
    borderColor: '#3A1D1A',
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    gap: 8,
  },
  bannerTitle: { color: '#F2F2F2', fontSize: 16, fontWeight: '700' },
  bannerBody: { color: '#C9C9CF', fontSize: 13, lineHeight: 18 },
  bannerButtons: { flexDirection: 'row', gap: 10, marginTop: 4 },
  smallButton: { flex: 1, height: 44, borderRadius: 12, backgroundColor: '#26262C', alignItems: 'center', justifyContent: 'center' },
  smallButtonRed: { backgroundColor: '#FF4D3D' },
  smallButtonText: { color: '#F2F2F2', fontSize: 15, fontWeight: '700' },
  smallButtonTextDark: { color: '#0B0B0C', fontSize: 15, fontWeight: '700' },
});