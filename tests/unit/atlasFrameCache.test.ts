import * as T from "three";
import { describe, expect, it, vi } from "vitest";
import { createFrameCache } from "@/features/atlas/scene/frameCache";

// Use real Three targets and projection matrices. Only the GPU boundary is mocked.
function fixture(width = 801, height = 425, history = true) {
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(55, width / height);
  const offset = new T.Vector2();
  let target: T.WebGLRenderTarget | null = null;
  const targets = new Set<T.WebGLRenderTarget>();
  const materials = new Set<T.ShaderMaterial>();
  const renderer = {
    domElement: { width, height },
    setRenderTarget(next: T.WebGLRenderTarget | null) {
      target = next;
      if (next) targets.add(next);
    },
    render(object: T.Object3D) {
      if (object === scene) {
        expect(target!.samples).toBe(4);
        expect(target!.viewport.y + offset.y).toBe(0);
        return;
      }
      materials.add((object as T.Mesh).material as T.ShaderMaterial);
    },
  };
  const cache = createFrameCache(renderer as unknown as T.WebGLRenderer, scene, camera, offset, history);
  function draw(focus = 0) {
    const { width: w, height: h } = renderer.domElement;
    targets.clear();
    cache.render(w, h, false, focus);
    expect(target).toBeNull();
    expect(offset.y).toBe(0);
    return [...targets];
  }
  return { cache, camera, draw, renderer, offset, materials, current: () => target };
}

describe("Atlas frame cache", () => {
  it.each([[801, 425], [393, 727]])("covers every row of %i×%i once per sweep, including the padded edges", (w, h) => {
    const { cache, draw, materials } = fixture(w, h);
    const [full, a, b] = draw(7);
    expect(full.height).toBe(h);
    for (const dest of [b, a]) {
      let y = 0;
      while (y < h) {
        const [strip, output] = draw(7);
        expect(output).toBe(dest);
        expect(output.scissorTest).toBe(true);
        expect(strip.height).toBeLessThan(h);
        const bottom = output.viewport.y;
        expect(strip.viewport.toArray()).toEqual([0, -bottom, w, h]);
        const rows = output.scissor.w;
        expect(rows).toBeGreaterThan(0);
        expect(output.scissor.toArray()).toEqual([0, y, w, rows]);
        expect(bottom).toBeLessThanOrEqual(y);
        expect(bottom + strip.height).toBeGreaterThanOrEqual(y + rows);
        expect(strip.resolveDepthBuffer).toBe(true);
        const lens = [...materials].find(m => m.uniforms.tDepth)!.uniforms;
        expect(lens.tDepth.value).toBe(strip.depthTexture);
        expect(lens.aspect.value).toBeCloseTo(w / strip.height);
        y += rows;
      }
      expect(y).toBe(h);
    }
    cache.dispose();
  });

  it("refreshes both histories after motion, camera, lens, focus, theme and size changes", () => {
    const { cache, draw, camera, renderer } = fixture();
    const [full, a, b] = draw();
    const refresh = (focus = 0) => {
      const { width, height } = renderer.domElement;
      const targets = draw(focus);
      expect(targets).toHaveLength(3);
      for (const [i, expected] of [full, a, b].entries()) {
        expect(targets[i]).toBe(expected);
        expect(expected.viewport.toArray()).toEqual([0, 0, width, height]);
        expect(expected.scissorTest).toBe(false);
      }
      expect(draw(focus)[0].height).toBeLessThan(height);
    };
    cache.render(640, 340, true, 0);
    expect(full.viewport.toArray()).toEqual([0, 0, 640, 340]);
    refresh();
    camera.position.x++;
    camera.updateMatrixWorld();
    refresh();
    camera.aspect = .55;
    camera.updateProjectionMatrix();
    refresh();
    refresh(9);
    cache.reset(); // Theme change with the same camera.
    refresh(9);
    renderer.domElement = { width: 400, height: 727 };
    refresh(9);
    cache.dispose();
  });

  it.each([[801, 425, false], [3840, 2160, true], [400, 13, true]] as const)(
    "renders full frames without history at %i×%i when disabled or outside the tile budget", (w, h, enabled) => {
      const { cache, draw } = fixture(w, h, enabled);
      draw();
      const targets = draw();
      expect(targets).toHaveLength(1);
      expect(targets[0].viewport.toArray()).toEqual([0, 0, w, h]);
      cache.dispose();
    },
  );

  it("uses one bounded MSAA surface during the flight and restores the full view on landing", () => {
    const { cache, draw, materials } = fixture(1920, 1080);
    cache.sizeMotion(1600, 900);
    const [full] = draw();
    cache.render(1600, 900, true, 0);
    const copy = [...materials].find(m => m.uniforms.image)!.uniforms;
    const texture = copy.image.value;
    expect(texture.image.width).toBe(1600);
    expect(texture.image.height).toBe(900);
    cache.render(1280, 720, true, 0);
    expect(copy.image.value).toBe(texture);
    expect(copy.scale.value.toArray()).toEqual([.8, .8]);
    expect(draw()[0]).toBe(full);
    expect(full.viewport.toArray()).toEqual([0, 0, 1920, 1080]);
    cache.dispose();
  });

  it("restores screen coordinates on interrupted tile draws and releases each resource", () => {
    const { cache, draw, renderer, offset, materials, current } = fixture();
    const [full, a, b] = draw(8);
    const [strip] = draw(8);
    const disposed = vi.fn();
    for (const target of [full, strip, a, b]) target.addEventListener("dispose", disposed);
    for (const material of materials) material.addEventListener("dispose", disposed);
    renderer.render = () => { throw new Error("interrupted"); };
    expect(() => draw(8)).toThrow("interrupted");
    expect(current()).toBeNull();
    expect(offset.y).toBe(0);
    cache.dispose();
    expect(disposed).toHaveBeenCalledTimes(4 + materials.size);
  });
});
