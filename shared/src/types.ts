/**
 * AudioWorld shared domain types — the single source of truth shared by
 * server, admin and client. Keep this file dependency-free.
 */

/** Geographic coordinate (WGS84). */
export interface Coordinates {
  lat: number;
  lng: number;
}

/** The five kinds of audio point. */
export type PointType =
  | 'static'
  | 'static_circling'
  | 'path'
  | 'follow_user'
  | 'path_triggered';

/** What happens when a moving source reaches the end of its path. */
export type PathEndBehavior = 'loop' | 'reverse' | 'stop';

/** Where the audio comes from. */
export type AudioSourceKind = 'url' | 'upload';

/**
 * How a point's motion + audio timing is clocked.
 * - individual: each device clocks the source from when it entered the experience
 *               (and triggers per-user). The default — every user gets their own run.
 * - global:     all devices clock the source from a shared, server-synced wall clock
 *               anchored at `startAt`, so a moving source is in the same world position
 *               AND at the same point in its audio loop for everyone. A shared guide.
 *               Only meaningful for the continuously-moving types (path, static_circling).
 */
export type SyncMode = 'individual' | 'global';

/**
 * Playback options (per the spec).
 * - loop:      keep looping while audible
 * - stopAfter: play once, then stay silent even if still in range (until re-armed)
 * - reload:    restart from 0 every time the user re-enters the audible range
 */
export interface PlaybackOptions {
  loop: boolean;
  stopAfter: boolean;
  reload: boolean;
  /** Seconds of silence to wait between loop iterations when `loop` is true
   *  (0/undefined = seamless, the default). */
  loopGapSec?: number;
}

/** An alternate-language recording of a clip, chosen by the listener's device language. */
export interface LocalizedClip {
  /** BCP-47 language tag, e.g. "sv", "en", "de". Matched on the primary subtag. */
  lang: string;
  kind: AudioSourceKind;
  url: string;
  title?: string;
}

/** The audio media backing a point (URL or uploaded file, both resolve to `url`). */
export interface AudioSource {
  kind: AudioSourceKind;
  /** Resolved URL. For uploads this is a server path like `/uploads/<file>.mp3`. */
  url: string;
  title?: string;
  description?: string;
  tags?: string[];
  /**
   * Alternate-language recordings. The client plays the one matching the listener's
   * device language (falling back to this default `url`), so one course can narrate in
   * several languages without duplicating points.
   */
  variants?: LocalizedClip[];
}

/** Fields common to every audio point. */
export interface BaseAudioPoint {
  id: string;
  courseId: string;
  name: string;
  type: PointType;
  audio: AudioSource;
  playback: PlaybackOptions;
  /** Maximum gain 0..1 at the source. */
  volume: number;
  /** Individual (per-device) or global (shared, server-synced) timing. */
  sync: SyncMode;
  /** For global points: epoch ms when the shared motion/audio clock starts (t=0). */
  startAt?: number;
  /** Height in metres relative to the listener (+up, -down). 0/absent = level. Drives
   *  elevation: walk under a raised source and it swings overhead. */
  height?: number;
  /** Kept off the listener's screen — no radar blip, map marker or wayfinding cue — yet
   *  still heard: a sound meant to surprise, or to feel unseen. Absent = shown. */
  hidden?: boolean;
  /** The sound(s) to head for after this one, by point id. Once the listener has heard
   *  this point, their radar and map point to these (several = a choice of ways). */
  next?: string[];
  /**
   * Story flags this point RAISES on the visitor's device the first time it is
   * heard/reached (e.g. ["OLD-LADY"]). Other points can gate on them.
   */
  setsFlags?: string[];
  /**
   * Story flags REQUIRED for this point to activate. Until every listed flag has
   * been raised, the point stays inert — silent and untriggerable. This is what
   * turns a course into a branching adventure (visit A → unlocks B).
   */
  requiresFlags?: string[];
  /**
   * Exclusive-choice group. Points sharing a `flagGroup` are mutually exclusive: the
   * first one you reach commits its flags and permanently LOCKS the others' flags for
   * this run (a locked flag can never be raised, so anything requiring it stays inert).
   * A crossroads — you commit to a branch by which way you walk, and can't hear the
   * road not taken until you replay.
   */
  flagGroup?: string;
  createdAt: string;
  updatedAt: string;
}

