import styles from "./book-handoff.module.css";

export type BookRectangle = { left: number; top: number; width: number; height: number };

export type BookHandoff = {
  closed: Promise<void>;
  holdForAtlas: () => void;
  align: (destination: BookRectangle) => void;
  open: (destination: BookRectangle, ready: Promise<boolean>) => Promise<void> | undefined;
  reveal: () => void;
  finishOpening: () => void;
  cancel: () => void;
};

type Theme = "light" | "dark";

// The visible silhouettes within a frame of each rendered sheet.
const upright = { left: .05299, top: .23748, width: .9264, height: .58071 };
const shut = { left: .26791, top: .46011, width: .5947, height: .22171 };
const atlasShut = { left: .52241, top: .64011, width: .46832, height: .3174 };
const atlasOpen = { left: .02859, top: .60823, width: .95672, height: .38114 };
const TILES = 6;
const CLOSE_MS = 1120;
const OPEN_MS = 1340;
const ROUTE_LIMIT_MS = 4000;
const ATLAS_LIMIT_MS = 12000;
const EASE = "cubic-bezier(.22, .67, .22, 1)";
const HANDOFF_KEY = Symbol.for("agentify.atlas.book-handoff");
type HandoffWindow = Window & { [HANDOFF_KEY]?: BookHandoff };
type Sprite = { mode: Theme; image: HTMLImageElement; decoded: boolean };
let closeSprite: Sprite | undefined;

const theme = (): Theme => document.documentElement.dataset.theme === "dark" ? "dark" : "light";
const reduced = () => document.documentElement.dataset.motion === "reduced" ||
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function loadSprite(mode: Theme, pose: "shut" | "open") {
  const image = new Image();
  const sprite: Sprite = { mode, image, decoded: false };
  image.fetchPriority = pose === "shut" ? "low" : "auto";
  image.src = `/atlas/entry-book-${pose}-${mode}.webp`;
  void image.decode().then(() => { sprite.decoded = true; }, () => {
    if (closeSprite === sprite) closeSprite = undefined;
  });
  return sprite;
}

