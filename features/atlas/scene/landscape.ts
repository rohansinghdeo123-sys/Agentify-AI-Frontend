import * as T from "three";
import { cloudFlowGLSL, type createCloudField } from "./cloudField";
import { mesh } from "./primitives";

type Weather = {
  time: { value: number };
  daylight: { value: number };
  wind: { value: T.Vector2 };
};
type CloudUniforms = ReturnType<typeof createCloudField>["uniforms"];

const cloudShadow = /* glsl */ `
  ${cloudFlowGLSL}
  float weatherShadow(vec2 point) {
    vec3 density = atlasWeather(point * .024, 1.);
    return smoothstep(.29, .67, density.r * .72 + density.b * .28);
  }
`;

// Side ranges sit far behind the Atlas. Their lower slopes sink into the same
// moving haze as the foreground, leaving the center open for the four sites.
const ranges = [
  { x: -33, y: -13.6, z: -43, width: 47, depth: 19, height: 17.2, seed: 1.7 },
  { x: 41, y: -14.7, z: -55, width: 57, depth: 23, height: 18.6, seed: 3.2 },
];

function ridges(compact: boolean) {
  const columns = compact ? 28 : 48;
  const rows = compact ? 12 : 20;
  const positions: number[] = [], indices: number[] = [];
  for (const { x, y, z, width, depth, height, seed } of ranges) {
    const start = positions.length / 3;
    for (let row = 0; row <= rows; row++) {
      const across = row / rows * 2 - 1;
      for (let column = 0; column <= columns; column++) {
        const along = column / columns * 2 - 1;
        const crease = .18 * Math.sin(along * 9 + seed) + .09 * Math.sin(along * 17 - seed) + .035 * Math.sin(along * 28.6);
        const spurs = .46 + .24 * Math.sin(along * 8 + seed) + .15 * Math.cos(along * 17.2 - seed)
          + .07 * Math.sin(along * 33.5) + .05 * Math.cos(along * 49.1 + seed);
        const profile = Math.max(1 - Math.abs(across - crease), 0) ** 1.46;
        const edges = 1 - T.MathUtils.smoothstep(Math.abs(along), .65, 1);
        const folds = .38 + .32 * Math.sin(along * 21 + across * 5 + seed) + .19 * Math.sin(along * 43 - across * 11);
        const relief = height * (spurs * profile + .14 * folds * Math.max(1 - Math.abs(across), 0)) * edges;
        positions.push(x + along * width * .5, y + relief, z + across * depth * .5);
        if (row && column) {
          const i = start + row * (columns + 1) + column;
          indices.push(i, i - columns - 2, i - 1, i, i - columns - 1, i - columns - 2);
        }
      }
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function addDistantBirds(parent: T.Object3D, weather: Weather, reveal: { value: number }) {
  const positions: number[] = [], birds: number[] = [];
  const wing = [
    [0, 0, -.13], [.24, .05, -.13], [.69, 0, -.02],
    [0, 0, -.13], [.69, 0, -.02], [.36, .00, .07],
    [0, 0, -.13], [.36, .00, .07], [.05, 0, .11],
    [.05, 0, .11], [.02, 0, .23], [.0, 0, -.13],
  ];
  for (let bird = 0; bird < 4; bird++) {
    for (const side of [-1, 1]) {
      for (const [x, y, z] of wing) {
        positions.push(x * side, y, z);
        birds.push(bird);
      }
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("bird", new T.Float32BufferAttribute(birds, 1));
  const birdsInFlight = mesh(parent, geometry, new T.ShaderMaterial({
    uniforms: { ...weather, reveal },
    vertexShader: /* glsl */ `
      uniform float time;
      uniform vec2 wind;
      uniform float reveal;
      attribute float bird;
      varying float visibility;
      void main() {
        float duration = 35. + bird * 1.7;
        float age = mod(time + 13. - bird * 1.6, duration) / duration;
        visibility = smoothstep(.09, .20, age) * (1. - smoothstep(.48, .61, age)) * reveal;
        vec3 pos = position * (.64 + .08 * sin(bird * 2.));
        float flap = sin(time * 5.5 + bird * 2.1);
        pos.y += abs(pos.x) * (.60 * flap + .21 * sin(time * 1.33 + bird));
        pos.x += -35. + 79. * age + bird * 1.18 + wind.x * (.44 * sin(.72 * time));
        pos.y += 10.5 + .19 * bird + .96 * sin(age * 6.2 + bird * .31);
        pos.z += -34. - .66 * bird + wind.y * 3. * age;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float daylight;
      varying float visibility;
      void main() {
        if (visibility < .01) discard;
        vec3 tint = mix(vec3(.50, .68, .69), vec3(.17, .31, .34), daylight);
        gl_FragColor = sRGBTransferEOTF(vec4(tint, .45 * visibility));
        #include <colorspace_fragment>
      }
    `,
    side: T.DoubleSide,
    transparent: true,
    depthWrite: false,
    forceSinglePass: true,
  }));
  birdsInFlight.name = "Distant birds";
  birdsInFlight.frustumCulled = false;
  return birdsInFlight;
}

export function landscape(parent: T.Object3D, compact: boolean, weather: Weather, clouds: CloudUniforms) {
  const reveal = { value: 1 };
  const horizon = mesh(parent, ridges(compact), new T.ShaderMaterial({
    uniforms: { ...weather, ...clouds, reveal },
    vertexShader: /* glsl */ `
      varying vec3 ridgePoint;
      varying vec3 ridgeNormal;
      varying float elevation;
      void main() {
        vec4 point = modelMatrix * vec4(position, 1.);
        ridgePoint = point.xyz;
        ridgeNormal = normalize(mat3(modelMatrix) * normal);
        elevation = position.y;
        gl_Position = projectionMatrix * viewMatrix * point;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float daylight;
      uniform float reveal;
      varying vec3 ridgePoint;
      varying vec3 ridgeNormal;
      varying float elevation;
      ${cloudShadow}
      void main() {
        vec3 towardSun = normalize(vec3(-.63, .47, .57));
        float shadow = weatherShadow(ridgePoint.xz);
        float light = .5 + .5 * dot(normalize(ridgeNormal), towardSun);
        light *= 1. - .19 * shadow;
        vec3 shale = mix(vec3(.21, .33, .36), vec3(.30, .43, .44), daylight);
        vec3 mist = mix(vec3(.40, .57, .59), vec3(.67, .76, .73), daylight);
        float band = smoothstep(-11.0, .2, elevation - 1.6 * shadow);
        vec3 tint = mix(shale, mist, .15 + .49 * light + .27 * (1. - band));
        float alpha = band * reveal * mix(.43, .36, daylight) * (.84 - .48 * shadow);
        gl_FragColor = sRGBTransferEOTF(vec4(tint, alpha));
        #include <colorspace_fragment>
      }
    `,
    side: T.DoubleSide,
    depthWrite: false,
    transparent: true,
    forceSinglePass: true,
  }));
  horizon.name = "Mist-veiled mountain horizons";
  horizon.renderOrder = -4;
  const birds = compact ? null : addDistantBirds(parent, weather, reveal);
  // Only touch GPU uniforms when the shared world clock or its reveal changes.
  function setWorldReveal(progress: number) {
    reveal.value = progress;
    horizon.visible = progress > 0;
    horizon.position.y = -4.2 * (1 - progress);
    if (birds) birds.visible = progress > 0;
  }

  const materials = new WeakSet<T.MeshStandardMaterial>();
  function applyCloudShadows(material: T.MeshStandardMaterial) {
    if (materials.has(material)) return;
    materials.add(material);
    const baseCompile = material.onBeforeCompile;
    const baseKey = material.customProgramCacheKey();
    material.customProgramCacheKey = () => `${baseKey}:atlas-cloud-shadows`;
    material.onBeforeCompile = (shader, renderer) => {
      baseCompile.call(material, shader, renderer);
      shader.uniforms.cloudFlow = clouds.cloudFlow;
      shader.uniforms.cloudAdvection = clouds.cloudAdvection;
      shader.vertexShader = shader.vertexShader.replace("#include <common>", `
        #include <common>
        varying vec2 atlasShadowPoint;
      `).replace("#include <project_vertex>", `
        #include <project_vertex>
        vec4 shadowPoint = vec4(transformed, 1.);
        #ifdef USE_INSTANCING
          shadowPoint = instanceMatrix * shadowPoint;
        #endif
        atlasShadowPoint = (modelMatrix * shadowPoint).xz;
      `);
      shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `
        #include <common>
        varying vec2 atlasShadowPoint;
        ${cloudShadow}
      `).replace("#include <lights_fragment_end>", `
        #include <lights_fragment_end>
        float shade = 1. - .16 * weatherShadow(atlasShadowPoint);
        reflectedLight.directDiffuse *= shade;
        reflectedLight.directSpecular *= shade;
      `);
    };
  }

  return { setWorldReveal, applyCloudShadows };
}
