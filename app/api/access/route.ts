import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { getRedisPrefix } from "../../../lib/redis-namespace";
import {
  PRIVATE_ACCESS_COOKIE,
  SESSION_MAX_AGE,
  createAccessSession,
  registerAccessSession,
  revokeAccessSession,
} from "../../../lib/private-access-session";

const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;

const ACCESS_PREFIX = getRedisPrefix("access");

const accessRatelimit =
  redisUrl && redisToken && ACCESS_PREFIX !== null
    ? new Ratelimit({
        redis: new Redis({
          url: redisUrl,
          token: redisToken,
        }),
        limiter: Ratelimit.slidingWindow(5, "15 m"),
        prefix: ACCESS_PREFIX,
      })
    : null;

function noStoreJson(body: unknown, init?: ResponseInit) {
  const response = NextResponse.json(body, init);
  response.headers.set("Cache-Control", "no-store");
  return response;
}
export async function POST(request: Request) {
  const expectedCode = process.env.TRANSFERHUB_ACCESS_CODE;

  if (!expectedCode) {
    return noStoreJson(
      { error: "Private access is not configured." },
      { status: 500 },
    );
  }
if (!accessRatelimit) {
  return noStoreJson(
    { error: "Private access is temporarily unavailable." },
    { status: 503 }
  );
}

try {
  const result = await accessRatelimit.limit("unlock");

  if (result.reason === "timeout") {
    return noStoreJson(
      { error: "Private access is temporarily unavailable." },
      { status: 503 }
    );
  }

  if (!result.success) {
    return noStoreJson(
      { error: "Too many access attempts. Please try again later." },
      { status: 429 }
    );
  }
} catch {
  return noStoreJson(
    { error: "Private access is temporarily unavailable." },
    { status: 503 }
  );
}

let body: unknown;

try {
  body = await request.json();
} catch {
  return noStoreJson(
    { error: "Invalid JSON request body." },
    { status: 400 }
  );
}

if (!body || typeof body !== "object" || Array.isArray(body)) {
  return noStoreJson(
    { error: "Invalid request." },
    { status: 400 }
  );
}

const submittedCode =
  "code" in body && typeof body.code === "string"
    ? body.code.trim()
    : "";

  const submittedHash = createHash("sha256")
    .update(submittedCode, "utf8")
    .digest();

  const expectedHash = createHash("sha256")
    .update(expectedCode, "utf8")
    .digest();

  if (!timingSafeEqual(submittedHash, expectedHash)) {
  return noStoreJson(
    { error: "Incorrect access code." },
    { status: 401 }
  );
}



let accessToken: string;

try {
  accessToken = createAccessSession();

  const registered = await registerAccessSession(accessToken);

  if (!registered) {
    return noStoreJson(
      { error: "Private access is temporarily unavailable." },
      { status: 503 }
    );
  }
} catch {
  return noStoreJson(
    { error: "Private access is temporarily unavailable." },
    { status: 503 }
  );
}

  const response = noStoreJson({ success: true });
response.cookies.set(PRIVATE_ACCESS_COOKIE, accessToken, {
  httpOnly: true,
  sameSite: "strict",
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: SESSION_MAX_AGE,
});

  return response;
}

export async function DELETE() {
  const { cookies } = await import("next/headers");
  const cookieStore = await cookies();

  const accessToken =
    cookieStore.get(PRIVATE_ACCESS_COOKIE)?.value;

  const revoked = await revokeAccessSession(accessToken);

  if (!revoked) {
    return noStoreJson(
      { error: "Unable to revoke access session. Please try again." },
      { status: 503 }
    );
  }

  const response = noStoreJson({ success: true });

  response.cookies.delete(PRIVATE_ACCESS_COOKIE);

  return response;
}
