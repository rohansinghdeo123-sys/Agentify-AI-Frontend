import * as T from "three";
import { expect, it } from "vitest";
import { DESTINATIONS } from "@/features/atlas/scene/layout";
import { pathway } from "@/features/atlas/scene/path";
import { platforms } from "@/features/atlas/scene/platforms";
import { palette } from "@/features/atlas/scene/primitives";

it("places one thin terrace under each landmark and keeps the paved route clear", () => {
  const scene = new T.Scene();
  const finishes = palette();
  const bases = platforms(scene, finishes);
  const road = pathway(scene, finishes);
  scene.updateMatrixWorld(true);
  expect(bases.children).toHaveLength(DESTINATIONS.length);
  const ray = new T.Raycaster(new T.Vector3(), new T.Vector3(0, -1, 0));
  for (const { id, site } of DESTINATIONS) {
    const terrace = bases.getObjectByName(id)!;
    const bounds = new T.Box3().setFromObject(terrace);
    expect(bounds.max.y - bounds.min.y).toBeLessThan(.5);
    ray.ray.origin.set(...site).y += 1;
    expect(ray.intersectObject(terrace)[0].point.y).toBeCloseTo(site[1], 1);

    const point = new T.Vector3();
    road.group.traverse(part => {
      if (!(part instanceof T.Mesh) || part.material !== road.paving) return;
      const vertices = part.geometry.getAttribute("position");
      for (let i = 0; i < vertices.count; i++) {
        point.fromBufferAttribute(vertices, i).applyMatrix4(part.matrixWorld);
        if (!bounds.containsPoint(point)) continue;
        ray.ray.origin.copy(point).y += 1;
        const hit = ray.intersectObject(terrace)[0];
        if (hit) expect(hit.point.y, id).toBeLessThan(point.y);
      }
    });
  }
});
