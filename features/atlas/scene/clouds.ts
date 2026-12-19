import * as T from "three";
import { DESTINATIONS, type Point } from "./layout";
import { cloudFlowGLSL, createCloudField } from "./cloudField";
import { createCloudSky } from "./cloudSky";

// The horizon and broad veil use the same exposure. Use a separate cutout
// for the cloud tops that pass in front of the islands and the lens.
const slices = {
  left: [.001, .30, .35, .52],
  right: [.65, .37, .34, .56],
  valley: [.29, .19, .40, .43],
  rim: [.30, .53, .36, .46],
  crown: [.67, .54, .329, .37],
} as const;
type Slice = keyof typeof slices;
type Bank = [slice: Slice, point: Point, width: number, height: number, opacity: number];

const WIDE_BANKS: Bank[] = [
  ["left", [-17.5, -.7, 3.7], 25, 10.2, .73],
  ["right", [19, 1.4, 3.3], 22, 9.5, .78],
  ["crown", [-11, -1.5, 12.3], 15.5, 5.7, .68],
  ["rim", [-23, -8.9, 13], 20, 7.8, .45],
  ["left", [21, -8.4, 15], 20, 6.6, .50],
];

const PORTRAIT_BANKS: Bank[] = [
  ["valley", [-11.5, -4.9, 1.8], 15, 6.7, .47],
  ["rim", [11, -4.7, 3.4], 15, 6.3, .53],
  ["left", [-7.4, -7.2, 10.2], 18, 7.6, .57],
  ["crown", [5.8, -.42, 13.1], 15.2, 3.15, .58],
];

