import {
  hostHeaderValidation, originValidation, requireBearerAuth, type OAuthTokenVerifier,
} from "@modelcontextprotocol/express";
import { toNodeHandler } from "@modelcontextprotocol/node";
import {
  createMcpHandler, OAuthError, OAuthErrorCode, requireBearerAuth as checkBearer,
} from "@modelcontextprotocol/server";
import type { RequestHandler } from "express";
import { findToken } from "../domain/auth.js";
import type { Context } from "../domain/context.js";
import { createMcpServer } from "./server.js";

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/** Sends a request to /mcp without the network. */
export type McpFetch = (url: string | URL, init?: RequestInit) => Promise<Response>;

/**
 * Everything /mcp does with a request, in order. Each request gets a fresh
 * server for the user its token belongs to, so nothing is shared between users.
 *
 * Genie is an MCP client in the same process. It uses "fetch" from here: the same
 * token check and the same handler, but no need to know the server's own address,
 * which a Vercel function does not have. Only the check of the host name and Origin
 * is left out, because no browser is involved.
 */
export function createMcpEndpoint(
  context: Context, allowedHosts: string[],
): { handlers: RequestHandler[]; fetch: McpFetch } {
  const hosts = [...LOCAL_HOSTS, ...allowedHosts];

  const verifier: OAuthTokenVerifier = {
    async verifyAccessToken(token) {
      // A website session is not accepted: people make a separate token for an
      // assistant, and can take it back without logging out.
      const found = await findToken(context, token, ["mcp", "eval", "genie"]);
      if (!found) throw new OAuthError(OAuthErrorCode.InvalidToken, "The token is unknown or has expired.");
      return {
        token,
        clientId: found.userId,
        scopes: [],
        expiresAt: Math.floor(found.expiresAt.getTime() / 1000),
      };
    },
  };

  const mcp = createMcpHandler(({ authInfo }) => {
    if (!authInfo) throw new Error("/mcp was reached without a signed-in user");
    return createMcpServer(context, authInfo.clientId);
  });
  const handle = toNodeHandler(mcp);
  const checkToken = checkBearer({ verifier });

  const handlers: RequestHandler[] = [
    // Stops other websites from using a visitor's browser to reach this server.
    hostHeaderValidation(hosts),
    originValidation(hosts),
    requireBearerAuth({ verifier }),
    (req, res, next) => {
      handle(req, res, req.body).catch(next);
    },
  ];
  return {
    handlers,
    async fetch(url, init) {
      const request = new Request(url, init);
      const authInfo = await checkToken(request);
      return authInfo instanceof Response ? authInfo : mcp.fetch(request, { authInfo });
    },
  };
}