/** Fixed point; audible when the user is within `radius`. */
export interface StaticPoint extends BaseAudioPoint {
  type: 'static';
  center: Coordinates;
  radius: number;
  /**
   * Optional jumpscare trigger. When set (> 0) the point is SILENT until the user
   * comes within `triggerRadius` of `center`; it then arms and becomes audible
   * within its normal `radius`. Pair with "Play once" (stopAfter) for a one-shot
   * scare. Absent/0 = always audible within `radius`, as normal.
   */
  triggerRadius?: number;
  /**
   * "Hold still" reveal: within the audible radius, the point stays silent until the
   * listener has stood still (below walking pace) for this many seconds — then the
   * deer steps out / the confession begins. 0/absent = normal.
   */
  stillSec?: number;
  /**
   * Fragile presence: audible only while the listener is still; take a step and it
   * flees (goes silent) until you settle again.
   */
  fleeOnMove?: boolean;
  /**
   * Directional audibility. With `spread` < 360 the sound only radiates into a wedge:
   * `facing` is the compass bearing (° from north) it points and `spread` is the wedge's
   * full angular width (°). A listener outside the wedge doesn't hear it — e.g. a source
   * against a building, audible on the street side but not behind it. Omitted = all around.
   */
  facing?: number;
  spread?: number;
}

/** Source that orbits `center` at `circleRadius`, moving `speed` m/s along the circle. */
export interface StaticCirclingPoint extends BaseAudioPoint {
  type: 'static_circling';
  center: Coordinates;
  circleRadius: number;
  speed: number;
  /** Audible radius from the *moving* source. */
  radius: number;
}

/**
 * A stop along a path: the source pauses at a vertex and (optionally) plays its
 * own clip — a guided-tour waypoint. `dwellSec` should be >= the clip length so
 * the narration finishes before the guide moves on (the admin shows arrival times
 * to help set this).
 */
export interface PathStop {
  /** Index of the path vertex this stop sits on (0..path.length-1). */
  index: number;
  /** Seconds the source pauses here. */
  dwellSec: number;
  /** Clip played once during the dwell; if omitted, the traveling audio continues. */
  audio?: AudioSource;
  /** Source facts/knowledge this stop's narration is written from (authoring aid; the
   *  spoken monologue is generated from it, not played directly). */
  facts?: string;
  /** Guide whose persona + voice narrates this stop; absent = the path's own guide. */
  characterId?: string;
}

/** Source that travels a polyline at `speed` m/s, optionally pausing at stops. */
export interface PathAudioPoint extends BaseAudioPoint {
  type: 'path';
  path: Coordinates[];
  /** Guided-tour waypoints (pause + optional narration). Empty/absent = plain path. */
  stops?: PathStop[];
  radius: number;
  speed: number;
  endBehavior: PathEndBehavior;
  /**
   * "Wait for the listener": the source only advances along the path while the user
   * is within `waitRadius` (a leash, typically wider than the audible radius). Step
   * outside it and the source pauses in place until you come back — so a guide never
   * runs off without you. Forces individual timing.
   */
  waitForListener?: boolean;
  /** Leash radius (m) for `waitForListener`. Absent = use the audible `radius`. */
  waitRadius?: number;
  /** When true the client shows a compass arrow + distance to the source (wayfinding). */
  showWayfinding?: boolean;
  /** Directional audibility (see StaticPoint.facing/spread) — the travelling sound only
   *  radiates into a wedge facing an absolute compass bearing. Omitted = all around. */
  facing?: number;
  spread?: number;
  /** The guide (character) driving this path: its idle sound is this point's travelling
   *  audio and its voice narrates the stops. Reference only; the audio is already copied
   *  onto the point. */
  characterId?: string;
}

