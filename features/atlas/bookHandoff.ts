import styles from "./book-handoff.module.css";

export type BookRectangle = { left: number; top: number; width: number; height: number };

export type BookHandoff = {
  closed: Promise<void>;
  holdForAtlas: () => void;
  align: (destination: BookRectangle) => void;
  open: (destination: BookRectangle, ready: Promise<boolean>, profile: OpeningProfile) => Promise<void> | undefined;
  reveal: () => void;
  finishOpening: () => void;
  cancel: () => void;
};

type Theme = "light" | "dark";
type OpeningProfile = "wide" | "portrait";

// The visible silhouettes within a frame of each rendered sheet.
const upright = { left: .09677, top: .15577, width: .89564, height: .60192 };
const shut = { left: .31973, top: .15, width: .463, height: .60673 };
const openingBounds = {
  wide: { closed: { left: .50688, top: .28683, width: .37309, height: .61561 }, open: { left: .00612, top: .50341, width: .94648, height: .28 } },
  portrait: { closed: { left: .65288, top: .31066, width: .2133, height: .5255 }, open: { left: .00649, top: .48686, width: .98054, height: .50077 } },
};
const CLOSED_ASPECT = 488 / 631;
const COLUMNS = 7;
const ROWS = 6;
const CLOSE_MS = 1280;
const OPEN_MS = 1620;
const ROUTE_LIMIT_MS = 15000;
const ATLAS_LIMIT_MS = 25000;
const EASE = "cubic-bezier(.22, .67, .22, 1)";
const HANDOFF_KEY = Symbol.for("agentify.atlas.book-handoff");
type HandoffWindow = Window & { [HANDOFF_KEY]?: BookHandoff };
type Sprite = { mode: Theme; image: HTMLImageElement; decoded: boolean };
let closeSprite: Sprite | undefined;

const theme = (): Theme => document.documentElement.dataset.theme === "dark" ? "dark" : "light";
const reduced = () => document.documentElement.dataset.motion === "reduced" ||
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function bookArrivalFrame(width: number, height: number): BookRectangle {
  const portrait = width / height <= .58;
  const spreadWidth = width * (portrait ? .9 : .68);
  const spreadHeight = spreadWidth / (portrait ? 1209 / 324 : 1238 / 287);
  return { left: (width - spreadWidth) / 2, top: height * (portrait ? .66 : .68) - spreadHeight / 2,
    width: spreadWidth, height: spreadHeight };
}

function loadSprite(mode: Theme, pose: "bound" | OpeningProfile) {
  const image = new Image();
  const sprite: Sprite = { mode, image, decoded: false };
  image.fetchPriority = pose === "bound" ? "low" : "auto";
  image.src = `/atlas/entry-book-${pose}-${mode}.webp`;
  void image.decode().then(() => { sprite.decoded = true; }, () => {
    if (closeSprite === sprite) closeSprite = undefined;
  });
  return sprite;
}

