import * as T from "three";
import { randomFor } from "./primitives";

// A small repeatable tile moves turbulence out of per-pixel hash loops. Its
// channels are independent gradient fields and the distance to a Worley cell.
function flowTexture() {
  const size = 64;
  const cells = 8;
  const random = randomFor(48193);
  const grid = Array.from({ length: cells ** 2 }, () => ({
    angle: random() * Math.PI * 2, x: random(), y: random(),
  }));
  const cell = (x: number, y: number) => grid[((y + cells) % cells) * cells + (x + cells) % cells];
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x * cells / size;
      const v = y * cells / size;
      const i = Math.floor(u);
      const j = Math.floor(v);
      const s = u - i;
      const t = v - j;
      const sx = s * s * (3 - 2 * s);
      const sy = t * t * (3 - 2 * t);
      let distance = 2;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const feature = cell(i + dx, j + dy);
          distance = Math.min(distance, (s - dx - feature.x) ** 2 + (t - dy - feature.y) ** 2);
        }
      }
      const a = cell(i, j).angle;
      const b = cell(i + 1, j).angle;
      const c = cell(i, j + 1).angle;
      const d = cell(i + 1, j + 1).angle;
      const dot = (gx: number, gy: number, angle: number) => gx * Math.cos(angle) + gy * Math.sin(angle);
      const gradient = (offset: number) => T.MathUtils.lerp(
        T.MathUtils.lerp(dot(s, t, a + offset), dot(s - 1, t, b + offset), sx),
        T.MathUtils.lerp(dot(s, t - 1, c + offset), dot(s - 1, t - 1, d + offset), sx), sy,
      );
      const pixel = (y * size + x) * 4;
      data[pixel] = Math.round((.5 + gradient(0) * .59) * 255);
      data[pixel + 1] = Math.round((.5 + gradient(1.72) * .59) * 255);
      data[pixel + 2] = Math.round((1 - Math.min(1, Math.sqrt(distance))) * 255);
      data[pixel + 3] = 255;
    }
  }
  const texture = new T.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.magFilter = T.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export function createCloudField(wind: { value: T.Vector2 }) {
  const uniforms = {
    cloudFlow: { value: flowTexture() },
    cloudAdvection: { value: new T.Vector2() },
    cloudGust: { value: new T.Vector4() },
  };
  const target = new T.Vector2(.5, .5);
  const center = new T.Vector2(.5, .5);
  let impulse = 0;
  let energy = 0;
  let pointerTime = -1;

  return {
    uniforms,
    point(u: number, v: number, time: number) {
      if (pointerTime >= 0 && time > pointerTime) {
        const speed = Math.hypot(u - target.x, v - target.y) / (time - pointerTime);
        impulse = Math.max(impulse, Math.min(1, speed * .30));
      }
      target.set(u, v);
      pointerTime = time;
    },
    release() { pointerTime = -1; },
    step(time: number, delta: number, reduced: boolean) {
      uniforms.cloudAdvection.value.copy(wind.value).multiplyScalar(-time * .024);
      if (reduced) {
        impulse = energy = 0;
        pointerTime = -1;
      }
      const blend = 1 - Math.exp(-delta * 7.2);
      center.lerp(target, blend);
      energy += (impulse - energy) * blend;
      impulse *= Math.exp(-delta * 2.7);
      uniforms.cloudGust.value.set(center.x, center.y, energy, 0);
    },
  };
}

export const cloudFlowGLSL = `
  uniform sampler2D cloudFlow;
  uniform vec2 cloudAdvection;
  vec3 atlasWeather(vec2 world, float depth) {
    vec2 p = world + cloudAdvection * depth;
    vec3 large = texture2D(cloudFlow, p).rgb;
    #ifdef CLOUD_DETAIL
      vec3 small = texture2D(cloudFlow, p * 2.37 + large.rg * .16).rgb;
      large = mix(large, small, .27);
    #endif
    return large;
  }
`;

// Two offset wind phases crossfade before either resets. The horizon and
// its reflection move continuously downwind without a visible panorama seam.
export const cloudPanoramaGLSL = `
  vec3 sweptBank(sampler2D photo, vec2 uv, float phase, vec2 travel) {
    vec2 moving = uv + (phase - .5) * travel;
    return texture2D(photo, 1. - abs(1. - mod(moving, 2.))).rgb;
  }
  vec3 rollingFront(sampler2D photo, vec2 uv, float elevation) {
    float phase = fract(-cloudAdvection.x * 2.55);
    vec2 travel = vec2(-.131, .018) * (.75 + .55 * (1. - smoothstep(.2, .85, elevation)));
    return mix(sweptBank(photo, uv, phase, travel), sweptBank(photo, uv, fract(phase + .5), travel),
               smoothstep(.18, .82, abs(phase * 2. - 1.)));
  }
`;
