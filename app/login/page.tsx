"use client";

import { useAuth } from "@/context/AuthContext";
import { useRouter } from "next/navigation";
import Link from "next/link";
import localFont from "next/font/local";
import { useEffect, useMemo, useRef, useState } from "react";
import ThemeToggle from "@/components/ThemeToggle";
import { AlertState, AppIcon } from "@/components/ui/Polished";
import { beginBookHandoff, getBookHandoff, preloadBookJourney } from "@/features/atlas/bookHandoff";
import { journeySessionKeys, markJourneyIntroPlayed, prepareJourneyAfterSignIn } from "@/features/learning-workspace/journeySession";
import { primeBackend } from "@/lib/apiClient";
import { readOtpInputDigits } from "@/lib/otpInput";
import { isValidDisplayName } from "@/lib/profile";
import styles from "./auth-panel.module.css";
import { LoginBrand, LoginFeatures, LoginStudentBadge } from "./login-intro";

const displayFont = localFont({
  src: [
    { path: "../fonts/fraunces.woff2", style: "normal", weight: "100 900" },
    { path: "../fonts/fraunces-italic.woff2", style: "italic", weight: "100 900" },
  ],
  display: "swap",
  adjustFontFallback: "Times New Roman",
});

// ─── Utility functions ─────────────────────────────────────────────────────
function cn(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(" ");
}

function normalizePhoneNumber(value: string) {
  const trimmed = value.trim();
  if (trimmed.startsWith("+")) return trimmed.replace(/\s+/g, "");
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length === 10) return `+91${digits}`;
  if (digits.startsWith("91") && digits.length === 12) return `+${digits}`;
  return trimmed;
}

function getErrorSignature(error: unknown) {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }

  return error instanceof Error ? error.message : String(error);
}

function getErrorMessage(error: unknown) {
  const signature = getErrorSignature(error);
  if (signature.includes("auth/unauthorized-domain")) {
    return "This website isn't authorized for sign-in yet. Please contact support.";
  }
  if (signature.includes("auth/popup-blocked")) {
    return "Your browser blocked the Google sign-in window. Allow popups for this site and try again.";
  }
  if (signature.includes("auth/popup-closed-by-user")) {
    return "The Google sign-in window was closed before finishing. Try again whenever you're ready.";
  }
  if (signature.includes("auth/cancelled-popup-request")) {
    return "Another sign-in window is already open. Close it and try once more.";
  }
  if (signature.includes("auth/operation-not-supported-in-this-environment")) {
    return "Google sign-in needs a regular browser window. Open this page in Chrome or Safari and try again.";
  }
  if (signature.includes("auth/network-request-failed")) {
    return "We couldn't reach the sign-in service. Check your internet connection and try again.";
  }
  if (signature.includes("auth/configuration-not-found")) {
    return "Sign-in isn't fully set up yet. Please try again in a little while.";
  }
  if (
    signature.includes("Firebase auth configuration is incomplete") ||
    signature.includes("Sign-in is not ready")
  ) {
    return signature;
  }
  if (signature.includes("auth/invalid-phone-number")) {
    return "That phone number doesn't look right. Use the full format, like +91 98765 43210.";
  }
  if (signature.includes("auth/too-many-requests")) {
    return "Too many attempts for now. Wait a few minutes, then try again.";
  }
  if (signature.includes("auth/invalid-verification-code")) {
    return "That code didn't match. Check the SMS and try again.";
  }
  if (signature.includes("auth/code-expired")) {
    return "That code has expired. Send a new one and try again.";
  }
  if (["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found"].includes(signature)) {
    return "The email or password didn’t match. Check your details or reset your password.";
  }
  if (signature === "auth/email-already-in-use") {
    return "If you already have an account with this email, sign in or reset your password.";
  }
  if (signature === "auth/weak-password" || signature === "auth/password-does-not-meet-requirements") {
    return "Choose a longer password with a mix of letters, numbers, and symbols.";
  }
  if (signature === "auth/invalid-email") return "Enter a valid email address.";
  if (signature === "auth/operation-not-allowed") {
    return "Email sign-in is currently unavailable. You can still sign in with Google or phone.";
  }
  return "Sign-in didn't go through. Please try again.";
}

const RESEND_COOLDOWN_SECONDS = 30;

