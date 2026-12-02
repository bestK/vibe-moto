export const SESSION_STATE_STORAGE_KEY = 'vibe_moto_session_state_v1';
export const SESSION_STATE_VERSION = 1 as const;
export const SESSION_STATE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type SavedSessionMode = 'riding' | 'onFoot';
export type SavedOnFootStance = 'stand' | 'crouch' | 'prone';
export type SavedCameraMode = 0 | 1 | 2;

export interface SavedBikeState {
  s: number;
  x: number;
  y: number;
  speed: number;
  lap: number;
  heading: number;
  freeWx: number;
  freeWy: number;
  freeWs: number;
  freeHeading: number;
  weapon: number;
  nitro: number;
  hp: number;
  cameraMode?: SavedCameraMode;
}

export interface SavedOnFootState {
  wx: number;
  wy: number;
  ws: number;
  yaw: number;
  pitch: number;
  stance: SavedOnFootStance;
  cameraMode: SavedCameraMode;
  selectedBlock: number;
  parkedBikeS: number;
  parkedBikeX: number;
  parkedBikeY: number;
  parkedBikeWx: number;
  parkedBikeWy: number;
  parkedBikeWs: number;
  parkedBikeHeading: number;
  parkedBikeFreeRoam: boolean;
}

export interface SavedSessionState {
  version: 1;
  savedAt: number;
  room?: string;
  mode: SavedSessionMode;
  freeRoam: boolean;
  bike: SavedBikeState;
  onFoot?: SavedOnFootState;
}

const MAX_ABS_WORLD_X = 20_000;
const MIN_WORLD_Y = -50;
const MAX_WORLD_Y = 2_000;
const MIN_TRACK_S = -1_000;
const MAX_TRACK_S = 10_000_000;
const MAX_ABS_ANGLE = 1_000;
const MAX_FUTURE_SKEW_MS = 60_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function isFiniteStrictRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > min && value < max;
}

function isIntInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function isCameraMode(value: unknown): value is SavedCameraMode {
  return value === 0 || value === 1 || value === 2;
}

function isStance(value: unknown): value is SavedOnFootStance {
  return value === 'stand' || value === 'crouch' || value === 'prone';
}

function validateBikeState(raw: unknown): SavedBikeState | null {
  if (!isRecord(raw)) return null;

  const {
    s,
    x,
    y,
    speed,
    lap,
    heading,
    freeWx,
    freeWy,
    freeWs,
    freeHeading,
    weapon,
    nitro,
    hp,
    cameraMode,
  } = raw;

  if (!isFiniteInRange(s, MIN_TRACK_S, MAX_TRACK_S)) return null;
  if (!isFiniteStrictRange(x, -MAX_ABS_WORLD_X, MAX_ABS_WORLD_X)) return null;
  if (!isFiniteStrictRange(y, MIN_WORLD_Y, MAX_WORLD_Y)) return null;
  if (!isFiniteInRange(speed, -100, 250)) return null;
  if (!isIntInRange(lap, 1, 100_000)) return null;
  if (!isFiniteStrictRange(heading, -MAX_ABS_ANGLE, MAX_ABS_ANGLE)) return null;
  if (!isFiniteStrictRange(freeWx, -MAX_ABS_WORLD_X, MAX_ABS_WORLD_X)) return null;
  if (!isFiniteStrictRange(freeWy, MIN_WORLD_Y, MAX_WORLD_Y)) return null;
  if (!isFiniteInRange(freeWs, MIN_TRACK_S, MAX_TRACK_S)) return null;
  if (!isFiniteStrictRange(freeHeading, -MAX_ABS_ANGLE, MAX_ABS_ANGLE)) return null;
  if (!isIntInRange(weapon, 0, 20)) return null;
  if (!isFiniteInRange(nitro, 0, 100)) return null;
  if (!isFiniteInRange(hp, 0, 10_000)) return null;
  if (cameraMode !== undefined && !isCameraMode(cameraMode)) return null;

  const validated: SavedBikeState = {
    s,
    x,
    y,
    speed,
    lap,
    heading,
    freeWx,
    freeWy,
    freeWs,
    freeHeading,
    weapon,
    nitro,
    hp,
  };
  if (cameraMode !== undefined) {
    validated.cameraMode = cameraMode;
  }
  return validated;
}

