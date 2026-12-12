import * as T from "three";
import type { Point } from "./layout";
import { mesh, randomFor } from "./primitives";

type Summit = [x: number, z: number, height: number, xRadius: number, zRadius: number];

type Range = {
  position: Point;
  width: number;
  depth: number;
  distant: boolean;
  seed: number;
  summits: Summit[];
};

const ranges: Range[] = [
  {
    position: [-41, -11.5, -47], width: 43, depth: 23, distant: true, seed: 107,
    summits: [[-.56, .03, 14.5, .51, .76], [-.16, -.17, 22, .56, .82], [.21, .12, 16.3, .53, .78], [.59, -.1, 11.9, .43, .70]],
  },
  {
    position: [46, -12, -50], width: 44, depth: 25, distant: true, seed: 191,
    summits: [[-.63, -.14, 12, .43, .69], [-.27, .05, 17.1, .51, .71], [.18, -.11, 22, .58, .82], [.58, .12, 16, .50, .72]],
  },
  {
    position: [-26, -9, -24], width: 27, depth: 20, distant: false, seed: 231,
    summits: [[-.55, -.22, 10.6, .49, .64], [-.23, .12, 11.8, .56, .72], [.09, -.06, 15.9, .55, .82], [.51, .04, 8.6, .42, .65]],
  },
  {
    position: [31, -9, -24], width: 28, depth: 21, distant: false, seed: 339,
    summits: [[-.62, .07, 8.6, .42, .65], [-.11, -.07, 17.2, .56, .83], [.26, .21, 11.2, .49, .71], [.60, -.18, 13.1, .44, .73]],
  },
];

function grain(x: number, z: number, seed: number) {
  let hash = Math.imul(x ^ seed, 0x1b873593) ^ Math.imul(z, 0x85ebca77);
  hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d);
  return ((hash ^ (hash >>> 15)) >>> 0) / 4294967296;
}

function noise(x: number, z: number, seed: number) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = T.MathUtils.smoothstep(x - ix, 0, 1);
  const fz = T.MathUtils.smoothstep(z - iz, 0, 1);
  const a = T.MathUtils.lerp(grain(ix, iz, seed), grain(ix + 1, iz, seed), fx);
  const b = T.MathUtils.lerp(grain(ix, iz + 1, seed), grain(ix + 1, iz + 1, seed), fx);
  return T.MathUtils.lerp(a, b, fz);
}

function rangeGeometry(range: Range, compact: boolean) {
  const { width, depth, distant, seed, summits } = range;
  const columns = compact ? (distant ? 42 : 64) : distant ? 66 : 104;
  const rows = compact ? (distant ? 23 : 34) : distant ? 36 : 56;
  const random = randomFor(seed);
  const profiles = summits.map(([x, z, height, rx, rz]) => ({
    x, z, height, rx, rz, phase: random() * Math.PI * 2,
    skew: (random() - .5) * 1.12,
  }));
  const geometry = new T.PlaneGeometry(width, depth, columns, rows).rotateX(-Math.PI / 2);
  const points = geometry.attributes.position;
  const uv = geometry.attributes.uv;

  for (let i = 0; i < points.count; i++) {
    const vx = points.getX(i);
    const vz = points.getZ(i);
    const x = vx * 2 / width;
    const z = vz * 2 / depth;
    const exit = T.MathUtils.smoothstep(Math.min(1 - Math.abs(x), 1 - Math.abs(z)), 0, .19);
    const coarse = noise(vx * .19, vz * .17, seed);
    const fractured = noise(vx * .67 + coarse, vz * .61, seed + 17);
    const warpX = (coarse - .5) * .11;
    const warpZ = (noise(vx * .22, vz * .23, seed + 49) - .5) * .14;
    let elevation = 0;

    for (const peak of profiles) {
      const dz = (z + warpZ - peak.z) / peak.rz;
      const dx = (x + warpX - peak.x) / peak.rx + dz * peak.skew;
      const angle = Math.atan2(dz, dx);
      const radius = .76 * Math.hypot(dx, dz) + .24 * (Math.abs(dx) + .65 * Math.abs(dz));
      // Long ribs follow each crest. Irregular gullies split the ribs on the steep faces.
      const folds = .21 * Math.cos(4 * angle + peak.phase - 1.2 * radius) +
        .09 * Math.sin(7 * angle + 2.7 * radius) + .05 * Math.cos(11 * angle + 2 * peak.phase);
      const slope = 1 - radius / (1 + folds + (coarse - .5) * .27);
      if (slope <= 0) continue;
      const face = .5 + .5 * Math.cos(angle + peak.phase);
      const relief = peak.height * Math.pow(slope, .68 + face * .80);
      const saddle = Math.max(1.45 - Math.abs(elevation - relief), 0) / 1.45;
      elevation = Math.max(elevation, relief) + saddle * saddle * .38;
    }

    const exposed = T.MathUtils.smoothstep(elevation, 1.2, 6);
    const drainage = noise(vx * .53 + vz * .21 + coarse * 1.7, vz * .19, seed + 73);
    const gullies = T.MathUtils.smoothstep(drainage, .56, .95) * (distant ? .90 : 2.1);
    const bedding = elevation * 1.34 + vx * .45 - vz * .29 + coarse * 1.6;
    const strata = T.MathUtils.smoothstep(fractured, .20, .76) * Math.sin(bedding) * (distant ? .21 : .55);
    const scree = (noise(vx * 1.21, vz * 1.09, seed + 34) - .5) * (distant ? .49 : .66);
    const erosion = (coarse - .5) * 2 + (fractured - .5) * 1.36 + strata + scree - gullies;
    const y = (elevation + erosion * exposed) * exit - 1.8 * (1 - exit);
    points.setY(i, y);
    uv.setXY(i, .073 * vx + .028 * vz + seed * .03, .074 * y - .061 * vz + .012 * vx);
  }

  geometry.computeVertexNormals();
  const normals = geometry.attributes.normal;
  const colors = new Float32Array(points.count * 4);
  const shadeSlate = new T.Color(distant ? 0x475e65 : 0x37474d);
  const sunlitSlate = new T.Color(distant ? 0x939e9f : 0x9a9b8c);
  const lichen = new T.Color(distant ? 0x68817c : 0x667158);
  const quartz = new T.Color(distant ? 0xa7b7b5 : 0xb9b29e);
  const shade = new T.Color();
  for (let i = 0; i < points.count; i++) {
    const x = points.getX(i);
    const y = points.getY(i);
    const z = points.getZ(i);
    const mineral = noise(x * .34 + y * .44, z * .37 - y * .2, seed + 21);
    const strata = (.5 + .5 * Math.sin(y * 2.14 + x * .47 - z * .31 + 2.9 * mineral)) ** 4;
    const incident = -.53 * normals.getX(i) + .70 * normals.getY(i) + .48 * normals.getZ(i);
    const sun = T.MathUtils.smoothstep(incident, -.12, .96);
    const moss = T.MathUtils.smoothstep(normals.getY(i), .42, .91) *
      T.MathUtils.smoothstep(mineral, .49, .85) * (1 - T.MathUtils.smoothstep(y, 8, 13));
    shade.copy(shadeSlate).lerp(sunlitSlate, .14 + sun * .76).lerp(lichen, moss * .47);
    shade.lerp(quartz, sun * strata * T.MathUtils.smoothstep(y, 4, 15) * .36);
    shade.multiplyScalar(.78 + mineral * .31 + .13 * T.MathUtils.smoothstep(y, 4, 15));
    shade.toArray(colors, i * 4);
    // Let the lowest slopes dissolve into the valley rather than ending as a flat mesh edge.
    colors[i * 4 + 3] = T.MathUtils.smoothstep(y, .8, distant ? 5.7 : 4.5);
  }
  geometry.setAttribute("color", new T.BufferAttribute(colors, 4));
  return geometry;
}

