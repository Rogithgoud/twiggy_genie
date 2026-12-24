"use client";

import { useCallback, useEffect, useState } from "react";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Calls the server. The session cookie is sent by the browser on its own. */
export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      cache: "no-store",
      ...(body === undefined
        ? {}
        : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(0, "OFFLINE", "The server cannot be reached.");
  }
  if (!response.ok) throw await readError(response);
  return (await response.json().catch(() => null)) as T;
}

export async function readError(response: Response): Promise<ApiError> {
  const error = (await response.json().catch(() => null))?.error;
  return new ApiError(
    response.status,
    error?.code ?? "UNKNOWN",
    [error?.message ?? "The server cannot be reached.",
      ...(error?.details?.problems ?? []).map((p: { message: string }) => p.message),
      ...(error?.details?.fields ?? []).map((f: { field: string; problem: string }) => `${f.field}: ${f.problem}`),
      ...(error?.details?.valid_cities ? [`Choose from ${error.details.valid_cities.join(", ")}.`] : []),
    ].join(" "),
  );
}

export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong.";

/** Loads data when the page opens. Sends visitors who are not logged in to the login page. */
export function useLoad<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");

  const reload = useCallback(async () => {
    try {
      setData(await api<T>(path));
      setError("");
    } catch (problem) {
      if (problem instanceof ApiError && problem.status === 401) window.location.href = "/login";
      else setError(messageOf(problem));
    }
  }, [path]);

  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, setData, error, reload };
}

/** Runs an action, and keeps its error message and whether it is still busy. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (problem) {
      setError(messageOf(problem));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}
