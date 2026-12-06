import styles from "./book-handoff.module.css";

export type BookRectangle = { left: number; top: number; width: number; height: number };
type Theme = "light" | "dark";
type OpeningProfile = "wide" | "portrait";

export type BookHandoff = {
  covered: Promise<void>;
  opened: Promise<void>;
  enterAtlas: (surface: HTMLElement) => void;
  align: (destination: BookRectangle) => void;
  open: (destination: BookRectangle, ready: Promise<boolean>, profile: OpeningProfile) => Promise<void> | undefined;
  reveal: () => void;
  finishOpening: () => void;
  cancel: () => void;
};

// The normalized cover and spread silhouettes of the rendered frame sheets.
const framing = {
  wide: { cover: { left: .516405, top: .259325, width: .393723, height: .667851 },
    spread: { left: .024251, top: .490231, width: .950071, height: .275311 }, aspect: 666 / 155 },
  portrait: { cover: { left: .655529, top: .314199, width: .21957, height: .567976 },
    spread: { left: .027049, top: .503021, width: .961814, height: .489426 }, aspect: 1209 / 324 },
};
const GRID = 8;
const COVER_MS = 160;
const RISE_START = 390;
const SETTLE_MS = 1510;
const OPEN_START = 1630;
const FLIGHT_MS = 2590;
const EASE = "cubic-bezier(.30, .62, .26, 1)";
const HANDOFF_KEY = Symbol.for("agentify.atlas.book-handoff");
type HandoffWindow = Window & { [HANDOFF_KEY]?: BookHandoff };
type Sprite = { image: HTMLImageElement; decoded: boolean };
let preloaded: { mode: Theme; profile: OpeningProfile; full: Sprite; compact: Sprite } | undefined;

const theme = (): Theme => document.documentElement.dataset.theme === "dark" ? "dark" : "light";
const profileFor = (width: number, height: number): OpeningProfile => width / height <= .58 ? "portrait" : "wide";
const reduced = () => document.documentElement.dataset.motion === "reduced" ||
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function preloadSprite(src: string): Sprite {
  const image = new Image();
  const sprite = { image, decoded: false };
  image.fetchPriority = "low";
  image.src = src;
  void image.decode().then(() => { sprite.decoded = true; }, () => undefined);
  return sprite;
}

export function bookArrivalFrame(width: number, height: number): BookRectangle {
  const profile = profileFor(width, height);
  const spreadWidth = width * (profile === "portrait" ? .9 : .68);
  const spreadHeight = spreadWidth / framing[profile].aspect;
  return { left: (width - spreadWidth) / 2, top: height * (profile === "portrait" ? .66 : .68) - spreadHeight / 2,
    width: spreadWidth, height: spreadHeight };
}

