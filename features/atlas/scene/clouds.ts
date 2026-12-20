import * as T from "three";
import { cloudFlowGLSL, createCloudField } from "./cloudField";
import { createCloudSky } from "./cloudSky";
import { createCloudVolume } from "./cloudVolume";

// Vapor displaced by the opening book shares the Atlas wind field.
export function clouds(group: T.Object3D, compact: boolean, software: boolean, redraw: () => void, wind: { value: T.Vector2 }) {
  const field = createCloudField(wind);
  const cloudDaylight = { value: 0 };
  const volume = createCloudVolume(field, cloudDaylight, compact, software);
  let complete!: () => void;
  const photoReady = new Promise<void>((resolve) => { complete = resolve; });
  const map = new T.TextureLoader().load("/atlas/arrival-cloudscape.webp", () => {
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
  const wakeBanks = banks.map(({ shape }, index) => {
    const material = new T.SpriteMaterial({
      map: shape, depthWrite: false, transparent: true, visible: !!shape.image,
      color: 0x85add5, alphaTest: .012, fog: false, toneMapped: false,
    });
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, field.uniforms);
      shader.fragmentShader = cloudFlowGLSL + shader.fragmentShader.replace(
        "#include <map_fragment>",
        `
          vec2 p = vMapUv;
          vec2 border = min(p, 1. - p);
          vec3 weather = atlasWeather(p * vec2(.54, .32), 1.);
          vec4 sampleCloud = texture2D(map, p + (weather.rg - .5) * .054);
          float density = dot(sampleCloud.rgb, vec3(.2126, .7152, .0722));
          float shading = smoothstep(.17, .96, density * .74 + .26 * weather.b);
          vec3 tint = mix(vec3(.17,.28,.43),vec3(.96,.98,1.), shading);
          diffuseColor *= vec4(tint, sampleCloud.a * smoothstep(0., .09, min(border.x,border.y)));
        `,
      );
    };
    const sprite = new T.Sprite(material);
    sprite.scale.set(13, 5.9, 1);
    wake.add(sprite);
    return { sprite, side: index === 0 ? 1 : -1 };
  });

  return {
    field,
    volume,
    cloudMap: map,
    sky,
    textures,
    setCloudDaylight(lightMode: boolean) {
      cloudDaylight.value = sky.daylight.value = Number(lightMode);
      for (const { sprite } of wakeBanks) {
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
    },
  };
}
