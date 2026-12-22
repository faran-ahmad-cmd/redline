// src/app/sessions.tsx
// Every recorded drive, newest first. Tap one to see its stats and raw points.

import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { RouteMap } from '../components/route-map';
import {
    deleteSession,
    getActiveSessionId,
    getSessionPoints,
    listSessions,
    renameSession,
    type GpsPoint,
} from '../recorder';
import { computeStats, formatDuration, type SessionStats } from '../stats';

const MPS_TO_MPH = 2.23694;
const POINTS_SHOWN = 50;

// Same palette as the Live screen and the mockups.
const C = {
  bg: '#0B0B0C',
  card: '#16161A',
  cardOpen: '#1A1314',
  border: '#26262C',
  borderOpen: '#3A1D1A',
  text: '#F2F2F2',
  muted: '#9A9AA3',
  soft: '#C9C9CF',
  red: '#FF4D3D',
  redTint: '#221514',
};

type SessionRow = {
  id: string;
  name: string | null;
  startedAt: number;
  stats: SessionStats;
  points: GpsPoint[];
};

export default function SessionsScreen() {
  const [rows, setRows] = useState<SessionRow[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null); // the drive being recorded, if any

  // Read every drive from the database and compute its stats.
  const reload = useCallback(() => {
    const loaded = listSessions().map((s) => {
      const points = getSessionPoints(s.session_id);
      return { id: s.session_id, name: s.name, startedAt: s.started_at, stats: computeStats(points), points };
    });
    setRows(loaded);
    setActiveId(getActiveSessionId());
  }, []);

  // Reload every time this tab comes into view, so new drives show up.
  useFocusEffect(reload);

  // iOS-only text box popup. An empty name goes back to showing the date.
  function handleRename(row: SessionRow) {
    Alert.prompt(
      'Rename drive',
      'Leave it empty to show the date instead.',
      (text) => {
        renameSession(row.id, text ?? '');
        reload();
      },
      'plain-text',
      row.name ?? ''
    );
  }

  // Confirm first: deleting can't be undone.
  function handleDelete(row: SessionRow) {
    Alert.alert('Delete this drive?', 'Its points and stats will be gone for good.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          deleteSession(row.id);
          setOpenId(null);
          reload();
        },
      },
    ]);
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Sessions</Text>
      <Text style={styles.subtitle}>
        {rows.length} {rows.length === 1 ? 'drive' : 'drives'} recorded
      </Text>

      {rows.length === 0 && (
        <View style={styles.empty}>
          <Text style={styles.muted}>No drives yet. Start one from the Live tab.</Text>
        </View>
      )}

      {rows.map((row) => {
        const open = row.id === openId;
        const isActive = row.id === activeId;
        const { stats } = row;
        const date = new Date(row.startedAt);
        const dateLabel =
          date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) +
          ' · ' +
          date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
        return (
          <View key={row.id} style={[styles.card, open && styles.cardOpen]}>
            {/* Summary line: tap to open / close */}
            <Pressable
              onPress={() => setOpenId(open ? null : row.id)}
              accessibilityRole="button"
              style={styles.cardHeader}
            >
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{date.getDate()}</Text>
              </View>
              <View style={styles.headerText}>
                {/* Named drives show the name on top and the date underneath */}
                <Text style={styles.date} numberOfLines={1}>
                  {row.name ?? dateLabel}
                </Text>
                <Text style={styles.summary} numberOfLines={1}>
                  {isActive ? '● Recording now · ' : ''}
                  {row.name ? `${dateLabel} · ` : ''}
                  {stats.distanceMi.toFixed(1)} mi · {formatDuration(stats.durationSec)}
                </Text>
              </View>
              <View style={styles.headerRight}>
                <Text style={styles.bigNumber}>
                  {stats.avgMph === null ? '--' : Math.round(stats.avgMph)}
                </Text>
                <Text style={styles.unit}>AVG MPH</Text>
              </View>
            </Pressable>

            {open && (
              <View style={styles.details}>
                {/* The route on a map */}
                <RouteMap points={row.points} />

                {/* Rename / Delete (you can't delete the drive that's still recording) */}
                <View style={styles.actions}>
                  <Pressable onPress={() => handleRename(row)} style={styles.actionButton} accessibilityRole="button">
                    <Text style={styles.actionText}>Rename</Text>
                  </Pressable>
                  {!isActive && (
                    <Pressable
                      onPress={() => handleDelete(row)}
                      style={[styles.actionButton, styles.deleteButton]}
                      accessibilityRole="button"
                    >
                      <Text style={[styles.actionText, { color: C.red }]}>Delete</Text>
                    </Pressable>
                  )}
                </View>

                {/* Stat tiles, 3 per row */}
                <View style={styles.grid}>
                  <Tile label="Distance" value={stats.distanceMi.toFixed(2)} unit="mi" />
                  <Tile label="Duration" value={formatDuration(stats.durationSec)} />
                  <Tile label="Moving" value={formatDuration(stats.movingSec)} />
                  <Tile label="Avg speed" value={stats.avgMph === null ? '--' : stats.avgMph.toFixed(1)} unit="mph" />
                  <Tile
                    label="Top speed"
                    value={stats.topMph === null ? '--' : stats.topMph.toFixed(1)}
                    unit="mph"
                    highlight
                  />
                  <Tile label="Points kept" value={`${stats.pointsKept}/${stats.pointsTotal}`} />
                  <Tile label="Data gaps" value={stats.gapSec > 0 ? formatDuration(stats.gapSec) : 'None'} />
                </View>

                {/* Raw points table */}
                <Text style={styles.sectionLabel}>RAW POINTS</Text>
                <View style={styles.table}>
                  <View style={[styles.tableRow, styles.tableHead]}>
                    <Text style={[styles.cell, styles.headCell]}>TIME</Text>
                    <Text style={[styles.cell, styles.headCell, styles.right]}>MPH</Text>
                    <Text style={[styles.cell, styles.headCell, styles.right]}>± M</Text>
                  </View>
                  {row.points.slice(0, POINTS_SHOWN).map((p, i) => (
                    <View key={p.recorded_at} style={[styles.tableRow, i % 2 === 1 && styles.stripe]}>
                      <Text style={styles.cell}>
                        {new Date(p.recorded_at).toLocaleTimeString(undefined, {
                          hour: 'numeric',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </Text>
                      <Text style={[styles.cell, styles.right, styles.speedCell]}>
                        {p.speed_mps != null && p.speed_mps >= 0 ? (p.speed_mps * MPS_TO_MPH).toFixed(1) : '--'}
                      </Text>
                      <Text style={[styles.cell, styles.right]}>
                        {p.accuracy_m === null ? '--' : p.accuracy_m.toFixed(0)}
                      </Text>
                    </View>
                  ))}
                </View>
                {row.points.length > POINTS_SHOWN && (
                  <Text style={styles.more}>+ {row.points.length - POINTS_SHOWN} more points</Text>
                )}
              </View>
            )}
          </View>
        );
      })}
    </ScrollView>
  );
}

