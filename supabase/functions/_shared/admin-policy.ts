// Shared with the React staff forms. Keep this file free of environment and SDK imports.
export const passwordMessage =
  "Use 12–128 characters with uppercase and lowercase letters, a number and a symbol.";

export function isStrongPassword(value: unknown): value is string {
  return typeof value === "string" && value.length >= 12 && value.length <= 128 &&
    /[A-Z]/.test(value) && /[a-z]/.test(value) && /[0-9]/.test(value) &&
    /[^A-Za-z0-9\s]/.test(value) && !/[\p{Cc}]/u.test(value);
}

// Never display exception strings or database messages received over the network.
export const adminErrorMessages = {
  ORIGIN_DENIED: "This website is not approved for staff administration.",
  METHOD_DENIED: "Use a POST request for staff administration.",
  JSON_REQUIRED: "Send the request in JSON format.",
  INVALID_BODY: "Check the submitted staff details.",
  BODY_TOO_LARGE: "The submitted details exceed the request size limit.",
  SESSION_EXPIRED: "Please sign in again to manage staff.",
  MFA_REQUIRED: "Complete two-step sign-in to manage staff.",
  ADMIN_REQUIRED: "An active administrator account is required.",
  INVALID_ACTION: "Choose a supported staff action.",
  INVALID_PROFILE: "Enter a name of up to 120 characters and a valid email address.",
  INVALID_PASSWORD: passwordMessage,
  INVALID_USER: "Choose a valid staff account.",
  SELF_DELETE: "You cannot delete your own administrator account.",
  DUPLICATE_EMAIL: "A staff account already uses that email address.",
  USER_NOT_FOUND: "The selected staff account could not be found.",
  RATE_LIMITED: "Too many requests for this action. Wait a minute and try again.",
  SERVICE_UNAVAILABLE: "Staff administration is temporarily unavailable.",
  CREATE_FAILED: "Could not create the staff account. Check the details and try again.",
  LIST_FAILED: "Could not load staff accounts.",
  RESET_FAILED: "Could not update the password.",
  DELETE_FAILED: "Could not delete the account. Ask the CRM administrator for help.",
  PROFILE_FAILED: "Could not save the staff profile. Contact the CRM administrator.",
  INTERNAL_ERROR: "Staff administration could not complete the request.",
} as const;

export type AdminErrorCode = keyof typeof adminErrorMessages;
