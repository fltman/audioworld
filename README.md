# AudioWorld

[![Support me on Patreon](https://img.shields.io/badge/Patreon-Support%20me-F96854?logo=patreon&logoColor=white)](https://www.patreon.com/AndersBjarby)

A geolocation **spatial-audio experience**. Authors place audio sources on a map; users
walk into the soundscape on their phone and hear **where** each sound is (direction, via the
device compass) and **how far away** it is (distance attenuation) — in real headphone 3D.

- **Admin** (desktop-first): a Leaflet map to create courses and place/configure audio points.
- **Client** (mobile-first PWA): GPS + compass + Web Audio HRTF spatialization, with a heading-up radar HUD.
- **Server**: Express + PostgreSQL REST API + audio uploads.
- **Shared**: one TypeScript package with all domain types and the geo/movement math, imported by every workspace.

> Status: **milestone 1** — all five point types working single-user. No auth/roles yet (that's next).

## The five point types

| Type | Behaviour | Key fields |
|------|-----------|------------|
| **Static** | Fixed source, audible within a radius | `center`, `radius` |
| **Static circling** | Orbits a fixed center | `center`, `circleRadius`, `speed`, `radius` |
| **Path** | Continuously travels a polyline | `path`, `radius`, `speed`, `endBehavior` |
| **Follow-the-user** | Sits until you enter, then follows you | `center`, `initialRadius` |
| **Path-triggered** | Rests at the path start until you're near, then travels | `path`, `triggerRadius`, `speed`, `endBehavior` |

All movement is **deterministic and computed client-side** from a shared clock (`shared/src/movement.ts` →
`resolveSource`), so the audio stays smooth without per-frame server round-trips.

A path whose end behaviour is **Stop** finishes when it reaches its last point (after any final stop): it falls
silent and leaves the listener's radar and map. **Loop** and **Reverse** paths never finish. On the radar, arrows at
the rim point to the **three nearest visible sounds you can't hear yet** (fainter once heard) — hidden, finished
and still-locked points don't count.

A point can name its **next sound(s)** (in the point form; drawn as dashed arrows on the admin map). Once the
listener has heard a point that leads on, their radar points to its next sounds instead — amber, "Next: …" — and
the map highlights them with a dashed line from where they stand; several next sounds offer a choice of ways. When
those have been heard (or none are set), the radar falls back to the nearest sounds.

## Architecture notes

- **Direction of sound uses the compass** (`DeviceOrientation` / `webkitCompassHeading`), not GPS heading
  (which is course-over-ground and useless when standing still). On iOS it needs a tap + `requestPermission()` and **HTTPS**.
- **Spatialization is client-side**: Web Audio `PannerNode` (HRTF) for direction; a `GainNode` with our own
  distance attenuation for loudness (panner `rolloffFactor = 0`), so the audio mix and the radar HUD match exactly.
- **Heterogeneous points → one table**: `audio_points` has common columns plus a `config` JSONB for the
  type-specific geometry; the server maps rows to the discriminated `AudioPoint` union.

## Ports

| Service | URL |
|---------|-----|
| Server (API + uploads) | http://localhost:3001 |
| Admin | http://localhost:5175 |
| Client | http://localhost:5174 |
| PostgreSQL (Docker) | localhost:**5434** |

## Quick start

```bash
# 1. Start PostgreSQL (zero-install, via Docker)
npm run db:up

# 2. Install everything (npm workspaces)
npm install

# 3. Create the schema + synthesize demo tones + seed the "Stockholm Demo" course
npm run db:setup

# 4. Run all three services (builds shared first, then server + admin + client)
npm run dev
```

Then open the **admin** at http://localhost:5175 and the **client** at http://localhost:5174.

### Try it on your desktop — simulation mode

The client can't use a real GPS/compass on a laptop, so add `?sim=1`:

```
http://localhost:5174/?sim=1
```

It opens on the map: **click the map to walk there**, or hold **W/↑** to walk, **←/→** (or Q/E) to turn, **A/D** to
step aside and **Shift** to hurry (the same controls as the admin's playtest; on the radar, drag to move).
You start at the planned route's start (else the first point). Put on headphones — the sounds pan and attenuate as
you walk and turn. On a course's start page this is **Try it on this screen**.
`?course=<id>` deep-links straight into a course.

### Playtest while authoring (admin)

Open a course in the admin and press **▶ Playtest**, then put on headphones. A virtual listener walks the map
at a real walking pace through the same audio engine as the app: **click the map (or a point) to walk there**,
drag the listener to jump, or hold **W/↑** to walk, **←/→** (or Q/E) to turn, **A/D** to sidestep and **Shift** to
hurry. Pick Walk / Jog / Bike pace in the panel. The map scrolls along as you walk. Every moving sound (path,
triggered path, circling, follow) travels its route live with its name and audible range, so you can see whether its
pace and timing work against yours; its label lights up while it pauses at a stop, and each sound you can hear
pulses and gets a line to the listener. Standing in an acoustic zone with a background loop, you can set that
loop's volume by ear right in the panel, so it doesn't drown out the course.

### Acoustic zones (admin)

Under **🔊 Zones**, draw a polygon, then pick its reverb character and amount and an optional background loop,
taken from the sound library, a new upload, or a link, with its own volume. **▶ Preview** plays the zone on its own:
the background at its volume plus a test sound (a hand clap, or one of the course's sounds) through the zone's
reverb. Changes to the reverb, amount, loop or volume play live while you listen.

### Course settings, route and hidden points (admin)

**⚙️ Settings → About this walk** holds what listeners see on the start page — name, description and a cover
image — and two notes only for you (and the AI assistant): **the idea** and **background** research.
**〰 Route** traces the way listeners are meant to walk; it's drawn on their maps and frames the start page map, and
its length gives the walk's distance and time. A point marked **Hidden on the listener's screen** still plays but
never shows on their radar or map.

### AI assistant (admin)

**✨ AI assistant** is a chat that knows the open course — its idea, background, route, zones, points and guides —
and can build it with you: create and change points, edit the course texts, create guides, design new ElevenLabs
voices (it shows the three previews to audition; **Use** keeps one and gives it to the guide), voice lines and
generate sound effects, make a 16:9 cover image for the start page (shown in the chat with **Use as cover**) —
only when you ask, as they cost credits — and suggest narration, lines in a guide's
persona, sound-effect prompts and Suno music styles (English, about 300 characters). When it explains something spatial it **shows it on
your map** — numbered lime marks for spots, existing points, proposed lines and areas, zoomed to fit (**Clear** on
the map hides them, **Show again** in the chat brings them back) — and coordinates it writes are clickable. **Talk as** next to the input
lets the whole chat speak as one of your guides. It can't delete anything. It needs `OPENROUTER_API_KEY` on the
server; `OPENROUTER_CHAT_MODEL` picks the model (default `anthropic/claude-opus-5.5`) and `OPENROUTER_IMAGE_MODEL`
the image model (default `google/gemini-3-pro-image`; images are saved as WebP). Chats are saved on the server per
course and author — pick one to carry on, **New** starts another — and before each reply the assistant is told what
you changed in the editor since its last one (edited, new and deleted points, course texts, route, zones, guides).

### Help (admin)

**Help** in the top bar is the full authoring documentation, in Swedish: every button, field and tool, a getting
started guide, concepts, tips, FAQ and a glossary. The **?** in each panel opens the matching section. The docs are
Markdown in `admin/src/docs/` (one file per section, listed in `admin/src/docs/index.ts`), and any heading can be
linked as `#help/<section>/<anchor>`.

### Try it on a real phone

GPS + compass require a **secure context**. Expose the client over HTTPS (e.g. an ngrok/Cloudflare tunnel to
`:5174`, with `VITE_API_URL` pointing at a tunnel to `:3001`), open it on the phone, tap **Start**, and grant
location + motion access.

## Project structure

```
audioworld/
├── shared/   # @audioworld/shared — types.ts, geo.ts, movement.ts (the contract)
├── server/   # Express + pg REST API, uploads, DB schema + seed
├── admin/    # React + Vite + Leaflet authoring UI
├── client/   # React + Vite PWA — the spatial experience
└── docker-compose.yml  # PostgreSQL 16
```

## Useful scripts

```bash
npm run typecheck    # typecheck every workspace
npm run build:shared # rebuild the shared package (needed after editing shared/src)
npm run db:down      # stop PostgreSQL
```

### Demo walk: "Kalmar i lurarna" (Destination Kalmar)

`scripts/kalmar-demo/` builds a walk from Kalmar Turistcenter through Kvarnholmen to Kalmar slott (~2.3 km,
~40 min) that explains AudioWorld as you walk it: a guide, Lova, explains each concept as you meet it, and Kalmar
figures demonstrate it. Every point type and most point settings are in it: the radius, a circling sound, follow
(orbit and chase), height and a looping sound with a pause, a directional sound, flags, a path with stops that waits
for the listener, a tunnel zone with occlusion, a jumpscare, a hidden point, an exclusive choice of ways, several next
sounds, stand-still and flee-on-move, a triggered path with Doppler, global timing and language variants. Each point's
facts start with `KONCEPT:` so the admin shows what it demonstrates.

```bash
ELEVENLABS_API_KEY=… node scripts/kalmar-demo/render.mjs     # voices + effects → audio/out (cached)
node scripts/kalmar-demo/build.mjs kalmar-demo.audioworld scripts/kalmar-demo/cover.webp
```

Then import the file in the admin (⚙️ Settings → **⭱ Import**) and publish it.

### Demo walk: "I Bellmans fotspår" (Gamla stan, Stockholm)

`scripts/bellman/` builds a walk through Gamla stan in Carl Michael Bellman's footsteps (~2.3 km, ~40 min), from
Kornhamnstorg along Skeppsbron to the palace and Storkyrkan, past Riddarhustorget and back to Den Gyldene Freden. A
guide, Elsa, narrates; Bellman, Fredman, Ulla Winblad, corporal Mollberg and the king speak in designed ElevenLabs
voices, and nine songs are sung with Bellman's own (public-domain) words to new melodies, made with ElevenLabs music
from a composition plan. The dialogue is invented; places, years and lyrics are real, with sources in each point's
facts. It has a choice of ways (Ulla or Mollberg), a boat that rows off singing, a hidden cell, and a finale that
stays silent until the listener has reached Stortorget.

```bash
ELEVENLABS_API_KEY=… node scripts/bellman/render.mjs     # voices + songs + effects → audio/out (cached)
node scripts/bellman/build.mjs bellman.audioworld scripts/bellman/cover.webp
```

### Admin films

`scripts/admin-film/` records the Swedish instruction film about the admin: a scripted browser builds a small walk
and goes through the demo walk while Lova narrates. It needs the dev stack running, the demo walk imported and an
admin account; output goes to `scripts/admin-film/out/` (mp4, WebVTT captions, chapters). One scene can be
re-recorded on its own after a UI change. `--film bellman` records the second film instead: how "I Bellmans fotspår"
is built (it needs that walk imported too), into `scripts/admin-film/out-bellman/`.

```bash
npm i --no-save playwright@1.56.1
FILM_EMAIL=… FILM_PASSWORD=… ELEVENLABS_API_KEY=… node scripts/admin-film/record.mjs [--film bellman] [scene-id …]
```

## Roadmap

- User registration/login + roles (superuser / admin / basic) and course ownership
- Live admin → client updates (WebSocket) so edits appear without reload
- Audio-source metadata browser and per-course cover art
- Path editing polish (insert/reorder vertices), altitude, elevation-aware attenuation