/**
 * How a `follow_user` source behaves once the user has triggered it.
 * - attach:     rides right on top of the user, always audible (the original behavior).
 * - chase:      pursues the user at up to `maxSpeed`; outrun it and you hear it fall
 *               behind, get more than `disengageDistance` ahead and it gives up + goes silent.
 * - orbit:      circles the moving user at `followRadius`, `followSpeed` m/s.
 * - sideToSide: sweeps from the user's left side to their right at `followRadius`.
 */
export type FollowMode = 'attach' | 'chase' | 'orbit' | 'sideToSide';

/** Sits at `center` until the user enters `initialRadius`; then it follows the user. */
export interface FollowUserPoint extends BaseAudioPoint {
  type: 'follow_user';
  center: Coordinates;
  initialRadius: number;
  /** Follow behavior; absent = 'attach' (the original glued-on-top behavior). */
  mode?: FollowMode;
  /** chase: metres/second the pursuer can move toward the user. */
  maxSpeed?: number;
  /** chase: give-up distance (m) — the pursuer stops + goes silent once the user is this far ahead. */
  disengageDistance?: number;
  /** orbit/sideToSide: distance (m) the source holds from the user. */
  followRadius?: number;
  /** orbit/sideToSide: metres/second around the user (orbit) / sweep rate (sideToSide). */
  followSpeed?: number;
}

/** Rests at the path start until the user comes within `triggerRadius`, then travels the path. */
export interface PathTriggeredPoint extends BaseAudioPoint {
  type: 'path_triggered';
  path: Coordinates[];
  /** Guided-tour waypoints (pause + optional narration), timed from the trigger moment. */
  stops?: PathStop[];
  triggerRadius: number;
  speed: number;
  endBehavior: PathEndBehavior;
  /** "Wait for the listener" — see PathAudioPoint. The source pauses along the path
   *  whenever the user steps outside `waitRadius`, resuming when they return. */
  waitForListener?: boolean;
  /** Leash radius (m) for `waitForListener`. Absent = use `triggerRadius`. */
  waitRadius?: number;
  /** When true the client shows a compass arrow + distance to the source (wayfinding). */
  showWayfinding?: boolean;
  /** Directional audibility (see StaticPoint.facing/spread) — the travelling sound only
   *  radiates into a wedge facing an absolute compass bearing. Omitted = all around. */
  facing?: number;
  spread?: number;
  /** The guide (character) driving this path: its idle sound is this point's travelling
   *  audio and its voice narrates the stops. Reference only; the audio is already copied
   *  onto the point. */
  characterId?: string;
}

/** Discriminated union over `type`. */
export type AudioPoint =
  | StaticPoint
  | StaticCirclingPoint
  | PathAudioPoint
  | FollowUserPoint
  | PathTriggeredPoint;

/** Reverb character of an acoustic zone — maps to a synthesized impulse response. */
export type ReverbCharacter = 'room' | 'hall' | 'cathedral' | 'tunnel' | 'outdoor';

/**
 * A polygonal region that colours the whole soundscape while the listener is inside
 * it: a reverb tail (its `reverb` character at `wet` strength) and an optional diffuse
 * ambient bed. Walking under the bridge floods everything with reverb; stepping into
 * the chapel hushes and lengthens every tail.
 */
export interface AcousticZone {
  id: string;
  name: string;
  /** Polygon vertices (>= 3), in order. */
  polygon: Coordinates[];
  reverb: ReverbCharacter;
  /** Reverb send strength 0..1. */
  wet: number;
  /** Optional looping, non-spatialized ambient bed heard throughout the zone. */
  ambienceUrl?: string;
  /** Ambient bed loudness 0..1. */
  ambienceVolume?: number;
}

