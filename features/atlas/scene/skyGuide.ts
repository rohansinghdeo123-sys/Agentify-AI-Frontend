import * as T from "three";
import { column, emissive, material, mesh, ring, star } from "./primitives";
import { ATLAS_BOOK_ENTRANCE_MS, ATLAS_INTRO_MS, ATLAS_MARKERS_MS, MARKER_INTERVAL_MS, MARKER_TRAVEL_MS } from "./presentation";

const { smootherstep, lerp } = T.MathUtils;

// Screen composition is independent of the book's varying camera lens. The
// pass comes forward through the mist before banking into the open sky.
type Stop = { x: number; y: number };

export function guidePose(elapsed: number, aspect: number, stops: readonly Stop[]) {
  const t = ATLAS_BOOK_ENTRANCE_MS + Math.min(0, elapsed);
  const portrait = 1 - smootherstep(aspect, .58, 1.25);
  const approach = smootherstep(t, 640, 2240);
  const retreat = smootherstep(t, 2100, ATLAS_BOOK_ENTRANCE_MS);
  const bank = smootherstep(t, 1490, 2780);
  const pass = approach - retreat;
  const pose = {
    x: lerp(.42, .205, bank) + lerp(.06, -.045, smootherstep(aspect, 1.08, 1.76)) * pass,
    y: lerp(.42, .425 - .153 * portrait, approach) - (.145 - .081 * portrait) * Math.sin(approach * Math.PI) + .044 * pass,
    depth: 17 - 13 * approach + 8 * retreat,
    span: smootherstep(t, 560, 1030) * (.062 + .36 * approach - .154 * retreat),
    bank: -.46 * Math.sin(bank * Math.PI) + .13 * pass,
    turn: -.38 * (1 - bank) + .58 * bank,
  };
  if (elapsed < ATLAS_MARKERS_MS) return pose;

  // Follow the real portal projections through the zoom. Fly an arc while
  // the label travels, then hover through its illumination before taking off.
  const leg = Math.floor((elapsed - ATLAS_MARKERS_MS) / MARKER_INTERVAL_MS);
  const departure = ATLAS_MARKERS_MS + leg * MARKER_INTERVAL_MS;
  const exit = leg >= stops.length;
  const start = leg === 0 ? pose : stops[leg - 1];
  const end = exit ? { x: Math.min(.938, start.x + .25), y: start.y - .095 } : stops[leg];
  const u = smootherstep(elapsed, departure, exit ? ATLAS_INTRO_MS : departure + MARKER_TRAVEL_MS);
  const arc = Math.sin(Math.PI * u);
  const direction = Math.sign(end.x - start.x);
  const span = lerp(.162, .218, portrait);
  pose.x = lerp(start.x, end.x, u);
  pose.y = lerp(start.y, end.y, u) - arc * (exit ? .01 : lerp(.085, .042, portrait));
  pose.depth = lerp(leg === 0 ? pose.depth : 8, exit ? 16 : 8, u) - 1.88 * arc;
  pose.span = exit ? span * (1 - u) : lerp(leg === 0 ? pose.span : span, span, u) + .038 * arc;
  pose.turn = lerp(leg === 0 ? pose.turn : 0, 0, u) + direction * arc * 1.02;
  pose.bank = -.34 * arc * direction;
  return pose;
}

// A curved, tapered pinion. The web is recessed inside a bevelled gilt edge.
function pinion(length: number, breadth: number, inset = 0) {
  const l = length - inset * 2;
  const w = breadth - inset;
  const vane = new T.Shape().moveTo(0, 0)
    .bezierCurveTo(l * .16, w * 1.06, l * .77, w * .58, l, w * .90)
    .bezierCurveTo(l * .77, -w * .52, l * .18, -w * .94, 0, 0);
  return new T.ExtrudeGeometry(vane, {
    depth: .032, bevelSegments: 1, bevelSize: .012, bevelThickness: .012, curveSegments: 6,
  }).translate(inset, 0, 0);
}

