export const DEFAULT_MASTER_ADMIN_EMAIL = 'mpbrue2016@gmail.com';

export function getMasterAdminEmail(): string {
  return (
    process.env.MASTER_ADMIN_EMAIL?.trim() || DEFAULT_MASTER_ADMIN_EMAIL
  ).toLowerCase();
}

export function isMasterAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return email.trim().toLowerCase() === getMasterAdminEmail();
}

export function isMasterAdminAccount(
  role?: string | null,
  email?: string | null,
): boolean {
  return role === 'admin' && isMasterAdminEmail(email);
}
