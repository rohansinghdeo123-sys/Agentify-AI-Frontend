import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  return ["/login", "/privacy", "/terms"].map((path) => ({
    url: `https://agentifyai.in${path}`,
  }));
}