export function createSkyGuide(scene: T.Scene, batch: (part: T.Group) => void) {
  const mount = new T.Group();
  mount.name = "Atlas • clockwork sunbird";
  scene.add(mount);
  const body = new T.Group();
  const brass = material(0xe69d36, .23, .52);
  const enamel = material(0x066666, .24, .34);
  const ivory = material(0xffe1a0, .27, .32);
  const glass = material(0x021728, .16, .37);
  const light = emissive(0x9efffb, 0x32efe4, 1.8);
  const jewel = emissive(0xffefad, 0xffac38, 1.12);
  const sphere = new T.SphereGeometry(1, 28, 18);
  const shell = (paint: T.Material, x: number, y: number, z: number, w: number, h: number, d: number) => {
    mesh(body, sphere, paint, [x, y, z]).scale.set(w, h, d);
  };
  shell(enamel, 0, -.17, -.21, .44, .43, .80);
  shell(brass, 0, -.22, .00, .46, .42, .59);
  shell(ivory, 0, -.26, .04, .423, .405, .615);
  shell(brass, 0, .115, .29, .553, .525, .55);
  shell(enamel, 0, .14, .32, .532, .524, .55);
  shell(brass, 0, .092, .584, .509, .398, .337);
  shell(glass, 0, .092, .631, .485, .37, .323);
  star(body, jewel, .108, [0, .467, .752]).rotation.x = -.5;
  const beak = column(body, brass, .007, .115, .32, [0, -.102, 1.012], 6);
  beak.rotation.x = 1.78;
  const wings: T.Group[] = [];
  const tail = new T.Group();
  for (const side of [-1, 1]) {
    shell(light, side * .187, .103, .923, .058, .108, .04);
    shell(brass, side * .52, .12, .22, .082, .21, .21);
    shell(enamel, side * .58, .12, .22, .04, .152, .152);
    shell(jewel, side * .608, .12, .22, .028, .082, .082);
    ring(body, brass, .139, .02, [side * .604, .12, .22]).rotation.y = Math.PI * .5;
    const wing = new T.Group();
    wing.position.set(side * .39, .045, -.08);
    wing.scale.x = side;
    for (let i = 0; i < 7; i++) {
      const pivot = new T.Group();
      pivot.rotation.set(.14 * i, .17 + .087 * i, .43 - i * .181, "ZYX");
      pivot.position.set(.08, 0, -.022 * i);
      const length = 1.93 - .098 * i - .012 * i ** 2;
      mesh(pivot, pinion(length, .195), brass);
      mesh(pivot, pinion(length, .195, .046), i === 0 || i === 3 || i > 4 ? enamel : ivory, [0, .003, .025]);
      wing.add(pivot);
    }
    mesh(wing, sphere, brass, [.26, .055, .05]).scale.set(.41, .25, .23);
    mesh(wing, sphere, enamel, [.31, .063, .10]).scale.set(.325, .206, .21);
    // Batch each joint separately so it can rotate without rebuilding vertices.
    batch(wing);
    wings.push(wing);
    const feather = mesh(tail, pinion(1.1, .155), brass, [0, 0, 0]);
    feather.rotation.set(.45, 1.08 * side, -.96 * side, "ZYX");
    feather.scale.x = side;
  }
  mesh(tail, pinion(1.26, .17), enamel).rotation.set(0, 1.19, -1.57, "ZYX");
  tail.position.set(0, -.31, -.60);
  batch(body);
  mount.add(body, tail, ...wings);
  mount.traverse((part) => { part.castShadow = false; part.receiveShadow = false; });

  const projected = new T.Vector3();
  const stops: Stop[] = [];
  const offset = new T.Vector3();
  const poseRotation = new T.Quaternion();
  const angles = new T.Euler(0, 0, 0, "YXZ");
  return function fly(camera: T.PerspectiveCamera, elapsed: number | null, anchors: readonly T.Vector3[],
    rise: number, pulse: number) {
    mount.visible = false;
    if (elapsed === null || elapsed >= ATLAS_INTRO_MS || elapsed <= 560 - ATLAS_BOOK_ENTRANCE_MS) return;
    if (elapsed >= ATLAS_MARKERS_MS) {
      const unitX = Math.min(1, 1 / camera.aspect);
      const unitY = Math.min(1, camera.aspect);
      for (let i = 0; i < anchors.length; i++) {
        projected.copy(anchors[i]);
        projected.y = (projected.y + 1.6) * rise;
        projected.project(camera);
        const point = stops[i] ??= { x: 0, y: 0 };
        point.x = T.MathUtils.clamp(.5 + projected.x * .5 + (i === 1 ? -.12 : .12) * unitX,
          .115 * unitX, 1 - .115 * unitX);
        point.y = T.MathUtils.clamp(.5 - projected.y * .5 - .051 * unitY, .19, .84);
      }
    }
    const pose = guidePose(elapsed, camera.aspect, stops);
    mount.visible = pose.span > .001;
    if (!mount.visible) return;
    const time = (elapsed + ATLAS_BOOK_ENTRANCE_MS) / 1000;
    const flutter = Math.sin(13.5 * time + .7 * Math.sin(time * 2));
    const glide = Math.min(.88, Math.abs(pose.bank) * 2.15);
    const bob = .006 * Math.sin(time * 4.2) - .004 * flutter * (1 - glide);
    const x = pose.x;
    const y = pose.y + bob - .009 * pulse;
    const h = 2 * pose.depth * Math.tan(camera.fov * Math.PI / 360);
    const w = h * camera.aspect;
    // Use the real camera basis to avoid a second canvas or overlay render.
    offset.set((x - .5) * w, (.5 - y) * h, -pose.depth);
    mount.position.copy(offset).applyMatrix4(camera.matrixWorld);
    const yaw = pose.turn + Math.atan((.5 - x) * w / pose.depth);
    const pitch = Math.atan((.5 - y) * h / pose.depth);
    angles.set(pitch + .10 * Math.sin(time * 1.7) - .06, yaw, pose.bank + .085 * Math.sin(time * 1.2));
    mount.quaternion.copy(camera.quaternion).multiply(poseRotation.setFromEuler(angles));
    mount.scale.setScalar(Math.min(w, h) * pose.span / 4.65);
    wings.forEach((wing, i) => {
      const sign = i === 0 ? -1 : 1;
      wing.rotation.z = sign * (.33 + .48 * flutter * (1 - glide) + pulse * .16);
      wing.rotation.y = sign * (.035 + .20 * Math.cos(time * 13.5) * (1 - glide));
    });
    tail.rotation.x = -.24 + .13 * Math.sin(time * 2.4);
    light.emissiveIntensity = 1.7 + .27 * Math.sin(time * 3.1) + pulse * 1.4;
  };
}
