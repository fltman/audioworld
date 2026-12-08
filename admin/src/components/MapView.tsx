import { useEffect, useRef, useState, type FormEvent } from 'react';
import L from 'leaflet';
import {
  anchorOf,
  audibleRadiusOf,
  calculateBearing,
  destinationPoint,
  pathVertexTimes,
  sectorPolygon,
  triggerRadiusOf,
  type AcousticZone,
  type AudioPoint,
  type BBox,
  type Coordinates,
  type DiscoveredPlace,
  type MapAnnotation,
  type PointType,
  type ScoutWaypoint,
} from '@audioworld/shared';
import type { DraftState } from '../draft';
import { draftAudibleRadius } from '../draft';
import { POINT_TYPE_META, POINT_TYPE_ORDER, isPathType } from '../pointTypes';
import { absoluteAudioUrl } from '../api';
import type { PreviewEngine, PreviewFrame } from '../services/previewEngine';
import { GhostLayer } from './ghostLayer';
import HelpLink from './HelpLink';

const ACCENT = '#7c5cff';
/** The planned route (warm, so it reads apart from the purple authoring accent). */
const ROUTE_COLOR = '#f5b84b';
/** "Next sound" links between points. */
const FLOW_COLOR = '#cbbcff';
/** The AI assistant's annotations: a colour nothing else on the map uses. */
const ANNOT_COLOR = '#c6ff3d';

