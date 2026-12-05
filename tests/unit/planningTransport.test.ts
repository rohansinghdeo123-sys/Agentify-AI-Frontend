import { afterEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/planning/[...segments]/route";

const base = "https://agentifyai.test/api/planning/";
const backend = "https://backend.test";
const params = (...segments: string[]) => ({ params: Promise.resolve({ segments }) });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Planning transport", () => {
  it("passes through the authenticated roadmap request without forwarding cookies", async () => {
    vi.stubEnv("NEXT_PUBLIC_BACKEND_URL", backend);
    const fetcher = vi.fn().mockResolvedValue(Response.json({ saved: true }, {
      headers: { "X-Request-ID": "route-receipt" },
    }));
    vi.stubGlobal("fetch", fetcher);
    const body = JSON.stringify({ chapters: [{ chapter_ref: "redox_reactions", chapter_proficiency: "new_to_it" }], study_time_today: "60" });
    const response = await POST(new Request(base + "start/student-id", {
      method: "POST", body, headers: { Authorization: "Bearer test-token", Cookie: "private=1" },
    }), params("start", "student-id"));

    const [url, options] = fetcher.mock.calls[0];
    expect(url).toBe(backend + "/planning/route/start/student-id");
    expect(options.body).toBe(body);
    expect(Object.fromEntries(options.headers)).toEqual({ authorization: "Bearer test-token", "content-type": "application/json" });
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("X-Request-ID")).toBe("route-receipt");
    expect(await response.json()).toEqual({ saved: true });
  });

  it("rejects unauthenticated requests and out-of-scope endpoints before fetching", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    expect((await GET(new Request(base + "catalog"), params("catalog"))).status).toBe(401);
    expect((await GET(new Request(base + "profile/student-id"), params("profile", "student-id"))).status).toBe(404);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("returns an actionable status when the upstream connection fails", async () => {
    vi.stubEnv("NEXT_PUBLIC_BACKEND_URL", backend);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    const response = await GET(new Request(base + "catalog", {
      headers: { Authorization: "Bearer test-token" },
    }), params("catalog"));
    expect(response.status).toBe(502);
  });
});
