
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { Redis } from "@upstash/redis";
import { getRedisPrefix } from "./redis-namespace";
export const PRIVATE_ACCESS_COOKIE = "transferhub_access";
export const SESSION_MAX_AGE = 60 * 60 * 8;

const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;

const SESSION_PREFIX = getRedisPrefix("session");

const sessionRedis =
  redisUrl && redisToken && SESSION_PREFIX !== null
    ? new Redis({
        url: redisUrl,
        token: redisToken,
      })
    : null;
function getSessionKey(sessionId: string): string {
  return `${SESSION_PREFIX}:${sessionId}`;
}

function getSigningSecret(): string | null {
  const secret = process.env.TRANSFERHUB_SESSION_SECRET;

  if (!secret || !/^[a-f0-9]{64}$/i.test(secret)) {
    return null;
  }

  return secret;
}

function signPayload(payload: string, secret: string): string {
  return createHmac("sha256", Buffer.from(secret, "hex"))
    .update(payload)
    .digest("hex");
}

export function createAccessSession(): string {
  const secret = getSigningSecret();

  if (!secret) {
    throw new Error("Private session signing is not configured.");
  }

  const expiresAt =
    Math.floor(Date.now() / 1000) + SESSION_MAX_AGE;

  const sessionId = randomUUID();
  const payload = `${sessionId}.${expiresAt}`;
  const signature = signPayload(payload, secret);

  return `${payload}.${signature}`;
}

export function verifyAccessSession(
  token: string | undefined
): boolean {
  const secret = getSigningSecret();

  if (!secret || !token || token.length > 256) {
    return false;
  }

  const parts = token.split(".");

  if (parts.length !== 3) {
    return false;
  }

  const [sessionId, expiration, signature] = parts;

  if (
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(sessionId) ||
    !/^\d{1,12}$/.test(expiration) ||
    !/^[a-f0-9]{64}$/.test(signature)
  ) {
    return false;
  }

  const expiresAt = Number(expiration);
  const now = Math.floor(Date.now() / 1000);

  if (
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= now ||
    expiresAt > now + SESSION_MAX_AGE
  ) {
    return false;
  }

  const expectedSignature = signPayload(
    `${sessionId}.${expiration}`,
    secret
  );

  return timingSafeEqual(
    Buffer.from(signature, "hex"),
    Buffer.from(expectedSignature, "hex")
  );
}

export async function registerAccessSession(
  token: string
): Promise<boolean> {
  if (!sessionRedis || !verifyAccessSession(token)) {
    return false;
  }

  const [sessionId, expiration] = token.split(".");

  const remainingSeconds =
    Number(expiration) - Math.floor(Date.now() / 1000);

  if (remainingSeconds <= 0) {
    return false;
  }

  try {
    const result = await sessionRedis.set(
      getSessionKey(sessionId),
      "active",
      {
        ex: remainingSeconds,
        nx: true,
      }
    );

    return result === "OK";
  } catch {
    return false;
  }
}

export async function isAccessSessionActive(
  token: string | undefined
): Promise<boolean> {
  if (!sessionRedis || !token || !verifyAccessSession(token)) {
    return false;
  }

  const [sessionId] = token.split(".");

  try {
    const status = await sessionRedis.get<string>(
      getSessionKey(sessionId)
    );

    return status === "active" && verifyAccessSession(token);
  } catch {
    return false;
  }
}

export async function revokeAccessSession(
  token: string | undefined
): Promise<boolean> {
  if (!token || !verifyAccessSession(token)) {
    return true;
  }

  if (!sessionRedis) {
    return false;
  }

  const [sessionId] = token.split(".");

  try {
    await sessionRedis.del(getSessionKey(sessionId));

    return true;
  } catch {
    return false;
  }
}