function PasswordField({ creatingAccount }: { creatingAccount: boolean }) {
  const [visible, setVisible] = useState(false);

  return (
    <div className={styles.emailField}>
      <label htmlFor="login-password">Password</label>
      <div className={styles.passwordControl}>
        <input id="login-password" className="auth-field" name="password" type={visible ? "text" : "password"}
          required autoComplete={creatingAccount ? "new-password" : "current-password"}
          spellCheck={false} autoCapitalize="off" autoCorrect="off"
          minLength={creatingAccount ? 8 : undefined} maxLength={4096}
          aria-describedby={creatingAccount ? "signup-password-hint" : undefined} />
        <button type="button" className={styles.passwordToggle} aria-controls="login-password"
          aria-label={visible ? "Hide password" : "Show password"} onClick={() => setVisible(!visible)}>
          {visible ? "Hide" : "Show"}
        </button>
      </div>
    </div>
  );
}

// ─── Segmented one-time-code input ──────────────────────────────────────────
function OtpBoxes({
  value,
  disabled,
  invalid,
  onChange,
  onComplete,
  firstInputRef,
}: {
  value: string;
  disabled?: boolean;
  invalid?: boolean;
  onChange: (next: string) => void;
  onComplete: (code: string) => void;
  firstInputRef?: React.MutableRefObject<HTMLInputElement | null>;
}) {
  const LENGTH = 6;
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const chars = Array.from({ length: LENGTH }, (_, index) => value[index]?.trim() ?? "");

  const emit = (nextChars: string[]) => {
    // Keep an edited slot in place so later digits do not shift and submit a different code.
    const joined = nextChars.map((digit) => digit || " ").join("").slice(0, LENGTH).trimEnd();
    onChange(joined);
    if (/^\d{6}$/.test(joined)) onComplete(joined);
    return joined;
  };

  const handleChange = (index: number, event: React.ChangeEvent<HTMLInputElement>) => {
    const digits = readOtpInputDigits(event.target.value, event.nativeEvent as InputEvent);
    if (digits === null) return;
    const next = chars.slice();
    if (!digits) {
      next[index] = "";
      emit(next);
      return;
    }
    let cursor = index;
    for (const digit of digits.split("")) {
      if (cursor >= LENGTH) break;
      next[cursor] = digit;
      cursor += 1;
    }
    emit(next);
    refs.current[Math.min(cursor, LENGTH - 1)]?.focus();
  };

  const handleKeyDown = (index: number, event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Backspace" && !chars[index] && index > 0) {
      event.preventDefault();
      const next = chars.slice();
      next[index - 1] = "";
      emit(next);
      refs.current[index - 1]?.focus();
    } else if (event.key === "ArrowLeft" && index > 0) {
      refs.current[index - 1]?.focus();
    } else if (event.key === "ArrowRight" && index < LENGTH - 1) {
      refs.current[index + 1]?.focus();
    }
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData("text").replace(/\D/g, "").slice(0, LENGTH);
    if (!pasted) return;
    event.preventDefault();
    const joined = emit(Array.from({ length: LENGTH }, (_, index) => pasted[index] ?? ""));
    refs.current[Math.min(joined.length, LENGTH - 1)]?.focus();
  };

  return (
    <div className={cn("auth-otp-group", styles.otpGroup)} role="group" aria-label="6-digit verification code">
      {chars.map((char, index) => (
        <input
          key={index}
          ref={(element) => {
            refs.current[index] = element;
            if (index === 0 && firstInputRef) firstInputRef.current = element;
          }}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={index === 0 ? LENGTH : 1}
          autoComplete={index === 0 ? "one-time-code" : "off"}
          disabled={disabled}
          value={char}
          aria-label={`Digit ${index + 1}`}
          aria-invalid={invalid || undefined}
          data-filled={Boolean(char) || undefined}
          aria-describedby={invalid ? "login-auth-error" : undefined}
          onChange={(event) => handleChange(index, event)}
          onFocus={(event) => event.currentTarget.select()}
          onKeyDown={(event) => handleKeyDown(index, event)}
          onPaste={handlePaste}
          className="auth-otp-box"
        />
      ))}
    </div>
  );
}

