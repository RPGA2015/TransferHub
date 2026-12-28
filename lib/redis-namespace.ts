type RedisNamespace = "dev" | "prod";

type RedisService = "session" | "access" | "waitlist";

export function getRedisNamespace(): RedisNamespace | null {
  const namespace = process.env.TRANSFERHUB_REDIS_NAMESPACE;

  if (namespace === "dev" || namespace === "prod") {
    return namespace;
  }

  return null;
}

export function getRedisPrefix(
  service: RedisService
): string | null {
  const namespace = getRedisNamespace();

  if (namespace === null) {
    return null;
  }

  return namespace === "dev"
    ? `transferhub:dev:${service}`
    : `transferhub:${service}`;
}