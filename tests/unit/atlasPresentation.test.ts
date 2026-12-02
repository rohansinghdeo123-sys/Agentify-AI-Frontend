import { describe, expect, it } from "vitest";
import { ATLAS_INTRO_MS, ATLAS_REVEAL_MS, atlasIntroFraming, atlasIntroMarker, atlasPixelRatio, cinematicDelta, sampleAtlasMotion } from "@/features/atlas/scene/presentation";

describe("Atlas presentation", () => {
  it("pushes in after the book opens, holds on the destinations, then settles at the overview", () => {
    expect(atlasIntroFraming(0, 0)).toEqual({ distance: 1, focus: 0 });
    expect(atlasIntroFraming(ATLAS_REVEAL_MS, 1)).toEqual({ distance: 1.07, focus: 0 });
    expect(atlasIntroFraming(ATLAS_REVEAL_MS + 360, 1).distance).toBeCloseTo(.925);
    expect(atlasIntroFraming(ATLAS_REVEAL_MS + 720, 1)).toEqual({ distance: .78, focus: 1 });
    expect(atlasIntroFraming(ATLAS_REVEAL_MS + 960, 1)).toEqual({ distance: .78, focus: 1 });
    expect(atlasIntroFraming(ATLAS_INTRO_MS - 340, 1).distance).toBeCloseTo(.89);
    expect(atlasIntroFraming(ATLAS_INTRO_MS, 1)).toEqual({ distance: 1, focus: 0 });
  });

  it("sends each marker toward its own entrance and lights it before the next departure", () => {
    const firstDeparture = ATLAS_REVEAL_MS + 180;
    for (let index = 0; index < 4; index++) {
      const departure = firstDeparture + index * 880;
      expect(atlasIntroMarker(departure - 1, index)).toEqual({ stage: "waiting", travel: 0, glow: 0 });
      expect(atlasIntroMarker(departure + 310, index)).toEqual({ stage: "traveling", travel: .5, glow: 0 });
      expect(atlasIntroMarker(departure + 740, index)).toEqual({ stage: "landed", travel: 1, glow: 1 });
      if (index < 3) expect(atlasIntroMarker(departure + 740, index + 1).stage).toBe("waiting");
    }
    expect(atlasIntroMarker(ATLAS_INTRO_MS, 3)).toEqual({ stage: "landed", travel: 1, glow: 0 });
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
