import { describe, expect, it, vi } from "vitest";
import * as T from "three";
import { createCloudField } from "@/features/atlas/scene/cloudField";
import { cloudBufferSize, createCloudVolume } from "@/features/atlas/scene/cloudVolume";
import { overviewCamera } from "@/features/atlas/scene/layout";

describe("Atlas cloud depth and motion", () => {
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

  it("matches the rendered viewport during the crossing and restores full detail at rest", () => {
    const field = createCloudField({ value: new T.Vector2(.64, .28) });
    const volume = createCloudVolume(field, { value: 1 }, false, false);
    const camera = new T.PerspectiveCamera();
    const world = new T.Group();
    const frames: number[][] = [];
    const renderer = {
      domElement: { width: 1920, height: 1080 },
      getRenderTarget: () => null,
      setRenderTarget: vi.fn(),
      render(mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>) {
        const u = mesh.material.uniforms;
        frames.push([u.passage.value, u.samples.value]);
      },
    } as unknown as T.WebGLRenderer;
    volume.resize(1920, 1080);
    volume.render(renderer, camera, world, 0, 1, new T.Vector2(1280, 720), true);
    expect(volume.uniforms.atlasPixel.value.toArray()).toEqual([1 / 1280, 1 / 720]);
    volume.render(renderer, camera, world, 1);
    expect(volume.uniforms.atlasPixel.value.toArray()).toEqual([1 / 1920, 1 / 1080]);
    expect(frames[0][0]).toBe(1);
    expect(frames[1][0]).toBe(0);
    expect(frames[0][1]).toBeLessThan(frames[1][1]);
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
        expect(u.cloudAdvection).toBe(field.uniforms.cloudAdvection);
        expect(u.worldLift.value.toArray()).toEqual([portrait.rise, -1.6]);
        expect(u.vapor.value).toBeInstanceOf(T.Data3DTexture);
        throw new Error("interrupted");
      },
    } as unknown as T.WebGLRenderer;
    volume.resize(390, 844);
    expect(() => volume.render(renderer, camera, world, 1)).toThrow("interrupted");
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
