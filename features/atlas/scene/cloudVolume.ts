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
  // The light direction is fixed in cloud space. Store its short and long
  // shadow probes beside density so trilinear filtering moves them together.
  // One RGBA lookup replaces three separate 3D reads per occupied step.
  const lit = new Uint8Array(rough.length * 4);
  const at = (x: number, y: number, z: number) =>
    rough[((z & 63) * size + (y & 63)) * size + (x & 63)];
  for (let i = 0; i < rough.length; i++) {
    const x = i & 63, y = (i >> 6) & 63, z = i >> 12;
    const near = at(x - 1, y + 1, z - 1);
    const far = at(x - 2, y + 3, z - 2);
    lit[4 * i] = rough[i];
    lit[4 * i + 1] = .42 * near + .26 * at(x - 1, y + 2, z - 1) + .32 * far;
    lit[4 * i + 2] = at(x - 2, y - 2, z + 3);
    lit[4 * i + 3] = far;
  }
  const texture = new T.Data3DTexture(lit, size, size, size);
  texture.format = T.RGBAFormat;
  texture.wrapS = texture.wrapT = texture.wrapR = T.RepeatWrapping;
  texture.minFilter = texture.magFilter = T.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

const vertexShader = /* glsl */ `
  uniform mat4 cameraToWorld;
  uniform mat4 inverseProjection;
  uniform vec4 approach;
  varying vec3 ray;
  varying vec2 bankRay;
  void main() {
    vec4 view = inverseProjection * vec4(position.xy, 1., 1.);
    ray = mat3(cameraToWorld) * view.xyz;
    // Keep the fog corridor framed on wide and portrait lenses. Rotate the
    // rays with the camera so the whole bank tilts around the flight axis.
    float aspect = inverseProjection[0][0] / inverseProjection[1][1];
    float c = cos(approach.z), s = sin(approach.z);
    bankRay = mat2(c, -s, s, c) * position.xy * vec2(max(.34, aspect * .52), .52);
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
  uniform int samples;
  varying vec3 ray;
  varying vec2 bankRay;
  uniform vec4 approach;

  float billow(vec3 uv) {
    // Single mip volume. Avoid implicit derivatives inside divergent rays.
    return textureLod(vapor, uv, 0.).r;
  }

  // Flight-local coordinates. The camera travels through a slanted front,
  // a pocket of mist and a split shelf deeper in the same noise volume.
  // March front to back so close folds cross the lens fastest.
  vec4 crossing() {
    vec3 origin = vec3(approach.x * .72, 0., 11.5 - approach.y);
    float first = max(.16, -8. - origin.z);
    // Keep the spacing stable as the camera exits the bank. Otherwise the
    // last few metres get oversampled just as the lower layer comes in.
    float last = 21. - origin.z;
    float stepSize = max(1.04, (last - first) / float(samples));
    vec3 wind = vec3(cloudAdvection.x, .075 * cloudAdvection.y, cloudAdvection.y);
    float weight = 0., light = 0., depth = 0.;
    for (int i = 0; i < samples; ++i) {
      float start = first + float(i) * stepSize;
      if (start >= last) break;
      float segment = min(stepSize, last - start);
      float t = start + .5 * segment;
      vec3 p = origin + vec3(bankRay, 1.) * t;
      float ridge = 1. - smoothstep(1.4, 8., abs(p.z + p.x * .28 - 1.2));
      float shelf = 1. - smoothstep(2., 9., abs(p.z - 12.));
      float flank = smoothstep(.4, 4.8, abs(p.x + 1.1 - .11 * (p.z - 10.)));
      vec2 bend = vec2((p.x - 4.2) * .165, (p.z - 1.) * .19);
      float swell = 1. - smoothstep(.09, 1.1, dot(bend, bend));
      float crest = -2.1 + ridge * (3.45 + swell * 3.4 + .82 * flank)
                           + shelf * (1.4 + flank * 4.2);
      float base = -10. + 5.8 * smoothstep(-3., 9., p.x) * ridge;
      float rim = min(crest - p.y, p.y - base);
      float envelope = max(ridge, shelf * (.69 + .31 * flank));
      if (rim < -2.4 || envelope < .015) continue;

      vec3 uv = p * vec3(.011,.014,.012) + wind * .93 + vec3(.44,.14,.8);
      float fold = billow(uv.zxy * 3.18 + wind.zxy * .29);
      // Shear neighbouring scales in different directions to break up the
      // smooth lobes, especially where the sun catches the thin front.
      float wisp = billow(uv.yzx * 14.7 + fold * vec3(.069,-.15,.12));
      vec3 q = uv + (fold - .5) * vec3(.023,-.036,.028) + (wisp - .5) * .02;
      vec2 lobe = textureLod(vapor, q, 0.).rg;
      float body = lobe.r;
      #ifdef EDGE_DETAIL
        wisp += .44 * (billow(uv * 48. + wisp * .09) - .55);
      #endif
      float textureDensity = body * .59 + fold * .24 + wisp * .17;
      float density = envelope * smoothstep(.39, .75, textureDensity
        + clamp(rim * .14, -.34, .44) - .40 * (1. - envelope));
      if (density < .002) continue;
      float shade = lobe.g;
      float lighting = .69 + (body - shade) * .48 + .115 * (wisp - .5)
                       - .285 * smoothstep(.2, 4., rim) + .13 * bankRay.y;
      // Multiple scattering softens the nearest fog without flattening
      // the illuminated edge on the other side of the opening.
      float radiance = mix(.50 + .125 * bankRay.y + .09 * (fold - .5) + .065 * (wisp - .5),
                           clamp(lighting, .15, 1.), smoothstep(.2, 5., t));
      float absorb = (1. - weight) * (1. - exp(-.69 * density * segment));
      weight += absorb;
      light += radiance * absorb;
      depth += t * absorb;
      if (weight > .992) break;
    }
    float norm = 1. / max(.001, weight);
    return vec4(light * norm, depth * norm / 96., .065, weight * approach.w);
  }

  // Penumbrae follow the actual platform positions, including the taller mobile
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
    vec4 front = vec4(0.);
    if (approach.w > 0.) front = crossing();
    gl_FragColor = front;
    // Only integrate both fields during the short, transparent tail.
    if (approach.w >= .999 || front.a > .99) return;
    // March only the inclined band below the causeway, in Atlas coordinates.
    // One unit of t is one unit of view depth, also when the camera orbits.
    // Keep the sky in place as the four destinations rise into view.
    vec3 origin = vec3(eye.x, eye.y / worldLift.x, eye.z);
    vec3 direction = vec3(ray.x, ray.y / worldLift.x, ray.z);
    vec3 slope = vec3(0.,1.,.52);
    float descent = -dot(direction, slope);
    float level = dot(origin, slope) - 2.80;
    if (descent <= .001) {
      return;
    }
    // Clip the interval against the actual bank footprint at grazing angles.
    // Otherwise most of the samples miss the volume during a wide orbit.
    vec2 inv = 1. / mix(vec2(.00001), direction.xz, greaterThan(abs(direction.xz), vec2(.00001)));
    vec2 a = (vec2(-21., -14.) - origin.xz) * inv;
    vec2 b = (vec2(25., 20.) - origin.xz) * inv;
    vec2 entry = min(a, b), exitAt = max(a, b);
    float first = max(max(1., (level - 10.) / descent), max(entry.x, entry.y));
    float last = min(min(96., (level + 5.) / descent), min(exitAt.x, exitAt.y));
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
      float boundary = (1. - smoothstep(3., 14., -p.z)) * (1. - smoothstep(16., 20., p.z));
      boundary *= 1. - smoothstep(9., 23., abs(p.x - 2.));
      // Deepen the cloud bed below the path. Add height on the flanks
      // while leaving the middle clear at the book and destination portals.
      float h = slopeHeight - flank * .91 - nearBook * (1.82 + flank * 2.25);
      float thickness = 3.12 + flank * 1.15;
      if (abs(h) > thickness || boundary <= .001) continue;

      // A broad rolling front, with faster eddies breaking off its edges.
      vec3 uv = (p + vec3(gust.x,0.,gust.y)) * vec3(.017,.022,.017);
      vec3 fold = uv.zxy * 3.26 + flow.zxy * 2.41;
      vec2 eddy = textureLod(vapor, fold, 0.).rb;
      float curl = eddy.r;
      vec3 q = uv + flow * .64 + (curl - .5) * .018;
      vec4 lobe = textureLod(vapor, q, 0.);
      float coarseShape = lobe.r * .63 + curl * .235;
      float profile = h / thickness;
      float edge = .62 * profile * profile;
      // Even the maximum detail and erosion, .135 * (1 + .45 * .46),
      // cannot push these samples into the non-zero density interval.
      if (coarseShape + .163 < .322 + edge) continue;
      float detail = billow(uv.yzx * 9.8 + flow.yzx * 7.88 + curl * .039);
      #ifdef EDGE_DETAIL
        float erosion = billow(uv * 24. + flow * 20. + detail * .093);
        detail += (erosion - .55) * .46;
      #endif
      float shape = coarseShape + detail * .135;
      float density = smoothstep(.322, .558, shape - edge);
      if (density < .004) continue;

      // Optical thickness along the same back-left light as the architecture.
      float blocker = mix(lobe.r, lobe.g, .62) * .72 + eddy.g * .28;
      float sun = clamp(.59 + profile * .48 + (shape - blocker) * 1.13
                        + (detail - .56) * .22 - .23 * lobe.a, 0., 1.);
      float extinction = density * boundary * .84;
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
    vec3 deck = vec3(light, (first + mean) / 96., spread / 12.);
    if (approach.w <= 0.) {
      gl_FragColor = vec4(deck, weight);
      return;
    }
    float behind = weight * (1. - approach.w) * (1. - front.a);
    float opacity = behind + front.a;
    gl_FragColor = vec4((front.rgb * front.a + deck * behind) / max(.0001, opacity), opacity);
  }
`;

