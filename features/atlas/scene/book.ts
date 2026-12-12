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
    const spine = T.MathUtils.smoothstep(u, 0, .24);
    const rim = T.MathUtils.smoothstep(u, .86, 1);
    colors.push(.69 + .31 * spine - .13 * rim, .57 + .43 * spine - .17 * rim, .46 + .54 * spine - .21 * rim);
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
  paper.addColorStop(0, "#bd9865");
  paper.addColorStop(.09, "#eedbb5");
  paper.addColorStop(.36, "#f4e9d1");
  paper.addColorStop(.74, "#f4e9cf");
  paper.addColorStop(.91, "#eedbb5");
  paper.addColorStop(1, "#b99464");
  ink.fillStyle = paper;
  ink.fillRect(0, 0, 768, 512);
  for (const color of ["rgba(88,53,32,.11)", "rgba(255,247,220,.36)"]) {
    ink.fillStyle = color;
    for (let i = 0; i < 5200; i++) {
      ink.fillRect(rng() * 768, rng() * 512, .7 + rng() * 3.6, .34 + rng() * .6);
    }
  }
  ink.strokeStyle = "#a2875e";
  ink.lineWidth = 1.5;
  ink.strokeRect(90, 52, 570, 411);
  ink.strokeRect(98, 60, 554, 395);
  ink.fillStyle = "#9e8058";
  for (const x of [120, 391]) {
    for (let i = 0; i < 19; i++) {
      const y = 125 + i * 15;
      const stop = x + (i % 5 === 4 ? 180 : 236);
      for (let cursor = x; cursor < stop; cursor += 9 + rng() * 16) {
        ink.fillRect(cursor, y, 5 + rng() * 12, .65 + rng() * 1.15);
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

function pageEdges() {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const ink = canvas.getContext("2d")!;
  const grain = randomFor(87);
  const base = ink.createLinearGradient(0, 0, 0, 256);
  base.addColorStop(0, "#ead5ab");
  base.addColorStop(.23, "#dbc297");
  base.addColorStop(.74, "#c6aa7b");
  base.addColorStop(1, "#94724d");
  ink.fillStyle = base;
  ink.fillRect(0, 0, 512, 256);
  for (let y = 4; y < 253; y += 4 + grain() * 3.8) {
    const rise = grain() * 3 - 1.5;
    ink.lineWidth = .65 + grain() * 1.2;
    ink.strokeStyle = grain() < .75 ? "rgba(80,48,22,.48)" : "rgba(255,241,203,.57)";
    ink.beginPath();
    ink.moveTo(0, y);
    ink.bezierCurveTo(158, y + rise, 370, y - rise * 1.7, 512, y + rise * .45);
    ink.stroke();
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
  foil.lineWidth = 1.5;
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
  const page = new T.MeshStandardMaterial({ color: 0xfff5dd, map: ink, roughness: .92, side: T.DoubleSide, vertexColors: true });
  const sheets = new T.MeshStandardMaterial({ map: pageEdges(), roughness: .94, side: T.DoubleSide });
  const cover = p.binding.clone();
  cover.side = T.DoubleSide;
  const trim = p.gold.clone();
  trim.side = T.DoubleSide;
  const foil = trim.clone();
  foil.alphaMap = foilPattern(detailed);
  foil.alphaTest = .68;
  foil.roughness = .38;
  foil.emissive.setHex(0x51300d);
  foil.emissiveIntensity = .24;

  const skin = new T.Group();
  const leftHinge = new T.Group();
  group.add(skin, leftHinge);
  const left = new T.Group(), right = new T.Group(), leaf = new T.Group();
  leftHinge.add(left);
  group.add(right, leaf);
  const wings: T.Mesh[] = [];
  for (const [side, stack] of [[-1, left], [1, right]] as const) {
    const pageTop = side === -1 ? LEFT_PAPER_TOP : RIGHT_PAPER_TOP;
    wings.push(
      mesh(stack, joined([
        sheet(side, -.15, BOARD_DEPTH - .052, false, detailed),
        sheet(side, -.02, BOARD_DEPTH - .052, false, detailed),
        ...edges(side, -.15, -.02, BOARD_DEPTH - .052, detailed, .052),
      ]), cover),
      mesh(stack, joined(edges(side, -.006, .028, .34, detailed, .012)), trim),
      mesh(stack, joined(edges(side, .028, pageTop, 0, detailed)), sheets),
      mesh(stack, sheet(side, pageTop, 0, true, detailed), page),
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
