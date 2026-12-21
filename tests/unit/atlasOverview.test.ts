import { PerspectiveCamera, Vector3 } from "three";
import { expect, it } from "vitest";
import { DESTINATIONS, ROUTE, overviewCamera } from "@/features/atlas/scene/layout";

it.each([
  // Viewport, bottom of the heading and minimum projected span of the Exam columns in CSS pixels.
  [1920, 1080, 134, 128],
  [1920, 878, 134, 104],
  [1280, 720, 117, 85],
  [1280, 590, 117, 68],
  [854, 390, 101, 38],
  [1024, 1024, 144, 134],
  [900, 1024, 144, 128],
  [768, 1024, 143, 111],
  [390, 844, 115, 36],
  [393, 727, 115, 36],
  [320, 620, 113, 29],
])("frames the whole route and a legible temple at %i × %i", (width, height, title, span) => {
  const view = overviewCamera(width, height);
  const camera = new PerspectiveCamera(view.fov, width / height, .3, 330);
  camera.position.set(...view.eye);
  camera.lookAt(...view.target);
  camera.updateMatrixWorld();
  // OrbitControls must not clamp the pose and snap the frame on landing.
  const offset = camera.position.clone().sub(new Vector3(...view.target));
  expect(Math.acos(offset.y / offset.length())).toBeLessThanOrEqual(1.48);
  const project = (x: number, y: number, z: number) => {
    const point = new Vector3(x, y * view.rise, z).project(camera);
    return { x: (1 + point.x) * width / 2, y: (1 - point.y) * height / 2 };
  };

  // Match the temple's outer front columns and the star above the roof.
  const [x, y, z] = DESTINATIONS.find(site => site.id === "exam")!.site;
  const column = (side: number) => project(x + side * 1.87, y + 1.49, z + .77).x;
  expect(column(1) - column(-1)).toBeGreaterThan(span);
  expect(project(x, y + 4.5, z + 1.104).y).toBeGreaterThan(title);
  expect(project(-.8, -.7 / view.rise, 11.32).y).toBeLessThan(height);
  for (const point of [...ROUTE, ...DESTINATIONS.map(site => site.site)]) {
    const screen = project(...point);
    expect(screen.x).toBeGreaterThan(0);
    expect(screen.x).toBeLessThan(width);
    expect(screen.y).toBeGreaterThan(title);
    expect(screen.y).toBeLessThan(height - 44);
  }
});
