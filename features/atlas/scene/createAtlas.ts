import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { BokehShader } from "three/addons/shaders/BokehShader.js";
import { DESTINATIONS, ROUTE, VIEW, overviewCamera, type Destination, type Point } from "./layout";
import { palette } from "./primitives";
import { book, CLOSED_BOOK_CENTER } from "./book";
import { pathway } from "./path";
import { platforms } from "./platforms";
import { atmosphere } from "./atmosphere";
import { createSkyGuide } from "./skyGuide";
import { buildings, compass } from "./architecture";
import { dressAtlas } from "./materials";
import { atlasReflectionTexture } from "./reflections";
import { atlasAtmosphereTime } from "../atmosphereClock";
import { ATLAS_BOOK_ENTRANCE_MS, ATLAS_FOCUS_MS, ATLAS_INTRO_MS, ATLAS_REVEAL_MS, atlasBookEntrance, atlasCloudFlight, atlasIntroFraming, atlasIntroMarker, atlasIntroStep, atlasPixelRatio, cinematicDelta, sampleAtlasMotion } from "./presentation";

export type AtlasOverview = { eye: Point; target: Point; aspect: number };

export type AtlasRuntime = {
  ready: Promise<boolean>;
  reset: () => void;
  focus: (id: Destination | null) => void;
  highlight: (id: Destination | null) => void;
  recommend: (id: Destination) => void;
  readOverview: () => AtlasOverview;
  restoreOverview: (view: AtlasOverview) => void;
  markMastered: (mastered: boolean) => void;
  preferences: (daylight: boolean, reducedMotion: boolean) => void;
  playIntro: () => void;
  finishIntro: () => void;
  dispose: () => void;
};

type JourneyOptions = {
  onIntroChange: (playing: boolean) => void;
  onSelect: (id: Destination) => void;
  packedReflections?: Uint16Array | null;
};

function makeFocusPass(renderer: T.WebGLRenderer, scene: T.Scene, camera: T.PerspectiveCamera) {
  const depthTexture = new T.DepthTexture(1, 1, T.UnsignedIntType);
  const target = new T.WebGLRenderTarget(1, 1, { depthTexture });
  const depth = new T.MeshDepthMaterial({ colorWrite: false, side: T.DoubleSide });
  const pose = new T.Matrix4();
  const lens = new T.Matrix4();
  const hidden: T.Object3D[] = [];
  let color: T.FramebufferTexture | undefined;
  const uniforms = T.UniformsUtils.clone(BokehShader.uniforms);
  uniforms.tDepth.value = depthTexture;
  uniforms.aperture.value = .0014;
  uniforms.maxblur.value = .008;
  uniforms.nearClip.value = camera.near;
  uniforms.farClip.value = camera.far;
  const material = new T.ShaderMaterial({
    defines: { ...BokehShader.defines, DEPTH_PACKING: 0 },
    uniforms,
    vertexShader: BokehShader.vertexShader,
    // The MSAA canvas has already been tone mapped and premultiplied.
    fragmentShader: BokehShader.fragmentShader
      .replace("gl_FragColor.a = 1.0;", "")
      .replace("vec4 col = vec4( 0.0 );", `
        if (abs(dofblur.x) < .00018) {
          gl_FragColor = texture2D(tColor, vUv);
          return;
        }
        vec4 col = vec4( 0.0 );
      `),
    blending: T.NoBlending,
    premultipliedAlpha: true,
    depthTest: false,
    depthWrite: false,
  });
  const quad = new FullScreenQuad(material);
  if (renderer.extensions.has("KHR_parallel_shader_compile")) {
    // Start linking at selection time, while the camera is still travelling.
    // Compile only the two new programs. No extra full-size buffers or draws.
    const geometry = new T.PlaneGeometry(1, 1);
    const probe = new T.Mesh<T.PlaneGeometry, T.Material>(geometry, material);
    const previous = renderer.getRenderTarget();
    try {
      renderer.compile(probe, camera, scene);
      probe.material = depth;
      renderer.setRenderTarget(target);
      renderer.compile(probe, camera, scene);
    } finally {
      renderer.setRenderTarget(previous);
      geometry.dispose();
    }
  }
  return {
    render(distance: number) {
      const { width, height } = renderer.domElement;
      // The preview holds its camera fixed. Reuse its depth mask until the
      // lens/pose changes and keep all animated colour on the main pipeline.
      const resized = !color || width !== target.width || height !== target.height;
      if (resized) {
        target.setSize(width, height);
        color?.dispose();
        color = new T.FramebufferTexture(width, height);
        color.minFilter = color.magFilter = T.LinearFilter;
        uniforms.tColor.value = color;
      }
      uniforms.aspect.value = width / height;
      uniforms.focus.value = distance;
      if (resized || !pose.equals(camera.matrixWorld) || !lens.equals(camera.projectionMatrix)) {
        pose.copy(camera.matrixWorld);
        lens.copy(camera.projectionMatrix);
        const original = scene.overrideMaterial;
        const shadow = renderer.shadowMap.needsUpdate;
        try {
          renderer.shadowMap.needsUpdate = false;
          scene.traverseVisible(part => {
            if ((part instanceof T.Mesh || part instanceof T.Sprite || part instanceof T.Points)
              && !part.material.depthWrite) hidden.push(part);
          });
          for (const part of hidden) part.visible = false;
          scene.overrideMaterial = depth;
          renderer.setRenderTarget(target);
          renderer.render(scene, camera);
        } finally {
          renderer.setRenderTarget(null);
          renderer.shadowMap.needsUpdate = shadow;
          scene.overrideMaterial = original;
          for (const part of hidden) part.visible = true;
          hidden.length = 0;
        }
      }
      renderer.render(scene, camera);
      renderer.copyFramebufferToTexture(color!);
      quad.render(renderer);
    },
    dispose() {
      color?.dispose();
      depth.dispose();
      quad.dispose();
      material.dispose();
      target.dispose();
    },
  };
}

