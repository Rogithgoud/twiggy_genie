"use client";

import { useEffect, useState } from "react";

type Health = { ok: boolean; database: "connected" | "disconnected" | "not_configured" };
type Status = "checking" | "unreachable" | Health;

const databaseText: Record<Health["database"], string> = {
  connected: "connected",
  disconnected: "disconnected",
  not_configured: "not configured yet",
};

export function ServerStatus() {
  const [status, setStatus] = useState<Status>("checking");

  useEffect(() => {
    const controller = new AbortController();

    fetch("/api/health", { cache: "no-store", signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`Health check returned ${response.status}`);
        return response.json() as Promise<Health>;
      })
      .then(setStatus)
      .catch(() => {
        if (!controller.signal.aborted) setStatus("unreachable");
      });

    return () => controller.abort();
  }, []);

  if (status === "checking") return <p role="status">Checking the server…</p>;
  if (status === "unreachable") {
    return (
      <p role="status" className="status bad">
        Server is not reachable
      </p>
    );
  }
  return (
    <p role="status" className="status good">
      Server is running. Database: {databaseText[status.database]}
    </p>
  );
}
