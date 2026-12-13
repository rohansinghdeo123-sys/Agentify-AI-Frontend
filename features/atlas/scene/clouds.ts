import * as T from "three";
import { DESTINATIONS, type Point } from "./layout";

// Each bank samples a different part of the arrival photograph. The sky
// itself stays behind the scene at CSS resolution throughout the transition.
const slices = {
  left: [.001, .30, .35, .52],
  right: [.65, .37, .34, .56],
  valley: [.29, .19, .40, .43],
  rim: [.30, .53, .36, .46],
} as const;
type Slice = keyof typeof slices;
type Bank = [slice: Slice, point: Point, width: number, height: number, opacity: number];

const WIDE_BANKS: Bank[] = [
  ["left", [-19, -5.4, 5], 25, 9.2, .53],
  ["right", [18, -5.4, 5.5], 24, 9.8, .54],
  ["valley", [-.8, -8.1, 11], 26, 8.5, .55],
  ["rim", [-23, -8.9, 13], 20, 7.8, .45],
  ["left", [21, -8.4, 15], 20, 6.6, .50],
];

const PORTRAIT_BANKS: Bank[] = [
  ["valley", [-11.5, -4.9, 1.8], 15, 6.7, .47],
  ["rim", [11, -4.7, 3.4], 15, 6.3, .53],
  ["left", [-7.4, -7.2, 10.2], 18, 7.6, .57],
  ["right", [7, -8.3, 13.5], 18, 8.6, .64],
];

export function clouds(group: T.Object3D, compact: boolean, redraw: () => void) {
  const sprites: { material: T.SpriteMaterial; opacity: number }[] = [];
  const cloudOffset = { value: new T.Vector2() };
  let lastTime = -1;
  let loaded = false;
  let complete!: () => void;
  const textures = new Promise<void>((resolve) => { complete = resolve; });
  const map = new T.TextureLoader().load("/atlas/arrival-cloudscape.webp", () => {
    loaded = true;
    for (const { material } of sprites) material.visible = true;
    complete();
    redraw();
  }, undefined, complete);
  map.colorSpace = T.SRGBColorSpace;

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
    material.color.setHex(daylight ? 0xffffff : 0xa6cbd0);
    material.opacity = opacity * (daylight ? 1 : 1.06);
  }

  function place([slice, point, width, height, opacity]: Bank, parent: T.Object3D) {
    const material = new T.SpriteMaterial({
      map, depthWrite: false, transparent: true, visible: loaded,
      alphaTest: .012, fog: false, toneMapped: false,
    });
    const crop = { value: new T.Vector4(...slices[slice]) };
    material.onBeforeCompile = (shader) => {
      shader.uniforms.cloudCrop = crop;
      shader.uniforms.cloudOffset = cloudOffset;
      shader.fragmentShader = "uniform vec4 cloudCrop;\nuniform vec2 cloudOffset;\n" + shader.fragmentShader.replace(
        "#include <map_fragment>",
        `
          #ifdef USE_MAP
            vec2 p = vMapUv;
            vec2 border = min(p, 1. - p);
            vec2 radius = (p - .5) * vec2(1.1, .94);
            float feather = smoothstep(.0, .21, min(border.x, border.y))
              * (1. - smoothstep(.0841, .3481, dot(radius, radius)));
            if (feather * diffuseColor.a < .012) discard;
            vec2 sampleUv = cloudCrop.xy + (p + cloudOffset) * cloudCrop.zw;
            vec3 photo = texture2D(map, sampleUv).rgb;
            float density = dot(photo, vec3(.2126, .7152, .0722));
            diffuseColor *= vec4(photo, feather * smoothstep(.028, .56, density));
          #endif
        `,
      );
    };
    light(material, opacity);
    sprites.push({ material, opacity });
    const sprite = new T.Sprite(material);
    sprite.position.set(...point);
    sprite.scale.set(width, height, 1);
    parent.add(sprite);
    return sprite;
  }

  const drifting = [
    ...WIDE_BANKS.map((bank) => place(bank, wide)),
    ...PORTRAIT_BANKS.map((bank) => place(bank, portrait)),
  ].map((sprite, index) => ({ sprite, center: sprite.position.clone(), phase: index * 1.71 }));

  const wakeBanks = ([-1, 1] as const).map((side) => ({
    side,
    sprite: place([side < 0 ? "rim" : "left", [0, 0, 0], 13, 4.9, .84], wake),
  }));
  const sprays: { sprite: T.Sprite; x: number; y: number; width: number }[] = [];
  const islandBanks: { sprite: T.Sprite; x: number; y: number; phase: number }[] = [];

  function updateLighting() {
    for (const { material, opacity } of sprites) light(material, opacity);
  }

  return {
    textures,
    setCloudDaylight(lightMode: boolean) {
      daylight = lightMode;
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
    moveClouds(time: number) {
      if (!dirty && lastTime === time) return;
      dirty = false;
      lastTime = time;
      cloudOffset.value.set(.012 * Math.sin(time * .29), .012 * Math.sin(time * .22));
      for (const { sprite, center, phase } of drifting) {
        if (!sprite.parent?.visible) continue;
        const wave = phase + time * .19;
        const push = passageStrength * (1 - T.MathUtils.smoothstep(center.distanceToSquared(passage), 4, 190));
        sprite.position.set(
          center.x + Math.sin(wave) * .71 + Math.sign(center.x - passage.x) * push * 4.7,
          center.y + Math.cos(wave * .81) * .31 - push * .7,
          center.z,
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
        sprite.position.x = x + width * .15 * Math.sin(wave);
        sprite.position.y = y + .07 * Math.sin(wave * .58);
        sprite.material.opacity = .37 + .10 * Math.sin(wave * .63);
      }
      for (const { sprite, x, y, phase } of islandBanks) {
        const wave = time * .27 + phase;
        sprite.position.x = x + .53 * Math.sin(wave);
        sprite.position.y = y + .16 * Math.cos(wave);
      }
    },
    wrapIslands(parent: T.Object3D) {
      DESTINATIONS.forEach(({ shelf, size }, index) => {
        const [x, y, z] = shelf;
        const [radiusX, depth, radiusZ] = size;
        const side = index % 2 ? -1 : 1;
        // Place the mist at cliff height so rock can occlude it from behind while
        // the front edge drifts across the lower rock and the waterfall spray.
        const sprite = place([
          side < 0 ? "left" : "rim",
          [x + side * .32 * radiusX, y - depth * .87, z + radiusZ * .95],
          radiusX * 2.9, depth * .94, .50,
        ], parent);
        islandBanks.push({ sprite, x: sprite.position.x, y: sprite.position.y, phase: 1.8 * index });
      });
    },
    mist(parent: T.Object3D, [x, y, z]: Point, width: number) {
      const sprite = place(["valley", [x, y - .17, z + .13], width * (compact ? 2.6 : 3.3), .96, .43], parent);
      sprays.push({ sprite, x, y: y - .17, width });
    },
  };
}
