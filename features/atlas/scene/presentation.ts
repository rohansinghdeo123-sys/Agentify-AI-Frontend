import { DESTINATIONS } from "./layout";

export const ATLAS_REVEAL_MS = 1100;
export const ATLAS_BOOK_ENTRANCE_MS = 3180;
// Start the book's existing rise inside the cloud, just before breakthrough.
export const ATLAS_APPROACH_MS = 1660;
export const ATLAS_FLIGHT_MS = ATLAS_APPROACH_MS + ATLAS_BOOK_ENTRANCE_MS;
const ATLAS_ARRIVAL_MS = ATLAS_REVEAL_MS + 500;
export const ATLAS_MARKERS_MS = ATLAS_REVEAL_MS + 80;
export const MARKER_TRAVEL_MS = 515;
export const MARKER_INTERVAL_MS = 730;
const ATLAS_SETTLE_MS = ATLAS_MARKERS_MS + DESTINATIONS.length * MARKER_INTERVAL_MS;
export const ATLAS_INTRO_MS = ATLAS_SETTLE_MS + 420;
export const ATLAS_FOCUS_MS = 540;

function easeBetween(elapsed: number, start: number, end: number) {
  const time = Math.min(1, Math.max(0, (elapsed - start) / (end - start)));
  return time * time * time * (time * (time * 6 - 15) + 10);
}

export function atlasCloudFlight(ms: number) {
  // The camera passes through the bank at speed, then levels off at the
  // existing book camera. Roll is zero at both joins, including on replay.
  const travel = Math.min(1, Math.max(0, ms / 3160));
  const distance = (1 - travel) ** 2 * (1 + 1.46 * travel);
  return {
    distance,
    steer: Math.sin(Math.PI * travel) ** 2,
    roll: .155 * easeBetween(ms, 620, 2070) * (1 - easeBetween(ms, 2070, 3160)),
    passage: 1 - easeBetween(ms, 2180, 3150),
    horizon: 1 - easeBetween(ms, 2520, ATLAS_FLIGHT_MS),
  };
}

export function atlasBookEntrance(elapsed: number) {
  const phase = elapsed < 1030 ? "rise" : elapsed < 1260 ? "settle"
    : elapsed < 2120 ? "opening" : "world";
  const liftWake = easeBetween(elapsed, 190, 720) * (1 - easeBetween(elapsed, 1030, 1570));
  const openingWake = .58 * easeBetween(elapsed, 1510, 1860) * (1 - easeBetween(elapsed, 2040, 2700));
  return {
    phase,
    lift: easeBetween(elapsed, 120, 1260),
    tilt: easeBetween(elapsed, 330, 1260),
    cover: easeBetween(elapsed, 1260, 2340),
    page: easeBetween(elapsed, 1610, 2510),
    wake: Math.max(liftWake, openingWake),
    islands: easeBetween(elapsed, 2120, 3060),
    road: easeBetween(elapsed, 2310, ATLAS_BOOK_ENTRANCE_MS),
    view: easeBetween(elapsed, 2020, ATLAS_BOOK_ENTRANCE_MS),
  };
}

export function atlasIntroFraming(elapsed: number, overviewBlend: number) {
  const approach = easeBetween(elapsed, ATLAS_REVEAL_MS, ATLAS_ARRIVAL_MS);
  const focus = approach * (1 - easeBetween(elapsed, ATLAS_SETTLE_MS, ATLAS_INTRO_MS));
  return { focus, distance: 1 + .07 * overviewBlend * (1 - approach) - .22 * focus };
}

export function atlasIntroMarker(elapsed: number, index: number) {
  const departure = ATLAS_MARKERS_MS + index * MARKER_INTERVAL_MS;
  const arrival = departure + MARKER_TRAVEL_MS;
  return {
    stage: elapsed < departure ? "waiting" : elapsed < arrival ? "traveling" : "landed",
    travel: easeBetween(elapsed, departure, arrival),
    glow: easeBetween(elapsed, arrival, arrival + 120) * (1 - easeBetween(elapsed, arrival + 135, arrival + 430)),
  } as const;
}

export function atlasIntroStep(elapsed: number, frameGap: number, maximum: number) {
  // Leave a rendered frame for the arrival glow before another marker departs.
  const limit = elapsed + maximum >= ATLAS_MARKERS_MS
    ? Math.min(maximum, (MARKER_INTERVAL_MS - MARKER_TRAVEL_MS) / 2)
    : maximum;
  return Math.min(frameGap, limit);
}

export function cinematicDelta(previous: number, now: number, software = false) {
  return previous ? Math.max(0, Math.min(now - previous, software ? 160 : 64)) : 0;
}

const motionScales = [1, .84, .71, .60, .50, .42, .35, .30];

export type AtlasMotionQuality = { level: number; slowFrames: number; stableFrames: number };

export function sampleAtlasMotion(state: AtlasMotionQuality, frameGap: number) {
  if (frameGap <= 0 || frameGap > 250) {
    state.slowFrames = 0;
    state.stableFrames = 0;
    return motionScales[state.level];
  }

  state.slowFrames = frameGap > 18.75 ? state.slowFrames + 1 : 0;
  state.stableFrames = frameGap <= 18 ? state.stableFrames + 1 : 0;
  // Back off promptly under sustained load and restore detail more gradually.
  if (state.slowFrames === 4) {
    state.level = Math.min(motionScales.length - 1, state.level + 1);
    state.slowFrames = 0;
  } else if (state.stableFrames === 32) {
    state.level = Math.max(0, state.level - 1);
    state.stableFrames = 0;
  }
  return motionScales[state.level];
}

export function atlasPixelRatio(
  width: number,
  height: number,
  deviceRatio: number,
  maxBufferSide: number,
  quality: { software: boolean; compact: boolean; moving: boolean; motionScale: number },
) {
  const { software, compact, moving, motionScale } = quality;
  // One buffer budget for the complete flight. Reallocating the drawing
  // buffer at each transition stalls the compositor on integrated GPUs.
  const motionBudget = (compact ? 920_000 : 1_440_000) * Math.max(compact ? .41 : .38, motionScale);
  const budget = software ? (moving ? 190_000 : 560_000)
    : moving ? motionBudget
      : compact ? 5_900_000 : 9_000_000;
  return Math.min(deviceRatio, maxBufferSide / Math.max(width, height), Math.sqrt(budget / (width * height)));
}
