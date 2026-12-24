import {
  hostHeaderValidation, originValidation, requireBearerAuth, type OAuthTokenVerifier,
} from "@modelcontextprotocol/express";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler, OAuthError, OAuthErrorCode } from "@modelcontextprotocol/server";
import type { RequestHandler } from "express";
import { findToken } from "../domain/auth.js";
import type { Context } from "../domain/context.js";
import { createMcpServer } from "./server.js";

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/**
 * Everything /mcp does with a request, in order. Each request gets a fresh
 * server for the user its token belongs to, so nothing is shared between users.
 */
export function createMcpEndpoint(context: Context, allowedHosts: string[]): RequestHandler[] {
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

  const handle = toNodeHandler(createMcpHandler(({ authInfo }) => {
    if (!authInfo) throw new Error("/mcp was reached without a signed-in user");
    return createMcpServer(context, authInfo.clientId);
  }));

  return [
    // Stops other websites from using a visitor's browser to reach this server.
    hostHeaderValidation(hosts),
    originValidation(hosts),
    requireBearerAuth({ verifier }),
    (req, res, next) => {
      handle(req, res, req.body).catch(next);
    },
  ];
}
