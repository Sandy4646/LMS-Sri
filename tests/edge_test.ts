// Run without --allow-net. The real SDK receives a local fake fetch function.
// Test identities and response values below are fictitious and never leave this process.
import { adminHandler } from "../supabase/functions/_shared/admin.ts";
import { adminErrorMessages, isStrongPassword } from "../supabase/functions/_shared/admin-policy.ts";
import { createUser } from "../supabase/functions/admin-create-user/handler.ts";
import { manageUser } from "../supabase/functions/admin-user-management/handler.ts";

function assert(condition: unknown, detail = "assertion failed"): asserts condition {
  if (!condition) throw new Error(detail);
}
const actor = "aaaa0000-0000-4000-8000-000000000001";
const target = "bbbb0000-0000-4000-8000-000000000002";
const origin = "https://crm.example.invalid";
const create = {
  email: "  STAFF@example.invalid ",
  full_name: " సిబ్బంది ",
  role: "telecaller",
  password: "Test-Staff-123",
};
const reset = { action: "update_password", user_id: target, password: create.password };
const list = { action: "list_users" };
const sentinel = "simulated-private-error";

type Setup = {
  origins?: string;
  role?: "admin" | "telecaller";
  active?: boolean;
  totp?: boolean;
  wait?: number | null;
  profileError?: boolean;
  profileInsertError?: boolean;
  duplicate?: boolean;
};

function setup(options: Setup = {}) {
  const env: Record<string, string> = {
    CRM_ALLOWED_ORIGINS: options.origins ?? (origin + ", http://localhost:5173"),
    SUPABASE_URL: "https://mock.example.invalid",
    SUPABASE_ANON_KEY: "mock-public",
    SUPABASE_SERVICE_ROLE_KEY: "mock-service",
  };
  const calls: { path: string; method: string; body: Record<string, unknown> }[] = [];
  const mockResponse = (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const path = url.pathname;
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    calls.push({ path, method, body });
    if (path === "/auth/v1/user") {
      const factors = options.totp ? [{ status: "verified", factor_type: "totp" }] : [];
      return Response.json({ id: actor, factors });
    }
    if (path === "/rest/v1/profiles") {
      if (method === "POST") {
        return options.profileInsertError
          ? Response.json({ message: sentinel }, { status: 400 })
          : new Response(null, { status: 201 });
      }
      if (options.profileError) return Response.json({ message: sentinel }, { status: 400 });
      if (url.searchParams.get("id")?.includes(actor)) {
        return Response.json([{
          id: actor,
          role: options.role ?? "admin",
          is_active: options.active ?? true,
        }]);
      }
      return Response.json([{ id: target, role: "telecaller", full_name: "Mock Staff", is_active: true }]);
    }
    if (path === "/rest/v1/rpc/consume_admin_action") {
      return Response.json(options.wait === undefined ? 0 : options.wait);
    }
    if (path === "/auth/v1/admin/users" && method === "GET") {
      return Response.json({
        users: [{ id: target, email: "staff@example.invalid", user_metadata: { value: sentinel } }],
      });
    }
    if (path === "/auth/v1/admin/users" && options.duplicate) {
      return Response.json({ code: "email_exists", message: sentinel }, {
        status: 422,
        headers: { "X-Supabase-Api-Version": "2024-01-01" },
      });
    }
    if (path === "/auth/v1/admin/users" || path === "/auth/v1/admin/users/" + target) {
      return Response.json({ id: target });
    }
    throw new Error("Unexpected request in local fixture");
  };
  const mockFetch = (input: string | URL | Request, init?: RequestInit) =>
    Promise.resolve(mockResponse(input, init));
  const runtime = { fetch: mockFetch, env: (key: string) => env[key] };
  const createHandler = adminHandler("admin-create-user", createUser, runtime);
  const manageHandler = adminHandler("admin-user-management", manageUser, runtime);

  async function send(body: unknown, opts: {
    create?: boolean;
    method?: string;
    origin?: string;
    noToken?: boolean;
    aal?: string;
    type?: string;
    raw?: string;
  } = {}) {
    const method = opts.method ?? "POST";
    const headers = new Headers({
      "Content-Type": opts.type ?? "application/json",
      Origin: opts.origin ?? origin,
    });
    // An inert fixture for the SDK's assurance-level reader. It never reaches a real verifier.
    const payload = btoa(JSON.stringify({ aal: opts.aal ?? "aal1" })).replaceAll("=", "");
    if (!opts.noToken) headers.set("authorization", "Bearer e30." + payload + ".dGVzdA");
    const req = new Request(origin + "/mock", {
      method,
      headers,
      body: method === "POST" ? opts.raw ?? JSON.stringify(body) : undefined,
    });
    const res = await (opts.create ? createHandler : manageHandler)(req);
    assert(res.headers.get("Cache-Control") === "private, no-store");
    assert(res.headers.get("X-Content-Type-Options") === "nosniff");
    assert(res.headers.get("Vary") === "Origin");
    return res;
  }
  return { send, calls };
}

async function failure(response: Response, expected: keyof typeof adminErrorMessages, status: number) {
  const data = await response.json();
  assert(
    response.status === status && data.code === expected,
    "Expected " + expected + ", received " + data.code,
  );
  assert(
    data.error === adminErrorMessages[expected] && data.request_id === response.headers.get("X-Request-Id"),
  );
  assert(!JSON.stringify(data).includes(sentinel));
}

