import type { ErrorRequestHandler, RequestHandler } from "express";
import { z } from "zod";
import { AppError } from "../errors.js";

export const notFound: RequestHandler = () => {
  throw new AppError(404, "NOT_FOUND", "There is nothing at this address.");
};

// Raised when the database cannot be reached, by Node or by Postgres.
const CONNECTION_ERRORS = /^(ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EPIPE|08...|57P0.|53300)$/;

/** Turns anything thrown into an error that is safe to show. */
export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof z.ZodError) {
    return new AppError(400, "INVALID_INPUT", "Some of the input is not valid.", {
      fields: error.issues.map((issue) => ({ field: issue.path.join("."), problem: issue.message })),
    });
  }
  const { type, code, message } = (error ?? {}) as { type?: string; code?: string; message?: string };
  if (type === "entity.parse.failed") return new AppError(400, "INVALID_JSON", "The request body is not valid JSON.");
  if (type === "entity.too.large") return new AppError(413, "TOO_LARGE", "The request body is too large.");
  if (CONNECTION_ERRORS.test(code ?? "") || /connection (terminated|timeout)|timeout.*connect/i.test(message ?? "")) {
    console.error(`Database connection problem: ${message}`);
    return new AppError(503, "DATABASE_UNAVAILABLE", "The service is not available right now. Please try again.");
  }
  // The details go to the server log only, never to the client.
  console.error(error);
  return new AppError(500, "INTERNAL", "Something went wrong on our side.");
}

/** Every error leaves the server in one shape: { error: { code, message, details? } } */
export const handleErrors: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);
  const { status, code, message, details } = toAppError(error);
  res.status(status).json({ error: { code, message, ...(details ? { details } : {}) } });
};