function validateOnFootState(raw: unknown): SavedOnFootState | null {
  if (!isRecord(raw)) return null;

  const {
    wx,
    wy,
    ws,
    yaw,
    pitch,
    stance,
    cameraMode,
    selectedBlock,
    parkedBikeS,
    parkedBikeX,
    parkedBikeY,
    parkedBikeWx,
    parkedBikeWy,
    parkedBikeWs,
    parkedBikeHeading,
    parkedBikeFreeRoam,
  } = raw;

  if (!isFiniteStrictRange(wx, -MAX_ABS_WORLD_X, MAX_ABS_WORLD_X)) return null;
  if (!isFiniteStrictRange(wy, MIN_WORLD_Y, MAX_WORLD_Y)) return null;
  if (!isFiniteInRange(ws, MIN_TRACK_S, MAX_TRACK_S)) return null;
  if (!isFiniteStrictRange(yaw, -MAX_ABS_ANGLE, MAX_ABS_ANGLE)) return null;
  if (!isFiniteInRange(pitch, -Math.PI, Math.PI)) return null;
  if (!isStance(stance)) return null;
  if (!isCameraMode(cameraMode)) return null;
  if (!isIntInRange(selectedBlock, 1, 10)) return null;
  if (!isFiniteInRange(parkedBikeS, MIN_TRACK_S, MAX_TRACK_S)) return null;
  if (!isFiniteStrictRange(parkedBikeX, -MAX_ABS_WORLD_X, MAX_ABS_WORLD_X)) return null;
  if (!isFiniteStrictRange(parkedBikeY, MIN_WORLD_Y, MAX_WORLD_Y)) return null;
  if (!isFiniteStrictRange(parkedBikeWx, -MAX_ABS_WORLD_X, MAX_ABS_WORLD_X)) return null;
  if (!isFiniteStrictRange(parkedBikeWy, MIN_WORLD_Y, MAX_WORLD_Y)) return null;
  if (!isFiniteInRange(parkedBikeWs, MIN_TRACK_S, MAX_TRACK_S)) return null;
  if (!isFiniteStrictRange(parkedBikeHeading, -MAX_ABS_ANGLE, MAX_ABS_ANGLE)) return null;
  if (typeof parkedBikeFreeRoam !== 'boolean') return null;

  return {
    wx,
    wy,
    ws,
    yaw,
    pitch,
    stance,
    cameraMode,
    selectedBlock,
    parkedBikeS,
    parkedBikeX,
    parkedBikeY,
    parkedBikeWx,
    parkedBikeWy,
    parkedBikeWs,
    parkedBikeHeading,
    parkedBikeFreeRoam,
  };
}

export function validateSessionState(
  raw: unknown,
  nowMs = Date.now()
): SavedSessionState | null {
  if (!isRecord(raw)) return null;
  if (raw.version !== SESSION_STATE_VERSION) return null;

  const savedAt = raw.savedAt;
  if (typeof savedAt !== 'number' || !Number.isFinite(savedAt) || savedAt <= 0) {
    return null;
  }
  const ageMs = nowMs - savedAt;
  if (ageMs >= SESSION_STATE_MAX_AGE_MS || ageMs < -MAX_FUTURE_SKEW_MS) {
    return null;
  }

  let room: string | undefined;
  if (raw.room !== undefined) {
    if (typeof raw.room !== 'string') return null;
    const trimmed = raw.room.trim();
    if (trimmed.length === 0 || trimmed.length > 64) return null;
    room = trimmed;
  }

  const mode = raw.mode;
  if (mode !== 'riding' && mode !== 'onFoot') return null;

  const freeRoam = raw.freeRoam;
  if (typeof freeRoam !== 'boolean') return null;

  const bike = validateBikeState(raw.bike);
  if (!bike) return null;

  if (mode === 'onFoot') {
    const onFoot = validateOnFootState(raw.onFoot);
    if (!onFoot) return null;
    const result: SavedSessionState = {
      version: SESSION_STATE_VERSION,
      savedAt,
      mode,
      freeRoam,
      bike,
      onFoot,
    };
    if (room !== undefined) {
      result.room = room;
    }
    return result;
  }

  const result: SavedSessionState = {
    version: SESSION_STATE_VERSION,
    savedAt,
    mode,
    freeRoam,
    bike,
  };
  if (room !== undefined) {
    result.room = room;
  }
  return result;
}

export function loadSessionState(nowMs = Date.now()): SavedSessionState | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const rawText = window.localStorage.getItem(SESSION_STATE_STORAGE_KEY);
    if (!rawText) return null;
    const parsed: unknown = JSON.parse(rawText);
    return validateSessionState(parsed, nowMs);
  } catch {
    return null;
  }
}

export function saveSessionState(state: SavedSessionState): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    const validated = validateSessionState(state, state.savedAt);
    if (!validated) return false;
    window.localStorage.setItem(SESSION_STATE_STORAGE_KEY, JSON.stringify(validated));
    return true;
  } catch {
    return false;
  }
}

export function clearSessionState(): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(SESSION_STATE_STORAGE_KEY);
  } catch {
    // Ignore storage access errors in restricted contexts
  }
}
