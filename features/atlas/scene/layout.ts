export type Point = [number, number, number];
export type Destination = "planning" | "study" | "revision" | "exam";

export const VIEW = {
  eye: [2.7, 12.75, 31.8] as Point,
  target: [-.55, 5.43, .85] as Point,
  fov: 44.6,
};

export function overviewCamera(width: number, height: number) {
  const aspect = width / height;
  if (aspect <= .58) {
    return {
      eye: [-2.9, 13.15, 24] as Point,
      target: [1.6, 8.45, 1] as Point,
      fov: 2 * Math.atan(.599 / aspect) * 180 / Math.PI,
      rise: 1.48,
    };
  }
  if (aspect < 1.12) {
    return {
      eye: [-1.4, 13.4, 29] as Point,
      target: [.32, 7.45, .71] as Point,
      fov: 2 * Math.atan(Math.max(.37, .34 / aspect)) * 180 / Math.PI,
      rise: 1.16,
    };
  }
  // Leave room above the Exam temple for the centered title on landscape screens.
  if (height < 550) {
    return { eye: [4.25, 13.25, 32.5] as Point, target: [-.25, 6.15, .4] as Point, fov: 52, rise: 1 };
  }
  return { ...VIEW, fov: 2 * Math.atan(Math.max(.41, .60 / aspect)) * 180 / Math.PI, rise: 1 };
}

export const DESTINATIONS: { id: Destination; title: string; site: Point; radii: [number, number]; accent: number }[] = [
  { id: "planning", title: "Planning", site: [5.9, 1.4, 4.85], radii: [3.42, 2.48], accent: 0x43d6b3 },
  { id: "study", title: "Study", site: [-1.8, 4.15, -.15], radii: [4.03, 2.87], accent: 0x5ddfff },
  { id: "revision", title: "Revision", site: [8.5, 6.65, -4.5], radii: [3.30, 2.33], accent: 0xb59aff },
  { id: "exam", title: "Exam", site: [5.55, 9.55, -11.4], radii: [4.12, 2.89], accent: 0xffcb79 },
];

// Coordinates run continuously from the book's spine to the Exam stair.
export const ROUTE: Point[] = [
  [-.75, .18, 10.95],
  [-.7, .45, 9.55],
  [.05, .84, 7.05],
  [2.55, 1.65, 5.95],
  [3.6, 2.05, 4.4],
  [2.7, 2.85, 3.05],
  [.3, 3.98, 3.85],
  [-2.25, 4.32, 3.1],
  [-2.45, 4.44, 1.68],
  [-.9, 4.65, .96],
  [2.2, 5.34, .12],
  [5.75, 6.17, -.95],
  [7.5, 6.77, -2.35],
  [7, 7.13, -3.5],
  [4.65, 8.53, -4.2],
  [3.05, 9.26, -5.45],
  [3.71, 9.72, -7.12],
  [4.91, 9.75, -8.28],
  [5.55, 9.74, -9.58],
];
