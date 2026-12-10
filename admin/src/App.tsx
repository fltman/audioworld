import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AcousticZone,
  AssistantChange,
  AudioPoint,
  MapAnnotation,
  AudioPointInput,
  Character,
  Coordinates,
  BBox,
  Course,
  CourseAnalytics,
  DiscoveredPlace,
  PointType,
  ScoutSet,
  ScoutWaypoint,
  SyncMode,
  User,
} from '@audioworld/shared';
import { anchorOf, coursePath, flightCheck } from '@audioworld/shared';
import { onSignedOut, absoluteAudioUrl, api, getToken, setToken, wikipediaExtract } from './api';
import { freshDraft, pointToDraft, draftToInput, type DraftState } from './draft';
import { isPathType } from './pointTypes';
import NewCourseForm from './components/NewCourseForm';
import Toolbar from './components/Toolbar';
import PointForm from './components/PointForm';
import PointList from './components/PointList';
import PreviewPanel from './components/PreviewPanel';
import MapView from './components/MapView';
import Login, { dropParam } from './components/Login';
import VerifyBanner from './components/VerifyBanner';
import UsersPanel from './components/UsersPanel';
import AccountPanel from './components/AccountPanel';
import SoundLibrary from './components/SoundLibrary';
import CharacterManager from './components/CharacterManager';
import BulkBar from './components/BulkBar';
import CourseSettings from './components/CourseSettings';
import DiscoverPanel from './components/DiscoverPanel';
import ScoutConvertPanel from './components/ScoutConvertPanel';
import ZonePanel from './components/ZonePanel';
import RoutePanel from './components/RoutePanel';
import AssistantPanel from './components/AssistantPanel';
import PublishBar from './components/PublishBar';
import AnalyticsPanel from './components/AnalyticsPanel';
import { PreviewEngine } from './services/previewEngine';
import HelpLink from './components/HelpLink';
import { parseHelpHash, type HelpRoute } from './help';

// The docs are only loaded once someone opens the help.
const HelpView = lazy(() => import('./components/HelpView'));

const LS_KEY = 'audioworld.admin.courseId';
const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Best-effort clip length (seconds) from its metadata, or null. Times out so a missing/slow
 * file (a 404 fires neither `loadedmetadata` nor `error` in some browsers) can never hang.
 */
function measureDuration(url: string, timeoutMs = 4000): Promise<number | null> {
  return new Promise((resolve) => {
    const audio = new Audio();
    audio.preload = 'metadata';
    let timer = 0;
    const done = (v: number | null) => {
      window.clearTimeout(timer);
      audio.removeEventListener('loadedmetadata', onMeta);
      audio.removeEventListener('error', onErr);
      resolve(v);
    };
    const onMeta = () => done(Number.isFinite(audio.duration) ? audio.duration : null);
    const onErr = () => done(null);
    timer = window.setTimeout(() => done(null), timeoutMs);
    audio.addEventListener('loadedmetadata', onMeta);
    audio.addEventListener('error', onErr);
    audio.src = url;
  });
}

/** Provisional dwell (s) for a folded-in clip until its real length is measured. */
const DEFAULT_ABSORB_DWELL = 8;

/** The workspace tabs; the help is shown over whichever one is open. */
type WorkTab = 'courses' | 'sounds' | 'guides' | 'users' | 'account';

