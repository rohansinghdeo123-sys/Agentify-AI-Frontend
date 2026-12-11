import { ApiRequestError, apiJson } from "@/lib/apiClient";
import { normalizeClassLevel } from "@/lib/syllabusIdentity";
import {
  normalizePlanningPortfolio,
  normalizePlanningRoadmap,
  normalizeStudyRouteAdvanceResult,
  normalizeStudyRouteState,
  type PlanningPlan,
  type PlanningPortfolio,
  type PlanningRoadmap,
  type PlanningScope,
  type PlanningStudyTime,
  type StudyRouteAdvanceRequest,
  type StudyRouteAdvanceResult,
  type StudyRouteBranchRequest,
  type StudyRouteHeartbeatRequest,
  type StudyRouteStartRequest,
  type StudyRouteState,
} from "./contracts";
import { planningEndpoints, type PlanningEndpoint } from "./transport";

export type PlanningRequestContext = {
  backendURL?: string;
  getAuthHeaders: () => Promise<HeadersInit>;
  userId: string;
};

export type PlanningCatalogChapter = {
  label: string;
  value: string;
  subject: string;
  classLevel: string;
  order?: number;
  aliases?: string[];
  planningSupported: true;
  roadmapVersion: "planning_roadmap_v2";
};

export type PlanningCatalog = {
  chapters: PlanningCatalogChapter[];
};

export type PlanningApiErrorCode =
  | "auth_required"
  | "rate_limited"
  | "timeout"
  | "service_unavailable"
  | "invalid_response";

export class PlanningApiError extends Error {
  code: PlanningApiErrorCode;
  status: number;

  constructor(message: string, code: PlanningApiErrorCode, status = 0) {
    super(message);
    this.name = "PlanningApiError";
    this.code = code;
    this.status = status;
  }
}

function getBackendURL(override?: string) {
  const configured = override || process.env.NEXT_PUBLIC_BACKEND_URL;
  if (!configured && process.env.NODE_ENV === "production") {
    throw new PlanningApiError("The Planning service is not configured for this deployment.", "service_unavailable");
  }
  return (configured || "http://127.0.0.1:8000").replace(/\/$/, "");
}

function planningURL(context: PlanningRequestContext, action: PlanningEndpoint) {
  const backend = getBackendURL(context.backendURL);
  const userPart = action === "catalog" ? "" : `/${encodeURIComponent(context.userId)}`;
  if (typeof window !== "undefined" && !context.backendURL && backend.startsWith("https://")) {
    return `/api/planning/${action}${userPart}`;
  }
  return `${backend}${planningEndpoints[action].path}${userPart}`;
}

