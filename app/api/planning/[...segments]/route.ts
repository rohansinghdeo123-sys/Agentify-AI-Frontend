import { planningEndpoints, type PlanningEndpoint } from "@/features/planning/transport";

export const maxDuration = 60;

type Context = { params: Promise<{ segments: string[] }> };

const privateHeaders = { "Cache-Control": "private, no-store" };

function failure(status: number, detail: string) {
  return Response.json({ detail }, { status, headers: privateHeaders });
}

async function forwardPlanningRequest(request: Request, { params }: Context) {
  const [action, userId, ...extra] = (await params).segments;
  if (!Object.hasOwn(planningEndpoints, action) || extra.length) {
    return failure(404, "Planning endpoint not found.");
  }
  const endpoint = planningEndpoints[action as PlanningEndpoint];
  if (action === "catalog" ? userId !== undefined : !userId || !/^[\w:-]{1,128}$/.test(userId)) {
    return failure(404, "Planning endpoint not found.");
  }
  if (request.method !== endpoint.method) {
    return failure(405, "Method not allowed.");
  }

  const authorization = request.headers.get("Authorization");
  if (!authorization || !/^Bearer \S+$/i.test(authorization)) {
    return failure(401, "Authentication required.");
  }
  const backend = process.env.NEXT_PUBLIC_BACKEND_URL?.trim().replace(/\/$/, "");
  if (!backend) return failure(503, "Planning is temporarily unavailable.");

  const headers = new Headers({ Authorization: authorization });
  if (endpoint.method === "POST") headers.set("Content-Type", "application/json");
  const url = `${backend}${endpoint.path}${userId ? `/${encodeURIComponent(userId)}` : ""}`;
  const deadline = AbortSignal.timeout(42_000);

  try {
    const upstream = await fetch(url, {
      method: endpoint.method,
      headers,
      body: endpoint.method === "POST" ? await request.text() : undefined,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.any([request.signal, deadline]),
    });
    const responseHeaders = new Headers(privateHeaders);
    for (const key of ["Content-Type", "X-Request-ID", "Retry-After"]) {
      const value = upstream.headers.get(key);
      if (value) responseHeaders.set(key, value);
    }
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch {
    return deadline.aborted
      ? failure(504, "Planning took too long to respond.")
      : failure(502, "Planning could not connect to the study service.");
  }
}

export { forwardPlanningRequest as GET, forwardPlanningRequest as POST };
