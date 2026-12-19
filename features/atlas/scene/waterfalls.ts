import * as T from "three";
import { cloudScatterGLSL, type createCloudVolume } from "./cloudVolume";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Point } from "./layout";
import { mesh, randomFor } from "./primitives";

type Cascade = {
  lip: Point;
  width: number;
  drop: number;
  angle: number;
  tributary?: boolean;
};

const CASCADES: Cascade[] = [
  { lip: [-4.85, 3.98, 3.03], width: 1.18, drop: 3.88, angle: -.18 },
  { lip: [-3.90, 3.99, 3.24], width: .52, drop: 3.79, angle: .12, tributary: true },
  { lip: [6.6, 6.47, -1.34], width: .75, drop: 3, angle: .25 },
  { lip: [11.45, 6.49, -1.21], width: 1.18, drop: 4.23, angle: .26 },
  { lip: [10.55, 6.48, -1.03], width: .52, drop: 4.04, angle: -.12, tributary: true },
  { lip: [2.38, 9.24, -7.99], width: 1.34, drop: 3.04, angle: -.17 },
  { lip: [3.14, 9.28, -7.59], width: .46, drop: 2.94, angle: .02, tributary: true },
  { lip: [7.58, 1.29, 7.04], width: .55, drop: 2.3, angle: .15 },
];

const WATER_VERTEX = `
  uniform float time;
  attribute float streamSeed;
  attribute float streamLayer;
  varying vec2 vUv;
  varying float vSeed;
  varying float vLayer;
  varying vec3 vNormal;
  void main() {
    vUv = uv;
    vSeed = streamSeed;
    vLayer = streamLayer;
    vNormal = normalize(normalMatrix * normal);
    float loose = smoothstep(.09, .97, uv.y);
    float wave = sin(uv.y * 16. - time * 7.4 + streamSeed);
    vec3 displaced = position;
    displaced.x += (.036 * wave + .017 * sin(uv.y * 33. - time * 10.9 + uv.x * 2.)) * loose;
    displaced.z += .032 * sin(uv.y * 12. - time * 5.2 + streamSeed) * loose;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.);
  }
`;

const WATER_FRAGMENT = `
  ${cloudScatterGLSL}
  varying vec2 vUv;
  varying float vSeed;
  varying float vLayer;
  varying vec3 vNormal;
  uniform float time;
  uniform float daylight;

  float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * .1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }

  float noise(vec2 p) {
    vec2 i = floor(p), w = fract(p);
    w = w*w*(3. - 2.*w);
    return mix(mix(hash(i), hash(i + vec2(1., 0.)), w.x),
               mix(hash(i + vec2(0., 1.)), hash(i + 1.), w.x), w.y);
  }

  void main() {
    float depth = vUv.y;
    float current = sqrt(depth * .94 + .06) - time * (.43 + .15 * fract(vSeed));
    float lateral = vUv.x + .040 * sin(depth * 8.6 + vSeed) + .018 * sin(current * 13. + vSeed);
    float body = noise(vec2(lateral * 6. + vSeed, current * 3.7));
    float fold = noise(vec2(lateral * 14. + body * 1.4, current * 5.8 + vSeed * 2.));
    float threads = noise(vec2(lateral * 37. + body * 2.4, current * 11. - vSeed));
    float crest = 1. - smoothstep(.03, .21, depth);
    float plume = smoothstep(.59, 1., depth);
    float ripple = smoothstep(.50, .85, fold * .59 + threads * .41);
    float threadsLit = smoothstep(.58, .90, threads) * (.35 + .65 * fold);
    float impact = smoothstep(.72, .98, depth) * smoothstep(.41, .82, body);
    float foam = clamp(ripple * .52 + crest * (.29 + fold * .48) + plume * threads * .37 + .18 * impact, 0., 1.);
    float rim = pow(1. - abs(normalize(vNormal).z), 2.4);

    vec3 trough = mix(vec3(.10,.28,.32), vec3(.18,.36,.40), daylight);
    vec3 lit = mix(vec3(.48,.70,.77), vec3(.63,.79,.80), daylight);
    vec3 spume = mix(vec3(.77,.89,.93), vec3(.95,.97,.93), daylight);
    vec3 water = mix(trough, lit, clamp(.16 + body * .43 + fold * .21 + rim * .33, 0., 1.));
    vec3 color = mix(water, spume, foam + .15 * (1. - foam) * threadsLit);
    color += vec3(.16, .24, .19) * (rim * .21 + crest * .18) * threadsLit;

    float margin = mix(.007, .12, plume) + (body - .5) * .11;
    float edge = smoothstep(margin, margin + .23, min(vUv.x, 1. - vUv.x));
    float tail = 1. - smoothstep(.70 + fold * .22, 1., depth);
    float alpha = edge * tail * (.24 + .40 * body + .27 * foam) * mix(.89, .63, vLayer);
    gl_FragColor = sRGBTransferEOTF(vec4(color, alpha));
    gl_FragColor.rgb = inCloud(gl_FragColor.rgb, 1. / gl_FragCoord.w);
    #include <colorspace_fragment>
  }
`;

