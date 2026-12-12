import { describe, expect, it, vi } from "vitest";
import { AuthError, AuthRetryableFetchError, AuthSessionMissingError, AuthWeakPasswordError } from "@supabase/supabase-js";
import {
  authErrorMessage,
  confirmUrl,
  safeNextPath,
  signInDescription,
  signUpProblem,
  UNKNOWN_AUTH_ERROR,
  withNext,
} from "./email-auth";

describe("email sign-up checks", () => {
  it("accepts a normal email and a long enough password", () => {
    expect(signUpProblem("ada@example.com", "correct horse")).toBeNull();
  });

  it("refuses the synthetic wallet domain", () => {
    expect(signUpProblem("gabc@stellar.doqtri.local", "correct horse")).toMatch(/reserved/);
  });

  it("refuses short passwords and malformed emails", () => {
    expect(signUpProblem("ada@example.com", "short")).toMatch(/at least/);
    expect(signUpProblem("not-an-email", "correct horse")).toMatch(/valid email/);
  });
});

describe("post-confirmation redirect", () => {
  it("keeps same-site paths", () => {
    expect(safeNextPath("/reset-password")).toBe("/reset-password");
    expect(safeNextPath("/vault/abc?x=1")).toBe("/vault/abc?x=1");
  });

  it("falls back for anything that could leave the site", () => {
    for (const next of ["//evil.com", "/\\evil.com", "/\t/evil.com", "/\n/evil.com", "https://evil.com", "evil.com", "", null]) {
      expect(safeNextPath(next)).toBe("/vault");
    }
  });

  it("carries next onto auth screens only when it is not the vault", () => {
    expect(withNext("/login", "/vault")).toBe("/login");
    expect(withNext("/signup", "/promo")).toBe("/signup?next=%2Fpromo");
  });

  it("encodes next into the confirmation link", () => {
    expect(confirmUrl("https://doqtri.app", "/reset-password")).toBe(
      "https://doqtri.app/auth/confirm?next=%2Freset-password",
    );
  });
});

describe("the sign-in card's line of context (DOQ-69)", () => {
  it("says where sign-in returns a visitor sent from a vault page", () => {
    expect(signInDescription("/vault/abc-123")).toMatch(/straight back/);
    expect(signInDescription("/vault/templates?tab=community")).toMatch(/straight back/);
  });

  it("keeps the usual line for the vault itself and any other page", () => {
    const usual = "Sign in to open your notes, graph, and mindmap.";
    expect(signInDescription("/vault")).toBe(usual);
    expect(signInDescription("/promo")).toBe(usual);
    expect(signInDescription("/vaulted")).toBe(usual);
  });
});

describe("auth error sentences (DOQ-75)", () => {
  it("maps known Supabase errors to plain sentences, never the raw message", () => {
    const wrong = new AuthError("Invalid login credentials", 400, "invalid_credentials");
    expect(authErrorMessage(wrong)).toMatch(/don't match/);
    expect(authErrorMessage(new AuthSessionMissingError())).toMatch(/expired or was already used/);
    expect(authErrorMessage(new AuthRetryableFetchError("Failed to fetch", 0))).toMatch(/connection/);
    expect(authErrorMessage(new AuthError("captcha protection: request disallowed", 400, "captcha_failed"))).toMatch(
      /security check/,
    );
  });

  it("says why a password is weak", () => {
    const weak = (reasons: ("length" | "characters" | "pwned")[]) => authErrorMessage(new AuthWeakPasswordError("Password is weak", 422, reasons));
    expect(weak(["pwned"])).toMatch(/data breach/);
    expect(weak(["characters"])).toMatch(/letters, numbers and symbols/);
    expect(weak(["length"])).toBe("Choose a longer password.");
    expect(weak(["length", "pwned"])).toMatch(/data breach/);
  });

  it("falls back to one sentence for anything unknown, and logs the original", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(authErrorMessage(new AuthError("Database error saving new user", 500, "unexpected_failure"))).toBe(
      UNKNOWN_AUTH_ERROR,
    );
    expect(authErrorMessage(new Error("boom"))).toBe(UNKNOWN_AUTH_ERROR);
    expect(authErrorMessage(null)).toBe(UNKNOWN_AUTH_ERROR);
    expect(authErrorMessage({ code: "toString" })).toBe(UNKNOWN_AUTH_ERROR);
    expect(warn).toHaveBeenCalledTimes(4);
    warn.mockRestore();
  });
});
