import styles from "./book-handoff.module.css";

export type BookRectangle = { left: number; top: number; width: number; height: number };

export type BookHandoff = {
  covered: Promise<void>;
  enterAtlas: (surface: HTMLElement, onSkip: () => void) => void;
  hasOpened: () => boolean;
  align: (destination: BookRectangle) => void;
  open: (destination: BookRectangle, ready: Promise<boolean>) => Promise<void> | undefined;
  reveal: () => void;
  finishOpening: () => void;
  cancel: () => void;
};

const COVER_WIDTH = 276;
const COVER_HEIGHT = 376;
const OPEN_ANGLE = 65;
const OPEN_DEPTH = COVER_HEIGHT * Math.cos(OPEN_ANGLE * Math.PI / 180);
const LIFT_MS = 1120;
const OPEN_MS = 1180;
const EASE = "cubic-bezier(.25, .62, .26, 1)";
const HANDOFF_KEY = Symbol.for("agentify.atlas.book-handoff");
type HandoffWindow = Window & { [HANDOFF_KEY]?: BookHandoff };

const theme = () => document.documentElement.dataset.theme === "dark" ? "dark" : "light";
const reduced = () => document.documentElement.dataset.motion === "reduced" ||
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const saveData = () => (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
const warmed = new Set<string>();

export function bookArrivalFrame(width: number, height: number): BookRectangle {
  const portrait = width / height <= .58;
  const spreadWidth = width * (portrait ? .84 : .68);
  const spreadHeight = spreadWidth / (portrait ? 1209 / 324 : 666 / 155);
  return {
    left: (width - spreadWidth) / 2, top: height * (portrait ? .66 : .68) - spreadHeight / 2,
    width: spreadWidth, height: spreadHeight,
  };
}

export function preloadBookJourney() {
  if (reduced() || saveData()) return;
  for (const path of ["/atlas/arrival-cloudscape.webp", "/atlas/cloud-veil.webp", `/atlas/entry-book-stage-${theme()}.webp`]) {
    if (warmed.has(path)) continue;
    warmed.add(path);
    const image = new Image();
    image.fetchPriority = "low";
    image.src = path;
  }
}

export function getBookHandoff() {
  return typeof window === "undefined" ? undefined : (window as HandoffWindow)[HANDOFF_KEY];
}

function part(className: string) {
  const element = document.createElement("div");
  element.className = className;
  return element;
}

function position(left: number, top: number, scaleX: number, scaleY = scaleX) {
  return `translate3d(${left}px, ${top}px, 0) scale(${scaleX}, ${scaleY})`;
}

function spreadPose(rect: BookRectangle) {
  return position(rect.left + rect.width / 2, rect.top, rect.width / (2 * COVER_WIDTH), rect.height / OPEN_DEPTH);
}

export function beginBookHandoff(source: HTMLElement, onSkip: () => void) {
  const host = window as HandoffWindow;
  if (host[HANDOFF_KEY] || reduced() || document.hidden || !Element.prototype.animate) return;
  const stage = source.closest<HTMLElement>("[data-login-book-stage]");
  const sourceRect = source.getBoundingClientRect();
  if (!stage || !sourceRect.width || !sourceRect.height) return;

  const width = window.innerWidth;
  const height = window.innerHeight;
  const size = Math.min(width * .48, height * .33, 288);
  const upright = size / COVER_WIDTH;
  const center = (width - size) / 2;
  const hover = Math.max(64, height * .58 - COVER_HEIGHT * upright / 2);
  const startTop = Math.max(-sourceRect.height * .55, Math.min(height * .91, sourceRect.top));
  const sourcePose = position(sourceRect.left, startTop, sourceRect.width / COVER_WIDTH, sourceRect.height / COVER_HEIGHT);

  const layer = part(styles.portal);
  const sky = part(styles.sky);
  const ridges = part(styles.ridges);
  const mist = part(styles.mist);
  const book = part(styles.flight);
  const volume = part(styles.volume);
  const cover = part(styles.cover);
  const paper = part(styles.paperBack);
  const pages = part(styles.pages);
  const leaf = part(styles.leaf);
  const leather = part(styles.leather);
  const skip = document.createElement("button");
  const mode = theme();
  layer.dataset.atlasArrival = "departing";
  if (saveData()) layer.dataset.economy = "";
  book.dataset.bookHandoff = "departing";
  book.setAttribute("aria-hidden", "true");
  book.style.transform = sourcePose;
  volume.style.setProperty("--page-art", `url("/atlas/entry-book-stage-${mode}.webp")`);
  leather.style.backgroundImage = getComputedStyle(source).backgroundImage;
  cover.append(leather, paper);
  volume.append(pages, leaf, cover);
  book.append(volume);
  skip.className = styles.skip;
  skip.type = "button";
  skip.textContent = "Skip intro";
  let skipAction = onSkip;
  skip.addEventListener("click", () => {
    skipAction();
    cancel();
  });
  layer.append(sky, ridges, book, mist, skip);
  document.body.append(layer);
  stage.dataset.bookExit = "";

  const animations: Animation[] = [];
  let atlas: HTMLElement | undefined;
  let movement: Animation;
  let destination: BookRectangle | undefined;
  let openComplete = false;
  let reserved = false;
  let fadeRequested = false;
  let fading = false;
  let resolveCovered!: () => void;
  let resolveOpened!: () => void;
  const covered = new Promise<void>((resolve) => { resolveCovered = resolve; });
  const opened = new Promise<void>((resolve) => { resolveOpened = resolve; });

  function animate(element: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions) {
    const animation = element.animate(frames, options);
    animations.push(animation);
    return animation;
  }

  function phase(name: string) {
    book.dataset.bookHandoff = name;
    layer.dataset.atlasArrival = name;
  }

  animate(sky, [{ opacity: 0, transform: "scale(1.04)" },
    { offset: .30, opacity: 1 }, { opacity: 1, transform: "scale(1.10)" }],
    { duration: 590, easing: EASE, fill: "both" });
  animate(mist, [
    { opacity: 0, transform: "translate3d(-8%, 9%, 0)" },
    { offset: .19, opacity: .85 },
    { offset: .47, opacity: .72, transform: "translate3d(2%, 1%, 0)" },
    { opacity: .39, transform: "translate3d(11%, 15%, 0)" },
  ], { duration: 2450, easing: EASE, fill: "both" });
  const hoverPose = position(center, hover, upright);
  movement = animate(book, [
    { transform: sourcePose, easing: "ease-in" },
    { offset: .30, transform: position(sourceRect.left * .63 + center * .37, height * .70, upright * .89), easing: EASE },
    { offset: .76, transform: position(center, hover - 13, upright * 1.025), easing: "ease-in-out" },
    { transform: hoverPose },
  ], { duration: LIFT_MS, fill: "forwards" });
  animate(volume, [
    { transform: "perspective(1100px) rotateY(0deg) rotateZ(0deg)" },
    { offset: .40, transform: "perspective(1100px) rotateY(-20deg) rotateZ(-8deg)" },
    { transform: "perspective(1100px) rotateY(-9deg) rotateZ(0deg)" },
  ], { duration: LIFT_MS, easing: "ease-in-out", fill: "forwards" });
  const waiting = animate(book, [
    { translate: "0 0" }, { translate: "0 -8px" },
  ], { delay: LIFT_MS, duration: 1050, iterations: Infinity, direction: "alternate", easing: "ease-in-out" });

  const coverTimer = window.setTimeout(resolveCovered, 140);
  let timeout = window.setTimeout(cancel, 12_000);
  const routeWatch = window.setInterval(() => {
    if (reduced() || document.hidden || !/^\/(login|dashboard)\/?$/.test(location.pathname)) cancel();
  }, 140);

  function cancel() {
    resolveCovered();
    resolveOpened();
    window.clearTimeout(timeout);
    window.clearTimeout(coverTimer);
    window.clearInterval(routeWatch);
    for (const animation of animations) animation.cancel();
    layer.remove();
    stage?.removeAttribute("data-book-exit");
    if (host[HANDOFF_KEY] === handoff) delete host[HANDOFF_KEY];
  }

  async function waitForOpening() {
    await opened;
    // Alignment can change after device rotation or the browser toolbar resizes.
    let active: Animation;
    do {
      active = movement;
      await active.finished.catch(() => undefined);
    } while (movement !== active);
  }

  function fade() {
    if (!layer.isConnected || reserved || !fadeRequested || fading) return;
    fading = true;
    void waitForOpening().then(() => {
      if (!layer.isConnected) return;
      layer.dataset.atlasArrival = "clearing";
      skip.style.visibility = "hidden";
      return animate(layer, [{ opacity: 1 }, { opacity: 0 }],
        { duration: 400, easing: "ease-in-out", fill: "forwards" }).finished.then(cancel);
    }).catch(cancel);
  }

  function adjust(next: BookRectangle) {
    if (!openComplete || !layer.isConnected || fading) return;
    // Capture the current pose before replacing the animation so realignment never snaps.
    const from = getComputedStyle(book).transform;
    movement.cancel();
    movement = animate(book, [{ transform: from }, { transform: spreadPose(next) }],
      { duration: 220, easing: EASE, fill: "forwards" });
  }

  async function turnPages() {
    await movement.finished;
    if (!layer.isConnected || !atlas) return;
    phase("settled");
    // Keep the same screen position when the gentle hover gives way to the hinge.
    const drift = getComputedStyle(book).translate;
    waiting.cancel();
    book.style.translate = drift === "none" ? "0 0" : drift;
    animate(book, [{ translate: book.style.translate }, { translate: "0 0" }],
      { duration: 340, easing: EASE, fill: "forwards" });
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    if (!layer.isConnected) return;
    phase("opening");
    const start = destination;
    const { left, top, width, height } = atlas.getBoundingClientRect();
    const frame = bookArrivalFrame(width, height);
    const goal = start ?? { ...frame, left: left + frame.left, top: top + frame.top };
    movement = animate(book, [{ transform: hoverPose }, { transform: spreadPose(goal) }],
      { duration: OPEN_MS, easing: EASE, fill: "forwards" });
    animate(volume, [
      { transform: "perspective(1100px) rotateX(0deg) rotateY(-9deg)" },
      { offset: .48, transform: "perspective(1700px) rotateX(48deg) rotateY(-4deg)" },
      { transform: `perspective(30000px) rotateX(${OPEN_ANGLE}deg) rotateY(0deg)` },
    ], { duration: OPEN_MS, easing: EASE, fill: "forwards" });
    animate(cover, [{ transform: "translateZ(9px) rotateY(0deg)" },
      { transform: "translateZ(2px) rotateY(-180deg)" }],
    { duration: OPEN_MS, easing: "cubic-bezier(.44, .06, .28, 1)", fill: "forwards" });
    animate(leaf, [
      { transform: "translateZ(6px) rotateY(0deg)", opacity: 0 },
      { offset: .25, transform: "translateZ(6px) rotateY(-24deg)", opacity: .75 },
      { offset: .54, transform: "translateZ(5px) rotateY(-90deg)", opacity: .16 },
      { offset: .74, transform: "translateZ(4px) rotateY(-138deg)", opacity: .84 },
      { transform: "translateZ(4px) rotateY(-180deg)", opacity: 0 },
    ], { duration: OPEN_MS, easing: "ease-in-out", fill: "forwards" });
    animate(ridges, [
      { opacity: 0, transform: "translate3d(0, 16%, 0)" },
      { opacity: .78, transform: "translate3d(0, 0, 0)" },
    ], { delay: 420, duration: 1280, easing: EASE, fill: "both" });
    await movement.finished;
    if (!layer.isConnected) return;
    openComplete = true;
    phase("open");
    if (destination && destination !== start) adjust(destination);
    resolveOpened();
  }

  const handoff: BookHandoff = {
    covered,
    hasOpened: () => openComplete,
    enterAtlas(surface, skipIntro) {
      if (atlas || !layer.isConnected) return;
      atlas = surface;
      skipAction = skipIntro;
      window.clearTimeout(timeout);
      timeout = window.setTimeout(() => {
        skipIntro();
        cancel();
      }, 12_000);
      void turnPages().catch(cancel);
    },
    align(next) {
      if (!layer.isConnected || next.width <= 0 || next.height <= 0) return;
      if (destination && Math.abs(destination.width - next.width) + Math.abs(destination.height - next.height) +
        Math.abs(destination.left - next.left) + Math.abs(destination.top - next.top) < 3) return;
      destination = next;
      adjust(next);
    },
    open(next, ready) {
      if (!layer.isConnected || fading || next.width <= 0 || next.height <= 0) return;
      reserved = true;
      handoff.align(next);
      return (async () => {
        if (!await ready || !layer.isConnected) { cancel(); return; }
        await waitForOpening();
      })().catch(cancel);
    },
    reveal() {
      fadeRequested = true;
      fade();
    },
    finishOpening() {
      reserved = false;
      fadeRequested = true;
      fade();
    },
    cancel,
  };
  host[HANDOFF_KEY] = handoff;
  return handoff;
}
