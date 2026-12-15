"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { getApiBaseUrl } from "../../api-base";

type UserProfile = { id: string; email: string; name: string };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${getApiBaseUrl()}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const message = Array.isArray(body?.message)
      ? body.message.join(" ")
      : body?.message;
    const error = new Error(message || `Request failed (${response.status}).`);
    Object.assign(error, { status: response.status });
    throw error;
  }
  return response.status === 204 ? (undefined as T) : response.json() as Promise<T>;
}

export default function AcceptInvitationPage() {
  const [token, setToken] = useState("");
  const [user, setUser] = useState<UserProfile | null>(null);
  const [mode, setMode] = useState<"register" | "sign-in">("register");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const inviteToken = new URLSearchParams(window.location.search).get("token") ?? "";
    setToken(inviteToken);
    if (!inviteToken) {
      setError("This invitation link is missing its token.");
      setLoading(false);
      return;
    }

    let active = true;
    request<UserProfile>("/auth/me")
      .then((profile) => {
        if (active) {
          setUser(profile);
          setMode("sign-in");
        }
      })
      .catch((cause: unknown) => {
        const status = (cause as Error & { status?: number }).status;
        if (active && status !== 401) {
          setError(cause instanceof Error ? cause.message : "Could not verify the session.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function accept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    const values = new FormData(event.currentTarget);

    try {
      if (user) {
        const result = await request<{ organization: { name: string } }>(
          `/invitations/${encodeURIComponent(token)}/accept`,
          { method: "POST" },
        );
        setNotice(`Invitation accepted for ${result.organization.name}.`);
      } else if (mode === "register") {
        const result = await request<{ organization: { name: string } }>(
          "/invitations/accept",
          {
            method: "POST",
            body: JSON.stringify({
              token,
              name: String(values.get("name") ?? ""),
              password: String(values.get("password") ?? ""),
            }),
          },
        );
        setNotice(`Invitation accepted for ${result.organization.name}. Sign in to continue.`);
      } else {
        await request("/auth/login", {
          method: "POST",
          body: JSON.stringify({
            email: String(values.get("email") ?? ""),
            password: String(values.get("password") ?? ""),
          }),
        });
        const result = await request<{ organization: { name: string } }>(
          `/invitations/${encodeURIComponent(token)}/accept`,
          { method: "POST" },
        );
        setUser({ id: "", name: "", email: String(values.get("email") ?? "") });
        setNotice(`Invitation accepted for ${result.organization.name}.`);
      }
      window.history.replaceState({}, "", "/invitations/accept");
      setToken("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not accept this invitation.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="invite-page">
      <section className="invite-card" aria-labelledby="invite-title">
        <p className="eyebrow">UBOS TEAM ACCESS</p>
        <h1 id="invite-title">Accept your invitation</h1>
        {loading ? (
          <p role="status">Checking invitation…</p>
        ) : notice ? (
          <div className="advanced-alert success" role="status">
            <p>{notice}</p>
            <Link href="/">Continue to UBOS</Link>
          </div>
        ) : (
          <>
            <p className="advanced-copy">
              {user
                ? `Signed in as ${user.email}. Accept the invitation to join the organization.`
                : "Create an account for the invited email address or sign in to an existing account."}
            </p>
            {!user && (
              <div className="invite-mode" role="group" aria-label="Invitation account option">
                <button type="button" aria-pressed={mode === "register"} onClick={() => setMode("register")}>
                  Create account
                </button>
                <button type="button" aria-pressed={mode === "sign-in"} onClick={() => setMode("sign-in")}>
                  Existing account
                </button>
              </div>
            )}
            {error && <div className="advanced-alert error" role="alert">{error}</div>}
            {!!token && (
              <form className="advanced-form" onSubmit={accept}>
                {!user && mode === "register" && (
                  <label htmlFor="invite-name">
                    Your name
                    <input id="invite-name" name="name" autoComplete="name" maxLength={120} required />
                  </label>
                )}
                {!user && mode === "sign-in" && (
                  <label htmlFor="invite-email">
                    Work email
                    <input id="invite-email" name="email" type="email" autoComplete="email" maxLength={320} required />
                  </label>
                )}
                {!user && (
                  <label htmlFor="invite-password">
                    {mode === "register" ? "Create password" : "Password"}
                    <input
                      id="invite-password"
                      name="password"
                      type="password"
                      autoComplete={mode === "register" ? "new-password" : "current-password"}
                      minLength={mode === "register" ? 12 : undefined}
                      maxLength={128}
                      required
                    />
                  </label>
                )}
                <button className="advanced-button primary" type="submit" disabled={busy}>
                  {busy ? "Accepting…" : "Accept invitation"}
                </button>
              </form>
            )}
          </>
        )}
      </section>
    </main>
  );
}
