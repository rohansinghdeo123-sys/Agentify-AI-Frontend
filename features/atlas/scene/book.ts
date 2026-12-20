import * as T from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { mesh, randomFor, type Palette } from "./primitives";

const WIDTH = 7.45;
const DEPTH = 5.55;
const BOARD_DEPTH = .46;
const LEFT_PAPER_TOP = .535;
const RIGHT_PAPER_TOP = .57;
const HINGE_LIFT = LEFT_PAPER_TOP + RIGHT_PAPER_TOP + .018;
const base = new T.Vector3(-.8, -.52, 8.24);

/** Center of the closed volume in book-local coordinates, including its spine. */
export const CLOSED_BOOK_CENTER = new T.Vector3(3.85, .56, 0);

function pagePoint(side: number, u: number, v: number, level: number, extra: number, open: boolean) {
  const wave = Math.sin(v * Math.PI * 3.4 + side) * .052;
  const x = side * (.09 + (WIDTH + extra + wave) * u);
  const z = (v - .5) * (DEPTH + extra) + (open ? .23 : .025) * Math.sin(Math.PI * u);
  if (!open) return new T.Vector3(x, level + .018 * Math.sin(Math.PI * u) * Math.sin(v * Math.PI), z);
  const curl = 1.36 * (1 - Math.exp(-u * 7.4)) * Math.pow(1 - u, 1.13) + .17 * u;
  const curlBack = Math.sin(u * Math.PI) * (.22 * Math.sin(v * Math.PI) + .085 * Math.cos((v - .12) * Math.PI));
  return new T.Vector3(x, level + curl + curlBack, z);
}

function shapeSurface(geometry: T.BufferGeometry, pointAt: (u: number, v: number, open: boolean) => T.Vector3) {
  const position = geometry.getAttribute("position");
  const uv = geometry.getAttribute("uv");
  const closed = geometry.clone();
  const flat = closed.getAttribute("position");
  for (let i = 0; i < position.count; i++) {
    const u = uv.getX(i), v = uv.getY(i);
    const openPoint = pointAt(u, v, true);
    const closedPoint = pointAt(u, v, false);
    position.setXYZ(i, openPoint.x, openPoint.y, openPoint.z);
    flat.setXYZ(i, closedPoint.x, closedPoint.y, closedPoint.z);
  }
  geometry.computeVertexNormals();
  closed.computeVertexNormals();
  geometry.morphAttributes.position = [flat];
  geometry.morphAttributes.normal = [closed.getAttribute("normal")];
  closed.dispose();
  return geometry;
}

function sheet(side: number, level: number, extra: number, shaded: boolean, detailed: boolean) {
  const grid = new T.PlaneGeometry(1, 1, detailed ? 40 : 24, detailed ? 14 : 8);
  const geometry = shapeSurface(grid, (u, v, open) => pagePoint(side, side > 0 ? u : 1 - u, 1 - v, level, extra, open));
  if (!shaded) return geometry;
  const colors: number[] = [];
  const uv = geometry.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) {
    const u = side > 0 ? uv.getX(i) : 1 - uv.getX(i);
    const v = uv.getY(i);
    const gutter = 1 - T.MathUtils.smoothstep(u, .015, .27 + .055 * Math.sin(v * Math.PI));
    const edge = T.MathUtils.smoothstep(u, .84, 1) + .55 * T.MathUtils.smoothstep(Math.abs(v - .5), .37, .5);
    colors.push(1 - .30 * gutter - .12 * edge, 1 - .42 * gutter - .18 * edge, 1 - .51 * gutter - .24 * edge);
  }
  geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  return geometry;
}

