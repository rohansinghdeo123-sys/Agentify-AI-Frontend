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
  title: "Terms of Service - AgentifyAI",
  description: "Read the terms for using AgentifyAI for study, practice, and exam preparation.",
  alternates: { canonical: "https://agentifyai.in/terms" },
};

const termsSections = [
  {
    id: "study-use",
    title: "Study-first use",
    body:
      "AgentifyAI is provided as an AI learning workspace for study support, revision, practice, exam preparation, progress tracking, and related student workflows. You agree to use it for lawful learning activity and not to disrupt, scrape, abuse, reverse engineer, or overload the service.",
  },
  {
    id: "acceptable-use",
    title: "Acceptable use",
    body:
      "Do not upload content you do not have the right to use, attempt to bypass security, impersonate another person, submit harmful instructions, use the service to cheat in live assessments, or rely on generated answers as a substitute for your own exam work.",
  },
  {
    id: "ai-guidance",
    title: "AI-generated educational content",
    body:
      "AI answers, summaries, missions, quizzes, citations, and feedback are educational guidance. They can be incomplete or incorrect. Students should verify important work with source material, teachers, guardians, or official curriculum resources before relying on it.",
  },
  {
    id: "accounts",
    title: "Accounts and security",
    body:
      "You are responsible for activity under your account and for keeping sign-in access secure. If you believe your account was accessed without permission, contact support promptly so access and related study data can be reviewed.",
  },
  {
    id: "uploads",
    title: "Uploaded material and study data",
    body:
      "When you upload notes, papers, answers, prompts, or other study material, you give AgentifyAI permission to process that content to provide tutoring, retrieval, analytics, evaluation, and progress features for your account.",
  },
  {
    id: "changes",
    title: "Changes and availability",
    body:
      "AgentifyAI may update features, safety rules, models, limits, or these terms as the product improves. If changes materially affect student rights or responsibilities, the updated effective date will be shown on this page.",
  },
] as const;

export default function TermsPage() {
  return (
    <main id="main-content" className={styles.page}>
      <section className="mx-auto w-full max-w-5xl">
        <nav className={styles.nav} aria-label="Legal navigation">
          <Link href="/login" className={styles.link}>
            Back to sign in
          </Link>
          <div className={styles.navActions}>
            <Link href="/privacy" className={styles.link}>
              Privacy Policy
            </Link>
            <ThemeToggle compact />
          </div>
        </nav>

        <header className="pt-8 sm:pt-12">
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[var(--ds-accent-teal)]">
            AgentifyAI terms
          </p>
          <h1 className="mt-4 max-w-3xl text-4xl font-semibold tracking-tight sm:text-5xl">
            Terms of Service
          </h1>
          <p className="mt-4 text-sm font-semibold text-[var(--ds-text-secondary)]">
            Effective {LEGAL_EFFECTIVE_DATE}
          </p>
          <p className="mt-5 max-w-3xl text-sm leading-7 text-[var(--ds-text-secondary)] sm:text-base">
            These terms explain how students may use AgentifyAI and how the product treats AI-generated study support.
            They are written to keep the learning workspace safe, honest, and useful.
          </p>
        </header>

        <div className="mt-10 grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <section className="space-y-4" aria-label="Terms sections">
            {termsSections.map((section) => (
              <article
                key={section.id}
                id={section.id}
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
                Student commitments
              </h2>
              <ul className="mt-4 space-y-3 text-sm leading-6 text-[var(--ds-text-secondary)]">
                {STUDENT_PRIVACY_COMMITMENTS.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>

            <div className={styles.support}>
              <h2 className="text-sm font-bold uppercase tracking-[0.14em] text-[var(--ds-text-secondary)]">
                Account and data requests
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
              Questions about these terms can be sent to{" "}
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