// Sample at the fragment's real depth, including when rendering the focus pass.
export const cloudScatterGLSL = /* glsl */ `
  uniform sampler2D atlasVapor;
  uniform sampler2D atlasNextVapor;
  uniform float atlasBlend;
  uniform vec2 atlasPixel;
  uniform vec2 atlasOffset;
  uniform float atlasDay;
  vec4 cloudColumn() {
    vec2 uv = (gl_FragCoord.xy + atlasOffset) * atlasPixel;
    vec4 column = texture2D(atlasVapor, uv);
    if (atlasBlend > 0.) column = mix(column, texture2D(atlasNextVapor, uv), atlasBlend);
    return column;
  }
  vec3 scatterColumn(vec3 surface, float depth, vec4 column) {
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
  vec3 inCloud(vec3 surface, float depth) {
    return scatterColumn(surface, depth, cloudColumn());
  }
`;

export function createCloudVolume(
  field: ReturnType<typeof createCloudField>, daylight: { value: number }, compact: boolean, software: boolean,
) {
  const target = new T.WebGLRenderTarget(1, 1, { depthBuffer: false });
  target.texture.name = "Atlas cloud radiance and depth";
  // With a fixed camera, only the slow wind changes. Integrate one band of
  // the upcoming *full* density field per frame. Sample only complete fields
  // so no stripes, holes or partially updated depth reach the scene.
  const buffers = software ? [target] : [target, target.clone(), target.clone()];
  const bands = 3;
  let current = 0, next = 0, pending = 1, band = 0;
  const pose = new T.Matrix4();
  const lens = new T.Matrix4();
  const wind = new T.Vector2();
  let previousTime = -1, frameDuration = 1 / 60;
  let lastLift = NaN;
  function reset() {
    current = next = band = 0;
    pending = 1;
    previousTime = -1;
    lastLift = NaN;
  }
  const uniforms = {
    atlasVapor: { value: target.texture },
    atlasNextVapor: { value: target.texture },
    atlasBlend: { value: 0 },
    atlasPixel: { value: new T.Vector2() },
    atlasOffset: { value: new T.Vector2() },
    atlasDay: daylight,
    approach: { value: new T.Vector4(0, 0, 0, 0) },
  };
  const vapor = vaporTexture();
  const fullSamples = software ? 10 : compact ? 16 : 24;
  const inputs = {
    vapor: { value: vapor },
    approach: uniforms.approach,
    cloudAdvection: { value: field.uniforms.cloudAdvection.value },
    cloudGust: field.uniforms.cloudGust,
    bufferSize: { value: new T.Vector2() },
    cameraToWorld: { value: new T.Matrix4() },
    inverseProjection: { value: new T.Matrix4() },
    eye: { value: new T.Vector3() },
    worldLift: { value: new T.Vector2(1, 0) },
    islands: { value: DESTINATIONS.map(({ site, radii }) => new T.Vector4(...site, radii[0])) },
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
    reset,
    setApproach(x: number, distance: number, roll: number, passage: number) {
      inputs.approach.value.set(x, distance, roll, passage);
    },
    resize(width: number, height: number) {
      const [w, h] = cloudBufferSize(width, height, compact, software);
      reset();
      for (const buffer of buffers) buffer.setSize(w, h);
      inputs.bufferSize.value.set(w, h);
    },
    render(renderer: T.WebGLRenderer, camera: T.PerspectiveCamera, world: T.Group,
      viewport?: T.Vector2, moving = false, time = -1) {
      const { width, height } = viewport ?? renderer.domElement;
      uniforms.atlasPixel.value.set(1 / width, 1 / height);
      inputs.cameraToWorld.value = camera.matrixWorld;
      inputs.inverseProjection.value = camera.projectionMatrixInverse;
      inputs.eye.value = camera.position;
      inputs.worldLift.value.set(world.scale.y, world.position.y);
      inputs.samples.value = moving && !software ? (compact ? 13 : 17) : fullSamples;
      const dt = time - previousTime;
      const calm = !software && time > 0 && inputs.approach.value.w === 0 && field.uniforms.cloudGust.value.z < .001;
      const fixed = calm && lastLift === world.position.y;
      const reuse = fixed && previousTime >= 0 && dt > 0 && dt < .064 &&
        pose.equals(camera.matrixWorld) && lens.equals(camera.projectionMatrixInverse);
      const buffer = reuse ? buffers[pending] : target;
      const advection = field.uniforms.cloudAdvection.value;
      if (reuse) {
        frameDuration += (dt - frameDuration) * .2;
        if (band === 0) {
          // Predict the centre of the next interpolation interval using the
          // same constant wind as the sky. Freeze it until all strips finish.
          wind.copy(advection).multiplyScalar(1 + (bands * 2 - 1) * frameDuration / time);
        }
        inputs.cloudAdvection.value = wind;
        const x = Math.floor(band * buffer.width / bands);
        const end = Math.floor((band + 1) * buffer.width / bands);
        buffer.scissor.set(x, 0, end - x, buffer.height);
        buffer.scissorTest = true;
      } else {
        reset();
        pose.copy(camera.matrixWorld);
        lens.copy(camera.projectionMatrixInverse);
        buffer.scissorTest = false;
        inputs.cloudAdvection.value = advection;
      }
      lastLift = world.position.y;
      previousTime = calm ? time : -1;
      const previous = renderer.getRenderTarget();
      renderer.setRenderTarget(buffer);
      try {
        pass.render(renderer);
      } finally {
        renderer.setRenderTarget(previous);
      }
      if (reuse && ++band === bands) {
        current = next;
        next = pending;
        pending = (next + 1) % buffers.length;
        band = 0;
      }
      uniforms.atlasVapor.value = buffers[current].texture;
      uniforms.atlasNextVapor.value = buffers[next].texture;
      uniforms.atlasBlend.value = current === next ? 0 : band / bands;
    },
    dispose() {
      for (const buffer of buffers) buffer.dispose();
      vapor.dispose();
      material.dispose();
      pass.dispose();
    },
  };
}
