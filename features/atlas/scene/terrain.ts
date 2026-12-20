import * as T from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import type { createCloudVolume } from "./cloudVolume";
import { DESTINATIONS, type Point } from "./layout";
import { material, mesh, randomFor, rod, type Palette } from "./primitives";
import { waterfalls } from "./waterfalls";

function rockShelf(parent: T.Object3D, rocky: T.Material, position: Point, size: Point, seed: number) {
  const random = randomFor(seed);
  const count = size[0] > 2 ? 72 : 36;
  const points: number[] = [];
  const colors: number[] = [];
  const uv: number[] = [];
  const indices: number[] = [];
  const ridges = Array.from({ length: count }, () => .95 + .10 * random());
  const stone = new T.Color(0x98948a);
  const limestone = new T.Color(0xb2a695);
  const vegetation = new T.Color(0x78905a);
  const moss = new T.Color(0x526344);
  const tone = new T.Color();
  const angleOffset = random() * 5;
  const tilt = (random() - .5) * .29;
  // Broad, staggered beds form a single cliff body below each grass shelf.
  const layers = [[0,-1.03],[.30,-1.1],[.49,-.97],[.62,-.81],[.66,-.67],[.76,-.59],
    [.72,-.53],[.83,-.40],[.89,-.30],[.84,-.25],[.95,-.18],[.93,-.12],
    [1,-.076],[.94,0],[.73,.024],[.45,.041],[.21,.056],[0,.06]];
  layers.forEach(([scale, elevation], layer) => {
    for (let i = 0; i <= count; i++) {
      const idx = i % count;
      const angle = idx * Math.PI * 2 / count;
      const erosion = .52 * Math.sin(angle * 5 + angleOffset + elevation * 2.7) +
        .31 * Math.sin(angle * 9 - elevation * 3.8 + seed) + .17 * Math.sin(angle * 17 + seed);
      const bed = elevation * 37 + angle * 3 + erosion * 2.5;
      const seam = .5 + .5 * Math.cos(bed);
      const incision = Math.cos(angle * 13 + angleOffset + 2.8 * elevation + .7 * Math.sin(angle * 4));
      const fracture = Math.pow(.5 + .5 * incision, 9);
      const profile = scale * (ridges[idx] + erosion * .08) * (1 + .09 * Math.sin(angle * 3 + seed));
      const edge = layer >= layers.length - 5;
      const strata = Math.sin(angle * 2 + angleOffset) * .096 + erosion * .088;
      const height = size[1] * (elevation + scale * strata * (edge ? .23 : 1)) +
        (random() - .5) * (edge ? .03 : .065) * scale;
      const cut = profile * (1 - fracture * (edge ? .02 : .075));
      const localX = size[0] * (Math.cos(angle) * cut + elevation * tilt);
      const localZ = Math.sin(angle) * size[2] * cut;
      points.push(localX, height, localZ);
      const shade = .84 + random() * .12 + erosion * .13;
      const grass = T.MathUtils.smoothstep(elevation, -.26, .028);
      tone.copy(stone).lerp(limestone, seam * .29).lerp(moss, grass * .72 + seam * .09);
      tone.lerp(vegetation, grass * .58 * (1 - fracture));
      tone.multiplyScalar(shade * (.60 + .40 * T.MathUtils.smoothstep(elevation, -1.1, -.24)) *
        (.77 + .23 * seam) * (1 - fracture * .24));
      colors.push(tone.r, tone.g, tone.b);
      // Wrap the cliff face, then project onto the surface of the grassy cap.
      // Otherwise all the normal and color details pinch at the last ring.
      const planar = T.MathUtils.smoothstep(elevation, -.10, .015);
      uv.push(
        T.MathUtils.lerp(i / count * (size[0] * .82 + 1), .46 * localX + .13 * localZ, planar) + angleOffset * .33,
        T.MathUtils.lerp(elevation * Math.max(1.15, size[1] * .72) + erosion * .07, .45 * localZ, planar) + angleOffset,
      );
      if (layer && i) {
        const a = layer * (count + 1) + i;
        indices.push(a, a - count - 2, a - 1, a, a - count - 1, a - count - 2);
      }
    }
  });
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(points, 3));
  geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return mesh(parent, geometry, rocky, position);
}