const plaqueOffsets = [
  new T.Vector3(0, .26, 2.03),
  new T.Vector3(1.35, .31, 2.33),
  new T.Vector3(0, .30, 2.22),
  new T.Vector3(0, .38, 2.14),
];

function makeEnvironment(renderer: T.WebGLRenderer) {
  const pmrem = new T.PMREMGenerator(renderer);
  const studio = new RoomEnvironment();
  try {
    return pmrem.fromScene(studio, .08, .05, 70);
  } finally {
    studio.dispose();
    pmrem.dispose();
  }
}

// Batch repeated structural pieces within each asset. Individual destinations
// keep independent origins, portals and labels for the later integration.
function batchStaticPieces(group: T.Group) {
  group.updateMatrixWorld(true);
  const local = group.matrixWorld.clone().invert();
  const transform = new T.Matrix4();
  const buckets = new Map<string, T.Mesh[]>();
  group.traverse((object) => {
    if (!(object instanceof T.Mesh) || object instanceof T.InstancedMesh) return;
    if (!(object.material instanceof T.MeshStandardMaterial) || object.material.transparent || object.morphTargetInfluences) return;
    const geometry = object.geometry as T.BufferGeometry;
    const key = object.material.uuid + ":" + Object.keys(geometry.attributes).sort().join(",");
    const bucket = buckets.get(key) ?? [];
    bucket.push(object);
    buckets.set(key, bucket);
  });

  for (const meshes of buckets.values()) {
    if (meshes.length < 3) continue;
    const indexed = meshes.some((object) => object.geometry.index !== null);
    const parts = meshes.map((object) => {
      const part = object.geometry.clone();
      if (indexed && !part.index) {
        const count = part.attributes.position.count;
        const indices = count > 65_535 ? new Uint32Array(count) : new Uint16Array(count);
        for (let i = 0; i < count; i++) indices[i] = i;
        part.setIndex(new T.BufferAttribute(indices, 1));
      }
      return part.applyMatrix4(transform.multiplyMatrices(local, object.matrixWorld));
    });
    const combined = mergeGeometries(parts);
    parts.forEach((part) => part.dispose());
    if (!combined) continue;
    for (const object of meshes) {
      object.removeFromParent();
      object.geometry.dispose();
    }
    const batch = new T.Mesh(combined, meshes[0].material);
    batch.matrixAutoUpdate = false;
    batch.castShadow = true;
    batch.receiveShadow = true;
    group.add(batch);
  }
}

