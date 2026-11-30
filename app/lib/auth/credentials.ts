export const minimumPasswordLength = 8;
export const maximumPasswordLength = 128;

export function normalizeEmail(value: unknown) {
  if (typeof value !== "string" || value.length > 254) return null;

  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@\u0000-\u001f\u007f]+@[^\s@\u0000-\u001f\u007f]+\.[^\s@\u0000-\u001f\u007f]+$/.test(email) ? email : null;
}

export function isPasswordInput(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maximumPasswordLength;
}

export function isNewPassword(value: unknown): value is string {
  return isPasswordInput(value) && value.length >= minimumPasswordLength;
}

export function isUniqueConstraintError(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "P2002";
}