function stoneMaterial(daylight: { value: number }, map: T.Texture, patch: T.Vector4) {
  // The terrain faces carry their own diffuse lighting. Sample a fully opaque
  // cliff patch from the photographic ridge artwork for the mineral detail.
  const stone = new T.MeshBasicMaterial({ map, vertexColors: true, transparent: true, alphaTest: .015, toneMapped: false });
  stone.onBeforeCompile = (shader) => {
    shader.uniforms.atlasMountainDaylight = daylight;
    shader.uniforms.atlasMountainPatch = { value: patch };
    shader.fragmentShader = `
      uniform float atlasMountainDaylight;
      uniform vec4 atlasMountainPatch;
      ${shader.fragmentShader}
    `.replace("#include <color_fragment>", `
      #include <color_fragment>
      diffuseColor.rgb *= mix(vec3(.43, .63, .75), vec3(1.08, 1.04, .99), atlasMountainDaylight);
    `).replace("#include <map_fragment>", `
      #ifdef USE_MAP
        vec2 slope = 1. - abs(2. * fract(vMapUv * .5) - 1.);
        vec3 stone = texture2D(map, atlasMountainPatch.xy + atlasMountainPatch.zw * slope).rgb;
        float mineral = dot(stone, vec3(.2126, .7152, .0722));
        float exposure = pow(clamp(mineral * 6.5, 0., 1.), .72);
        diffuseColor.rgb *= mix(.32, 1.31, exposure);
      #endif
    `).replace("#include <fog_fragment>", T.ShaderChunk.fog_fragment.replaceAll("vFogDepth", "(vFogDepth * .84)"));
  };
  return stone;
}

export function addMountainRanges(
  near: T.Object3D,
  distant: T.Object3D,
  compact: boolean,
  daylight = { value: 0 },
  redraw: () => void = () => {},
) {
  const rock = new T.TextureLoader().load("/atlas/arrival-ridges.webp", redraw);
  rock.colorSpace = T.SRGBColorSpace;
  rock.anisotropy = compact ? 2 : 4;
  const leftMaterial = stoneMaterial(daylight, rock, new T.Vector4(.021, .024, .232, .274));
  const rightMaterial = stoneMaterial(daylight, rock, new T.Vector4(.734, .024, .252, .282));
  const slopes = ranges.map((range) => {
    const mountain = mesh(range.distant ? distant : near, rangeGeometry(range, compact),
      range.position[0] < 0 ? leftMaterial : rightMaterial, range.position);
    mountain.name = range.distant ? "Distant mountain range" : "Slate mountain range";
    // Mountains contribute depth bounds before the see-through cloud banks.
    mountain.renderOrder = -4;
    return { mountain, range, delay: range.position[0] < 0 ? 0 : .16 };
  });

  return function raiseMountainRanges(far: number, close: number) {
    for (const { mountain, range, delay } of slopes) {
      const rise = T.MathUtils.smootherstep(range.distant ? far : close, delay, 1);
      mountain.visible = rise > 0;
      mountain.position.y = range.position[1] - (range.distant ? 7.2 : 8.4) * (1 - rise);
      mountain.scale.y = .87 + rise * .13;
    }
  };
}
