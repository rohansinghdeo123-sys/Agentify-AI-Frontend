import { describe, expect, it } from "vitest";
import * as T from "three";
import { ATLAS_APPROACH_MS, ATLAS_BOOK_ENTRANCE_MS, ATLAS_INTRO_MS, ATLAS_MARKERS_MS, MARKER_INTERVAL_MS, MARKER_TRAVEL_MS, atlasCloudFlight } from "@/features/atlas/scene/presentation";
import { createSkyGuide, guidePose } from "@/features/atlas/scene/skyGuide";
import { DESTINATIONS, overviewCamera } from "@/features/atlas/scene/layout";

describe("Atlas guide", () => {
  const stops = [{ x: .74, y: .68 }, { x: .26, y: .46 }, { x: .78, y: .38 }, { x: .7, y: .24 }];

  it.each([.46, .75, 1, 1.78, 2.2])("escorts each marker before leaving the scene at aspect %s", (aspect) => {
    expect(guidePose(-ATLAS_BOOK_ENTRANCE_MS, aspect, stops).span).toBe(0);
    const close = guidePose(2200 - ATLAS_BOOK_ENTRANCE_MS, aspect, stops);
    const turn = guidePose(ATLAS_MARKERS_MS, aspect, stops);
    expect(close.depth).toBeLessThan(turn.depth);
    expect(close.span).toBeGreaterThan(turn.span);
    expect(guidePose(-.001, aspect, stops).depth).toBeCloseTo(turn.depth);
    for (const [index, stop] of stops.entries()) {
      const at = ATLAS_MARKERS_MS + index * MARKER_INTERVAL_MS + MARKER_TRAVEL_MS;
      for (const t of [at, at + 120]) {
        const pose = guidePose(t, aspect, stops);
        expect(pose.x).toBeCloseTo(stop.x);
        expect(pose.y).toBeCloseTo(stop.y);
        expect(pose.span).toBeGreaterThan(.15);
      }
    }
    expect(guidePose(ATLAS_INTRO_MS, aspect, stops).span).toBe(0);
  });

  it.each([[390, 844], [768, 1024], [1920, 1080]])("uses the actual portals and vanishes after skip or finish on %i x %i", (width, height) => {
    const scene = new T.Scene();
    const view = overviewCamera(width, height);
    const camera = new T.PerspectiveCamera(view.fov, width / height, .3, 330);
    camera.position.set(...view.eye);
    camera.lookAt(...view.target);
    camera.updateMatrixWorld();
    const fly = createSkyGuide(scene, () => {});
    const portal = DESTINATIONS.map(d => new T.Vector3(...d.site));
    const bird = scene.children[0];
    for (let i = 0; i < portal.length; i++) {
      const at = ATLAS_MARKERS_MS + i * MARKER_INTERVAL_MS + MARKER_TRAVEL_MS;
      fly(camera, at, portal, view.rise, 0);
      expect(bird.visible).toBe(true);
      const point = bird.position.clone().project(camera);
      const site = portal[i].clone();
      site.y = (site.y + 1.6) * view.rise;
      site.project(camera);
      expect(Math.abs(point.x)).toBeLessThan(1);
      expect(Math.abs(point.y)).toBeLessThan(1);
      expect(Math.abs(point.x - site.x)).toBeLessThan(.32);
      expect(Math.abs(point.y - site.y)).toBeLessThan(.23);
    }
    for (const t of [ATLAS_INTRO_MS, null, -ATLAS_BOOK_ENTRANCE_MS]) {
      fly(camera, t, portal, view.rise, 0);
      expect(bird.visible).toBe(false);
    }
  });

  it("crosses the front bank before the book rises and clears it before the map appears", () => {
    let prev = 1;
    let opacity = 1;
    for (let ms = 0; ms <= ATLAS_APPROACH_MS + ATLAS_BOOK_ENTRANCE_MS; ms += 20) {
      const frame = atlasCloudFlight(ms);
      expect(frame.distance).toBeLessThanOrEqual(prev);
      expect(frame.passage).toBeLessThanOrEqual(opacity);
      opacity = frame.passage;
      prev = frame.distance;
    }
    expect(atlasCloudFlight(0)).toEqual({ distance: 1, steer: 0, roll: 0, passage: 1 });
    expect(atlasCloudFlight(ATLAS_APPROACH_MS).passage).toBe(1);
    expect(atlasCloudFlight(ATLAS_APPROACH_MS).distance * 29).toBeLessThan(11.5);
    expect(atlasCloudFlight(2600).passage).toBeGreaterThan(.85);
    expect(atlasCloudFlight(2600).roll).toBeGreaterThan(.1);
    expect(atlasCloudFlight(3350)).toEqual({ distance: 0, steer: 0, roll: 0, passage: 0 });
  });
});