function pageInk(detailed: boolean) {
  const canvas = document.createElement("canvas");
  const scale = detailed ? 2 : 1;
  canvas.width = 768 * scale;
  canvas.height = 512 * scale;
  const ink = canvas.getContext("2d")!;
  ink.scale(scale, scale);
  const rng = randomFor(41);
  const paper = ink.createLinearGradient(0, 0, 768, 0);
  paper.addColorStop(0, "#cfafa0");
  paper.addColorStop(.065, "#e9d4af");
  paper.addColorStop(.23, "#f2e7cd");
  paper.addColorStop(.66, "#ede1c7");
  paper.addColorStop(.94, "#e6d1ab");
  paper.addColorStop(1, "#c5a174");
  ink.fillStyle = paper;
  ink.fillRect(0, 0, 768, 512);

  // Bake staining and laid fibers into a single texture. The broad wear
  // remains visible in overview and the grain resolves as the book comes closer.
  const wear = ink.createRadialGradient(380, 240, 160, 380, 240, 455);
  wear.addColorStop(0, "#b4824900");
  wear.addColorStop(.64, "#ad754722");
  wear.addColorStop(1, "#75402775");
  ink.fillStyle = wear;
  ink.fillRect(0, 0, 768, 512);
  for (let i = 0; i < 23; i++) {
    const x = rng() * 768, y = rng() * 512, radius = 24 + rng() * 95;
    const stain = ink.createRadialGradient(x, y, 0, x, y, radius);
    stain.addColorStop(0, i % 3 ? "#89522d19" : "#fff4d83b");
    stain.addColorStop(1, i % 3 ? "#89522d00" : "#fff4d800");
    ink.fillStyle = stain;
    ink.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }
  for (let y = 3; y < 512; y += 3.6 + rng() * 1.6) {
    ink.fillStyle = "#6d482a13";
    ink.fillRect(0, y, 768, .34 + rng() * .46);
  }
  for (const color of ["#58352022", "#fff7dc83"]) {
    ink.fillStyle = color;
    for (let i = 0; i < (detailed ? 3400 : 2000); i++) {
      ink.fillRect(rng() * 768, rng() * 512, .58 + rng() * 4.1, .25 + rng() * .55);
    }
  }
  ink.strokeStyle = "#95714fac";
  ink.lineWidth = 1.5;
  ink.strokeRect(90, 52, 570, 411);
  ink.strokeRect(98, 60, 554, 395);
  for (const x of [120, 391]) {
    for (let i = 0; i < 19; i++) {
      const y = 125 + i * 15;
      const stop = x + (i % 5 === 4 ? 180 : 236);
      for (let cursor = x; cursor < stop; cursor += 9 + rng() * 16) {
        ink.fillStyle = rng() > .35 ? "#68472dbb" : "#75543783";
        ink.fillRect(cursor, y, 4 + rng() * 12, .75 + rng() * 1.22);
      }
    }
  }
  ink.fillStyle = "#7f5d39";
  ink.font = "21px Georgia";
  ink.textAlign = "center";
  ink.fillText("Atlas of Knowledge", 384, 96);
  for (const x of [93, 657]) for (const y of [55, 460]) {
    ink.beginPath();
    ink.arc(x, y, 6, 0, Math.PI * 2);
    ink.stroke();
  }
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = detailed ? 8 : 4;
  return texture;
}