const runoffReach = .71;

function waterfall(parent: T.Object3D, cascade: Cascade, material: T.Material, index: number, compact: boolean) {
  const { lip, width, drop, angle, tributary } = cascade;
  // Convex secondary streams give the wide falls depth. Narrow tributaries
  // retain one surface on compact devices where the layers overlap in projection.
  const channels = compact && tributary ? [[0, 1, 0]] : [[0, 1, 0], [-.20, .48, .19], [.18, .43, .23]];
  const layers = channels.map(([offset, size, lead], layer) => {
    const columns = layer === 0 ? 12 : 6;
    const geometry = new T.PlaneGeometry(width, drop, columns, compact ? 22 : 30);
    const positions = geometry.getAttribute("position");
    const uv = geometry.getAttribute("uv");
    const seed = 2.27 * (index + 1) + layer * 1.69;
    for (let i = 0; i < positions.count; i++) {
      const u = uv.getX(i);
      const t = 1 - uv.getY(i);
      const bend = T.MathUtils.smoothstep(t, 0, .21);
      const spread = .91 + (tributary ? .12 : .18) * t + .46 * t ** 4;
      const sway = .095 * (Math.sin(t * 7.8 + seed) - Math.sin(seed) * (1 - bend));
      const x = ((u - .5) * spread * size + offset + sway * bend) * width;
      const bulge = Math.sin(u * Math.PI) * (.15 + .064 * Math.sin(t * 10.1 + seed));
      const landing = T.MathUtils.smoothstep(t, .67, 1) ** 2;
      const z = -.27 + bend * (.51 + lead + bulge) + (runoffReach - .24) * landing;
      const y = .052 - (drop + .052) * t ** 1.16;
      positions.setXYZ(i, x, y, z);
      uv.setY(i, t);
    }
    geometry.computeVertexNormals();
    geometry.setAttribute("streamSeed", new T.BufferAttribute(new Float32Array(positions.count).fill(seed), 1));
    geometry.setAttribute("streamLayer", new T.BufferAttribute(new Float32Array(positions.count).fill(layer / 2), 1));
    return geometry;
  });
  const geometry = mergeGeometries(layers);
  layers.forEach((layer) => layer.dispose());
  const stream = mesh(parent, geometry, material, lip);
  stream.rotation.y = angle;
}

