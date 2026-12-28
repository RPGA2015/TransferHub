"use strict";

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import ts from "typescript";

const root = path.resolve(import.meta.dirname, "..");

function createTestEnvironment(namespace = "dev") {
    const records = new Map();

    const failures = {
        get: false,
        set: false,
        del: false,
    };

    class MockRedis {
        async set(key, value, options = {}) {
            if (failures.set) {
                throw new Error("Simulated Redis write failure");
            }

            if (options.nx && records.has(key)) {
                return null;
            }

            records.set(key, value);
            return "OK";
        }

        async get(key) {
            if (failures.get) {
                throw new Error("Simulated Redis read failure");
            }

            return records.get(key) ?? null;
        }

        async del(key) {
            if (failures.del) {
                throw new Error("Simulated Redis deletion failure");
            }

            return records.delete(key) ? 1 : 0;
        }
    }

    const environment = {
        TRANSFERHUB_REDIS_NAMESPACE: namespace,
        TRANSFERHUB_SESSION_SECRET:
            crypto.randomBytes(32).toString("hex"),
        UPSTASH_REDIS_REST_URL: "https://test.invalid",
        UPSTASH_REDIS_REST_TOKEN: "test-only-token",
    };

    const cache = new Map();

    function loadModule(relativePath) {
        if (cache.has(relativePath)) {
            return cache.get(relativePath).exports;
        }

        const filename = path.join(root, relativePath);

        const source = fs.readFileSync(filename, "utf8");

        const compiled = ts.transpileModule(source, {
            compilerOptions: {
                module: ts.ModuleKind.CommonJS,
                target: ts.ScriptTarget.ES2022,
            },
        }).outputText;

        const loadedModule = { exports: {} };

        cache.set(relativePath, loadedModule);

        const sandbox = {
            module: loadedModule,
            exports: loadedModule.exports,
            Buffer,
            process: { env: environment },

            require(name) {
                if (name === "node:crypto") {
                    return crypto;
                }

                if (name === "@upstash/redis") {
                    return { Redis: MockRedis };
                }

                if (name === "./redis-namespace") {
                    return loadModule(
                        "lib/redis-namespace.ts"
                    );
                }

                throw new Error(
                    `Unexpected dependency blocked: ${name}`
                );
            },
        };

        vm.runInNewContext(compiled, sandbox, {
            filename,
        });

        return loadedModule.exports;
    }

    const session = loadModule(
        "lib/private-access-session.ts"
    );

    return {
        session,
        records,
        failures,
        environment,
    };
}

test("SEC-01: Valid session registration", async () => {
    const { session } = createTestEnvironment();
    const token = session.createAccessSession();

    assert.equal(
        await session.registerAccessSession(token),
        true
    );
});

test("SEC-02: Active session accepted", async () => {
    const { session } = createTestEnvironment();
    const token = session.createAccessSession();

    await session.registerAccessSession(token);

    assert.equal(
        await session.isAccessSessionActive(token),
        true
    );
});

test("SEC-03: Duplicate registration rejected", async () => {
    const { session } = createTestEnvironment();
    const token = session.createAccessSession();

    assert.equal(
        await session.registerAccessSession(token),
        true
    );

    assert.equal(
        await session.registerAccessSession(token),
        false
    );
});

test("SEC-04: Modified signature rejected", async () => {
    const { session } = createTestEnvironment();
    const token = session.createAccessSession();

    const last = token.endsWith("0") ? "1" : "0";
    const modified = token.slice(0, -1) + last;

    assert.equal(
        session.verifyAccessSession(modified),
        false
    );
});

test("SEC-05: Expired signed token rejected", () => {
    const { session, environment } =
        createTestEnvironment();

    const expiration = Math.floor(Date.now() / 1000) - 1;

    const payload =
        `${crypto.randomUUID()}.${expiration}`;

    const signature = crypto
        .createHmac(
            "sha256",
            Buffer.from(
                environment.TRANSFERHUB_SESSION_SECRET,
                "hex"
            )
        )
        .update(payload)
        .digest("hex");

    assert.equal(
        session.verifyAccessSession(
            `${payload}.${signature}`
        ),
        false
    );
});

test("SEC-06: Active session revoked", async () => {
    const { session, records } =
        createTestEnvironment();

    const token = session.createAccessSession();

    await session.registerAccessSession(token);

    assert.equal(records.size, 1);

    assert.equal(
        await session.revokeAccessSession(token),
        true
    );

    assert.equal(records.size, 0);
});

test("SEC-07: Identical revoked token rejected", async () => {
    const { session } = createTestEnvironment();
    const token = session.createAccessSession();

    assert.equal(
        await session.registerAccessSession(token),
        true
    );

    assert.equal(
        await session.isAccessSessionActive(token),
        true
    );

    assert.equal(
        await session.revokeAccessSession(token),
        true
    );

    assert.equal(
        session.verifyAccessSession(token),
        true
    );

    assert.equal(
        await session.isAccessSessionActive(token),
        false
    );
});

test("SEC-08: Repeated revocation succeeds", async () => {
    const { session } = createTestEnvironment();
    const token = session.createAccessSession();

    await session.registerAccessSession(token);

    assert.equal(
        await session.revokeAccessSession(token),
        true
    );

    assert.equal(
        await session.revokeAccessSession(token),
        true
    );
});

test("SEC-09: Redis read failure denies access", async () => {
    const { session, failures } =
        createTestEnvironment();

    const token = session.createAccessSession();

    await session.registerAccessSession(token);

    failures.get = true;

    assert.equal(
        await session.isAccessSessionActive(token),
        false
    );
});

test("SEC-10: Redis deletion failure reported", async () => {
    const { session, failures } =
        createTestEnvironment();

    const token = session.createAccessSession();

    await session.registerAccessSession(token);

    failures.del = true;

    assert.equal(
        await session.revokeAccessSession(token),
        false
    );
});

test("SEC-11: Redis registration failure reported", async () => {
    const { session, failures } =
        createTestEnvironment();

    const token = session.createAccessSession();

    failures.set = true;

    assert.equal(
        await session.registerAccessSession(token),
        false
    );
});

test("SEC-12: Invalid namespace denies access", async () => {
    const { session } =
        createTestEnvironment("invalid");

    const token = session.createAccessSession();

    assert.equal(
        await session.registerAccessSession(token),
        false
    );

    assert.equal(
        await session.isAccessSessionActive(token),
        false
    );
});