// src/app/sessions.tsx
// Every recorded drive, newest first. Tap one to see its map and stats;
// the "Data quality" row inside opens the developer details (points kept, gaps, raw points).

import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { RouteMap } from '../components/route-map';
import {
    countPoints,
    deleteSession,
    getActiveSessionId,
    getSessionPoints,
    listSessions,
    renameSession,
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
};

// Stats for drives we've already worked out, so reopening the tab doesn't redo
// every drive's math. A drive's stats only change if its number of points changes
// (i.e. it's still recording), so the point count tells us when to recompute.
// Lives in memory: restarting the app clears it, so a stats.ts update applies everywhere.
const statsCache = new Map<string, { count: number; stats: SessionStats }>();

function statsFor(sessionId: string): SessionStats {
  const count = countPoints(sessionId); // quick: just counts, doesn't load points
  const cached = statsCache.get(sessionId);
  if (cached && cached.count === count) return cached.stats;
  const stats = computeStats(getSessionPoints(sessionId));
  statsCache.set(sessionId, { count, stats });
  return stats;
}

export default function SessionsScreen() {
  const [rows, setRows] = useState<SessionRow[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [qualityOpen, setQualityOpen] = useState(false); // the "Data quality" section of the open drive
  const [activeId, setActiveId] = useState<string | null>(null); // the drive being recorded, if any

  // Read every drive's summary (stats come from the cache when possible).
  const reload = useCallback(() => {
    const loaded = listSessions().map((s) => ({
      id: s.session_id,
      name: s.name,
      startedAt: s.started_at,
      stats: statsFor(s.session_id),
    }));
    setRows(loaded);
    setActiveId(getActiveSessionId());
  }, []);

  // Only the open drive needs its full list of points (for the map and the raw table).
  // Re-read whenever the rows reload, so a drive that's still recording stays current.
  const openPoints = useMemo(() => (openId ? getSessionPoints(openId) : []), [openId, rows]);

  function toggleCard(id: string) {
    setOpenId(openId === id ? null : id);
    setQualityOpen(false); // each drive opens with the developer details folded away
  }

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
        // Short on purpose ("Dec 23 · 6:08 PM") so the subtitle fits on one line.
        const dateLabel =
          date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) +
          ' · ' +
          date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
        const peakG = biggerOf(stats.peakAccelG, stats.peakBrakeG);
        return (
          <View key={row.id} style={[styles.card, open && styles.cardOpen]}>
            {/* Summary line: tap to open / close */}
            <Pressable
              onPress={() => toggleCard(row.id)}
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
                  {stats.distanceMi.toFixed(1)} mi
                  {row.name ? '' : ` · ${formatDuration(stats.durationSec)}`}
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
                <RouteMap points={openPoints} />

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

                {/* The driver's stats, 3 per row */}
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
                  <Tile
                    label="Peak g"
                    value={peakG === null ? '--' : peakG.value.toFixed(2)}
                    unit="g"
                    note={peakG === null ? undefined : peakG.which === 'first' ? 'launch' : 'braking'}
                  />
                </View>

                {/* Developer details: one summary line, tap to unfold */}
                <Pressable
                  onPress={() => setQualityOpen(!qualityOpen)}
                  style={styles.qualityRow}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: qualityOpen }}
                >
                  <View style={styles.headerText}>
                    <Text style={styles.qualityTitle}>Data quality</Text>
                    <Text style={styles.summary} numberOfLines={1}>
                      {stats.pointsKept}/{stats.pointsTotal} kept ·{' '}
                      {stats.gapSec > 0 ? `${formatDuration(stats.gapSec)} gaps` : 'no gaps'}
                      {stats.accuracyM === null ? '' : ` · ±${stats.accuracyM.toFixed(0)} m`}
                    </Text>
                  </View>
                  <Text style={[styles.chevron, qualityOpen && styles.chevronOpen]}>›</Text>
                </Pressable>

                {qualityOpen && (
                  <>
                    <View style={styles.grid}>
                      <Tile label="Points kept" value={`${stats.pointsKept}/${stats.pointsTotal}`} />
                      <Tile label="Data gaps" value={stats.gapSec > 0 ? formatDuration(stats.gapSec) : 'None'} />
                      <Tile
                        label="Accuracy"
                        value={stats.accuracyM === null ? '--' : `±${stats.accuracyM.toFixed(0)}`}
                        unit="m"
                      />
                    </View>

                    {/* Raw points table */}
                    <Text style={styles.sectionLabel}>RAW POINTS</Text>
                    <View style={styles.table}>
                      <View style={[styles.tableRow, styles.tableHead]}>
                        <Text style={[styles.cell, styles.headCell]}>TIME</Text>
                        <Text style={[styles.cell, styles.headCell, styles.right]}>MPH</Text>
                        <Text style={[styles.cell, styles.headCell, styles.right]}>± M</Text>
                      </View>
                      {openPoints.slice(0, POINTS_SHOWN).map((p, i) => (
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
                    {openPoints.length > POINTS_SHOWN && (
                      <Text style={styles.more}>+ {openPoints.length - POINTS_SHOWN} more points</Text>
                    )}
                  </>
                )}
              </View>
            )}
          </View>
        );
      })}
    </ScrollView>
  );
}

// Which of two numbers is bigger, and which one it was. null = neither exists.
function biggerOf(first: number | null, second: number | null): { value: number; which: 'first' | 'second' } | null {
  if (first === null && second === null) return null;
  if (second === null || (first !== null && first >= second)) return { value: first as number, which: 'first' };
  return { value: second, which: 'second' };
}

// One stat tile. `highlight` turns it red (used for top speed); `note` is a small line underneath.
// The value always stays on one line: long numbers shrink to fit instead of wrapping.
function Tile({
  label,
  value,
  unit,
  note,
  highlight,
}: {
  label: string;
  value: string;
  unit?: string;
  note?: string;
  highlight?: boolean;
}) {
  return (
    <View style={[styles.tile, highlight && styles.tileHighlight]}>
      <Text style={styles.tileLabel}>{label}</Text>
      <Text
        style={[styles.tileValue, highlight && { color: C.red }]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.6}
      >
        {value}
        {unit && <Text style={styles.tileUnit}> {unit}</Text>}
      </Text>
      {note && <Text style={styles.tileNote}>{note}</Text>}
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
  tileNote: { color: C.muted, fontSize: 10, marginTop: 1 },

  qualityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: C.bg,
    borderColor: C.border,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  qualityTitle: { color: C.soft, fontSize: 13, fontWeight: '700' },
  chevron: { color: C.muted, fontSize: 22, fontWeight: '600' },
  chevronOpen: { transform: [{ rotate: '90deg' }] },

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
