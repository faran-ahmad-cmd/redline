// src/components/route-map.tsx
// Draws one drive as a red line on an Apple Map, with start and finish pins.

import { AppleMaps } from 'expo-maps';
import { Dimensions, StyleSheet, View } from 'react-native';
import type { GpsPoint } from '../recorder';
import { cleanPoints } from '../stats';

const MAX_LINE_POINTS = 1000; // plenty for a smooth line, light enough for the map
const MAP_HEIGHT = 220;
// The card's map is the screen width minus the screen padding (20 + 20) and card padding (14 + 14).
const MAP_SIDE_PADDING = 68;
const ROUTE_PADDING = 1.3; // leave ~30% room around the route so the pins aren't on the edge

// "Muted" tones the whole map down so the red route stands out.
// expo-maps doesn't export this setting's list of options, but the value is just the text 'MUTED'.
const MUTED = 'MUTED' as NonNullable<AppleMaps.MapProperties['emphasis']>;

// Only show places a driver cares about. Everything else (stores, banks, schools...) is hidden.
const POI = AppleMaps.PointOfInterestCategory;
const DRIVER_PLACES = [
  POI.GAS_STATION,
  POI.EV_CHARGER,
  POI.PARKING,
  POI.AUTOMOTIVE_REPAIR,
  POI.CAR_RENTAL,
  POI.RESTAURANT,
  POI.CAFE,
  POI.PARK,
];

export function RouteMap({ points }: { points: GpsPoint[] }) {
  // Only draw points that survived cleaning, so glitches don't show as spikes.
  const { kept } = cleanPoints(points);
  if (kept.length < 2) return null;

  // A 2-hour drive has ~7,000 points. Keep every Nth one so the map stays fast.
  const step = Math.ceil(kept.length / MAX_LINE_POINTS);
  const line = kept
    .filter((_, i) => i % step === 0 || i === kept.length - 1)
    .map((p) => ({ latitude: p.lat, longitude: p.lng }));

  // Frame the whole route: center on the middle of its bounding box,
  // and zoom out far enough to fit its widest side.
  const lats = line.map((c) => c.latitude);
  const lngs = line.map((c) => c.longitude);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const centerLat = (minLat + maxLat) / 2;
  const centerLng = (minLng + maxLng) / 2;

  // Pick the zoom that fits the route in the map's actual width AND height.
  // At zoom z the whole world (360° of longitude) is 256 × 2^z points wide, and each
  // zoom level doubles that. On this kind of map, a degree of latitude takes up
  // 1 / cos(latitude) times more room than a degree of longitude.
  const widthPt = Dimensions.get('window').width - MAP_SIDE_PADDING;
  const cosLat = Math.cos((centerLat * Math.PI) / 180);
  const lngSpan = Math.max(maxLng - minLng, 0.0005) * ROUTE_PADDING;
  const latSpan = Math.max(maxLat - minLat, 0.0005) * ROUTE_PADDING;
  const zoomForWidth = Math.log2((360 * widthPt) / (256 * lngSpan));
  const zoomForHeight = Math.log2((360 * MAP_HEIGHT * cosLat) / (256 * latSpan));
  const zoom = Math.min(17, Math.max(3, Math.min(zoomForWidth, zoomForHeight)));

  return (
    <View style={styles.wrap}>
      <AppleMaps.View
        style={StyleSheet.absoluteFill}
        cameraPosition={{ coordinates: { latitude: centerLat, longitude: centerLng }, zoom }}
        colorScheme={AppleMaps.MapColorScheme.DARK}
        properties={{ emphasis: MUTED, pointsOfInterest: { including: DRIVER_PLACES } }}
        polylines={[{ id: 'route', coordinates: line, color: '#FF4D3D', width: 4 }]}
        markers={[
          { id: 'start', coordinates: line[0], title: 'Start', systemImage: 'flag', tintColor: '#9A9AA3' },
          {
            id: 'end',
            coordinates: line[line.length - 1],
            title: 'Finish',
            systemImage: 'flag.checkered',
            tintColor: '#FF4D3D',
          },
        ]}
        uiSettings={{ compassEnabled: false, myLocationButtonEnabled: false, togglePitchEnabled: false }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    height: MAP_HEIGHT,
    borderRadius: 14,
    overflow: 'hidden',
    borderColor: '#26262C',
    borderWidth: 1,
  },
});