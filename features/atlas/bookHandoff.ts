import { syncAtlasCloudscape } from "./atmosphereClock";
import styles from "./book-handoff.module.css";
import skyStyles from "./cloudscape.module.css";

export type BookHandoff = {
  covered: Promise<void>;
  enterAtlas: (onSkip: () => void) => void;
  reveal: () => void;
  cancel: () => void;
};

const HANDOFF_KEY = Symbol.for("agentify.atlas.book-handoff");
type HandoffWindow = Window & { [HANDOFF_KEY]?: BookHandoff };
const COVER_MS = 300;
let preloaded = false;
let atlasModule: Promise<typeof import("./scene/createAtlas")> | undefined;

export function motionReduced() {
  return document.documentElement.dataset.motion === "reduced"
    || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function economicalConnection() {
  const connection = (navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  }).connection;
  return connection?.saveData || connection?.effectiveType?.endsWith("2g");
}

export function loadAtlasScene() {
  atlasModule ??= import("./scene/createAtlas").catch((error: unknown) => {
    atlasModule = undefined;
    throw error;
  });
  return atlasModule;
}

export function preloadBookJourney() {
  if (preloaded || motionReduced() || economicalConnection()) return;
  preloaded = true;
  const image = new Image();
  image.fetchPriority = "low";
  image.src = "/atlas/arrival-cloudscape.webp";
  void loadAtlasScene().catch(() => { /* The dashboard can retry the import. */ });
}

export function getBookHandoff() {
  return typeof window === "undefined" ? undefined : (window as HandoffWindow)[HANDOFF_KEY];
}

export function beginBookHandoff(stage: HTMLElement, onSkip: () => void, onTimeout: () => void) {
  const host = window as HandoffWindow;
  if (host[HANDOFF_KEY] || motionReduced() || document.hidden || !Element.prototype.animate) return;

  const layer = document.createElement("div");
  layer.className = styles.portal;
  layer.dataset.atlasArrival = "clouds";
  const cloudscape = document.createElement("div");
  cloudscape.className = skyStyles.cloudscape;
  cloudscape.dataset.atlasCloudscape = "arrival";
  if (economicalConnection()) cloudscape.dataset.economy = "";
  cloudscape.setAttribute("aria-hidden", "true");
  syncAtlasCloudscape(cloudscape);
  layer.append(cloudscape);
  const skip = document.createElement("button");
  skip.type = "button";
  skip.className = styles.skip;
  skip.textContent = "Skip intro";
  layer.append(skip);

  let resolveCovered!: () => void;
  const covered = new Promise<void>((resolve) => { resolveCovered = resolve; });
  let skipAction = onSkip;
  let revealAnimation: Animation | undefined;
  let frame = 0;
  const cover = layer.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration: COVER_MS, easing: "cubic-bezier(.34,.04,.24,1)", fill: "both",
  });
  // A slow route should release the cover, without counting as a learner skip.
  let timeout = window.setTimeout(() => {
    onTimeout();
    cancel();
  }, 6500);
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const preferences = new MutationObserver(checkPreferences);
  preferences.observe(document.documentElement, { attributeFilter: ["data-motion"] });
  motion.addEventListener("change", checkPreferences);
  document.addEventListener("visibilitychange", checkPreferences);

  function checkPreferences() {
    if (motionReduced() || document.hidden) continueWithoutIntro();
  }

  function cancel() {
    window.clearTimeout(timeout);
    cancelAnimationFrame(frame);
    preferences.disconnect();
    motion.removeEventListener("change", checkPreferences);
    document.removeEventListener("visibilitychange", checkPreferences);
    layer.remove();
    cover.cancel();
    revealAnimation?.cancel();
    stage.removeAttribute("data-book-exit");
    stage.inert = false;
    if (host[HANDOFF_KEY] === handoff) delete host[HANDOFF_KEY];
    resolveCovered();
  }

  function continueWithoutIntro() {
    if (!layer.isConnected) return;
    skipAction();
    cancel();
  }

  const handoff: BookHandoff = {
    covered,
    enterAtlas(onAtlasSkip) {
      if (!layer.isConnected) return;
      skipAction = onAtlasSkip;
      window.clearTimeout(timeout);
      // A slow canvas can outlive the bridge. Let the dashboard handle loading
      // while preserving the intro that will run when its first frame is ready.
      timeout = window.setTimeout(handoff.reveal, 4800);
    },
    reveal() {
      if (!layer.isConnected || revealAnimation || frame) return;
      window.clearTimeout(timeout);
      // Keep the shared cloud view in place through the Atlas's first visible paint.
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!layer.isConnected) return;
        layer.dataset.atlasArrival = "clearing";
        if (document.activeElement === skip) {
          document.querySelector<HTMLElement>("#learning-journey-title")?.focus({ preventScroll: true });
        }
        skip.hidden = true;
        revealAnimation = layer.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: 420, easing: "cubic-bezier(.24,.56,.32,1)", fill: "both",
        });
        void revealAnimation.finished.then(cancel, cancel);
      });
    },
    cancel,
  };
  host[HANDOFF_KEY] = handoff;
  skip.addEventListener("click", continueWithoutIntro);
  const hadFocus = stage.contains(document.activeElement);
  document.body.append(layer);
  stage.dataset.bookExit = "";
  stage.inert = true;
  if (hadFocus) skip.focus({ preventScroll: true });
  void cover.finished.then(resolveCovered, resolveCovered);
  return handoff;
}
