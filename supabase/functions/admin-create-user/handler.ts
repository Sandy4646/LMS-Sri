import { isStrongPassword } from "../_shared/admin-policy.ts";
import type { StaffRequest } from "../_shared/admin.ts";

export async function createUser({ body, actorId, client, fail, success }: StaffRequest) {
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const name = typeof body.full_name === "string" ? body.full_name.trim() : "";
  if (
    email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    !name || [...name].length > 120 || /[\p{Cc}]/u.test(name + email) ||
    (body.role !== undefined && body.role !== "telecaller")
  ) {
    return fail("INVALID_PROFILE", 400);
  }
  if (!isStrongPassword(body.password)) return fail("INVALID_PASSWORD", 400);

  const { data, error } = await client.auth.admin.createUser({
    email,
    password: body.password,
    email_confirm: true,
    user_metadata: { full_name: name, created_by_admin: actorId },
  });
  if (error || !data.user) {
    if (error?.code === "email_exists" || error?.code === "user_already_exists") {
      return fail("DUPLICATE_EMAIL", 409);
    }
    return fail("CREATE_FAILED", 400);
  }

  const id = data.user.id;
  const { error: profileError } = await client.from("profiles").insert({
    id,
    full_name: name,
    role: "telecaller",
    is_active: true,
  });
  if (profileError) {
    // Preserve the original compensation for this operation's newly created identity.
    const { error: rollbackError } = await client.auth.admin.deleteUser(id);
    return fail(rollbackError ? "PROFILE_FAILED" : "CREATE_FAILED", 500);
  }

  return success({ success: true, message: "Telecaller account created successfully.", user_id: id });
}