// One stat tile. `highlight` turns it red (used for top speed).
function Tile({ label, value, unit, highlight }: { label: string; value: string; unit?: string; highlight?: boolean }) {
  return (
    <View style={[styles.tile, highlight && styles.tileHighlight]}>
      <Text style={styles.tileLabel}>{label}</Text>
      <Text style={[styles.tileValue, highlight && { color: C.red }]}>
        {value}
        {unit && <Text style={styles.tileUnit}> {unit}</Text>}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  content: { padding: 20, paddingTop: 72, paddingBottom: 140, gap: 12 }, // bottom room for the tab bar

  title: { color: C.text, fontSize: 34, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 1.5 },
  subtitle: { color: C.muted, fontSize: 13, marginTop: -6, marginBottom: 8 },
  empty: { backgroundColor: C.card, borderColor: C.border, borderWidth: 1, borderRadius: 16, padding: 20 },
  muted: { color: C.muted, fontSize: 13 },

  card: { backgroundColor: C.card, borderColor: C.border, borderWidth: 1, borderRadius: 18, padding: 14 },
  cardOpen: { backgroundColor: C.cardOpen, borderColor: C.borderOpen },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  badge: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: C.redTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: C.red, fontSize: 18, fontWeight: '800' },
  headerText: { flex: 1 },
  date: { color: C.text, fontSize: 15, fontWeight: '700' },
  summary: { color: C.muted, fontSize: 13, marginTop: 3 },
  headerRight: { alignItems: 'flex-end' },
  bigNumber: { color: C.text, fontSize: 26, fontWeight: '800', fontVariant: ['tabular-nums'] },
  unit: { color: C.muted, fontSize: 10, fontWeight: '700', letterSpacing: 1.2 },

  details: { marginTop: 14, gap: 10 },
  actions: { flexDirection: 'row', gap: 8 },
  actionButton: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteButton: { borderColor: C.borderOpen, backgroundColor: C.redTint },
  actionText: { color: C.text, fontSize: 14, fontWeight: '700' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: {
    flexBasis: '30%',
    flexGrow: 1,
    backgroundColor: C.bg,
    borderColor: C.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
  },
  tileHighlight: { backgroundColor: C.redTint, borderColor: C.borderOpen },
  tileLabel: { color: C.muted, fontSize: 11 },
  tileValue: { color: C.text, fontSize: 20, fontWeight: '800', marginTop: 2, fontVariant: ['tabular-nums'] },
  tileUnit: { color: C.muted, fontSize: 12, fontWeight: '600' },

  sectionLabel: { color: C.muted, fontSize: 11, fontWeight: '700', letterSpacing: 1.2, marginTop: 6 },
  table: { backgroundColor: C.bg, borderColor: C.border, borderWidth: 1, borderRadius: 12, overflow: 'hidden' },
  tableRow: { flexDirection: 'row', paddingVertical: 6, paddingHorizontal: 10 },
  tableHead: { borderBottomColor: C.border, borderBottomWidth: 1 },
  stripe: { backgroundColor: '#121216' },
  cell: { flex: 1, color: C.soft, fontSize: 12, fontVariant: ['tabular-nums'] },
  headCell: { color: C.muted, fontSize: 10, fontWeight: '700', letterSpacing: 1 },
  right: { textAlign: 'right' },
  speedCell: { color: C.text, fontWeight: '700' },
  more: { color: C.muted, fontSize: 12, textAlign: 'center' },
});