export function preloadBookJourney() {
  if (reduced() || (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
  const mode = theme();
  const profile = profileFor(window.innerWidth, window.innerHeight);
  if (preloaded?.mode === mode && preloaded.profile === profile) return;

  const clouds = new Image();
  clouds.fetchPriority = "low";
  clouds.src = "/atlas/arrival-cloudscape.webp";
  const ridges = new Image();
  ridges.fetchPriority = "low";
  ridges.src = "/atlas/arrival-ridges.webp";

  const compact = preloadSprite(`/atlas/entry-book-journey-compact-${profile}-${mode}.webp`);
  const full = preloadSprite(`/atlas/entry-book-journey-${profile}-${mode}.webp`);
  preloaded = { mode, profile, compact, full };
}

export function getBookHandoff() {
  return typeof window === "undefined" ? undefined : (window as HandoffWindow)[HANDOFF_KEY];
}

function frameRect(rect: BookRectangle, silhouette: BookRectangle): BookRectangle {
  const width = rect.width / silhouette.width;
  const height = rect.height / silhouette.height;
  return { width, height, left: rect.left - silhouette.left * width, top: rect.top - silhouette.top * height };
}

// These transforms let the compositor animate both the geometry film and its
// viewport position while Next.js prepares the dashboard and WebGL warms up.
const film = Array.from({ length: GRID * GRID }, (_, index) => ({
  transform: `translate3d(${-100 * (index % GRID) / GRID}%, ${-100 * Math.floor(index / GRID) / GRID}%, 0)`,
  easing: "steps(1, end)",
}));

export function beginBookHandoff(source: HTMLElement, onSkip: () => void) {
  const host = window as HandoffWindow;
  const profile = profileFor(window.innerWidth, window.innerHeight);
  const mode = theme();
  const clips = preloaded;
  if (host[HANDOFF_KEY] || reduced() || document.hidden || !Element.prototype.animate ||
    clips?.mode !== mode || clips.profile !== profile) return;
  const sprite = clips.full.decoded ? clips.full : clips.compact;
  if (!sprite.decoded) return;
  const stage = source.closest<HTMLElement>("[data-login-book-stage]");
  const rect = source.getBoundingClientRect();
  if (!rect.width || !rect.height || !stage) return;

  const layer = document.createElement("div");
  const sky = document.createElement("div");
  const ridges = document.createElement("div");
  const mist = document.createElement("div");
  const skip = document.createElement("button");
  const book = document.createElement("div");
  const sheet = document.createElement("div");
  const leather = document.createElement("div");
  layer.className = styles.portal;
  layer.dataset.atlasArrival = "cover";
  sky.className = styles.sky;
  sky.setAttribute("aria-hidden", "true");
  ridges.className = styles.ridges;
  ridges.setAttribute("aria-hidden", "true");
  mist.className = styles.mist;
  mist.setAttribute("aria-hidden", "true");
  skip.className = styles.skip;
  skip.type = "button";
  skip.textContent = "Skip intro";
  skip.addEventListener("click", onSkip);
  book.className = styles.flight;
  book.dataset.bookHandoff = "covered";
  book.dataset.bookPlayback = sprite === clips.full ? "composited" : "compact";
  book.setAttribute("aria-hidden", "true");
  sheet.className = styles.sheet;
  sheet.style.backgroundImage = `url("${sprite.image.src}")`;
  leather.className = styles.leather;
  leather.style.backgroundImage = `url("/atlas/entry-book-cover-${mode}.webp")`;
  book.append(sheet, leather);
  layer.append(sky, ridges, book, mist, skip);
  document.body.append(layer);

  const { cover, spread } = framing[profile];
  Object.assign(leather.style, { insetInlineStart: `${cover.left * 100}%`, top: `${cover.top * 100}%`,
    width: `${cover.width * 100}%`, height: `${cover.height * 100}%` });
  const cellWidth = sprite.image.naturalWidth / GRID;
  const cellHeight = sprite.image.naturalHeight / GRID;
  book.style.width = `${cellWidth}px`;
  book.style.height = `${cellHeight}px`;
  let destinationFrame: BookRectangle | undefined;
  let openingReserved = false;
  let fading = false;
  let resolveCovered!: () => void;
  let resolveOpened!: () => void;
  const covered = new Promise<void>((resolve) => { resolveCovered = resolve; });
  const opened = new Promise<void>((resolve) => { resolveOpened = resolve; });
  let movement: Animation | undefined;
  let motion: Animation | undefined;
  const cloudDrift = sky.animate([{ transform: "translate3d(0,0,0) scale(1.1)" }, {
    transform: "translate3d(-3%,2%,0) scale(1.14)",
  }], { duration: 6800, easing: "ease-in-out", iterations: Infinity, direction: "alternate" });
  let mistDrift: Animation | undefined;
  let ridgeRise: Animation | undefined;
  let coverBlend: Animation[] = [];
  let started = 0;
  const cues: number[] = [];

  function transformBetween(source: BookRectangle, target: BookRectangle, blend = 0, lift = 0) {
    const ratio = 1 - blend;
    return `translate3d(${(source.left - target.left) * ratio}px, ${(source.top - target.top) * ratio - lift}px, 0) scale(${(target.width + (source.width - target.width) * ratio) / cellWidth}, ${(target.height + (source.height - target.height) * ratio) / cellHeight})`;
  }

  function place({ left, top, width, height }: BookRectangle) {
    const origin = layer.getBoundingClientRect();
    Object.assign(book.style, { left: `${left - origin.left}px`, top: `${top - origin.top}px`,
      transform: `scale(${width / cellWidth}, ${height / cellHeight})` });
  }
  stage.dataset.bookExit = "";
  const coverTimer = window.setTimeout(resolveCovered, COVER_MS);

  async function settle() {
    await opened;
    let activeMovement: Animation | undefined;
    do {
      activeMovement = movement;
      await activeMovement?.finished.catch(() => undefined);
    } while (activeMovement !== movement);
  }
  let timeout = window.setTimeout(cancel, 15_000);
  const routeWatch = window.setInterval(() => {
    if (reduced() || document.hidden || !/^\/(login|dashboard)\/?$/.test(location.pathname)) cancel();
  }, 120);

  function cancel() {
    resolveCovered();
    resolveOpened();
    window.clearTimeout(timeout);
    window.clearTimeout(coverTimer);
    cues.forEach((cue) => window.clearTimeout(cue));
    window.clearInterval(routeWatch);
    movement?.cancel();
    motion?.cancel();
    cloudDrift.cancel();
    mistDrift?.cancel();
    ridgeRise?.cancel();
    coverBlend.forEach((animation) => animation.cancel());
    layer.remove();
    stage?.removeAttribute("data-book-exit");
    if (host[HANDOFF_KEY] === handoff) delete host[HANDOFF_KEY];
  }

  function reveal() {
    if (!book.isConnected || openingReserved || fading) return;
    fading = true;
    void (async () => {
      await settle();
      if (!book.isConnected) return;
      layer.dataset.atlasArrival = "clearing";
      await layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 480, easing: "ease-in-out", fill: "forwards" }).finished;
      cancel();
    })().catch(cancel);
  }

  const handoff: BookHandoff = {
    covered,
    opened,
    enterAtlas(surface) {
      if (started || !layer.isConnected) return;
      const bounds = surface.getBoundingClientRect();
      if (!bounds.width || !bounds.height) { cancel(); return; }
      surface.append(layer);
      layer.dataset.inAtlas = "";
      layer.dataset.atlasArrival = "clouds";
      skip.remove();
      window.clearTimeout(timeout);
      timeout = window.setTimeout(cancel, 25_000);

      const { left, top, width, height } = bounds;
      const arrival = bookArrivalFrame(width, height);
      const target = frameRect({ ...arrival, left: arrival.left + left, top: arrival.top + top }, spread);
      destinationFrame = target;
      const coverHeight = Math.min(height * .57, width * .7, 525);
      const coverWidth = coverHeight * 276 / 376;
      const coverX = left + (width - coverWidth) / 2;
      const hoverTop = top + height * .72 - coverHeight;
      const below = frameRect({ left: coverX - .045 * width, top: top + height * 1.06, width: coverWidth, height: coverHeight }, cover);
      const climbing = frameRect({ left: coverX - .013 * width, top: hoverTop + height * .23,
        width: coverWidth, height: coverHeight }, cover);
      const hover = frameRect({ left: coverX, top: hoverTop, width: coverWidth, height: coverHeight }, cover);
      place(target);
      book.style.visibility = "visible";
      started = performance.now();

      const start = transformBetween(below, target);
      const poised = transformBetween(hover, target);
      const phases = [
        { offset: 0, transform: start },
        { offset: RISE_START / FLIGHT_MS, transform: start, easing: "cubic-bezier(.38,.16,.58,.85)" },
        { offset: 1090 / FLIGHT_MS, transform: `${transformBetween(climbing, target)} rotate(-2deg)`,
          easing: "cubic-bezier(.20,.63,.38,1)" },
        { offset: SETTLE_MS / FLIGHT_MS, transform: poised },
        { offset: OPEN_START / FLIGHT_MS, transform: poised, easing: EASE },
        { offset: 1, transform: book.style.transform },
      ];
      movement = book.animate(phases, { duration: FLIGHT_MS });
      motion = sheet.animate(film, { delay: OPEN_START, duration: FLIGHT_MS - OPEN_START, fill: "both" });
      const blend = { delay: OPEN_START, duration: 150, fill: "both" } as const;
      coverBlend = [leather.animate([{ opacity: 1 }, { opacity: 0 }], blend),
        sheet.animate([{ opacity: 0 }, { opacity: 1 }], blend)];
      mistDrift = mist.animate([
        { transform: "translate3d(-5%,0,0)", opacity: .85 },
        { offset: .48, transform: "translate3d(5%,7%,0)", opacity: .76 },
        { transform: "translate3d(14%,17%,0)", opacity: .35 },
      ], { duration: FLIGHT_MS, easing: "ease-in-out", fill: "both" });
      // Reveal the ridges behind the settled book while the live terrain warms up.
      ridgeRise = ridges.animate([
        { opacity: 0, transform: "translate3d(0,27%,0)" },
        { offset: .35, opacity: .38 },
        { opacity: .77, transform: "translate3d(0,0,0)" },
      ], { delay: OPEN_START + 110, duration: 1400, easing: EASE, fill: "both" });
      function cue(phase: string, at: number) {
        cues.push(window.setTimeout(() => {
          book.dataset.bookHandoff = phase;
          layer.dataset.atlasArrival = phase;
        }, at));
      }
      cue("rising", RISE_START);
      cue("settled", SETTLE_MS);
      cue("opening", OPEN_START);
      void motion.finished.then(() => {
        book.dataset.bookHandoff = "open";
        layer.dataset.atlasArrival = "open";
        resolveOpened();
      }, resolveOpened);
    },
    align(destination) {
      if (!book.isConnected || !destinationFrame || destination.width <= 0 || destination.height <= 0) return;
      const frame = frameRect(destination, spread);
      if (Math.max(Math.abs(frame.width - destinationFrame.width), Math.abs(frame.height - destinationFrame.height),
        Math.abs(frame.left - destinationFrame.left), Math.abs(frame.top - destinationFrame.top)) < 3) return;
      const before = book.getBoundingClientRect();
      movement?.cancel();
      destinationFrame = frame;
      place(frame);
      movement = book.animate([{ transform: transformBetween(before, frame) }, { transform: book.style.transform }],
        { duration: Math.max(180, FLIGHT_MS - (performance.now() - started)), easing: EASE });
    },
    open(destination, ready, atlasProfile) {
      if (!book.isConnected || fading || profile !== atlasProfile || !destination.width || !destination.height) return;
      openingReserved = true;
      return (async () => {
        if (!await ready || !book.isConnected) { cancel(); return; }
        handoff.align(destination);
        await settle();
      })().catch(cancel);
    },
    reveal,
    finishOpening() {
      openingReserved = false;
      reveal();
    },
    cancel,
  };
  host[HANDOFF_KEY] = handoff;
  return handoff;
}