export function preloadBookClose() {
  if (reduced() || (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
  const mode = theme();
  if (closeSprite?.mode !== mode) closeSprite = loadSprite(mode, "shut");
}

export function getBookHandoff() {
  return typeof window === "undefined" ? undefined : (window as HandoffWindow)[HANDOFF_KEY];
}

function frameRect(rect: BookRectangle, silhouette: BookRectangle): BookRectangle {
  const width = rect.width / silhouette.width;
  const height = rect.height / silhouette.height;
  return { width, height, left: rect.left - silhouette.left * width, top: rect.top - silhouette.top * height };
}

function silhouetteRect(frame: BookRectangle, silhouette: BookRectangle): BookRectangle {
  return {
    left: frame.left + frame.width * silhouette.left, top: frame.top + frame.height * silhouette.top,
    width: frame.width * silhouette.width, height: frame.height * silhouette.height,
  };
}

// Move an already-rasterized sheet inside a fixed clip. The compositor can advance
// the poses while the main thread processes route data or prepares the Atlas.
const film = Array.from({ length: TILES * TILES }, (_, index) => ({
  transform: `translate3d(${-100 * (index % TILES) / TILES}%, ${-100 * Math.floor(index / TILES) / TILES}%, 0)`,
  easing: "steps(1, end)",
}));

export function beginBookHandoff(source: HTMLElement) {
  const mode = theme();
  const sprite = closeSprite?.mode === mode ? closeSprite : undefined;
  const host = window as HandoffWindow;
  if (host[HANDOFF_KEY] || reduced() || document.hidden || !sprite?.decoded || !Element.prototype.animate) return;
  const { left, top, bottom, width, height } = source.getBoundingClientRect();
  if (!width || !height) return;

  const book = document.createElement("div");
  const sheet = document.createElement("div");
  const opening = loadSprite(mode, "open");
  book.className = styles.flight;
  sheet.className = styles.sheet;
  sheet.style.backgroundImage = `url("${sprite.image.src}")`;
  book.dataset.bookHandoff = "closing";
  book.setAttribute("aria-hidden", "true");
  book.append(sheet);
  document.body.append(book);

  let movement: Animation | undefined;
  let motion: Animation | undefined;
  let routeWatch = 0;
  let timeout = 0;
  let closeGuard = 0;
  let openingReserved = false;
  let fading = false;
  let resolveClosed!: () => void;
  const closed = new Promise<void>((resolve) => { resolveClosed = resolve; });
  const started = performance.now();

  function place(rect: BookRectangle) {
    Object.assign(book.style, {
      left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`,
    });
  }

  function moveTo(rect: BookRectangle, duration: number) {
    const before = book.getBoundingClientRect();
    movement?.cancel();
    place(rect);
    movement = book.animate([
      { transform: `translate(${before.left - rect.left}px, ${before.top - rect.top}px) scale(${before.width / rect.width}, ${before.height / rect.height})` },
      { transform: "none" },
    ], { duration, easing: EASE });
    return movement.finished;
  }

  function play(duration: number) {
    motion?.cancel();
    motion = sheet.animate(film, { duration, fill: "forwards" });
    return motion.finished;
  }

  function stillActive() {
    if (reduced() || document.hidden || !/^\/(login|dashboard)\/?$/.test(location.pathname)) {
      cancel();
      return false;
    }
    return true;
  }

  function finishClose() {
    if (!book.isConnected || book.dataset.bookHandoff !== "closing" || !stillActive()) return;
    motion?.finish();
    book.dataset.bookHandoff = "closed";
    window.clearTimeout(closeGuard);
    requestAnimationFrame(resolveClosed);
  }

  function cancel() {
    resolveClosed();
    window.clearInterval(routeWatch);
    window.clearTimeout(timeout);
    window.clearTimeout(closeGuard);
    movement?.cancel();
    motion?.cancel();
    book.remove();
    source.style.visibility = "";
    if (closeSprite === sprite) closeSprite = undefined;
    if (host[HANDOFF_KEY] === handoff) delete host[HANDOFF_KEY];
  }

  function reveal() {
    if (!book.isConnected || openingReserved || fading) return;
    fading = true;
    book.dataset.bookHandoff = "opening";
    void book.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: "ease-out", fill: "forwards" })
      .finished.then(cancel, cancel);
  }

  const handoff: BookHandoff = {
    closed,
    holdForAtlas() {
      if (!book.isConnected || openingReserved) return;
      window.clearTimeout(timeout);
      timeout = window.setTimeout(cancel, Math.max(0, ATLAS_LIMIT_MS - (performance.now() - started)));
    },
    align(destination) {
      if (book.isConnected && destination.width > 0 && destination.height > 0) {
        void moveTo(frameRect(destination, shut), 170).catch(() => undefined);
      }
    },
    open(destination, ready) {
      if (!book.isConnected || !opening.decoded || book.dataset.bookHandoff !== "closed" ||
        destination.width <= 0 || destination.height <= 0) return;
      openingReserved = true;
      return (async () => {
        if (!await ready || !book.isConnected) { cancel(); return; }
        window.clearTimeout(timeout);
        timeout = window.setTimeout(cancel, OPEN_MS + 1500);
        // Align the closed pose with the pre-rendered opening before switching sheets.
        const openFrame = frameRect(destination, atlasOpen);
        await moveTo(frameRect(silhouetteRect(openFrame, atlasShut), shut), 205);
        if (!book.isConnected) return;
        place(openFrame);
        sheet.style.backgroundImage = `url("${opening.image.src}")`;
        book.dataset.bookHandoff = "opening";
        book.dataset.bookPlayback = "composited";
        await play(OPEN_MS);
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

  const inView = top >= 0 && bottom <= window.innerHeight;
  const start = { width, height, left: inView ? left : (window.innerWidth - width) / 2, top: inView ? top : window.innerHeight * .18 };
  place(frameRect(start, upright));
  source.style.visibility = "hidden";
  void play(CLOSE_MS).then(finishClose, cancel);
  closeGuard = window.setTimeout(finishClose, CLOSE_MS + 180);
  routeWatch = window.setInterval(stillActive, 120);
  timeout = window.setTimeout(cancel, ROUTE_LIMIT_MS);
  return handoff;
}
