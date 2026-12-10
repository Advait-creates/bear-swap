import { createHmac, timingSafeEqual } from "node:crypto";

// Local HMAC so a room session does not need an auth vendor.
// SESSION_SECRET overrides this. The default is only for `npm run dev`.
export const DEV_SESSION_SECRET = "bear-swap-dev-session-secret";

export const SESSION_COOKIE = "bear_session";

const THIRTY_DAYS = 60 * 60 * 24 * 30;

export type SessionPayload = {
  memberId: number;
  roomId: number;
};

export function sessionSecret(): string {
  const fromEnv = process.env.SESSION_SECRET;
  if (fromEnv && fromEnv.trim().length > 0) return fromEnv.trim();
  return DEV_SESSION_SECRET;
}

export function signSession(payload: SessionPayload): string {
  const body = Buffer.from(
    JSON.stringify({ memberId: payload.memberId, roomId: payload.roomId }),
  ).toString("base64url");
  const sig = createHmac("sha256", sessionSecret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifySession(token: string): SessionPayload | null {
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) return null;

  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = createHmac("sha256", sessionSecret()).update(body).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expected);
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const parsed: unknown = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!parsed || typeof parsed !== "object") return null;
    const memberId = (parsed as { memberId?: unknown }).memberId;
    const roomId = (parsed as { roomId?: unknown }).roomId;
    if (typeof memberId !== "number" || typeof roomId !== "number") return null;
    if (!Number.isInteger(memberId) || !Number.isInteger(roomId)) return null;
    if (memberId <= 0 || roomId <= 0) return null;
    return { memberId, roomId };
  } catch {
    return null;
  }
}

export function sessionCookieHeader(token: string): string {
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    "HttpOnly",
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${THIRTY_DAYS}`,
  ];
  if (process.env.NODE_ENV === "production") parts.push("Secure");
  return parts.join("; ");
}

export function withSession(response: Response, payload: SessionPayload): Response {
  response.headers.append("Set-Cookie", sessionCookieHeader(signSession(payload)));
  return response;
}

export function cookieValue(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  const prefix = `${name}=`;
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(prefix)) continue;
    try {
      return decodeURIComponent(trimmed.slice(prefix.length));
    } catch {
      return null;
    }
  }
  return null;
}
