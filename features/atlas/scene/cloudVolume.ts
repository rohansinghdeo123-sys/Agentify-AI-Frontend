import * as T from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { randomFor } from "./primitives";
import { DESTINATIONS } from "./layout";
import type { createCloudField } from "./cloudField";

// Only the soft volume is undersampled. Depth tests, masonry and labels still
// use the full drawing buffer. Keep one allocation through the camera flight.
export function cloudBufferSize(width: number, height: number, compact: boolean, software: boolean) {
  const budget = software ? 48_000 : compact ? 165_000 : 360_000;
  const ratio = Math.min(1, Math.sqrt(budget / Math.max(1, width * height)));
  return [Math.max(1, Math.floor(width * ratio)), Math.max(1, Math.floor(height * ratio))] as const;
}

// Build a tile of overlapping round lobes once. Splat each one only into its
// local neighbourhood, wrapping at all six faces. The GPU interpolates the
// volume while the wind moves larger and smaller eddies at different speeds.
export function vaporTexture() {
  const random = randomFor(77428);
  const size = 64;
  const data = new Uint8Array(size ** 3);
  for (let i = 0; i < 490; i++) {
    const cx = random() * size, cy = random() * size, cz = random() * size;
    const radius = 4 + random() * 4.3;
    const falloff = 255 / (radius * radius);
    for (let z = Math.ceil(cz - radius); z < cz + radius; z++) {
      for (let y = Math.ceil(cy - radius); y < cy + radius; y++) {
        const row = ((z & (size - 1)) * size + (y & (size - 1))) * size;
        const peak = 255 - falloff * ((y - cy) ** 2 + (z - cz) ** 2);
        if (peak <= 0) continue;
        for (let x = Math.ceil(cx - radius); x < cx + radius; x++) {
          const index = row + (x & (size - 1));
          data[index] = Math.max(data[index], peak - falloff * (x - cx) ** 2);
        }
      }
    }
  }
  // Bake smaller turbulent folds into the same tile, keeping them attached
  // to the large lobes through the forward camera move. No extra GPU fetches.
  const rough = new Uint8Array(data.length);
  const sample = (x: number, y: number, z: number) =>
    data[((z & 63) * size + (y & 63)) * size + (x & 63)];
  for (let i = 0; i < data.length; i++) {
    const x = i & 63, y = (i >> 6) & 63, z = i >> 12;
    rough[i] = .72 * data[i] + .19 * sample(3 * y, 3 * z, 3 * x) + .09 * sample(7 * z, 7 * x, 7 * y);
  }
  const texture = new T.Data3DTexture(rough, size, size, size);
  texture.format = T.RedFormat;
  texture.wrapS = texture.wrapT = texture.wrapR = T.RepeatWrapping;
  texture.minFilter = texture.magFilter = T.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

const vertexShader = /* glsl */ `
  uniform mat4 cameraToWorld;
  uniform mat4 inverseProjection;
  varying vec3 ray;
  void main() {
    vec4 view = inverseProjection * vec4(position.xy, 1., 1.);
    ray = mat3(cameraToWorld) * view.xyz;
    gl_Position = vec4(position.xy, 0., 1.);
  }
`;

const fragmentShader = /* glsl */ `
  uniform highp sampler3D vapor;
  uniform vec2 cloudAdvection;
  uniform vec4 cloudGust;
  uniform vec2 bufferSize;
  uniform vec3 eye;
  uniform vec2 worldLift;
  uniform vec4 islands[ISLAND_COUNT];
  uniform float fade;
  uniform float passage;
  uniform int samples;
  varying vec3 ray;

  float billow(vec3 uv) {
    return texture(vapor, uv).r;
  }

  // A wind-driven bank across the approach to the book. Integrate along
  // the moving camera ray, so near wisps sweep past before the far towers.
  vec4 crossing() {
    float forward = max(.18, -ray.z);
    float distanceToBank = eye.z - (34.8 - 7.1 * (worldLift.x - 1.));
    float first = max(.3, (distanceToBank - 7.) / forward);
    float last = (distanceToBank + 20.) / forward;
    if (first >= last) return vec4(0.);
    float stepSize = (last - first) / float(samples);
    float weight = 0., light = 0., depth = 0.;
    vec3 drift = vec3(cloudAdvection.x, .075 * cloudAdvection.y, cloudAdvection.y);
    for (int i = 0; i < samples; i++) {
      float t = first + (float(i) + .5) * stepSize;
      vec3 p = eye + t * ray;
      float z = distanceToBank + t * ray.z;
      float sides = smoothstep(1.2, 7., abs(p.x - 1.75 + z * .11));
      // An off-centre first arch closes over the flight path. Beyond it a
      // lower shelf splits around the channel, exposing the water below.
      float arch = 1. - smoothstep(1.2, 7., abs(z - .27 * p.x));
      float bank = 1. - smoothstep(3., 10., abs(z + 10.));
      float crest = 1.6 + 7.5 * arch + (1.4 + 6.3 * sides) * bank;
      float rim = min(crest - p.y, p.y + 1.65);
      if (rim < -1.6 || arch + bank < .01) continue;
      vec3 uv = p * vec3(.023,.028,.023) + drift * .93;
      float fold = billow(uv.zxy * 3.11 + drift.zxy * .29);
      float wisps = billow(uv.yzx * 12.8 + fold * .089);
      vec3 q = uv + (fold - .5) * .042 + (wisps - .5) * .023;
      float body = billow(q);
      float density = body * .52 + fold * .28 + wisps * .2;
      float envelope = max(arch, bank * (.60 + .40 * sides));
      float d = smoothstep(.435, .68, density + clamp(rim * .127, -.32, .30)
                            - .46 * (1. - envelope)) * envelope;
      if (d < .003) continue;
      vec3 sun = vec3(-.012,.022,-.013);
      float shade = .68 * billow(q + sun) + .32 * billow(q + sun * 2.4);
      float lighting = .62 + .19 * smoothstep(.0, 10., p.y) + (body - shade) * .45
                       + .169 * (wisps - .5) - .145 * smoothstep(0., 4., rim);
      float inside = 1. - smoothstep(.3, 5.8, t);
      float absorb = (1. - weight) * (1. - exp(-.94 * d * stepSize));
      light += mix(clamp(lighting, .12, 1.), .58 + .09 * ray.y, inside) * absorb;
      depth += t * absorb;
      weight += absorb;
      if (weight > .993) break;
    }
    return vec4(light / max(.001, weight), depth / max(.001, weight) / 96., .062, weight * passage);
  }

  // Penumbrae follow the actual shelf positions, including the taller mobile
  // layout. Evaluate at the column's optical centre, once per ray.
  float shelter(vec3 p) {
    float shade = 0.;
    for (int i = 0; i < ISLAND_COUNT; ++i) {
      vec4 island = islands[i];
      float drop = (island.y - p.y) * worldLift.x + worldLift.y;
      vec2 delta = p.xz - island.xz - vec2(.8, 1.06) * drop;
      float penumbra = 1. - smoothstep(.48, 1.42, length(delta) / island.w);
      shade = max(shade, penumbra * smoothstep(0., .84, drop));
    }
    return shade;
  }

  void main() {
    // Reuse the same volume pass and depth representation for the fly-through.
    // Most of the flight only sees the near bank, never two full marches.
    vec4 front = vec4(0.);
    if (passage > .001) front = crossing();
    gl_FragColor = front;
    if (front.a > .99) return;
    // March only the inclined band below the causeway, in Atlas coordinates.
    // One unit of t is one unit of view depth, also when the camera orbits.
    // The islands rise through the air. Only their shadows follow the lift.
    vec3 origin = vec3(eye.x, eye.y / worldLift.x, eye.z);
    vec3 direction = vec3(ray.x, ray.y / worldLift.x, ray.z);
    vec3 slope = vec3(0.,1.,.52);
    float descent = -dot(direction, slope);
    float level = dot(origin, slope) - 2.80;
    if (descent <= .001 || fade <= .001) {
      return;
    }
    // Clip the interval against the actual bank footprint at grazing angles.
    // Otherwise most of the samples miss the volume during a wide orbit.
    vec2 inv = 1. / mix(vec2(.00001), direction.xz, greaterThan(abs(direction.xz), vec2(.00001)));
    vec2 a = (vec2(-21., -12.) - origin.xz) * inv;
    vec2 b = (vec2(25., 18.) - origin.xz) * inv;
    vec2 entry = min(a, b), exitAt = max(a, b);
    float first = max(max(1., (level - 9.5) / descent), max(entry.x, entry.y));
    float last = min(min(96., (level + 4.) / descent), min(exitAt.x, exitAt.y));
    if (first >= last) {
      return;
    }

    vec2 cursor = gl_FragCoord.xy / bufferSize - cloudGust.xy;
    vec2 gust = vec2(-cursor.y, cursor.x) * cloudGust.z * 3. * (1. - smoothstep(.0,.13,dot(cursor,cursor)));
    float stepSize = (last - first) / float(samples);
    float stride = min(1.65, length(direction) * stepSize);
    float weight = 0., luminosity = 0., mean = 0., square = 0.;
    vec3 flow = vec3(cloudAdvection.x, cloudAdvection.y * .105, cloudAdvection.y);
    for (int i = 0; i < samples; ++i) {
      float offset = (float(i) + .5) * stepSize;
      vec3 p = origin + direction * (first + offset);
      float slopeHeight = level - descent * (first + offset);
      float flank = smoothstep(6., 14., abs(p.x - 2.));
      float nearBook = smoothstep(6., 15., p.z);
      float boundary = (1. - smoothstep(1., 12., -p.z)) * (1. - smoothstep(14., 18., p.z));
      boundary *= 1. - smoothstep(9., 23., abs(p.x - 2.));
      float h = slopeHeight - flank * .68 - nearBook * (3.02 + flank * 1.6);
      float thickness = 2.35 + flank * 1.3;
      if (abs(h) > thickness || boundary <= .001) continue;

      // A broad rolling front, with faster eddies breaking off its edges.
      vec3 uv = (p + vec3(gust.x,0.,gust.y)) * vec3(.017,.022,.017);
      vec3 fold = uv.zxy * 3.26 + flow.zxy * 2.41;
      float curl = billow(fold);
      float detail = billow(uv.yzx * 9.8 + flow.yzx * 7.88 + curl * .039);
      #ifdef EDGE_DETAIL
        float erosion = billow(uv * 24. + flow * 20. + detail * .093);
        detail += (erosion - .55) * .46;
      #endif
      vec3 q = uv + flow * .64 + (curl - .5) * .018;
      float shape = billow(q) * .63 + curl * .235 + detail * .135;
      float profile = h / thickness;
      float density = smoothstep(.414, .625, shape - .62 * profile * profile);
      if (density < .004) continue;

      // Optical thickness along the same back-left light as the architecture.
      vec3 towardSun = vec3(-.009, .015, -.012);
      float blocker = billow(q + towardSun) * .72 + billow(fold + towardSun.zxy * 3.26) * .28;
      float sun = clamp(.59 + profile * .48 + (shape - blocker) * 1.13
                        + (detail - .56) * .22 - .23 * billow(q + towardSun * 3.), 0., 1.);
      float extinction = density * boundary * mix(.63, .68, flank);
      float absorb = (1. - weight) * (1. - exp(-extinction * stride));
      luminosity += sun * absorb;
      mean += offset * absorb;
      square += offset * offset * absorb;
      weight += absorb;
      if (weight > .988) break;
    }

    // First and second moments approximate the partial column in front of an
    // opaque fragment. They keep the bank continuous across silhouettes.
    float norm = 1. / max(.0001, weight);
    mean *= norm;
    float spread = sqrt(max(0., square * norm - mean * mean));
    float light = luminosity * norm;
    if (weight > .005) light *= 1. - .48 * shelter(origin + direction * (first + mean));
    float behind = weight * fade * (1. - front.a);
    vec3 back = vec3(light, (first + mean) / 96., spread / 12.);
    float opacity = behind + front.a;
    gl_FragColor = vec4((front.rgb * front.a + back * behind) / max(.0001, opacity), opacity);
  }
`;

// Sample at the fragment's real depth, including when rendering the focus pass.
export const cloudScatterGLSL = /* glsl */ `
  uniform sampler2D atlasVapor;
  uniform vec2 atlasPixel;
  uniform float atlasDay;
  vec3 inCloud(vec3 surface, float depth) {
    vec4 column = texture2D(atlasVapor, gl_FragCoord.xy * atlasPixel);
    if (column.a < .002) return surface;
    float mid = column.g * 96.;
    float span = 1.05 + column.b * 26.;
    float extinction = column.a * smoothstep(mid - span, mid + span, depth);
    vec3 shade = mix(vec3(.045,.112,.206), vec3(.28,.44,.567), atlasDay);
    vec3 lit = mix(vec3(.47,.654,.83), vec3(1.,.987,.926), atlasDay);
    vec3 light = mix(shade, lit, smoothstep(.02, .99, column.r));
    light += lit * .19 * column.r * (1. - column.a);
    return mix(surface, sRGBTransferEOTF(vec4(light,1.)).rgb, extinction);
  }
`;

export function createCloudVolume(
  field: ReturnType<typeof createCloudField>, daylight: { value: number }, compact: boolean, software: boolean,
) {
  const target = new T.WebGLRenderTarget(1, 1, { depthBuffer: false });
  target.texture.name = "Atlas cloud radiance and depth";
  const uniforms = {
    atlasVapor: { value: target.texture },
    atlasPixel: { value: new T.Vector2() },
    atlasDay: daylight,
  };
  const vapor = vaporTexture();
  const fullSamples = software ? 10 : compact ? 16 : 24;
  const inputs = {
    vapor: { value: vapor },
    cloudAdvection: field.uniforms.cloudAdvection,
    cloudGust: field.uniforms.cloudGust,
    bufferSize: { value: new T.Vector2() },
    cameraToWorld: { value: new T.Matrix4() },
    inverseProjection: { value: new T.Matrix4() },
    eye: { value: new T.Vector3() },
    worldLift: { value: new T.Vector2(1, 0) },
    islands: { value: DESTINATIONS.map(({ shelf, size }) => new T.Vector4(...shelf, size[0])) },
    fade: { value: 1 },
    passage: { value: 0 },
    samples: { value: fullSamples },
  };
  const material = new T.ShaderMaterial({
    vertexShader, fragmentShader, uniforms: inputs,
    defines: { ISLAND_COUNT: DESTINATIONS.length,
      ...(!compact ? { EDGE_DETAIL: 1 } : {}) },
    depthTest: false, depthWrite: false, blending: T.NoBlending, toneMapped: false,
  });
  const pass = new FullScreenQuad(material);
  return {
    uniforms,
    resize(width: number, height: number) {
      const [w, h] = cloudBufferSize(width, height, compact, software);
      target.setSize(w, h);
      inputs.bufferSize.value.set(w, h);
    },
    render(renderer: T.WebGLRenderer, camera: T.PerspectiveCamera, world: T.Group, reveal: number,
      passage = 0, viewport?: T.Vector2, moving = false) {
      const { width, height } = viewport ?? renderer.domElement;
      uniforms.atlasPixel.value.set(1 / width, 1 / height);
      inputs.cameraToWorld.value = camera.matrixWorld;
      inputs.inverseProjection.value = camera.projectionMatrixInverse;
      inputs.eye.value = camera.position;
      inputs.worldLift.value.set(world.scale.y, world.position.y);
      inputs.fade.value = T.MathUtils.smoothstep(reveal, .19, .86);
      inputs.passage.value = passage;
      inputs.samples.value = moving && !software ? (compact ? 13 : 17) : fullSamples;
      const previous = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      try {
        pass.render(renderer);
      } finally {
        renderer.setRenderTarget(previous);
      }
    },
    dispose() {
      target.dispose();
      vapor.dispose();
      material.dispose();
      pass.dispose();
    },
  };
}