function annotIcon(n: number, label: string | undefined): L.DivIcon {
  return L.divIcon({
    className: 'aw-marker-wrap',
    html: `<div class="aw-annot"><b>${n}</b>${label ? `<span>${esc(label)}</span>` : ''}</div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  });
}

function flowArrowIcon(bearing: number): L.DivIcon {
  return L.divIcon({
    className: 'aw-marker-wrap',
    html: `<div class="aw-flow-arrow" style="transform: rotate(${Math.round(bearing)}deg)"></div>`,
    iconSize: [12, 12],
    iconAnchor: [6, 6],
  });
}
const DEFAULT_CENTER: [number, number] = [59.3293, 18.0686];
const DEFAULT_ZOOM = 15;
/** Playtest camera: once the walking listener comes within this fraction of the map's
 *  size from an edge, the map scrolls along with it (a game-camera deadzone). */
const FOLLOW_MARGIN = 0.3;
/** Cap camera pans at ~20/s — every pan fires moveend, which re-renders the app. */
const FOLLOW_MIN_MS = 50;
/** Source types that travel — drawn as moving pins while playtesting. */
const MOVING_TYPES = new Set<PointType>(['path', 'path_triggered', 'static_circling', 'follow_user']);

interface Props {
  points: AudioPoint[];
  draft: DraftState | null;
  fitToken: number;
  onMapClick: (c: Coordinates) => void;
  onMapDblClick: () => void;
  onAnchorDrag: (c: Coordinates) => void;
  onPathVertexDrag: (index: number, c: Coordinates) => void;
  onSelectPoint: (id: string) => void;
  /** Multi-select mode: clicking a point toggles it into the selection instead of editing. */
  multiSelect?: boolean;
  /** Ids currently in the multi-select set (highlighted on the map). */
  selectedIds?: string[];
  /** Toggle a point in/out of the multi-select set. */
  onToggleSelect?: (id: string) => void;
  /** When set, the map hosts a draggable virtual listener for the playtest. */
  preview: PreviewEngine | null;
  /** Acoustic zones to draw as filled polygons. */
  zones?: AcousticZone[];
  /** In-progress zone polygon vertices (while drawing a new zone). */
  zoneDraft?: Coordinates[] | null;
  /** True while the user is laying down a zone polygon (debounce clicks, free the dblclick). */
  drawingZone?: boolean;
  /** The course's planned route, drawn as a dashed line under the points. */
  route?: Coordinates[];
  /** The route's corners while tracing it (null when not drawing). */
  routeDraft?: Coordinates[] | null;
  /** The route tool is open: the route's corners get drag handles. */
  editingRoute?: boolean;
  onRouteVertexDrag?: (index: number, c: Coordinates) => void;
  /** What the AI assistant is showing while it explains (numbered, the map zooms to it). */
  annotations?: MapAnnotation[] | null;
  onClearAnnotations?: () => void;
  /** Aggregate heatmap cells: "lat,lng" (4dp) → seconds dwelt. Drawn as warm circles. */
  analyticsCells?: Record<string, number>;
  /** Read-only scout waypoints overlaid as a reference layer while authoring. */
  scoutWaypoints?: ScoutWaypoint[];
  /** Notified with the current map bounds (on pan/zoom) for area-based place discovery. */
  onViewport?: (bbox: BBox) => void;
  /** Discovered candidate places drawn as selectable pins. */
  discoverPlaces?: DiscoveredPlace[];
  /** Indices of selected candidate places (highlighted). */
  selectedPlaces?: number[];
  /** Toggle a candidate place in/out of the selection. */
  onTogglePlace?: (index: number) => void;
}

const toCoord = (ll: L.LatLng): Coordinates => ({ lat: ll.lat, lng: ll.lng });

/** Escape a user-controlled string before interpolating it into Leaflet HTML (divIcon
 *  / bindTooltip render their string as HTML, so an unescaped name is a DOM-XSS sink). */
function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function markerIcon(color: string, big: boolean, symbol: string, selected = false): L.DivIcon {
  const s = big ? 26 : 22;
  const cls = selected ? 'aw-marker aw-marker--selected' : 'aw-marker';
  return L.divIcon({
    className: 'aw-marker-wrap',
    html: `<div class="${cls}" style="--c:${color};width:${s}px;height:${s}px;line-height:${s}px">${symbol}</div>`,
    iconSize: [s, s],
    iconAnchor: [s / 2, s / 2],
  });
}

function vertexIcon(color = ACCENT): L.DivIcon {
  const s = 14;
  return L.divIcon({
    className: 'aw-marker-wrap',
    html: `<div class="aw-vertex" style="--c:${color}"></div>`,
    iconSize: [s, s],
    iconAnchor: [s / 2, s / 2],
  });
}

function fmtTime(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function timeIcon(text: string, isStop: boolean): L.DivIcon {
  return L.divIcon({
    className: 'aw-time',
    html: `<span class="aw-time__label${isStop ? ' is-stop' : ''}">${text}</span>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

/** Add arrival-time labels at each vertex of a path (accounts for stop dwells). */
function drawPathTimes(
  layer: L.LayerGroup,
  path: Coordinates[],
  speed: number,
  stops: { index: number; dwellSec: number }[] | undefined
): void {
  if (path.length < 2 || speed <= 0) return;
  const times = pathVertexTimes(path, speed, stops);
  path.forEach((c, i) => {
    const isStop = !!stops?.some((s) => s.index === i && s.dwellSec > 0);
    L.marker([c.lat, c.lng], { icon: timeIcon(fmtTime(times[i] ?? 0), isStop), interactive: false })
      .addTo(layer);
  });
}

function listenerIcon(): L.DivIcon {
  return L.divIcon({
    className: 'aw-listener',
    html: '<div class="aw-listener__cone"></div><div class="aw-listener__dot"></div>',
    iconSize: [34, 34],
    iconAnchor: [17, 17],
  });
}

function fitToPoints(map: L.Map, points: AudioPoint[]): void {
  const coords: [number, number][] = [];
  for (const p of points) {
    const a = anchorOf(p);
    coords.push([a.lat, a.lng]);
    if (p.type === 'path' || p.type === 'path_triggered') {
      for (const c of p.path) coords.push([c.lat, c.lng]);
    }
  }
  if (coords.length === 0) {
    map.setView(DEFAULT_CENTER, DEFAULT_ZOOM);
    return;
  }
  map.fitBounds(L.latLngBounds(coords).pad(0.25), { maxZoom: 17 });
}

function drawPoint(
  layer: L.LayerGroup,
  p: AudioPoint,
  onClick: () => void,
  selected = false
): void {
  const meta = POINT_TYPE_META[p.type];
  const a = anchorOf(p);
  const isTrigger = triggerRadiusOf(p) !== null;

  // A directional static point shows its audible wedge instead of a full circle.
  const dir = p.type === 'static' && p.spread != null && p.spread < 360;
  if (dir) {
    L.polygon(
      sectorPolygon(a, audibleRadiusOf(p), p.facing ?? 0, p.spread!).map(
        (c) => [c.lat, c.lng] as [number, number]
      ),
      {
        color: meta.color,
        weight: 1.5,
        fillColor: meta.color,
        fillOpacity: 0.1,
        dashArray: isTrigger ? '6 6' : undefined,
        interactive: false,
      }
    ).addTo(layer);
  } else {
    L.circle([a.lat, a.lng], {
      radius: audibleRadiusOf(p),
      color: meta.color,
      weight: 1.5,
      fillColor: meta.color,
      fillOpacity: 0.08,
      dashArray: isTrigger ? '6 6' : undefined,
      interactive: false,
    }).addTo(layer);
  }

  if (p.type === 'static_circling') {
    L.circle([p.center.lat, p.center.lng], {
      radius: p.circleRadius,
      color: meta.color,
      weight: 1,
      opacity: 0.6,
      fill: false,
      dashArray: '3 6',
      interactive: false,
    }).addTo(layer);
  }

  if (p.type === 'path' || p.type === 'path_triggered') {
    L.polyline(
      p.path.map((c) => [c.lat, c.lng] as [number, number]),
      { color: meta.color, weight: 3, opacity: 0.85, interactive: false }
    ).addTo(layer);
  }
  if (p.type === 'path' || p.type === 'path_triggered') {
    drawPathTimes(layer, p.path, p.speed, p.stops);
  }

  L.marker([a.lat, a.lng], { icon: markerIcon(meta.color, selected, meta.short, selected) })
    .on('click', onClick)
    .addTo(layer);
}

export default function MapView(props: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const pointsLayerRef = useRef<L.LayerGroup | null>(null);
  const draftLayerRef = useRef<L.LayerGroup | null>(null);
  const annotLayerRef = useRef<L.LayerGroup | null>(null);
  const zonesLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const analyticsLayerRef = useRef<L.LayerGroup | null>(null);
  const scoutLayerRef = useRef<L.LayerGroup | null>(null);
  const discoverLayerRef = useRef<L.LayerGroup | null>(null);
  const clickTimer = useRef<number | null>(null);
  // A fit asked for while the map was hidden (under the help): done once it's visible.
  const pendingFit = useRef(false);
  const stateRef = useRef(props);
  stateRef.current = props;

  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [notFound, setNotFound] = useState(false);

  // Create the map exactly once.
  useEffect(() => {
    if (mapRef.current || !containerRef.current) return;
    // fadeAnimation:false — the tile opacity fade-in is driven by a requestAnimationFrame
    // loop that React StrictMode's mount/unmount/remount can orphan in dev, leaving tiles
    // stuck at opacity 0. Disabling the fade makes tiles paint immediately at full opacity.
    const map = L.map(containerRef.current, {
      zoomControl: true,
      fadeAnimation: false,
    }).setView(
      DEFAULT_CENTER,
      DEFAULT_ZOOM
    );
    mapRef.current = map;
    // Dev only: a handle for scripted runs (the admin film in scripts/admin-film).
    if (import.meta.env.DEV) (window as unknown as { __awMap?: L.Map }).__awMap = map;

    // Re-measure whenever the container resizes: the initial flex layout settling, the
    // right-hand inspector opening/closing (which changes the map width), and window
    // resizes. Without this Leaflet keeps a stale size and tiles render offset.
    const resizeObs = new ResizeObserver(() => {
      map.invalidateSize();
      if (pendingFit.current && map.getSize().x > 0) {
        pendingFit.current = false;
        fitToPoints(map, stateRef.current.points);
      }
    });
    resizeObs.observe(containerRef.current);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    analyticsLayerRef.current = L.layerGroup().addTo(map); // heatmap, bottom of the stack
    zonesLayerRef.current = L.layerGroup().addTo(map); // under the point markers
    routeLayerRef.current = L.layerGroup().addTo(map);
    pointsLayerRef.current = L.layerGroup().addTo(map);
    scoutLayerRef.current = L.layerGroup().addTo(map); // reference pins above points
    discoverLayerRef.current = L.layerGroup().addTo(map);
    draftLayerRef.current = L.layerGroup().addTo(map);
    annotLayerRef.current = L.layerGroup().addTo(map); // the assistant's marks, on top

    // Report the visible bounds for area-based place discovery (throttled by moveend).
    const emitViewport = () => {
      const b = map.getBounds();
      stateRef.current.onViewport?.({
        south: b.getSouth(),
        west: b.getWest(),
        north: b.getNorth(),
        east: b.getEast(),
      });
    };
    map.on('moveend', emitViewport);
    map.whenReady(emitViewport);

    map.on('click', (e: L.LeafletMouseEvent) => {
      const c = toCoord(e.latlng);
      // In playtest mode a map click walks the virtual listener there instead of placing points.
      if (stateRef.current.preview) {
        stateRef.current.preview.walkTo(c);
        return;
      }
      const d = stateRef.current.draft;
      const drawing =
        (!!d && isPathType(d.type) && d.drawingPath) ||
        !!stateRef.current.drawingZone ||
        stateRef.current.routeDraft != null;
      if (drawing) {
        // Debounce so the two clicks of a double-click don't add stray vertices.
        if (clickTimer.current) window.clearTimeout(clickTimer.current);
        clickTimer.current = window.setTimeout(() => stateRef.current.onMapClick(c), 220);
      } else {
        stateRef.current.onMapClick(c);
      }
    });

    map.on('dblclick', () => {
      if (clickTimer.current) {
        window.clearTimeout(clickTimer.current);
        clickTimer.current = null;
      }
      stateRef.current.onMapDblClick();
    });

    return () => {
      resizeObs.disconnect();
      map.remove();
      mapRef.current = null;
      pointsLayerRef.current = null;
      draftLayerRef.current = null;
      annotLayerRef.current = null;
      zonesLayerRef.current = null;
      routeLayerRef.current = null;
      analyticsLayerRef.current = null;
      scoutLayerRef.current = null;
      discoverLayerRef.current = null;
    };
  }, []);

  // Draw the aggregate heatmap: warm circles, opacity by relative dwell time.
  useEffect(() => {
    const layer = analyticsLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    const cells = props.analyticsCells;
    if (!cells) return;
    const values = Object.values(cells);
    if (values.length === 0) return;
    const max = Math.max(...values);
    for (const [key, v] of Object.entries(cells)) {
      const [lat, lng] = key.split(',').map(Number);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const t = max > 0 ? Math.min(1, v / max) : 0;
      L.circle([lat, lng], {
        radius: 8,
        stroke: false,
        fillColor: '#ff6a3d',
        fillOpacity: 0.12 + t * 0.5,
        interactive: false,
      }).addTo(layer);
    }
  }, [props.analyticsCells]);

  // Draw the scout reference layer: numbered pins with the field note (+ voice note) in
  // a popup, so the author can place real points using the scouted spots as a guide.
  useEffect(() => {
    const layer = scoutLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    const wps = props.scoutWaypoints;
    if (!wps) return;
    wps.forEach((w, i) => {
      const icon = L.divIcon({
        className: 'scout-ref-wrap',
        html: `<div class="scout-ref">${i + 1}</div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });
      const noteHtml = w.note ? `<div class="scout-pop__note">${esc(w.note)}</div>` : '';
      const audioHtml = w.audioUrl
        ? `<audio controls preload="none" src="${esc(absoluteAudioUrl(w.audioUrl))}" style="width:220px"></audio>`
        : '';
      const accHtml = w.accuracy != null ? `<div class="scout-pop__acc">±${Math.round(w.accuracy)} m</div>` : '';
      L.marker([w.lat, w.lng], { icon })
        .bindPopup(`<div class="scout-pop"><b>#${i + 1}</b>${noteHtml}${audioHtml}${accHtml}</div>`)
        .addTo(layer);
    });
  }, [props.scoutWaypoints]);

  // Draw discovered candidate places as selectable pins (green teardrops); a tap toggles
  // whether the place is included when converting to audio points.
  useEffect(() => {
    const layer = discoverLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    const places = props.discoverPlaces;
    if (!places) return;
    const selected = new Set(props.selectedPlaces ?? []);
    places.forEach((p, i) => {
      const on = selected.has(i);
      const icon = L.divIcon({
        className: 'discover-pin-wrap',
        html: `<div class="discover-pin${on ? ' is-on' : ''}" title="${esc(p.name)}">${on ? '✓' : ''}</div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });
      L.marker([p.lat, p.lng], { icon })
        .bindTooltip(`${esc(p.name)} · ${esc(p.kind)}`)
        .on('click', () => stateRef.current.onTogglePlace?.(i))
        .addTo(layer);
    });
  }, [props.discoverPlaces, props.selectedPlaces]);

  // What the AI assistant is showing: numbered marks (spots, existing points, lines,
  // areas) in a colour of their own, and the map zooms to fit them.
  useEffect(() => {
    const map = mapRef.current;
    const layer = annotLayerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    const list = props.annotations;
    if (!list?.length) return;
    const bounds = L.latLngBounds([]);
    const badge = (at: L.LatLngExpression, n: number, label?: string) =>
      L.marker(at, { icon: annotIcon(n, label), interactive: false, keyboard: false, zIndexOffset: 2000 }).addTo(layer);
    list.forEach((a, i) => {
      const n = i + 1;
      if (a.kind === 'mark') {
        badge([a.at.lat, a.at.lng], n, a.label);
        bounds.extend([a.at.lat, a.at.lng]);
      } else if (a.kind === 'point') {
        const p = stateRef.current.points.find((x) => x.id === a.id);
        if (!p) return;
        const c = anchorOf(p);
        L.circleMarker([c.lat, c.lng], { radius: 18, color: ANNOT_COLOR, weight: 3, fillOpacity: 0, interactive: false }).addTo(layer);
        badge([c.lat, c.lng], n, a.label ?? p.name);
        bounds.extend([c.lat, c.lng]);
      } else if (a.kind === 'line') {
        const ll = a.path.map((c) => [c.lat, c.lng] as [number, number]);
        L.polyline(ll, { color: ANNOT_COLOR, weight: 4, opacity: 0.95, dashArray: '10 7', interactive: false }).addTo(layer);
        badge(ll[Math.floor(ll.length / 2)]!, n, a.label);
        for (const x of ll) bounds.extend(x);
      } else {
        const circle = L.circle([a.at.lat, a.at.lng], {
          radius: a.radius,
          color: ANNOT_COLOR,
          weight: 2,
          fillColor: ANNOT_COLOR,
          fillOpacity: 0.12,
          interactive: false,
        }).addTo(layer);
        // Number it on its top edge: its centre is usually a point with a mark of its own.
        const top = destinationPoint(a.at, 0, a.radius);
        badge([top.lat, top.lng], n, a.label);
        bounds.extend(circle.getBounds());
      }
    });
    if (bounds.isValid()) map.fitBounds(bounds.pad(0.3), { maxZoom: 18 });
  }, [props.annotations]);

  // The planned route: a dashed line from a filled start dot to a ringed finish. While
  // tracing, the draft line with its corners; with the route tool open, drag handles.
  useEffect(() => {
    const layer = routeLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    const draft = props.routeDraft;
    const line = draft ?? props.route;
    if (!line || line.length === 0) return;
    const latlngs = line.map((c) => [c.lat, c.lng] as [number, number]);
    L.polyline(latlngs, {
      color: ROUTE_COLOR,
      weight: 4,
      opacity: draft ? 0.95 : 0.75,
      dashArray: '10 8',
      interactive: false,
    }).addTo(layer);
    if (draft) {
      for (const ll of latlngs) {
        L.circleMarker(ll, { radius: 4, color: ROUTE_COLOR, fillColor: ROUTE_COLOR, fillOpacity: 1, interactive: false }).addTo(layer);
      }
      return;
    }
    if (props.editingRoute) {
      line.forEach((c, i) => {
        const handle = L.marker([c.lat, c.lng], { draggable: true, icon: vertexIcon(ROUTE_COLOR) });
        handle.on('dragend', () => stateRef.current.onRouteVertexDrag?.(i, toCoord(handle.getLatLng())));
        handle.addTo(layer);
      });
      return;
    }
    L.circleMarker(latlngs[0]!, { radius: 6, color: '#fff', weight: 2, fillColor: ROUTE_COLOR, fillOpacity: 1, interactive: false }).addTo(layer);
    if (latlngs.length > 1) {
      L.circleMarker(latlngs[latlngs.length - 1]!, { radius: 6, color: ROUTE_COLOR, weight: 3, fillOpacity: 0, interactive: false }).addTo(layer);
    }
  }, [props.route, props.routeDraft, props.editingRoute]);

  // Draw acoustic zones (filled polygons) + the in-progress zone outline.
  useEffect(() => {
    const layer = zonesLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    for (const z of props.zones ?? []) {
      if (z.polygon.length < 3) continue;
      L.polygon(
        z.polygon.map((c) => [c.lat, c.lng] as [number, number]),
        { color: '#3fd0c9', weight: 1.5, fillColor: '#3fd0c9', fillOpacity: 0.14 }
      )
        .bindTooltip(`${esc(z.name)} · ${esc(z.reverb)}`, { sticky: true })
        .addTo(layer);
    }
    const d = props.zoneDraft;
    if (d && d.length > 0) {
      const latlngs = d.map((c) => [c.lat, c.lng] as [number, number]);
      L.polyline([...latlngs, ...(d.length >= 3 ? [latlngs[0]!] : [])], {
        color: '#3fd0c9',
        weight: 2,
        dashArray: '5,5',
      }).addTo(layer);
      for (const c of d) {
        L.circleMarker([c.lat, c.lng], {
          radius: 4,
          color: '#3fd0c9',
          fillColor: '#3fd0c9',
          fillOpacity: 1,
        }).addTo(layer);
      }
    }
  }, [props.zones, props.zoneDraft]);

  // Playtest: a draggable virtual listener. A loop keeps the marker synced to the
  // engine (which the keyboard + click-to-walk also drive), rotates its cone to the
  // heading, scrolls the map along as it walks, and plots where every sound is right
  // now — moving ones travel their routes, and each one you can hear gets a line to
  // the listener.
  useEffect(() => {
    const map = mapRef.current;
    const preview = props.preview;
    if (!map || !preview) return;

    const ghosts = new GhostLayer(map);
    const lineLayer = L.layerGroup().addTo(map);
    const lines = new Map<string, L.Polyline>();
    const drawLive = (f: PreviewFrame) => {
      ghosts.update(
        f.sources.flatMap((s) =>
          s.position && MOVING_TYPES.has(s.type) && !s.finished
            ? [
                {
                  id: s.id,
                  type: s.type,
                  position: s.position,
                  radius: s.radius,
                  label: s.name,
                  dwelling: s.dwelling,
                  audible: s.audible,
                },
              ]
            : []
        )
      );
      // A line from the listener to every source it can hear.
      const here: [number, number] = [f.listener.lat, f.listener.lng];
      const heard = new Set<string>();
      for (const s of f.sources) {
        if (!s.position || !s.audible) continue;
        heard.add(s.id);
        const at: [number, number] = [s.position.lat, s.position.lng];
        const line = lines.get(s.id);
        if (line) line.setLatLngs([here, at]);
        else
          lines.set(
            s.id,
            L.polyline([here, at], {
              color: POINT_TYPE_META[s.type].color,
              weight: 2,
              opacity: 0.8,
              dashArray: '4 6',
              interactive: false,
            }).addTo(lineLayer)
          );
      }
      for (const [id, line] of lines) {
        if (heard.has(id)) continue;
        lineLayer.removeLayer(line);
        lines.delete(id);
      }
    };

    const marker = L.marker([preview.listener.lat, preview.listener.lng], {
      icon: listenerIcon(),
      draggable: true,
      zIndexOffset: 1000,
    }).addTo(map);
    map.setView([preview.listener.lat, preview.listener.lng], map.getZoom());

    // Dragging the listener moves it live (you hear the sweep), facing the drag.
    let dragging = false;
    marker.on('dragstart', () => {
      dragging = true;
    });
    marker.on('drag', () => preview.dragTo(toCoord(marker.getLatLng())));
    marker.on('dragend', () => {
      dragging = false;
      preview.dragTo(toCoord(marker.getLatLng()));
      preview.endDrag();
    });
    // Don't steer the camera while the author is panning or zooming by hand.
    let mapBusy = false;
    const busy = () => {
      mapBusy = true;
    };
    const idle = () => {
      mapBusy = false;
    };
    map.on('dragstart zoomstart', busy);
    map.on('dragend zoomend', idle);

    // Scroll the map just enough to keep the listener out of the edge margin. Only
    // while it moves, so panning away to look around while standing still sticks.
    const keepInView = (here: Coordinates) => {
      const size = map.getSize();
      const p = map.latLngToContainerPoint([here.lat, here.lng]);
      if (p.x < 0 || p.y < 0 || p.x > size.x || p.y > size.y) {
        // Walking again after the author panned away: bring the listener back to centre.
        map.setView([here.lat, here.lng], map.getZoom(), { animate: false });
        return;
      }
      const edge = (v: number, len: number) => {
        const m = len * FOLLOW_MARGIN;
        return v < m ? v - m : v > len - m ? v - (len - m) : 0;
      };
      const dx = Math.round(edge(p.x, size.x));
      const dy = Math.round(edge(p.y, size.y));
      if (dx !== 0 || dy !== 0) map.panBy([dx, dy], { animate: false });
    };

    let raf = 0;
    let lastFollow = 0;
    let lastListener = preview.listener;
    const loop = (now: number) => {
      const here = preview.listener;
      if (!dragging) marker.setLatLng([here.lat, here.lng]);
      const cone = marker.getElement()?.querySelector<HTMLElement>('.aw-listener__cone');
      if (cone) cone.style.transform = `rotate(${preview.heading}deg)`;
      if (preview.lastFrame) drawLive(preview.lastFrame);
      if (here !== lastListener && !dragging && !mapBusy && now - lastFollow >= FOLLOW_MIN_MS) {
        lastListener = here;
        lastFollow = now;
        keepInView(here);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      map.off('dragstart zoomstart', busy);
      map.off('dragend zoomend', idle);
      marker.remove();
      ghosts.remove();
      lineLayer.remove();
    };
  }, [props.preview]);

  // Redraw existing points (hiding the one being edited, shown as the draft).
  useEffect(() => {
    const layer = pointsLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    const hideId = props.draft?.editingId ?? null;
    const selected = new Set(props.selectedIds ?? []);
    for (const p of props.points) {
      if (hideId && p.id === hideId) continue;
      const id = p.id;
      drawPoint(
        layer,
        p,
        () => {
          const s = stateRef.current;
          // Playtesting: clicking a point walks the listener over to it.
          if (s.preview) s.preview.walkTo(anchorOf(p));
          else if (s.multiSelect) s.onToggleSelect?.(id);
          else s.onSelectPoint(id);
        },
        selected.has(id)
      );
    }
    // "Next sound" links: a dashed arrow from each point to the one(s) it leads to.
    const byId = new Map(props.points.map((p) => [p.id, p]));
    for (const p of props.points) {
      for (const id of p.next ?? []) {
        const target = byId.get(id);
        if (!target || target === p) continue;
        const a = anchorOf(p);
        const b = anchorOf(target);
        L.polyline(
          [
            [a.lat, a.lng],
            [b.lat, b.lng],
          ],
          { color: FLOW_COLOR, weight: 2, opacity: 0.75, dashArray: '2 6', interactive: false }
        ).addTo(layer);
        // Arrowhead two-thirds of the way along, turned to the bearing.
        const at: [number, number] = [a.lat + (b.lat - a.lat) * 0.66, a.lng + (b.lng - a.lng) * 0.66];
        L.marker(at, { icon: flowArrowIcon(calculateBearing(a, b)), interactive: false, keyboard: false }).addTo(layer);
      }
    }
  }, [props.points, props.draft?.editingId, props.selectedIds, props.multiSelect]);

  // Redraw the live draft geometry.
  useEffect(() => {
    const layer = draftLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    const d = props.draft;
    if (!d) return;

    const meta = POINT_TYPE_META[d.type];
    const radius = draftAudibleRadius(d);
    const isTrigger = d.type === 'follow_user' || d.type === 'path_triggered';

    if (isPathType(d.type)) {
      if (d.path.length === 0) return;
      L.polyline(
        d.path.map((c) => [c.lat, c.lng] as [number, number]),
        { color: ACCENT, weight: 3, dashArray: d.drawingPath ? '6 6' : undefined, interactive: false }
      ).addTo(layer);
      if ((d.type === 'path' || d.type === 'path_triggered') && !d.drawingPath) {
        drawPathTimes(layer, d.path, d.speed, d.stops);
      }
      const start = d.path[0]!;
      if (radius > 0) {
        L.circle([start.lat, start.lng], {
          radius,
          color: ACCENT,
          weight: 1.5,
          fillColor: meta.color,
          fillOpacity: 0.1,
          dashArray: isTrigger ? '6 6' : undefined,
          interactive: false,
        }).addTo(layer);
      }
      d.path.forEach((c, i) => {
        const handle = L.marker([c.lat, c.lng], { draggable: true, icon: vertexIcon() });
        handle.on('dragend', () =>
          stateRef.current.onPathVertexDrag(i, toCoord(handle.getLatLng()))
        );
        handle.addTo(layer);
      });
      return;
    }

    if (!d.center) return;
    const draftDir = d.type === 'static' && d.directional && d.spread > 0 && d.spread < 360;
    if (radius > 0 && draftDir) {
      L.polygon(
        sectorPolygon(d.center, radius, d.facing, d.spread).map(
          (c) => [c.lat, c.lng] as [number, number]
        ),
        { color: ACCENT, weight: 1.5, fillColor: meta.color, fillOpacity: 0.12, interactive: false }
      ).addTo(layer);
    } else if (radius > 0) {
      L.circle([d.center.lat, d.center.lng], {
        radius,
        color: ACCENT,
        weight: 1.5,
        fillColor: meta.color,
        fillOpacity: 0.1,
        dashArray: isTrigger ? '6 6' : undefined,
        interactive: false,
      }).addTo(layer);
    }
    if (d.type === 'static_circling') {
      L.circle([d.center.lat, d.center.lng], {
        radius: d.circleRadius,
        color: ACCENT,
        weight: 1,
        fill: false,
        dashArray: '3 6',
        interactive: false,
      }).addTo(layer);
    }
    const marker = L.marker([d.center.lat, d.center.lng], {
      draggable: true,
      icon: markerIcon(ACCENT, true, meta.short),
    });
    marker.on('dragend', () => stateRef.current.onAnchorDrag(toCoord(marker.getLatLng())));
    marker.addTo(layer);
  }, [props.draft]);

  // Fit the view whenever the caller bumps the token (course changes / loads).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    // A hidden map has no size to fit to — fit when it's shown instead.
    if (map.getSize().x === 0) {
      pendingFit.current = true;
      return;
    }
    fitToPoints(map, stateRef.current.points);
  }, [props.fitToken]);

  // Free the double-click for finishing a path or zone while drawing.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const d = props.draft;
    const drawing =
      (!!d && isPathType(d.type) && d.drawingPath) || !!props.drawingZone || props.routeDraft != null;
    if (drawing) map.doubleClickZoom.disable();
    else map.doubleClickZoom.enable();
  }, [props.draft, props.drawingZone, props.routeDraft]);

  // Geocode a place name via Nominatim and recentre the map on the first hit.
  const goToPlace = async (e: FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    const map = mapRef.current;
    if (!q || !map || searching) return;
    setSearching(true);
    setNotFound(false);
    try {
      const res = await fetch(
        'https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' + encodeURIComponent(q)
      );
      const hits = (await res.json()) as { lat: string; lon: string }[];
      const hit = hits[0];
      if (hit) map.setView([+hit.lat, +hit.lon], 16);
      else setNotFound(true);
    } catch {
      setNotFound(true);
    } finally {
      setSearching(false);
    }
  };

  const d = props.draft;
  const placing = !!d && (isPathType(d.type) ? d.drawingPath : true);

  return (
    <div className={`mapwrap${placing ? ' mapwrap--placing' : ''}`}>
      {/* The Leaflet container keeps a stable className — Leaflet appends its own
          classes (leaflet-container, etc.) and React must never overwrite them. */}
      <div ref={containerRef} className="map" />

      {/* Place search — stop pointer/click events so they never reach the map. */}
      <form
        className="map-search"
        onSubmit={goToPlace}
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <input
          className="map-search__input"
          type="text"
          placeholder="Go to place…"
          value={query}
          onChange={(e) => {
            setQuery(e.currentTarget.value);
            setNotFound(false);
          }}
        />
        <button type="submit" className="map-search__btn" disabled={searching || !query.trim()}>
          {searching ? '…' : 'Go'}
        </button>
        {notFound && <span className="map-search__hint">Not found</span>}
      </form>

      {props.annotations && props.annotations.length > 0 && (
        <div
          className="map-annot-bar"
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <span>
            ✨ Shown by the assistant ({props.annotations.length})
          </span>
          <button type="button" className="btn btn-ghost small" onClick={() => props.onClearAnnotations?.()}>
            Clear
          </button>
        </div>
      )}

      <div className="legend">
        <div className="legend-head">
          Map
          <HelpLink to="kartan/symboler" label="kartans symboler" />
        </div>
        {POINT_TYPE_ORDER.map((t) => (
          <div key={t} className="legend-row">
            <span className="dot" style={{ background: POINT_TYPE_META[t].color }} />
            {POINT_TYPE_META[t].label}
          </div>
        ))}
      </div>
    </div>
  );
}