export function createAtlas(
  surface: HTMLElement,
  labels: (HTMLElement | null)[],
  onAvailabilityChange: (available: boolean) => void,
  journey: JourneyOptions,
): AtlasRuntime {
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  const gl = renderer.getContext();
  const viewportLimit = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array;
  const maxBufferSide = Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number, viewportLimit[0], viewportLimit[1]);
  const debug = gl.getExtension("WEBGL_debug_renderer_info");
  const gpu = debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : "";
  const software = /swiftshader|llvmpipe|software rasterizer/i.test(gpu);
  const compact = software || matchMedia("(pointer: coarse)").matches || surface.clientWidth < 900;
  renderer.setClearColor(0, 0);
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.shadowMap.enabled = !software;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  const canvas = renderer.domElement;
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.transformOrigin = "left bottom";

  const scene = new T.Scene();
  const fog = new T.FogExp2(0x466871, .015);
  scene.fog = fog;
  const reflection = !software && journey.packedReflections ? atlasReflectionTexture(journey.packedReflections) : null;
  let environment = software || reflection ? null : makeEnvironment(renderer);
  scene.environment = reflection ?? environment?.texture ?? null;
  scene.environmentIntensity = .57;
  const fill = new T.HemisphereLight(0xb2f0dc, 0x243a35, 1.18);
  scene.add(fill);
  const key = new T.DirectionalLight(0xffd29b, 2.45);
  key.position.set(-8, 13, 10);
  key.target.position.set(1, 1.5, -1);
  key.castShadow = true;
  key.shadow.mapSize.setScalar(compact ? 768 : 2048);
  Object.assign(key.shadow.camera, { left: -19, right: 19, top: 21, bottom: -17, near: 1, far: 66 });
  key.shadow.normalBias = .029;
  key.shadow.bias = -.00038;
  key.shadow.radius = 2.1;
  scene.add(key, key.target);
  const rim = new T.DirectionalLight(0x86ffdc, 1.65);
  rim.position.set(-12, 15, -16);
  scene.add(rim);
  const gutter = new T.PointLight(0xffb955, 23, 8, 2);
  gutter.position.set(-.77, .89, 10.35);
  scene.add(gutter);
  const bookRim = new T.PointLight(0x43ddc3, 14, 13, 2);
  bookRim.position.set(-10, 3, 4);
  scene.add(bookRim);
  const entranceLights = new T.Group();
  const lamps = DESTINATIONS.map(({ site: [x, y, z] }, index) => {
    const entrance = new T.PointLight(0xffbe79, 15, 4.1, 2);
    entrance.position.set(x + plaqueOffsets[index].x, y + 1.44, z + 1.91);
    entranceLights.add(entrance);
    return entrance;
  });

  const p = palette();
  if (software) {
    p.gold.metalness = .33;
    p.bronze.metalness = .26;
  }
  const air = atmosphere(scene, compact, software, invalidate);
  const flyGuide = createSkyGuide(scene, batchStaticPieces);
  const world = new T.Group();
  // Removing point lights changes the shader program for every lit material.
  // Keep the same light count through the reveal, even when the islands are hidden.
  scene.add(world, entranceLights);
  const foundations = platforms(world, p);
  const spine = book(scene, p, !compact);
  const bookRest = spine.group.position.clone();
  const bookCenter = new T.Vector3();
  const rotatedCenter = new T.Vector3();
  const uprightBook = new T.Quaternion().setFromEuler(new T.Euler(1.42, -.91, -.09, "YXZ"));
  const restingBook = new T.Quaternion();
  const road = pathway(world, p);
  road.lightRoute(1);
  const havens = buildings(world, p);
  havens.forEach((haven, index) => lamps[index].color.setHex(haven.lightColor));
  const north = compass(world, p);
  const reward = new T.Mesh(
    new T.TorusGeometry(2.83, .031, 6, 60),
    new T.MeshBasicMaterial({ color: 0xffda86, transparent: true, opacity: 0, depthWrite: false }),
  );
  reward.visible = false;
  for (const asset of [foundations, ...spine.batches, road.group, ...havens.map(({ group }) => group), north]) {
    batchStaticPieces(asset);
    asset.traverse((object) => {
      if (object instanceof T.Mesh && object.material instanceof T.MeshStandardMaterial) {
        object.castShadow = true;
        object.receiveShadow = true;
      }
    });
  }
  north.add(reward);

  const camera = new T.PerspectiveCamera(VIEW.fov, 1, .3, 330);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = false;
  controls.enablePan = false;
  controls.minDistance = 18;
  controls.maxDistance = 55;
  controls.minPolarAngle = .64;
  controls.maxPolarAngle = 1.48;
  controls.minAzimuthAngle = -.67;
  controls.maxAzimuthAngle = .67;
  controls.rotateSpeed = .56;
  controls.zoomSpeed = .65;

  const anchors = DESTINATIONS.map((destination, index) => new T.Vector3(...destination.site).add(plaqueOffsets[index]));
  const centers = anchors.map(() => new T.Vector3());
  const homeEye = new T.Vector3(...VIEW.eye);
  const homeTarget = new T.Vector3(...VIEW.target);
  const introEye = new T.Vector3(1.05, 7.35, 24);
  const introTarget = new T.Vector3(2.65, .54, 8.25);
  const target = homeTarget.clone();
  const projected = new T.Vector3();
  const viewDirection = new T.Vector3();
  const ray = new T.Raycaster();
  const pointer = new T.Vector2();
  scene.updateMatrixWorld(true);
  const boxes = havens.map(({ group }) => new T.Box3().setFromObject(group));
  const meshes = havens.map(({ group }) => {
    const pickable: T.Mesh[] = [];
    group.traverse((object) => { if (object instanceof T.Mesh) pickable.push(object); });
    return pickable;
  });
  const compassAngle = north.rotation.y;
  let focusPass: ReturnType<typeof makeFocusPass> | undefined;
  let selected = -1;
  let hovered = -1;
  let recommended = -1;
  let previousOverview: AtlasOverview | null = null;
  const landmarkEnergy = new Float32Array(havens.length);
  let reduced = false;
  let paused = false;
  let restoring = false;
  let ambienceUntil = 0;
  let lastFrame = 0;
  let atmosphereTime = 0;
  let masteredAt: number | null = null;
  let introElapsed: number | null = null;
  let introStarts: { x: number; y: number }[] | null = null;
  let introSweep = NaN;
  let introFocus = NaN;
  let introDistance = NaN;
  let lastMotionFrame = 0;
  const motionQuality = { level: 0, slowFrames: 0, stableFrames: 0 };
  let motionScale = 1;
  let labelsDirty = true;
  const positions = anchors.map((_, index) => ({ index, x: 0, y: 0 }));
  const markerStyles = anchors.map(() => ({ x: NaN, y: NaN, reveal: NaN, glow: NaN }));
  let warming = true;
  let introRequested = false;
  let warmupTimer: number | undefined;
  let resolveReady!: (available: boolean) => void;
  const ready = new Promise<boolean>((resolve) => { resolveReady = resolve; });
  let presented = false;
  let width = 0;
  let height = 0;
  let pinWidth = 0;
  let pinHeight = 0;
  let profileRise = 1;
  let shadowProfile = 0;
  let motionResolution = Infinity;
  const viewport = new T.Vector2();
  let orbiting = false;
  let flight: { elapsed: number; fromEye: T.Vector3; fromTarget: T.Vector3; toEye: T.Vector3; toTarget: T.Vector3 } | null = null;
  let press: { id: number; x: number; y: number } | null = null;
  let coarse = false;
  let queued = 0;
  let disposed = false;
  const textures = dressAtlas(renderer,
    { stone: p.stone, paving: road.paving, cover: spine.cover },
    { compact, software }, invalidate);
  scene.traverse((part) => {
    if (part instanceof T.Mesh && part.material instanceof T.MeshStandardMaterial) {
      air.applyWeather(part.material);
    }
  });

  function aim(eye: T.Vector3, look: T.Vector3) {
    camera.position.copy(eye);
    target.copy(look);
    camera.lookAt(target);
    labelsDirty = true;
  }

  function revealEnvironment(reveal: ReturnType<typeof atlasBookEntrance>) {
    const rise = reveal.islands;
    air.setWorldReveal(reveal.cover);
    world.visible = rise > 0;
    world.scale.set(1, profileRise, 1);
    world.position.y = -3.2 * (1 - rise);
    entranceLights.scale.copy(world.scale);
    entranceLights.position.copy(world.position);
    // Keep the foot of the causeway at the book as its far end rises with the islands.
    const roadLift = -world.position.y / profileRise;
    road.group.position.y = roadLift;
    road.group.scale.y = 1 - roadLift / ROUTE[ROUTE.length - 1][1];
    havens.forEach(({ group }, index) => {
      const settle = T.MathUtils.smootherstep(rise, index * .07, .86 + index * .04);
      group.position.y = DESTINATIONS[index].site[1] - .42 * (1 - settle);
    });
    const light = reveal.road;
    road.lightRoute(light);
    const wick = reveal.cover;
    gutter.intensity = 12 + wick * (11 + 20 * Math.sin(Math.PI * light));
  }

  function markCinematicPhase(phase: string) {
    if (surface.dataset.atlasCinematic !== phase) surface.dataset.atlasCinematic = phase;
  }

  function applyBookEntrance(elapsed: number) {
    const cue = atlasBookEntrance(elapsed);
    const flight = atlasCloudFlight(elapsed);
    markCinematicPhase(cue.phase);
    spine.unfold(cue.cover, cue.page);
    spine.group.quaternion.copy(uprightBook).slerp(restingBook, cue.tilt);
    // Keep the center of the bound volume on the flight curve as it tilts.
    // The offset falls to zero at the original Atlas book anchor.
    bookCenter.copy(CLOSED_BOOK_CENTER).multiply(spine.group.scale);
    rotatedCenter.copy(bookCenter).applyQuaternion(spine.group.quaternion);
    const approach = 1 - cue.lift;
    spine.group.position.set(
      bookRest.x - 4 * approach + .8 * Math.sin(Math.PI * cue.lift),
      bookRest.y - 12.4 * approach,
      bookRest.z + 2.5 * approach,
    ).add(bookCenter).sub(rotatedCenter);
    revealEnvironment(cue);
    air.setBookPassage(bookCenter.copy(rotatedCenter).multiplyScalar(1 - cue.cover).add(spine.group.position), cue.wake);
    if (flight.distance > 0) {
      introSweep = NaN;
      const { distance, steer, roll } = flight;
      camera.position.copy(introEye);
      camera.position.x += 1.85 * distance - 1.25 * steer;
      camera.position.y -= .7 * distance + .65 * steer;
      camera.position.z += 5.4 * distance;
      target.copy(introTarget);
      target.y += .45 * steer - .75 * distance;
      camera.lookAt(target);
      camera.rotateZ(-roll);
    } else {
      applyIntro(ATLAS_REVEAL_MS * cue.view);
    }
  }

  function settleBookEntrance() {
    spine.group.position.copy(bookRest);
    spine.group.quaternion.identity();
    spine.unfold(1, 1);
    air.setBookPassage(null, 0);
    revealEnvironment(atlasBookEntrance(ATLAS_BOOK_ENTRANCE_MS));
    labelsDirty = true;
  }

  function applyIntro(elapsed: number, moveCamera = true) {
    const progress = Math.min(1, elapsed / ATLAS_REVEAL_MS);
    if (!moveCamera) return;
    const sweep = T.MathUtils.smootherstep(progress, .12, .96);
    const framing = atlasIntroFraming(elapsed, sweep);
    if (introSweep === sweep && introFocus === framing.focus && introDistance === framing.distance) return;
    introSweep = sweep;
    introFocus = framing.focus;
    introDistance = framing.distance;
    camera.position.lerpVectors(introEye, homeEye, sweep);
    camera.position.y += Math.sin(Math.PI * sweep) * 1.25;
    target.lerpVectors(introTarget, homeTarget, sweep);
    // Frame the upper roofs below the title as the book opens on tall screens.
    target.y += (camera.aspect < 1.12 ? 3.5 : 1.45) * Math.sin(sweep * Math.PI);
    // Move the focus off the book and toward the center of all four entrances.
    target.x += framing.focus * (camera.aspect <= .58 ? 2.0 : 1.55);
    target.y += framing.focus * (camera.aspect <= .58 ? .85 : 1.05);
    camera.position.sub(target).multiplyScalar(framing.distance).add(target);
    camera.lookAt(target);
    camera.rotateZ(-.051 * Math.sin(sweep * Math.PI));
    labelsDirty = true;
  }

  function draw(now: number) {
    queued = 0;
    if (disposed || paused || document.hidden) return;
    const introMoving = introElapsed !== null;
    const moving = introMoving || flight !== null;
    const interactive = moving || orbiting;
    const frameGap = lastMotionFrame ? Math.max(0, now - lastMotionFrame) : 0;
    const delta = cinematicDelta(lastMotionFrame, now, software);
    lastMotionFrame = interactive ? now : 0;
    if (interactive && !software) motionScale = sampleAtlasMotion(motionQuality, frameGap);
    if (introElapsed !== null) {
      const inEntrance = introElapsed < 0;
      introElapsed += atlasIntroStep(introElapsed, frameGap, software ? 160 : 50);
      if (inEntrance && introElapsed >= 0) {
        settleBookEntrance();
        markCinematicPhase("markers");
        introElapsed = ATLAS_REVEAL_MS;
        renderer.shadowMap.needsUpdate ||= shadowProfile !== profileRise;
      }
      if (introElapsed >= ATLAS_INTRO_MS) finishIntro();
      else if (introElapsed < 0) applyBookEntrance(ATLAS_BOOK_ENTRANCE_MS + introElapsed);
      else applyIntro(introElapsed);
    }
    if (flight) {
      flight.elapsed += delta;
      const time = T.MathUtils.smootherstep(flight.elapsed, 0, ATLAS_FOCUS_MS);
      camera.position.lerpVectors(flight.fromEye, flight.toEye, time);
      target.lerpVectors(flight.fromTarget, flight.toTarget, time);
      camera.lookAt(target);
      labelsDirty = true;
      if (time === 1) {
        flight = null;
        if (selected === -1) {
          previousOverview = null;
          enterOrbit();
        }
      }
    }
    const atmospheric = !reduced && (interactive || now < ambienceUntil || !software);
    const frameSeconds = Math.min(.072, (now - (lastFrame || now)) / 1000);
    if (!reduced) atmosphereTime = atlasAtmosphereTime(now);
    lastFrame = now;
    air.moveLandscape(atmosphereTime);
    road.lightTime.value = atmosphereTime;
    camera.updateMatrixWorld();
    air.moveClouds(atmosphereTime, frameSeconds, reduced);
    air.sky.update(camera, homeEye, homeTarget, atmosphereTime, reduced);
    north.rotation.y = compassAngle + Math.sin(atmosphereTime * .78) * .16;
    if (masteredAt !== null) {
      const pulse = reduced ? 1 : Math.min(1, (now - masteredAt) / 790);
      reward.scale.setScalar(1 + .19 * Math.sin(Math.PI * pulse));
      reward.material.opacity = .65 + .35 * Math.sin(Math.PI * pulse);
    }
    const lightEase = atmospheric ? 1 - Math.exp(-22 * frameSeconds) : 1;
    const elapsed = introElapsed;
    const markerFrames = elapsed !== null && elapsed >= ATLAS_REVEAL_MS
      ? havens.map((_, index) => atlasIntroMarker(elapsed, index))
      : null;
    flyGuide(camera, elapsed, anchors, profileRise,
      markerFrames?.reduce((strongest, frame) => Math.max(strongest, frame.glow), 0) ?? 0);
    havens.forEach((haven, index) => {
      const strength = index === selected ? 1 : index === hovered ? .9 : index === recommended ? .66 : .34;
      const marker = markerFrames?.[index];
      const arrival = elapsed === null ? strength
        : marker?.stage === "landed" ? Math.max(strength, marker.glow) : .12;
      const energy = T.MathUtils.lerp(landmarkEnergy[index], arrival, lightEase);
      landmarkEnergy[index] = energy;
      if (world.visible) {
        haven.setLighting(energy, atmosphereTime, air.daylight.value > 0);
      }
      lamps[index].intensity = world.visible ? 15 + 21 * energy : 0;
    });
    try {
      syncResolution(interactive);
      renderScene();
      if (air.sky.mesh.visible && canvas.dataset.atlasSky !== "live") canvas.dataset.atlasSky = "live";
      if (restoring) {
        restoring = false;
        onAvailabilityChange(true);
      }
      if (!presented) {
        presented = true;
        // The first render may compile shaders while the canvas is still hidden.
        lastMotionFrame = 0;
        resolveReady(true);
      }
    } catch {
      renderFailed();
      return;
    }
    if (markerFrames || (introElapsed === null && labelsDirty)) projectLabels(markerFrames);
    // Let the browser pace both the flight and the live landscape on vsync.
    // A timer here adds a second wait on top of the next animation frame.
    if (introElapsed !== null || flight || orbiting || now < ambienceUntil || atmospheric) invalidate();
  }

  function renderScene() {
    air.volume.render(renderer, camera, world, viewport,
      introElapsed !== null || !!flight || orbiting, reduced ? -1 : atmosphereTime);
    const updatesShadows = renderer.shadowMap.enabled && renderer.shadowMap.needsUpdate;
    if (focusPass && selected >= 0 && !flight && !reduced) {
      camera.getWorldDirection(viewDirection);
      focusPass.render(projected.subVectors(centers[selected], camera.position).dot(viewDirection));
    } else {
      renderer.render(scene, camera);
    }
    if (updatesShadows) shadowProfile = introElapsed === null || introElapsed >= ATLAS_REVEAL_MS ? profileRise : 0;
  }

  function renderFailed() {
    paused = true;
    restoring = false;
    delete canvas.dataset.atlasSky;
    finishIntro();
    resolveReady(false);
    onAvailabilityChange(false);
  }

  function updateLabelPositions() {
    labelsDirty = false;
    camera.updateMatrixWorld();
    world.updateWorldMatrix(true, false);
    const edgeX = pinWidth / 2 + 10;
    const minY = Math.min(130, height * .31) + pinHeight / 2;
    const maxY = height - 44;
    const labelSpacing = pinHeight + 6;
    const narrowOverview = width / height <= .58 && selected < 0;
    for (const point of positions) {
      const { index } = point;
      projected.copy(anchors[index]).applyMatrix4(world.matrixWorld).project(camera);
      const examBesidePortal = selected < 0 && DESTINATIONS[index].id === "exam";
      const shiftX = examBesidePortal ? pinWidth / 2 + (narrowOverview ? 25 : Math.max(36, height * .065)) : 0;
      const shiftY = examBesidePortal ? -17 : DESTINATIONS[index].id === "revision" ? (narrowOverview ? 22 : 17) : 9;
      point.x = T.MathUtils.clamp((projected.x + 1) * width / 2 - shiftX, edgeX, width - edgeX);
      point.y = T.MathUtils.clamp((1 - projected.y) * height / 2 + shiftY, minY, maxY);
    }
    if (selected < 0) {
      positions.sort((a, b) => a.y - b.y || a.index - b.index);
      for (const [i, point] of positions.entries()) {
        for (let before = 0; before < i; before++) {
          const other = positions[before];
          if (Math.abs(other.x - point.x) < pinWidth + 6) point.y = Math.max(point.y, other.y + labelSpacing);
        }
      }
      for (let i = positions.length - 1; i >= 0; i--) {
        const point = positions[i];
        point.y = Math.min(point.y, maxY);
        for (let after = i + 1; after < positions.length; after++) {
          const other = positions[after];
          if (Math.abs(other.x - point.x) < pinWidth + 6) point.y = Math.min(point.y, other.y - labelSpacing);
        }
      }
    }
  }

  function projectLabels(intro: ReturnType<typeof atlasIntroMarker>[] | null = null) {
    if (intro && !introStarts) {
      const tray = labels[0]?.parentElement;
      if (!tray || surface.parentElement?.dataset.atlas !== "ready" || !surface.parentElement.dataset.intro) return;
      // Layout offsets ignore the animated translation applied to each marker.
      const left = tray.offsetLeft;
      const top = tray.offsetTop;
      introStarts = labels.map((label) => ({
        x: left + (label ? label.offsetLeft + label.offsetWidth / 2 : 0),
        y: top + (label ? label.offsetTop + label.offsetHeight / 2 : 0),
      }));
    }
    if (labelsDirty) updateLabelPositions();
    for (const { index, x, y } of positions) {
      const label = labels[index];
      if (!label) continue;
      const frame = intro?.[index];
      const start = introStarts?.[index];
      if (frame && start) {
        if (label.dataset.introStage !== frame.stage) label.dataset.introStage = frame.stage;
        if (frame.stage === "waiting") continue;
        // On a narrow screen the flight from the bottom tray can cross an
        // earlier stop. In that case descend from the portal with the guide.
        const blocked = frame.stage === "traveling" && positions.some(other =>
          other.index < index && other.y >= y && other.y < start.y + pinHeight + 6
          && other.x > Math.min(start.x, x) - pinWidth - 6 && other.x < Math.max(start.x, x) + pinWidth + 6);
        const lift = Math.sin(Math.PI * frame.travel) * Math.min(42, Math.abs(y - start.y) * .16 + 8);
        const dx = (x - start.x) * (blocked ? 1 : frame.travel);
        const dy = blocked ? y - start.y - 32 * (1 - frame.travel) : (y - start.y) * frame.travel - lift;
        const reveal = Math.min(1, frame.travel * 12);
        const glow = Math.round(frame.glow * 32);
        const cache = markerStyles[index];
        if (cache.x !== dx) label.style.setProperty("--intro-x", dx + "px");
        if (cache.y !== dy) label.style.setProperty("--intro-y", dy + "px");
        if (cache.reveal !== reveal) label.style.setProperty("--intro-reveal", String(reveal));
        if (cache.glow !== glow) label.style.setProperty("--intro-glow", glow + "%");
        cache.x = dx;
        cache.y = dy;
        cache.reveal = reveal;
        cache.glow = glow;
      } else {
        label.style.setProperty("--atlas-x", x + "px");
        label.style.setProperty("--atlas-y", y + "px");
      }
    }
  }

  function invalidate() {
    if (!warming && !disposed && !paused && !document.hidden && !queued) queued = requestAnimationFrame(draw);
  }

  function syncResolution(moving: boolean) {
    if (!width || !height) return;
    const native = atlasPixelRatio(width, height, devicePixelRatio, maxBufferSide,
      { software, compact: coarse, moving: false, motionScale: 1 });
    const fullWidth = Math.floor(width * native), fullHeight = Math.floor(height * native);
    if (canvas.width !== fullWidth || canvas.height !== fullHeight) {
      renderer.setSize(fullWidth, fullHeight, false);
      viewport.set(0, 0);
    }
    // Keep the GPU allocation stable. Reduce only the rendered rectangle on
    // sustained overload, then restore 1:1 pixels as soon as the camera rests.
    if (!moving) motionResolution = Infinity;
    else {
      const desired = atlasPixelRatio(width, height, devicePixelRatio, maxBufferSide,
        { software, compact: coarse, moving, motionScale });
      motionResolution = Math.min(motionResolution, desired);
    }
    const ratio = Math.min(native, motionResolution);
    const w = Math.max(1, Math.floor(width * ratio)), h = Math.max(1, Math.floor(height * ratio));
    if (viewport.x === w && viewport.y === h) return;
    viewport.set(w, h);
    renderer.setViewport(0, 0, w, h);
    canvas.style.transform = ratio === native ? "" : `scale(${fullWidth / w},${fullHeight / h})`;
  }

  function resize() {
    width = surface.clientWidth;
    height = surface.clientHeight;
    if (!width || !height) return;
    labelsDirty = true;
    introStarts = null;
    introSweep = NaN;
    pinWidth = labels[0]?.offsetWidth || 120;
    pinHeight = labels[0]?.offsetHeight || 48;
    const framing = overviewCamera(width, height);
    const newPose = !homeEye.equals(projected.set(...framing.eye)) || profileRise !== framing.rise;
    const aspectChanged = Math.abs(camera.aspect - width / height) > .02;
    homeEye.set(...framing.eye);
    homeTarget.set(...framing.target);
    profileRise = framing.rise;
    const portrait = width / height <= .58;
    air.volume.resize(width, height);
    spine.group.scale.x = portrait ? .95 : 1;
    introEye.set(portrait ? -.5 : 1.05, portrait ? 6.2 : 7.35, portrait ? 20.6 : 24);
    introTarget.x = width / height < 1 ? 3.3 : 2.65;
    camera.aspect = width / height;
    camera.fov = framing.fov;
    camera.updateProjectionMatrix();
    coarse = matchMedia("(pointer: coarse)").matches || width < 900;
    motionResolution = Infinity;
    if (coarse && focusPass) {
      focusPass.dispose();
      focusPass = undefined;
    }
    if (introElapsed === null) {
      world.scale.y = profileRise;
      entranceLights.scale.copy(world.scale);
      updateLandmarkBounds();
      if (newPose) renderer.shadowMap.needsUpdate = true;
    }
    if (introElapsed === null && selected < 0 && !flight && newPose) {
      aim(homeEye, homeTarget);
      enterOrbit();
    }
    if (selected >= 0 && aspectChanged && !reduced) {
      const { eye, look } = focusPose(selected);
      flight = null;
      aim(eye, look);
    }
    invalidate();
  }

  function enterOrbit() {
    controls.target.copy(target);
    controls.enabled = true;
    controls.update();
  }

  function orbitChanged() {
    labelsDirty = true;
    invalidate();
  }

  function playIntro() {
    if (reduced || paused || introElapsed !== null) return;
    if (warming) {
      introRequested = true;
      return;
    }
    flight = null;
    selected = hovered = -1;
    previousOverview = null;
    introElapsed = -ATLAS_BOOK_ENTRANCE_MS;
    introStarts = null;
    introSweep = NaN;
    for (const [index, label] of labels.entries()) {
      if (!label) continue;
      markerStyles[index] = { x: NaN, y: NaN, reveal: NaN, glow: NaN };
      delete label.dataset.introStage;
      label.style.removeProperty("--intro-x");
      label.style.removeProperty("--intro-y");
      label.style.removeProperty("--intro-reveal");
      label.style.removeProperty("--intro-glow");
    }
    lastMotionFrame = 0;
    controls.enabled = false;
    applyBookEntrance(0);
    invalidate();
    journey.onIntroChange(true);
  }

  function finishIntro(moveCamera = true) {
    introRequested = false;
    if (introElapsed === null) return;
    settleBookEntrance();
    delete surface.dataset.atlasCinematic;
    introElapsed = null;
    introStarts = null;
    lastMotionFrame = 0;
    applyIntro(ATLAS_INTRO_MS, moveCamera);
    updateLandmarkBounds();
    renderer.shadowMap.needsUpdate ||= shadowProfile !== profileRise;
    if (moveCamera) enterOrbit();
    projectLabels();
    invalidate();
    journey.onIntroChange(false);
  }

  function reset() {
    finishIntro();
    selected = hovered = -1;
    previousOverview = null;
    flight = null;
    aim(homeEye, homeTarget);
    enterOrbit();
    projectLabels();
    invalidate();
  }

  function updateLandmarkBounds() {
    world.updateWorldMatrix(true, true);
    havens.forEach(({ group }, index) => {
      boxes[index].setFromObject(group);
      boxes[index].getCenter(centers[index]);
    });
  }

  function focusPose(index: number) {
    const site = centers[index];
    if (!site) return { eye: homeEye.clone(), look: homeTarget.clone() };
    const wide = camera.aspect >= 1.12;
    const halfView = Math.tan(T.MathUtils.degToRad(camera.fov / 2));
    const size = boxes[index].getSize(projected);
    const distance = size.z * .65 + Math.max(size.x / (halfView * camera.aspect * (wide ? .72 : 1.5)),
      size.y / (halfView * (wide ? 1.12 : .86)));
    return {
      look: site.clone().add(new T.Vector3(wide ? -distance * halfView * .3 : 0,
        wide ? .16 : -distance * halfView * .14, 0)),
      eye: site.clone().add(new T.Vector3(wide ? 2.6 : -.9, 2.52, distance)),
    };
  }

  function currentOverview(home = false): AtlasOverview {
    return {
      eye: (home ? homeEye : camera.position).toArray(),
      target: (home ? homeTarget : target).toArray(),
      aspect: camera.aspect,
    };
  }

  function overviewPose(view: AtlasOverview | null) {
    const valid = view && Math.abs(view.aspect - camera.aspect) < .12;
    return {
      eye: valid ? new T.Vector3(...view.eye) : homeEye.clone(),
      look: valid ? new T.Vector3(...view.target) : homeTarget.clone(),
    };
  }

  function readOverview() {
    return previousOverview ?? currentOverview(introElapsed !== null);
  }

  function restoreOverview(view: AtlasOverview) {
    const pose = overviewPose(view);
    aim(pose.eye, pose.look);
    enterOrbit();
    projectLabels();
    invalidate();
  }

  function focus(id: Destination | null) {
    const next = id === null ? -1 : DESTINATIONS.findIndex((destination) => destination.id === id);
    if (selected === next) return;
    if (id && selected < 0) previousOverview ??= currentOverview(introElapsed !== null);
    finishIntro(false);
    selected = next;
    labelsDirty = true;
    hovered = -1;
    const { eye: toEye, look: toTarget } = !id || reduced ? overviewPose(previousOverview) : focusPose(next);
    const wide = camera.aspect >= 1.12;
    if (id && wide && !coarse && !software && !reduced && !focusPass && renderer.extensions.has("EXT_color_buffer_float")) {
      focusPass = makeFocusPass(renderer, scene, camera);
    }
    controls.enabled = false;
    if (reduced) {
      aim(toEye, toTarget);
      flight = null;
      if (!id) {
        previousOverview = null;
        enterOrbit();
      }
    } else {
      lastMotionFrame = 0;
      flight = { elapsed: 0, fromEye: camera.position.clone(), fromTarget: target.clone(), toEye, toTarget };
      ambienceUntil = performance.now() + 1140;
    }
    invalidate();
  }

  function highlight(id: Destination | null) {
    const next = DESTINATIONS.findIndex((destination) => destination.id === id);
    if (next === hovered) return;
    hovered = next;
    ambienceUntil = performance.now() + 850;
    invalidate();
  }

  function recommend(id: Destination) {
    recommended = DESTINATIONS.findIndex((destination) => destination.id === id);
    invalidate();
  }

  function markMastered(mastered: boolean) {
    if (mastered === reward.visible) return;
    reward.visible = mastered;
    masteredAt = mastered ? performance.now() : null;
    if (mastered) ambienceUntil = performance.now() + 820;
    invalidate();
  }

  function preferences(daylight: boolean, reducedMotion: boolean) {
    air.daylight.value = Number(daylight);
    air.starField.visible = !daylight;
    air.setCloudDaylight(daylight);
    fill.intensity = daylight ? 1.40 : .97;
    fill.color.setHex(daylight ? 0xe2f4ff : 0x9bbfee);
    fill.groundColor.setHex(daylight ? 0x69969e : 0x23304c);
    fog.color.setHex(daylight ? 0xaccfe0 : 0x31517a);
    fog.density = daylight ? .012 : .014;
    key.color.setHex(daylight ? 0xffebc9 : 0xffd29b);
    key.intensity = daylight ? 2.25 : 1.38;
    rim.color.setHex(daylight ? 0xfff1d4 : 0x75caff);
    rim.intensity = daylight ? 3.05 : 2.35;
    scene.environmentIntensity = daylight ? .54 : .39;
    spine.cover.color.setHex(daylight ? 0x309684 : 0x208d80);
    renderer.toneMappingExposure = daylight ? 1.09 : 1.02;
    reduced = reducedMotion;
    if (reduced) {
      finishIntro();
      if (flight) {
        const pose = overviewPose(previousOverview);
        aim(pose.eye, pose.look);
        flight = null;
        if (selected === -1) {
          previousOverview = null;
          enterOrbit();
        }
      }
    }
    invalidate();
  }

  function hitTest(event: PointerEvent) {
    const bounds = surface.getBoundingClientRect();
    pointer.set((event.clientX - bounds.x) / bounds.width * 2 - 1, 1 - (event.clientY - bounds.y) / bounds.height * 2);
    ray.setFromCamera(pointer, camera);
    let nearest = Infinity;
    let hit = -1;
    boxes.forEach((box, index) => {
      if (!ray.ray.intersectsBox(box)) return;
      const distance = ray.intersectObjects(meshes[index], false)[0]?.distance ?? Infinity;
      if (distance < nearest) {
        nearest = distance;
        hit = index;
      }
    });
    return DESTINATIONS[hit]?.id ?? null;
  }

  function pointerDown(event: PointerEvent) {
    if (event.isPrimary && event.button === 0) press = { id: event.pointerId, x: event.clientX, y: event.clientY };
  }

  function pointerUp(event: PointerEvent) {
    if (press?.id !== event.pointerId) return;
    const start = press;
    press = null;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8 || introElapsed !== null) return;
    const hit = hitTest(event);
    if (hit) journey.onSelect(hit);
  }

  function pointerMove(event: PointerEvent) {
    if (!reduced && event.isPrimary) {
      const bounds = surface.getBoundingClientRect();
      if (bounds.width && bounds.height) {
        air.field.point((event.clientX - bounds.x) / bounds.width, 1 - (event.clientY - bounds.y) / bounds.height,
          atlasAtmosphereTime(event.timeStamp));
        ambienceUntil = performance.now() + 1140;
        invalidate();
      }
    }
    if (press || event.pointerType !== "mouse" || introElapsed !== null || flight) return;
    const hit = hitTest(event);
    canvas.style.cursor = hit ? "pointer" : "";
    highlight(hit);
  }

  function clearPointer() {
    press = null;
    air.field.release();
    canvas.style.cursor = "";
    highlight(null);
  }

  function contextLost(event: Event) {
    event.preventDefault();
    renderFailed();
  }

  function visibilityChanged() {
    lastMotionFrame = 0;
    lastFrame = 0;
    invalidate();
  }

  function present() {
    window.clearTimeout(warmupTimer);
    warming = false;
    if (disposed || paused) return;
    try {
      if (introRequested && !reduced) {
        if (!software) {
          // Upload the settled world before revealing the live Atlas. Shader
          // compilation alone leaves the geometry upload for its first reveal.
          // Use the actual screen program variants. A separate linear target
          // recompiles every material and never warms the display shaders.
          renderer.setViewport(0, 0, 32, 32);
          renderer.setScissor(0, 0, 32, 32);
          renderer.setScissorTest(true);
          try {
            air.volume.render(renderer, camera, world);
            renderer.render(scene, camera);
            shadowProfile = profileRise;
          } finally {
            renderer.setScissorTest(false);
            viewport.set(0, 0);
          }
        }
        playIntro();
      }
      invalidate();
    } catch {
      renderFailed();
    }
  }

  function contextRestored() {
    viewport.set(0, 0);
    air.volume.reset();
    focusPass?.dispose();
    focusPass = undefined;
    environment?.dispose();
    environment = software || reflection ? null : makeEnvironment(renderer);
    scene.environment = reflection ?? environment?.texture ?? null;
    shadowProfile = 0;
    renderer.shadowMap.needsUpdate = true;
    paused = false;
    restoring = true;
    invalidate();
  }

  surface.appendChild(canvas);
  canvas.addEventListener("webglcontextlost", contextLost);
  canvas.addEventListener("webglcontextrestored", contextRestored);
  canvas.addEventListener("pointerdown", pointerDown);
  canvas.addEventListener("pointerup", pointerUp);
  canvas.addEventListener("pointermove", pointerMove);
  canvas.addEventListener("pointerleave", clearPointer);
  canvas.addEventListener("pointercancel", clearPointer);
  document.addEventListener("visibilitychange", visibilityChanged);
  controls.addEventListener("change", orbitChanged);
  controls.addEventListener("start", () => { orbiting = true; });
  controls.addEventListener("end", () => { orbiting = false; invalidate(); });
  const observer = new ResizeObserver(resize);
  observer.observe(surface);
  window.addEventListener("resize", invalidate);
  resize();
  settleBookEntrance();
  reset();
  renderer.shadowMap.needsUpdate = true;
  const shaderWarmup = !software && renderer.extensions.has("KHR_parallel_shader_compile")
    ? renderer.compileAsync(scene, camera)
    : Promise.resolve();
  const warmupLimit = new Promise<void>((resolve) => { warmupTimer = window.setTimeout(resolve, 900); });
  const warmup = Promise.race([Promise.all([textures, air.textures, shaderWarmup]), warmupLimit]);
  void warmup.then(present, present);

  return {
    ready,
    reset,
    focus,
    highlight,
    recommend,
    readOverview,
    restoreOverview,
    markMastered,
    preferences,
    playIntro,
    finishIntro,
    dispose() {
      disposed = true;
      delete surface.dataset.atlasCinematic;
      window.clearTimeout(warmupTimer);
      resolveReady(false);
      if (queued) cancelAnimationFrame(queued);
      observer.disconnect();
      window.removeEventListener("resize", invalidate);
      controls.removeEventListener("change", orbitChanged);
      controls.dispose();
      canvas.removeEventListener("pointerdown", pointerDown);
      canvas.removeEventListener("pointerup", pointerUp);
      canvas.removeEventListener("pointermove", pointerMove);
      canvas.removeEventListener("pointerleave", clearPointer);
      canvas.removeEventListener("pointercancel", clearPointer);
      document.removeEventListener("visibilitychange", visibilityChanged);
      canvas.removeEventListener("webglcontextlost", contextLost);
      canvas.removeEventListener("webglcontextrestored", contextRestored);
      const released = new Set<T.Material | T.Texture | T.BufferGeometry>();
      scene.traverse((object) => {
        if (object instanceof T.Mesh || object instanceof T.Points || object instanceof T.Sprite) {
          if ("geometry" in object && object.geometry && !released.has(object.geometry)) {
            object.geometry.dispose();
            released.add(object.geometry);
          }
          for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
            if (released.has(material)) continue;
            for (const value of Object.values(material)) {
              if (value instanceof T.Texture && !released.has(value)) {
                value.dispose();
                released.add(value);
              }
            }
            material.dispose();
            released.add(material);
          }
        }
      });
      environment?.dispose();
      reflection?.dispose();
      air.field.uniforms.cloudFlow.value.dispose();
      air.cloudMap.dispose();
      air.volume.dispose();
      focusPass?.dispose();
      key.shadow.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
