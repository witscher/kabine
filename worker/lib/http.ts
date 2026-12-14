import { t } from "@lingui/core/macro";
import { z } from "zod";

/** Errors that go to the client as JSON, with a message in the language of the request. */
export class ApiError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 410 | 413 | 422 | 429 | 500 | 503,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const badRequest = (message: string, code = "bad_request") => new ApiError(400, code, message);
export const unauthorized = (message = t`Please sign in.`) => new ApiError(401, "unauthorized", message);
export const forbidden = (message = t`You do not have permission to do this.`, code = "forbidden") => new ApiError(403, code, message);
export const notFound = (message = t`Not found.`) => new ApiError(404, "not_found", message);
export const conflict = (message: string, code = "conflict") => new ApiError(409, code, message);
export const gone = (message: string, code = "gone") => new ApiError(410, code, message);

/** Validiert Eingaben mit Zod und wirft bei Fehlern einen 400 mit lesbarer Meldung. */
export function parse<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue?.path.join(".");
    const message = issue?.message && !issue.message.startsWith("Invalid") ? issue.message : t`Invalid input.`;
    throw new ApiError(400, "invalid_input", field ? `${message} (${field})` : message);
  }
  return result.data;
}

export async function readJson(request: Request): Promise<unknown> {
  const type = request.headers.get("content-type") ?? "";
  if (!type.includes("application/json")) throw badRequest(t`Expected JSON.`);
  try {
    return await request.json();
  } catch {
    throw badRequest(t`Invalid JSON.`);
  }
}

/**
 * Headers for a WebSocket connect passed on to a Durable Object: only the upgrade handshake of the client.
 * Everything else the DO reads (person, role label, rights) the server sets itself, so a client cannot send it.
 */
export function upgradeHeaders(request: Request): Headers {
  const out = new Headers();
  for (const [name, value] of request.headers) {
    if (name === "upgrade" || name === "connection" || name.startsWith("sec-websocket-")) out.set(name, value);
  }
  return out;
}

/** Control characters, line and paragraph separators included. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;

/**
 * A one-line text (names, titles): control characters, line breaks and CR included, become a space, then it is
 * trimmed. A line break in a name would break the headers of a mail or a line of the calendar.
 */
export const lineText = () => z.string().overwrite((v) => v.replace(CONTROL, " ")).trim();