function pageEdges(detailed: boolean) {
  const canvas = document.createElement("canvas");
  const scale = detailed ? 2 : 1;
  canvas.width = 512 * scale;
  canvas.height = 256 * scale;
  const ink = canvas.getContext("2d")!;
  ink.scale(scale, scale);
  const grain = randomFor(87);
  const base = ink.createLinearGradient(0, 0, 0, 256);
  base.addColorStop(0, "#e4d2b4");
  base.addColorStop(.22, "#d6bc91");
  base.addColorStop(.52, "#dac49e");
  base.addColorStop(.82, "#b5946a");
  base.addColorStop(1, "#927052");
  ink.fillStyle = base;
  ink.fillRect(0, 0, 512, 256);
  for (let y = 1; y < 253; y += 1.4 + grain() * 3.2) {
    const rise = grain() * 3 - 1.5;
    ink.lineWidth = .36 + grain() * 1.0;
    ink.strokeStyle = grain() < .72 ? "#50301669" : "#fff1cbc8";
    ink.beginPath();
    ink.moveTo(0, y);
    ink.bezierCurveTo(158, y + rise, 370, y - rise * 1.7, 512, y + rise * .45);
    ink.stroke();
  }
  const oxides = ink.createLinearGradient(0, 0, 512, 0);
  oxides.addColorStop(0, "#50351a61");
  oxides.addColorStop(.073, "#92643629");
  oxides.addColorStop(.31, "#4a2b1900");
  oxides.addColorStop(.78, "#6e472e12");
  oxides.addColorStop(1, "#6e472e56");
  ink.fillStyle = oxides;
  ink.fillRect(0, 0, 512, 256);
  for (let i = 0; i < 700; i++) {
    ink.fillStyle = i % 3 ? "#53341932" : "#fff2c64d";
    ink.fillRect(grain() * 512, grain() * 256, 1 + grain() * 10, .3 + grain() * .7);
  }
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function edges(side: number, low: number, high: number, extra: number, detailed: boolean, bevel = 0) {
  return (["front", "back", "outside", "inside"] as const).map((edge) => {
    const grid = new T.PlaneGeometry(1, 1, detailed ? 40 : 24, bevel ? 4 : 1);
    return shapeSurface(grid, (u, v, open) => {
      const sideEdge = edge === "outside" || edge === "inside";
      const depth = extra + bevel * Math.sin(Math.PI * v);
      return pagePoint(side, sideEdge ? Number(edge === "outside") : u,
        sideEdge ? u : Number(edge === "front"), T.MathUtils.lerp(low, high, v), depth, open);
    });
  });
}

function joined(parts: T.BufferGeometry[]) {
  const geometry = mergeGeometries(parts)!;
  for (const part of parts) part.dispose();
  return geometry;
}

function foilPattern(detailed: boolean) {
  const canvas = document.createElement("canvas");
  const size = detailed ? 1024 : 512;
  canvas.width = canvas.height = size;
  const foil = canvas.getContext("2d")!;
  foil.scale(size / 600, size / 600);
  foil.fillStyle = "#000";
  foil.fillRect(0, 0, 600, 600);
  foil.strokeStyle = foil.fillStyle = "#fff";
  foil.lineJoin = "round";
  foil.lineWidth = 2.8;
  foil.strokeRect(43, 46, 514, 508);
  foil.lineWidth = 2.2;
  foil.strokeRect(55, 58, 490, 484);
  for (const x of [73, 527]) for (const y of [76, 524]) {
    foil.beginPath();
    foil.moveTo(x - 7, y);
    foil.lineTo(x, y - 8);
    foil.lineTo(x + 7, y);
    foil.lineTo(x, y + 8);
    foil.closePath();
    foil.fill();
  }
  for (const [xRadius, yRadius] of [[88, 111], [81, 103]]) {
    foil.beginPath();
    foil.ellipse(300, 300, xRadius, yRadius, 0, 0, Math.PI * 2);
    foil.stroke();
  }
  foil.lineWidth = 3;
  foil.beginPath();
  foil.moveTo(300, 172);
  foil.quadraticCurveTo(309, 280, 401, 300);
  foil.quadraticCurveTo(309, 319, 300, 428);
  foil.quadraticCurveTo(291, 319, 199, 300);
  foil.quadraticCurveTo(291, 280, 300, 172);
  foil.stroke();
  foil.beginPath();
  foil.moveTo(300, 177);
  foil.lineTo(300, 423);
  foil.moveTo(202, 300);
  foil.lineTo(398, 300);
  foil.stroke();
  const texture = new T.CanvasTexture(canvas);
  texture.anisotropy = detailed ? 8 : 4;
  return texture;
}

export function book(parent: T.Object3D, p: Palette, detailed: boolean) {
  const group = new T.Group();
  group.name = "Atlas of Knowledge book";
  group.position.copy(base);
  parent.add(group);
  const ink = pageInk(detailed);
  const page = new T.MeshStandardMaterial({ color: 0xf9ead2, map: ink, roughness: .91, side: T.DoubleSide, vertexColors: true, envMapIntensity: .66 });
  const sheets = new T.MeshStandardMaterial({ map: pageEdges(detailed), roughness: .95, side: T.DoubleSide, envMapIntensity: .57 });
  const cover = p.binding.clone();
  cover.side = T.DoubleSide;
  cover.roughness = .73;
  cover.envMapIntensity = .84;
  const trim = p.gold.clone();
  trim.side = T.DoubleSide;
  trim.roughness = .36;
  const foil = trim.clone();
  foil.alphaMap = foilPattern(detailed);
  foil.alphaTest = .29;
  foil.alphaToCoverage = true;
  foil.roughness = .41;
  foil.emissive.setHex(0x51300d);
  foil.emissiveIntensity = .16;

  const skin = new T.Group();
  const leftHinge = new T.Group();
  group.add(skin, leftHinge);
  const left = new T.Group(), right = new T.Group(), leaf = new T.Group();
  leftHinge.add(left);
  group.add(right, leaf);
  const wings: T.Mesh[] = [];
  for (const [side, stack] of [[-1, left], [1, right]] as const) {
    const pageTop = side === -1 ? LEFT_PAPER_TOP : RIGHT_PAPER_TOP;
    const paper = sheet(side, pageTop, 0, true, detailed);
    // Use the loose leaf's two-target shader on the bound pages as well.
    // Their bend weight stays zero. This avoids a new GPU pipeline mid-turn.
    paper.morphAttributes.position!.push(paper.getAttribute("position"));
    paper.morphAttributes.normal!.push(paper.getAttribute("normal"));
    wings.push(
      mesh(stack, joined([
        sheet(side, -.15, BOARD_DEPTH - .052, false, detailed),
        sheet(side, -.02, BOARD_DEPTH - .052, false, detailed),
        ...edges(side, -.15, -.02, BOARD_DEPTH - .052, detailed, .052),
      ]), cover),
      mesh(stack, joined(edges(side, -.006, .028, .34, detailed, .012)), trim),
      mesh(stack, joined(edges(side, .028, pageTop, 0, detailed)), sheets),
      mesh(stack, paper, page),
      mesh(stack, sheet(side, -.165, BOARD_DEPTH - .06, false, detailed), foil),
    );
  }
  // Build the loose leaf around its real hinge axis. The spine stays bound
  // while only the paper away from the gutter bends and catches the light.
  const pageGeometry = sheet(-1, 0, 0, true, detailed);
  const uv = pageGeometry.getAttribute("uv");
  for (const positions of [pageGeometry.getAttribute("position"), pageGeometry.morphAttributes.position![0]]) {
    for (let i = 0; i < positions.count; i++) {
      const atGutter = T.MathUtils.smoothstep(uv.getX(i), .88, 1);
      positions.setX(i, positions.getX(i) + .09 * atGutter);
    }
  }
  pageGeometry.computeVertexNormals();
  const bentPage = pageGeometry.clone();
  const bentVertices = bentPage.getAttribute("position");
  for (let i = 0; i < bentVertices.count; i++) {
    const distanceFromHinge = 1 - uv.getX(i);
    const flex = Math.sin(distanceFromHinge * Math.PI * .71) *
      (1 + .18 * Math.sin(uv.getY(i) * Math.PI) + .17 * (uv.getY(i) - .5));
    bentVertices.setX(i, bentVertices.getX(i) + .46 * flex);
    bentVertices.setY(i, bentVertices.getY(i) + 1.22 * flex);
  }
  bentPage.computeVertexNormals();
  pageGeometry.morphAttributes.position!.push(bentVertices);
  pageGeometry.morphAttributes.normal!.push(bentPage.getAttribute("normal"));
  bentPage.dispose();
  const turningPage = mesh(leaf, pageGeometry, page);
  const binding = mesh(skin, new T.CylinderGeometry(.165, .165, DEPTH + .37, 20), cover);
  binding.rotation.x = Math.PI / 2;
  for (const z of [-2.78, -1.61, 1.61, 2.78]) {
    const band = mesh(skin, new T.CylinderGeometry(.179, .179, .098, 20), cover, [0, 0, z]);
    band.rotation.x = Math.PI / 2;
    for (const offset of [-.043, .043]) {
      mesh(skin, new T.TorusGeometry(.179, .011, 6, 20), trim, [0, 0, z + offset]);
    }
  }

  return {
    group,
    batches: [left, right, leaf, skin],
    cover,
    unfold(progress: number, pageTurn: number) {
      const closed = 1 - progress;
      const flatten = 1 - T.MathUtils.smootherstep(progress, .19, .92);
      leftHinge.rotation.z = -Math.PI * closed;
      leftHinge.position.y = HINGE_LIFT * closed;
      skin.position.y = leftHinge.position.y * .5 - .02;
      skin.scale.set(1 + .42 * closed, 1 + 3.34 * closed, 1);
      for (const surface of wings) surface.morphTargetInfluences![0] = flatten;
      leaf.visible = progress > .15 && pageTurn > .025 && pageTurn < .998;
      leaf.rotation.z = -Math.PI * (1 - pageTurn);
      leaf.position.y = T.MathUtils.lerp(RIGHT_PAPER_TOP + .048, LEFT_PAPER_TOP + .025, pageTurn);
      const flex = Math.sin(Math.PI * pageTurn) ** 2;
      turningPage.morphTargetInfluences![0] = flatten * (1 - flex);
      turningPage.morphTargetInfluences![1] = flex;
    },
  };
}
