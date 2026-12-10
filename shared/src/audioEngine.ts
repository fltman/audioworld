import type { AcousticZone, PlaybackOptions, ReverbCharacter } from './types';

/** Synthesized impulse-response presets per reverb character: [length s, decay power]. */
const REVERB: Record<ReverbCharacter, { seconds: number; decay: number }> = {
  outdoor: { seconds: 0.25, decay: 1.2 },
  room: { seconds: 0.6, decay: 2.0 },
  hall: { seconds: 1.8, decay: 2.6 },
  cathedral: { seconds: 3.6, decay: 3.2 },
  tunnel: { seconds: 2.4, decay: 1.6 },
};

/** Per-frame instruction for one point, produced by the experience engine. */
export interface FrameSource {
  id: string;
  /** Absolute media URL. */
  url: string;
  playback: PlaybackOptions;
  audible: boolean;
  /** Relative azimuth in degrees (0 = dead ahead, +90 = right). */
  az: number;
  /** Elevation angle in radians (+up); places the source above/below on the unit sphere. */
  elevation?: number;
  /** Target loudness 0..1. */
  gain: number;
  /** Doppler playback rate (1 = no shift); recreated sources inherit the last value. */
  playbackRate?: number;
  /** Air-absorption low-pass cutoff in Hz (far = duller); undefined leaves it open. */
  cutoffHz?: number;
  /** For global/shared points: seconds into the shared timeline, so playback starts
   *  at the same point in the loop on every device. Undefined = start at 0. */
  startOffsetSec?: number;
}

interface SourceNode {
  url: string;
  panner: PannerNode;
  /** Distance air-absorption low-pass, between the source and the panner. */
  lowpass: BiquadFilterNode;
  gain: GainNode;
  /** Latest Doppler rate, so a recreated one-shot source starts at the right pitch. */
  rate: number;
  /** Transient — AudioBufferSourceNodes are one-shot, recreated on each (re)start. */
  src: AudioBufferSourceNode | null;
  loop: boolean;
  stopAfter: boolean;
  reload: boolean;
  wasAudible: boolean;
  /** A one-shot (stopAfter) source has finished and should stay silent until re-entry. */
  ended: boolean;
  /** Gap between loop iterations in ms; > 0 = "gapped loop" (one-shots + a restart timer). */
  loopGapMs: number;
  /** Pending restart timer during a loop gap; cleared on silence and in dispose(). */
  gapTimer: number | null;
  /** ctx time this source was last audible, for releasing ones left far behind. */
  lastAudibleAt: number;
  /** ctx time the current source starts(ed) and its buffer offset, to measure drift
   *  against the shared timeline of a global source. */
  startCtx: number;
  startOff: number;
  /** ctx time of the last drift correction, so a resync can't thrash. */
  lastResync: number;
  /** Timed by the shared clock: gapped iterations are scheduled from it, not a timer. */
  globalSync: boolean;
}

/** Re-seek a global loop when it drifts this far from the shared timeline (seconds). */
const RESYNC_DRIFT_SEC = 0.25;
const RESYNC_MIN_INTERVAL_SEC = 5;

/** Loudness of a zone's ambient bed when the zone doesn't set `ambienceVolume`. */
export const DEFAULT_AMBIENCE_VOLUME = 0.6;

const POS_TC = 0.05; // panner glide
const GAIN_TC = 0.08; // loudness glide
const RATE_TC = 0.06; // Doppler pitch glide
const CUTOFF_TC = 0.08; // air-absorption filter glide
const EVICT_AFTER_SEC = 180; // release a source not heard for this long (decoded audio is big)
const EVICT_SWEEP_SEC = 20; // how often to look for such sources
const LOAD_RETRY_MS = 4000; // retry a failed clip download this often while it should play

/**
 * Web Audio spatializer built on decoded AudioBuffers. Shared by the client
 * experience and the admin playtest (single source of truth).
 *
 * We deliberately avoid HTMLAudioElement + createMediaElementSource: iOS Safari
 * will only play ONE media-element-backed source at a time, so a soundscape with
 * several audible points collapses to a single voice on iPhone. Decoding each clip
 * to an AudioBuffer and playing it through an AudioBufferSourceNode lets iOS mix
 * many spatialized voices at once.
 *
 * Each point keeps a persistent HRTF panner + gain (panner rolloff = 0; we drive
 * loudness ourselves so distance attenuation matches the HUD). The listener stays
 * at the origin facing -Z and sources sit on the unit circle by relative azimuth,
 * so the mix rotates as the user turns.
 *
 * Browser-only: instantiate this only in a browser (it uses Web Audio + fetch).
 * The module is safe to import in Node (nothing runs at import time).
 */
