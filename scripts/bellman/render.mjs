/**
 * Render every clip of "I Bellmans fotspår" into audio/out/*.mp3 (+ durations.json).
 *
 *  1. Voices: ElevenLabs text-to-speech (model eleven_v4), one request per line.
 *  2. Songs: ElevenLabs music, Bellman's words sung over a composition plan.
 *  3. Sound effects: ElevenLabs sound generation.
 *  4. Clips: single sources are loudness-normalised; mixes are layered with ffmpeg first.
 *
 *   ELEVENLABS_API_KEY=... node scripts/bellman/render.mjs
 *
 * Sources are cached by content in audio/src: a changed line, song or prompt is regenerated,
 * unchanged ones are reused, so re-runs only pay for what changed.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLIPS, LINES, SFX, SONGS, SONG_GLOBAL_NEGATIVE, TTS_MODEL, VOICES } from './course.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, 'audio', 'src');
const OUT = join(HERE, 'audio', 'out');
const KEY = process.env.ELEVENLABS_API_KEY;
if (!KEY) throw new Error('ELEVENLABS_API_KEY is not set');
mkdirSync(SRC, { recursive: true });
mkdirSync(OUT, { recursive: true });

// Target loudness (LUFS) per kind of clip.
const LUFS = { voice: -16, music: -17, sfx: -18, bed: -22 };

const run = (cmd, args) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const duration = (file) =>
  Number(run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).trim());

/** POST to ElevenLabs and return the audio bytes, retrying briefly on rate limits. */
async function eleven(path, body) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`https://api.elevenlabs.io/v1${path}`, {
      method: 'POST',
      headers: { 'xi-api-key': KEY, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.ok) return Buffer.from(await res.arrayBuffer());
    if ((res.status === 429 || res.status >= 500) && attempt < 4) {
      await new Promise((r) => setTimeout(r, 5000 * (attempt + 1)));
      continue;
    }
    throw new Error(`${path}: ${res.status} ${(await res.text()).slice(0, 300)}`);
  }
}

/** Render one source once; `key` is what it's made from, so a change re-renders it. */
async function cached(file, key, make) {
  const meta = `${file}.json`;
  if (existsSync(file) && existsSync(meta) && readFileSync(meta, 'utf8') === key) return file;
  writeFileSync(file, await make());
  writeFileSync(meta, key);
  return file;
}

function renderVoice(name) {
  const [role, text] = LINES[name];
  const voiceId = VOICES[role];
  const file = join(SRC, `voice_${name}.mp3`);
  return cached(file, JSON.stringify({ voiceId, text, model: TTS_MODEL }), () => {
    console.log(`voice  ${name} (${role}, ${text.length} chars)`);
    return eleven(`/text-to-speech/${voiceId}?output_format=mp3_44100_128`, { text, model_id: TTS_MODEL });
  });
}

function renderSong(name) {
  const s = SONGS[name];
  const plan = {
    positive_global_styles: s.styles,
    negative_global_styles: SONG_GLOBAL_NEGATIVE,
    sections: [
      { section_name: 'Intro', positive_local_styles: ['instrumental'], negative_local_styles: ['vocals'], duration_ms: s.intro * 1000, lines: [] },
      { section_name: 'Verse', positive_local_styles: ['vocals'], negative_local_styles: [], duration_ms: s.seconds * 1000, lines: s.lines },
      { section_name: 'Outro', positive_local_styles: ['instrumental', 'ending'], negative_local_styles: ['vocals'], duration_ms: s.outro * 1000, lines: [] },
    ],
  };
  const file = join(SRC, `song_${name}.mp3`);
  return cached(file, JSON.stringify(plan), () => {
    console.log(`song   ${name} (${s.intro + s.seconds + s.outro}s)`);
    return eleven('/music?output_format=mp3_44100_128', { composition_plan: plan, model_id: 'music_v1' });
  });
}