/** Which utility panel the right inspector shows when you're not editing a point. */
type Tool = 'assistant' | 'zones' | 'route' | 'discover' | 'scout' | 'analytics' | 'bulk' | 'settings' | 'new-course' | null;

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  /** A one-off message after following an email link (confirmed / expired). */
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [workTab, setWorkTab] = useState<WorkTab>('courses');
  // The help is open while the address is a `#help/…` link — so "?" buttons, shared links
  // and the back button all just work. What's under it stays mounted, so nothing is lost.
  const [helpRoute, setHelpRoute] = useState<HelpRoute | null>(() => parseHelpHash(window.location.hash));
  useEffect(() => {
    const onHash = () => setHelpRoute(parseHelpHash(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const tab: WorkTab | 'help' = helpRoute ? 'help' : workTab;
  const openTab = (t: WorkTab | 'help') => {
    if (t === 'help') {
      if (!helpRoute) window.location.hash = '#help';
      return;
    }
    // The playtest's controls live on the Courses tab; don't leave it playing unstoppably.
    if (t !== 'courses') {
      preview?.dispose();
      setPreview(null);
      // The zone panel's preview (ambience + test sound) would play on, its stop button hidden.
      setTool((cur) => (cur === 'zones' ? null : cur));
    }
    setWorkTab(t);
    if (helpRoute) {
      // Leave the help as a step in the history, so back returns to it.
      window.history.pushState(null, '', window.location.pathname + window.location.search);
      setHelpRoute(null);
    }
  };
  const [courses, setCourses] = useState<Course[]>([]);
  const [courseId, setCourseId] = useState<string | null>(null);
  const [points, setPoints] = useState<AudioPoint[]>([]);
  const [zones, setZones] = useState<AcousticZone[]>([]);
  const [zoneDraft, setZoneDraft] = useState<Coordinates[] | null>(null);
  // What the AI assistant is showing on the map (cleared with its button or a new course).
  const [annotations, setAnnotations] = useState<MapAnnotation[] | null>(null);
  useEffect(() => setAnnotations(null), [courseId]);
  // The planned route's vertices while tracing it (null when not drawing).
  const [routeDraft, setRouteDraft] = useState<Coordinates[] | null>(null);
  const [savingZones, setSavingZones] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [showAnalytics, setShowAnalytics] = useState(false);
  const [scoutSets, setScoutSets] = useState<ScoutSet[]>([]);
  const [scoutId, setScoutId] = useState<string | null>(null);
  const [scoutWaypoints, setScoutWaypoints] = useState<ScoutWaypoint[]>([]);
  const [characters, setCharacters] = useState<Character[]>([]);
  const [discoverBbox, setDiscoverBbox] = useState<BBox | null>(null);
  const [discoverPlaces, setDiscoverPlaces] = useState<DiscoveredPlace[]>([]);
  const [selectedPlaces, setSelectedPlaces] = useState<number[]>([]);
  const [converting, setConverting] = useState<{ done: number; total: number } | null>(null);
  const [multiSelect, setMultiSelect] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [analytics, setAnalytics] = useState<CourseAnalytics | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [draft, setDraft] = useState<DraftState | null>(null);
  // Set each render once draftDirty/zonesDirty are known (further down); handlers call it.
  const confirmDiscardRef = useRef<(scope: 'tools' | 'all') => boolean>(() => true);
  const confirmDiscard = (scope: 'tools' | 'all') => confirmDiscardRef.current(scope);
  const [tool, setTool] = useState<Tool>(null);
  const [fitToken, setFitToken] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState<PreviewEngine | null>(null);

  const startPreview = async () => {
    if (!confirmDiscard('tools')) return;
    const start = points[0] ? anchorOf(points[0]) : { lat: 59.3293, lng: 18.0686 };
    const engine = new PreviewEngine(points, start);
    await engine.start();
    setDraft(null);
    leaveTools();
    setPreview(engine);
  };

  const stopPreview = () => {
    preview?.dispose();
    setPreview(null);
  };

  // Keep the running playtest fed with the latest points + zones; tear it down on unmount.
  useEffect(() => {
    preview?.setPoints(points);
    preview?.setZones(zones);
  }, [points, zones, preview]);
  useEffect(() => () => preview?.dispose(), [preview]);

  // Monotonic token so a slow listPoints response for a previously-selected course
  // can't clobber the points of the course the user has since switched to.
  const loadReqRef = useRef(0);
  /** `fit`: zoom the map to the points (on opening a walk; not when the assistant edits it,
   *  which would undo the author's own pan/zoom after every step). */
  const loadPoints = async (id: string, fit = true) => {
    const token = ++loadReqRef.current;
    try {
      const pts = await api.listPoints(id);
      if (token !== loadReqRef.current) return; // superseded by a newer selection
      setPoints(pts);
    } catch (e) {
      if (token !== loadReqRef.current) return;
      setError(msg(e));
      setPoints([]);
    } finally {
      if (fit && token === loadReqRef.current) setFitToken((t) => t + 1);
    }
  };

  // Points made by slow work (convert, clone, scout batch) join the list only if the author is
  // still on the walk they belong to — not whichever walk is open when the work finishes.
  const courseIdRef = useRef(courseId);
  courseIdRef.current = courseId;
  const addCreatedPoints = (pts: AudioPoint[]) => {
    const mine = pts.filter((p) => p.courseId === courseIdRef.current);
    if (mine.length) setPoints((prev) => [...prev, ...mine]);
  };
  /** The walks this user edits (admins: all; others: their own — the list also holds
   *  other authors' published walks). */
  const editableOf = (cs: Course[]) =>
    user?.role === 'admin' ? cs : cs.filter((c) => c.ownerId === user?.id);

  // The server dropped our session (password changed in another tab, account suspended).
  useEffect(() => {
    onSignedOut(() => {
      resetSessionRef.current();
      setAuthNotice('You were signed out — please sign in again.');
    });
    return () => onSignedOut(null);
  }, []);

  // Validate any stored token on load.
  useEffect(() => {
    (async () => {
      const params = new URLSearchParams(window.location.search);
      // A confirmation link (…/admin/?verify=<token>) works signed in or not.
      const verify = params.get('verify');
      if (verify) {
        dropParam('verify');
        try {
          await api.verifyEmail(verify);
          setAuthNotice('Thanks — your email is confirmed. You can publish walks now.');
        } catch (e) {
          setAuthNotice(e instanceof Error ? e.message : 'That confirmation link did not work.');
        }
      }
      // A password-reset link is for whoever owns the mailbox: start signed out.
      if (params.get('reset')) setToken(null);
      if (!getToken()) {
        setAuthReady(true);
        return;
      }
      try {
        setUser(await api.me());
      } catch {
        setToken(null);
      } finally {
        setAuthReady(true);
      }
    })();
  }, []);

  // Once an authoring user is known, load their courses (admins see all, superusers their own).
  useEffect(() => {
    if (!user || user.role === 'basic') return;
    (async () => {
      try {
        const cs = await api.listCourses();
        setCourses(cs);
        const mine = user.role === 'admin' ? cs : cs.filter((c) => c.ownerId === user.id);
        const saved = localStorage.getItem(LS_KEY);
        const initial = mine.find((c) => c.id === saved)?.id ?? mine[0]?.id ?? null;
        setCourseId(initial);
        setPoints([]);
        if (initial) void loadPoints(initial);
      } catch (e) {
        setError(msg(e));
      }
      // Scout sets for the reference-layer picker (best-effort).
      try {
        setScoutSets(await api.listScouts());
      } catch {
        /* ignore — reference layers just won't be offered */
      }
      // Characters for the guide picker (best-effort).
      try {
        setCharacters(await api.listCharacters());
      } catch {
        /* ignore — the guide dropdown just stays empty */
      }
    })();
    // Keyed on the account, not the object: a username or password change replaces `user`
    // and must not reload everything (and jump the map) under the author.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, user?.role]);

  const selectScout = async (id: string) => {
    setScoutId(id || null);
    if (!id) {
      setScoutWaypoints([]);
      return;
    }
    try {
      const set = await api.getScout(id);
      setScoutWaypoints(set.waypoints);
    } catch (e) {
      setError(msg(e));
    }
  };

  const togglePlace = (i: number) =>
    setSelectedPlaces((prev) => (prev.includes(i) ? prev.filter((x) => x !== i) : [...prev, i]));

  // Greedy nearest-neighbour ordering from the first place — a sensible walking route.
  const orderRoute = (places: DiscoveredPlace[]): DiscoveredPlace[] => {
    if (places.length < 3) return places;
    const remaining = [...places];
    const route = [remaining.shift()!];
    while (remaining.length) {
      const last = route[route.length - 1]!;
      let bi = 0;
      let bd = Infinity;
      remaining.forEach((p, i) => {
        const d = (p.lat - last.lat) ** 2 + (p.lng - last.lng) ** 2;
        if (d < bd) {
          bd = d;
          bi = i;
        }
      });
      route.push(remaining.splice(bi, 1)[0]!);
    }
    return route;
  };

  // Add selected discovered places as silent static points carrying their facts (voiced
  // later in the editor — no TTS here). "route" just orders them for a sensible walk.
  const runConvert = async (mode: 'individual' | 'route') => {
    if (!courseId) return;
    let chosen = selectedPlaces
      .map((i) => discoverPlaces[i])
      .filter((p): p is DiscoveredPlace => !!p);
    if (chosen.length === 0) return;
    if (mode === 'route') chosen = orderRoute(chosen);
    setConverting({ done: 0, total: chosen.length });
    setError(null);
    const created: AudioPoint[] = [];
    const converted = new Set<DiscoveredPlace>();
    try {
      for (const p of chosen) {
        // Add each place as a silent point that carries its facts; you voice it later
        // (optionally with a persona) in the point editor. No TTS / credits spent here.
        // OSM rarely has a description, so pull the real summary from Wikipedia when tagged.
        const wiki = p.wikipedia ? await wikipediaExtract(p.wikipedia) : null;
        const facts = [p.description, wiki, p.wikipedia ? `(Wikipedia: ${p.wikipedia})` : '']
          .filter(Boolean)
          .join('\n\n');
        const input: AudioPointInput = {
          courseId,
          name: p.name,
          type: 'static',
          center: { lat: p.lat, lng: p.lng },
          radius: 30,
          audio: { kind: 'url', url: '', title: p.name, ...(facts ? { description: facts } : {}) },
          playback: { loop: false, stopAfter: false, reload: true },
          volume: 1,
          sync: 'individual',
        };
        created.push(await api.createPoint(courseId, input));
        converted.add(p); // record success BEFORE moving on
        setConverting((c) => (c ? { ...c, done: c.done + 1 } : null));
      }
    } catch (e) {
      setError(msg(e));
    } finally {
      addCreatedPoints(created);
      // Drop the places we actually added (even on a partial failure) so a retry only
      // re-runs the remainder.
      setDiscoverPlaces((prev) => prev.filter((p) => !converted.has(p)));
      setSelectedPlaces([]); // indices are stale after filtering; user re-selects the rest
      setConverting(null);
    }
  };

  const logout = () => {
    if (!confirmDiscard('all')) return;
    resetSession();
  };
  // Signed out (by choice or by the server): drop everything of the previous account, so
  // another account signing in on this tab never sees its walk.
  const resetSession = () => {
    setToken(null);
    setUser(null);
    leaveTools();
    setWorkTab('courses');
    if (helpRoute) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      setHelpRoute(null);
    }
    setPreview(null);
    setCourses([]);
    setCourseId(null);
    setPoints([]);
    setDraft(null);
  };
  const resetSessionRef = useRef(resetSession);
  resetSessionRef.current = resetSession;

  const selectCourse = (id: string, force = false) => {
    if (!id || id === courseId) return;
    if (!force && !confirmDiscard('all')) return; // the controlled <select> snaps back
    leaveTools();
    preview?.dispose();
    setPreview(null);
    setCourseId(id);
    localStorage.setItem(LS_KEY, id);
    setDraft(null);
    setFormError(null);
    setPoints([]);
    setSelectedIds([]);
    void loadPoints(id);
  };

  const createCourse = async (name: string, description: string) => {
    if (!confirmDiscard('all')) return;
    try {
      const c = await api.createCourse({ name, description: description || undefined });
      setCourses((prev) => [...prev, c]);
      selectCourse(c.id, true);
    } catch (e) {
      setError(msg(e));
    }
  };

  const exportCourse = async (id: string) => {
    try {
      const blob = await api.exportCourse(id);
      const course = courses.find((c) => c.id === id);
      const safe = (course?.name || 'course').replace(/[^\w.-]+/g, '_').slice(0, 60) || 'course';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${safe}.audioworld`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(msg(e));
    }
  };

  // Change a course's short address; returns an error message (shown by the field), or null.
  const saveSlug = async (id: string, slug: string): Promise<string | null> => {
    const current = courses.find((c) => c.id === id);
    if (!current) return 'Course not found';
    try {
      const updated = await api.updateCourse(id, { name: current.name, slug });
      setCourses((prev) => prev.map((c) => (c.id === id ? updated : c)));
      return null;
    } catch (e) {
      return msg(e);
    }
  };

  const importCourse = async (file: File) => {
    if (!confirmDiscard('all')) return;
    try {
      const c = await api.importCourse(file);
      setCourses((prev) => [...prev, c]);
      selectCourse(c.id, true);
    } catch (e) {
      setError(msg(e));
    }
  };

  const updateCourse = async (id: string, patch: Partial<Course>): Promise<Course | null> => {
    const current = courses.find((c) => c.id === id);
    if (!current) return null;
    try {
      const updated = await api.updateCourse(id, {
        name: patch.name ?? current.name,
        description: patch.description ?? current.description,
        showStartWayfinding: patch.showStartWayfinding ?? current.showStartWayfinding ?? false,
        eyesUp: patch.eyesUp ?? current.eyesUp ?? false,
        // Cover + notes only when this update sets them (omitted = the server keeps them).
        ...(patch.imageUrl !== undefined ? { imageUrl: patch.imageUrl } : {}),
        ...(patch.idea !== undefined ? { idea: patch.idea } : {}),
        ...(patch.backgroundInfo !== undefined ? { backgroundInfo: patch.backgroundInfo } : {}),
        ...(patch.route !== undefined ? { route: patch.route } : {}),
        // Only send zones when this update is actually about zones (saveZones); otherwise
        // omit them so the server COALESCE keeps its saved set and unsaved edits aren't
        // overwritten with a stale copy from `courses`.
        ...(patch.zones !== undefined ? { zones: patch.zones } : {}),
      });
      setCourses((prev) => prev.map((c) => (c.id === id ? updated : c)));
      return updated;
    } catch (e) {
      setError(msg(e));
      return null;
    }
  };

  // Load the zone editor from the selected course ONCE per selection — when the course
  // id changes, or when its data first arrives. Don't re-clobber live/unsaved zone edits
  // when `courses` updates for an unrelated reason (e.g. a course PUT elsewhere).
  const loadedZonesFor = useRef<string | null>(null);
  useEffect(() => {
    if (loadedZonesFor.current === courseId) return;
    const c = courses.find((x) => x.id === courseId);
    if (!c && courseId) return; // course data not loaded yet — wait for it
    loadedZonesFor.current = courseId;
    setZones(c?.zones ?? []);
    setZoneDraft(null);
  }, [courseId, courses]);

  const finishZone = () => {
    if (zoneDraft && zoneDraft.length >= 3) {
      setZones((z) => [
        ...z,
        { id: crypto.randomUUID(), name: `Zone ${z.length + 1}`, polygon: zoneDraft, reverb: 'room', wet: 0.5 },
      ]);
    }
    setZoneDraft(null);
  };
  // The AI assistant changed something: reload it so the map and panels show it.
  const assistantChanged = (what: AssistantChange[]) => {
    if (!courseId) return;
    if (what.includes('points')) void loadPoints(courseId, false);
    if (what.includes('guides')) void api.listCharacters().then(setCharacters).catch(() => {});
    if (what.includes('course')) void api.listCourses().then(setCourses).catch(() => {});
  };

  // The planned route saves as soon as it's drawn or reshaped ([] deletes it).
  const saveRoute = (route: Coordinates[]) => {
    if (courseId) void updateCourse(courseId, { route });
  };
  const finishRoute = () => {
    if (routeDraft && routeDraft.length >= 2) saveRoute(routeDraft);
    setRouteDraft(null);
  };
  // Optimistic: the next drag builds on this one even before its save returns.
  const routeVertexDrag = (i: number, c: Coordinates) => {
    const id = courseId;
    const route = currentCourse?.route;
    if (!id || !route) return;
    const next = route.map((v, j) => (j === i ? c : v));
    setCourses((prev) => prev.map((x) => (x.id === id ? { ...x, route: next } : x)));
    saveRoute(next);
  };

  const saveZones = async () => {
    if (!courseId) return;
    setSavingZones(true);
    const sent = zones;
    const updated = await updateCourse(courseId, { zones: sent });
    // Adopt the stored copy (Postgres reorders keys and fills blank names), unless the author
    // edited zones while it saved — otherwise "unsaved" would never clear.
    if (updated) setZones((z) => (z === sent ? updated.zones ?? [] : z));
    setSavingZones(false);
  };

  const publishCourse = async () => {
    if (!courseId) return;
    setPublishing(true);
    try {
      const updated = await api.publishCourse(courseId);
      setCourses((prev) => prev.map((c) => (c.id === courseId ? updated : c)));
    } catch (e) {
      setError(msg(e));
    }
    setPublishing(false);
  };

  const unpublishCourse = async () => {
    if (!courseId) return;
    try {
      const updated = await api.unpublishCourse(courseId);
      setCourses((prev) => prev.map((c) => (c.id === courseId ? updated : c)));
    } catch (e) {
      setError(msg(e));
    }
  };

  // Fetch the aggregate analytics only while the panel is open.
  useEffect(() => {
    if (!showAnalytics || !courseId) {
      setAnalytics(null);
      return;
    }
    let alive = true;
    setAnalyticsLoading(true);
    api
      .getAnalytics(courseId)
      .then((a) => alive && setAnalytics(a))
      .catch((e) => alive && setError(msg(e)))
      .finally(() => alive && setAnalyticsLoading(false));
    return () => {
      alive = false;
    };
  }, [showAnalytics, courseId]);

  /** After moderation in the Users tab (unpublish, deleted account): reload the walk list and
   *  move off the open walk if it is gone. */
  const refreshCourses = async () => {
    try {
      const cs = await api.listCourses();
      setCourses(cs);
      if (courseId && !cs.some((c) => c.id === courseId)) {
        setDraft(null);
        leaveTools();
        const next = editableOf(cs)[0]?.id ?? null;
        setCourseId(next);
        setPoints([]);
        if (next) {
          localStorage.setItem(LS_KEY, next);
          void loadPoints(next);
        } else {
          localStorage.removeItem(LS_KEY);
        }
      }
    } catch {
      /* the list just stays as it was */
    }
  };

  // A clip was replaced/deleted in the Sound library: the server rewrote points, zones and
  // guides, so reload ours (zones only when there are no unsaved zone edits to lose).
  const reloadAfterClipChange = async () => {
    const id = courseIdRef.current;
    try {
      const [cs, chars] = await Promise.all([api.listCourses(), api.listCharacters()]);
      setCourses(cs);
      setCharacters(chars);
      if (id && !zonesDirty) setZones(cs.find((c) => c.id === id)?.zones ?? []);
      if (id) void loadPoints(id, false);
    } catch {
      /* best-effort; a reload of the page fetches everything */
    }
  };

  const deleteCourse = async (id: string) => {
    try {
      await api.deleteCourse(id);
      const remaining = courses.filter((c) => c.id !== id);
      setCourses(remaining);
      setDraft(null);
      leaveTools();
      const next = editableOf(remaining)[0]?.id ?? null;
      setCourseId(next);
      if (next) {
        localStorage.setItem(LS_KEY, next);
        setPoints([]);
        void loadPoints(next);
      } else {
        localStorage.removeItem(LS_KEY);
        setPoints([]);
        setFitToken((t) => t + 1);
      }
    } catch (e) {
      setError(msg(e));
    }
  };

  // Editing a point takes over the inspector, so end any route/zone tracing and multi-select
  // too — otherwise map clicks would keep feeding a drawing that is no longer shown.
  const leaveTools = () => {
    setTool(null);
    setRouteDraft(null);
    setZoneDraft(null);
    setMultiSelect(false);
    setSelectedIds([]);
    setShowAnalytics(false);
  };

  const pickType = (t: PointType) => {
    if (!courseId) return;
    if (!confirmDiscard('tools')) return;
    setFormError(null);
    leaveTools();
    setDraft(freshDraft(t, courseId));
  };

  // Open a utility panel in the inspector, toggling it off if already open. Editing a
  // point and running a tool are mutually exclusive, so switching clears the other.
  const pickTool = (t: Exclude<Tool, null>) => {
    const next = tool === t ? null : t;
    if (!confirmDiscard('tools')) return;
    setDraft(null);
    setFormError(null);
    if (next !== 'zones') setZoneDraft(null);
    if (next !== 'route') setRouteDraft(null);
    setMultiSelectMode(next === 'bulk');
    setShowAnalytics(next === 'analytics');
    setTool(next);
  };

  const cancelDraft = () => {
    setDraft(null);
    setFormError(null);
  };

  const mapClick = (coord: Coordinates) => {
    // While tracing the route, map clicks add its corners.
    if (routeDraft != null) {
      setRouteDraft((d) => [...(d ?? []), coord]);
      return;
    }
    // While drawing a zone, map clicks lay down polygon corners.
    if (zoneDraft != null) {
      setZoneDraft((d) => [...(d ?? []), coord]);
      return;
    }
    setDraft((d) => {
      if (!d) return d;
      if (isPathType(d.type)) return d.drawingPath ? { ...d, path: [...d.path, coord] } : d;
      return { ...d, center: coord };
    });
  };

  const mapDblClick = () => {
    if (routeDraft != null) {
      finishRoute();
      return;
    }
    if (zoneDraft != null) {
      finishZone();
      return;
    }
    setDraft((d) =>
      d && isPathType(d.type) && d.drawingPath && d.path.length >= 2
        ? { ...d, drawingPath: false }
        : d
    );
  };

  const finishPath = () =>
    setDraft((d) =>
      d && isPathType(d.type) && d.path.length >= 2 ? { ...d, drawingPath: false } : d
    );

  const undoVertex = () =>
    setDraft((d) => (d && d.path.length > 0 ? { ...d, path: d.path.slice(0, -1) } : d));

  // Resume adding vertices to an existing path (map clicks append to the end).
  const addPoints = () =>
    setDraft((d) => (d && isPathType(d.type) ? { ...d, drawingPath: true } : d));

  const anchorDrag = (coord: Coordinates) =>
    setDraft((d) => (d ? { ...d, center: coord } : d));

  const pathVertexDrag = (i: number, coord: Coordinates) =>
    setDraft((d) => {
      if (!d) return d;
      const path = [...d.path];
      path[i] = coord;
      return { ...d, path };
    });

  // While drawing a path, clicking an existing point folds it into the route: its location
  // becomes a vertex and its clip + knowledge base (facts) become a narrated stop. The
  // original point is deleted when the path is saved (cancelling leaves everything untouched).
  const absorbPointIntoPath = async (id: string) => {
    const p = points.find((x) => x.id === id);
    // Never fold the path into itself — saving deletes every absorbed point.
    if (!p || !draft?.drawingPath || id === draft.editingId || draft.absorbedIds.includes(id)) return;
    const coord = anchorOf(p);
    // Carry the point's facts (its knowledge base lives in audio.description) and its clip.
    const facts = p.audio.description?.trim() || undefined;
    const clip = p.audio.url
      ? { kind: p.audio.kind, url: p.audio.url, title: p.audio.title ?? p.name }
      : null;
    const index = draft.path.length; // this fold's vertex (and stop) index
    // Fold the point in immediately with a provisional dwell — measuring the clip length can
    // stall (missing file, slow host), so it must never block the fold.
    setDraft((d) => {
      if (!d || !d.drawingPath || d.absorbedIds.includes(p.id)) return d;
      // A stop is created when the point brings a clip or facts (an unvoiced but researched
      // place keeps its knowledge base so you can narrate it as part of the path).
      const stops =
        clip || facts
          ? [
              ...d.stops,
              {
                index,
                dwellSec: clip ? DEFAULT_ABSORB_DWELL : 0,
                ...(clip ? { audio: clip } : {}),
                ...(facts ? { facts } : {}),
              },
            ]
          : d.stops;
      return { ...d, path: [...d.path, coord], stops, absorbedIds: [...d.absorbedIds, p.id] };
    });
    // Refine the dwell to the clip's true length once known (best-effort, times out).
    if (clip) {
      const dur = await measureDuration(absoluteAudioUrl(clip.url));
      if (dur) {
        const dwellSec = Math.ceil(dur);
        setDraft((d) =>
          d
            ? {
                ...d,
                stops: d.stops.map((s) =>
                  s.index === index && s.audio?.url === clip.url ? { ...s, dwellSec } : s
                ),
              }
            : d
        );
      }
    }
  };

  const selectPoint = (id: string) => {
    if (draft?.drawingPath) {
      void absorbPointIntoPath(id);
      return;
    }
    editPoint(id);
  };

  const editPoint = (id: string) => {
    const p = points.find((x) => x.id === id);
    if (!p) return;
    if (draft?.editingId === id) return; // already open: keep what's typed
    if (!confirmDiscard('tools')) return;
    setFormError(null);
    leaveTools();
    setDraft(pointToDraft(p));
  };

  // Re-read one walk after a change the server stamps on it (a point deleted), so the
  // publish pill notices there is something new to publish.
  const refreshCourse = (id: string | null) => {
    if (!id) return;
    api
      .getCourse(id)
      .then((c) => setCourses((prev) => prev.map((x) => (x.id === c.id ? c : x))))
      .catch(() => {});
  };

  const deletePoint = async (id: string) => {
    try {
      await api.deletePoint(id);
      setPoints((prev) => prev.filter((p) => p.id !== id));
      setDraft((d) => (d?.editingId === id ? null : d));
      refreshCourse(courseIdRef.current);
    } catch (e) {
      setError(msg(e));
    }
  };

  // --- Multi-select: clone / delete / bulk-edit a group of points -----------
  const toggleSelect = (id: string) =>
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const setMultiSelectMode = (on: boolean) => {
    setMultiSelect(on);
    if (!on) setSelectedIds([]);
    else setDraft(null); // leave single-edit so map clicks toggle selection instead
  };

  // A cloned point: same settings, offset ~18 m so the copy is visible, name suffixed.
  const clonedInput = (p: AudioPoint): AudioPointInput | null => {
    const r = draftToInput(pointToDraft(p));
    if ('error' in r) return null;
    const input = r.input;
    input.name = `${input.name} copy`;
    const off = (c: Coordinates): Coordinates => ({ lat: c.lat - 0.00016, lng: c.lng + 0.00016 });
    if (input.type === 'static' || input.type === 'static_circling' || input.type === 'follow_user') {
      input.center = off(input.center);
    } else {
      input.path = input.path.map(off);
    }
    return input;
  };

  const selectedPoints = (): AudioPoint[] =>
    selectedIds.map((id) => points.find((p) => p.id === id)).filter((p): p is AudioPoint => !!p);

  // Bulk actions keep what succeeded even if one fails part-way, so the map matches the server.
  const cloneSelected = async () => {
    setBulkBusy(true);
    const created: AudioPoint[] = [];
    try {
      for (const p of selectedPoints()) {
        const input = clonedInput(p);
        if (input) created.push(await api.createPoint(p.courseId, input));
      }
    } catch (e) {
      setError(msg(e));
    } finally {
      addCreatedPoints(created);
      setBulkBusy(false);
    }
  };

  const deleteSelected = async () => {
    setBulkBusy(true);
    try {
      const ids = [...selectedIds];
      const results = await Promise.allSettled(ids.map((id) => api.deletePoint(id)));
      const gone = new Set(ids.filter((_, i) => results[i]!.status === 'fulfilled'));
      setPoints((prev) => prev.filter((p) => !gone.has(p.id)));
      setSelectedIds((prev) => prev.filter((id) => !gone.has(id)));
      if (gone.size) refreshCourse(courseIdRef.current);
      const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
      if (failed) throw failed.reason;
    } catch (e) {
      setError(msg(e));
    } finally {
      setBulkBusy(false);
    }
  };

  // Push one property onto every selected point (via the proven draft round-trip).
  const bulkPatch = async (patch: (input: AudioPointInput) => void) => {
    setBulkBusy(true);
    const updated: AudioPoint[] = [];
    try {
      for (const p of selectedPoints()) {
        const r = draftToInput(pointToDraft(p));
        if ('error' in r) continue;
        patch(r.input);
        updated.push(await api.updatePoint(p.id, r.input, p.updatedAt));
      }
    } catch (e) {
      setError(msg(e));
    } finally {
      const byId = new Map(updated.map((u) => [u.id, u]));
      if (byId.size) setPoints((prev) => prev.map((p) => byId.get(p.id) ?? p));
      setBulkBusy(false);
    }
  };
  const bulkVolume = (v: number) => bulkPatch((input) => (input.volume = v));
  const bulkSync = (mode: SyncMode) => bulkPatch((input) => (input.sync = mode));

  const uploadAudio = async (file: File) => {
    const uid = draft?.uid;
    setUploading(true);
    setFormError(null);
    try {
      const res = await api.uploadAudio(file);
      setDraft((d) =>
        d && d.uid === uid ? { ...d, audio: { ...d.audio, kind: 'upload', url: res.url, title: file.name } } : d
      );
    } catch (e) {
      setFormError(msg(e));
    } finally {
      setUploading(false);
    }
  };

  // Upload and return the URL (for per-stop clips on a path).
  const uploadFile = async (file: File): Promise<string | null> => {
    setUploading(true);
    setFormError(null);
    try {
      return (await api.uploadAudio(file)).url;
    } catch (e) {
      setFormError(msg(e));
      return null;
    } finally {
      setUploading(false);
    }
  };

  const save = async () => {
    if (!draft) return;
    const result = draftToInput(draft);
    if ('error' in result) {
      setFormError(result.error);
      return;
    }
    const absorbed = draft.absorbedIds;
    const uid = draft.uid;
    setSaving(true);
    setFormError(null);
    try {
      const editingId = draft.editingId;
      const saved = editingId
        ? await api.updatePoint(editingId, result.input, draft.baseUpdatedAt ?? undefined)
        : await api.createPoint(draft.courseId, result.input);
      // Points folded into this path (their audio is now its stops) are removed — for a new
      // path and for an existing one extended via "Add points" alike.
      // A delete that fails keeps its point on the map (it still exists on the server and
      // would otherwise reappear on reload and play twice: as itself and as a stop).
      const failed = new Set<string>();
      await Promise.all(absorbed.map((id) => api.deletePoint(id).catch(() => failed.add(id))));
      const removed = absorbed.filter((id) => !failed.has(id));
      setPoints((prev) => {
        const kept = prev.filter((p) => !removed.includes(p.id));
        if (editingId) return kept.map((p) => (p.id === saved.id ? saved : p));
        return saved.courseId === courseIdRef.current ? [...kept, saved] : kept;
      });
      if (failed.size > 0) {
        setError(
          `Saved, but ${failed.size} folded-in point${failed.size === 1 ? '' : 's'} could not be removed — delete ${failed.size === 1 ? 'it' : 'them'} by hand, or ${failed.size === 1 ? 'its' : 'their'} sound plays twice.`,
        );
      }
      // Only close the form this save came from: the author may have opened another point.
      setDraft((d) => (d?.uid === uid ? null : d));
      if (absorbed.length) refreshCourse(courseIdRef.current);
    } catch (e) {
      if (draftUidRef.current === uid) setFormError(msg(e));
    } finally {
      setSaving(false);
    }
  };

  const activeType = draft?.type ?? null;
  const placing = !!draft && draft.editingId === null;
  // Points folded into the path being drawn vanish from the map/list until it's saved.
  const visiblePoints = draft?.absorbedIds.length
    ? points.filter((p) => !draft.absorbedIds.includes(p.id))
    : points;
  const visibleCourses =
    user?.role === 'admin' ? courses : courses.filter((c) => c.ownerId === user?.id);

  // Publish state: flight-check the live draft, and flag whether it has changed since
  // the last publish (any point/course edit newer than publishedAt).
  const currentCourse = courses.find((c) => c.id === courseId) ?? null;
  const publishedAt = currentCourse?.publishedAt ?? null;
  const flightIssues = useMemo(() => flightCheck(points, zones), [points, zones]);
  const dirty =
    !publishedAt ||
    (currentCourse ? currentCourse.updatedAt > publishedAt : false) ||
    points.some((p) => p.updatedAt > publishedAt);
  // Whether the local zone edits differ from what's saved on the course — drives the
  // "Save zone changes" button (which must stay available even when the last zone is
  // deleted, so an empty set can be persisted).
  const zonesDirty = useMemo(
    () => JSON.stringify(zones) !== JSON.stringify(currentCourse?.zones ?? []),
    [zones, currentCourse]
  );
  // Whether the open point form differs from how it was opened: snapshot each draft (by
  // its uid) the first time it renders.
  const draftOrigin = useRef<{ uid: string; snap: string } | null>(null);
  const draftUidRef = useRef<string | null>(null);
  draftUidRef.current = draft?.uid ?? null;
  const snapDraft = (d: DraftState) => JSON.stringify({ ...d, uid: undefined, drawingPath: undefined });
  if (draft && draftOrigin.current?.uid !== draft.uid) draftOrigin.current = { uid: draft.uid, snap: snapDraft(draft) };
  const draftDirty = !!draft && snapDraft(draft) !== draftOrigin.current?.snap;
  // Ask before throwing away unsaved work. 'tools' = what opening another point or tool
  // drops (the open point, a route/zone being traced); 'all' adds zone edits (another walk).
  confirmDiscardRef.current = (scope) => {
    const lost: string[] = [];
    if (draftDirty) lost.push('the open point');
    if ((routeDraft?.length ?? 0) > 0) lost.push('the route you are drawing');
    if ((zoneDraft?.length ?? 0) > 0) lost.push('the zone you are drawing');
    if (scope === 'all' && zonesDirty) lost.push('unsaved zone changes');
    return lost.length === 0 || window.confirm(`Discard ${lost.join(', ')}?`);
  };
  useEffect(() => {
    if (!draftDirty && !zonesDirty) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [draftDirty, zonesDirty]);

  if (!authReady) {
    return (
      <div className="app">
        <aside className="sidebar">
          <header className="brand">
            AudioWorld<span>Admin</span>
          </header>
          <p className="section muted">Loading…</p>
        </aside>
        <div className="mapwrap" />
      </div>
    );
  }
  if (!user) return <Login onAuthed={setUser} notice={authNotice} />;
  if (user.role === 'basic') {
    return (
      <div className="login">
        <div className="login-card">
          <div className="brand" style={{ padding: 0 }}>
            AudioWorld<span>Admin</span>
          </div>
          <h2>No access yet</h2>
          <p className="muted">
            Signed in as {user.email}. Your account has no authoring access — ask an admin to grant
            you a role.
          </p>
          <button className="btn btn-ghost" onClick={logout}>
            Sign out
          </button>
        </div>
      </div>
    );
  }

  const inCourses = tab === 'courses';
  const helpOpen = tab === 'help';
  // The course workspace stays mounted under the help (a "?" mustn't lose an open editor).
  const hasInspector = workTab === 'courses' && !!courseId && (!!preview || !!draft || !!tool);
  const showAssistant = tool === 'assistant' && !preview && !draft;

  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar__brand">
          AudioWorld<span>Admin</span>
        </div>
        <nav className="tabs">
          <button
            type="button"
            className={`tab${tab === 'courses' ? ' is-active' : ''}`}
            onClick={() => openTab('courses')}
          >
            Courses
          </button>
          <button
            type="button"
            className={`tab${tab === 'sounds' ? ' is-active' : ''}`}
            onClick={() => openTab('sounds')}
          >
            Sounds
          </button>
          <button
            type="button"
            className={`tab${tab === 'guides' ? ' is-active' : ''}`}
            onClick={() => openTab('guides')}
          >
            Guides
          </button>
          {user.role === 'admin' && (
            <button
              type="button"
              className={`tab${tab === 'users' ? ' is-active' : ''}`}
              onClick={() => openTab('users')}
            >
              Users
            </button>
          )}
          <button
            type="button"
            className={`tab${tab === 'account' ? ' is-active' : ''}`}
            onClick={() => openTab('account')}
            title="Username, API keys and storage"
          >
            Account
          </button>
          <button
            type="button"
            className={`tab${tab === 'help' ? ' is-active' : ''}`}
            onClick={() => openTab('help')}
            title="Hjälp och dokumentation"
          >
            Help
          </button>
        </nav>

        {inCourses && (
          <div className="topbar__course">
            <select
              className="select topbar__select"
              value={courseId ?? ''}
              onChange={(e) => selectCourse(e.currentTarget.value)}
            >
              {!courseId && <option value="">Select a course…</option>}
              {visibleCourses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className={`btn small ${tool === 'new-course' ? 'btn-accent' : 'btn-ghost'}`}
              onClick={() => pickTool('new-course')}
            >
              + New
            </button>
            {courseId && (
              <button
                type="button"
                className="btn btn-accent small"
                onClick={() => (preview ? stopPreview() : void startPreview())}
                disabled={!preview && points.length === 0}
              >
                {preview ? '■ Stop' : '▶ Playtest'}
              </button>
            )}
          </div>
        )}

        <div className="topbar__account">
          <span className="account__email" title={user.email}>
            {user.username ?? user.email}
          </span>
          <span className="account__role">{user.role}</span>
          <button type="button" className="icon-btn" onClick={logout}>
            Sign out
          </button>
        </div>
      </header>

      <VerifyBanner user={user} notice={authNotice} onDismissNotice={() => setAuthNotice(null)} onUser={setUser} />

      {error && (
        <div className="banner">
          <span>{error}</span>
          <button type="button" className="icon-btn" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}

      <div className="workspace">
        {workTab === 'account' ? (
          <div className={`workspace-panel${helpOpen ? ' is-hidden' : ''}`}>
            <AccountPanel onUser={setUser} onDeleted={resetSession} />
          </div>
        ) : workTab === 'users' && user.role === 'admin' ? (
          <div className={`workspace-panel${helpOpen ? ' is-hidden' : ''}`}>
            <UsersPanel me={user} onCoursesChanged={() => void refreshCourses()} />
          </div>
        ) : workTab === 'sounds' ? (
          <div className={`workspace-panel${helpOpen ? ' is-hidden' : ''}`}>
            <SoundLibrary isAdmin={user.role === 'admin'} onUsesChanged={() => void reloadAfterClipChange()} />
          </div>
        ) : workTab === 'guides' ? (
          <div className={`workspace-panel${helpOpen ? ' is-hidden' : ''}`}>
            <CharacterManager characters={characters} onChange={setCharacters} />
          </div>
        ) : null}
        {/* The course workspace stays mounted (hidden) under the other tabs and the help, so an
            open editor isn't lost and a running assistant reply keeps going. */}
          <div className={`course-layout${helpOpen || workTab !== 'courses' ? ' is-hidden' : ''}`}>
            <aside className="sidebar">
              {!courseId ? (
                <p className="section muted">Pick a course above, or create one with “+ New”.</p>
              ) : preview ? (
                <p className="section muted">Playtesting — use the controls on the right.</p>
              ) : (
                <>
                  {courseId && currentCourse && (
                    <PublishBar
                      courseId={courseId}
                      courseName={currentCourse.name}
                      courseSlug={currentCourse.slug}
                      coursePath={coursePath(currentCourse)}
                      publishedAt={publishedAt}
                      dirty={dirty}
                      unsaved={draftDirty || zonesDirty}
                      issues={flightIssues}
                      publishing={publishing}
                      onPublish={publishCourse}
                      onUnpublish={unpublishCourse}
                      onFixIssue={(id) => {
                        editPoint(id);
                        setFitToken((t) => t + 1);
                      }}
                    />
                  )}
                  <Toolbar
                    activeType={activeType}
                    placing={placing}
                    disabled={false}
                    onPick={pickType}
                    onCancel={cancelDraft}
                  />
                  <div className="section tool-row">
                    <div className="label-row">
                      <span className="label">Tools</span>
                      <HelpLink to="punkter/verktyg" label="verktygen" />
                    </div>
                    <div className="tool-row__grid">
                      <button
                        type="button"
                        className={`btn small tool-row__ai ${tool === 'assistant' ? 'btn-accent' : 'btn-ghost'}`}
                        onClick={() => pickTool('assistant')}
                        title="Chat with an AI that knows this walk and can build it with you"
                      >
                        ✨ AI assistant
                      </button>
                      <button
                        type="button"
                        className={`btn small ${tool === 'zones' || zoneDraft != null ? 'btn-accent' : 'btn-ghost'}`}
                        onClick={() => pickTool('zones')}
                      >
                        🔊 Zones ({zones.length})
                      </button>
                      <button
                        type="button"
                        className={`btn small ${tool === 'route' ? 'btn-accent' : 'btn-ghost'}`}
                        onClick={() => pickTool('route')}
                        title="Draw the route listeners are meant to walk"
                      >
                        〰 Route
                      </button>
                      <button
                        type="button"
                        className={`btn small ${tool === 'discover' ? 'btn-accent' : 'btn-ghost'}`}
                        onClick={() => pickTool('discover')}
                      >
                        🔍 Discover
                      </button>
                      <button
                        type="button"
                        className={`btn small ${tool === 'scout' ? 'btn-accent' : 'btn-ghost'}`}
                        onClick={() => pickTool('scout')}
                      >
                        📍 Scout
                      </button>
                      <button
                        type="button"
                        className={`btn small ${showAnalytics ? 'btn-accent' : 'btn-ghost'}`}
                        onClick={() => pickTool('analytics')}
                      >
                        📊 Analytics
                      </button>
                      <button
                        type="button"
                        className={`btn small ${multiSelect ? 'btn-accent' : 'btn-ghost'}`}
                        onClick={() => pickTool('bulk')}
                        title="Select several points to clone, delete or bulk-edit"
                      >
                        ☑ Multi-select
                      </button>
                      <button
                        type="button"
                        className={`btn small ${tool === 'settings' ? 'btn-accent' : 'btn-ghost'}`}
                        onClick={() => pickTool('settings')}
                      >
                        ⚙️ Settings
                      </button>
                    </div>
                  </div>
                  <PointList
                    points={visiblePoints}
                    onEdit={editPoint}
                    onDelete={deletePoint}
                    editingId={draft?.editingId ?? null}
                  />
                </>
              )}
            </aside>

            <MapView
              points={visiblePoints}
              draft={draft}
              fitToken={fitToken}
              onMapClick={mapClick}
              onMapDblClick={mapDblClick}
              onAnchorDrag={anchorDrag}
              onPathVertexDrag={pathVertexDrag}
              onSelectPoint={selectPoint}
              multiSelect={multiSelect}
              selectedIds={selectedIds}
              onToggleSelect={toggleSelect}
              preview={preview}
              zones={zones}
              zoneDraft={zoneDraft}
              drawingZone={zoneDraft != null}
              route={currentCourse?.route}
              routeDraft={routeDraft}
              editingRoute={tool === 'route' && routeDraft == null}
              onRouteVertexDrag={routeVertexDrag}
              annotations={annotations}
              onClearAnnotations={() => setAnnotations(null)}
              analyticsCells={showAnalytics ? analytics?.cells : undefined}
              scoutWaypoints={scoutWaypoints}
              onViewport={setDiscoverBbox}
              discoverPlaces={discoverPlaces}
              selectedPlaces={selectedPlaces}
              onTogglePlace={togglePlace}
            />

            {courseId && (
              <aside
                className={`inspector${showAssistant ? ' inspector--wide' : ''}`}
                hidden={!hasInspector}
              >
                {preview ? (
                  <PreviewPanel
                    engine={preview}
                    onStop={stopPreview}
                    zones={zones}
                    zonesDirty={zonesDirty}
                    savingZones={savingZones}
                    onZoneUpdate={(id, patch) =>
                      setZones((z) => z.map((zz) => (zz.id === id ? { ...zz, ...patch } : zz)))
                    }
                    onSaveZones={() => void saveZones()}
                    keysActive={!helpOpen}
                  />
                ) : draft ? (
                  <PointForm
                    draft={draft}
                    onChange={(patch) => {
                      // A render/upload that finishes after the author opened another point
                      // belongs to the old draft: drop it.
                      const uid = draft.uid;
                      setDraft((d) =>
                        d && d.uid === uid ? { ...d, ...(typeof patch === 'function' ? patch(d) : patch) } : d
                      );
                    }}
                    onSave={save}
                    onCancel={cancelDraft}
                    onDelete={() => draft.editingId && void deletePoint(draft.editingId)}
                    onUpload={uploadAudio}
                    onUploadFile={uploadFile}
                    onFinishPath={finishPath}
                    onUndoVertex={undoVertex}
                    onAddPoints={addPoints}
                    characters={characters}
                    points={points}
                    saving={saving}
                    uploading={uploading}
                    error={formError}
                  />
                ) : tool === 'new-course' ? (
                  <NewCourseForm
                    onCreate={(name, description) => {
                      void createCourse(name, description);
                      setTool(null);
                    }}
                    onCancel={() => setTool(null)}
                  />
                ) : tool === 'zones' ? (
                  <ZonePanel
                    zones={zones}
                    points={points}
                    drawing={zoneDraft != null}
                    draftLen={zoneDraft?.length ?? 0}
                    saving={savingZones}
                    dirty={zonesDirty}
                    onNew={() => setZoneDraft([])}
                    onFinish={finishZone}
                    onCancel={() => setZoneDraft(null)}
                    onUpdate={(id, patch) =>
                      setZones((z) => z.map((zz) => (zz.id === id ? { ...zz, ...patch } : zz)))
                    }
                    onDelete={(id) => setZones((z) => z.filter((zz) => zz.id !== id))}
                    onSave={saveZones}
                  />
                ) : tool === 'discover' ? (
                  <DiscoverPanel
                    bbox={discoverBbox}
                    places={discoverPlaces}
                    selected={selectedPlaces}
                    onResults={(ps) => {
                      setDiscoverPlaces(ps);
                      setSelectedPlaces([]);
                    }}
                    onToggle={togglePlace}
                    onSelectAll={() => setSelectedPlaces(discoverPlaces.map((_, i) => i))}
                    onClear={() => setSelectedPlaces([])}
                    onConvert={(mode) => void runConvert(mode)}
                    converting={converting}
                  />
                ) : tool === 'scout' ? (
                  <section className="section">
                    <div className="section-title">
                      Scout layer
                      <HelpLink to="scout" label="Scout" />
                    </div>
                    <select
                      className="select"
                      value={scoutId ?? ''}
                      onChange={(e) => void selectScout(e.currentTarget.value)}
                    >
                      <option value="">None</option>
                      {scoutSets.map((s) => (
                        <option key={s.id} value={s.id}>
                          📍 {s.name} ({s.waypoints.length})
                        </option>
                      ))}
                    </select>
                    <p className="hint">
                      Waypoints + notes you captured in the field (on your phone at{' '}
                      <code>/?scout</code>) appear on the map. Turn them into narrated points below.
                    </p>
                    {scoutId && (
                      <ScoutConvertPanel
                        key={scoutId}
                        waypoints={scoutWaypoints}
                        courseId={courseId}
                        onPointsCreated={addCreatedPoints}
                      />
                    )}
                  </section>
                ) : tool === 'analytics' ? (
                  <AnalyticsPanel analytics={analytics} points={points} loading={analyticsLoading} />
                ) : tool === 'route' ? (
                  <RoutePanel
                    route={currentCourse?.route}
                    drawing={routeDraft != null}
                    draftLen={routeDraft?.length ?? 0}
                    onDraw={(extend) => setRouteDraft(extend ? [...(currentCourse?.route ?? [])] : [])}
                    onUndo={() => setRouteDraft((d) => (d ? d.slice(0, -1) : d))}
                    onFinish={finishRoute}
                    onCancel={() => setRouteDraft(null)}
                    onDelete={() => saveRoute([])}
                  />
                ) : tool === 'settings' && currentCourse ? (
                  <CourseSettings
                    key={`settings-${currentCourse.id}`}
                    course={currentCourse}
                    onUpdate={async (id, patch) => {
                      await updateCourse(id, patch);
                    }}
                    onSaveSlug={saveSlug}
                    onExport={exportCourse}
                    onImport={importCourse}
                    onDelete={deleteCourse}
                  />
                ) : tool === 'bulk' ? (
                  <BulkBar
                    count={selectedIds.length}
                    total={points.length}
                    busy={bulkBusy}
                    onSelectAll={() => setSelectedIds(points.map((p) => p.id))}
                    onClear={() => setSelectedIds([])}
                    onClone={() => void cloneSelected()}
                    onDelete={() => void deleteSelected()}
                    onBulkVolume={(v) => void bulkVolume(v)}
                    onBulkSync={(m) => void bulkSync(m)}
                  />
                ) : null}
                {/* Kept mounted while other panels show, so a reply keeps streaming. */}
                {courseId && (
                  <AssistantPanel
                    key={courseId}
                    courseId={courseId}
                    guides={characters}
                    hidden={!showAssistant}
                    onChanged={assistantChanged}
                    coverUrl={currentCourse?.imageUrl}
                    onUseCover={async (url) => {
                      await updateCourse(courseId, { imageUrl: url });
                    }}
                    onAnnotate={setAnnotations}
                  />
                )}
              </aside>
            )}
          </div>
        {helpOpen && helpRoute && (
          <Suspense fallback={<p className="section muted">Loading…</p>}>
            <HelpView section={helpRoute.section} anchor={helpRoute.anchor} />
          </Suspense>
        )}
      </div>
    </div>
  );
}
