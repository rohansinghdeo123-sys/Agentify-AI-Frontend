import styles from "./book-handoff.module.css";

export type BookRectangle = { left: number; top: number; width: number; height: number };
type Theme = "light" | "dark";
type OpeningProfile = "wide" | "portrait";

export type BookHandoff = {
  lifted: Promise<void>;
  opened: Promise<void>;
  progress: () => number;
  holdForAtlas: () => void;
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
const FLIGHT_MS = 2240;
const LIFT_MS = 610;
const EASE = "cubic-bezier(.30, .62, .26, 1)";
const HANDOFF_KEY = Symbol.for("agentify.atlas.book-handoff");
type HandoffWindow = Window & { [HANDOFF_KEY]?: BookHandoff };
type Sprite = { mode: Theme; profile: OpeningProfile; image: HTMLImageElement; decoded: boolean };
let preloaded: Sprite | undefined;

const theme = (): Theme => document.documentElement.dataset.theme === "dark" ? "dark" : "light";
const profileFor = (width: number, height: number): OpeningProfile => width / height <= .58 ? "portrait" : "wide";
const reduced = () => document.documentElement.dataset.motion === "reduced" ||
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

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

  const image = new Image();
  const sprite: Sprite = { mode, profile, image, decoded: false };
  preloaded = sprite;
  image.fetchPriority = "low";
  image.src = `/atlas/entry-book-journey-${profile}-${mode}.webp`;
  void image.decode().then(() => { sprite.decoded = true; }, () => {
    if (preloaded === sprite) preloaded = undefined;
  });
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

export function beginBookHandoff(source: HTMLElement) {
  const host = window as HandoffWindow;
  const sprite = preloaded;
  const profile = profileFor(window.innerWidth, window.innerHeight);
  if (host[HANDOFF_KEY] || reduced() || document.hidden || !Element.prototype.animate ||
    !sprite?.decoded || sprite.mode !== theme() || sprite.profile !== profile) return;
  const stage = source.closest<HTMLElement>("[data-login-book-stage]");
  const rect = source.getBoundingClientRect();
  if (!rect.width || !rect.height || !stage) return;

  const layer = document.createElement("div");
  const book = document.createElement("div");
  const sheet = document.createElement("div");
  layer.className = styles.loginLayer;
  book.className = styles.flight;
  book.dataset.bookHandoff = "unlatching";
  book.dataset.bookPlayback = "composited";
  book.setAttribute("aria-hidden", "true");
  sheet.className = styles.sheet;
  sheet.style.backgroundImage = `url("${sprite.image.src}")`;
  book.append(sheet);
  layer.append(book);
  stage.append(layer);

  const { cover, spread } = framing[profile];
  const cellWidth = sprite.image.naturalWidth / GRID;
  const cellHeight = sprite.image.naturalHeight / GRID;
  book.style.width = `${cellWidth}px`;
  book.style.height = `${cellHeight}px`;
  const inView = rect.top < window.innerHeight && rect.bottom > 0;
  const sourceFrame = frameRect({
    width: rect.width, height: rect.height,
    left: inView ? rect.left : (window.innerWidth - rect.width) / 2,
    top: inView ? rect.top : window.innerHeight * .18,
  }, cover);
  let destinationFrame = frameRect(bookArrivalFrame(window.innerWidth, window.innerHeight), spread);
  let openingReserved = false;
  let arriving = false;
  let fading = false;
  let resolveLift!: () => void;
  const lifted = new Promise<void>((resolve) => { resolveLift = resolve; });
  const started = performance.now();

  function transformBetween(source: BookRectangle, target: BookRectangle, blend = 0, lift = 0) {
    const ratio = 1 - blend;
    return `translate3d(${(source.left - target.left) * ratio}px, ${(source.top - target.top) * ratio - lift}px, 0) scale(${(target.width + (source.width - target.width) * ratio) / cellWidth}, ${(target.height + (source.height - target.height) * ratio) / cellHeight})`;
  }

  function place({ left, top, width, height }: BookRectangle) {
    Object.assign(book.style, { left: `${left}px`, top: `${top}px`, transform: `scale(${width / cellWidth}, ${height / cellHeight})` });
  }
  place(destinationFrame);
  stage.dataset.bookExit = "";
  source.style.visibility = "hidden";

  const motion = sheet.animate(film, { duration: FLIGHT_MS, fill: "forwards" });
  let movement = book.animate([
    { offset: 0, transform: transformBetween(sourceFrame, destinationFrame) },
    { offset: .22, transform: transformBetween(sourceFrame, destinationFrame, .025, 4), easing: EASE },
    { offset: .66, transform: transformBetween(sourceFrame, destinationFrame, .86, Math.min(window.innerHeight * .062, 64)),
      easing: "cubic-bezier(.24, .68, .35, 1)" },
    { offset: 1, transform: book.style.transform },
  ], { duration: FLIGHT_MS });

  const progress = () => Math.max(0, Math.min(1, (performance.now() - started) / FLIGHT_MS));
  const playback = motion.finished.then(() => undefined, () => undefined);
  async function settle() {
    await playback;
    let activeMovement: Animation;
    do {
      activeMovement = movement;
      await activeMovement.finished.catch(() => undefined);
    } while (activeMovement !== movement);
  }
  let timeout = window.setTimeout(cancel, 15_000);
  const liftTimer = window.setTimeout(() => {
    if (book.isConnected) {
      document.body.append(book);
      book.dataset.bookHandoff = "traveling";
    }
    layer.remove();
    resolveLift();
  }, LIFT_MS);
  const openTimer = window.setTimeout(() => { book.dataset.bookHandoff = "opening"; }, FLIGHT_MS * .53);
  const routeWatch = window.setInterval(() => {
    if (reduced() || document.hidden || !/^\/(login|dashboard)\/?$/.test(location.pathname)) cancel();
    else if (/^\/dashboard\/?$/.test(location.pathname)) handoff.holdForAtlas();
  }, 120);

  function cancel() {
    resolveLift();
    window.clearTimeout(timeout);
    window.clearTimeout(liftTimer);
    window.clearTimeout(openTimer);
    window.clearInterval(routeWatch);
    movement.cancel();
    motion.cancel();
    book.remove();
    layer.remove();
    source.style.visibility = "";
    stage?.removeAttribute("data-book-exit");
    if (host[HANDOFF_KEY] === handoff) delete host[HANDOFF_KEY];
  }

  function reveal() {
    if (!book.isConnected || openingReserved || fading) return;
    fading = true;
    void (async () => {
      await settle();
      if (!book.isConnected) return;
      await book.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 290, easing: "ease-in-out", fill: "forwards" }).finished;
      cancel();
    })().catch(cancel);
  }

  const handoff: BookHandoff = {
    lifted,
    opened: playback,
    progress,
    holdForAtlas() {
      if (arriving || !book.isConnected) return;
      arriving = true;
      window.clearTimeout(timeout);
      timeout = window.setTimeout(cancel, 25_000);
    },
    align(destination) {
      if (!book.isConnected || destination.width <= 0 || destination.height <= 0) return;
      const frame = frameRect(destination, spread);
      if (Math.max(Math.abs(frame.width - destinationFrame.width), Math.abs(frame.height - destinationFrame.height),
        Math.abs(frame.left - destinationFrame.left), Math.abs(frame.top - destinationFrame.top)) < 3) return;
      const before = book.getBoundingClientRect();
      movement.cancel();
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
