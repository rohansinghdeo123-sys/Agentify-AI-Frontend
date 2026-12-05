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
const openBook = { left: .02997, top: .51868, width: .96115, height: .42003 };
const closedBook = { left: .23307, top: .6293, width: .67259, height: .35725 };
const COLUMNS = 7;
const ROWS = 4;
const FRAME_COUNT = 28;
const CLOSE_MS = 560;
const ROUTE_LIMIT_MS = 4000;
const ATLAS_LIMIT_MS = 12000;
const EASE = "cubic-bezier(.22, .67, .22, 1)";
const HANDOFF_KEY = Symbol.for("agentify.atlas.book-handoff");
type HandoffWindow = Window & { [HANDOFF_KEY]?: Handoff };
let cachedSprite: { mode: Theme; image: HTMLImageElement } | undefined;

const theme = (): Theme => document.documentElement.dataset.theme === "dark" ? "dark" : "light";
const sprite = (mode: Theme) => `/atlas/entry-book-fold-${mode}.webp`;
const reduced = () => document.documentElement.dataset.motion === "reduced" ||
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function preloadBookClose() {
  if (reduced() || (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
  const mode = theme();
  if (cachedSprite?.mode === mode) return;
  const image = new Image();
  image.fetchPriority = "low";
  cachedSprite = { mode, image };
  image.src = sprite(mode);
  void image.decode().catch(() => {
    if (cachedSprite?.image === image) cachedSprite = undefined;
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

export function beginBookHandoff(source: HTMLElement) {
  const mode = theme();
  const image = cachedSprite?.mode === mode ? cachedSprite.image : undefined;
  const host = window as HandoffWindow;
  if (host[HANDOFF_KEY] || reduced() || document.hidden || !image?.complete || !image.naturalWidth || !Element.prototype.animate) return;
  const sourceRect = source.getBoundingClientRect();
  if (!sourceRect.width || !sourceRect.height) return;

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
  let closeGuard = 0;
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

  function showPose(pose: number) {
    if (pose === lastPose) return;
    lastPose = pose;
    book.style.backgroundPosition = `${(pose % COLUMNS) * 100 / (COLUMNS - 1)}% ${Math.floor(pose / COLUMNS) * 100 / (ROWS - 1)}%`;
  }

  function finishClose() {
    if (book.dataset.bookHandoff !== "closing" || !stillActive()) return;
    showPose(FRAME_COUNT - 1);
    book.dataset.bookHandoff = "closed";
    book.dataset.bookLatched = "";
    cancelAnimationFrame(frame);
    window.clearTimeout(closeGuard);
    // Give the closed cover one frame on Login before the route changes.
    frame = requestAnimationFrame(resolveClosed);
    routeWatch = window.setInterval(stillActive, 120);
  }

  function draw(now: number) {
    if (!stillActive()) return;
    if (now - started >= CLOSE_MS) {
      finishClose();
      return;
    }
    const pose = Math.floor(Math.max(0, now - started) * FRAME_COUNT / CLOSE_MS);
    showPose(pose);
    frame = requestAnimationFrame(draw);
  }

  function cancel() {
    resolveClosed();
    cancelAnimationFrame(frame);
    window.clearInterval(routeWatch);
    window.clearTimeout(timeout);
    window.clearTimeout(closeGuard);
    movement?.cancel();
    book.remove();
    source.style.visibility = "";
    if (cachedSprite?.image === image) cachedSprite = undefined;
    if (host[HANDOFF_KEY] === handoff) delete host[HANDOFF_KEY];
  }

  const handoff: Handoff = {
    closed,
    holdForAtlas() {
      if (!book.isConnected) return;
      window.clearTimeout(timeout);
      timeout = window.setTimeout(cancel, Math.max(0, ATLAS_LIMIT_MS - (performance.now() - started)));
      const width = Math.min(window.innerWidth * .56, window.innerHeight * .67, 710);
      const height = width * .39;
      try { moveTo(frameRect({ left: (window.innerWidth - width) / 2, top: window.innerHeight * .68 - height / 2, width, height }, closedBook), 220); }
      catch { cancel(); }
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

  const { left, top, width, height } = sourceRect;
  const visible = top >= 0 && sourceRect.bottom <= window.innerHeight;
  const start = { width, height, left: visible ? left : (window.innerWidth - width) / 2, top: visible ? top : window.innerHeight * .22 };
  place(frameRect(start, openBook));
  source.style.visibility = "hidden";
  draw(started);
  closeGuard = window.setTimeout(finishClose, CLOSE_MS + 100);
  timeout = window.setTimeout(cancel, ROUTE_LIMIT_MS);
  return handoff;
}
