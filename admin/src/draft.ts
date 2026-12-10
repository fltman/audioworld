import type {
  AudioPoint,
  AudioPointInput,
  AudioSource,
  Coordinates,
  FollowMode,
  PathEndBehavior,
  PathStop,
  PlaybackOptions,
  PointType,
  SyncMode,
} from '@audioworld/shared';
import { DEFAULT_PLAYBACK } from '@audioworld/shared';
import { isPathType } from './pointTypes';

/**
 * A flat, editable working copy of an audio point. It holds every possible
 * field so the form can switch types freely; `draftToInput` narrows it back to
 * the correct discriminated-union member on save.
 */
export interface DraftState {
  /** Unique per opened draft, so slow work (a render, an upload) that finishes after the
   *  author has moved to another point can tell it no longer applies. */
  uid: string;
  /** Id of the point being edited, or null for a brand-new point. */
  editingId: string | null;
  /** updatedAt of the saved point this draft was opened from (null for a new point). */
  baseUpdatedAt: string | null;
  courseId: string;
  type: PointType;
  name: string;
  audio: AudioSource;
  volume: number;
  playback: PlaybackOptions;
  /** Seconds of silence between loop iterations (0 = seamless). */
  loopGapSec: number;
  /** Individual (per-device) vs global (shared, server-synced) timing. */
  sync: SyncMode;
  /** Global anchor (epoch ms); undefined lets the server set it to "now" on save. */
  startAt?: number;
  /** Anchor for single-anchor types. */
  center: Coordinates | null;
  /** Vertices for path types. */
  path: Coordinates[];
  /** Guided-tour stops (dwell + optional clip) for `path`. */
  stops: PathStop[];
  /** Existing points folded into this path while drawing — deleted when the path saves. */
  absorbedIds: string[];
  /** True while the user is still adding path vertices. */
  drawingPath: boolean;
  radius: number;
  circleRadius: number;
  speed: number;
  initialRadius: number;
  triggerRadius: number;
  /** Static hold-still reveal (s) + flee-on-move. */
  stillSec: number;
  fleeOnMove: boolean;
  endBehavior: PathEndBehavior;
  /** Wait-for-listener leash + toggle (path / path_triggered). */
  waitForListener: boolean;
  waitRadius: number;
  /** False when the saved point has no waitRadius (the runtime then leashes at the audible /
   *  trigger radius): the form shows that value but doesn't save it unless it's edited. */
  waitRadiusSet: boolean;
  /** Show a compass arrow + distance in the client (path / path_triggered). */
  showWayfinding: boolean;
  /** Directional audibility wedge (static / path / path_triggered). */
  directional: boolean;
  facing: number;
  spread: number;
  /** Assigned guide — its idle sound becomes this point's travelling audio (path types). */
  characterId: string;
  /** follow_user behavior + per-mode params. */
  mode: FollowMode;
  maxSpeed: number;
  disengageDistance: number;
  followRadius: number;
  followSpeed: number;
  /** Height in metres above the listener (+up / -down); 0 = level. */
  height: number;
  /** Off the listener's screen, still heard. */
  hidden: boolean;
  /** Point ids to head for after this one (the listener's radar + map show them). */
  next: string[];
  /** Story flags this point sets / requires (comma-separated text). */
  setsFlags: string;
  requiresFlags: string;
  /** Exclusive-choice group (crossroads) — siblings lock each other. */
  flagGroup: string;
}

const NUMERIC_DEFAULTS = {
  radius: 50,
  circleRadius: 30,
  speed: 2,
  initialRadius: 30,
  triggerRadius: 40,
  waitRadius: 60,
  maxSpeed: 1.5,
  disengageDistance: 80,
  followRadius: 8,
  followSpeed: 2,
  height: 0,
  hidden: false,
  next: [],
  stillSec: 0,
  facing: 0,
  spread: 180,
};

/** Non-numeric draft fields shared by freshDraft + pointToDraft's base. */
const FLAG_DEFAULTS = {
  waitForListener: false,
  waitRadiusSet: true,
  showWayfinding: false,
  fleeOnMove: false,
  directional: false,
  characterId: '',
  mode: 'attach' as FollowMode,
};

/** Parse "OLD-LADY, KEY" -> ["OLD-LADY","KEY"]. */
const parseFlags = (s: string): string[] =>
  s.split(',').map((f) => f.trim()).filter((f) => f.length > 0);

/** Directional-wedge draft fields read back from a stored point. */
const directionalDraft = (p: {
  facing?: number;
  spread?: number;
}): { directional: boolean; facing: number; spread: number } => ({
  directional: p.spread != null && p.spread < 360,
  facing: p.facing ?? 0,
  spread: p.spread ?? NUMERIC_DEFAULTS.spread,
});

