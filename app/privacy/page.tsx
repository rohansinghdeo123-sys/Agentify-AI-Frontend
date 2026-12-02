import Link from "next/link";
import ThemeToggle from "@/components/ThemeToggle";
import styles from "@/app/styles/legal.module.css";
import {
  DATA_REQUEST_LINKS,
  LEGAL_EFFECTIVE_DATE,
  SUPPORT_EMAIL,
  STUDENT_PRIVACY_COMMITMENTS,
} from "@/lib/legal";

export const metadata = {
  title: "Privacy Policy - AgentifyAI",
  description: "Learn how AgentifyAI handles student data and how to request access to or deletion of your data.",
  alternates: { canonical: "https://agentifyai.in/privacy" },
};

const privacySections = [
  {
    title: "Information we collect",
    body:
      "AgentifyAI may collect verified sign-in details from Firebase Auth, display name, class level, onboarding status, study questions, uploaded learning material, generated answers, practice attempts, exam feedback, progress metrics, and basic technical information needed to keep the service reliable.",
  },
  {
    title: "How study data is used",
    body:
      "Study data is used to personalize tutoring, retrieve relevant course material, generate practice, evaluate answers, show progress, power revision queues, protect accounts, debug reliability issues, and improve safety and product quality.",
  },
  {
    title: "AI processing",
    body:
      "Prompts, selected chapters, uploaded material, and conversation context may be sent to AI or retrieval systems to produce educational responses. AgentifyAI should not be used to submit passwords, identity documents, payment details, or private information unrelated to learning.",
  },
  {
    title: "Retention",
    body:
      "Account profile and learning records are retained while the account is active so progress, history, recommendations, and study continuity work across sessions. Support can review export or deletion requests after verifying the account owner.",
  },
  {
    title: "Student and guardian expectations",
    body:
      "Students should use AgentifyAI with appropriate guardian, parent, school, or teacher permission where required. AI feedback is educational support, not a guarantee of marks, exam outcomes, or official academic judgment.",
  },
  {
    title: "Local storage and cookies",
    body:
      "The frontend may use browser storage for theme, drafts, consent state, session UI, and learning-workspace continuity. Firebase and hosting providers may use cookies or similar technologies for authentication and security.",
  },
] as const;

export default function PrivacyPage() {
  return (
    <main id="main-content" className={styles.page}>
      <section className="mx-auto w-full max-w-5xl">
        <nav className={styles.nav} aria-label="Legal navigation">
          <Link href="/login" className={styles.link}>
            Back to sign in
          </Link>
          <div className={styles.navActions}>
            <Link href="/terms" className={styles.link}>
              Terms of Service
            </Link>
            <ThemeToggle compact />
          </div>
        </nav>

        <header className="pt-8 sm:pt-12">
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[var(--ds-accent-teal)]">
            AgentifyAI privacy
          </p>
          <h1 className="mt-4 max-w-3xl text-4xl font-semibold tracking-tight sm:text-5xl">
            Privacy Policy
          </h1>
          <p className="mt-4 text-sm font-semibold text-[var(--ds-text-secondary)]">
            Effective {LEGAL_EFFECTIVE_DATE}
          </p>
          <p className="mt-5 max-w-3xl text-sm leading-7 text-[var(--ds-text-secondary)] sm:text-base">
            This policy explains how AgentifyAI handles student profile data, study activity, uploaded material,
            AI interactions, and account requests.
          </p>
        </header>

        <div className="mt-10 grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <section className="space-y-4" aria-label="Privacy sections">
            {privacySections.map((section) => (
              <article
                key={section.title}
                className={styles.section}
              >
                <h2 className="text-lg font-semibold tracking-tight">{section.title}</h2>
                <p className="mt-3 text-[var(--ds-text-secondary)]">
                  {section.body}
                </p>
              </article>
            ))}
          </section>

          <aside className="space-y-4 lg:sticky lg:top-6 lg:self-start">
            <div className={`${styles.support} ${styles.commitments}`}>
              <h2 className="text-sm font-bold uppercase tracking-[0.14em] text-[var(--ds-accent-teal)]">
                Privacy commitments
              </h2>
              <ul className="mt-4 space-y-3 text-sm leading-6 text-[var(--ds-text-secondary)]">
                {STUDENT_PRIVACY_COMMITMENTS.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>

            <div className={styles.support}>
              <h2 className="text-sm font-bold uppercase tracking-[0.14em] text-[var(--ds-text-secondary)]">
                Your choices
              </h2>
              <div className="mt-4 space-y-3">
                {DATA_REQUEST_LINKS.map((item) => (
                  <a
                    key={item.label}
                    href={item.href}
                    className={styles.supportLink}
                  >
                    <span className="text-sm font-semibold text-[var(--ds-text-primary)]">
                      {item.label}
                    </span>
                    <span className="mt-1 block text-sm leading-5 text-[var(--ds-text-secondary)]">
                      {item.detail}
                    </span>
                  </a>
                ))}
              </div>
            </div>

            <p className={`${styles.support} ${styles.contact} text-sm leading-6 text-[var(--ds-text-secondary)]`}>
              Privacy questions can be sent to{" "}
              <a className={styles.link} href={`mailto:${SUPPORT_EMAIL}`}>
                {SUPPORT_EMAIL}
              </a>
              .
            </p>
          </aside>
        </div>
      </section>
    </main>
  );
}
