"use client";

import { useEffect, useEffectEvent } from "react";

/**
 * Follows changes that the server pushes. "onChange" returns true when nothing
 * more will come. Pass null to follow nothing.
 */
export function useLive<T>(path: string | null, onChange: (value: T) => boolean) {
  const receive = useEffectEvent(onChange);
  useEffect(() => {
    if (!path) return;
    let source: EventSource;
    let retry: ReturnType<typeof setTimeout>;
    const connect = () => {
      source = new EventSource(`/api${path}`);
      source.onmessage = (event) => {
        if (receive(JSON.parse(event.data as string) as T)) source.close();
      };
      // The browser connects again when the server ends the stream, but gives up after an error answer.
      source.onerror = () => {
        if (source.readyState === EventSource.CLOSED) retry = setTimeout(connect, 5000);
      };
    };
    connect();
    return () => {
      clearTimeout(retry);
      source.close();
    };
  }, [path]);
}
