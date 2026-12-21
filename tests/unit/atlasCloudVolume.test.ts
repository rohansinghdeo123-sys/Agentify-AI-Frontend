import { describe, expect, it, vi } from "vitest";
import * as T from "three";
import { createCloudField } from "@/features/atlas/scene/cloudField";
import { cloudBufferSize, createCloudVolume, vaporTexture } from "@/features/atlas/scene/cloudVolume";
import { overviewCamera } from "@/features/atlas/scene/layout";

describe("Atlas cloud depth and motion", () => {
  it("wraps the cloud lighting probes at the same tile seams as the moving density", () => {
    const tile = vaporTexture();
    const { data, width: n } = tile.image;
    if (!(data instanceof Uint8Array)) throw new Error("Expected a packed cloud texture");
    expect(tile.format).toBe(T.RGBAFormat);
    expect(data.length).toBe(4 * n ** 3);
    const offset = (x: number, y: number, z: number) =>
      4 * ((((z + n) % n) * n + (y + n) % n) * n + (x + n) % n);
    for (const [x, y, z] of [[0, 0, 0], [n - 1, n - 1, n - 1], [1, n - 2, 1], [11, 33, 42]]) {
      const i = offset(x, y, z);
      const far = data[offset(x - 2, y + 3, z - 2)];
      const light = .42 * data[offset(x - 1, y + 1, z - 1)] + .26 * data[offset(x - 1, y + 2, z - 1)] + .32 * far;
      expect(data[i + 1]).toBe(Math.floor(light));
      expect(data[i + 2]).toBe(data[offset(x - 2, y - 2, z + 3)]);
      expect(data[i + 3]).toBe(far);
    }
    tile.dispose();
  });

  it.each([
    [3840, 2160, false, false, 360000],
    [1080, 2240, true, false, 165000],
    [1920, 1080, true, true, 48000],
    [320, 460, true, false, 320 * 460],
  ] as const)("keeps %i×%i cloud work bounded without stretching the sky", (width, height, compact, software, budget) => {
    const [w, h] = cloudBufferSize(width, height, compact, software);
    expect(w * h).toBeLessThanOrEqual(budget);
    expect(w * h).toBeGreaterThan(budget * .98);
    expect(w / h).toBeCloseTo(width / height, 2);
  });

  it("advects in a single direction across the old reversal and drops pointer gusts in reduced motion", () => {
    const field = createCloudField({ value: new T.Vector2(.64, .28) });
    const { cloudAdvection, cloudGust, cloudFlow } = field.uniforms;
    field.point(.2, .2, 29);
    field.point(.8, .4, 29.1);
    field.step(29.9, .02, false);
    expect(cloudGust.value.z).toBeGreaterThan(0);
    const before = cloudAdvection.value.clone();
    field.step(30.1, .02, false);
    expect(cloudAdvection.value.x).toBeLessThan(before.x);
    expect(cloudAdvection.value.y).toBeLessThan(before.y);
    field.step(30.1, .02, true);
    expect(cloudGust.value.z).toBe(0);
    cloudFlow.value.dispose();
  });

  it("matches the moving viewport and restores full detail at rest", () => {
    const field = createCloudField({ value: new T.Vector2(.64, .28) });
    const volume = createCloudVolume(field, { value: 1 }, false, false);
    const camera = new T.PerspectiveCamera();
    const world = new T.Group();
    const frames: number[] = [];
    const renderer = {
      domElement: { width: 1920, height: 1080 },
      getRenderTarget: () => null,
      setRenderTarget: vi.fn(),
      render(mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>) {
        const u = mesh.material.uniforms;
        frames.push(u.samples.value);
      },
    } as unknown as T.WebGLRenderer;
    volume.resize(1920, 1080);
    volume.render(renderer, camera, world, new T.Vector2(1280, 720), true);
    expect(volume.uniforms.atlasPixel.value.toArray()).toEqual([1 / 1280, 1 / 720]);
    volume.render(renderer, camera, world);
    expect(volume.uniforms.atlasPixel.value.toArray()).toEqual([1 / 1920, 1 / 1080]);
    expect(frames).toEqual([17, 24]);
    volume.dispose();
    field.uniforms.cloudFlow.value.dispose();
  });

  it("only displays complete cloud fields and abandons in-flight strips on camera or weather changes", () => {
    const field = createCloudField({ value: new T.Vector2(.64, .28) });
    const volume = createCloudVolume(field, { value: 1 }, false, false);
    volume.resize(801, 425);
    const camera = new T.PerspectiveCamera();
    const world = new T.Group();
    const bands: number[][] = [];
    const renderer = {
      domElement: { width: 801, height: 425 },
      getRenderTarget: () => null,
      setRenderTarget: (target: T.WebGLRenderTarget | null) => {
        if (target) bands.push(target.scissorTest ? target.scissor.toArray() : []);
      },
      render: vi.fn(),
    } as unknown as T.WebGLRenderer;
    let t = 1;
    function advance() {
      t += 1 / 60;
      field.step(t, 1 / 60, false);
      volume.render(renderer, camera, world, undefined, false, t);
    }
    volume.setApproach(1, 15, .12, 1);
    advance();
    advance();
    expect(bands.splice(0)).toEqual([[], []]);
    volume.setApproach(0, 0, 0, 0);
    const { atlasVapor, atlasNextVapor, atlasBlend } = volume.uniforms;
    advance();
    const first = atlasVapor.value;
    advance();
    advance();
    expect(atlasNextVapor.value).toBe(first);
    advance();
    expect(atlasNextVapor.value).not.toBe(first);
    expect(bands.slice(1)).toEqual([[0, 0, 267, 425], [267, 0, 267, 425], [534, 0, 267, 425]]);
    advance();
    expect(atlasBlend.value).toBeCloseTo(1 / 3);
    camera.position.x++;
    camera.updateMatrixWorld();
    advance();
    expect(bands.at(-1)).toEqual([]);
    expect(atlasBlend.value).toBe(0);
    field.point(.1, .2, t);
    field.point(.5, .8, t + .01);
    advance();
    expect(bands.at(-1)).toEqual([]);
    volume.dispose();
    field.uniforms.cloudFlow.value.dispose();
  });

  it("uses the active camera, world lift and buffer, and restores the target even on failure", () => {
    const field = createCloudField({ value: new T.Vector2(.64, .28) });
    const volume = createCloudVolume(field, { value: 1 }, true, false);
    const camera = new T.PerspectiveCamera();
    const world = new T.Group();
    const portrait = overviewCamera(390, 844);
    world.scale.y = portrait.rise;
    world.position.y = -1.6;
    camera.position.set(...portrait.eye);
    camera.lookAt(...portrait.target);
    camera.updateMatrixWorld();
    const previous = new T.WebGLRenderTarget(32, 32);
    const setRenderTarget = vi.fn();
    const renderer = {
      getRenderTarget: () => previous,
      domElement: { width: 780, height: 1688 },
      setRenderTarget,
      render(mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>) {
        const u = mesh.material.uniforms;
        expect(u.cameraToWorld.value).toBe(camera.matrixWorld);
        expect(u.inverseProjection.value).toBe(camera.projectionMatrixInverse);
        expect(u.cloudAdvection.value).toBe(field.uniforms.cloudAdvection.value);
        expect(u.worldLift.value.toArray()).toEqual([portrait.rise, -1.6]);
        expect(u.vapor.value).toBeInstanceOf(T.Data3DTexture);
        throw new Error("interrupted");
      },
    } as unknown as T.WebGLRenderer;
    volume.resize(390, 844);
    expect(() => volume.render(renderer, camera, world)).toThrow("interrupted");
    expect(setRenderTarget).toHaveBeenLastCalledWith(previous);
    expect(volume.uniforms.atlasPixel.value.toArray()).toEqual([1 / 780, 1 / 1688]);
    expect(setRenderTarget.mock.calls[0][0].texture).toBe(volume.uniforms.atlasVapor.value);
    const disposed = vi.fn();
    setRenderTarget.mock.calls[0][0].addEventListener("dispose", disposed);
    volume.dispose();
    expect(disposed).toHaveBeenCalledOnce();
    previous.dispose();
    field.uniforms.cloudFlow.value.dispose();
  });
});
