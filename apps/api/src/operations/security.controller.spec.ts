import "reflect-metadata";
import { ForbiddenException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { ExecutionContext } from "@nestjs/common";

jest.mock("@ubos/database", () => ({
  database: {},
  Prisma: {
    Decimal: class Decimal {},
  },
}));

/**
 * Static/unit security checks for the API boundary.
 *
 * These assertions inspect the real route metadata and the real guard logic;
 * they do not require a database connection. Database-backed cross-tenant
 * behaviour is covered by the `*.integration.spec.ts` suites, which run with
 * `npm run test:integration` against a dedicated local database.
 */
import { OperationsController } from "./operations.controller";
import {
  TeamController,
  InvitationController,
} from "../organizations/team.controller";
import { AccountingController } from "../accounting/accounting.controller";
import { ProductsController } from "../products/products.controller";
import { PermissionsGuard } from "../organizations/permissions.guard";
import { OrganizationScopeGuard } from "../organizations/organization-scope.guard";
import { REQUIRED_PERMISSIONS } from "../organizations/require-permissions.decorator";
import { OWNER_PERMISSIONS } from "../common/owner-permissions";

const reflector = new Reflector();

function permissionsFor(controller: object, handler: string): unknown {
  const target = Reflect.get(controller as object, handler) as
    | ((...args: unknown[]) => unknown)
    | undefined;
  if (!target) return undefined;
  return reflector.getAllAndOverride(REQUIRED_PERMISSIONS, [
    target,
  ]);
}

function createContext(request: {
  user?: { id: string; email: string; name: string };
  organization?: { permissions: string[] };
}) {
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function guardWith(required: string[]): PermissionsGuard {
  const mockReflector = {
    getAllAndOverride: jest.fn().mockReturnValue(required),
  } as unknown as Reflector;
  return new PermissionsGuard(mockReflector);
}

describe("Security: route permission metadata", () => {
  it("requires payments.manage for payment listing and creation", () => {
    expect(permissionsFor(OperationsController.prototype, "payments")).toEqual([
      "payments.manage",
    ]);
    expect(
      permissionsFor(OperationsController.prototype, "createPayment"),
    ).toEqual(["payments.manage"]);
  });

  it("requires organization.manage for team and invitation administration", () => {
    for (const handler of [
      "changeMemberRole",
      "updateBranches",
      "updateEmployee",
      "removeMember",
      "createInvitation",
      "revokeInvitation",
      "createRole",
      "editRole",
    ]) {
      expect(permissionsFor(TeamController.prototype, handler)).toEqual([
        "organization.manage",
      ]);
    }
    expect(
      permissionsFor(InvitationController.prototype, "accept"),
    ).toBeUndefined();
  });

  it("requires accounting permissions for ledger and void operations", () => {
    expect(permissionsFor(AccountingController.prototype, "voidSale")).toEqual([
      "sales.manage",
      "accounting.manage",
    ]);
    expect(
      permissionsFor(AccountingController.prototype, "voidPurchase"),
    ).toEqual([
      "procurement.manage",
      "inventory.manage",
      "accounting.manage",
    ]);
  });

  it("requires catalog permissions on product routes", () => {
    expect(permissionsFor(ProductsController.prototype, "list")).toEqual([
      "catalog.read",
    ]);
    expect(permissionsFor(ProductsController.prototype, "create")).toEqual([
      "catalog.manage",
    ]);
  });

  it("requires both procurement and inventory permission to receive stock", () => {
    expect(
      permissionsFor(OperationsController.prototype, "createPurchase"),
    ).toEqual(["procurement.manage", "inventory.manage"]);
  });
});

describe("Security: PermissionsGuard enforcement", () => {
  it("denies a member whose role lacks the required permission", () => {
    const guard = guardWith(["accounting.manage"]);
    const context = createContext({
      user: { id: "user-1", email: "a@example.com", name: "A" },
      organization: { permissions: ["sales.read"] },
    });
    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
  });

  it("requires an organization context once a permission is required", () => {
    const guard = guardWith(["sales.read"]);
    const context = createContext({
      user: { id: "user-1", email: "a@example.com", name: "A" },
    });
    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
  });

  it("allows only when every required permission is granted", () => {
    const guard = guardWith(["procurement.manage", "inventory.manage"]);
    expect(() =>
      guard.canActivate(
        createContext({
          user: { id: "user-1", email: "a@example.com", name: "A" },
          organization: { permissions: ["procurement.manage"] },
        }),
      ),
    ).toThrow(ForbiddenException);
    expect(
      guard.canActivate(
        createContext({
          user: { id: "user-1", email: "a@example.com", name: "A" },
          organization: {
            permissions: ["procurement.manage", "inventory.manage"],
          },
        }),
      ),
    ).toBe(true);
  });
});

describe("Security: organization scoping guard", () => {
  it("rejects a request without a selected organization before any query", async () => {
    const guard = new OrganizationScopeGuard();
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          user: { id: "user-1" },
          header: () => undefined,
        }),
      }),
    } as unknown as ExecutionContext;
    await expect(guard.canActivate(context)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it("rejects an unauthenticated request", async () => {
    const guard = new OrganizationScopeGuard();
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({ header: () => "org-1" }),
      }),
    } as unknown as ExecutionContext;
    await expect(guard.canActivate(context)).rejects.toThrow();
  });
});

describe("Security: owner permission baseline", () => {
  it("defines the owner permission set without duplicates", () => {
    const keys = OWNER_PERMISSIONS.map(([key]) => key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toEqual(
      expect.arrayContaining([
        "organization.manage",
        "payments.manage",
        "accounting.manage",
      ]),
    );
  });
});
