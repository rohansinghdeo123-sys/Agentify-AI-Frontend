import * as T from "three";
import { randomFor } from "./primitives";
import { clouds } from "./clouds";
import { landscape } from "./landscape";

export function atmosphere(parent: T.Scene, compact: boolean, software: boolean, redraw: () => void) {
  const group = new T.Group();
  group.name = "Atlas atmosphere";
  parent.add(group);
  const daylight = { value: 0 };
  const skyTime = { value: 0 };
  const windDirection = { value: new T.Vector2(.64, .28) };
  const cloudLayer = clouds(group, compact, software, redraw, windDirection);
  const horizon = landscape(group, compact, { time: skyTime, daylight, wind: windDirection }, cloudLayer.field.uniforms, cloudLayer.volume.uniforms);

  // The established sky pattern is independent of the cloud bank count.
  const random = randomFor(compact ? 3270378621 : 2639693888);
  const stars: number[] = [];
  const colors: number[] = [];
  for (let i = 0; i < 116; i++) {
    stars.push(-48 + random() * 95, 5 + random() * 37, -42 - random() * 40);
    const intensity = .29 + random() * .65;
    colors.push(.84 * intensity, 1 * intensity, .90 * intensity);
  }
  const skyPoints = new T.BufferGeometry();
  skyPoints.setAttribute("position", new T.Float32BufferAttribute(stars, 3));
  skyPoints.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  const starField = new T.Points(skyPoints, new T.PointsMaterial({
    size: .061, transparent: true, vertexColors: true, opacity: .34, depthWrite: false, fog: false,
  }));
  starField.renderOrder = -3;
  group.add(starField);
  return {
    daylight,
    starField,
    moveLandscape(time: number) { skyTime.value = time; },
    ...horizon,
    ...cloudLayer,
  };
}