function shelfSurface(shelf: T.Mesh, x: number, z: number, ray: T.Raycaster): Point {
  const center = shelf.position;
  for (let factor = 1; factor > .55; factor *= .88) {
    ray.ray.origin.set(T.MathUtils.lerp(center.x, x, factor), center.y + 2, T.MathUtils.lerp(center.z, z, factor));
    const ground = ray.intersectObject(shelf, false)[0]?.point;
    if (ground && ground.y >= center.y - .14) return ground.toArray();
  }
  return [T.MathUtils.lerp(center.x, x, .55), center.y, T.MathUtils.lerp(center.z, z, .55)];
}

type Foliage = { center: T.Vector3; scale: T.Vector3; color: T.Color; rotation: number };
type Boulder = { anchor: Point; radius: number; rotation: number };

function scatterBoulders(parent: T.Object3D, rocky: T.Material, stones: Boulder[]) {
  const geometry = new T.IcosahedronGeometry(1, 1);
  const positions = geometry.getAttribute("position");
  const colors: number[] = [];
  const face = new T.Color(0xa39d8e);
  const moss = new T.Color(0x677b4c);
  const tone = new T.Color();
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i), y = positions.getY(i), z = positions.getZ(i);
    const fracture = .89 + .18 * Math.sin(x * 7.3 + z * 6.2 - y * 4.1) * Math.cos(z * 3.8 + y * 5.1);
    positions.setXYZ(i, x * fracture, y * fracture, z * fracture);
    const weathering = .5 + .5 * Math.sin(x * 8.4 + z * 4.2 - y * 2.2);
    tone.copy(face).lerp(moss, T.MathUtils.smoothstep(y + weathering * .35, .35, 1.2));
    tone.multiplyScalar(.72 + .20 * weathering + .08 * T.MathUtils.smoothstep(y, -.62, .83));
    colors.push(tone.r, tone.g, tone.b);
  }
  geometry.computeVertexNormals();
  geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  const instances = new T.InstancedMesh(geometry, rocky, stones.length);
  const transform = new T.Object3D();
  stones.forEach(({ anchor, radius, rotation }, index) => {
    transform.position.set(anchor[0], anchor[1] + radius * .18, anchor[2]);
    transform.rotation.set(rotation * .28, rotation, rotation * .17);
    transform.scale.set(radius * 1.20, radius * .69, radius * .85);
    transform.updateMatrix();
    instances.setMatrixAt(index, transform.matrix);
  });
  instances.name = "Moss-covered cliff stones";
  parent.add(instances);
}

function tree(parent: T.Object3D, p: Palette, foliage: Foliage[], origin: Point, size: number, seed: number, pink = false) {
  const rng = randomFor(seed);
  const root = new T.Vector3(...origin);
  const tall = !pink && seed % 4 === 0;
  const height = size * (tall ? 1.40 : 1.12);
  const angle = rng() * Math.PI * 2;
  const lean = size * (.10 + rng() * .24);
  const bend = root.clone().add(new T.Vector3(Math.cos(angle) * lean * .32, height * .49, Math.sin(angle) * lean * .32));
  const crown = root.clone().add(new T.Vector3(Math.cos(angle) * lean, height, Math.sin(angle) * lean));
  const tints = pink ? [0x8a636e, 0xaa818b, 0x7b535e] :
    tall ? [0x2f5241, 0x557552, 0x2c4e41] : [0x456343, 0x728752, 0x355943];
  const foliageLobe = (center: T.Vector3, width: number, depth: number, orientation: number, tint: number) => {
    foliage.push({
      center,
      scale: new T.Vector3(size * width, size * depth, size * width * (.68 + rng() * .24)),
      color: new T.Color(tints[tint]).multiplyScalar(.91 + .13 * (Math.cos(orientation * 2.9 + seed) * .5 + .5)),
      rotation: orientation,
    });
  };
  rod(parent, p.trunk, root.clone().add(new T.Vector3(0, -.046 * size, 0)), bend, .095 * size, .058 * size);
  rod(parent, p.trunk, bend, crown, .058 * size, .021 * size);
  if (size > .72 && seed % 2 === 0) {
    for (let i = 0; i < 3; i++) {
      const direction = angle + i * 2.0944;
      const toe = root.clone().add(new T.Vector3(Math.cos(direction) * size * .22, -.038, Math.sin(direction) * size * .22));
      rod(parent, p.trunk, root.clone().add(new T.Vector3(0, .16 * size, 0)), toe, .052 * size, .014 * size);
    }
  }
  foliageLobe(crown, tall ? .33 : .57, tall ? .34 : .33, angle, 1);
  for (let i = 0; i < 5; i++) {
    const direction = angle + i * 2.39996 + (rng() - .5) * .52;
    const level = tall ? .02 + i * .15 : .16 + rng() * .55;
    const length = size * (tall ? .59 - .071 * i : .32 + rng() * .30);
    const shoulder = bend.clone().lerp(crown, level);
    const branch = shoulder.clone().add(new T.Vector3(Math.cos(direction) * length,
      size * (.19 + rng() * .20), Math.sin(direction) * length));
    rod(parent, p.trunk, shoulder, branch, .039 * size, .012 * size);
    foliageLobe(branch, (tall ? .29 : .37) + rng() * .13, .20 + rng() * .11, direction, i % 3);
  }
}