/** A collection of audio points that form one experience. */
export interface Course {
  id: string;
  name: string;
  description?: string;
  /** Cover image (an `/uploads/...` path or an https URL) shown on the course's start page. */
  imageUrl?: string;
  /** Authoring notes — the idea behind the walk: premise, mood, arc, audience. Never shown
   *  to listeners; it briefs authors and the admin's AI assistant. */
  idea?: string;
  /** Authoring notes — background research the walk draws on: history, facts, sources. */
  backgroundInfo?: string;
  /** The superuser who owns/authored this course (null for legacy/admin-created). */
  ownerId?: string | null;
  /** Readable short name, unique per owner: the course is shared as `<site>/<ownerUsername>/<slug>`. */
  slug?: string;
  /** The owner's username (read-only; part of the course's address). */
  ownerUsername?: string | null;
  /** The old site-wide address (`<site>/<legacySlug>`) a course had before user addresses. */
  legacySlug?: string | null;
  /** Acoustic zones (reverb + ambient beds) painted over the course area. */
  zones?: AcousticZone[];
  /** The route listeners are meant to walk, start to finish: drawn on their map to help
   *  them find their way, and a guide for the admin's AI assistant when placing points. */
  route?: Coordinates[];
  /**
   * When true, the client always shows a compass cue + distance to the course's
   * start point (the first point, or its first path vertex). If that first point is
   * a moving guide, the cue also shows an ETA for when it returns to the start.
   */
  showStartWayfinding?: boolean;
  /**
   * "Eyes-up" mode: the client hides the radar/map and navigates by a spatialized
   * sonar ping toward the nearest not-yet-heard point (faster the closer you are),
   * with an arrival earcon — so the phone can stay in a pocket.
   */
  eyesUp?: boolean;
  /** When the course was last published (frozen for listeners), or null/absent if never. */
  publishedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** The frozen, playable snapshot stored when a course is published. */
export interface PublishedSnapshot {
  name: string;
  description?: string;
  imageUrl?: string;
  showStartWayfinding?: boolean;
  eyesUp?: boolean;
  zones?: AcousticZone[];
  route?: Coordinates[];
  points: AudioPoint[];
  publishedAt: string;
}

/** What a listener gets for a course: the published snapshot as a playable course + points. */
export interface PublishedCourse {
  course: Course;
  points: AudioPoint[];
  /** True when this is the frozen published version (false = live-draft fallback). */
  published: boolean;
}

/**
 * Anonymous, aggregate-only course analytics. No individual tracks or device ids are
 * ever stored — only running sums, so a single person's path can't be reconstructed.
 */
export interface CourseAnalytics {
  /** Coarse ~11 m grid cell "lat,lng" (4 dp) → total seconds dwelt across all sessions. */
  cells: Record<string, number>;
  /** Point id → number of sessions that heard it (funnel). */
  reached: Record<string, number>;
  /** Total sessions counted. */
  sessions: number;
}

/** What a client posts once, anonymously, at the end of a listening session. */
export interface AnalyticsReport {
  /** This session's grid cells → seconds dwelt. */
  cells: Record<string, number>;
  /** Point ids heard at least once this session. */
  reached: string[];
}

/** Severity of a pre-publish flight-check finding. */
export type FlightSeverity = 'error' | 'warning';

/** One issue found by the pre-publish flight check / flag linter. */
export interface FlightIssue {
  severity: FlightSeverity;
  message: string;
  /** The offending point, when the issue is point-specific. */
  pointId?: string;
}

/**
 * User role.
 * - basic:     registered, no authoring privileges yet (awaiting promotion).
 * - superuser: creates and manages their OWN courses + points.
 * - admin:     manages ALL courses + points, and user accounts/roles.
 */
export type Role = 'basic' | 'superuser' | 'admin';

/** An account (never carries the password hash to the client). */
export interface User {
  id: string;
  email: string;
  role: Role;
  /** Public name; the user's walks are shared at `<site>/<username>/<slug>`. */
  username: string | null;
  createdAt: string;
  /** May use the site's own AI keys when they have none of their own (admins always may). */
  houseKeys?: boolean;
  /** Set when an admin has suspended the account (it can't sign in; its walks are hidden). */
  disabledAt?: string | null;
  /** Per-user storage cap in MB; null = the site default (admins are unlimited). */
  storageQuotaMb?: number | null;
  /** Has confirmed their email address (needed to publish). */
  emailVerified?: boolean;
}

/** A listener's report about a published walk. */
export type ReportReason = 'copyright' | 'offensive' | 'dangerous' | 'privacy' | 'other';

/** A report as admins see it. */
export interface CourseReport {
  id: string;
  courseId: string | null;
  courseName: string | null;
  coursePath: string | null;
  coursePublished: boolean;
  ownerUsername: string | null;
  reason: ReportReason;
  details: string | null;
  contact: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

/** A public author page: the author's published walks. */
export interface AuthorProfile {
  username: string;
  courses: Course[];
}

/** AI providers an author can bring their own key for. */
export type ApiKeyProvider = 'elevenlabs' | 'openrouter';

/** Where an author's AI calls get their key from, per provider (the key itself never leaves the server). */
export interface ApiKeyStatus {
  provider: ApiKeyProvider;
  /** The author has saved a key of their own. */
  own: boolean;
  /** Last four characters of their key, to recognise it. */
  last4: string | null;
  /** Which key their calls use now: their own, the site's, or none (the feature is off). */
  using: 'own' | 'house' | 'none';
}

/** An author's account details beyond the basic user: keys and storage. */
export interface AccountInfo {
  user: User;
  keys: ApiKeyStatus[];
  /** Whether this server can store keys (it needs its encryption secret configured). */
  keysEnabled: boolean;
  storage: { usedBytes: number; quotaBytes: number | null };
  /** Whether this server can send email (verification, password reset). */
  mailEnabled: boolean;
}

/** An invite code for the closed beta (admin view). */
export interface InviteCode {
  code: string;
  note: string | null;
  maxUses: number;
  uses: number;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface Credentials {
  email: string;
  password: string;
}

/** Returned by /api/auth/login and /api/auth/register. */
export interface AuthResult {
  token: string;
  user: User;
}

/** Distribute `Omit` across a union so each member is narrowed individually. */
export type DistributiveOmit<T, K extends keyof any> = T extends unknown
  ? Omit<T, K>
  : never;

/** Payload accepted when creating/updating a point (server assigns id + timestamps). */
export type AudioPointInput = DistributiveOmit<
  AudioPoint,
  'id' | 'createdAt' | 'updatedAt'
>;

/** Payload accepted when creating/updating a course. */
export type CourseInput = Pick<
  Course,
  | 'name'
  | 'description'
  | 'imageUrl'
  | 'idea'
  | 'backgroundInfo'
  | 'showStartWayfinding'
  | 'eyesUp'
  | 'zones'
  | 'route'
  | 'slug'
>;

/** One audio clip travelling inside a course bundle, base64-inlined. */
export interface CourseBundleAsset {
  /** The original `/uploads/...` path — used only as a bundle-internal lookup key. */
  url: string;
  filename: string;
  mime: string;
  /** base64-encoded file bytes. */
  data: string;
  /** The clip's name in the sound library and its kind, so they survive the move. */
  description?: string;
  kind?: ClipKind;
}

/**
 * A fully self-contained, portable course: its settings, points, zones and every
 * referenced audio clip. Written as a `.audioworld` file for backup or moving a
 * course between instances. On import the assets get fresh names and all urls are
 * rewritten, so a bundle never depends on the source instance's files.
 */
export interface CourseBundle {
  format: 'audioworld-course';
  version: 1;
  exportedAt: string;
  course: Pick<
    Course,
    | 'name'
    | 'description'
    | 'imageUrl'
    | 'idea'
    | 'backgroundInfo'
    | 'showStartWayfinding'
    | 'eyesUp'
    | 'zones'
    | 'route'
  >;
  points: AudioPoint[];
  assets: CourseBundleAsset[];
}

/**
 * A single scouted location: a place marked in the field (on a phone, on the move)
 * with a typed/dictated note and/or a recorded voice note. Scout sets are overlaid as
 * a read-only reference layer in the admin to guide where real audio points go.
 */
export interface ScoutWaypoint {
  id: string;
  lat: number;
  lng: number;
  /** Typed or dictated note about this spot. */
  note?: string;
  /** Optional recorded voice note (`/uploads/...`), played back in the admin. */
  audioUrl?: string;
  /** Photos of the spot (`/uploads/...`), shown in admin and fed to the AI interpreter. */
  photos?: string[];
  /** GPS accuracy (m) when it was dropped, so the author knows how precise it is. */
  accuracy?: number;
  createdAt: string;
}

/** AI reading of a captured POI (its note + photos) into ready audio-point narration. */
export interface PoiInterpretation {
  /** A short point name/title. */
  title: string;
  /** Narration script to be spoken by a guide voice. */
  narration: string;
}

/** A named collection of scouted waypoints, owned by its author. */
export interface ScoutSet {
  id: string;
  name: string;
  ownerId: string | null;
  waypoints: ScoutWaypoint[];
  createdAt: string;
  updatedAt: string;
}

/** Payload to append a waypoint to a set (server assigns id + createdAt). */
export type ScoutWaypointInput = Omit<ScoutWaypoint, 'id' | 'createdAt'>;

/**
 * A reusable guide: a persona + an ElevenLabs voice for its narration + an "idle
 * sound" it makes while travelling between narration stops. Assign a character to a
 * moving path point and its idle sound becomes that point's travelling audio.
 */
export interface Character {
  id: string;
  name: string;
  /** Personality/voice-direction notes (author reference; guides how you narrate it). */
  persona: string;
  /** ElevenLabs voice id used to narrate this character's stops. */
  voiceId: string;
  /** Cached voice display name. */
  voiceName?: string;
  /** The sound it makes while moving between stops (a `/uploads/...` clip). */
  idleSoundUrl?: string;
  ownerId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Payload to create/update a character (server assigns id + timestamps + owner). */
export type CharacterInput = Pick<
  Character,
  'name' | 'persona' | 'voiceId' | 'voiceName' | 'idleSoundUrl'
>;

/** Result of an audio-file upload. */
export interface UploadResult {
  url: string;
  filename: string;
  size: number;
  mimetype: string;
}

/** A voice available for TTS generation (from the ElevenLabs account). */
export interface ElevenVoice {
  id: string;
  name: string;
  category?: string;
}

/** A notable place found by searching an area (via OpenStreetMap), before it's turned
 *  into an audio point. */
export interface DiscoveredPlace {
  name: string;
  lat: number;
  lng: number;
  /** OSM category that matched, e.g. "museum", "memorial", "artwork", "viewpoint". */
  kind: string;
  /** Short description from OSM tags, if any (a starting point for narration). */
  description?: string;
  /** Wikipedia reference ("sv:Nobelmuseet") from OSM, if any. */
  wikipedia?: string;
}

/** A geographic bounding box (south/west/north/east in degrees). */
export interface BBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

/** Place categories the author can search for (the server maps each to OSM filters). */
export const PLACE_CATEGORIES = [
  { key: 'museum', label: 'Museums & galleries' },
  { key: 'historic', label: 'Historic & monuments' },
  { key: 'artwork', label: 'Public artworks' },
  { key: 'viewpoint', label: 'Viewpoints' },
  { key: 'attraction', label: 'Attractions' },
  { key: 'religious', label: 'Religious sites' },
  { key: 'park', label: 'Parks & nature' },
] as const;
export type PlaceCategory = (typeof PLACE_CATEGORIES)[number]['key'];

/** One clip as listed in the sound library (existence from disk, description from the DB). */
/** How a library clip is categorised (drives the SFX/Voice filter + badge). */
export type ClipKind = 'sfx' | 'voice';

export interface UploadListItem {
  url: string;
  filename: string;
  size: number;
  /** Author-set label for the clip, if any. */
  description?: string;
  /** 'sfx' or 'voice' when known (from generation or AI analysis); absent = other. */
  kind?: ClipKind;
  /** How many audio points reference this clip (0 = unused). */
  usedBy?: number;
  /** The viewer may rename/delete it (their own clip, or they're an admin). */
  mine?: boolean;
  /** An admin offers this clip to every author (the starter library). */
  shared?: boolean;
}

/** Uniform API envelope. */
export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
}

/** Default playback options for a freshly created point. */
export const DEFAULT_PLAYBACK: PlaybackOptions = {
  loop: true,
  stopAfter: false,
  reload: false,
};