Deno.test("Both staff endpoints enforce the same password policy", async () => {
  const { send } = setup();
  for (
    const value of [
      "Test12!",
      "TestPassword12",
      "alllowercase1!",
      "ALLUPPERCASE1!",
      "MissingNum!",
      "A1!" + "x".repeat(126),
      [],
      null,
    ]
  ) {
    assert(!isStrongPassword(value));
    await failure(await send({ ...create, password: value }, { create: true }), "INVALID_PASSWORD", 400);
    await failure(await send({ ...reset, password: value }), "INVALID_PASSWORD", 400);
  }
  assert(isStrongPassword("A1!" + "x".repeat(9)));
  assert(isStrongPassword("A1!" + "x".repeat(125)));
});

Deno.test("Both endpoints validate origin and allow listed preflight requests only", async () => {
  for (const create of [true, false]) {
    const { send, calls } = setup();
    const local = "http://localhost:5173";
    const ok = await send(null, { method: "OPTIONS", origin: local, create });
    assert(ok.status === 204 && ok.headers.get("access-control-allow-origin") === local);
    assert(ok.headers.get("access-control-allow-methods") === "POST, OPTIONS");
    for (const unexpected of ["null", "https://else.example.invalid", "http://localhost:9000"]) {
      const rejected = await send(list, { create, origin: unexpected });
      assert(!rejected.headers.has("Access-Control-Allow-Origin"));
      await failure(rejected, "ORIGIN_DENIED", 403);
    }
    assert(calls.length === 0);
  }
  await failure(await setup({ origins: "*" }).send(list), "SERVICE_UNAVAILABLE", 503);
});

Deno.test("Staff endpoints enforce auth and current admin status", async () => {
  for (const isCreate of [true, false]) {
    const body = isCreate ? create : list;
    const opts = { create: isCreate };
    await failure(await setup().send(body, { ...opts, noToken: true }), "SESSION_EXPIRED", 401);
    await failure(await setup({ active: false }).send(body, opts), "ADMIN_REQUIRED", 403);
    await failure(await setup({ role: "telecaller" }).send(body, opts), "ADMIN_REQUIRED", 403);
    const mfa = setup({ totp: true });
    await failure(await mfa.send(body, opts), "MFA_REQUIRED", 403);
    assert(mfa.calls.every((call) => call.path === "/auth/v1/user"));
    assert((await mfa.send(body, { ...opts, aal: "aal2" })).status === 200);
  }
});

Deno.test("Input validation enforces format, body, name and email bounds", async () => {
  const { send } = setup();
  await failure(await send(list, { method: "GET" }), "METHOD_DENIED", 405);
  await failure(await send(list, { type: "text/plain" }), "JSON_REQUIRED", 415);
  await failure(await send(list, { raw: "{" }), "INVALID_BODY", 400);
  await failure(await send([]), "INVALID_BODY", 400);
  await failure(await send({ ...list, data: "x".repeat(8192) }), "BODY_TOO_LARGE", 413);
  await failure(await send({ action: "other" }), "INVALID_ACTION", 400);
  for (
    const fields of [{ full_name: " " }, { full_name: "ఓ".repeat(121) }, { email: [] }, {
      email: "e".repeat(250) + "@x.test",
    }, { role: "admin" }]
  ) {
    await failure(await send({ ...create, ...fields }, { create: true }), "INVALID_PROFILE", 400);
  }
  await failure(await send({ ...reset, user_id: [] }), "INVALID_USER", 400);
  await failure(await send({ user_id: actor.toUpperCase(), action: "delete_user" }), "SELF_DELETE", 400);
});

Deno.test("Throttling returns a wait time and fails closed on invalid counter results", async () => {
  for (const body of [create, reset, list, { action: "delete_user", user_id: target }]) {
    const { send, calls } = setup({ wait: 17 });
    const limited = await send(body, { create: body === create });
    assert(limited.headers.get("retry-after") === "17");
    await failure(limited, "RATE_LIMITED", 429);
    const last = calls.at(-1)!;
    assert(last.path.endsWith("consume_admin_action"));
    assert(
      last.body.p_actor_id === actor &&
        last.body.p_action === ("action" in body ? body.action : "create_user"),
    );
  }
  await failure(await setup({ wait: null }).send(list), "SERVICE_UNAVAILABLE", 503);
});

Deno.test("Backend failures produce only safe messages and incident IDs in logs", async () => {
  const logs: string[] = [];
  const saved = console.error;
  console.error = (...args: unknown[]) => logs.push(JSON.stringify(args));
  try {
    await failure(
      await setup({ profileError: true }).send(create, { create: true }),
      "SERVICE_UNAVAILABLE",
      503,
    );
    await failure(
      await setup({ profileInsertError: true }).send(create, { create: true }),
      "CREATE_FAILED",
      500,
    );
    await failure(await setup({ duplicate: true }).send(create, { create: true }), "DUPLICATE_EMAIL", 409);
    assert(logs.length === 2);
    for (const field of [sentinel, create.email, create.password, actor, target]) {
      assert(!logs.join(" ").includes(field));
    }
  } finally {
    console.error = saved;
  }
});

Deno.test("Successful create, list, reset and delete preserve the existing contract using mocked data", async () => {
  const { send, calls } = setup();
  const created = await (await send(create, { create: true })).json();
  assert(created.success && created.user_id === target);
  const profile = calls.at(-1)!.body;
  assert(profile.role === "telecaller" && profile.full_name === create.full_name.trim());
  const result = await (await send(list)).json();
  assert(result.users[0].email === "staff@example.invalid" && !JSON.stringify(result).includes(sentinel));
  assert((await (await send(reset)).json()).success);
  assert((await (await send({ action: "delete_user", user_id: target })).json()).success);
});
