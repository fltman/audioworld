import type { AcousticZone, AudioPoint, FlightIssue } from './types';

/**
 * Pre-publish flight check: catches courses that are silently broken or unwinnable
 * before a listener (or a printed QR) ever hits them. Pure — the admin runs it live
 * and the server runs it on publish.
 */
export function flightCheck(points: AudioPoint[], zones?: AcousticZone[]): FlightIssue[] {
  const issues: FlightIssue[] = [];
  if (points.length === 0) {
    issues.push({ severity: 'warning', message: 'This course has no audio points yet.' });
  }

  // Flag reachability, with exclusive groups ("crossroads") modelled the way the listener
  // app plays them: the first member of a group a listener hears commits, raising its flags
  // and locking for good every flag its siblings set that it doesn't set itself. So each
  // group resolves to one member — or none, if the listener never walks past it. Try every
  // such combination ("world"); a point is reachable if it can trigger in at least one.
  const { settableAnywhere, reachableAnywhere, exact } = flagWorlds(points);

  for (const p of points) {
    const requires = p.requiresFlags ?? [];
    const missing = requires.filter((f) => !settableAnywhere.has(f));
    for (const f of missing) {
      issues.push({
        severity: 'error',
        message: `"${p.name}" requires flag "${f}", which no reachable point sets — it can never trigger.`,
        pointId: p.id,
      });
    }
    if (exact && missing.length === 0 && requires.length > 0 && !reachableAnywhere.has(p.id)) {
      issues.push({
        severity: 'error',
        message: `"${p.name}" requires ${requires.map((f) => `"${f}"`).join(' and ')}, but no single walk can raise them all — an exclusive choice rules one out. It can never trigger.`,
        pointId: p.id,
      });
    }
    if (!p.audio?.url?.trim()) {
      issues.push({ severity: 'error', message: `"${p.name}" has no audio URL.`, pointId: p.id });
    }
    if ((p.type === 'path' || p.type === 'path_triggered') && p.path.length < 2) {
      issues.push({
        severity: 'error',
        message: `"${p.name}" is a path with fewer than 2 points.`,
        pointId: p.id,
      });
    }
    if ('stops' in p && p.stops) {
      for (const s of p.stops) {
        if (s.audio && !s.audio.url.trim()) {
          issues.push({
            severity: 'warning',
            message: `"${p.name}" stop #${s.index + 1} has an empty clip URL.`,
            pointId: p.id,
          });
        }
        // The guide only pauses — and a stop's clip only plays — while it dwells there.
        if (s.audio?.url.trim() && !(s.dwellSec > 0)) {
          issues.push({
            severity: 'warning',
            message: `"${p.name}" stop #${s.index + 1} has a clip but no wait time, so the clip never plays — give it a wait (s).`,
            pointId: p.id,
          });
        }
      }
    }
  }

  for (const z of zones ?? []) {
    if (z.polygon.length < 3) {
      issues.push({ severity: 'error', message: `Zone "${z.name}" needs at least 3 corners.` });
    }
  }
  // "Next sound" links must lead somewhere a listener can be shown.
  const byId = new Map(points.map((p) => [p.id, p]));
  for (const p of points) {
    for (const id of p.next ?? []) {
      const target = byId.get(id);
      if (!target || id === p.id) {
        issues.push({ severity: 'warning', message: `"${p.name}" points to a next sound that no longer exists.`, pointId: p.id });
      } else if (target.hidden) {
        issues.push({
          severity: 'warning',
          message: `"${p.name}" points to "${target.name}" as next, but it's hidden on the listener's screen — no arrow will show.`,
          pointId: p.id,
        });
      }
    }
  }

  return issues;
}

/** Beyond this many crossroad combinations, skip the exclusive-choice analysis. */
const MAX_WORLDS = 1024;
/** …or when combinations × points passes this: each combination re-walks every point until
 *  nothing changes, and the check runs on the server during every publish. */
const MAX_WORLD_WORK = 100_000;

/**
 * Which flags can be raised, and which points can trigger, in at least one way the
 * exclusive groups can resolve. `exact` is false when there were too many combinations
 * to try; then groups are ignored (every flag counts as settable, nothing is locked).
 */
function flagWorlds(points: AudioPoint[]): {
  settableAnywhere: Set<string>;
  reachableAnywhere: Set<string>;
  exact: boolean;
} {
  const groups = new Map<string, AudioPoint[]>();
  for (const p of points) {
    if (p.flagGroup && p.setsFlags?.length) groups.set(p.flagGroup, [...(groups.get(p.flagGroup) ?? []), p]);
  }
  const names = [...groups.keys()];
  let count = 1;
  for (const n of names) count *= groups.get(n)!.length + 1;
  const exact = count <= MAX_WORLDS && count * points.length <= MAX_WORLD_WORK;

  const settableAnywhere = new Set<string>();
  const reachableAnywhere = new Set<string>();
  const run = (choice: Map<string, AudioPoint | null>) => {
    const locked = new Set<string>();
    for (const [g, chosen] of choice) {
      if (!chosen) continue;
      const mine = new Set(chosen.setsFlags ?? []);
      for (const o of groups.get(g)!) {
        if (o !== chosen) for (const f of o.setsFlags ?? []) if (!mine.has(f)) locked.add(f);
      }
    }
    const settable = new Set<string>();
    const reachable = new Set<string>();
    let changed = true;
    while (changed) {
      changed = false;
      for (const p of points) {
        if (!(p.requiresFlags ?? []).every((f) => settable.has(f))) continue;
        if (!reachable.has(p.id)) {
          reachable.add(p.id);
          changed = true;
        }
        // A group member only raises flags if it's the one this world commits to.
        if (exact && p.flagGroup && groups.has(p.flagGroup) && choice.get(p.flagGroup) !== p) continue;
        for (const f of p.setsFlags ?? []) {
          if (!locked.has(f) && !settable.has(f)) {
            settable.add(f);
            changed = true;
          }
        }
      }
    }
    for (const f of settable) settableAnywhere.add(f);
    for (const id of reachable) reachableAnywhere.add(id);
  };

  if (!exact) {
    run(new Map());
    return { settableAnywhere, reachableAnywhere, exact };
  }
  const choose = (i: number, choice: Map<string, AudioPoint | null>) => {
    if (i === names.length) return run(choice);
    for (const option of [null, ...groups.get(names[i])!]) {
      choice.set(names[i], option);
      choose(i + 1, choice);
    }
    choice.delete(names[i]);
  };
  choose(0, new Map());
  return { settableAnywhere, reachableAnywhere, exact };
}