export class AudioEngine {
  private readonly ctx: AudioContext;
  private readonly master: GainNode;
  /** Brick-wall-ish limiter on the master bus so overlapping loud sources (dense
   *  clusters, a cathedral zone at high wet) can't hard-clip a phone speaker. */
  private readonly limiter: DynamicsCompressorNode;
  private readonly nodes = new Map<string, SourceNode>();
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly loading = new Set<string>();
  /** When a clip last failed to load, so an audible point retries with a backoff. */
  private readonly failedAt = new Map<string, number>();
  /** Sources released while finished, so a re-created "Play once" stays done. */
  private readonly finishedIds = new Set<string>();
  private lastSweep = 0;

  // Acoustic-zone reverb: the whole mix is tapped into a convolver whose send level +
  // impulse are crossfaded as the listener enters/leaves zones, plus an ambient bed.
  // Two parallel convolver sends so a zone change cross-fades between impulses (the
  // old tail decays on its own send) instead of hot-swapping one live convolver.
  private readonly reverbConvolvers: [ConvolverNode, ConvolverNode];
  private readonly reverbSends: [GainNode, GainNode];
  private activeReverb: 0 | 1 = 0;
  private readonly impulses = new Map<ReverbCharacter, AudioBuffer>();
  /** Current ambient bed (its own gain, for independent cross-fades). */
  private ambient: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  /** Desired ambient URL — guards the async decode against a zone change mid-load. */
  private ambientTarget: string | null = null;
  private disposed = false;
  /** Latest desired ambient volume, applied even if set while the bed is still loading. */
  private ambientVolume = DEFAULT_AMBIENCE_VOLUME;
  /** Pending ambient fade-out stop timers, cancelled on dispose. */
  private readonly ambientTimers = new Set<number>();

  constructor(ctx: AudioContext) {
    this.ctx = ctx;

    // Everything (dry sources + reverb returns + ambient) sums into master, then through
    // the limiter to the speakers, so the summed peak is caught before the DAC clips.
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -6; // start catching peaks a little below full scale
    this.limiter.knee.value = 4;
    this.limiter.ratio.value = 12; // high ratio → acts as a limiter, not gentle compression
    this.limiter.attack.value = 0.003;
    this.limiter.release.value = 0.25;
    this.limiter.connect(ctx.destination);

    this.master = ctx.createGain();
    this.master.gain.value = 1;
    this.master.connect(this.limiter);

    this.reverbConvolvers = [ctx.createConvolver(), ctx.createConvolver()];
    this.reverbSends = [ctx.createGain(), ctx.createGain()];
    for (let i = 0; i < 2; i++) {
      this.reverbSends[i]!.gain.value = 0;
      this.master.connect(this.reverbSends[i]!);
      this.reverbSends[i]!.connect(this.reverbConvolvers[i]!);
      this.reverbConvolvers[i]!.connect(this.limiter);
    }
  }

