import { describe, expect, it } from "vitest";
import { ATLAS_BOOK_ENTRANCE_MS, ATLAS_INTRO_MS, ATLAS_MARKERS_MS, ATLAS_REVEAL_MS, MARKER_INTERVAL_MS, MARKER_TRAVEL_MS, atlasBookEntrance, atlasIntroFraming, atlasIntroMarker, atlasIntroStep, atlasPixelRatio, cinematicDelta, sampleAtlasMotion } from "@/features/atlas/scene/presentation";

describe("Atlas presentation", () => {
  it("pushes in after the book opens, holds on the destinations, then settles at the overview", () => {
    expect(atlasIntroFraming(0, 0)).toEqual({ distance: 1, focus: 0 });
    expect(atlasIntroFraming(ATLAS_REVEAL_MS, 1)).toEqual({ distance: 1.07, focus: 0 });
    expect(atlasIntroFraming(ATLAS_REVEAL_MS + 250, 1).distance).toBeCloseTo(.925);
    expect(atlasIntroFraming(ATLAS_REVEAL_MS + 500, 1)).toEqual({ distance: .78, focus: 1 });
    expect(atlasIntroFraming(ATLAS_REVEAL_MS + 960, 1)).toEqual({ distance: .78, focus: 1 });
    expect(atlasIntroFraming(ATLAS_INTRO_MS - 210, 1).distance).toBeCloseTo(.89);
    expect(atlasIntroFraming(ATLAS_INTRO_MS, 1)).toEqual({ distance: 1, focus: 0 });
  });

  it("sends each marker toward its own entrance and lights it before the next departure", () => {
    for (let index = 0; index < 4; index++) {
      const departure = ATLAS_MARKERS_MS + index * MARKER_INTERVAL_MS;
      expect(atlasIntroMarker(departure - 1, index)).toEqual({ stage: "waiting", travel: 0, glow: 0 });
      expect(atlasIntroMarker(departure + MARKER_TRAVEL_MS / 2, index)).toEqual({ stage: "traveling", travel: .5, glow: 0 });
      const highlighted = departure + MARKER_TRAVEL_MS + 120;
      expect(atlasIntroMarker(highlighted, index)).toEqual({ stage: "landed", travel: 1, glow: 1 });
      if (index < 3) expect(atlasIntroMarker(highlighted, index + 1).stage).toBe("waiting");
    }
    expect(atlasIntroMarker(ATLAS_INTRO_MS, 3)).toEqual({ stage: "landed", travel: 1, glow: 0 });
  });

  it("settles the closed book before the hinge moves and sends mist outward before the islands rise", () => {
    expect(atlasBookEntrance(0)).toMatchObject({ lift: 0, cover: 0, wake: 0 });
    expect(atlasBookEntrance(700)).toMatchObject({ phase: "rise", cover: 0, page: 0, islands: 0 });
    expect(atlasBookEntrance(700).wake).toBeGreaterThan(.8);
    expect(atlasBookEntrance(1260)).toMatchObject({ lift: 1, tilt: 1, cover: 0 });
    const opening = atlasBookEntrance(1860);
    expect(opening).toMatchObject({ phase: "opening", islands: 0 });
    expect(opening.cover).toBeGreaterThan(0);
    expect(opening.wake).toBeGreaterThan(.5);
    expect(atlasBookEntrance(2280)).toMatchObject({ phase: "world", road: 0 });
    expect(atlasBookEntrance(ATLAS_BOOK_ENTRANCE_MS)).toMatchObject({
      islands: 1, road: 1, cover: 1, page: 1, view: 1, wake: 0,
    });
  });

  it("shows the previous arrival before the next departure even after a long frame", () => {
    const beforePlanningLands = ATLAS_MARKERS_MS + MARKER_TRAVEL_MS - 1;
    const elapsed = beforePlanningLands + atlasIntroStep(beforePlanningLands, 800, 240);
    expect(atlasIntroMarker(elapsed, 0)).toMatchObject({ stage: "landed" });
    expect(atlasIntroMarker(elapsed, 0).glow).toBeGreaterThan(0);
    expect(atlasIntroMarker(elapsed, 1)).toMatchObject({ stage: "waiting" });
    expect(atlasIntroStep(0, 800, 240)).toBe(240);
  });

  it("keeps native resolution for 4K and high-density portrait views at rest", () => {
    const hardware = { software: false, compact: false, moving: false, motionScale: 1 };
    expect(atlasPixelRatio(3840, 2160, 1, 8192, hardware)).toBe(1);
    expect(atlasPixelRatio(418, 800, 4, 8192, { ...hardware, compact: true })).toBe(4);
    expect(atlasPixelRatio(1600, 900, 3, 2048, hardware)).toBeCloseTo(1.28);
  });

  it("lowers GPU load during slow motion and restores detail when it ends", () => {
    const quality = { software: false, compact: true, moving: true, motionScale: .65 };
    const moving = atlasPixelRatio(418, 800, 3, 8192, quality);
    expect(moving).toBeLessThan(3);
    expect(atlasPixelRatio(418, 800, 3, 8192, { ...quality, moving: false })).toBe(3);
  });

  it("starts wide cinematics below native fill cost and restores the native buffer", () => {
    const quality = { software: false, compact: false, moving: true, motionScale: 1 };
    expect(atlasPixelRatio(1920, 872, 1, 8192, quality)).toBeCloseTo(.81);
    expect(atlasPixelRatio(1280, 720, 1, 8192, quality)).toBe(1);
    expect(atlasPixelRatio(1920, 872, 1, 8192, { ...quality, moving: false })).toBe(1);
  });

  it("budgets for the world reveal immediately and restores full detail at rest", () => {
    const quality = { software: false, compact: false, moving: true, motionScale: 1, worldReveal: true };
    expect(atlasPixelRatio(1366, 768, 1, 8192, quality)).toBeCloseTo(.82);
    expect(atlasPixelRatio(1366, 768, 1, 8192, { ...quality, moving: false })).toBe(1);
    expect(atlasPixelRatio(1366, 768, 1, 8192, { ...quality, motionScale: .3 })).toBeCloseTo(.56);
    expect(atlasPixelRatio(393, 690, 1, 8192, quality)).toBe(1);
  });

  it("reduces motion resolution after sustained slow frames and gradually restores it", () => {
    const quality = { level: 0, slowFrames: 0, stableFrames: 0 };
    for (let frame = 0; frame < 7; frame++) sampleAtlasMotion(quality, 28);
    expect(sampleAtlasMotion(quality, 28)).toBe(.71);
    for (let frame = 0; frame < 30; frame++) sampleAtlasMotion(quality, 16.67);
    expect(sampleAtlasMotion(quality, 16.67)).toBe(.71);
    expect(sampleAtlasMotion(quality, 16.67)).toBe(.84);
    for (let frame = 0; frame < 31; frame++) sampleAtlasMotion(quality, 16.67);
    expect(sampleAtlasMotion(quality, 16.67)).toBe(1);
  });

  it("ignores isolated stalls and separates motion samples across pauses", () => {
    const quality = { level: 0, slowFrames: 0, stableFrames: 0 };
    for (const gap of [42, 16.67, 23, 23, 23, 400, 23, 23, 23, 0, 23]) {
      sampleAtlasMotion(quality, gap);
    }
    expect(quality.level).toBe(0);
    for (let frame = 0; frame < 50; frame++) sampleAtlasMotion(quality, 50);
    expect(sampleAtlasMotion(quality, 50)).toBe(.30);
  });

  it("advances at frame cadence and avoids jumping ahead after a pause", () => {
    expect(cinematicDelta(100, 116.67)).toBeCloseTo(16.67);
    expect(cinematicDelta(100, 250)).toBe(64);
    expect(cinematicDelta(100, 300, true)).toBe(160);
    expect(cinematicDelta(0, 15_000)).toBe(0);
  });
});
