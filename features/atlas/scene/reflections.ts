import * as T from "three";

const FACE_SIZE = 256;
const LEVELS = 6;
const FACE_COUNT = 6;
const RGB_VALUES = FACE_COUNT * 3 * 87_360; // Sum of all six mip areas per face.

// Three's RoomEnvironment sampled with PMREMGenerator.fromScene(room, .08, .05, 70).
// The deflated RGB half floats are stored in mip-major order, oriented for CubeTexture.
export async function loadAtlasReflections(signal: AbortSignal) {
  if (typeof DecompressionStream === "undefined") return null;
  try {
    const response = await fetch("/atlas/room-reflections-r187.bin", { cache: "force-cache", signal });
    if (!response.ok || !response.body) return null;
    const decoded = await new Response(response.body.pipeThrough(new DecompressionStream("deflate"))).arrayBuffer();
    return decoded.byteLength === RGB_VALUES * 2 ? new Uint16Array(decoded) : null;
  } catch {
    return null;
  }
}

export function atlasReflectionTexture(rgb: Uint16Array) {
  let offset = 0;
  const mips = Array.from({ length: LEVELS }, (_, level) => {
    const size = FACE_SIZE >> level;
    const images = Array.from({ length: FACE_COUNT }, () => {
      const rgba = new Uint16Array(size * size * 4);
      for (let pixel = 0; pixel < rgba.length; pixel += 4) {
        rgba[pixel] = rgb[offset++];
        rgba[pixel + 1] = rgb[offset++];
        rgba[pixel + 2] = rgb[offset++];
        rgba[pixel + 3] = 0x3c00; // 1.0 in half precision.
      }
      return new T.DataTexture(rgba, size, size, T.RGBAFormat, T.HalfFloatType);
    });
    return new T.CubeTexture(images);
  });
  const [environment, ...mipmaps] = mips;
  environment.mipmaps = mipmaps;
  environment.type = T.HalfFloatType;
  environment.colorSpace = T.LinearSRGBColorSpace;
  environment.generateMipmaps = false;
  environment.isPMREMTexture = true;
  environment.needsUpdate = true;
  return environment;
}
