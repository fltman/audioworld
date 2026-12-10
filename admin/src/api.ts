import type {
  CourseReport,
  AccountInfo,
  ApiKeyProvider,
  ApiResponse,
  AudioPoint,
  AudioPointInput,
  AuthResult,
  BBox,
  Character,
  CharacterInput,
  ClipKind,
  Course,
  CourseAnalytics,
  CourseInput,
  DiscoveredPlace,
  ElevenVoice,
  InviteCode,
  PlaceCategory,
  PoiInterpretation,
  Role,
  ScoutSet,
  UploadListItem,
  UploadResult,
  User,
} from '@audioworld/shared';

export const BASE = (
  (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:3001'
).replace(/\/$/, '');

const TOKEN_KEY = 'audioworld.admin.token';
let authToken: string | null = localStorage.getItem(TOKEN_KEY);

export function setToken(token: string | null): void {
  authToken = token;
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}
export function getToken(): string | null {
  return authToken;
}

/** Called when the server no longer accepts our session (password changed elsewhere, suspended). */
let signedOutHandler: (() => void) | null = null;
export function onSignedOut(handler: (() => void) | null): void {
  signedOutHandler = handler;
}

/**
 * Fetch a plain-text summary for an OSM `wikipedia` tag ("lang:Title", e.g. "sv:Järnpojke")
 * straight from the Wikimedia REST API (CORS-enabled). Returns null if there's nothing usable.
 */
export async function wikipediaExtract(wikipediaTag: string): Promise<string | null> {
  const m = /^([a-z-]{2,}):(.+)$/i.exec(wikipediaTag.trim());
  if (!m) return null;
  const [, lang, title] = m;
  try {
    const res = await fetch(
      `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title!)}`,
      { headers: { Accept: 'application/json' } }
    );
    if (!res.ok) return null;
    const j = (await res.json()) as { extract?: unknown };
    return typeof j.extract === 'string' && j.extract.trim() ? j.extract.trim() : null;
  } catch {
    return null;
  }
}

/** Server-relative audio paths (`/uploads/...`) become absolute against the API host. */
export function absoluteAudioUrl(url: string): string {
  return url.startsWith('/') ? `${BASE}${url}` : url;
}

/** Offset (ms) to add to Date.now() to match the server clock (for global points). */
export async function syncServerTime(samples = 3): Promise<number> {
  let best: { offset: number; rtt: number } | null = null;
  for (let i = 0; i < samples; i++) {
    try {
      const t0 = Date.now();
      const res = await fetch(`${BASE}/api/time`);
      const { now } = (await res.json()) as { now: number };
      const t1 = Date.now();
      const rtt = t1 - t0;
      const offset = now + rtt / 2 - t1;
      if (!best || rtt < best.rtt) best = { offset, rtt };
    } catch {
      /* try next sample */
    }
  }
  return best ? best.offset : 0;
}

/** Thrown on HTTP error, carrying the status so callers can react to 401/403. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** Perform a request (with the bearer token if present) and unwrap the envelope. */
async function request<T>(path: string, init: RequestInit = {}, retried = false): Promise<T> {
  const headers = new Headers(init.headers);
  const sent = authToken;
  if (sent) headers.set('Authorization', `Bearer ${sent}`);
  const res = await fetch(`${BASE}${path}`, { ...init, headers });
  if (res.status === 401 && sent) {
    // Another tab may have signed in again (e.g. after a password change): use its token once.
    const stored = localStorage.getItem(TOKEN_KEY);
    if (!retried && stored && stored !== sent) {
      authToken = stored;
      return request<T>(path, init, true);
    }
    // Otherwise this session is over: back to the sign-in screen instead of failing every save.
    if (authToken === sent) {
      setToken(null);
      signedOutHandler?.();
    }
  }
  let body: ApiResponse<T>;
  try {
    body = (await res.json()) as ApiResponse<T>;
  } catch {
    throw new ApiError(`Invalid response from server (${res.status}).`, res.status);
  }
  if (!body.success || body.data === undefined) {
    throw new ApiError(body.error ?? `Request failed (${res.status}).`, res.status);
  }
  return body.data;
}

function jsonBody(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

export const api = {
  register: (input: { email: string; password: string; username: string; inviteCode: string; acceptTerms: boolean }) =>
    request<AuthResult>('/api/auth/register', jsonBody('POST', input)),
  login: (email: string, password: string) =>
    request<AuthResult>('/api/auth/login', jsonBody('POST', { email, password })),
  me: () => request<User>('/api/auth/me'),

  // Your own account: username, API keys, storage.
  account: () => request<AccountInfo>('/api/auth/account'),
  setUsername: (username: string) => request<User>('/api/auth/me', jsonBody('PATCH', { username })),
  saveApiKey: (provider: ApiKeyProvider, key: string) =>
    request<AccountInfo>(`/api/auth/keys/${provider}`, jsonBody('PUT', { key })),
  deleteApiKey: (provider: ApiKeyProvider) =>
    request<AccountInfo>(`/api/auth/keys/${provider}`, { method: 'DELETE' }),

  // Email confirmation, password reset/change, deleting your account.
  verifyEmail: (token: string) => request<User>('/api/auth/verify', jsonBody('POST', { token })),
  resendVerification: () => request<{ sent: boolean; verified: boolean }>('/api/auth/verify/resend', { method: 'POST' }),
  forgotPassword: (email: string) => request<{ message: string }>('/api/auth/forgot', jsonBody('POST', { email })),
  resetPassword: (token: string, password: string) =>
    request<AuthResult>('/api/auth/reset', jsonBody('POST', { token, password })),
  changePassword: (current: string, next: string) =>
    request<AuthResult>('/api/auth/password', jsonBody('POST', { current, next })),
  deleteAccount: (password: string) =>
    request<{ courses: number; filesRemoved: number; filesKept: number }>('/api/auth/me', jsonBody('DELETE', { password })),

  listUsers: () => request<User[]>('/api/users'),
  /** Admin: delete someone's account and everything in it. */
  deleteUser: (id: string) =>
    request<{ courses: number; filesRemoved: number; filesKept: number }>(`/api/users/${id}`, { method: 'DELETE' }),
  listReports: () => request<CourseReport[]>('/api/users/reports/all'),
  resolveReport: (id: string) => request<{ id: string }>(`/api/users/reports/${id}/resolve`, { method: 'POST' }),
  setUserRole: (id: string, role: Role) =>
    request<User>(`/api/users/${id}/role`, jsonBody('PATCH', { role })),
  /** Admin: suspend/restore, allow the site's AI keys, set a storage cap (null = default). */
  updateUser: (id: string, patch: { disabled?: boolean; houseKeys?: boolean; storageQuotaMb?: number | null }) =>
    request<User>(`/api/users/${id}`, jsonBody('PATCH', patch)),
  listInvites: () => request<InviteCode[]>('/api/users/invites/all'),
  createInvite: (input: { note?: string; maxUses?: number; expiresInDays?: number | null }) =>
    request<InviteCode>('/api/users/invites', jsonBody('POST', input)),
  revokeInvite: (code: string) =>
    request<{ code: string }>(`/api/users/invites/${encodeURIComponent(code)}`, { method: 'DELETE' }),

  listCourses: () => request<Course[]>('/api/courses'),
  getCourse: (id: string) => request<Course>(`/api/courses/${id}`),
  createCourse: (input: CourseInput) =>
    request<Course>('/api/courses', jsonBody('POST', input)),
  updateCourse: (id: string, input: CourseInput) =>
    request<Course>(`/api/courses/${id}`, jsonBody('PUT', input)),
  deleteCourse: (id: string) =>
    request<{ id: string }>(`/api/courses/${id}`, { method: 'DELETE' }),
  publishCourse: (id: string) =>
    request<Course>(`/api/courses/${id}/publish`, { method: 'POST' }),
  unpublishCourse: (id: string) =>
    request<Course>(`/api/courses/${id}/unpublish`, { method: 'POST' }),
  getAnalytics: (id: string) => request<CourseAnalytics>(`/api/courses/${id}/analytics`),

  // Export returns a raw .audioworld file (not the JSON envelope), so it bypasses request().
  exportCourse: async (id: string): Promise<Blob> => {
    const headers = new Headers();
    if (authToken) headers.set('Authorization', `Bearer ${authToken}`);
    const res = await fetch(`${BASE}/api/courses/${id}/export`, { headers });
    if (!res.ok) {
      // Show the server's reason (e.g. the walk is too big for one file).
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new ApiError(body?.error || `Export failed (${res.status}).`, res.status);
    }
    return res.blob();
  },
  importCourse: (file: File) => {
    const form = new FormData();
    form.append('bundle', file);
    return request<Course>('/api/courses/import', { method: 'POST', body: form });
  },

  listPoints: (courseId: string) =>
    request<AudioPoint[]>(`/api/courses/${courseId}/points`),
  createPoint: (courseId: string, input: AudioPointInput) =>
    request<AudioPoint>(`/api/courses/${courseId}/points`, jsonBody('POST', input)),
  /** `ifUpdatedAt`: the updatedAt the edit started from — the server refuses (409) when the
   *  point has been saved since, instead of overwriting the newer version. */
  updatePoint: (id: string, input: AudioPointInput, ifUpdatedAt?: string) =>
    request<AudioPoint>(
      `/api/points/${id}${ifUpdatedAt ? `?ifUpdatedAt=${encodeURIComponent(ifUpdatedAt)}` : ''}`,
      jsonBody('PUT', input),
    ),
  deletePoint: (id: string) =>
    request<{ id: string }>(`/api/points/${id}`, { method: 'DELETE' }),

  uploadAudio: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<UploadResult>('/api/upload', { method: 'POST', body: form });
  },
  uploadImage: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<UploadResult>('/api/upload/image', { method: 'POST', body: form });
  },
  // Scout sets — captured in the field on a phone, shown as a read-only reference layer.
  listScouts: () => request<ScoutSet[]>('/api/scouts'),
  getScout: (id: string) => request<ScoutSet>(`/api/scouts/${id}`),

  // Characters — reusable guides (persona + voice + idle sound) assignable to path points.
  listCharacters: () => request<Character[]>('/api/characters'),
  createCharacter: (input: CharacterInput) =>
    request<Character>('/api/characters', jsonBody('POST', input)),
  updateCharacter: (id: string, input: CharacterInput) =>
    request<Character>(`/api/characters/${id}`, jsonBody('PUT', input)),
  deleteCharacter: (id: string) =>
    request<{ id: string }>(`/api/characters/${id}`, { method: 'DELETE' }),

  listUploads: () => request<UploadListItem[]>('/api/upload'),
  setUploadDescription: (filename: string, description: string) =>
    request<{ filename: string; description: string }>(
      `/api/upload/${encodeURIComponent(filename)}`,
      jsonBody('PATCH', { description })
    ),
  /** Admin: offer a clip to every author as a starter sound (or stop offering it). */
  setUploadShared: (filename: string, shared: boolean) =>
    request<{ filename: string; shared: boolean }>(
      `/api/upload/${encodeURIComponent(filename)}`,
      jsonBody('PATCH', { shared })
    ),

  // Find notable places (OpenStreetMap) within a map area, to turn into audio points.
  discover: (bbox: BBox, categories: PlaceCategory[]) =>
    request<DiscoveredPlace[]>('/api/discover', jsonBody('POST', { bbox, categories })),

  // AI-read a captured POI's note + photos into audio-point narration. 503 if unconfigured.
  interpretPoi: (note: string | undefined, photos: string[]) =>
    request<PoiInterpretation>('/api/interpret', jsonBody('POST', { note, photos })),

  // AI-expand a rough persona sketch (+ name) into a vivid guide persona. 503 if unconfigured.
  enhancePersona: (name: string, persona: string) =>
    request<{ persona: string }>('/api/enhance/persona', jsonBody('POST', { name, persona })),

  // AI-write spoken narration from a point's facts, optionally in a guide's persona.
  writeNarration: (facts: string, persona: string, title: string) =>
    request<{ narration: string }>('/api/enhance/narration', jsonBody('POST', { facts, persona, title })),

  // AI-listen to a sound clip and suggest a descriptive name + sfx/voice class. 503 if unconfigured.
  enhanceClip: (url: string) =>
    request<{ description: string; kind: ClipKind }>('/api/enhance/clip', jsonBody('POST', { url })),

  deleteClip: (filename: string) =>
    request<{ filename: string }>(`/api/upload/${encodeURIComponent(filename)}`, { method: 'DELETE' }),
  // Reassign every point/guide/zone using `from` to `to`, optionally deleting `from` after.
  replaceClip: (from: string, to: string, deleteFrom: boolean) =>
    request<{ changed: number; deleted: boolean }>('/api/upload/replace', jsonBody('POST', { from, to, deleteFrom })),

  // ElevenLabs generation — saved straight into the sound library. 503 if unconfigured.
  listVoices: () => request<ElevenVoice[]>('/api/generate/voices'),
  generateSfx: (prompt: string, durationSec?: number) =>
    request<UploadResult>('/api/generate/sound-effect', jsonBody('POST', { prompt, durationSec })),
  generateTts: (text: string, voiceId: string, modelId?: string) =>
    request<UploadResult>('/api/generate/tts', jsonBody('POST', { text, voiceId, modelId })),
};
