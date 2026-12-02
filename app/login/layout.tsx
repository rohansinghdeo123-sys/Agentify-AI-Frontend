import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Sign In | AgentifyAI",
  description: "Sign in to AgentifyAI to plan your study sessions, ask questions, and resume your learning journey.",
  alternates: { canonical: "https://agentifyai.in/login" },
};

export default function LoginLayout({ children }: { children: ReactNode }) {
  return children;
}
