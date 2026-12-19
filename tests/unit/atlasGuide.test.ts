import { describe, expect, it } from "vitest";
import * as T from "three";
import { ATLAS_BOOK_ENTRANCE_MS, ATLAS_REVEAL_MS } from "@/features/atlas/scene/presentation";
import { createSkyGuide, guidePose } from "@/features/atlas/scene/skyGuide";

describe("Atlas guide", () => {
  it.each([.46, .75, 1, 1.78, 2.2])("approaches through the clouds then clears the destinations at aspect %s", (aspect) => {
    const start = guidePose(-ATLAS_BOOK_ENTRANCE_MS, aspect);
    const close = guidePose(2200 - ATLAS_BOOK_ENTRANCE_MS, aspect);
    const home = guidePose(null, aspect);
    expect(start.span).toBe(0);
    expect(close.depth).toBeLessThan(home.depth);
    expect(close.span).toBeGreaterThan(home.span);
    expect(home.x).toBeLessThan(.28);
    expect(guidePose(-.001, aspect).depth).toBeCloseTo(home.depth);
    expect(guidePose(ATLAS_REVEAL_MS, aspect)).toEqual(home);
    for (let t = -ATLAS_BOOK_ENTRANCE_MS; t < 0; t += 40) {
      const { x, y, span } = guidePose(t, aspect);
      const radius = span / 2 * Math.min(1, 1 / aspect);
      expect(x - radius).toBeGreaterThan(0);
      expect(y).toBeGreaterThan(.20);
      expect(x + radius).toBeLessThan(.7);
    }
  });

  it("holds a still pose in reduced motion and clears the view on selection", () => {
    const scene = new T.Scene();
    const camera = new T.PerspectiveCamera(42, 1.6, .3, 330);
    const fly = createSkyGuide(scene, () => {});
    const guide = scene.children[0];
    fly(camera, null, .016, true, false, false, 0);
    const before = guide.position.clone();
    fly(camera, null, .065, true, false, false, 0);
    expect(guide.position).toEqual(before);
    expect(guide.visible).toBe(true);
    fly(camera, null, .016, true, true, false, 0);
    expect(guide.visible).toBe(false);
  });
});
