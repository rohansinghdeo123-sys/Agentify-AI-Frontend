import * as T from "three";
import { DESTINATIONS } from "./layout";
import { mesh, type Palette } from "./primitives";

export function platforms(parent: T.Object3D, p: Palette) {
  const group = new T.Group();
  group.name = "Sanctuary terraces";
  parent.add(group);

  for (const { id, site, radii: [rx, rz] } of DESTINATIONS) {
    const terrace = new T.Group();
    terrace.name = id;
    terrace.position.set(...site);
    terrace.scale.set(rx, 1, rz);
    group.add(terrace);

    // One continuous profile, split by finish. The shared materials let the
    // scene batch all four terraces into three draw calls.
    const band = (finish: T.Material, ...profile: [number, number][]) =>
      mesh(terrace, new T.LatheGeometry(profile.map(([r, y]) => new T.Vector2(r, y)), 64), finish);
    band(p.gold, [0, -.42], [.63, -.42], [.75, -.38], [.78, -.33]);
    band(p.emerald, [.78, -.33], [.91, -.265], [.965, -.18], [.965, -.11]);
    band(p.gold, [.965, -.11], [.994, -.085], [1, -.04], [.991, .012], [.971, .028]);
    const deck = mesh(terrace, new T.CircleGeometry(.971, 64), p.stone, [0, .028, 0]);
    deck.rotation.x = -Math.PI / 2;
  }
  return group;
}
