import { ForbiddenException } from "@nestjs/common";
import {
  assertCanUseRole,
  assertPermissionsHeld,
  PermissionHolder,
} from "./grant-policy";

const manager: PermissionHolder = {
  roleKey: "manager",
  permissions: ["organization.manage", "sales.read"],
};

const owner: PermissionHolder = {
  roleKey: "owner",
  permissions: ["organization.manage", "sales.read", "accounting.manage"],
};

describe("grant policy", () => {
  it("allows granting a subset of the actor's permissions", () => {
    expect(() => assertPermissionsHeld(manager, ["sales.read"])).not.toThrow();
    expect(() => assertPermissionsHeld(manager, [])).not.toThrow();
  });

  it("rejects granting a permission the actor does not hold", () => {
    expect(() =>
      assertPermissionsHeld(manager, ["sales.read", "accounting.manage"]),
    ).toThrow(ForbiddenException);
  });

  it("rejects assigning the owner role to a non-owner even with all permissions", () => {
    const fullAccessAdmin: PermissionHolder = {
      roleKey: "admin",
      permissions: owner.permissions,
    };
    expect(() =>
      assertCanUseRole(fullAccessAdmin, { key: "owner", permissions: owner.permissions }),
    ).toThrow(ForbiddenException);
  });

  it("allows an owner to assign the owner role", () => {
    expect(() =>
      assertCanUseRole(owner, { key: "owner", permissions: owner.permissions }),
    ).not.toThrow();
  });

  it("rejects assigning a role whose permissions exceed the actor's", () => {
    expect(() =>
      assertCanUseRole(manager, { key: "accountant", permissions: ["accounting.manage"] }),
    ).toThrow(ForbiddenException);
  });
});
