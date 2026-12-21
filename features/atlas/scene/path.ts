import * as T from "three";
import { ROUTE } from "./layout";
import { box, column, mesh, rod, type Palette } from "./primitives";

const trailVertex = `
  varying vec2 ribbonUv;
  void main() {
    ribbonUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;

const trailFragment = `
  uniform float progress;
  uniform float time;
  varying vec2 ribbonUv;
  void main() {
    float along = ribbonUv.y / 13.;
    float edge = abs(ribbonUv.x * 2. - 1.);
    float traveled = 1. - smoothstep(progress - .016, progress + .005, along);
    float distanceToHead = (along - progress) * 35.;
    float head = exp(-distanceToHead * distanceToHead);
    float pulse = smoothstep(0., .04, progress) * (1. - smoothstep(.94, 1., progress));
    float aa = max(fwidth(edge), .018);
    float center = 1. - smoothstep(.028, .034 + aa, edge);
    float falloff = exp(-edge * edge * 16.);
    float rails = exp(-pow((edge - .90) * 22., 2.));
    float halo = falloff * head * pulse;
    float shimmer = pow(.5 + .5 * cos(along * 28. - time * 1.55), 9.) * smoothstep(.98, 1., progress);
    float light = traveled * (center * (.42 + .11 * shimmer) + falloff * .13 + rails * (.11 + .14 * shimmer));
    vec3 amber = mix(vec3(.90, .47, .105), vec3(1., .91, .59), max(center, head * pulse));
    gl_FragColor = vec4(amber, light + .76 * halo + .18 * head * rails * pulse);
    #include <colorspace_fragment>
  }
