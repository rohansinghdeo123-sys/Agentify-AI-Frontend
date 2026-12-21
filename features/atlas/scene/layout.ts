export type Point = [number, number, number];
export type Destination = "planning" | "study" | "revision" | "exam";

export const VIEW = {
  eye: [3.25, 9.4, 29.5] as Point,
  target: [-1.05, 5.35, .85] as Point,
  fov: 44.6,
};

export function overviewCamera(width: number, height: number) {
  const aspect = width / height;
  if (aspect <= .58) {
    // Centre the open book between the edges before moving in on phones.
    return {
      eye: [-2.9, 13.15, 22.2] as Point,
      target: [.2, 8.45, 1] as Point,
      fov: 2 * Math.atan(.599 / aspect) * 180 / Math.PI,
      rise: 1.48,
    };
  }
  if (aspect < 1.12) {
    // The lens narrows as a tablet approaches square. Flatten the viewing
    // angle and move toward the desktop rise to clear the title and spine.
    const halfHeight = Math.max(.37, .34 / aspect);
    const square = Math.min(1, Math.max(0, (aspect - .75) / .17));
    return {
      eye: [3.1 + .9 * square, 7.8 - .5 * square, 27 + 1.8 * square] as Point,
      target: [2.15 - .39 * square, 5.36 - .66 * square, .71] as Point,
      fov: 2 * Math.atan(halfHeight) * 180 / Math.PI,
      rise: 1.115 - .165 * square,
    };
  }
  // Keep the same lenses for the book entrance and destination zoom. Lower
  // the overview camera as it moves closer to keep both ends of the road in view.
  if (height < 550) {
    return { eye: [4.25, 10.75, 30] as Point, target: [-.72, 6.65, .4] as Point, fov: 52, rise: 1 };
  }
  const fov = 2 * Math.atan(Math.max(.41, .60 / aspect)) * 180 / Math.PI;
  if (height < 680) {
    return { eye: [3.25, 8.6, 30.25] as Point, target: [-1.05, 5.75, .85] as Point, fov, rise: 1 };
  }
  return { ...VIEW, fov, rise: 1 };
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
