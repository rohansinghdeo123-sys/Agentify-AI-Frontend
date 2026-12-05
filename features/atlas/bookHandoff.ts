import styles from "./book-handoff.module.css";

export type BookRectangle = { left: number; top: number; width: number; height: number };

type Theme = "light" | "dark";
type Handoff = {
  closed: Promise<void>;
  holdForAtlas: () => void;
  align: (destination: BookRectangle) => void;
  reveal: () => void;
  cancel: () => void;
};

// The visible open and closed silhouettes within a frame of the rendered sheet.
const openBook = { left: .02634, top: .60823, width: .95895, height: .38114 };
const closedBook = { left: .5213, top: .64011, width: .4694, height: .3174 };
const COLUMNS = 5;
const ROWS = 4;
const FRAME_COUNT = 19;
const CLOSE_MS = 525;
const ROUTE_LIMIT_MS = 4000;
const ATLAS_LIMIT_MS = 12000;
const EASE = "cubic-bezier(.22, .67, .22, 1)";
const HANDOFF_KEY = Symbol.for("agentify.atlas.book-handoff");
type HandoffWindow = Window & { [HANDOFF_KEY]?: Handoff };
const spriteCache = new Map<Theme, HTMLImageElement>();

const theme = (): Theme => document.documentElement.dataset.theme === "dark" ? "dark" : "light";
const sprite = (mode: Theme) => `/atlas/entry-book-close-${mode}.webp`;
const reduced = () => document.documentElement.dataset.motion === "reduced" ||
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function preloadBookClose() {
  if (reduced() || (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
  const mode = theme();
  if (spriteCache.has(mode)) return;
  const image = new Image();
  image.fetchPriority = "low";
  spriteCache.set(mode, image);
  image.src = sprite(mode);
  void image.decode().catch(() => { spriteCache.delete(mode); });
}

export function getBookHandoff() {
  return typeof window === "undefined" ? undefined : (window as HandoffWindow)[HANDOFF_KEY];
}

function frameRect(rect: BookRectangle, silhouette: BookRectangle): BookRectangle {
  const width = rect.width / silhouette.width;
  const height = rect.height / silhouette.height;
  return { width, height, left: rect.left - silhouette.left * width, top: rect.top - silhouette.top * height };
}

export function beginBookHandoff(source: BookRectangle | null) {
  const mode = theme();
  const image = spriteCache.get(mode);
  const host = window as HandoffWindow;
  if (host[HANDOFF_KEY] || !source?.width || !source.height || reduced() || document.hidden || !image?.complete || !image.naturalWidth || !Element.prototype.animate) return;

  const book = document.createElement("div");
  book.className = styles.flight;
  book.dataset.bookHandoff = "closing";
  book.setAttribute("aria-hidden", "true");
  book.style.backgroundImage = `url("${sprite(mode)}")`;
  document.body.append(book);

  let movement: Animation | undefined;
  let frame = 0;
  let routeWatch = 0;
  let timeout = 0;
  let lastPose = -1;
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
  }

  function stillActive() {
    if (reduced() || document.hidden || !/^\/(login|dashboard)\/?$/.test(location.pathname)) {
      cancel();
      return false;
    }
    return true;
  }

  function draw(now: number) {
    if (!stillActive()) return;
    const pose = Math.min(FRAME_COUNT - 1, Math.floor(Math.max(0, now - started) * FRAME_COUNT / CLOSE_MS));
    if (pose !== lastPose) {
      lastPose = pose;
      book.style.backgroundPosition = `${(pose % COLUMNS) * 100 / (COLUMNS - 1)}% ${Math.floor(pose / COLUMNS) * 100 / (ROWS - 1)}%`;
    }
    if (now - started >= CLOSE_MS && book.dataset.bookHandoff === "closing") {
      book.dataset.bookHandoff = "closed";
      book.dataset.bookLatched = "";
      resolveClosed();
      routeWatch = window.setInterval(stillActive, 120);
      return;
    }
    frame = requestAnimationFrame(draw);
  }

  function cancel() {
    resolveClosed();
    cancelAnimationFrame(frame);
    window.clearInterval(routeWatch);
    window.clearTimeout(timeout);
    movement?.cancel();
    book.remove();
    if (host[HANDOFF_KEY] === handoff) delete host[HANDOFF_KEY];
  }

  const handoff: Handoff = {
    closed,
    holdForAtlas() {
      if (!book.isConnected) return;
      window.clearTimeout(timeout);
      timeout = window.setTimeout(cancel, Math.max(0, ATLAS_LIMIT_MS - (performance.now() - started)));
    },
    align(destination) {
      if (book.isConnected && destination.width > 0 && destination.height > 0) {
        try { moveTo(frameRect(destination, closedBook), 135); }
        catch { cancel(); }
      }
    },
    reveal() {
      if (!book.isConnected || book.dataset.bookHandoff === "opening") return;
      book.dataset.bookHandoff = "opening";
      void book.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 175, easing: "ease-out", fill: "forwards" })
        .finished.then(cancel, cancel);
    },
    cancel,
  };
  host[HANDOFF_KEY] = handoff;

  const visible = source.top < window.innerHeight && source.top + source.height > 0;
  const start = visible ? source : { ...source, left: (window.innerWidth - source.width) / 2, top: window.innerHeight - source.height - 24 };
  place(frameRect(start, openBook));
  draw(started);
  const width = Math.min(window.innerWidth * .56, window.innerHeight * .67, 710);
  const height = width * .39;
  moveTo(frameRect({ left: (window.innerWidth - width) / 2, top: window.innerHeight * .68 - height / 2, width, height }, closedBook), CLOSE_MS);
  timeout = window.setTimeout(cancel, ROUTE_LIMIT_MS);
}