`;

function ribbon(curve: T.CatmullRomCurve3, left: number, right: number, offset: number) {
  const positions: number[] = [];
  const uvs: number[] = [];
  const faces: number[] = [];
  for (let i = 0; i <= 164; i++) {
    const t = i / 164;
    const center = curve.getPointAt(t);
    const tangent = curve.getTangentAt(t);
    const across = new T.Vector3(-tangent.z, 0, tangent.x).normalize();
    for (const side of [left, right]) {
      const edge = center.clone().addScaledVector(across, side);
      positions.push(edge.x, edge.y + offset, edge.z);
      uvs.push(side === left ? 0 : 1, t * 13);
    }
    if (i) {
      const k = i * 2;
      faces.push(k - 2, k - 1, k, k - 1, k + 1, k);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new T.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(faces);
  geometry.computeVertexNormals();
  return geometry;
}

function edgeCurve(curve: T.CatmullRomCurve3, width: number, offset: number) {
  const vertices = Array.from({ length: 105 }, (_, i) => {
    const t = i / 104, center = curve.getPointAt(t), tangent = curve.getTangentAt(t);
    const across = new T.Vector3(-tangent.z, 0, tangent.x).normalize();
    center.y += offset;
    return center.addScaledVector(across, width);
  });
  return new T.CatmullRomCurve3(vertices);
}

function masonry(curve: T.CatmullRomCurve3, side: number, start: number, end: number, height: number) {
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= 96; i++) {
    const t = i / 96;
    const fraction = T.MathUtils.lerp(start, end, t);
    const point = curve.getPointAt(fraction);
    const direction = curve.getTangentAt(fraction);
    const across = new T.Vector3(-direction.z, 0, direction.x).normalize();
    const arch = Math.pow(Math.abs(Math.sin(t * Math.PI * 4)), .55);
    const low = point.y - height + (height - .24) * arch;
    for (const width of [.70, .52]) {
      const edge = point.clone().addScaledVector(across, width * side);
      positions.push(edge.x, point.y - .075, edge.z, edge.x, low, edge.z);
      const outer = width > .6;
      colors.push(.96, .90, .79, outer ? .81 : .58, outer ? .72 : .44, outer ? .58 : .35);
      uvs.push(fraction * 28, (point.y - .075) * 1.3, fraction * 28, low * 1.3);
    }
    if (i) {
      const k = i * 4;
      for (const [a, b] of [[0, 1], [2, 3], [1, 3]]) {
        indices.push(k - 4 + a, k + a, k - 4 + b, k - 4 + b, k + a, k + b);
      }
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("uv", new T.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function pathway(parent: T.Object3D, p: Palette) {
  const group = new T.Group();
  group.name = "Continuous golden causeway";
  parent.add(group);
  const curve = new T.CatmullRomCurve3(ROUTE.map((point) => new T.Vector3(...point)));
  const paving = p.parchment.clone();
  paving.color.set(0xc3a676);
  paving.emissive.set(0xe3d4a7);
  paving.emissiveIntensity = .055;
  paving.roughness = .76;
  paving.side = T.DoubleSide;
  paving.onBeforeCompile = (shader) => {
    shader.vertexShader = "varying vec2 vPaverUv;\n" + shader.vertexShader.replace(
      "#include <begin_vertex>",
      "#include <begin_vertex>\nvPaverUv = uv;",
    );
    shader.fragmentShader = "varying vec2 vPaverUv;\n" + shader.fragmentShader.replace("#include <color_fragment>", `
      #include <color_fragment>
      vec2 course = vec2(3.0 * vPaverUv.x, 4.35 * vPaverUv.y);
      course.x += .5 * mod(floor(course.y), 2.);
      vec2 distanceToJoint = .5 - abs(fract(course) - .5);
      vec2 pixel = max(fwidth(course), vec2(.012));
      vec2 lines = 1. - smoothstep(vec2(.021), vec2(.021) + pixel, distanceToJoint);
      lines *= 1. - smoothstep(vec2(.18), vec2(.52), pixel);
      float joint = max(lines.x, lines.y);
      float stoneTone = .87 + .22 * fract(sin(dot(floor(course), vec2(8.09, 45.13))) * 4321.17);
      float bevel = (1. - smoothstep(.019, .037 + pixel.y, abs(distanceToJoint.y - .056))) * .09;
      float railContact = smoothstep(.37, .5, abs(vPaverUv.x - .5));
      diffuseColor.rgb *= stoneTone * (1. - .34 * joint - .24 * railContact + bevel);
    `);
  };
  mesh(group, ribbon(curve, -.76, .76, .023), paving);
  const lightProgress = { value: 0 };
  const lightTime = { value: 0 };
  const trail = mesh(group, ribbon(curve, -.76, .76, .046), new T.ShaderMaterial({
    vertexShader: trailVertex, fragmentShader: trailFragment,
    uniforms: { progress: lightProgress, time: lightTime },
    transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending, forceSinglePass: true,
  }));
  const spark = mesh(group, new T.OctahedronGeometry(.115), p.lamp);
  trail.visible = spark.visible = false;
  const under = p.bronze.clone();
  under.side = T.DoubleSide;
  mesh(group, ribbon(curve, -.79, .79, -.18), under);
  const limestone = p.stone.clone();
  limestone.color.set(0xb39367);
  limestone.side = T.DoubleSide;
  limestone.vertexColors = true;
  limestone.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 atlasMasonryUv;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\natlasMasonryUv = uv;");
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec2 atlasMasonryUv;")
      .replace("#include <color_fragment>", `
        #include <color_fragment>
        vec2 block = atlasMasonryUv * vec2(1.8, 1.5);
        block.x += mod(floor(block.y), 2.) * .5;
        vec2 edge = min(fract(block), 1. - fract(block));
        float joint = 1. - smoothstep(.016, .036 + max(fwidth(block.x), fwidth(block.y)), min(edge.x, edge.y));
        vec2 stone = floor(block);
        float tone = .87 + .16 * fract(sin(dot(stone, vec2(8.73, 38.06))) * 817.94);
        diffuseColor.rgb *= tone * (1. - joint * .22);
      `);
  };
  const pillarStone = p.stone.clone();
  pillarStone.color.copy(limestone.color);
  for (const [start, end, height] of [[.19, .44, 1.28], [.52, .75, 1.26], [.77, .96, 1.1]]) {
    for (const side of [-1, 1]) mesh(group, masonry(curve, side, start, end, height), limestone);
    for (let span = 0; span <= 4; span++) {
      const fraction = T.MathUtils.lerp(start, end, span / 4);
      const point = curve.getPointAt(fraction);
      const direction = curve.getTangentAt(fraction);
      const across = new T.Vector3(-direction.z, 0, direction.x).normalize();
      for (const side of [-1, 1]) {
        const edge = point.clone().addScaledVector(across, .62 * side);
        column(group, pillarStone, .131, .17, height, [edge.x, point.y - height * .5, edge.z], 8);
        column(group, pillarStone, .179, .21, .13, [edge.x, point.y - height + .075, edge.z], 8);
        column(group, p.bronze, .184, .184, .07, [edge.x, point.y - .28, edge.z], 8);
      }
    }
  }
  for (const side of [-1, 1]) {
    const structure = edgeCurve(curve, side * .762, -.095);
    const illumination = edgeCurve(curve, side * .725, .035);
    mesh(group, new T.TubeGeometry(structure, 160, .091, 7, false), p.bronze);
    mesh(group, new T.TubeGeometry(illumination, 160, .030, 7, false), p.gold);
    const rail = edgeCurve(curve, side * .72, .252);
    mesh(group, new T.TubeGeometry(rail, 160, .027, 6, false), p.gold);
    for (let i = 3; i <= 42; i++) {
      const t = i / 43;
      const point = curve.getPointAt(t);
      const direction = curve.getTangentAt(t);
      point.addScaledVector(new T.Vector3(-direction.z, 0, direction.x).normalize(), side * .72);
      column(group, p.gold, .023, .038, .25, [point.x, point.y + .128, point.z], 8);
      column(group, p.bronze, .045, .057, .047, [point.x, point.y + .041, point.z], 8);
      if (i % 6 === 0) {
        mesh(group, new T.OctahedronGeometry(.052), p.lamp, [point.x, point.y + .276, point.z]);
      }
    }
  }

  // Short landings meet each set of entrance stairs.
  for (const [from, to] of [
    [[3.04, 1.85, 5.93], [5.78, 1.64, 6.49]],
    [[-.98, 4.62, 1.00], [-1.17, 4.43, 1.89]],
    [[7.51, 6.76, -2.35], [8.49, 6.89, -2.86]],
  ] as [[number, number, number], [number, number, number]][]) {
    const start = new T.Vector3(...from), end = new T.Vector3(...to);
    const direction = end.clone().sub(start);
    const middle = start.clone().add(end).multiplyScalar(.5);
    const landing = box(group, paving, [1.09, .15, direction.length()], middle.toArray());
    landing.rotation.y = Math.atan2(direction.x, direction.z);
    const across = new T.Vector3(direction.z, 0, -direction.x).normalize().multiplyScalar(.53);
    for (const side of [-1, 1]) rod(group, p.goldLight, start.clone().addScaledVector(across, side).add(new T.Vector3(0, .075, 0)),
      end.clone().addScaledVector(across, side).add(new T.Vector3(0, .075, 0)), .026);
  }
  return {
    group,
    paving,
    lightTime,
    lightRoute(progress: number) {
      trail.visible = progress > 0;
      spark.visible = progress > 0 && progress < 1;
      lightProgress.value = progress;
      if (spark.visible) {
        curve.getPointAt(progress, spark.position).y += .17;
        spark.scale.setScalar(T.MathUtils.smoothstep(progress, 0, .06) * (1 - T.MathUtils.smoothstep(progress, .93, 1)));
      }
    },
  };
}
