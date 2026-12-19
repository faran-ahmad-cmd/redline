// src/app/live.tsx
// A bare-bones test screen: Start, watch your speed and point count tick up, Stop.

import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { countPoints, getLatestSpeedMph, startSession, stopSession } from '../recorder';

export default function LiveScreen() {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [speedMph, setSpeedMph] = useState<number | null>(null);
  const [pointCount, setPointCount] = useState(0);
  const [error, setError] = useState<string | null>(null);

  // While recording, check the database once a second for the newest point.
  useEffect(() => {
    if (!sessionId) return;
    const timer = setInterval(() => {
      setSpeedMph(getLatestSpeedMph(sessionId));
      setPointCount(countPoints(sessionId));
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

  const recording = sessionId !== null;

  return (
    <View style={styles.screen}>
      <Text style={styles.speed}>{speedMph === null ? '--' : Math.round(speedMph)}</Text>
      <Text style={styles.unit}>MPH</Text>
      <Text style={styles.meta}>
        {recording ? `Recording · ${pointCount} points saved` : 'Not recording'}
      </Text>

      <Pressable
        onPress={handlePress}
        style={[styles.button, recording && styles.buttonStop]}
        accessibilityRole="button"
      >
        <Text style={[styles.buttonText, recording && styles.buttonTextStop]}>
          {recording ? 'End session' : 'Start session'}
        </Text>
      </Pressable>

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
});