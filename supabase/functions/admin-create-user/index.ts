import { adminHandler } from "../_shared/admin.ts";
import { createUser } from "./handler.ts";

Deno.serve(adminHandler("admin-create-user", createUser));
