import { adminHandler } from "../_shared/admin.ts";
import { manageUser } from "./handler.ts";

Deno.serve(adminHandler("admin-user-management", manageUser));
