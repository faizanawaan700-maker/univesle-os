"use client";

import { WorkspaceHeader } from "./WorkspaceHeader";

type AppShellProps = {
  children: React.ReactNode;
  user: { name: string; email: string } | null;
  onSignOut: () => void;
};

export function SpatialAppShell({
  children,
  user,
  onSignOut,
}: AppShellProps) {
  const initials =
    user?.name
      .split(" ")
      .map((p) => p[0])
      .join("")
      .toUpperCase()
      .slice(0, 2) || "U";

  return (
    <div className="app-shell" style={{ background: "var(--color-bg-primary)", minHeight: "100vh" }}>
      <div className="ambient-bg" />
      {user && (
        <WorkspaceHeader
          user={{ name: user.name, email: user.email, initials }}
          onSignOut={onSignOut}
        />
      )}
      <main className="main-panel" id="main-content" style={{ padding: "var(--space-4)" }} aria-label="Workspace main content">
        {children}
      </main>
    </div>
  );
}