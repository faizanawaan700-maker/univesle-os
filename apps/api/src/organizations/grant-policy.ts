import { ForbiddenException } from "@nestjs/common";

export const OWNER_ROLE_KEY = "owner";

export interface PermissionHolder {
  roleKey: string;
  permissions: readonly string[];
}

export interface RoleGrant {
  key: string;
  permissions: readonly string[];
}

/** An actor may only grant or act on permissions they already hold. */
export function assertPermissionsHeld(
  actor: PermissionHolder,
  requested: readonly string[],
): void {
  const held = new Set(actor.permissions);
  if (requested.some((permission) => !held.has(permission))) {
    throw new ForbiddenException(
      "You can only grant or manage permissions that your own role holds.",
    );
  }
}

/** Assigning or managing the owner role is reserved for existing owners. */
export function assertCanUseRole(actor: PermissionHolder, role: RoleGrant): void {
  if (role.key === OWNER_ROLE_KEY && actor.roleKey !== OWNER_ROLE_KEY) {
    throw new ForbiddenException("Only an owner can assign or manage the owner role.");
  }
  assertPermissionsHeld(actor, role.permissions);
}