export function clouds(group: T.Object3D, compact: boolean, redraw: () => void, wind: { value: T.Vector2 }) {
  const sprites: { material: T.SpriteMaterial; opacity: number; billow: boolean }[] = [];
  const field = createCloudField(wind);
  const cloudDaylight = { value: 0 };
  const point = new T.Vector3();
  let lastTime = -1;
  let loaded = false;
  let complete!: () => void;
  const photoReady = new Promise<void>((resolve) => { complete = resolve; });
  const map = new T.TextureLoader().load("/atlas/arrival-cloudscape.webp", () => {
    loaded = true;
    sky.mesh.visible = true;
    for (const { material, billow } of sprites) if (!billow) material.visible = true;
    complete();
    redraw();
  }, undefined, complete);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = compact ? 1 : 4;
  const puff = new T.TextureLoader();
  const banks = ["ridge", "crown"].map((name) => {
    let ready!: () => void;
    const loaded = new Promise<void>((resolve) => { ready = resolve; });
    const shape = puff.load(`/atlas/cloud-${name}.webp`, () => {
      for (const { material } of sprites) if (material.map === shape) material.visible = true;
      ready();
      redraw();
    }, undefined, ready);
    shape.colorSpace = T.SRGBColorSpace;
    return { shape, loaded };
  });
  const textures = Promise.all([photoReady, ...banks.map(({ loaded }) => loaded)]);
  const sky = createCloudSky(map, field, compact);
  group.add(sky.mesh);

  const wide = new T.Group();
  const portrait = new T.Group();
  const wake = new T.Group();
  wake.name = "Photographic vapor around the rising book";
  portrait.visible = false;
  wake.visible = false;
  group.add(wide, portrait, wake);

  const passage = new T.Vector3();
  let passageStrength = 0;
  let dirty = true;
  let daylight = false;

  function light(material: T.SpriteMaterial, opacity: number) {
    material.color.setHex(daylight ? 0xffffff : 0x85add5);
    material.opacity = opacity * (daylight ? 1 : 1.06);
  }

  function place([slice, point, width, height, opacity]: Bank, parent: T.Object3D, shape?: T.Texture) {
    const material = new T.SpriteMaterial({
      map: shape ?? map, depthWrite: false, transparent: true, visible: shape ? !!shape.image : loaded,
      alphaTest: .012, fog: false, toneMapped: false,
    });
    const crop = { value: shape ? new T.Vector4(0,0,1,1) : new T.Vector4(...slices[slice]) };
    const origin = { value: new T.Vector2(point[0] * .037, point[2] * .037 + point[1] * .02) };
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, field.uniforms);
      shader.uniforms.cloudCrop = crop;
      shader.uniforms.cloudOrigin = origin;
      shader.uniforms.cloudDaylight = cloudDaylight;
      shader.fragmentShader = `uniform vec4 cloudCrop;\nuniform vec2 cloudOrigin;\nuniform float cloudDaylight;\n${cloudFlowGLSL}\n` + shader.fragmentShader.replace(
        "#include <map_fragment>",
        `
          #ifdef USE_MAP
            vec2 p = vMapUv;
            vec2 border = min(p, 1. - p);
            vec2 radius = (p - .5) * vec2(1.1, .94);
            float feather = smoothstep(.0, .21, min(border.x, border.y))
              * (1. - smoothstep(.0841, .3481, dot(radius, radius)));
            if (cloudCrop.z < 1. && feather * diffuseColor.a < .012) discard;
            vec3 weather = atlasWeather(cloudOrigin + p * vec2(.54, .32), 1.);
            vec2 sampleUv = cloudCrop.xy + (p + (weather.rg - .5) * .054) * cloudCrop.zw;
            vec4 sampleCloud = texture2D(map, sampleUv);
            vec3 photo = sampleCloud.rgb;
            float density = dot(photo, vec3(.2126, .7152, .0722));
            float vapor = smoothstep(.025, .54, density + (weather.b - .52) * .22);
            // Convert through optical depth so the inner bank remains dense
            // as its silver edges thin and merge into the surrounding air.
            float opacity = 1. - exp2(-2.06 * feather * vapor);
            float silver = (1. - feather) * vapor * (.48 + weather.g * .52);
            vec3 scattered = mix(vec3(.24,.39,.45), vec3(.60,.68,.65), cloudDaylight);
            if (cloudCrop.z == 1.) {
              float shading = smoothstep(.17, .96, density * .74 + .26 * weather.b);
              vec3 tint = mix(vec3(.17,.28,.43),vec3(.96,.98,1.), shading);
              diffuseColor *= vec4(tint, sampleCloud.a * smoothstep(0., .09, min(border.x,border.y)));
            } else {
              diffuseColor *= vec4(mix(photo * (.78 + .32 * weather.b), scattered, silver * .38), opacity);
            }
          #endif
        `,
      );
    };
    light(material, opacity);
    sprites.push({ material, opacity, billow: !!shape });
    const sprite = new T.Sprite(material);
    sprite.position.set(...point);
    sprite.scale.set(width, height, 1);
    parent.add(sprite);
    return sprite;
  }

  const drifting = [
    ...WIDE_BANKS.map((bank, i) => place(bank, wide, i < 3 ? banks[i % 2].shape : undefined)),
    ...PORTRAIT_BANKS.map((bank, i) => place(bank, portrait, banks[i % 2].shape)),
  ].map((sprite, index) => ({ sprite, center: sprite.position.clone(), phase: index * 1.71 }));

  const wakeBanks = ([-1, 1] as const).map((side) => ({
    side,
    sprite: place([side < 0 ? "rim" : "left", [0, 0, 0], 13, 5.9, .84], wake, banks[side < 0 ? 1 : 0].shape),
  }));
  const sprays: { sprite: T.Sprite; x: number; y: number; width: number }[] = [];
  const islandBanks: { sprite: T.Sprite; center: T.Vector3; side: number; phase: number }[] = [];

  function updateLighting() {
    for (const { material, opacity } of sprites) light(material, opacity);
  }

  return {
    field,
    cloudMap: map,
    sky,
    textures,
    setCloudDaylight(lightMode: boolean) {
      daylight = lightMode;
      cloudDaylight.value = Number(daylight);
      sky.daylight.value = cloudDaylight.value;
      updateLighting();
      dirty = true;
    },
    setCloudPortrait(narrow: boolean) {
      wide.visible = !narrow;
      portrait.visible = narrow;
      dirty = true;
    },
    setBookPassage(center: T.Vector3 | null, strength: number) {
      if (strength === passageStrength && (!center || !strength || passage.equals(center))) return;
      if (center) passage.copy(center);
      passageStrength = center ? strength : 0;
      dirty = true;
    },
    moveClouds(time: number, delta: number, camera: T.PerspectiveCamera, focus: T.Vector3 | undefined, reduced: boolean) {
      field.step(time, delta, reduced);
      const gust = field.uniforms.cloudGust.value;
      if (!dirty && lastTime === time && gust.z < .005 && !focus) return;
      dirty = false;
      lastTime = time;
      function breeze(parent: T.Object3D, position: T.Vector3, intensity: number) {
        if (reduced) return 0;
        point.copy(position).applyMatrix4(parent.matrixWorld);
        const distance = focus ? point.distanceToSquared(focus) : Infinity;
        const reveal = intensity * (1 - T.MathUtils.smoothstep(distance, 3, 104));
        if (gust.z < .005) return reveal;
        point.project(camera);
        const local = 1 - T.MathUtils.smoothstep((point.x * .5 + .5 - gust.x) ** 2
          + (point.y * .5 + .5 - gust.y) ** 2, .005, .16);
        return reveal + gust.z * local * 1.25;
      }
      const [windX, windZ] = wind.value;
      for (const { sprite, center, phase } of drifting) {
        if (!sprite.parent?.visible) continue;
        const wave = phase + time * .16;
        const push = passageStrength * (1 - T.MathUtils.smoothstep(center.distanceToSquared(passage), 4, 190));
        const current = Math.sin(wave) + Math.sin(wave * .71 + phase) * .36;
        const part = breeze(sprite.parent, center, 1.75);
        sprite.position.set(
          center.x + windX * current * 2.75 + part * Math.sign(center.x) + Math.sign(center.x - passage.x) * push * 4.7,
          center.y + Math.cos(wave * .81) * .40 - (push + part * .18) * .7,
          center.z + windZ * current * 2.4,
        );
      }
      wake.visible = passageStrength > .005;
      if (wake.visible) {
        for (const { sprite, side } of wakeBanks) {
          const spread = 1 - passageStrength;
          const billow = .35 * Math.sin(time * .91 + side);
          sprite.position.set(passage.x + side * (4.3 + spread * 3.7 + billow),
            passage.y - 2.6 - spread * 1.1, passage.z + 1.7);
          sprite.scale.x = 13 + spread * 3.6;
          sprite.material.opacity = passageStrength * .84;
        }
      }
      for (const { sprite, x, y, width } of sprays) {
        const wave = time * 1.25 + x;
        sprite.position.x = x + windX * width * (.12 + .19 * Math.sin(wave));
        sprite.position.y = y + .07 * Math.sin(wave * .58);
        sprite.material.opacity = .37 + .10 * Math.sin(wave * .63);
      }
      for (const { sprite, center, side, phase } of islandBanks) {
        const wave = time * .27 + phase;
        const part = sprite.parent ? breeze(sprite.parent, center, 1.12) : 0;
        sprite.position.x = center.x + windX * Math.sin(wave) + part * side;
        sprite.position.y = center.y + .22 * Math.cos(wave) - part * .72;
        sprite.material.opacity = (.79 + .076 * Math.sin(wave * .81)) * (1 - Math.min(.72, part * .52));
      }
    },
    wrapIslands(parent: T.Object3D) {
      DESTINATIONS.forEach(({ shelf, size }, index) => {
        const [x, y, z] = shelf;
        const [radiusX, depth, radiusZ] = size;
        const side = index % 2 ? -1 : 1;
        // Keep the visible edge at cliff height so the mist passes in front of
        // rock and spray while the buildings and navigable path stay clear.
        const sprite = place([
          side < 0 ? "rim" : "crown",
          [x + side * .74 * radiusX, y - depth * .46, z + radiusZ * 1.08],
          radiusX * 2.28, depth * 1.13, .79,
        ], parent, banks[index % 2].shape);
        islandBanks.push({ sprite, center: sprite.position.clone(), side, phase: 1.8 * index });
      });
    },
    mist(parent: T.Object3D, [x, y, z]: Point, width: number) {
      const sprite = place(["valley", [x, y - .17, z + .13], width * (compact ? 2.6 : 3.3), .96, .43], parent);
      sprays.push({ sprite, x, y: y - .17, width });
    },
  };
}