export function preloadBookClose() {
  if (reduced() || (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
  const mode = theme();
  if (closeSprite?.mode !== mode) closeSprite = loadSprite(mode, "bound");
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
const film = Array.from({ length: COLUMNS * ROWS }, (_, index) => ({
  transform: `translate3d(${-100 * (index % COLUMNS) / COLUMNS}%, ${-100 * Math.floor(index / COLUMNS) / ROWS}%, 0)`,
  easing: "steps(1, end)",
}));

export function beginBookHandoff(source: HTMLElement) {
  const mode = theme();
  const sprite = closeSprite?.mode === mode ? closeSprite : undefined;
  const host = window as HandoffWindow;
  if (host[HANDOFF_KEY] || reduced() || document.hidden || !sprite?.decoded || !Element.prototype.animate) return;
  const stage = source.closest<HTMLElement>("[data-login-book-stage]");
  const artwork = source.parentElement?.getBoundingClientRect();
  const { left, top, bottom, width, height } = source.getBoundingClientRect();
  if (!width || !height || !stage || !artwork) return;

  const layer = document.createElement("div");
  const book = document.createElement("div");
  const sheet = document.createElement("div");
  const profile: OpeningProfile = window.innerWidth / window.innerHeight <= .58 ? "portrait" : "wide";
  const opening = loadSprite(mode, profile);
  layer.className = styles.loginLayer;
  const inView = top < window.innerHeight && bottom > 0;
  if (inView) {
    const clip = [artwork.top, window.innerWidth - artwork.right, window.innerHeight - artwork.bottom, artwork.left];
    layer.style.clipPath = `inset(${clip.map((value) => `${Math.max(0, value)}px`).join(" ")})`;
  }
  book.className = styles.flight;
  sheet.className = styles.sheet;
  sheet.style.backgroundImage = `url("${sprite.image.src}")`;
  book.dataset.bookHandoff = "closing";
  book.setAttribute("aria-hidden", "true");
  book.append(sheet);
  layer.append(book);
  stage.append(layer);

  let movement: Animation | undefined;
  let motion: Animation | undefined;
  let routeWatch = 0;
  let timeout = 0;
  let closeGuard = 0;
  let openingReserved = false;
  let openingStarted = 0;
  let playback: Promise<void> | undefined;
  let arriving = false;
  let docked = false;
  let fading = false;
  let resolveClosed!: () => void;
  const closed = new Promise<void>((resolve) => { resolveClosed = resolve; });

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
    if (/^\/dashboard\/?$/.test(location.pathname)) handoff.holdForAtlas();
    return true;
  }

  function dockClosedBook() {
    if (docked || openingReserved || book.dataset.bookHandoff !== "closed" || !book.isConnected) return;
    docked = true;
    const height = Math.min(window.innerHeight * .29, 290);
    const width = height * CLOSED_ASPECT;
    void moveTo(frameRect({ left: (window.innerWidth - width) / 2, top: window.innerHeight * .69 - height / 2, width, height }, shut), 320)
      .catch(() => undefined);
  }

  function finishClose() {
    if (!book.isConnected || book.dataset.bookHandoff !== "closing" || !stillActive()) return;
    motion?.finish();
    book.dataset.bookHandoff = "closed";
    window.clearTimeout(closeGuard);
    requestAnimationFrame(() => {
      if (book.isConnected) {
        document.body.append(book);
        // The route only starts after the close. Give it its own loading window.
        timeout = window.setTimeout(cancel, ROUTE_LIMIT_MS);
      }
      layer.remove();
      resolveClosed();
    });
  }

  function cancel() {
    resolveClosed();
    window.clearInterval(routeWatch);
    window.clearTimeout(timeout);
    window.clearTimeout(closeGuard);
    movement?.cancel();
    motion?.cancel();
    book.remove();
    layer.remove();
    source.style.visibility = "";
    stage?.removeAttribute("data-book-exit");
    if (closeSprite === sprite) closeSprite = undefined;
    if (host[HANDOFF_KEY] === handoff) delete host[HANDOFF_KEY];
  }

  function startOpening(destination: BookRectangle) {
    const bounds = openingBounds[profile];
    const cover = silhouetteRect(book.getBoundingClientRect(), shut);
    movement?.cancel();
    place(frameRect(cover, bounds.closed));
    sheet.style.backgroundImage = `url("${opening.image.src}")`;
    book.dataset.bookHandoff = "opening";
    book.dataset.bookPlayback = "composited";
    openingStarted = performance.now();
    handoff.align(destination);
    playback = play(OPEN_MS).then(() => undefined, cancel);
  }

  function reveal() {
    if (!book.isConnected || openingReserved || fading) return;
    fading = true;
    void (async () => {
      await playback;
      if (!book.isConnected) return;
      book.dataset.bookHandoff = "opening";
      await book.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: "ease-out", fill: "forwards" }).finished;
      cancel();
    })().catch(cancel);
  }

  const handoff: BookHandoff = {
    closed,
    holdForAtlas() {
      if (!book.isConnected || arriving || openingReserved) return;
      arriving = true;
      // The book can open as soon as the route arrives, independently of GPU warmup.
      if (opening.decoded) startOpening(bookArrivalFrame(window.innerWidth, window.innerHeight));
      else dockClosedBook();
      window.clearTimeout(timeout);
      timeout = window.setTimeout(cancel, ATLAS_LIMIT_MS);
    },
    align(destination) {
      if (book.isConnected && destination.width > 0 && destination.height > 0) {
        const silhouette = openingStarted ? openingBounds[profile].open : shut;
        const duration = openingStarted ? Math.max(0, OPEN_MS - (performance.now() - openingStarted)) : 170;
        void moveTo(frameRect(destination, silhouette), duration).catch(() => undefined);
      }
    },
    open(destination, ready, atlasProfile) {
      if (!book.isConnected || profile !== atlasProfile || !opening.decoded ||
        (!playback && book.dataset.bookHandoff !== "closed") ||
        destination.width <= 0 || destination.height <= 0) return;
      openingReserved = true;
      return (async () => {
        if (!await ready || !book.isConnected) { cancel(); return; }
        window.clearTimeout(timeout);
        timeout = window.setTimeout(cancel, OPEN_MS + 1500);
        if (playback) handoff.align(destination);
        else startOpening(destination);
        await playback;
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

  const start = { width, height, left: inView ? left : (window.innerWidth - width) / 2, top: inView ? top : window.innerHeight * .18 };
  place(frameRect(start, upright));
  stage.dataset.bookExit = "";
  source.style.visibility = "hidden";
  void play(CLOSE_MS).then(finishClose, cancel);
  closeGuard = window.setTimeout(finishClose, CLOSE_MS + 180);
  routeWatch = window.setInterval(stillActive, 120);
  return handoff;
}
