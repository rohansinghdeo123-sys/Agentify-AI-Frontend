import * as T from "three";

// CC0 textures from Poly Haven: old_sandstone_02 and brown_leather.
// Keep them on the app origin and share the texture objects between materials.
export function dressAtlas(
  renderer: T.WebGLRenderer,
  surfaces: { stone: T.MeshStandardMaterial; paving: T.MeshStandardMaterial; cover: T.MeshStandardMaterial },
  quality: { compact: boolean; software: boolean },
  redraw: () => void,
) {
  const loader = new T.TextureLoader();
  const pending: Promise<void>[] = [];
  function load(name: string, color = false) {
    let settle!: () => void;
    pending.push(new Promise<void>((resolve) => { settle = resolve; }));
    const texture = loader.load("/atlas/" + name + ".webp", () => {
      settle();
      redraw();
    }, undefined, settle);
    texture.colorSpace = color ? T.SRGBColorSpace : T.NoColorSpace;
    texture.wrapS = texture.wrapT = T.RepeatWrapping;
    texture.anisotropy = Math.min(quality.compact ? 4 : 12, renderer.capabilities.getMaxAnisotropy());
    return texture;
  }
  const { stone, paving, cover } = surfaces;
  stone.map = paving.map = load("stone-color", true);
  stone.color.setHex(0xd4c2ab);
  stone.roughness = .85;
  paving.color.setHex(0xead6b8);
  paving.roughness = .88;
  cover.map = load("leather-color", true);
  cover.color.setHex(0x14aeae);
  if (!quality.software) {
    stone.normalMap = paving.normalMap = load("stone-normal");
    stone.normalScale.setScalar(.48);
    paving.normalScale.setScalar(.38);
  }
  if (!quality.compact) {
    cover.normalMap = load("leather-normal");
    cover.normalScale.setScalar(.54);
  }
  return Promise.all(pending);
}
