import * as T from "three";
import type { Point } from "./layout";
import { cloudFlowGLSL, createCloudField } from "./cloudField";
import { createCloudSky } from "./cloudSky";
import { createCloudVolume } from "./cloudVolume";

// Short-lived edge spray and the bow wave from the moving book. The main
// cloud deck is continuous and sampled at the depth of the landscape.
export function clouds(group: T.Object3D, compact: boolean, software: boolean, redraw: () => void, wind: { value: T.Vector2 }) {
  const sprays: { sprite: T.Sprite; x: number; y: number; width: number }[] = [];
  const field = createCloudField(wind);
  const cloudDaylight = { value: 0 };
  const volume = createCloudVolume(field, cloudDaylight, compact, software);
  let loaded = false;
  let complete!: () => void;
  const photoReady = new Promise<void>((resolve) => { complete = resolve; });
  const map = new T.TextureLoader().load("/atlas/arrival-cloudscape.webp", () => {
    loaded = true;
    sky.mesh.visible = true;
    for (const { sprite } of sprays) sprite.material.visible = true;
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
      for (const { sprite } of wakeBanks) if (sprite.material.map === shape) sprite.material.visible = true;
      ready();
      redraw();
    }, undefined, ready);
    shape.colorSpace = T.SRGBColorSpace;
    return { shape, loaded };
  });
  const textures = Promise.all([photoReady, ...banks.map(({ loaded }) => loaded)]);
  const sky = createCloudSky(map, field, compact, volume.uniforms);
  group.add(sky.mesh);

  const wake = new T.Group();
  wake.name = "Photographic vapor around the rising book";
  wake.visible = false;
  group.add(wake);

  const passage = new T.Vector3();
  let passageStrength = 0;
  function place(parent: T.Object3D, point: Point, width: number, height: number, shape?: T.Texture) {
    const material = new T.SpriteMaterial({
      map: shape ?? map, depthWrite: false, transparent: true, visible: shape ? !!shape.image : loaded,
      color: cloudDaylight.value ? 0xffffff : 0x85add5, alphaTest: .012, fog: false, toneMapped: false,
    });
    const crop = { value: shape ? new T.Vector4(0,0,1,1) : new T.Vector4(.29, .19, .40, .43) };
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
    const sprite = new T.Sprite(material);
    sprite.position.set(...point);
    sprite.scale.set(width, height, 1);
    parent.add(sprite);
    return sprite;
  }

  const wakeBanks = ([-1, 1] as const).map((side) => ({
    side,
    sprite: place(wake, [0, 0, 0], 13, 5.9, banks[side < 0 ? 1 : 0].shape),
  }));

  return {
    field,
    volume,
    cloudMap: map,
    sky,
    textures,
    setCloudDaylight(lightMode: boolean) {
      cloudDaylight.value = sky.daylight.value = Number(lightMode);
      for (const { sprite } of [...sprays, ...wakeBanks]) {
        sprite.material.color.setHex(lightMode ? 0xffffff : 0x85add5);
      }
    },
    setBookPassage(center: T.Vector3 | null, strength: number) {
      if (strength === passageStrength && (!center || !strength || passage.equals(center))) return;
      if (center) passage.copy(center);
      passageStrength = center ? strength : 0;
    },
    moveClouds(time: number, delta: number, reduced: boolean) {
      field.step(time, delta, reduced);
      const windX = wind.value.x;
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
    },
    mist(parent: T.Object3D, [x, y, z]: Point, width: number) {
      const sprite = place(parent, [x, y - .17, z + .13], width * (compact ? 2.6 : 3.3), .96);
      sprays.push({ sprite, x, y: y - .17, width });
    },
  };
}
