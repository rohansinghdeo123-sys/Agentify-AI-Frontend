import * as T from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { BokehShader } from "three/addons/shaders/BokehShader.js";

// Render into multisampled RGBA8 in display space. Three normally applies
// its display transforms only to the default framebuffer. Keep the same
// filmic response, sRGB conversion and additive blending in our tiles.
function displayMaterials(scene: T.Scene) {
  const prepared = new Set<T.Material>();
  scene.traverse(part => {
    if (!(part instanceof T.Mesh || part instanceof T.Points || part instanceof T.Sprite)) return;
    const m: T.Material = part.material;
    if (prepared.has(m)) return;
    prepared.add(m);
    const base = m.onBeforeCompile;
    const key = m.customProgramCacheKey();
    m.customProgramCacheKey = () => key + ":display-" + m.toneMapped;
    m.onBeforeCompile = (program, renderer) => {
      base.call(m, program, renderer);
      if (m.toneMapped && program.fragmentShader.includes("#include <tonemapping_fragment>")) {
        program.fragmentShader = T.ShaderChunk.tonemapping_pars_fragment + "\n" + program.fragmentShader
          .replace("#include <tonemapping_fragment>", "gl_FragColor.rgb = ACESFilmicToneMapping(gl_FragColor.rgb);");
      }
      program.fragmentShader = program.fragmentShader.replace("#include <colorspace_fragment>",
        "gl_FragColor = sRGBTransferOETF(gl_FragColor);");
    };
  });
}

// At a fixed camera only the slow wind, lighting and scenery change.
// Each strip uses native pixel coordinates, 4x MSAA and full shading.
// Blend its two latest observations by age to advance motion every refresh.
const STRIPS = 6;
const MAX_HISTORY_PIXELS = 3_300_000;
const MAX_BLUR = .008;

function quad(fragmentShader: string, uniforms: Record<string, T.IUniform>, defines: Record<string, number | string> = {}) {
  const material = new T.ShaderMaterial({
    uniforms, defines, vertexShader: BokehShader.vertexShader, fragmentShader,
    depthWrite: false, depthTest: false, blending: T.NoBlending, toneMapped: false,
  });
  const pass = new FullScreenQuad(material);
  return {
    render(renderer: T.WebGLRenderer) { pass.render(renderer); },
    dispose() { material.dispose(); pass.dispose(); },
  };
}

function surface() {
  return new T.WebGLRenderTarget(1, 1, {
    samples: 4, depthTexture: new T.DepthTexture(1, 1, T.UnsignedIntType),
    resolveDepthBuffer: false,
  });
}

