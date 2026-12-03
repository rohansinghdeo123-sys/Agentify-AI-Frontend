"use client";

import { useState, type CSSProperties } from "react";
import Link from "next/link";
import ChatThinkingLogo from "@/components/brand/ChatThinkingLogo";
import { AppIcon } from "@/components/ui/Polished";
import { cn } from "@/lib/utils";
import styles from "./login-intro.module.css";

const FEATURES = [
  {
    icon: "spark",
    title: "Personal agent",
    detail: "Adapts to your pace",
    example: "Think of a mole like a dozen. Both count things, but a mole counts far more particles than a dozen.",
  },
  {
    icon: "mission",
    title: "Autonomous Mission",
    detail: "Plans your next step",
    example: "With 30 minutes for Chemistry, spend 10 on the mole concept, 15 on practice problems, and 5 on recall.",
  },
  {
    icon: "book",
    title: "Course-grounded",
    detail: "Explains what you study",
    example: "In Class XI NCERT Chemistry, divide 18.0 g of water by its molar mass of about 18.0 g/mol to get 1.00 mol.",
  },
] as const;

export function LoginBrand() {
  return (
    <Link href="/" aria-label="AgentifyAI home" className={cn("auth-brand-lockup group inline-flex items-center gap-3.5", styles.brand)}>
      <span className={styles.mark}>
        <ChatThinkingLogo state="thinking" size={46} className="auth-brand-logo" label="" />
      </span>
      <span className="leading-none">
        <span className={cn("block text-xl font-extrabold tracking-normal", styles.wordmark)} aria-hidden="true">
          {Array.from("AgentifyAI", (letter, index) => (
            <span key={index} className={cn(styles.letter, index >= 8 && styles.accent)} style={{ "--letter-order": index } as CSSProperties}>
              {letter}
            </span>
          ))}
        </span>
        <span className="auth-brand-tagline mt-1.5 block text-[11px] font-semibold tracking-[0.02em]">
          Your personal study agent
        </span>
      </span>
    </Link>
  );
}

export function LoginStudentBadge() {
  return (
    <p className={cn("auth-kicker inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-[0.16em]", styles.badge)}>
      <span aria-hidden="true" />
      Built for focused students
      <svg className={styles.badgeBeam} viewBox="0 0 240 32" preserveAspectRatio="none" focusable="false" aria-hidden="true">
        <defs>
          <linearGradient id="login-student-beam">
            <stop stopColor="var(--ds-accent-teal)" />
            <stop offset="1" stopColor="var(--ds-accent-gold)" />
          </linearGradient>
        </defs>
        <rect x="1" y="1" width="238" height="30" rx="15" pathLength="100" fill="none"
          stroke="url(#login-student-beam)" strokeWidth="1.5" strokeDasharray="19 81" vectorEffect="non-scaling-stroke" />
      </svg>
    </p>
  );
}

export function LoginFeatures() {
  const [active, setActive] = useState<(typeof FEATURES)[number] | null>(null);

  return (
    <section className={cn("w-full max-w-[41rem]", styles.features)} aria-label="How AgentifyAI helps you study">
      <ul role="list" className="auth-proof-row mt-6 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        {FEATURES.map((feature) => (
          <li key={feature.title} className={styles.featureSlot}>
            <button
              type="button"
              aria-expanded={active === feature}
              aria-controls="login-feature-preview"
              onClick={() => setActive((previous) => previous === feature ? null : feature)}
              className={cn("auth-proof-item flex h-full w-full items-center gap-3 rounded-2xl px-3.5 py-3 text-left", styles.featureButton)}
            >
              <span className="auth-proof-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-xl">
                <AppIcon name={feature.icon} className="h-[1.05rem] w-[1.05rem]" />
              </span>
              <span className="min-w-0">
                <span className="block text-[13px] font-bold leading-snug">{feature.title}</span>
                <span className="mt-0.5 block text-[12px] font-medium leading-snug">{feature.detail}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div id="login-feature-preview" aria-live="polite" aria-atomic="true">
        {active && (
          <p className={styles.preview} key={active.title}>
            <strong>{active.title} example</strong>
            {active.example}
          </p>
        )}
      </div>
    </section>
  );
}
