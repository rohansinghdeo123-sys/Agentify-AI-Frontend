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
  const texture = new T.Data3DTexture(data, size, size, size);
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
  varying vec3 ray;

  float billow(vec3 uv) {
    return texture(vapor, uv).r;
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
    // March only the inclined band below the causeway, in Atlas coordinates.
    // One unit of t is one unit of view depth, also when the camera orbits.
    // The islands rise through the air. Only their shadows follow the lift.
    vec3 origin = vec3(eye.x, eye.y / worldLift.x, eye.z);
    vec3 direction = vec3(ray.x, ray.y / worldLift.x, ray.z);
    vec3 slope = vec3(0.,1.,.52);
    float descent = -dot(direction, slope);
    float level = dot(origin, slope) - 2.80;
    if (descent <= .001 || fade <= .001) {
      gl_FragColor = vec4(0.);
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
      gl_FragColor = vec4(0.);
      return;
    }

    vec2 cursor = gl_FragCoord.xy / bufferSize - cloudGust.xy;
    vec2 gust = vec2(-cursor.y, cursor.x) * cloudGust.z * 3. * (1. - smoothstep(.0,.13,dot(cursor,cursor)));
    float stepSize = (last - first) / float(STEPS);
    float stride = min(1.65, length(direction) * stepSize);
    float weight = 0., luminosity = 0., mean = 0., square = 0.;
    vec3 flow = vec3(cloudAdvection.x, cloudAdvection.y * .105, cloudAdvection.y);
    for (int i = 0; i < STEPS; ++i) {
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
      float density = smoothstep(.426, .63, shape - .62 * profile * profile);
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
    gl_FragColor = vec4(light, (first + mean) / 96., spread / 12., weight * fade);
  }
`;

// Sample at the fragment's real depth, including when rendering the focus pass.
export const cloudScatterGLSL = /* glsl */ `
  uniform sampler2D atlasVapor;
  uniform vec2 atlasPixel;
  uniform float atlasDay;
  vec3 inCloud(vec3 surface, float depth) {
    vec4 column = texture2D(atlasVapor, gl_FragCoord.xy * atlasPixel);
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
  };
  const material = new T.ShaderMaterial({
    vertexShader, fragmentShader, uniforms: inputs,
    defines: { STEPS: software ? 10 : compact ? 16 : 24, ISLAND_COUNT: DESTINATIONS.length,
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
    render(renderer: T.WebGLRenderer, camera: T.PerspectiveCamera, world: T.Group, reveal: number) {
      const { width, height } = renderer.domElement;
      uniforms.atlasPixel.value.set(1 / width, 1 / height);
      inputs.cameraToWorld.value = camera.matrixWorld;
      inputs.inverseProjection.value = camera.projectionMatrixInverse;
      inputs.eye.value = camera.position;
      inputs.worldLift.value.set(world.scale.y, world.position.y);
      inputs.fade.value = T.MathUtils.smoothstep(reveal, .19, .86);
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
