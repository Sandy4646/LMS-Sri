import { isStrongPassword } from "../_shared/admin-policy.ts";
import type { StaffRequest } from "../_shared/admin.ts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function manageUser({ client, action, body, actorId, fail, success }: StaffRequest) {
  if (action === "list_users") {
    const pageSize = 1000;
    const profiles = [];
    for (let from = 0;; from += pageSize) {
      const { data, error } = await client.from("profiles")
        .select("id,full_name,role,is_active,created_at")
        .order("created_at", { ascending: false }).order("id", { ascending: true })
        .range(from, from + pageSize - 1);
      if (error) return fail("LIST_FAILED", 500);
      profiles.push(...data);
      if (data.length < pageSize) break;
    }
    const emails = new Map<string, string>();
    for (let page = 1;; page++) {
      const { data, error } = await client.auth.admin.listUsers({ page, perPage: pageSize });
      if (error) return fail("LIST_FAILED", 500);
      for (const account of data.users) emails.set(account.id, account.email ?? "");
      if (data.users.length < pageSize) break;
    }
    return success({
      users: profiles.map((p) => ({
        id: p.id,
        full_name: p.full_name,
        role: p.role,
        is_active: p.is_active,
        created_at: p.created_at ?? null,
        email: emails.get(p.id) ?? "",
      })),
    });
  }

  const id = typeof body.user_id === "string" ? body.user_id.trim().toLowerCase() : "";
  if (!uuid.test(id)) return fail("INVALID_USER", 400);
  if (action === "delete_user" && id === actorId.toLowerCase()) return fail("SELF_DELETE", 400);
  if (action === "update_password" && !isStrongPassword(body.password)) return fail("INVALID_PASSWORD", 400);

  const { data: target, error } = await client.from("profiles").select("id").eq("id", id).maybeSingle();
  if (error) return fail("SERVICE_UNAVAILABLE", 503);
  if (!target) return fail("USER_NOT_FOUND", 404);

  if (action === "update_password") {
    const { error: resetError } = await client.auth.admin.updateUserById(id, {
      password: body.password as string,
    });
    if (resetError) return fail("RESET_FAILED", 400);
    return success({ success: true, message: "Password updated." });
  }
  if (action === "delete_user") {
    const { error: deleteError } = await client.auth.admin.deleteUser(id);
    if (deleteError) return fail("DELETE_FAILED", 409);
    return success({ success: true, message: "User deleted. Existing CRM records were preserved." });
  }
  return fail("INVALID_ACTION", 400);
}