// ─── Main Login Page Component ──────────────────────────────────────────────
export default function LoginPage() {
  const {
    user,
    authError: authSetupError,
    authStartupMessage,
    loginWithGoogle,
    authLoading,
    pendingEmailVerification,
    registerWithEmail,
    loginWithEmail,
    resetPassword,
    resendEmailVerification,
    checkEmailVerification,
    logout,
    sendPhoneOtp,
    verifyPhoneOtp,
    sessionExpired,
  } = useAuth();
  const router = useRouter();
  const backendURL = process.env.NEXT_PUBLIC_BACKEND_URL || "http://127.0.0.1:8000";

  const [phoneNumber, setPhoneNumber] = useState("");
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [usePhone, setUsePhone] = useState(false);
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [useEmail, setUseEmail] = useState(false);
  const [resettingPassword, setResettingPassword] = useState(false);
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailStatus, setEmailStatus] = useState("");
  const [emailAddress, setEmailAddress] = useState("");
  const [fullName, setFullName] = useState("");
  const [authError, setAuthError] = useState("");
  const [sendingOtp, setSendingOtp] = useState(false);
  const [verifyingOtp, setVerifyingOtp] = useState(false);
  const [resendIn, setResendIn] = useState(0);
  const [shake, setShake] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [showSignedInStatus, setShowSignedInStatus] = useState(false);
  const otpInputRef = useRef<HTMLInputElement>(null);
  const phoneInputRef = useRef<HTMLInputElement>(null);
  const phoneChoiceRef = useRef<HTMLButtonElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const emailChoiceRef = useRef<HTMLButtonElement>(null);
  const restorePhoneChoice = useRef(false);
  const bookRef = useRef<HTMLDivElement>(null);

  const formattedPhone = useMemo(() => normalizePhoneNumber(phoneNumber), [phoneNumber]);
  const signInBlocked = Boolean(authSetupError);
  const granted = Boolean(user && !signInBlocked && !sessionExpired);
  const signupPanel = creatingAccount || Boolean(pendingEmailVerification);
  const emailForm = creatingAccount || useEmail;
  const signedInUserId = granted ? user?.uid : undefined;
  const showSignedIn = granted && showSignedInStatus;
  const visibleAuthError =
    authSetupError ||
    authStartupMessage ||
    authError ||
    (sessionExpired ? "Your session expired. Sign in again to continue studying." : "");

  useEffect(() => {
    primeBackend(backendURL);
  }, [backendURL]);

  useEffect(() => {
    preloadBookJourney();
    const observer = new MutationObserver(preloadBookJourney);
    observer.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    window.addEventListener("resize", preloadBookJourney, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", preloadBookJourney);
    };
  }, []);

  useEffect(() => {
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (connection?.saveData || connection?.effectiveType?.endsWith("2g")) return;
    const prefetch = () => router.prefetch("/dashboard");
    if (window.requestIdleCallback) {
      const idle = window.requestIdleCallback(prefetch, { timeout: 2000 });
      return () => window.cancelIdleCallback(idle);
    }
    const timer = window.setTimeout(prefetch, 450);
    return () => window.clearTimeout(timer);
  }, [router]);

  useEffect(() => {
    if (!signedInUserId) return;
    prepareJourneyAfterSignIn(signedInUserId);
    const book = bookRef.current;
    let transition: ReturnType<typeof beginBookHandoff>;
    try {
      if (book) transition = beginBookHandoff(book, () => {
        markJourneyIntroPlayed(journeySessionKeys(signedInUserId).intro);
        getBookHandoff()?.cancel();
        setShowSignedInStatus(true);
      });
    } catch {
      getBookHandoff()?.cancel();
    }
    if (!transition) {
      setShowSignedInStatus(true);
      router.replace("/dashboard");
      return;
    }

    // Give the lift its first visible frames, then navigate underneath it.
    let active = true;
    let navigating = false;
    void transition.covered.then(() => {
      if (!active) return;
      navigating = true;
      router.replace("/dashboard");
    });
    return () => {
      active = false;
      if (!navigating) transition.cancel();
    };
  }, [signedInUserId, router]);

  useEffect(() => {
    if (authError) {
      setShake(true);
      const timer = setTimeout(() => setShake(false), 500);
      return () => clearTimeout(timer);
    }
  }, [authError]);

  useEffect(() => {
    if (!otpSent || resendIn <= 0) return;
    const timer = setTimeout(() => setResendIn((value) => Math.max(0, value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [otpSent, resendIn]);

  useEffect(() => {
    if (otpSent) otpInputRef.current?.focus();
    else if (usePhone) phoneInputRef.current?.focus();
    else if (restorePhoneChoice.current) {
      restorePhoneChoice.current = false;
      phoneChoiceRef.current?.focus();
    }
  }, [otpSent, usePhone]);

  useEffect(() => {
    if (pendingEmailVerification) return;
    if (creatingAccount) nameInputRef.current?.focus();
    else if (useEmail) emailInputRef.current?.focus();
  }, [creatingAccount, pendingEmailVerification, resettingPassword, useEmail]);

  const handleGoogleLogin = async () => {
    setAuthError("");
    if (authSetupError) {
      setAuthError(authSetupError);
      return;
    }
    setGoogleBusy(true);
    try {
      primeBackend(backendURL);
      await loginWithGoogle();
    } catch (error) {
      setAuthError(getErrorMessage(error));
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleSendOtp = async () => {
    setAuthError("");
    if (authSetupError) {
      setAuthError(authSetupError);
      return;
    }
    if (!formattedPhone.startsWith("+") || formattedPhone.length < 10) {
      setAuthError("Enter your mobile number with the country code, like +91 98765 43210.");
      return;
    }
    try {
      primeBackend(backendURL);
      setSendingOtp(true);
      await sendPhoneOtp(formattedPhone);
      setOtpSent(true);
      setOtp("");
      setResendIn(RESEND_COOLDOWN_SECONDS);
    } catch (error) {
      setAuthError(getErrorMessage(error));
    } finally {
      setSendingOtp(false);
    }
  };

  const handleVerifyOtp = async (codeOverride?: string) => {
    setAuthError("");
    const code = (codeOverride ?? otp).trim();
    if (!/^\d{6}$/.test(code)) {
      setAuthError("Enter the 6-digit code from the SMS.");
      return;
    }
    try {
      primeBackend(backendURL);
      setVerifyingOtp(true);
      await verifyPhoneOtp(code);
    } catch (error) {
      setAuthError(getErrorMessage(error));
    } finally {
      setVerifyingOtp(false);
    }
  };

  const handlePhoneSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (otpSent) {
      void handleVerifyOtp();
    } else {
      void handleSendOtp();
    }
  };

  const handleBack = () => {
    setOtpSent(false);
    setOtp("");
    setResendIn(0);
    setAuthError("");
    if (!otpSent) {
      restorePhoneChoice.current = true;
      setUsePhone(false);
    }
  };

  const changeEmailView = (view: "signup" | "email" | "reset" | "methods") => {
    setAuthError("");
    setEmailStatus("");
    setCreatingAccount(view === "signup");
    setUseEmail(view === "email" || view === "reset");
    setResettingPassword(view === "reset");
  };

  const handleEmailSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (emailBusy || authLoading || signInBlocked) return;
    const password = String(new FormData(event.currentTarget).get("password") ?? "");
    const displayName = fullName.trim().replace(/\s+/g, " ");
    setAuthError("");
    setEmailStatus("");
    if (creatingAccount && !isValidDisplayName(displayName)) {
      setAuthError("Enter your full name using 2 to 80 characters.");
      nameInputRef.current?.focus();
      return;
    }
    setEmailBusy(true);
    try {
      if (resettingPassword) {
        await resetPassword(emailAddress.trim());
        setEmailStatus("If this email is registered, a password reset link is on its way.");
      } else if (creatingAccount) {
        await registerWithEmail(emailAddress.trim(), password, displayName);
        setEmailStatus("Verification email sent.");
      } else {
        await loginWithEmail(emailAddress.trim(), password);
      }
    } catch (error) {
      setAuthError(getErrorMessage(error));
    } finally {
      setEmailBusy(false);
    }
  };

  const handleVerification = async (action: "check" | "resend" | "exit") => {
    if (emailBusy) return;
    setEmailBusy(true);
    setAuthError("");
    setEmailStatus("");
    try {
      if (action === "check") {
        if (!await checkEmailVerification()) {
          setAuthError("Your email is still unverified. Open the link in your inbox, then check again.");
        }
      } else if (action === "resend") {
        const name = creatingAccount && emailAddress.trim().toLowerCase() === pendingEmailVerification.toLowerCase()
          ? fullName.trim().replace(/\s+/g, " ")
          : undefined;
        await resendEmailVerification(name);
        setEmailStatus("Verification email sent.");
      } else {
        await logout();
        setFullName("");
        setEmailAddress("");
        changeEmailView("methods");
      }
    } catch (error) {
      setAuthError(getErrorMessage(error));
    } finally {
      setEmailBusy(false);
    }
  };

  const emailTitle = pendingEmailVerification ? "Verify your email"
    : creatingAccount ? "Create account"
    : resettingPassword ? "Reset password" : "Sign in with email";
  const emailDisabled = signInBlocked || authLoading || emailBusy;

  return (
    <div className="auth-scene auth-scene-final flex min-h-[100dvh] flex-col antialiased">
      <div className="auth-final-backdrop" aria-hidden="true" />

      <header className={cn("auth-header-final flex items-center justify-between px-5 py-5 sm:px-8 sm:py-6 lg:px-12", styles.header)}>
        <LoginBrand />
        <ThemeToggle compact />
      </header>

      <main id="main-content" className={cn("auth-center relative mx-auto flex w-full flex-1 items-center justify-center px-5 py-7 sm:px-8 sm:py-10", styles.layout)}>
        <section aria-label="Sign in to AgentifyAI" className="auth-hero flex w-full flex-col items-center text-center">
          {!showSignedIn ? (
            <>
              <LoginStudentBadge />
              <h1 className={cn("auth-title mt-5 max-w-[13ch] text-[2.7rem] font-medium leading-[1.02] sm:text-[3.65rem]", displayFont.className)}>
                Your personal AI agent <em>for school.</em>
              </h1>
              <p className="auth-lede mt-5 max-w-[38rem] text-[15px] leading-7 sm:text-[17px]">
                Plan what to study, ask questions as you learn, and pick up where you left off.
              </p>
            </>
          ) : (
            <>
              <p className="auth-kicker inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-[0.16em]">
                <span aria-hidden="true" />
                Secure access confirmed
              </p>
              <h1 className={cn("auth-title mt-5 text-[2.7rem] font-medium leading-[1.02] sm:text-[3.65rem]", displayFont.className)}>
                Welcome <em>back.</em>
              </h1>
              <p className="auth-lede mt-4 text-[15px] leading-7 sm:text-[17px]">
                Opening your private study workspace.
              </p>
            </>
          )}

          <div className={styles.stage} data-login-book-stage data-login-confirmed={showSignedIn || undefined}>
            <div
              inert={granted && !showSignedIn}
              data-auth-mode={showSignedIn ? undefined : signupPanel ? "signup" : "signin"}
              data-auth-step={showSignedIn ? "complete" : otpSent ? "code" : usePhone ? "phone" : "methods"}
              className={cn(
                "w-full text-left",
                showSignedIn ? "auth-login-panel max-w-[25rem] rounded-[1.65rem] p-5 sm:p-6" : styles.card,
                shake && "animate-shake",
              )}
            >
              {showSignedIn ? (
                <div className="flex flex-col items-center py-5 text-center" role="status" aria-live="polite">
                  <span className="auth-success-badge flex h-14 w-14 items-center justify-center rounded-full">
                    <AppIcon name="check" className="h-6 w-6" />
                  </span>
                  <p className="mt-4 text-sm font-bold text-[var(--agentify-primary-text)]">
                    Signed in. Opening your study workspace...
                  </p>
                  <p className="mt-1 text-xs leading-5 text-[var(--agentify-muted-text)]">
                    Connecting to your saved study profile.
                  </p>
                  <div className="mx-auto mt-5 w-full max-w-[13rem] space-y-2" aria-hidden="true">
                    <span className="polished-skeleton block h-2.5 w-full rounded-full" />
                    <span className="polished-skeleton mx-auto block h-2.5 w-3/4 rounded-full" />
                  </div>
                </div>
              ) : (
                <section className={styles.controls} aria-labelledby="auth-panel-title">
                  <div className={styles.heading}>
                    <h2 id="auth-panel-title" className="auth-panel-heading text-lg font-extrabold tracking-normal" aria-live="polite">
                      {pendingEmailVerification || emailForm ? emailTitle : usePhone
                        ? otpSent ? "Enter your verification code" : "Continue with your phone"
                        : "Sign in"}
                    </h2>
                    <p className="auth-panel-subtitle mt-1.5 text-xs leading-5">
                      {pendingEmailVerification
                        ? <>Open the verification link sent to <strong className={styles.emailAddress}>{pendingEmailVerification}</strong>, then return here.</>
                        : usePhone
                        ? otpSent
                          ? `We sent a 6-digit code to ${formattedPhone}.`
                          : "We will text you a secure one-time code."
                        : creatingAccount
                          ? "Use an email address you can access."
                          : resettingPassword
                            ? "Enter the email you use for AgentifyAI."
                            : useEmail ? "Enter your email and password."
                              : "Sign in with Google or a one-time phone code."}
                    </p>
                  </div>

                  {pendingEmailVerification ? (
                    <div className={styles.emailFields}>
                      <button type="button" className={cn("auth-primary", styles.action, styles.emailSubmit)} disabled={emailBusy}
                        aria-busy={emailBusy} onClick={() => void handleVerification("check")}>
                        I’ve verified my email
                      </button>
                      <button type="button" className={styles.switchAction} disabled={emailBusy}
                        onClick={() => void handleVerification("resend")}>
                        Resend verification email
                      </button>
                      <button type="button" className={styles.switchAction} disabled={emailBusy}
                        onClick={() => void handleVerification("exit")}>
                        Use a different account
                      </button>
                    </div>
                  ) : emailForm ? (
                    <form method="post" className={styles.emailFields} onSubmit={handleEmailSubmit}>
                      {creatingAccount && (
                        <label>
                          Full name
                          <input ref={nameInputRef} className="auth-field" name="name" autoComplete="name"
                            required maxLength={80} value={fullName} onChange={(event) => setFullName(event.target.value)} />
                        </label>
                      )}
                      <label>
                        Email address
                        <input ref={emailInputRef} className="auth-field" name="email" type="email"
                          autoComplete={creatingAccount || resettingPassword ? "email" : "username"}
                          spellCheck={false} required value={emailAddress} onChange={(event) => setEmailAddress(event.target.value)} />
                      </label>
                      {!resettingPassword && <PasswordField creatingAccount={creatingAccount} />}
                      {creatingAccount && <small id="signup-password-hint">Use at least 8 characters.</small>}
                      <button type="submit" className={cn("auth-primary", styles.action, styles.emailSubmit)} disabled={emailDisabled} aria-busy={emailBusy}>
                        {emailBusy && <span className={styles.busyIndicator} aria-hidden="true" />}
                        {emailBusy ? "Please wait…" : creatingAccount ? "Create account"
                          : resettingPassword ? "Send reset link" : "Sign in"}
                      </button>
                      {useEmail && !resettingPassword && (
                        <button type="button" className={styles.switchAction} disabled={emailBusy}
                          onClick={() => changeEmailView("reset")}>
                          Forgot your password?
                        </button>
                      )}
                      {resettingPassword && (
                        <button type="button" className={styles.switchAction} disabled={emailBusy}
                          onClick={() => changeEmailView("email")}>
                          Back to email sign-in
                        </button>
                      )}
                    </form>
                  ) : !usePhone ? (
                    <div className={cn("auth-step-fields", styles.methods)}>
                      <button
                        type="button"
                        onClick={handleGoogleLogin}
                        disabled={googleBusy || signInBlocked}
                        aria-busy={googleBusy}
                        className={cn("auth-google flex w-full items-center justify-center gap-3 text-[0.95rem] font-semibold", styles.action)}
                      >
                        {googleBusy ? (
                          <span className="auth-spinner" aria-hidden="true" />
                        ) : (
                          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" className="h-5 w-5" aria-hidden="true">
                            <path fill="#FFC107" d="M43.611 20.083h-1.611V20H24v8h11.303C33.646 32.657 29.202 36 24 36c-6.627 0-12-5.373-12-12s5.373-12 12-12c3.061 0 5.856 1.153 7.982 3.045l5.657-5.657C34.133 6.053 29.32 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.651-.389-3.917z" />
                            <path fill="#FF3D00" d="M6.306 14.691l6.571 4.817C14.548 16.108 18.961 13 24 13c3.061 0 5.856 1.153 7.982 3.045l5.657-5.657C34.133 6.053 29.32 4 24 4 16.318 4 9.656 8.337 6.306 14.691z" />
                            <path fill="#4CAF50" d="M24 44c5.153 0 9.86-1.977 13.411-5.197l-6.19-5.238C29.219 35.091 26.715 36 24 36c-5.18 0-9.614-3.317-11.231-7.946l-6.527 5.033C9.555 39.556 16.271 44 24 44z" />
                            <path fill="#1976D2" d="M43.611 20.083h-1.611V20H24v8h11.303c-1.15 3.388-4.292 6-8.303 6-5.18 0-9.614-3.317-11.231-7.946l-6.527 5.033C9.555 39.556 16.271 44 24 44c11.045 0 20-8.955 20-20 0-1.341-.138-2.651-.389-3.917z" />
                          </svg>
                        )}
                        {googleBusy ? "Opening Google sign-in..." : "Continue with Google"}
                      </button>

                      <div className="auth-divider" aria-hidden="true">or</div>

                      <button
                        type="button"
                        ref={phoneChoiceRef}
                        onClick={() => setUsePhone(true)}
                        disabled={googleBusy || signInBlocked}
                        className={cn("auth-secondary flex w-full items-center justify-center gap-2 text-sm font-semibold", styles.action)}
                      >
                        <AppIcon name="send" className="h-4 w-4" />
                        Continue with phone
                      </button>
                      <button type="button" ref={emailChoiceRef} className={`${styles.switchAction} ${styles.emailChoice}`}
                        disabled={googleBusy || signInBlocked} onClick={() => changeEmailView("email")}>
                        Sign in with email
                      </button>
                    </div>
                  ) : (
                    <form className={cn("auth-step-fields", styles.phoneFields)} onSubmit={handlePhoneSubmit} noValidate>
                      {!otpSent ? (
                        <label className="block" htmlFor="login-phone-number">
                          <span className="mb-1.5 block text-xs font-semibold text-[var(--agentify-muted-text)]">
                            Mobile number
                          </span>
                          <input
                            ref={phoneInputRef}
                            id="login-phone-number"
                            name="phone"
                            type="tel"
                            inputMode="tel"
                            autoComplete="tel"
                            disabled={sendingOtp || signInBlocked}
                            value={phoneNumber}
                            onChange={(event) => setPhoneNumber(event.target.value)}
                            placeholder="+91 98765 43210"
                            aria-label="Mobile number"
                            aria-invalid={Boolean(visibleAuthError) || undefined}
                            aria-describedby={visibleAuthError ? "login-auth-error" : undefined}
                            className="auth-field"
                          />
                        </label>
                      ) : (
                        <OtpBoxes
                          value={otp}
                          disabled={verifyingOtp || signInBlocked}
                          invalid={Boolean(visibleAuthError)}
                          onChange={(next) => setOtp(next)}
                          onComplete={(code) => void handleVerifyOtp(code)}
                          firstInputRef={otpInputRef}
                        />
                      )}

                      <button
                        type="submit"
                        disabled={sendingOtp || verifyingOtp || signInBlocked}
                        aria-busy={sendingOtp || verifyingOtp}
                        className={cn("auth-primary flex w-full items-center justify-center gap-2 text-[0.95rem] font-semibold", styles.action)}
                      >
                        {(sendingOtp || verifyingOtp) && <span className={styles.busyIndicator} aria-hidden="true" />}
                        {otpSent
                          ? verifyingOtp
                            ? "Verifying..."
                            : "Verify and continue"
                          : sendingOtp
                            ? "Sending code..."
                            : "Send code"}
                        {!sendingOtp && !verifyingOtp ? <AppIcon name="arrowRight" className="h-4 w-4" /> : null}
                      </button>

                      <div className="flex flex-wrap items-center justify-between gap-x-2">
                        <button type="button" onClick={handleBack} disabled={sendingOtp || verifyingOtp} className={cn("auth-ghost px-2 py-2 text-sm font-semibold", styles.textAction)}>
                          {otpSent ? "Change number" : "Back"}
                        </button>
                        {otpSent ? (
                          <button
                            type="button"
                            onClick={handleSendOtp}
                            disabled={resendIn > 0 || sendingOtp || verifyingOtp || signInBlocked}
                            className={cn("auth-ghost px-2 py-2 text-sm font-semibold", styles.textAction, styles.resend)}
                          >
                            {resendIn > 0 && (
                              <svg className={styles.resendClock} viewBox="0 0 24 24" aria-hidden="true">
                                <circle cx="12" cy="12" r="9" opacity=".3" />
                                <circle cx="12" cy="12" r="9" pathLength={RESEND_COOLDOWN_SECONDS}
                                  strokeDasharray={`${resendIn} ${RESEND_COOLDOWN_SECONDS}`} transform="rotate(-90 12 12)" />
                                <path d="M12 7v5l3 2" />
                              </svg>
                            )}
                            {resendIn > 0 ? `Resend in ${resendIn}s` : sendingOtp ? "Sending..." : "Resend code"}
                          </button>
                        ) : null}
                      </div>
                    </form>
                  )}

                  {visibleAuthError ? (
                    <div id="login-auth-error" className="mt-4">
                      <AlertState message={visibleAuthError} />
                    </div>
                  ) : null}
                  {emailStatus && (
                    <p className={styles.emailStatus} role="status">
                      <AppIcon name="check" className="mt-0.5 shrink-0" />
                      {emailStatus}
                    </p>
                  )}

                  <div id="recaptcha-container" />

                  {!usePhone && !pendingEmailVerification ? (
                    <p className={styles.switchPrompt}>
                      {!useEmail && (creatingAccount ? "Already have an account? " : "New to AgentifyAI? ")}
                      <button type="button" className={styles.switchAction} disabled={googleBusy || emailBusy}
                        onClick={() => {
                          changeEmailView(emailForm ? "methods" : "signup");
                          if (useEmail) requestAnimationFrame(() => emailChoiceRef.current?.focus());
                        }}>
                        {creatingAccount ? "Sign in" : useEmail ? "Other sign-in methods" : "Create account"}
                      </button>
                    </p>
                  ) : null}

                  <div className="auth-panel-trust mt-3 flex flex-wrap items-center justify-start gap-x-4 gap-y-1.5 border-t pt-3 text-[10.5px] font-semibold">
                    <span className="inline-flex items-center gap-1.5">
                      <AppIcon name="check" className="h-3.5 w-3.5" />
                      Private progress
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <AppIcon name="check" className="h-3.5 w-3.5" />
                      Secure sign-in
                    </span>
                  </div>
                  {usePhone ? <span key={otpSent ? "code" : "phone"} className="auth-page-edge" aria-hidden="true" /> : null}
                </section>
              )}
              {!showSignedIn && (
                <>
                  <div className={styles.sheet} aria-hidden="true" />
                  <div className={styles.welcome}>
                    <div key={signupPanel ? "signup" : "signin"} className={styles.welcomeCopy}>
                      <p className={cn(styles.welcomeTitle, displayFont.className)}>
                        {signupPanel ? <>Start your <em>learning journey.</em></> : <>Welcome <em>back.</em></>}
                      </p>
                      <p className={styles.welcomeDetail}>
                        {signupPanel
                          ? "Set up your study profile to get a plan for your class."
                          : "Pick up where you left off in your study workspace."}
                      </p>
                    </div>
                  </div>
                </>
              )}
            </div>

            {!showSignedIn && (
              <div className={styles.bookScene} aria-hidden="true">
                <div ref={bookRef} className={styles.book} data-login-atlas-book />
              </div>
            )}
          </div>

          {granted && !showSignedIn && <p className="sr-only" role="status">Signed in. Opening your study workspace.</p>}

          {!showSignedIn ? (
            <>
              <LoginFeatures />
              <p className={cn("auth-legal mt-5 text-[11px] leading-5", styles.legal)}>
                By continuing, you agree to AgentifyAI&apos;s{" "}
                <Link href="/terms" className="font-bold underline-offset-2 hover:underline">Terms</Link>
                {" "}and{" "}
                <Link href="/privacy" className="font-bold underline-offset-2 hover:underline">Privacy Policy</Link>.
              </p>
            </>
          ) : null}
        </section>
      </main>

      <footer className="auth-footer-final px-5 pb-5 text-center text-[10.5px] font-semibold tracking-[0.02em] sm:pb-6">
        Personal Agent <span aria-hidden="true">-</span> Autonomous Missions <span aria-hidden="true">-</span> Study Lab
      </footer>

      <style jsx global>{`
        @keyframes shake {
          0%, 100% { transform: translateX(0); }
          10%, 30%, 50%, 70%, 90% { transform: translateX(-4px); }
          20%, 40%, 60%, 80% { transform: translateX(4px); }
        }
        .animate-shake {
          animation: shake 0.5s ease-in-out;
        }
        @media (prefers-reduced-motion: reduce) {
          .animate-shake {
            animation: none;
          }
        }
      `}</style>
    </div>
  );
}
