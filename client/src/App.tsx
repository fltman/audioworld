import { useEffect, useState } from 'react';
import type { Course } from '@audioworld/shared';
import { coursePath, isValidSlug, isValidUsername, isWellFormedSlug } from '@audioworld/shared';
import { CoursePicker } from './screens/CoursePicker';
import { StartGate } from './screens/StartGate';
import { Experience } from './screens/Experience';
import { Scout } from './screens/Scout';
import { ApiError, getAuthor, getCourseByPath, getCourseBySlug } from './api';
import { Terms } from './screens/Terms';
import type { ExperienceEngine } from './services/experience';

type Phase =
  | { name: 'picker'; notice?: string }
  | { name: 'resolving'; address: Address }
  | { name: 'terms' }
  | { name: 'author'; username: string }
  | { name: 'gate'; courseId: string; course: Course | null }
  | { name: 'experience'; engine: ExperienceEngine; course: Course };

const PARAMS = new URLSearchParams(window.location.search);
const PREFER_SIM = PARAMS.get('sim') === '1';

// Course ids are UUIDs; anything else in ?course= is ignored (it flows into API paths
// and storage/cache keys, so it must not be attacker-shaped free text).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A walk's address: `/<username>/<slug>`, or an old site-wide `/<slug>` (from before user addresses). */
type Address = { username: string; slug: string } | { username: null; slug: string };

function pathAddress(): Address | null {
  const parts = window.location.pathname.split('/').filter(Boolean).map((p) => p.toLowerCase());
  // The walk part may be a word reserved later (only the first segment must avoid those).
  if (parts.length === 2 && isValidUsername(parts[0]!) && isWellFormedSlug(parts[1]!)) {
    return { username: parts[0]!, slug: parts[1]! };
  }
  if (parts.length === 1 && isValidSlug(parts[0]!)) return { username: null, slug: parts[0]! };
  return null;
}

const showsAt = (a: Address) => (a.username ? `/${a.username}/${a.slug}` : `/${a.slug}`);

function initialPhase(): Phase {
  const courseId = PARAMS.get('course');
  if (courseId && UUID_RE.test(courseId)) return { name: 'gate', courseId, course: null };
  if (window.location.pathname.replace(/\/+$/, '') === '/terms') return { name: 'terms' };
  const address = pathAddress();
  return address ? { name: 'resolving', address } : { name: 'picker' };
}

/** Keep the address bar on the open course's address (so it is the share link), or `/`.
 *  An old `/<slug>` link lands on the walk's current `/<username>/<slug>`. */
function showAddress(course: Course | null | string): void {
  const path = typeof course === 'string' ? course : ((course && coursePath(course)) ?? '/');
  try {
    window.history.replaceState(null, '', PREFER_SIM ? `${path}?sim=1` : path);
  } catch {
    /* sandboxed — the address just doesn't update */
  }
}

export default function App() {
  const [phase, setPhase] = useState<Phase>(initialPhase);
  // Field-scouting is a separate authoring flow reached at ?scout — it has its own login.
  const [scouting, setScouting] = useState(() => PARAMS.get('scout') !== null);

  // An address opens its course straight at the start gate.
  const resolving = phase.name === 'resolving' ? phase.address : null;
  const resolvingKey = resolving ? showsAt(resolving) : null;
  useEffect(() => {
    if (!resolving) return;
    let live = true;
    // `/<x>` is an old walk address, else an author's page.
    const lookup: Promise<Course | { author: string }> = resolving.username
      ? getCourseByPath(resolving.username, resolving.slug)
      : getCourseBySlug(resolving.slug).catch(async (e: unknown) => {
          // Only "no such walk" falls through to an author page — not a lost connection.
          if (!(e instanceof ApiError && e.status === 404) || !isValidUsername(resolving.slug)) throw e;
          const profile = await getAuthor(resolving.slug);
          return { author: profile.username };
        });
    lookup
      .then((found) => {
        if (!live) return;
        if ('author' in found) {
          setPhase({ name: 'author', username: found.author });
          return;
        }
        showAddress(found);
        setPhase({ name: 'gate', courseId: found.id, course: found });
      })
      .catch((e: unknown) => {
        if (!live) return;
        if (e instanceof ApiError && e.status === 404) {
          showAddress(null);
          setPhase({ name: 'picker', notice: `There is no walk at ${showsAt(resolving)} — pick one below.` });
          return;
        }
        // Weak signal at a trailhead: keep the address (so reloading tries again), say why.
        setPhase({
          name: 'picker',
          notice: `Couldn’t open ${showsAt(resolving)} — check your connection and reload the page.`,
        });
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvingKey]);

  if (scouting) return <Scout onExit={() => setScouting(false)} />;

  switch (phase.name) {
    case 'terms':
      return (
        <Terms
          onBack={() => {
            showAddress(null);
            setPhase({ name: 'picker' });
          }}
        />
      );

    case 'resolving':
      return (
        <div className="screen screen--picker">
          <div className="notice">Opening the walk…</div>
        </div>
      );

    case 'picker':
    case 'author':
      return (
        <CoursePicker
          key={phase.name === 'author' ? phase.username : ''}
          author={phase.name === 'author' ? phase.username : undefined}
          onAllWalks={() => {
            showAddress(null);
            setPhase({ name: 'picker' });
          }}
          notice={phase.name === 'picker' ? phase.notice : undefined}
          onPick={(course) => {
            showAddress(course);
            setPhase({ name: 'gate', courseId: course.id, course });
          }}
        />
      );

    case 'gate':
      return (
        <StartGate
          courseId={phase.courseId}
          course={phase.course}
          preferSim={PREFER_SIM}
          onReady={(engine, _sim, course) => setPhase({ name: 'experience', engine, course })}
          onBack={() => {
            showAddress(null);
            setPhase({ name: 'picker' });
          }}
          onAuthor={(username) => {
            showAddress(`/${username}`);
            setPhase({ name: 'author', username });
          }}
        />
      );

    case 'experience':
      return (
        <Experience
          engine={phase.engine}
          course={phase.course}
          onExit={() => {
            phase.engine.dispose();
            setPhase({ name: 'gate', courseId: phase.course.id, course: phase.course });
          }}
        />
      );
  }
}
