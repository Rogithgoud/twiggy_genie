"use client";

import { useEffect, useState } from "react";
import { ErrorMessage } from "../components/message";
import { api, useAction, useLoad } from "../lib/api";
import type { AssistantToken } from "../lib/types";

const date = (text: string) => new Date(text).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

export default function ConnectPage() {
  const { data, error: loadError, reload } = useLoad<{ tokens: AssistantToken[] }>("/tokens");
  const { busy, error, run } = useAction();
  const [token, setToken] = useState("");
  const [address, setAddress] = useState("");
  useEffect(() => setAddress(`${window.location.origin}/mcp`), []);

  const create = () =>
    run(async () => {
      setToken((await api<{ token: string }>("/tokens", "POST")).token);
      await reload();
    });
  const revoke = (id: string) =>
    run(async () => {
      await api(`/tokens/${id}`, "DELETE");
      setToken("");
      await reload();
    });

  const shown = token || "YOUR_TOKEN";
  const inspector = `npx @modelcontextprotocol/inspector@2.13.0 --server-url ${address} --transport http --header "Authorization: Bearer ${shown}"`;
  const cursor = JSON.stringify(
    { mcpServers: { "twiggy-genie": { url: address, headers: { Authorization: `Bearer ${shown}` } } } }, null, 2);
  const claude = JSON.stringify(
    {
      mcpServers: {
        "twiggy-genie": {
          command: "npx",
          args: ["-y", "mcp-remote", address, "--no-oauth", "--header", "Authorization:${AUTH_HEADER}"],
          env: { AUTH_HEADER: `Bearer ${shown}` },
        },
      },
    }, null, 2);

  return (
    <>
      <h1>Connect an assistant</h1>
      <p>
        An AI assistant can search, fill your cart and order for you. It follows your diet and allergies, and it cannot
        change your profile. It should always ask you before it orders.
      </p>
      <p>
        Address for assistants: <code>{address}</code>
      </p>

      <h2>Your tokens</h2>
      <p className="muted">A token is like a password for one assistant. It works for 30 days, or until you remove it.</p>
      <button type="button" disabled={busy} onClick={create}>
        Create a token
      </button>
      <ErrorMessage text={loadError || error} />
      {token && (
        <div className="panel" role="status">
          <h2>Copy your new token now</h2>
          <p>You will not see it again after you leave this page.</p>
          <pre>{token}</pre>
        </div>
      )}
      {data?.tokens.length === 0 && <p>You have no tokens yet.</p>}
      <ul>
        {data?.tokens.map(({ id, created_at, expires_at }) => (
          <li key={id} className="row">
            <p>
              Created {date(created_at)}
              <br />
              <small>Works until {date(expires_at)}</small>
            </p>
            <button
              type="button"
              className="plain"
              disabled={busy}
              aria-label={`Remove the token created ${date(created_at)}`}
              onClick={() => revoke(id)}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>

      <h2>MCP Inspector</h2>
      <p>A test tool that runs in your browser. Run this in a terminal, then pick a tool and try it:</p>
      <pre>{inspector}</pre>

      <h2>Cursor</h2>
      <p>
        Put this in <code>.cursor/mcp.json</code> in your home folder. We have not tried this one ourselves yet.
      </p>
      <pre>{cursor}</pre>

      <h2>Claude Desktop</h2>
      <p>
        Open Settings, Developer, Edit Config, add this and restart the app. It uses <code>mcp-remote</code>, a
        community program that needs Node.js. We have not tried this one ourselves yet.
      </p>
      <pre>{claude}</pre>
    </>
  );
}