export function createFrameCache(
  renderer: T.WebGLRenderer, scene: T.Scene, camera: T.PerspectiveCamera,
  offset: T.Vector2, allowHistory: boolean,
) {
  displayMaterials(scene);
  const full = surface(), strip = surface();
  // Resolving MSAA transfers the entire attachment, even for a scissored
  // viewport. Bound that transfer once per resize on shared-memory GPUs.
  const motion = new T.WebGLRenderTarget(1, 1, { samples: 4, resolveDepthBuffer: false });
  function sizeMotion(width: number, height: number) {
    const pixels = renderer.domElement.width * renderer.domElement.height;
    if (allowHistory && pixels <= MAX_HISTORY_PIXELS && width * height < pixels * .86) {
      motion.setSize(width, height);
    } else motion.setSize(1, 1);
  }
  const history = [0, 1].map(() => new T.WebGLRenderTarget(1, 1, { depthBuffer: false }));
  const pose = new T.Matrix4(), lens = new T.Matrix4();
  const composite = {
    a: { value: history[0].texture }, b: { value: history[1].texture },
    rows: { value: 1 }, part: { value: 0 },
  };
  const blend = quad(`
    varying vec2 vUv;
    uniform sampler2D a, b;
    uniform float rows, part;
    void main() {
      float lag = mod(part - floor(gl_FragCoord.y / rows), 2. * STRIPS);
      float amount = 1. - abs(lag - STRIPS) / STRIPS;
      gl_FragColor = mix(texture2D(a, vUv), texture2D(b, vUv), amount);
    }`, composite, { STRIPS: STRIPS.toFixed(1) });
  const copy = { image: { value: full.texture }, scale: { value: new T.Vector2(1, 1) } };
  const transfer = quad(`
    varying vec2 vUv;
    uniform sampler2D image;
    uniform vec2 scale;
    void main() { gl_FragColor = texture2D(image, vUv * scale); }
  `, copy);

  // Resolve actual scene depth for focus, without a second scene draw.
  const dof = T.UniformsUtils.clone(BokehShader.uniforms);
  dof.aperture.value = .0014;
  dof.maxblur.value = MAX_BLUR;
  dof.nearClip.value = camera.near;
  dof.farClip.value = camera.far;
  const bokeh = quad(BokehShader.fragmentShader
    .replace("gl_FragColor.a = 1.0;", "")
    .replace("vec4 col = vec4( 0.0 );", `
      if (abs(dofblur.x) < .00018) {
        gl_FragColor = texture2D(tColor, vUv);
        return;
      }
      vec4 col = vec4( 0.0 );
    `), dof, { ...BokehShader.defines, DEPTH_PACKING: 0 });

  let frame = -1;
  let lastFocus = 0;
  function reset() { frame = -1; }
  // Force allocation and shader linking before the first animated frame.
  // The caller keeps the visible canvas scissored during this warm-up.
  function prime(depthFocus: boolean) {
    const { width, height } = renderer.domElement;
    if (motion.width > 1) renderer.initRenderTarget(motion);
    if (allowHistory && width * height <= MAX_HISTORY_PIXELS) {
      for (const target of history) {
        target.setSize(width, height);
        target.scissor.set(0, 0, 32, 32);
        target.scissorTest = true;
      }
      strip.setSize(width, Math.min(height, Math.ceil(height / STRIPS) + 2 * (Math.ceil(width * MAX_BLUR * .4) + 1)));
      renderer.initRenderTarget(strip);
      // Seed both program variants: canvas output and texture output have
      // separate program keys even when their shader code is identical.
      resolve(full, history[0], 0);
      resolve(full, history[1], depthFocus ? 1 : 0);
      renderer.setRenderTarget(null);
      blend.render(renderer);
    } else if (depthFocus) resolve(full, null, 1);
  }
  function resolve(input: T.WebGLRenderTarget, output: T.WebGLRenderTarget | null, focus: number) {
    renderer.setRenderTarget(output);
    if (focus > 0) {
      dof.tColor.value = input.texture;
      dof.tDepth.value = input.depthTexture;
      dof.aspect.value = input.width / input.height;
      dof.focus.value = focus;
      bokeh.render(renderer);
    } else {
      copy.image.value = input.texture;
      copy.scale.value.set(1, 1);
      if (!output) copy.scale.value.set(input.viewport.z / input.width, input.viewport.w / input.height);
      transfer.render(renderer);
    }
  }

  function render(width: number, height: number, moving: boolean, focus: number) {
    const { width: w, height: h } = renderer.domElement;
    const fixed = allowHistory && !moving && width === w && height === h
      && w * h <= MAX_HISTORY_PIXELS && h >= STRIPS * STRIPS;
    const reuse = fixed && frame >= 0 && lastFocus === focus && pose.equals(camera.matrixWorld)
      && lens.equals(camera.projectionMatrix) && full.width === w && full.height === h;
    const rows = Math.ceil(h / STRIPS);
    // Pad for all 41 depth-of-field taps, clamping to the true image edges.
    const padding = Math.ceil(w * MAX_BLUR * .4) + 1;
    const tileHeight = Math.min(h, rows + padding * 2);
    if (!reuse) {
      reset();
      const input = moving && !focus && width <= motion.width && height <= motion.height
        && full.width === w && full.height === h ? motion : full;
      if (input === full) full.setSize(w, h);
      input.viewport.set(0, 0, width, height);
      input.scissorTest = width !== input.width || height !== input.height;
      input.scissor.copy(input.viewport);
      input.resolveDepthBuffer = focus > 0;
      renderer.setRenderTarget(input);
      renderer.render(scene, camera);
      if (!fixed) {
        resolve(input, null, focus);
        return;
      }

      // Never interpolate between poses, themes or resizes.
      for (const output of history) {
        output.setSize(w, h);
        output.scissorTest = false;
      }
      resolve(full, history[0], focus);
      resolve(history[0], history[1], 0);
      resolve(history[0], null, 0);
      pose.copy(camera.matrixWorld);
      lens.copy(camera.projectionMatrix);
      lastFocus = focus;
      frame = 0;
      return;
    }

    const y = (frame % STRIPS) * rows;
    const bottom = Math.max(0, Math.min(y - padding, h - tileHeight));
    strip.setSize(w, tileHeight);
    strip.viewport.set(0, -bottom, w, h);
    strip.resolveDepthBuffer = focus > 0;
    offset.y = bottom;
    try {
      renderer.setRenderTarget(strip);
      renderer.render(scene, camera);
    } finally {
      offset.y = 0;
      renderer.setRenderTarget(null);
    }
    const output = history[frame < STRIPS ? 1 : 0];
    output.viewport.set(0, bottom, w, tileHeight);
    output.scissor.set(0, y, w, Math.min(rows, h - y));
    output.scissorTest = true;
    resolve(strip, output, focus);
    renderer.setRenderTarget(null);
    composite.rows.value = rows;
    composite.part.value = frame;
    blend.render(renderer);
    frame = (frame + 1) % (STRIPS * 2);
  }

  return {
    render, reset, prime, sizeMotion,
    warm() {
      renderer.setRenderTarget(full);
      try { return renderer.compileAsync(scene, camera); }
      finally { renderer.setRenderTarget(null); }
    },
    dispose() {
      full.dispose();
      motion.dispose();
      strip.dispose();
      history.forEach(output => output.dispose());
      blend.dispose();
      transfer.dispose();
      bokeh.dispose();
    },
  };
}