function spray(parent: T.Object3D, compact: boolean, waterTime: { value: number }, daylight: { value: number }, wind: { value: T.Vector2 }) {
  const random = randomFor(613);
  const positions: number[] = [], scattering: number[] = [], axes: number[] = [], phases: number[] = [];
  for (const { lip, width, drop, angle, tributary } of CASCADES) {
    const count = tributary ? 18 : compact ? 41 : 62;
    for (let i = 0; i < count; i++) {
      const atBase = i % 3 !== 0;
      const reach = atBase ? runoffReach + .14 : .23;
      positions.push(lip[0] + Math.sin(angle) * reach, lip[1] - (atBase ? drop - .10 : .34),
        lip[2] + Math.cos(angle) * reach);
      scattering.push(width * (random() - .5) * (atBase ? 2.35 : 1.12), random(), Number(atBase));
      axes.push(Math.cos(angle), Math.sin(angle));
      phases.push(random());
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("scattering", new T.Float32BufferAttribute(scattering, 3));
  geometry.setAttribute("cascadeAxis", new T.Float32BufferAttribute(axes, 2));
  geometry.setAttribute("phase", new T.Float32BufferAttribute(phases, 1));
  const height = { value: 1 };
  const material = new T.ShaderMaterial({
    uniforms: { time: waterTime, daylight, height, wind },
    vertexShader: `
      uniform float time;
      uniform float height;
      uniform vec2 wind;
      attribute vec3 scattering;
      attribute vec2 cascadeAxis;
      attribute float phase;
      varying float opacity;
      void main() {
        float base = scattering.z;
        float age = fract(phase + time * mix(1.46, .58 + scattering.y * .49, base));
        vec3 point = position;
        vec2 across = vec2(cascadeAxis.x, -cascadeAxis.y);
        vec2 outward = cascadeAxis.yx;
        point.xz += across * scattering.x * (.42 + age * .9);
        point.y += mix(-age * age * .93, sin(age * 3.14159) * (.26 + scattering.y * .49), base);
        point.xz += outward * age * (.09 + scattering.y * mix(.39, .92, base));
        point.xz += wind * age * age * mix(.18, 1.11, base);
        vec4 view = modelViewMatrix * vec4(point, 1.);
        gl_Position = projectionMatrix * view;
        float radius = (.017 + scattering.y * .036) * (1. + base * age * .94);
        gl_PointSize = clamp(radius * height * projectionMatrix[1][1] / max(1., -view.z), 1., 9.);
        opacity = smoothstep(0., .13, age) * (1. - smoothstep(.24, 1., age)) * mix(.72, .50, base);
      }
    `,
    fragmentShader: `
      uniform float daylight;
      varying float opacity;
      void main() {
        float distanceToCenter = length(gl_PointCoord - vec2(.5));
        float alpha = (1. - smoothstep(.04, .49, distanceToCenter)) * opacity;
        vec3 color = mix(vec3(.46,.70,.77), vec3(.80,.90,.89), daylight);
        gl_FragColor = sRGBTransferEOTF(vec4(color, alpha));
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
  });
  const droplets = new T.Points(geometry, material);
  const viewport = new T.Vector4();
  droplets.onBeforeRender = (renderer) => {
    height.value = renderer.getCurrentViewport(viewport).w * .5;
  };
  parent.add(droplets);
}

export function waterfalls(parent: T.Object3D, compact: boolean, daylight: { value: number },
  wind: { value: T.Vector2 }, volume: ReturnType<typeof createCloudVolume>["uniforms"]) {
  const waterTime = { value: 0 };
  const water = new T.ShaderMaterial({
    vertexShader: WATER_VERTEX,
    fragmentShader: WATER_FRAGMENT,
    uniforms: { time: waterTime, daylight, ...volume },
    side: T.DoubleSide,
    transparent: true,
    depthWrite: false,
    forceSinglePass: true,
  });
  CASCADES.forEach((cascade, index) => waterfall(parent, cascade, water, index, compact));
  spray(parent, compact, waterTime, daylight, wind);
  return {
    waterTime,
    waterfallBases: CASCADES.filter((cascade) => !cascade.tributary).map(({ lip, width, drop, angle }) => ({
      point: [lip[0] + Math.sin(angle) * runoffReach, lip[1] - drop + .12, lip[2] + Math.cos(angle) * runoffReach] as Point,
      width: width * 1.10,
    })),
  };
}