async function jsonHeaders(getAuthHeaders: () => Promise<HeadersInit>) {
  const headers = new Headers(await getAuthHeaders());
  headers.set("Content-Type", "application/json");
  return headers;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

const CLASS_11_CHEMISTRY_CHAPTERS = [
  {
    value: "some_basic_concepts_of_chemistry",
    label: "Some Basic Concepts of Chemistry",
    classLevel: "Class 11",
    subject: "Chemistry",
    aliases: ["matter", "Basic Concepts of Chemistry", "basic-concepts-of-chemistry", "ncert_class_11_chemistry_chapter_1_some_basic_concepts_of_chemistry"],
  },
  {
    value: "structure_of_atom",
    label: "Structure of Atom",
    classLevel: "Class 11",
    subject: "Chemistry",
    aliases: ["Atomic Structure", "structure-of-atom", "NCERT Class 11 Chemistry Chapter 2", "ncert_class_11_chemistry_chapter_2_structure_of_atom"],
  },
  {
    value: "classification_of_elements_and_periodicity_in_properties",
    label: "Classification of Elements and Periodicity in Properties",
    classLevel: "Class 11",
    subject: "Chemistry",
    aliases: ["Periodicity", "Classification of Elements", "NCERT Class 11 Chemistry Chapter 3", "ncert_class_11_chemistry_chapter_3_classification_of_elements_and_periodicity_in_properties"],
  },
  {
    value: "chemical_bonding_and_molecular_structure",
    label: "Chemical Bonding and Molecular Structure",
    classLevel: "Class 11",
    subject: "Chemistry",
    aliases: ["Chemical Bonding", "Molecular Structure", "NCERT Class 11 Chemistry Chapter 4", "ncert_class_11_chemistry_chapter_4_chemical_bonding_and_molecular_structure"],
  },
  {
    value: "thermodynamics",
    label: "Thermodynamics",
    classLevel: "Class 11",
    subject: "Chemistry",
    aliases: ["Chemical Thermodynamics", "NCERT Class 11 Chemistry Chapter 5", "ncert_class_11_chemistry_chapter_5_thermodynamics"],
  },
  {
    value: "equilibrium",
    label: "Equilibrium",
    classLevel: "Class 11",
    subject: "Chemistry",
    aliases: ["Chemical Equilibrium", "Ionic Equilibrium", "NCERT Class 11 Chemistry Chapter 6", "ncert_class_11_chemistry_chapter_6_equilibrium"],
  },
  {
    value: "redox_reactions",
    label: "Redox Reactions",
    classLevel: "Class 11",
    subject: "Chemistry",
    aliases: ["Redox", "Oxidation and Reduction", "NCERT Class 11 Chemistry Chapter 7", "ncert_class_11_chemistry_chapter_7_redox_reactions"],
  },
  {
    value: "organic_chemistry_some_basic_principles_and_techniques",
    label: "Organic Chemistry - Some Basic Principles and Techniques",
    classLevel: "Class 11",
    subject: "Chemistry",
    aliases: ["Organic Chemistry", "Basic Principles of Organic Chemistry", "NCERT Class 11 Chemistry Chapter 8", "ncert_class_11_chemistry_chapter_8_organic_chemistry_some_basic_principles_and_techniques"],
  },
  {
    value: "hydrocarbons",
    label: "Hydrocarbons",
    classLevel: "Class 11",
    subject: "Chemistry",
    aliases: ["Hydrocarbon", "NCERT Class 11 Chemistry Chapter 9", "ncert_class_11_chemistry_chapter_9_hydrocarbons"],
  },
] as const;

// Only these two existed before the backend published per-chapter Planning
// capability metadata. Keep the legacy bridge narrow so a builtin Study
// catalog never implies that an un-ingested Planning curriculum is available.
const LEGACY_REGISTERED_PLANNING_CHAPTERS = CLASS_11_CHEMISTRY_CHAPTERS.slice(0, 2);

/** Stable allow-list used only to validate an already-saved roadmap offline. */
export const BUILTIN_PLANNING_CHAPTERS: PlanningCatalogChapter[] = CLASS_11_CHEMISTRY_CHAPTERS.map(
  (chapter, index) => ({
    ...chapter,
    aliases: [...chapter.aliases],
    order: index + 1,
    planningSupported: true,
    roadmapVersion: "planning_roadmap_v2",
  }),
);

function normalizeCatalogIdentity(value: string) {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function normalizePlanningClass(value: string) {
  return normalizeClassLevel(value);
}

function planningClassLabel(value: string) {
  const normalized = normalizePlanningClass(value);
  return /^\d+$/.test(normalized) ? `Class ${normalized}` : value.trim();
}

export function planningCatalogClassMatches(left: string, right: string) {
  return normalizePlanningClass(left) === normalizePlanningClass(right);
}

function knownLegacyPlanningChapter(
  chapter: { value: string; label: string; aliases: string[] },
  classLevel: string,
  subject: string,
) {
  const chapterIdentities = [chapter.value, chapter.label, ...chapter.aliases].map(normalizeCatalogIdentity);
  return LEGACY_REGISTERED_PLANNING_CHAPTERS.find((candidate) => {
    const knownChapterIdentities = [candidate.value, candidate.label, ...candidate.aliases]
      .map(normalizeCatalogIdentity);
    return normalizePlanningClass(classLevel) === normalizePlanningClass(candidate.classLevel)
      && normalizeCatalogIdentity(subject) === normalizeCatalogIdentity(candidate.subject)
      && chapterIdentities.some((identity) => knownChapterIdentities.includes(identity));
  });
}

export function planningCatalogChapterMatches(chapter: PlanningCatalogChapter, requested: string) {
  const identity = normalizeCatalogIdentity(requested);
  return Boolean(
    identity
    && (
      normalizeCatalogIdentity(chapter.value) === identity
      || normalizeCatalogIdentity(chapter.label) === identity
      || chapter.aliases?.some((alias) => normalizeCatalogIdentity(alias) === identity)
    ),
  );
}

export function planningCatalogScopeMatches(
  chapter: Pick<PlanningCatalogChapter, "classLevel" | "subject">,
  classLevel: string,
  subject: string,
) {
  return planningCatalogClassMatches(chapter.classLevel, classLevel)
    && normalizeCatalogIdentity(chapter.subject) === normalizeCatalogIdentity(subject);
}

/** Prevent saved/deep-linked roadmaps from rendering outside the supported Planning catalog. */
export function isPlanningPlanSupported(plan: PlanningPlan, chapters: PlanningCatalogChapter[]) {
  const chapter = chapters.find((candidate) => (
    candidate.planningSupported === true
    && normalizePlanningClass(candidate.classLevel) === normalizePlanningClass(plan.scope.classLevel)
    && normalizeCatalogIdentity(candidate.subject) === normalizeCatalogIdentity(plan.scope.subject)
    && planningCatalogChapterMatches(candidate, plan.scope.chapter)
  ));
  return Boolean(
    chapter
    && planningCatalogChapterMatches(chapter, plan.roadmap.chapter_slug)
    && normalizePlanningClass(chapter.classLevel) === normalizePlanningClass(plan.roadmap.class_level)
    && normalizeCatalogIdentity(chapter.subject) === normalizeCatalogIdentity(plan.roadmap.subject)
  );
}

export async function fetchPlanningCatalog(
  context: PlanningRequestContext,
  signal?: AbortSignal,
  forceFresh = false,
): Promise<PlanningCatalog> {
  const payload = await apiJson<unknown>(planningURL(context, "catalog"), {
    headers: await context.getAuthHeaders(),
    cacheKey: `planning-catalog:v2:${context.userId}`,
    cacheTtlMs: 60000,
    forceFresh,
    retries: 1,
    timeoutMs: 10000,
    signal,
  });
  if (!isRecord(payload)) {
    throw new PlanningApiError("The syllabus catalog could not be read.", "invalid_response");
  }

  const chapters: PlanningCatalogChapter[] = [];
  const seen = new Set<string>();

  const addChapter = ({
    value,
    label,
    subject,
    classLevel,
    order,
    aliases,
  }: Omit<PlanningCatalogChapter, "planningSupported" | "roadmapVersion">) => {
    if (!value || !label || !subject || !classLevel) return;
    const identity = `${normalizePlanningClass(classLevel)}\u0000${normalizeCatalogIdentity(subject)}\u0000${normalizeCatalogIdentity(value)}`;
    if (seen.has(identity)) return;
    seen.add(identity);
    chapters.push({
      label,
      value,
      subject,
      classLevel: planningClassLabel(classLevel),
      order,
      ...(aliases?.length ? { aliases } : {}),
      planningSupported: true,
      roadmapVersion: "planning_roadmap_v2",
    });
  };

  const manifestContainer = isRecord(payload.planning) ? payload.planning : null;
  const manifestEntries = Array.isArray(payload.planning_chapters)
    ? payload.planning_chapters
    : manifestContainer && Array.isArray(manifestContainer.chapters)
      ? manifestContainer.chapters
      : null;

  if (manifestEntries) {
    manifestEntries.forEach((rawEntry) => {
      if (!isRecord(rawEntry) || rawEntry.supported !== true || rawEntry.roadmap_version !== "planning_roadmap_v2") return;
      const value = typeof rawEntry.canonical_slug === "string" ? rawEntry.canonical_slug.trim() : "";
      const label = typeof rawEntry.name === "string" ? rawEntry.name.trim() : value;
      const subject = typeof rawEntry.subject === "string" ? rawEntry.subject.trim() : "";
      const classLevel = typeof rawEntry.class_level === "string" ? rawEntry.class_level.trim() : "";
      const aliases = Array.isArray(rawEntry.aliases)
        ? rawEntry.aliases.filter((alias): alias is string => typeof alias === "string" && Boolean(alias.trim()))
        : [];
      addChapter({
        value,
        label,
        subject,
        classLevel,
        order: typeof rawEntry.chapter_number === "number" ? rawEntry.chapter_number : undefined,
        aliases,
      });
    });
  }

  if (Array.isArray(payload.subjects)) {
    // The published syllabus is also a Planning source of truth. Reading it in
    // addition to the capability manifest keeps newly ingested chapters
    // visible during rolling deployments where the manifest may still contain
    // only the original registered curricula.
    const publishedCatalog = payload.source === "published";
    payload.subjects.forEach((rawGroup) => {
      if (!isRecord(rawGroup) || !Array.isArray(rawGroup.chapters)) return;
      const subject = typeof rawGroup.subject === "string" ? rawGroup.subject.trim() : "";
      const classLevel = typeof rawGroup.class_level === "string" ? rawGroup.class_level.trim() : "";
      if (!subject || !classLevel) return;
      rawGroup.chapters.forEach((rawChapter) => {
        if (!isRecord(rawChapter)) return;
        const rawValue = typeof rawChapter.slug === "string" ? rawChapter.slug.trim() : "";
        const rawLabel = typeof rawChapter.name === "string" ? rawChapter.name.trim() : rawValue;
        const rawAliases = Array.isArray(rawChapter.aliases)
          ? rawChapter.aliases.filter((alias): alias is string => typeof alias === "string" && Boolean(alias.trim()))
          : [];
        const canonicalFallback = knownLegacyPlanningChapter(
          { value: rawValue, label: rawLabel, aliases: rawAliases },
          classLevel,
          subject,
        );
        const capability = isRecord(rawChapter.planning) ? rawChapter.planning : null;
        const attachedSupported = capability
          ? capability.supported === true
            && capability.roadmap_version === "planning_roadmap_v2"
            && typeof capability.canonical_slug === "string"
            && Boolean(capability.canonical_slug.trim())
          : (rawChapter.planning_supported === true && Boolean(canonicalFallback)) || publishedCatalog;
        const legacyFallback = !capability
          && rawChapter.planning_supported === undefined
          && Boolean(canonicalFallback);
        if (!rawValue || (!attachedSupported && !legacyFallback)) return;

        const capabilitySlug = capability && typeof capability.canonical_slug === "string"
          ? capability.canonical_slug.trim()
          : "";
        const value = capabilitySlug || canonicalFallback?.value || rawValue;
        const label = canonicalFallback?.label || rawLabel;
        const aliases = Array.from(new Set([
          ...rawAliases,
          rawValue,
          ...(canonicalFallback ? [rawLabel, ...canonicalFallback.aliases] : []),
        ])).filter((alias) => normalizeCatalogIdentity(alias) !== normalizeCatalogIdentity(value));
        addChapter({
          value,
          label,
          subject,
          classLevel,
          order: typeof rawChapter.chapter_number === "number" ? rawChapter.chapter_number : undefined,
          aliases,
        });
      });
    });
  }
  if (!chapters.length) {
    throw new PlanningApiError(
      "No Planning-ready chapters are available in your published syllabus yet.",
      "invalid_response",
    );
  }
  return {
    chapters,
  };
}

export function normalizePlanningError(error: unknown, fallback: string) {
  if (error instanceof PlanningApiError) return error;
  if (error instanceof ApiRequestError) {
    if (error.status === 401 || error.status === 403) {
      return new PlanningApiError("Your learning session expired. Please sign in again.", "auth_required", error.status);
    }
    if (error.status === 429) {
      return new PlanningApiError("The planner is busy right now. Wait a moment and try again.", "rate_limited", error.status);
    }
    if (error.status === 408 || error.status === 504) {
      return new PlanningApiError("The planner took too long to respond. Please try again.", "timeout", error.status);
    }
    if (error.status >= 500 || error.status === 0) {
      return new PlanningApiError("The planning service is temporarily unavailable. Your setup is still safe on this device.", "service_unavailable", error.status);
    }
    return new PlanningApiError(error.message || fallback, "invalid_response", error.status);
  }
  if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) {
    return new PlanningApiError("The planner took too long to respond. Your selections are saved. Please try again.", "timeout");
  }
  if (error instanceof TypeError) {
    return new PlanningApiError("We couldn't reach Planning. Your selections are saved. Check your connection and try again.", "service_unavailable");
  }
  return new PlanningApiError(
    error instanceof Error && error.message ? error.message : fallback,
    "service_unavailable",
  );
}

const STUDY_TIME_BUDGETS: Record<PlanningStudyTime, number | null> = {
  "15": 15,
  "30": 30,
  "60": 60,
  "120_plus": 120,
};

function validSessionDuration(value: number | undefined) {
  return Number.isInteger(value) && Number(value) >= 15 && Number(value) <= 120
    ? Number(value)
    : null;
}

function assertPlanningTimeApplied(
  response: Pick<PlanningRoadmap | PlanningPortfolio, "study_time_today" | "session_duration_minutes">
    & { daily_route?: PlanningRoadmap["daily_route"]; today_route?: PlanningPortfolio["today_route"] },
  scope: PlanningScope,
) {
  const selectedTime = scope.studyTimeToday || null;
  const sessionDuration = validSessionDuration(scope.sessionDurationMinutes);
  const route = response.daily_route || response.today_route;
  const expectedSource = selectedTime
    ? "student_choice"
    : sessionDuration !== null
      ? "session_state"
      : "default_focus";
  const expectedBudget = selectedTime
    ? STUDY_TIME_BUDGETS[selectedTime]
    : sessionDuration !== null
      ? Math.floor(sessionDuration / 5) * 5
      : 30;

  if (
    response.study_time_today !== selectedTime
    || response.session_duration_minutes !== sessionDuration
    || !route
    || route.source !== expectedSource
    || route.budget_minutes !== expectedBudget
  ) {
    throw new PlanningApiError(
      "The planner did not apply your selected study time. Please build the roadmap again.",
      "invalid_response",
    );
  }
}

export async function generatePlanningRoadmap(
  context: PlanningRequestContext,
  scope: PlanningScope,
  signal?: AbortSignal,
): Promise<PlanningRoadmap> {
  try {
    const sessionDurationMinutes = scope.sessionDurationMinutes;
    const hasSessionDuration = Number.isInteger(sessionDurationMinutes)
      && Number(sessionDurationMinutes) >= 15
      && Number(sessionDurationMinutes) <= 120;
    const mission = await apiJson<unknown>(
      `${getBackendURL(context.backendURL)}/coach/autonomous-study/${encodeURIComponent(context.userId)}`,
      {
        method: "POST",
        headers: await jsonHeaders(context.getAuthHeaders),
        body: JSON.stringify({
          current_chapter: scope.chapter,
          subject: scope.subject,
          class_level: scope.classLevel,
          chapter_proficiency: scope.chapterProficiency,
          ...(scope.studyTimeToday
            ? { study_time_today: scope.studyTimeToday }
            : {}),
          ...(hasSessionDuration
            ? { session_duration_minutes: sessionDurationMinutes }
            : {}),
        }),
        retries: 0,
        timeoutMs: 45000,
        forceFresh: true,
        signal,
      },
    );

    const roadmap = normalizePlanningRoadmap(mission);
    if (!roadmap) {
      throw new PlanningApiError("The planner returned an incomplete roadmap. Please try again.", "invalid_response");
    }
    assertPlanningTimeApplied(roadmap, scope);
    return roadmap;
  } catch (error) {
    throw normalizePlanningError(error, "Your plan could not be created.");
  }
}

export async function generatePlanningPortfolio(
  context: PlanningRequestContext,
  scopes: PlanningScope[],
  signal?: AbortSignal,
): Promise<PlanningPortfolio> {
  if (!scopes.length || scopes.length > 6) {
    throw new PlanningApiError("Choose between one and six chapters for this roadmap.", "invalid_response");
  }
  const [firstScope] = scopes;
  if (scopes.some((scope) => (
    scope.classLevel !== firstScope.classLevel
    || scope.subject !== firstScope.subject
    || scope.studyTimeToday !== firstScope.studyTimeToday
    || scope.sessionDurationMinutes !== firstScope.sessionDurationMinutes
  ))) {
    throw new PlanningApiError("Every selected chapter must belong to the same class, subject, and study session.", "invalid_response");
  }

  try {
    const sessionDurationMinutes = firstScope.sessionDurationMinutes;
    const hasSessionDuration = Number.isInteger(sessionDurationMinutes)
      && Number(sessionDurationMinutes) >= 15
      && Number(sessionDurationMinutes) <= 120;
    const portfolio = await apiJson<unknown>(
      planningURL(context, "portfolio"),
      {
        method: "POST",
        headers: await jsonHeaders(context.getAuthHeaders),
        body: JSON.stringify({
          class_level: firstScope.classLevel,
          subject: firstScope.subject,
          chapters: scopes.map((scope) => ({
            chapter_ref: scope.chapter,
            chapter_proficiency: scope.chapterProficiency,
          })),
          ...(firstScope.studyTimeToday
            ? { study_time_today: firstScope.studyTimeToday }
            : {}),
          ...(hasSessionDuration
            ? { session_duration_minutes: sessionDurationMinutes }
            : {}),
        }),
        retries: 0,
        timeoutMs: 45000,
        forceFresh: true,
        signal,
      },
    );
    const normalized = normalizePlanningPortfolio(portfolio);
    if (!normalized) {
      throw new PlanningApiError("The planner returned an incomplete chapter portfolio. Please try again.", "invalid_response");
    }
    if (
      normalized.user_id !== context.userId
      || normalizePlanningClass(normalized.class_level) !== normalizePlanningClass(firstScope.classLevel)
      || normalizeCatalogIdentity(normalized.subject) !== normalizeCatalogIdentity(firstScope.subject)
    ) {
      throw new PlanningApiError("The planner returned a roadmap for a different student or syllabus. Please try again.", "invalid_response");
    }
    assertPlanningTimeApplied(normalized, firstScope);
    return normalized;
  } catch (error) {
    throw normalizePlanningError(error, "Your multi-chapter roadmap could not be created.");
  }
}

export function planningErrorMessage(error: unknown) {
  return normalizePlanningError(error, "The planning request could not be completed.").message;
}


// =============================================================
// PLANNING ↔ STUDY LAB — SHARED ROUTE API
// =============================================================
function matchesStudyRoute(route: StudyRouteState, userId: string, payload: StudyRouteStartRequest) {
  const portfolio = route.portfolio;
  if (!portfolio || portfolio.user_id !== userId || route.user_id !== userId || route.status === "completed"
    || !planningCatalogClassMatches(portfolio.class_level, payload.class_level)
    || normalizeCatalogIdentity(portfolio.subject) !== normalizeCatalogIdentity(payload.subject)
    || portfolio.study_time_today !== (payload.study_time_today ?? null)
    || portfolio.session_duration_minutes !== (payload.session_duration_minutes ?? null)
    || portfolio.chapters.length !== payload.chapters.length) return false;

  const chapterIdentity = (ref: string) => {
    const knownChapter = BUILTIN_PLANNING_CHAPTERS.find((chapter) =>
      planningCatalogScopeMatches(chapter, payload.class_level, payload.subject)
      && planningCatalogChapterMatches(chapter, ref));
    return normalizeCatalogIdentity(knownChapter?.value ?? ref);
  };
  const selected = new Map(payload.chapters.map((chapter) => [
    chapterIdentity(chapter.chapter_ref), chapter.chapter_proficiency,
  ]));
  const saved = new Map(portfolio.chapters.map((chapter) => [
    chapterIdentity(chapter.chapter_slug), chapter.chapter_proficiency,
  ]));
  return selected.size === payload.chapters.length && selected.size === saved.size
    && [...selected].every(([chapter, proficiency]) => saved.get(chapter) === proficiency);
}

/** Persist the selections before opening the roadmap or Study Lab. */
export async function startStudyRoute(
  context: PlanningRequestContext,
  payload: StudyRouteStartRequest,
  signal?: AbortSignal,
): Promise<StudyRouteState> {
  try {
    const response = await apiJson<unknown>(
      planningURL(context, "start"),
      {
        method: "POST",
        headers: await jsonHeaders(context.getAuthHeaders),
        body: JSON.stringify(payload),
        retries: 0,
        timeoutMs: 45000,
        forceFresh: true,
        signal,
      },
    );
    const normalized = normalizeStudyRouteState(response);
    if (!normalized || normalized.user_id !== context.userId || normalized.portfolio?.user_id !== context.userId) {
      throw new PlanningApiError(
        "The shared route could not be saved. Please try again.",
        "invalid_response",
      );
    }
    return normalized;
  } catch (error) {
    const failure = normalizePlanningError(error, "Your learning route could not be started.");
    if (!signal?.aborted && (failure.code === "service_unavailable" || failure.code === "timeout")) {
      // The request may have committed before the connection dropped. Verify
      // the saved route with a read instead of submitting a second write.
      const route = await getCurrentStudyRoute(context, signal, { retries: 0, timeoutMs: 5000 }).catch(() => null);
      if (route && matchesStudyRoute(route, context.userId, payload)) return route;
    }
    throw failure;
  }
}

/**
 * Read today's persisted route. Returns null when no route exists yet, so
 * callers can fall back to the portfolio-only view without treating it as
 * an error.
 */
export async function getCurrentStudyRoute(
  context: PlanningRequestContext,
  signal?: AbortSignal,
  { retries = 1, timeoutMs = 10000 }: { retries?: number; timeoutMs?: number } = {},
): Promise<StudyRouteState | null> {
  try {
    const response = await apiJson<unknown>(
      planningURL(context, "current"),
      {
        headers: await context.getAuthHeaders(),
        retries,
        timeoutMs,
        forceFresh: true,
        signal,
      },
    );
    const normalized = normalizeStudyRouteState(response);
    if (normalized && normalized.user_id !== context.userId) {
      throw new PlanningApiError("Your saved route could not be verified. Please retry.", "invalid_response");
    }
    return normalized;
  } catch (error) {
    if (error instanceof ApiRequestError && error.status === 404) {
      return null;
    }
    throw normalizePlanningError(error, "Your learning route could not be read.");
  }
}

/**
 * Record Study Lab completion for the current unit and return the next action.
 *
 * Planning and Study Lab remain consistent because the backend writes scored
 * evidence through the same tables Planning reads from, then recomputes the
 * roadmap engine's next step.
 */
export async function advanceStudyRoute(
  context: PlanningRequestContext,
  payload: StudyRouteAdvanceRequest,
  signal?: AbortSignal,
): Promise<StudyRouteAdvanceResult> {
  try {
    const response = await apiJson<unknown>(
      `${getBackendURL(context.backendURL)}/planning/route/advance/${encodeURIComponent(context.userId)}`,
      {
        method: "POST",
        headers: await jsonHeaders(context.getAuthHeaders),
        body: JSON.stringify(payload),
        retries: 0,
        timeoutMs: 30000,
        forceFresh: true,
        signal,
      },
    );
    const normalized = normalizeStudyRouteAdvanceResult(response);
    if (!normalized) {
      throw new PlanningApiError(
        "The completed step could not be saved. Please try again.",
        "invalid_response",
      );
    }
    return normalized;
  } catch (error) {
    throw normalizePlanningError(error, "Your completed step could not be saved.");
  }
}

/**
 * Temporarily branch Study Lab to a prerequisite or revision unit.
 * The backend rejects any reason other than the two permitted values.
 */
export async function branchStudyRoute(
  context: PlanningRequestContext,
  payload: StudyRouteBranchRequest,
  signal?: AbortSignal,
): Promise<StudyRouteState> {
  try {
    const response = await apiJson<unknown>(
      `${getBackendURL(context.backendURL)}/planning/route/branch/${encodeURIComponent(context.userId)}`,
      {
        method: "POST",
        headers: await jsonHeaders(context.getAuthHeaders),
        body: JSON.stringify(payload),
        retries: 0,
        timeoutMs: 15000,
        forceFresh: true,
        signal,
      },
    );
    const normalized = normalizeStudyRouteState(response);
    if (!normalized) {
      throw new PlanningApiError(
        "The branch could not be applied. Please try again.",
        "invalid_response",
      );
    }
    return normalized;
  } catch (error) {
    throw normalizePlanningError(error, "The revision branch could not be applied.");
  }
}

/**
 * Mark today's route as completed for the student ("Done for Today").
 */
export async function completeStudyRouteToday(
  context: PlanningRequestContext,
  signal?: AbortSignal,
): Promise<StudyRouteState> {
  try {
    const response = await apiJson<unknown>(
      `${getBackendURL(context.backendURL)}/planning/route/complete-today/${encodeURIComponent(context.userId)}`,
      {
        method: "POST",
        headers: await jsonHeaders(context.getAuthHeaders),
        retries: 0,
        timeoutMs: 12000,
        forceFresh: true,
        signal,
      },
    );
    const normalized = normalizeStudyRouteState(response);
    if (!normalized) {
      throw new PlanningApiError(
        "Today's route could not be marked complete.",
        "invalid_response",
      );
    }
    return normalized;
  } catch (error) {
    throw normalizePlanningError(error, "Today's route could not be closed.");
  }
}

/**
 * Persist a lightweight mid-step position marker for "Continue Learning".
 * Called on page navigation, refresh, and background save. Best-effort:
 * callers may ignore failures because the next real advance will still land.
 */
export async function recordStudyRouteHeartbeat(
  context: PlanningRequestContext,
  payload: StudyRouteHeartbeatRequest,
  signal?: AbortSignal,
): Promise<StudyRouteState | null> {
  try {
    const response = await apiJson<unknown>(
      `${getBackendURL(context.backendURL)}/planning/route/heartbeat/${encodeURIComponent(context.userId)}`,
      {
        method: "POST",
        headers: await jsonHeaders(context.getAuthHeaders),
        body: JSON.stringify(payload),
        retries: 0,
        timeoutMs: 8000,
        forceFresh: true,
        signal,
      },
    );
    return normalizeStudyRouteState(response);
  } catch (error) {
    if (error instanceof ApiRequestError && error.status === 404) {
      return null;
    }
    throw normalizePlanningError(error, "The route position could not be saved.");
  }
}
