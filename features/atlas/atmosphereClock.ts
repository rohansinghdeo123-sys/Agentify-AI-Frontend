const CLOUD_SWEEP_SECONDS = 30;

// CSS animations and requestAnimationFrame both advance on the document timeline.
export function atlasAtmosphereTime(now = performance.now()) {
  return now / 1000;
}

export function atlasCloudscapeDrift(seconds: number) {
  const sweep = 1 - Math.abs((seconds / CLOUD_SWEEP_SECONDS) % 2 - 1);
  const eased = sweep * sweep * (3 - 2 * sweep);
  return {
    x: 1.04 * (-.005 + .0185 * eased),
    y: 1.04 * (.0025 - .0145 * eased),
    scale: 1 + .05 * eased,
  };
}

export function syncAtlasCloudscape(layer: HTMLElement) {
  const elapsed = atlasAtmosphereTime() % (2 * CLOUD_SWEEP_SECONDS);
  layer.style.setProperty("--atlas-cloud-delay", `${-elapsed}s`);
}