function renderSfx(name) {
  const [text, seconds, loop] = SFX[name];
  const file = join(SRC, `sfx_${name}.mp3`);
  return cached(file, JSON.stringify({ text, seconds, loop }), async () => {
    console.log(`sfx    ${name} (${seconds}s${loop ? ', loop' : ''})`);
    const body = { text, duration_seconds: seconds, prompt_influence: 0.5, ...(loop ? { loop: true } : {}) };
    try {
      return await eleven('/sound-generation', body);
    } catch (e) {
      if (!loop) throw e;
      // Older sound models don't take `loop`; fall back to a plain clip.
      console.log(`       loop rejected (${e.message.slice(0, 60)}), retrying without it`);
      delete body.loop;
      return eleven('/sound-generation', body);
    }
  });
}

const sourceFile = (layer) =>
  layer.voice ? join(SRC, `voice_${layer.voice}.mp3`) : layer.song ? join(SRC, `song_${layer.song}.mp3`) : join(SRC, `sfx_${layer.sfx}.mp3`);

/** Loudness-normalise one file into the output clip. */
function normalise(input, out, lufs) {
  run('ffmpeg', ['-y', '-v', 'error', '-i', input, '-af', `loudnorm=I=${lufs}:TP=-1.5:LRA=11`, '-ar', '44100', '-b:a', '128k', out]);
}

/**
 * Layer a mix: each layer at its start time, at its gain, then normalise. A layer's `at` is
 * seconds from the start, or "+s": s seconds after the previous layer ends (so a song can follow
 * a spoken line whatever its length).
 */
function renderMix(spec, out, lufs) {
  let prevEnd = 0;
  let end = 0;
  const starts = spec.mix.map((l) => {
    const len = duration(sourceFile(l));
    const at = typeof l.at === 'string' ? prevEnd + Number(l.at) : (l.at ?? 0);
    prevEnd = at + len;
    end = Math.max(end, prevEnd);
    return at;
  });
  const total = end + (spec.tail ?? 1);
  const args = ['-y', '-v', 'error'];
  const chains = [];
  spec.mix.forEach((l, i) => {
    args.push('-i', sourceFile(l));
    const delay = Math.round(starts[i] * 1000);
    chains.push(`[${i}:a]aresample=44100,volume=${l.db ?? 0}dB,adelay=${delay}|${delay}[l${i}]`);
  });
  const inputs = spec.mix.map((_, i) => `[l${i}]`).join('');
  const filter = `${chains.join(';')};${inputs}amix=inputs=${spec.mix.length}:duration=longest:normalize=0,atrim=0:${total.toFixed(2)},loudnorm=I=${lufs}:TP=-1.5:LRA=11[out]`;
  run('ffmpeg', [...args, '-filter_complex', filter, '-map', '[out]', '-ar', '44100', '-b:a', '128k', out]);
}

// 1–3. Sources (sequentially: ElevenLabs limits concurrent requests).
for (const name of Object.keys(LINES)) await renderVoice(name);
for (const name of Object.keys(SONGS)) await renderSong(name);
for (const name of Object.keys(SFX)) await renderSfx(name);

// 4. Clips.
const durations = {};
for (const [name, spec] of Object.entries(CLIPS)) {
  const out = join(OUT, `${name}.mp3`);
  const kind =
    spec.lufs ?? (spec.bed ? 'bed' : spec.voice || spec.mix?.some((l) => l.voice) ? 'voice' : spec.song ? 'music' : 'sfx');
  if (spec.mix) renderMix(spec, out, LUFS[kind]);
  else normalise(sourceFile(spec), out, LUFS[kind]);
  durations[name] = +duration(out).toFixed(2);
  console.log(`clip   ${name.padEnd(18)} ${durations[name].toFixed(1).padStart(5)} s  (${kind})`);
}
writeFileSync(join(OUT, 'durations.json'), JSON.stringify(durations, null, 1));
console.log(`\n${Object.keys(durations).length} clips -> ${OUT}`);