function canopyRadius(x: number, y: number, z: number) {
  return 1 + .14 * Math.cos(6 * x + 5 * y) * Math.sin(7 * z - 2 * y)
    + .052 * Math.sin(15 * x - 8 * z + 11 * y) * Math.cos(13 * z + 9 * y);
}

function outerLeaves(compact: boolean) {
  const random = randomFor(1717);
  const positions: number[] = [], colors: number[] = [], indices: number[] = [];
  const count = compact ? 23 : 40;
  for (let i = 0; i < count; i++) {
    const y = -.61 + 1.59 * (i + random()) / count;
    const angle = i * 2.39996 + random() * .42;
    const radius = Math.sqrt(1 - y * y);
    const normal = new T.Vector3(radius * Math.cos(angle), y, radius * Math.sin(angle));
    const center = normal.clone().multiplyScalar(canopyRadius(normal.x, normal.y, normal.z) + .024);
    const axis = new T.Vector3(-Math.sin(angle), 0, Math.cos(angle)).applyAxisAngle(normal, random() * 2.6);
    const across = new T.Vector3().crossVectors(normal, axis);
    const length = .27 + random() * .18;
    const width = length * (.28 + random() * .09);
    const shade = .59 + .23 * random() + .18 * T.MathUtils.smoothstep(y, -.65, .92);
    const blade = [
      [center.clone().addScaledVector(axis, -length * .54).addScaledVector(normal, -.062), shade * .7],
      [center.clone().addScaledVector(across, width).addScaledVector(normal, .037), shade * .85],
      [center.clone().addScaledVector(axis, length * .64).addScaledVector(normal, .074 + random() * .074), shade],
      [center.clone().addScaledVector(across, -width).addScaledVector(normal, .028), shade * .76],
      [center.clone().addScaledVector(normal, .10), shade * 1.13],
    ] as const;
    const offset = positions.length / 3;
    for (const [point, tint] of blade) {
      positions.push(point.x, point.y, point.z);
      const sun = .86 + .16 * T.MathUtils.smoothstep(y, -.38, .95);
      colors.push(tint * sun, tint, tint * (2 - sun));
    }
    indices.push(offset, offset + 4, offset + 1, offset + 1, offset + 4, offset + 2,
      offset + 2, offset + 4, offset + 3, offset + 3, offset + 4, offset);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function plant(parent: T.Object3D, items: Foliage[], compact: boolean, reveal: { value: number }, direction: { value: T.Vector2 }) {
  // Share vertices at canopy seams before applying the wind shader to the
  // hundreds of tree instances. The foliage never samples a UV map.
  const sphere = new T.IcosahedronGeometry(1, 2);
  sphere.deleteAttribute("uv");
  sphere.deleteAttribute("normal");
  const geometry = mergeVertices(sphere);
  sphere.dispose();
  const positions = geometry.getAttribute("position");
  const colors: number[] = [];
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i), y = positions.getY(i), z = positions.getZ(i);
    const lobes = Math.cos(6 * x + 5 * y) * Math.sin(7 * z - 2 * y);
    const tips = Math.sin(21 * x - 15 * z + 17 * y) * Math.cos(17 * z + 12 * y);
    const irregularity = canopyRadius(x, y, z);
    positions.setXYZ(i, x * irregularity, y * irregularity, z * irregularity);
    const canopyLight = T.MathUtils.smoothstep(y - x * .50 + z * .33, -.80, 1.04);
    const shade = .46 + .43 * canopyLight + .11 * lobes + .065 * tips;
    colors.push(shade * (.88 + .14 * canopyLight), shade, shade * (1.08 - .19 * canopyLight));
  }
  geometry.computeVertexNormals();
  geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  const normals = geometry.getAttribute("normal");
  const smooth = new T.Vector3(), face = new T.Vector3();
  for (let i = 0; i < positions.count; i++) {
    smooth.fromBufferAttribute(positions, i).normalize().lerp(face.fromBufferAttribute(normals, i), .25).normalize();
    normals.setXYZ(i, smooth.x, smooth.y, smooth.z);
  }
  const foliageMaterial = material(0xffffff, .91);
  foliageMaterial.side = T.DoubleSide;
  foliageMaterial.vertexColors = true;
  const wind = { value: 0 };
  foliageMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.atlasWind = wind;
    shader.uniforms.atlasWindDirection = direction;
    shader.uniforms.atlasTerrainReveal = reveal;
    shader.vertexShader = shader.vertexShader.replace("#include <common>", `
      #include <common>
      uniform float atlasWind;
      uniform vec2 atlasWindDirection;
      uniform float atlasTerrainReveal;
      varying float atlasLeafLight;
    `);
    shader.vertexShader = shader.vertexShader.replace("#include <begin_vertex>", `
      #include <begin_vertex>
      atlasLeafLight = 0.;
      #ifdef USE_INSTANCING
        float phase = dot(instanceMatrix[3].xz, vec2(.51, -.33));
        float canopyTip = smoothstep(-.68, .96, position.y);
        float gust = sin(atlasWind * 1.42 + phase);
        float breeze = 1. + .60 * sin(3.14159 * atlasTerrainReveal);
        vec2 windFlow = atlasWindDirection * (.045 + .19 * gust);
        // Each canopy instance has its own yaw. Project the shared breeze
        // into its local axes so neighboring trees lean in the same direction.
        transformed.x += canopyTip * breeze * (dot(normalize(instanceMatrix[0].xz), windFlow)
          + .032 * sin(atlasWind * 2.92 + phase + position.z * 4.));
        transformed.z += canopyTip * breeze * dot(normalize(instanceMatrix[2].xz), windFlow);
        atlasLeafLight = canopyTip * (.5 + .5 * gust);
      #endif
    `);
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nvarying float atlasLeafLight;")
      .replace("#include <color_fragment>", `
        #include <color_fragment>
        diffuseColor.rgb *= mix(vec3(.86, .94, .98), vec3(1.14, 1.08, 1.01), atlasLeafLight);
      `);
  };
  const canopy = new T.InstancedMesh(geometry, foliageMaterial, items.length);
  const leaves = new T.InstancedMesh(outerLeaves(compact), foliageMaterial, items.length);
  const transform = new T.Object3D();
  items.forEach((item, i) => {
    transform.position.copy(item.center);
    transform.scale.copy(item.scale);
    transform.rotation.set(.25, item.rotation, item.rotation * .18);
    transform.updateMatrix();
    canopy.setMatrixAt(i, transform.matrix);
    canopy.setColorAt(i, item.color);
    leaves.setMatrixAt(i, transform.matrix);
    leaves.setColorAt(i, item.color);
  });
  parent.add(canopy, leaves);
  return wind;
}

