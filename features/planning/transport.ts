export const planningEndpoints = {
  catalog: { method: "GET", path: "/catalog" },
  current: { method: "GET", path: "/planning/route/current" },
  start: { method: "POST", path: "/planning/route/start" },
  portfolio: { method: "POST", path: "/planning/portfolio" },
} as const;

export type PlanningEndpoint = keyof typeof planningEndpoints;
