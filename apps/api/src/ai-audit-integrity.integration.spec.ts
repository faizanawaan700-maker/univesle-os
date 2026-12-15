import { assertIntegrationDatabase } from "./test-support/assert-integration-database";

assertIntegrationDatabase();

import "reflect-metadata";
import { ValidationPipe } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { randomUUID } from "node:crypto";
import { database } from "@ubos/database";
import { AppModule } from "./app.module";

/**
 * AI proposal audit integrity.
 *
 * The audit log is append-only: approving a proposal must add a new
 * `ai.proposal_approved` event and must never rewrite the original
 * `ai.proposal_created` record. The current proposal status is derived from the
 * event stream on read.
 */
const FRONTEND_ORIGIN = process.env.FRONTEND_ORIGIN ?? "http://localhost:3000";
const runId = randomUUID();
const password = "ai-audit-integrity-password";
let app: INestApplication;
let baseUrl: string;
let cookie: string;
let organizationId: string;

jest.setTimeout(180_000);

async function call(path: string, method = "GET", body?: unknown) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      origin: FRONTEND_ORIGIN,
      cookie,
      "x-organization-id": organizationId,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function register() {
  let response = await fetch(`${baseUrl}/auth/register`, {
    method: "POST",
    headers: { origin: FRONTEND_ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({
      email: `ubos-ai-audit-${runId}@example.com`,
      password,
      name: "AI Audit Owner",
      organizationName: "AI Audit Org",
    }),
  });
  for (let attempt = 0; response.status === 429 && attempt < 10; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 21_000));
    response = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { origin: FRONTEND_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        email: `ubos-ai-audit-${runId}-${attempt}@example.com`,
        password,
        name: "AI Audit Owner",
        organizationName: `AI Audit Org ${attempt}`,
      }),
    });
  }
  expect(response.status).toBe(201);
  cookie = (response.headers.get("set-cookie") ?? "").split(";")[0];
  const body = (await response.json()) as {
    user: { organizations: Array<{ id: string }> };
  };
  organizationId = body.user.organizations[0].id;
}

beforeAll(async () => {
  await database.$connect();
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = moduleRef.createNestApplication();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  await app.listen(0, "127.0.0.1");
  const address = app.getHttpServer().address();
  if (!address || typeof address === "string")
    throw new Error("Could not determine test address.");
  baseUrl = `http://127.0.0.1:${address.port}`;
  await register();
});

afterAll(async () => {
  // Resolve users first so cleanup does not depend on deletion ordering.
  const users = await database.user.findMany({
    where: { email: { contains: runId } },
    select: { id: true },
  });
  const userIds = users.map(({ id }) => id);
  await database.auditLog.deleteMany({ where: { organizationId } });
  await database.session.deleteMany({ where: { userId: { in: userIds } } });
  await database.organizationMember.deleteMany({ where: { organizationId } });
  await database.rolePermission.deleteMany({
    where: { role: { organizationId } },
  });
  await database.role.deleteMany({ where: { organizationId } });
  await database.user.deleteMany({ where: { id: { in: userIds } } });
  await database.organization.deleteMany({ where: { id: organizationId } });
  await app.close();
  await database.$disconnect();
});

it("approval appends an event and never rewrites the creation record", async () => {
  const created = await call("/business/assistant/proposals", "POST", {
    kind: "create_sale",
    rationale: "Integrity check",
    payload: "Draft a sale for 3 units",
  });
  expect(created.status).toBe(201);
  const proposal = (await created.json()) as { id: string };

  const original = await database.auditLog.findUniqueOrThrow({
    where: { id: proposal.id },
    select: { metadata: true, createdAt: true, actorId: true },
  });

  const approved = await call(
    `/business/assistant/proposals/${proposal.id}/approve`,
    "POST",
  );
  expect(approved.status).toBe(201);
  expect((await approved.json()) as { executed: boolean }).toMatchObject({
    status: "APPROVED",
    executed: false,
  });

  // The creation event is byte-for-byte unchanged (append-only audit history).
  const afterApproval = await database.auditLog.findUniqueOrThrow({
    where: { id: proposal.id },
    select: { metadata: true, createdAt: true, actorId: true },
  });
  expect(afterApproval).toEqual(original);
  expect((afterApproval.metadata as { status?: string }).status).toBe(
    "PENDING_APPROVAL",
  );

  // The decision exists as its own authoritative, attributed event.
  const approvalEvents = await database.auditLog.findMany({
    where: {
      organizationId,
      action: "ai.proposal_approved",
      entityType: "ai_proposal",
      entityId: proposal.id,
    },
    select: { actorId: true, metadata: true },
  });
  expect(approvalEvents).toHaveLength(1);
  expect(approvalEvents[0].actorId).toBeTruthy();
  expect((approvalEvents[0].metadata as { status?: string }).status).toBe(
    "APPROVED",
  );

  // Read model derives the current status from the event stream.
  const listed = await call("/business/assistant/proposals");
  expect(listed.status).toBe(200);
  const proposals = (await listed.json()) as Array<{
    id: string;
    metadata: { status: string };
  }>;
  const current = proposals.find(({ id }) => id === proposal.id);
  expect(current?.metadata.status).toBe("APPROVED");

  // Duplicate approval is rejected and does not add a second event.
  const duplicate = await call(
    `/business/assistant/proposals/${proposal.id}/approve`,
    "POST",
  );
  expect(duplicate.status).toBe(400);
  const afterDuplicate = await database.auditLog.count({
    where: {
      organizationId,
      action: "ai.proposal_approved",
      entityId: proposal.id,
    },
  });
  expect(afterDuplicate).toBe(1);

  // Approval never executes a financial document.
  const sales = await call("/business/sales?limit=10");
  expect(sales.status).toBe(200);
  expect((await sales.json()) as { items: unknown[] }).toMatchObject({
    items: [],
  });
});