  setMuted(muted: boolean): void {
    this.master.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.05);
  }

  /** A short spatialized navigation ping (eyes-up sonar): a tone at `azimuthDeg`,
   *  a brighter double-length tone for the 'arrive' earcon. Fire-and-forget. */
  ping(azimuthDeg: number, kind: 'nav' | 'arrive' = 'nav'): void {
    // While the context is suspended its clock stands still: pings would queue at one instant
    // (their cleanup can't run either) and all sound at once on resume.
    if (this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = kind === 'arrive' ? 900 : 540;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(0.28, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + (kind === 'arrive' ? 0.32 : 0.16));
    const panner = this.ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.rolloffFactor = 0;
    const rad = (azimuthDeg * Math.PI) / 180;
    const x = Math.sin(rad);
    const z = -Math.cos(rad);
    if (panner.positionX) {
      panner.positionX.value = x;
      panner.positionY.value = 0;
      panner.positionZ.value = z;
    } else {
      panner.setPosition(x, 0, z);
    }
    osc.connect(gain).connect(panner).connect(this.master);
    osc.start(now);
    osc.stop(now + (kind === 'arrive' ? 0.34 : 0.18));
    osc.onended = () => {
      try {
        osc.disconnect();
        gain.disconnect();
        panner.disconnect();
      } catch {
        /* already torn down */
      }
    };
  }

  /** Enter/leave an acoustic zone: cross-fade the reverb send + impulse and the ambient bed. */
  setZone(zone: AcousticZone | null): void {
    const t = this.ctx.currentTime;
    if (zone) {
      // Load the new impulse onto the idle convolver, then cross-fade sends: the old
      // tail keeps ringing on its own send as it fades, so there's no swap click.
      const next = (1 - this.activeReverb) as 0 | 1;
      this.reverbConvolvers[next]!.buffer = this.impulse(zone.reverb);
      this.reverbSends[this.activeReverb]!.gain.setTargetAtTime(0, t, 0.35);
      this.reverbSends[next]!.gain.setTargetAtTime(Math.max(0, Math.min(1, zone.wet)), t, 0.35);
      this.activeReverb = next;
    } else {
      this.reverbSends[this.activeReverb]!.gain.setTargetAtTime(0, t, 0.35);
    }

    const url = zone?.ambienceUrl || null;
    if (url === this.ambientTarget) {
      this.setAmbienceVolume(zone?.ambienceVolume ?? DEFAULT_AMBIENCE_VOLUME);
      return;
    }
    this.ambientVolume = Math.max(0, Math.min(1, zone?.ambienceVolume ?? DEFAULT_AMBIENCE_VOLUME));
    this.ambientTarget = url;
    this.fadeOutAmbient();
    if (url) void this.startAmbient(url);
  }

  /** Re-set the current zone's reverb amount in place (an author dragging its slider),
   *  without the impulse cross-fade a zone change does. */
  setReverbWet(wet: number): void {
    const send = this.reverbSends[this.activeReverb]!;
    send.gain.setTargetAtTime(Math.max(0, Math.min(1, wet)), this.ctx.currentTime, 0.1);
  }

  /** Re-level the current zone's ambient bed (e.g. while an author mixes it by ear). */
  setAmbienceVolume(volume: number): void {
    this.ambientVolume = Math.max(0, Math.min(1, volume));
    this.ambient?.gain.gain.setTargetAtTime(this.ambientVolume, this.ctx.currentTime, 0.3);
  }

  private impulse(char: ReverbCharacter): AudioBuffer {
    const cached = this.impulses.get(char);
    if (cached) return cached;
    const { seconds, decay } = REVERB[char] ?? REVERB.room;
    const rate = this.ctx.sampleRate;
    const len = Math.max(1, Math.floor(rate * seconds));
    const buf = this.ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
      }
    }
    this.impulses.set(char, buf);
    return buf;
  }

  private async startAmbient(url: string): Promise<void> {
    await this.loadBuffer(url);
    if (this.disposed || this.ambientTarget !== url) return; // zone changed while decoding
    const buffer = this.buffers.get(url);
    if (!buffer) {
      // Failed (or still loading elsewhere): try again shortly while we're still in the zone.
      const id = window.setTimeout(() => {
        this.ambientTimers.delete(id);
        if (this.ambientTarget === url && !this.ambient) void this.startAmbient(url);
      }, LOAD_RETRY_MS);
      this.ambientTimers.add(id);
      return;
    }
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    gain.connect(this.master);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.connect(gain);
    // Use the latest desired volume — it may have been re-set while we were loading.
    gain.gain.setTargetAtTime(this.ambientVolume, this.ctx.currentTime, 0.5);
    try {
      src.start();
    } catch {
      /* start race */
    }
    this.ambient = { src, gain };
  }

  private fadeOutAmbient(): void {
    const a = this.ambient;
    this.ambient = null;
    if (!a) return;
    // Linear ramp to a true zero (an exponential never reaches 0, so a fixed-time stop
    // would truncate an audible residual — a click). Stop just after the ramp lands.
    const t = this.ctx.currentTime;
    a.gain.gain.cancelScheduledValues(t);
    a.gain.gain.setValueAtTime(a.gain.gain.value, t);
    a.gain.gain.linearRampToValueAtTime(0, t + 0.5);
    const id = window.setTimeout(() => {
      this.ambientTimers.delete(id);
      try {
        a.src.stop();
        a.src.disconnect();
        a.gain.disconnect();
      } catch {
        /* already torn down */
      }
    }, 600);
    this.ambientTimers.add(id);
  }

  /** Reconcile the audio graph with this frame's sources. */
  update(sources: FrameSource[]): void {
    const t = this.ctx.currentTime;

    for (const fs of sources) {
      // Lazy: never fetch/build audio for a source the user hasn't reached yet.
      if (!fs.audible && !this.nodes.has(fs.id)) continue;

      const node = this.ensure(fs);
      const gapSec = fs.playback.loopGapSec ?? 0;
      const looping = fs.playback.loop && !fs.playback.stopAfter;
      node.loopGapMs = looping && gapSec > 0 ? gapSec * 1000 : 0;
      // node.loop drives the *native* seamless loop; a gapped loop plays one-shots + a timer.
      node.loop = looping && node.loopGapMs === 0;
      node.stopAfter = fs.playback.stopAfter;
      node.reload = fs.playback.reload;

      // Direction: place on the unit sphere by relative azimuth + elevation.
      const rad = (fs.az * Math.PI) / 180;
      const el = fs.elevation ?? 0;
      const ce = Math.cos(el);
      this.position(node.panner, Math.sin(rad) * ce, Math.sin(el), -Math.cos(rad) * ce, t);

      // Air-absorption: dull the far side of the field.
      if (fs.cutoffHz != null) node.lowpass.frequency.setTargetAtTime(fs.cutoffHz, t, CUTOFF_TC);
      node.globalSync = fs.startOffsetSec != null && (node.loop || node.loopGapMs > 0);
      // Doppler: nudge the pitch of whatever source is currently playing. Not for loops
      // on the shared timeline: a pitch shift is a tempo shift and would drift the phase.
      if (node.globalSync) {
        node.rate = 1;
      } else if (fs.playbackRate != null) {
        node.rate = fs.playbackRate;
        if (node.src) node.src.playbackRate.setTargetAtTime(fs.playbackRate, t, RATE_TC);
      }

      if (fs.audible) {
        const entering = !node.wasAudible;
        // Re-arm a finished one-shot on re-entry — except "Play once" (stopAfter), which
        // stays done unless "Restart on re-entry" is also set. Otherwise GPS jitter at the
        // edge of the radius would replay the story (or re-fire a jumpscare) on every crossing.
        if (entering && node.ended && (!node.stopAfter || node.reload)) node.ended = false;
        // A clip that failed to download (spotty mobile data) is retried while the point is
        // audible, rather than leaving it silent for the rest of the walk.
        if (!this.buffers.has(node.url)) this.retryLoad(node.url);

        if (!node.ended && node.globalSync) {
          this.syncGlobal(node, fs.startOffsetSec ?? 0, t);
        } else if (!node.ended) {
          if (!node.src && node.gapTimer === null) {
            this.startSource(node, fs.startOffsetSec); // first play (seeks global sources into sync)
          } else if (entering && node.reload) {
            this.startSource(node, fs.startOffsetSec); // reload: restart
          }
        }
        node.gain.gain.setTargetAtTime(node.ended ? 0 : fs.gain, t, GAIN_TC);
        node.wasAudible = true;
      } else {
        node.gain.gain.setTargetAtTime(0, t, GAIN_TC);
        // Out of range a source keeps running silently: a native loop keeps its phase, and a
        // one-shot story survives a brief GPS wobble instead of starting over. Only
        // "restart on re-entry" and gapped-loop sources are stopped, so the next entry
        // starts fresh. (A one-shot that finishes while you're away replays on re-entry.)
        if (!node.loop && (node.reload || node.loopGapMs > 0)) {
          this.clearGap(node);
          this.stopSource(node);
        }
        node.wasAudible = false;
      }
      if (fs.audible) node.lastAudibleAt = t;
    }
    if (t - this.lastSweep > EVICT_SWEEP_SEC) {
      this.lastSweep = t;
      this.evictStale(t);
    }
  }

  /**
   * Keep a looping global source on the shared timeline. One period is the clip plus its
   * gap; inside the gap it stays silent and the next iteration is scheduled on the audio
   * clock (no wall-clock timer to accumulate jitter). A playing source that has drifted —
   * the server clock offset arrived late, iOS suspended the context — is re-seeked.
   */
  private syncGlobal(node: SourceNode, clockSec: number, t: number): void {
    const buffer = this.buffers.get(node.url);
    if (!buffer || buffer.duration <= 0) return;
    const dur = buffer.duration;
    const period = dur + node.loopGapMs / 1000;
    const phase = ((clockSec % period) + period) % period;
    if (node.src) {
      if (t - node.lastResync < RESYNC_MIN_INTERVAL_SEC) return;
      const actual = (((node.startOff + (t - node.startCtx)) % period) + period) % period;
      const drift = ((((phase - actual) % period) + period * 1.5) % period) - period / 2;
      if (Math.abs(drift) <= RESYNC_DRIFT_SEC) return;
      node.lastResync = t;
    }
    if (phase < dur) this.startSource(node, phase);
    else this.startSource(node, 0, t + (period - phase));
  }

  /**
   * Release sources the listener left behind minutes ago. Decoded PCM is large (a 4-min
   * stereo clip is ~90 MB), and keeping every clip of a long walk in memory gets the tab
   * killed on an iPhone. A released source is rebuilt — and its clip re-fetched, usually
   * from the HTTP/offline cache — if the listener comes back.
   */
  private evictStale(t: number): void {
    for (const [id, node] of this.nodes) {
      if (node.wasAudible || t - node.lastAudibleAt < EVICT_AFTER_SEC) continue;
      // A "Play once" released while still playing (out of earshot) counts as heard: rebuilt,
      // it would start over from the beginning.
      if (node.ended || (node.stopAfter && !node.reload && node.src)) this.finishedIds.add(id);
      this.clearGap(node);
      this.stopSource(node);
      try {
        node.lowpass.disconnect();
        node.panner.disconnect();
        node.gain.disconnect();
      } catch {
        /* already torn down */
      }
      this.nodes.delete(id);
    }
    const inUse = new Set<string>([...this.nodes.values()].map((n) => n.url));
    if (this.ambientTarget) inUse.add(this.ambientTarget);
    for (const url of this.buffers.keys()) if (!inUse.has(url)) this.buffers.delete(url);
  }

  /** Ids of sources that have played out — saved with a run, so a resumed walk doesn't
   *  replay its "Play once" clips and jump-scares. */
  finishedSourceIds(): string[] {
    const out = new Set(this.finishedIds);
    for (const [id, node] of this.nodes) if (node.ended) out.add(id);
    return [...out];
  }

  /** Restore finished sources from a saved run (before they're first heard). */
  markFinished(ids: Iterable<string>): void {
    for (const id of ids) this.finishedIds.add(id);
  }

  dispose(): void {
    this.disposed = true;
    this.ambientTarget = null;
    for (const node of this.nodes.values()) {
      this.clearGap(node);
      this.stopSource(node);
      try {
        node.lowpass.disconnect();
        node.panner.disconnect();
        node.gain.disconnect();
      } catch {
        /* already torn down */
      }
    }
    this.nodes.clear();
    for (const id of this.ambientTimers) window.clearTimeout(id);
    this.ambientTimers.clear();
    try {
      this.ambient?.src.stop();
      this.ambient?.src.disconnect();
      this.ambient?.gain.disconnect();
    } catch {
      /* already torn down */
    }
    this.ambient = null;
    try {
      for (const s of this.reverbSends) s.disconnect();
      for (const c of this.reverbConvolvers) c.disconnect();
      this.master.disconnect();
      this.limiter.disconnect();
    } catch {
      /* noop */
    }
  }

  private ensure(fs: FrameSource): SourceNode {
    const existing = this.nodes.get(fs.id);
    if (existing) return existing;

    const panner = this.ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'linear';
    panner.refDistance = 1;
    panner.maxDistance = 10_000;
    panner.rolloffFactor = 0;

    const lowpass = this.ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 18000;

    const gain = this.ctx.createGain();
    gain.gain.value = 0;

    lowpass.connect(panner);
    panner.connect(gain);
    gain.connect(this.master);

    const node: SourceNode = {
      url: fs.url,
      panner,
      lowpass,
      gain,
      rate: 1,
      src: null,
      loop: fs.playback.loop && !fs.playback.stopAfter,
      stopAfter: fs.playback.stopAfter,
      reload: fs.playback.reload,
      wasAudible: false,
      ended: this.finishedIds.has(fs.id),
      loopGapMs: 0,
      gapTimer: null,
      lastAudibleAt: this.ctx.currentTime,
      startCtx: 0,
      startOff: 0,
      lastResync: -Infinity,
      globalSync: false,
    };
    this.nodes.set(fs.id, node);
    void this.loadBuffer(fs.url);
    return node;
  }

  /**
   * (Re)start playback for a node. `offsetSec` seeks into the buffer so global/shared
   * sources begin at the same point in the loop on every device. No-op until decoded.
   */
  private startSource(node: SourceNode, offsetSec = 0, when = 0): void {
    const buffer = this.buffers.get(node.url);
    if (!buffer) return; // not decoded yet — retried on the next audible frame
    this.clearGap(node);
    this.stopSource(node);

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = node.loop;
    src.playbackRate.value = node.rate;
    src.connect(node.lowpass);
    src.onended = () => {
      if (src !== node.src) return;
      node.src = null;
      if (node.loop) return; // native seamless loop never ends on its own
      if (node.globalSync) return; // the next update() schedules the next iteration
      if (node.loopGapMs > 0 && node.wasAudible) {
        // Gapped loop: wait out the silence, then play the next iteration if still audible.
        node.gapTimer = window.setTimeout(() => {
          node.gapTimer = null;
          if (node.wasAudible && !node.ended) this.startSource(node);
        }, node.loopGapMs);
      } else {
        node.ended = true; // a one-shot finished
      }
    };
    node.src = src;
    const dur = buffer.duration;
    const off = dur > 0 ? ((offsetSec % dur) + dur) % dur : 0;
    node.startCtx = Math.max(when, this.ctx.currentTime);
    node.startOff = off;
    try {
      src.start(when, off);
    } catch {
      /* start races */
    }
  }

  /** Cancel a pending loop-gap restart (on silence, restart or dispose). */
  private clearGap(node: SourceNode): void {
    if (node.gapTimer !== null) {
      window.clearTimeout(node.gapTimer);
      node.gapTimer = null;
    }
  }

  private stopSource(node: SourceNode): void {
    const src = node.src;
    if (!src) return;
    node.src = null;
    try {
      src.onended = null;
      src.stop();
    } catch {
      /* already stopped */
    }
    try {
      src.disconnect();
    } catch {
      /* noop */
    }
  }

  private position(p: PannerNode, x: number, y: number, z: number, t: number): void {
    if (p.positionX) {
      p.positionX.setTargetAtTime(x, t, POS_TC);
      p.positionY.setTargetAtTime(y, t, POS_TC);
      p.positionZ.setTargetAtTime(z, t, POS_TC);
    } else {
      p.setPosition(x, y, z);
    }
  }

  private async loadBuffer(url: string): Promise<void> {
    if (this.disposed || this.buffers.has(url) || this.loading.has(url)) return;
    this.loading.add(url);
    try {
      const res = await fetch(url, { mode: 'cors' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const arr = await res.arrayBuffer();
      const buffer = await this.decode(arr);
      this.buffers.set(url, buffer);
    } catch {
      this.failedAt.set(url, performance.now()); // update() retries after a backoff
    } finally {
      this.loading.delete(url);
    }
  }

  /** Retry a clip that failed to load, at most every few seconds. */
  private retryLoad(url: string): void {
    const failed = this.failedAt.get(url);
    if (failed == null || performance.now() - failed < LOAD_RETRY_MS) return;
    this.failedAt.delete(url);
    void this.loadBuffer(url);
  }

  /** decodeAudioData with a callback fallback for older Safari. */
  private decode(arr: ArrayBuffer): Promise<AudioBuffer> {
    return new Promise((resolve, reject) => {
      const maybe = this.ctx.decodeAudioData(arr, resolve, reject);
      if (maybe && typeof maybe.then === 'function') maybe.then(resolve, reject);
    });
  }
}