/** Emit facing/spread only when the wedge is actually on + limited (else omit = omni). */
const dirFields = (d: DraftState): { facing?: number; spread?: number } =>
  d.directional && d.spread > 0 && d.spread < 360
    ? { facing: ((d.facing % 360) + 360) % 360, spread: d.spread }
    : {};

export function freshDraft(type: PointType, courseId: string): DraftState {
  return {
    uid: crypto.randomUUID(),
    editingId: null,
    baseUpdatedAt: null,
    courseId,
    type,
    name: '',
    audio: { kind: 'url', url: '' },
    volume: 1,
    playback: { ...DEFAULT_PLAYBACK },
    sync: 'individual',
    center: null,
    path: [],
    stops: [],
    absorbedIds: [],
    drawingPath: isPathType(type),
    ...NUMERIC_DEFAULTS,
    // The static jumpscare shares the triggerRadius field but starts off (0).
    triggerRadius: type === 'static' ? 0 : NUMERIC_DEFAULTS.triggerRadius,
    loopGapSec: 0,
    endBehavior: 'loop',
    ...FLAG_DEFAULTS,
    setsFlags: '',
    requiresFlags: '',
    flagGroup: '',
  };
}

export function pointToDraft(point: AudioPoint): DraftState {
  const base: DraftState = {
    uid: crypto.randomUUID(),
    editingId: point.id,
    baseUpdatedAt: point.updatedAt ?? null,
    courseId: point.courseId,
    type: point.type,
    name: point.name,
    audio: { ...point.audio },
    volume: point.volume,
    playback: { ...point.playback },
    loopGapSec: point.playback.loopGapSec ?? 0,
    sync: point.sync,
    startAt: point.startAt,
    center: null,
    path: [],
    stops: [],
    absorbedIds: [],
    drawingPath: false,
    ...NUMERIC_DEFAULTS,
    endBehavior: 'loop',
    ...FLAG_DEFAULTS,
    height: point.height ?? 0,
    hidden: point.hidden ?? false,
    next: point.next ?? [],
    setsFlags: (point.setsFlags ?? []).join(', '),
    requiresFlags: (point.requiresFlags ?? []).join(', '),
    flagGroup: point.flagGroup ?? '',
  };

  switch (point.type) {
    case 'static':
      return {
        ...base,
        ...directionalDraft(point),
        center: point.center,
        radius: point.radius,
        triggerRadius: point.triggerRadius ?? 0,
        stillSec: point.stillSec ?? 0,
        fleeOnMove: point.fleeOnMove ?? false,
      };
    case 'static_circling':
      return {
        ...base,
        center: point.center,
        circleRadius: point.circleRadius,
        speed: point.speed,
        radius: point.radius,
      };
    case 'path':
      return {
        ...base,
        ...directionalDraft(point),
        path: [...point.path],
        stops: point.stops ? point.stops.map((s) => ({ ...s })) : [],
        radius: point.radius,
        speed: point.speed,
        endBehavior: point.endBehavior,
        waitForListener: point.waitForListener ?? false,
        waitRadius: point.waitRadius ?? point.radius,
        waitRadiusSet: point.waitRadius != null,
        showWayfinding: point.showWayfinding ?? false,
        characterId: point.characterId ?? '',
      };
    case 'follow_user':
      return {
        ...base,
        center: point.center,
        initialRadius: point.initialRadius,
        mode: point.mode ?? 'attach',
        maxSpeed: point.maxSpeed ?? NUMERIC_DEFAULTS.maxSpeed,
        disengageDistance: point.disengageDistance ?? NUMERIC_DEFAULTS.disengageDistance,
        followRadius: point.followRadius ?? NUMERIC_DEFAULTS.followRadius,
        followSpeed: point.followSpeed ?? NUMERIC_DEFAULTS.followSpeed,
      };
    case 'path_triggered':
      return {
        ...base,
        ...directionalDraft(point),
        path: [...point.path],
        stops: point.stops ? point.stops.map((s) => ({ ...s })) : [],
        triggerRadius: point.triggerRadius,
        speed: point.speed,
        endBehavior: point.endBehavior,
        waitForListener: point.waitForListener ?? false,
        waitRadius: point.waitRadius ?? point.triggerRadius,
        waitRadiusSet: point.waitRadius != null,
        showWayfinding: point.showWayfinding ?? false,
        characterId: point.characterId ?? '',
      };
  }
}

