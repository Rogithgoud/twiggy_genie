"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, messageOf, readError } from "../lib/api";
import type { Cart, ChatMessage, GenieEvent, GenieHome, Limits, Part } from "../lib/types";

/** Reads "data: {...}" events from a response while it is still arriving. */
async function readEvents(response: Response, onEvent: (event: GenieEvent) => void): Promise<void> {
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let waiting = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    waiting += value;
    const blocks = waiting.split("\n\n");
    waiting = blocks.pop()!;
    for (const block of blocks) if (block.startsWith("data: ")) onEvent(JSON.parse(block.slice(6)) as GenieEvent);
  }
}

/** Adds an event to the parts of an answer. */
function addEvent(parts: Part[], event: GenieEvent): Part[] {
  if (event.type === "text") {
    const last = parts.at(-1);
    return last?.type === "text"
      ? [...parts.slice(0, -1), { type: "text", text: last.text + event.delta }]
      : [...parts, { type: "text", text: event.delta }];
  }
  if (event.type !== "part") return parts;
  const { part } = event;
  const index = part.type === "tool" ? parts.findIndex((p) => p.type === "tool" && p.id === part.id) : -1;
  return index === -1 ? [...parts, part] : parts.with(index, part);
}

/** Everything the chat page knows and can do. */
export function useGenie() {
  const [home, setHome] = useState<GenieHome | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [limits, setLimits] = useState<Limits | null>(null);
  const [cart, setCart] = useState<Cart | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const chatId = useRef<string | null>(null);
  const sending = useRef(false);

  const fail = useCallback((problem: unknown) => {
    if (problem instanceof ApiError && problem.status === 401) window.location.href = "/login";
    else setError(messageOf(problem));
  }, []);
  const loadCart = useCallback(() => api<Cart>("/cart").then(setCart).catch(fail), [fail]);
  const load = useCallback(async () => {
    try {
      const found = await api<GenieHome>("/genie");
      setHome(found);
      if (sending.current) return;
      const chat = found.conversation;
      chatId.current = chat?.id ?? null;
      setMessages(chat?.messages ?? []);
      setLimits(chat?.limits ?? null);
      setPreviewId(chat?.preview_id ?? null);
      setBusy(chat?.busy ?? false);
    } catch (problem) {
      fail(problem);
    }
  }, [fail]);

  useEffect(() => {
    void load();
    void loadCart();
  }, [load, loadCart]);

  // An answer that was still running when the page was opened: ask until it is there.
  useEffect(() => {
    if (!busy || sending.current) return;
    const timer = setInterval(() => {
      void load();
      void loadCart();
    }, 2000);
    return () => clearInterval(timer);
  }, [busy, load, loadCart]);

  /** Returns false when the message did not reach Genie, so that it can be kept. */
  const send = async (text: string, confirmationId?: string): Promise<boolean> => {
    if (sending.current || busy) return false;
    sending.current = true;
    setBusy(true);
    setError("");
    const before = messages;
    const key = String(Date.now());
    setMessages([...before,
      { id: `${key}u`, role: "user", parts: [{ type: "text", text }] },
      { id: `${key}a`, role: "assistant", parts: [] }]);
    let accepted = false;
    let finished = false;
    try {
      chatId.current ??= (await api<{ id: string }>("/genie/conversations", "POST")).id;
      const response = await fetch(`/api/genie/conversations/${chatId.current}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, confirmation_id: confirmationId }),
      });
      if (!response.ok) throw await readError(response);
      accepted = true;
      setPreviewId(null); // any message can change the order; a new preview brings its own button
      await readEvents(response, (event) => {
        if (event.type === "limits") setLimits(event.limits);
        if (event.type === "cart") void loadCart();
        if (event.type === "done") finished = true;
        if (event.type === "part" && event.part.type === "preview") setPreviewId(event.part.confirmation_id);
        setMessages((all) => all.with(-1, { ...all.at(-1)!, parts: addEvent(all.at(-1)!.parts, event) }));
      });
    } catch (problem) {
      if (accepted) setError("The connection broke. Loading what Genie did…");
      else {
        setMessages(before);
        fail(problem);
      }
    }
    sending.current = false;
    setBusy(false);
    // The stored chat is the truth, for example about which preview is still valid.
    if (accepted) {
      await load();
      void loadCart();
      if (finished) setError("");
    }
    return accepted;
  };

  const stop = () => {
    if (chatId.current) void api(`/genie/conversations/${chatId.current}/stop`, "POST").catch(() => {});
  };
  const newChat = async () => {
    try {
      const { id } = await api<{ id: string }>("/genie/conversations", "POST");
      chatId.current = id;
      setMessages([]);
      setLimits(null);
      setPreviewId(null);
      setError("");
      await load();
    } catch (problem) {
      fail(problem);
    }
  };

  return { home, messages, limits, cart, previewId, busy, error, send, stop, newChat, reload: load };
}
