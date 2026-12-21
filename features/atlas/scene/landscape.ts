import * as T from "three";
import { cloudFlowGLSL, type createCloudField } from "./cloudField";
import { mesh } from "./primitives";
import { cloudScatterGLSL, type createCloudVolume } from "./cloudVolume";

type Weather = {
  time: { value: number };
  daylight: { value: number };
  wind: { value: T.Vector2 };
};
type CloudUniforms = ReturnType<typeof createCloudField>["uniforms"];

// The four portal lamps have short, non-overlapping ranges. Three computes
// visibility during attenuation, before the metal / glass BRDF is evaluated.
const localLighting = T.ShaderChunk.lights_fragment_begin
  .replace("getDirectionalLightInfo( directionalLight, directLight );", `
    getDirectionalLightInfo( directionalLight, directLight );
    directLight.visible = dot(geometryNormal, directLight.direction) > 0.;
  `)
  .replace("getPointLightInfo( pointLight, geometryPosition, directLight );", `
    {
      vec3 delta = pointLight.position - geometryPosition;
      directLight.visible = dot(delta, geometryNormal) > 0. &&
        (pointLight.distance == 0. || dot(delta, delta) < pointLight.distance * pointLight.distance);
      if (directLight.visible) getPointLightInfo( pointLight, geometryPosition, directLight );
    }
  `)
  .replaceAll("RE_Direct( directLight,", "if (directLight.visible) RE_Direct( directLight,");

// Keep PCF's per-pixel kernel in screen coordinates across different strips.
const shadowMap = T.ShaderChunk.shadowmap_pars_fragment.replaceAll(
  "interleavedGradientNoise( gl_FragCoord.xy )", "interleavedGradientNoise( gl_FragCoord.xy + atlasOffset )",
);

const cloudShadow = /* glsl */ `
  ${cloudFlowGLSL}
  float weatherShadow(vec2 point) {
    vec3 density = atlasWeather(point * .023, .85);
    return smoothstep(.29, .67, density.r * .72 + density.b * .28);
  }
`;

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

export function landscape(parent: T.Object3D, compact: boolean, weather: Weather, clouds: CloudUniforms,
  volume: ReturnType<typeof createCloudVolume>["uniforms"]) {
  const reveal = { value: 1 };
  const birds = compact ? null : addDistantBirds(parent, weather, reveal);
  // Only touch GPU uniforms when the shared world clock or its reveal changes.
  function setWorldReveal(progress: number) {
    reveal.value = progress;
    if (birds) birds.visible = progress > 0;
  }

  const materials = new WeakSet<T.MeshStandardMaterial>();
  function applyWeather(material: T.MeshStandardMaterial) {
    if (materials.has(material)) return;
    materials.add(material);
    const baseCompile = material.onBeforeCompile;
    const baseKey = material.customProgramCacheKey();
    material.customProgramCacheKey = () => `${baseKey}:atlas-weather`;
    material.onBeforeCompile = (shader, renderer) => {
      baseCompile.call(material, shader, renderer);
      Object.assign(shader.uniforms, volume);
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
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <shadowmap_pars_fragment>", shadowMap)
        .replace("#include <lights_fragment_begin>", localLighting)
        .replace("#include <common>", `
        #include <common>
        varying vec2 atlasShadowPoint;
        ${cloudShadow}
        ${cloudScatterGLSL}
      `).replace("#include <lights_fragment_end>", `
        #include <lights_fragment_end>
        float shade = 1. - .28 * weatherShadow(atlasShadowPoint);
        reflectedLight.directDiffuse *= shade;
        reflectedLight.directSpecular *= shade;
      `).replace("#include <colorspace_fragment>", `
        gl_FragColor.rgb = inCloud(gl_FragColor.rgb, 1. / gl_FragCoord.w);
        #include <colorspace_fragment>
      `);
    };
  }

  return { setWorldReveal, applyWeather };
}