/** The anchor coordinate a draft is drawn at (its center / path start), or null. */
export function draftAnchor(d: DraftState): Coordinates | null {
  return isPathType(d.type) ? d.path[0] ?? null : d.center;
}

/** The audible/trigger radius currently relevant to a draft (for the preview ring). */
export function draftAudibleRadius(d: DraftState): number {
  switch (d.type) {
    case 'static':
    case 'static_circling':
    case 'path':
      return d.radius;
    case 'follow_user':
      return d.initialRadius;
    case 'path_triggered':
      return d.triggerRadius;
  }
}

export type DraftResult =
  | { input: AudioPointInput }
  | { error: string };

/** Validate a draft and narrow it to the API payload, or report why it can't be saved. */
export function draftToInput(d: DraftState): DraftResult {
  const name = d.name.trim();
  if (!name) return { error: 'Name is required.' };
  // url may be empty: a not-yet-voiced point (e.g. a discovered place awaiting narration)
  // is a valid draft. flightCheck flags it and publish stays blocked until it's voiced, so
  // editing/moving/cloning such a point must not be blocked here.
  const url = d.audio.url.trim();

  const common = {
    courseId: d.courseId,
    name,
    audio: { ...d.audio, url },
    // loopGapSec lives in its own draft field; carry it into playback only when set.
    playback: { ...d.playback, loopGapSec: d.loopGapSec > 0 ? d.loopGapSec : undefined },
    volume: d.volume,
    sync: d.sync,
    startAt: d.startAt,
    setsFlags: parseFlags(d.setsFlags),
    requiresFlags: parseFlags(d.requiresFlags),
    ...(d.height ? { height: d.height } : {}),
    ...(d.hidden ? { hidden: true } : {}),
    ...(d.next.length ? { next: d.next } : {}),
    ...(d.flagGroup.trim() ? { flagGroup: d.flagGroup.trim() } : {}),
  };

  switch (d.type) {
    case 'static':
      if (!d.center) return { error: 'Click the map to place the center.' };
      return {
        input: {
          ...common,
          type: 'static',
          center: d.center,
          radius: d.radius,
          ...(d.triggerRadius > 0 ? { triggerRadius: d.triggerRadius } : {}),
          ...(d.stillSec > 0 ? { stillSec: d.stillSec } : {}),
          ...(d.fleeOnMove ? { fleeOnMove: true } : {}),
          ...dirFields(d),
        },
      };
    case 'static_circling':
      if (!d.center) return { error: 'Click the map to place the center.' };
      return {
        input: {
          ...common,
          type: 'static_circling',
          center: d.center,
          circleRadius: d.circleRadius,
          speed: d.speed,
          radius: d.radius,
        },
      };
    case 'path':
      if (d.path.length < 2) return { error: 'Draw at least two path points.' };
      return {
        input: {
          ...common,
          type: 'path',
          path: d.path,
          stops: d.stops.filter(
            (s) => s.index < d.path.length && (s.dwellSec > 0 || !!s.audio?.url || !!s.facts?.trim())
          ),
          radius: d.radius,
          speed: d.speed,
          endBehavior: d.endBehavior,
          waitForListener: d.waitForListener,
          ...(d.waitRadiusSet ? { waitRadius: d.waitRadius } : {}),
          showWayfinding: d.showWayfinding,
          ...(d.characterId ? { characterId: d.characterId } : {}),
          ...dirFields(d),
        },
      };
    case 'follow_user':
      if (!d.center) return { error: 'Click the map to place the start point.' };
      return {
        input: {
          ...common,
          type: 'follow_user',
          center: d.center,
          initialRadius: d.initialRadius,
          mode: d.mode,
          maxSpeed: d.maxSpeed,
          disengageDistance: d.disengageDistance,
          followRadius: d.followRadius,
          followSpeed: d.followSpeed,
        },
      };
    case 'path_triggered':
      if (d.path.length < 2) return { error: 'Draw at least two path points.' };
      return {
        input: {
          ...common,
          type: 'path_triggered',
          path: d.path,
          stops: d.stops.filter(
            (s) => s.index < d.path.length && (s.dwellSec > 0 || !!s.audio?.url || !!s.facts?.trim())
          ),
          triggerRadius: d.triggerRadius,
          speed: d.speed,
          endBehavior: d.endBehavior,
          waitForListener: d.waitForListener,
          ...(d.waitRadiusSet ? { waitRadius: d.waitRadius } : {}),
          showWayfinding: d.showWayfinding,
          ...(d.characterId ? { characterId: d.characterId } : {}),
          ...dirFields(d),
        },
      };
  }
}
