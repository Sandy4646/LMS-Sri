import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { corsHeaders } from "@supabase/supabase-js/cors";
import { type AdminErrorCode, adminErrorMessages } from "./admin-policy.ts";

type Action = "create_user" | "list_users" | "update_password" | "delete_user";
type Body = Record<string, unknown>;
export interface StaffRequest {
  client: SupabaseClient;
  actorId: string;
  action: Action;
  body: Body;
  success: (data: Body) => Response;
  fail: (code: AdminErrorCode, status: number) => Response;
}

const maxRequestBytes = 8192;

// Enforce the cap even when a client omits Content-Length.
async function readBody(req: Request): Promise<Body | "BODY_TOO_LARGE" | "INVALID_BODY"> {
  if (Number(req.headers.get("content-length")) > maxRequestBytes) return "BODY_TOO_LARGE";
  const reader = req.body?.getReader();
  if (!reader) return "INVALID_BODY";
  const bytes = new Uint8Array(maxRequestBytes);
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength + length > bytes.length) {
        await reader.cancel();
        return "BODY_TOO_LARGE";
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
    const body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length)));
    return body && typeof body === "object" && !Array.isArray(body) ? body : "INVALID_BODY";
  } catch {
    return "INVALID_BODY";
  } finally {
    reader.releaseLock();
  }
}

function approvedOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    return url.origin === origin && !origin.includes("*") &&
      (url.protocol === "https:" || (url.protocol === "http:" && local));
  } catch {
    return false;
  }
}

export function adminHandler(
  endpoint: "admin-create-user" | "admin-user-management",
  actionHandler: (ctx: StaffRequest) => Promise<Response>,
  runtime = { env: (key: string) => Deno.env.get(key), fetch },
) {
  return async (req: Request): Promise<Response> => {
    const requestId = crypto.randomUUID();
    const headers = new Headers({
      "Vary": "Origin",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Request-Id": requestId,
    });
    const success = (result: Body) => Response.json(result, { headers });
    function fail(code: AdminErrorCode, status: number) {
      if (status >= 500 || status === 429) {
        console.error(JSON.stringify({ endpoint, code, status, request_id: requestId }));
      }
      return Response.json({ error: adminErrorMessages[code], code, request_id: requestId }, {
        status,
        headers,
      });
    }

    try {
      const origins = (runtime.env("CRM_ALLOWED_ORIGINS") ?? "").split(",").map((s) => s.trim()).filter(
        approvedOrigin,
      );
      if (!origins.length) return fail("SERVICE_UNAVAILABLE", 503);
      const origin = req.headers.get("origin");
      if (origin !== null) {
        if (!origins.includes(origin)) return fail("ORIGIN_DENIED", 403);
        headers.set("Access-Control-Allow-Origin", origin);
        headers.set("Access-Control-Allow-Headers", corsHeaders["Access-Control-Allow-Headers"]);
        headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
        headers.set("Access-Control-Expose-Headers", "Retry-After, X-Request-Id");
      }
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
      if (req.method !== "POST") return fail("METHOD_DENIED", 405);
      const token = req.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
      if (!token) return fail("SESSION_EXPIRED", 401);
      if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
        return fail("JSON_REQUIRED", 415);
      }
      const body = await readBody(req);
      if (typeof body === "string") return fail(body, body === "BODY_TOO_LARGE" ? 413 : 400);
      let action: Action;
      if (endpoint === "admin-create-user") action = "create_user";
      else if (
        body.action === "list_users" || body.action === "update_password" || body.action === "delete_user"
      ) {
        action = body.action;
      } else return fail("INVALID_ACTION", 400);

      const url = runtime.env("SUPABASE_URL");
      const anon = runtime.env("SUPABASE_ANON_KEY");
      const serviceKey = runtime.env("SUPABASE_SERVICE_ROLE_KEY");
      if (!url || !anon || !serviceKey) return fail("SERVICE_UNAVAILABLE", 503);
      const options = {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: { fetch: runtime.fetch },
      };
      const { auth } = createClient(url, anon, options);
      const { data: { user }, error: userError } = await auth.getUser(token);
      if (userError || !user) return fail("SESSION_EXPIRED", 401);
      if (user.factors?.some((f) => f.status === "verified" && f.factor_type === "totp")) {
        const aal = await auth.mfa.getAuthenticatorAssuranceLevel(token);
        if (aal.error || aal.data?.currentLevel !== "aal2") return fail("MFA_REQUIRED", 403);
      }

      // Do not inherit the caller's headers on the privileged client.
      const client = createClient(url, serviceKey, options);
      const { data: actor, error } = await client.from("profiles").select("id,role,is_active")
        .eq("id", user.id).maybeSingle();
      if (error) return fail("SERVICE_UNAVAILABLE", 503);
      if (actor?.role !== "admin" || actor.is_active !== true) return fail("ADMIN_REQUIRED", 403);

      // The shared database counter is authoritative across workers. Fail closed if unavailable.
      const { data: wait, error: limitError } = await client.rpc("consume_admin_action", {
        p_actor_id: user.id,
        p_action: action,
      });
      if (limitError || !Number.isSafeInteger(wait) || wait < 0) return fail("SERVICE_UNAVAILABLE", 503);
      if (wait > 0) {
        headers.set("Retry-After", String(wait));
        return fail("RATE_LIMITED", 429);
      }
      return await actionHandler({ client, actorId: user.id, action, body, success, fail });
    } catch {
      return fail("INTERNAL_ERROR", 500);
    }
  };
}