export function terrain(parent: T.Object3D, p: Palette, compact: boolean, daylight: { value: number },
  windDirection: { value: T.Vector2 }, volume: ReturnType<typeof createCloudVolume>["uniforms"]) {
  const group = new T.Group();
  group.name = "Floating islands and forest";
  parent.add(group);
  const rough = new T.MeshStandardMaterial({
    color: 0xffffff, vertexColors: true, side: T.DoubleSide, roughness: .98,
  });
  const reveal = { value: 1 };
  rough.onBeforeCompile = (shader) => {
    shader.uniforms.atlasTerrainReveal = reveal;
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nuniform float atlasTerrainReveal;")
      .replace("#include <emissivemap_fragment>", `
        #include <emissivemap_fragment>
        float settling = sin(3.14159 * atlasTerrainReveal);
        totalEmissiveRadiance += diffuseColor.rgb * vec3(.34, .23, .11) * settling * settling;
      `);
  };
  const crowns: Foliage[] = [];
  const boulders: Boulder[] = [];
  const groundRay = new T.Raycaster(new T.Vector3(), new T.Vector3(0, -1, 0));
  const rings: [Point, Point][] = [
    [[2.7, 1.02, 5.1], [2, 2.3, 2.25]],
    [[2.9, 4.12, .25], [2.3, 2.7, 2.1]],
    [[5.2, 6.11, -2], [2.4, 2.3, 1.75]],
    [[2.8, 7.32, -6.1], [2.4, 4.1, 3.8]],
    [[8.5, 8.65, -9], [2.3, 3.7, 3.1]],
  ];
  rings.forEach(([position, size], index) => rockShelf(group, rough, position, size, 61 + index * 17));
  DESTINATIONS.forEach((destination, index) => {
    const shelf = rockShelf(group, rough, destination.shelf, destination.size, 85 + index * 35);
    shelf.updateMatrixWorld();
    const [x, , z] = destination.shelf;
    const [rx, , rz] = destination.size;
    const rng = randomFor(180 + index);
    const trees = [[-.8,.08],[-.7,-.53],[.71,.37],[.73,-.4],[.42,-.75],[-.42,-.68],[.78,.62],[-.7,.62],
      [-.84,-.22],[.85,-.14],[-.26,-.83],[.49,.68],[.6,-.57]];
    trees.forEach(([dx, dz], i) => {
      const seat = shelfSurface(shelf, x + rx * dx, z + rz * dz, groundRay);
      tree(group, p, crowns, seat, .42 + rng() * .50, 200 + index * 37 + i, index === 2 && i < 3);
    });
    for (let i = 0; i < 15; i++) {
      const angle = i * 2.39996 + rng() * .23;
      const radius = .63 + rng() * .18;
      const bush = .20 + rng() * .20;
      const seat = shelfSurface(shelf, x + Math.cos(angle) * rx * radius, z + Math.sin(angle) * rz * radius, groundRay);
      crowns.push({
        center: new T.Vector3(seat[0], seat[1] + bush * .26, seat[2]),
        scale: new T.Vector3(bush * 1.4, bush * .56, bush),
        color: new T.Color(index === 2 && i % 4 === 1 ? 0x9d6792 : 0x436c42),
        rotation: angle,
      });
    }
    for (let i = 0; i < (compact ? 5 : 9); i++) {
      const angle = i * 2.39996 + rng() * .51;
      const radius = .79 + rng() * .10;
      boulders.push({
        anchor: shelfSurface(shelf, x + Math.cos(angle) * rx * radius, z + Math.sin(angle) * rz * radius, groundRay),
        radius: .13 + rng() * .23,
        rotation: rng() * Math.PI * 2,
      });
    }
  });

  for (const [i, [x, y, z, size]] of [
    [15, 8.45, -14, 1.08], [13.8, 6., -22, .68], [-9.0, 1.45, -2.5, .71],
    [17.4, 5.4, -28, .64], [-9.8, 3.2, -12, .58],
  ].entries()) {
    const shelf = rockShelf(group, rough, [x, y, z], [size, size * 1.28, size * .78], 119 + i);
    shelf.updateMatrixWorld();
    tree(group, p, crowns, shelfSurface(shelf, x, z, groundRay), size * .77, 258 + i);
  }
  scatterBoulders(group, rough, boulders);
  const wind = plant(group, crowns, compact, reveal, windDirection);
  return {
    group, rock: rough, wind,
    setReveal(progress: number) { reveal.value = progress; },
    ...waterfalls(group, compact, daylight, windDirection, volume),
  };
}
