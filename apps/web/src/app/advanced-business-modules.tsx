"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { api } from "./business-api";

export type AdvancedTab =
  | "analytics"
  | "audit"
  | "branches"
  | "accounting"
  | "team"
  | "assistant";

type ApiPage<T> = {
  items: T[];
  hasMore: boolean;
  nextCursor: string | null;
};

type Analytics = {
  window: { from: string; to: string; days: number };
  facts: {
    sales: {
      invoiceCount: number;
      lineCount: number;
      subtotal: string;
      discount: string;
      tax: string;
      total: string;
    };
    purchases: { invoiceCount: number; total: string };
    grossMarginBeforeCosting: string;
    averageInvoiceValue: string;
    inventory: {
      units: number;
      inventoryValueAtAverageCost: string;
      valuationBasis: string;
      lowStockCount: number;
      lowStock: Array<{ name: string; quantity: number; threshold: number }>;
    };
  };
  trends: { series: Array<{ date: string; total: string; invoices: number }> };
  topProducts: Array<{ productId: string; name: string; quantity: number; revenue: string }>;
  topCustomers: Array<{ customerId: string | null; name: string; invoices: number; revenue: string }>;
  forecast: { generated: boolean; series?: Array<{ date: string; total: string }> };
  limitations: string[];
};

type AuditRecord = {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  createdAt: string;
  actor: { id: string; name: string; email: string } | null;
};

type Branch = { id: string; name: string; createdAt: string };

type TrialBalance = {
  accounts: Array<{
    id: string;
    code: string;
    name: string;
    type: string;
    debit: string;
    credit: string;
    balance: string;
  }>;
  totalDebits: string;
  totalCredits: string;
  balanced: boolean;
};

type JournalEntry = {
  id: string;
  reference: string | null;
  description: string;
  status: string;
  postedAt: string | null;
  createdAt: string;
  lines: Array<{
    id: string;
    debit: string;
    credit: string;
    account: { code: string; name: string; type: string };
  }>;
};

type Member = {
  id: string;
  createdAt: string;
  user: { id: string; name: string; email: string };
  role: { id: string; key: string; name: string };
  branchIds: string[];
  employee: { jobTitle: string | null; department: string | null; status: string } | null;
  isCurrentUser: boolean;
};

type Role = {
  id: string;
  key: string;
  name: string;
  memberCount: number;
  permissions: string[];
};

type Permission = { key: string; description: string };

type Invitation = {
  id: string;
  email: string;
  status: string;
  expiresAt: string;
  expired: boolean;
  role: { id: string; key: string; name: string };
  invitedBy: { id: string; name: string } | null;
};

type Proposal = {
  id: string;
  createdAt: string;
  actor?: { id: string; name: string } | null;
  metadata?: {
    kind?: string;
    rationale?: string;
    payload?: string;
    status?: string;
    approvedBy?: { id: string; name: string } | null;
  } | null;
};

type AssistantAnswer = {
  intent: string;
  readOnly: true;
  observedAt: string;
  window: { from: string; to: string };
  disclaimer: string;
  answer: Record<string, unknown>;
};

type ModuleData = {
  analytics?: Analytics;
  audit?: ApiPage<AuditRecord>;
  branches?: Branch[];
  trialBalance?: TrialBalance;
  journals?: ApiPage<JournalEntry>;
  members?: { items: Member[]; total: number; truncated: boolean };
  roles?: Role[];
  permissions?: Permission[];
  invitations?: Invitation[];
  proposals?: Proposal[];
};

const moduleLabels: Record<AdvancedTab, string> = {
  analytics: "Analytics",
  audit: "Audit History",
  branches: "Branches",
  accounting: "Accounting",
  team: "Team and Permissions",
  assistant: "AI Assistant",
};

async function getPage<T>(path: string, organizationId: string) {
  return api<ApiPage<T>>(path, organizationId);
}

function queryPath(base: string, cursor: string | null) {
  return cursor
    ? `${base}&cursor=${encodeURIComponent(cursor)}`
    : base;
}

function dateLabel(value: string | null | undefined) {
  return value ? new Date(value).toLocaleString() : "—";
}

function EmptyModuleState({ children }: { children: string }) {
  return <p className="advanced-empty">{children}</p>;
}

function ModuleTable({
  children,
  label,
}: {
  children: React.ReactNode;
  label: string;
}) {
  return (
    <div className="advanced-table-wrap" role="region" aria-label={label} tabIndex={0}>
      <table className="advanced-table">{children}</table>
    </div>
  );
}

export function AdvancedBusinessModule({
  module,
  organizationId,
  permissions,
  roleKey,
  currentUserId,
}: {
  module: AdvancedTab;
  organizationId: string;
  permissions: string[];
  roleKey: string;
  currentUserId: string;
}) {
  const [data, setData] = useState<ModuleData>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [createdInvite, setCreatedInvite] = useState<{
    organizationId: string;
    url: string;
  } | null>(null);
  const canManage = permissions.includes("organization.manage");

  const reload = useCallback(() => setReloadKey((key) => key + 1), []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");

    async function load() {
      if (module === "analytics") {
        return { analytics: await api<Analytics>("/business/analytics", organizationId) };
      }
      if (module === "audit") {
        return { audit: await getPage<AuditRecord>("/business/audit?limit=50", organizationId) };
      }
      if (module === "branches") {
        return { branches: await api<Branch[]>("/business/branches", organizationId) };
      }
      if (module === "accounting") {
        const [trialBalance, journals] = await Promise.all([
          api<TrialBalance>("/business/accounting/trial-balance", organizationId),
          getPage<JournalEntry>("/business/journal-entries?limit=50&status=POSTED", organizationId),
        ]);
        return { trialBalance, journals };
      }
      if (module === "assistant") {
        // Read-only assistant surface: only proposals are listed up front.
        return { proposals: await api<Proposal[]>("/business/assistant/proposals", organizationId) };
      }

      const [members, roles, availablePermissions] = await Promise.all([
        api<{ items: Member[]; total: number; truncated: boolean }>(
          "/business/team/members",
          organizationId,
        ),
        api<Role[]>("/business/team/roles", organizationId),
        api<Permission[]>("/business/team/permissions", organizationId),
      ]);
      const invitations = canManage
        ? await api<Invitation[]>("/business/team/invitations", organizationId)
        : [];
      return { members, roles, permissions: availablePermissions, invitations };
    }

    void load()
      .then((result) => {
        if (active) setData(result);
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(cause instanceof Error ? cause.message : "Could not load this module.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [canManage, module, organizationId, reloadKey]);

  async function mutate(
    path: string,
    method: "POST" | "PATCH" | "DELETE",
    body: Record<string, unknown> | undefined,
    successMessage: string,
  ) {
    setError("");
    setNotice("");
    try {
      await api(path, organizationId, {
        method,
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      setNotice(successMessage);
      reload();
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The request failed.");
      return false;
    }
  }

  return (
    <section className="advanced-module" aria-labelledby="advanced-module-title">
      <div className="advanced-heading">
        <div>
          <p className="eyebrow">ORGANIZATION WORKSPACE</p>
          <h3 id="advanced-module-title">{moduleLabels[module]}</h3>
        </div>
        <button className="advanced-button" type="button" onClick={reload} disabled={loading}>
          Refresh
        </button>
      </div>
      {error && <div className="advanced-alert error" role="alert">{error}</div>}
      {notice && <div className="advanced-alert success" role="status">{notice}</div>}
      {loading ? (
        <p className="advanced-state" role="status">Loading {moduleLabels[module].toLowerCase()}…</p>
      ) : module === "analytics" ? (
        <AnalyticsPanel report={data.analytics} />
      ) : module === "audit" ? (
        <AuditPanel
          initialPage={data.audit}
          organizationId={organizationId}
          onError={setError}
        />
      ) : module === "branches" ? (
        <BranchesPanel
          branches={data.branches ?? []}
          canManage={canManage}
          mutate={mutate}
        />
      ) : module === "accounting" ? (
        <AccountingPanel
          trialBalance={data.trialBalance}
          journals={data.journals}
          organizationId={organizationId}
          onError={setError}
        />
      ) : module === "assistant" ? (
        <AssistantPanel
          proposals={data.proposals ?? []}
          organizationId={organizationId}
          canManage={canManage}
          onNotice={setNotice}
          onError={setError}
          onChanged={reload}
        />
      ) : (
        <TeamPanel
          members={data.members}
          roles={data.roles ?? []}
          availablePermissions={data.permissions ?? []}
          invitations={data.invitations ?? []}
          canManage={canManage}
          organizationId={organizationId}
          inviteUrl={
            module === "team" && createdInvite?.organizationId === organizationId
              ? createdInvite.url
              : ""
          }
          permissions={permissions}
          roleKey={roleKey}
          currentUserId={currentUserId}
          mutate={mutate}
          onCreated={(url) => {
            setCreatedInvite({ organizationId, url });
            setNotice("Invitation created. Copy the one-time link and deliver it to the invited person.");
            reload();
          }}
          onError={setError}
        />
      )}
    </section>
  );
}

function AnalyticsPanel({ report }: { report?: Analytics }) {
  if (!report) return <EmptyModuleState>No analytics data is available.</EmptyModuleState>;
  const inventory = report.facts.inventory;
  const metrics: Array<[string, string]> = [
    ["Sales invoiced", report.facts.sales.total],
    ["Sales invoices", String(report.facts.sales.invoiceCount)],
    ["Purchases received", report.facts.purchases.total],
    ["Purchase invoices", String(report.facts.purchases.invoiceCount)],
    ["Average invoice", report.facts.averageInvoiceValue],
    ["Inventory units", String(inventory.units)],
    ["Inventory at moving average cost", inventory.inventoryValueAtAverageCost],
    ["Low-stock products", String(inventory.lowStockCount)],
  ];

  return (
    <div className="advanced-stack">
      <p className="advanced-copy">
        Persisted organization data from {new Date(report.window.from).toLocaleDateString()} through{" "}
        {new Date(report.window.to).toLocaleDateString()} ({report.window.days} days).
      </p>
      <div className="advanced-metrics">
        {metrics.map(([label, value]) => (
          <article className="advanced-metric" key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </article>
        ))}
      </div>
      <p className="advanced-note">
        Gross margin before costing: {report.facts.grossMarginBeforeCosting}. This compares
        invoiced sales with received purchases in the same window and is not a profit-and-loss
        statement.
      </p>
      <h4>Sales trend</h4>
      {report.trends.series.length === 0 ? (
        <EmptyModuleState>No sales were recorded in this period.</EmptyModuleState>
      ) : (
        <ModuleTable label="Persisted sales trend">
          <thead><tr><th>Date</th><th>Invoices</th><th>Sales total</th></tr></thead>
          <tbody>
            {report.trends.series.map((point) => (
              <tr key={point.date}>
                <td>{point.date}</td><td>{point.invoices}</td><td>{point.total}</td>
              </tr>
            ))}
          </tbody>
        </ModuleTable>
      )}
      <div className="advanced-two-column">
        <section>
          <h4>Top products</h4>
          {report.topProducts.length === 0 ? (
            <EmptyModuleState>No product sales in this period.</EmptyModuleState>
          ) : (
            <ModuleTable label="Top products by recorded sales">
              <thead><tr><th>Product</th><th>Quantity</th><th>Revenue</th></tr></thead>
              <tbody>{report.topProducts.map((item) => (
                <tr key={item.productId}>
                  <td>{item.name}</td><td>{item.quantity}</td><td>{item.revenue}</td>
                </tr>
              ))}</tbody>
            </ModuleTable>
          )}
        </section>
        <section>
          <h4>Top customers</h4>
          {report.topCustomers.length === 0 ? (
            <EmptyModuleState>No customer sales in this period.</EmptyModuleState>
          ) : (
            <ModuleTable label="Top customers by recorded sales">
              <thead><tr><th>Customer</th><th>Invoices</th><th>Revenue</th></tr></thead>
              <tbody>{report.topCustomers.map((item) => (
                <tr key={item.customerId ?? item.name}>
                  <td>{item.name}</td><td>{item.invoices}</td><td>{item.revenue}</td>
                </tr>
              ))}</tbody>
            </ModuleTable>
          )}
        </section>
      </div>
      {report.forecast.generated && (
        <>
          <h4>Forecast (prediction only)</h4>
          <ModuleTable label="Predicted sales, separate from recorded facts">
            <thead><tr><th>Date</th><th>Predicted sales</th></tr></thead>
            <tbody>{(report.forecast.series ?? []).map((point) => (
              <tr key={point.date}><td>{point.date}</td><td>{point.total}</td></tr>
            ))}</tbody>
          </ModuleTable>
        </>
      )}
      <h4>Metric limitations</h4>
      <ul className="advanced-list">
        {report.limitations.map((limitation) => <li key={limitation}>{limitation}</li>)}
      </ul>
    </div>
  );
}

function AuditPanel({
  initialPage,
  organizationId,
  onError,
}: {
  initialPage?: ApiPage<AuditRecord>;
  organizationId: string;
  onError: (message: string) => void;
}) {
  const [page, setPage] = useState(initialPage);
  const [action, setAction] = useState("");
  const [entityType, setEntityType] = useState("");
  const [filter, setFilter] = useState({ action: "", entityType: "" });
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => setPage(initialPage), [initialPage]);

  async function applyFilter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const params = new URLSearchParams({ limit: "50" });
    if (action.trim()) params.set("action", action.trim());
    if (entityType.trim()) params.set("entityType", entityType.trim());
    try {
      setPage(await getPage<AuditRecord>(`/business/audit?${params}`, organizationId));
      setFilter({ action: action.trim(), entityType: entityType.trim() });
      onError("");
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "Could not filter audit history.");
    }
  }

  async function loadMore() {
    if (!page?.nextCursor || loadingMore) return;
    setLoadingMore(true);
    const params = new URLSearchParams({ limit: "50" });
    if (filter.action) params.set("action", filter.action);
    if (filter.entityType) params.set("entityType", filter.entityType);
    try {
      const next = await getPage<AuditRecord>(
        queryPath(`/business/audit?${params}`, page.nextCursor),
        organizationId,
      );
      setPage((current) => current && ({
        ...next,
        items: [...current.items, ...next.items],
      }));
      onError("");
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "Could not load more audit history.");
    } finally {
      setLoadingMore(false);
    }
  }

  if (!page) return <EmptyModuleState>No audit history is available.</EmptyModuleState>;
  return (
    <div className="advanced-stack">
      <form className="advanced-toolbar" onSubmit={applyFilter}>
        <label>Action
          <input value={action} onChange={(event) => setAction(event.target.value)} maxLength={100} />
        </label>
        <label>Entity type
          <input value={entityType} onChange={(event) => setEntityType(event.target.value)} maxLength={100} />
        </label>
        <button className="advanced-button" type="submit">Apply filters</button>
      </form>
      {page.items.length === 0 ? (
        <EmptyModuleState>No matching audit events were recorded.</EmptyModuleState>
      ) : (
        <ModuleTable label="Organization audit history">
          <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Entity</th><th>Record</th></tr></thead>
          <tbody>{page.items.map((entry) => (
            <tr key={entry.id}>
              <td>{dateLabel(entry.createdAt)}</td>
              <td>{entry.actor ? `${entry.actor.name} · ${entry.actor.email}` : "System"}</td>
              <td>{entry.action}</td>
              <td>{entry.entityType}</td>
              <td>{entry.entityId ?? "—"}</td>
            </tr>
          ))}</tbody>
        </ModuleTable>
      )}
      {page.hasMore && (
        <button className="advanced-button" type="button" onClick={loadMore} disabled={loadingMore}>
          {loadingMore ? "Loading…" : "Load more history"}
        </button>
      )}
    </div>
  );
}

function BranchesPanel({
  branches,
  canManage,
  mutate,
}: {
  branches: Branch[];
  canManage: boolean;
  mutate: (
    path: string,
    method: "POST" | "PATCH" | "DELETE",
    body: Record<string, unknown> | undefined,
    message: string,
  ) => Promise<boolean>;
}) {
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");

  async function createBranch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await mutate("/business/branches", "POST", { name }, "Branch created.")) {
      setName("");
    }
  }

  async function renameBranch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    if (await mutate(`/business/branches/${encodeURIComponent(editing)}`, "PATCH", { name: editingName }, "Branch updated.")) {
      setEditing(null);
      setEditingName("");
    }
  }

  return (
    <div className="advanced-stack">
      <p className="advanced-note">
        Branches are organization directory entries. Business records, inventory valuation, and
        accounting remain organization-scoped; this screen does not assign them to branches.
      </p>
      {canManage && (
        <form className="advanced-form" onSubmit={createBranch}>
          <h4>Create branch</h4>
          <label htmlFor="branch-name">Branch name</label>
          <input id="branch-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} required />
          <button className="advanced-button primary" type="submit">Create branch</button>
        </form>
      )}
      {editing && canManage && (
        <form className="advanced-form" onSubmit={renameBranch}>
          <h4>Rename branch</h4>
          <label htmlFor="branch-edit-name">Branch name</label>
          <input id="branch-edit-name" value={editingName} onChange={(event) => setEditingName(event.target.value)} maxLength={120} required />
          <div className="advanced-actions">
            <button className="advanced-button primary" type="submit">Save branch</button>
            <button className="advanced-button" type="button" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </form>
      )}
      {branches.length === 0 ? (
        <EmptyModuleState>No branches have been created for this organization.</EmptyModuleState>
      ) : (
        <ModuleTable label="Organization branches">
          <thead><tr><th>Branch</th><th>Created</th>{canManage && <th>Actions</th>}</tr></thead>
          <tbody>{branches.map((branch) => (
            <tr key={branch.id}>
              <td>{branch.name}</td><td>{dateLabel(branch.createdAt)}</td>
              {canManage && <td>
                <button className="advanced-button" type="button" onClick={() => {
                  setEditing(branch.id);
                  setEditingName(branch.name);
                }}>Rename</button>
              </td>}
            </tr>
          ))}</tbody>
        </ModuleTable>
      )}
    </div>
  );
}

function AccountingPanel({
  trialBalance,
  journals,
  organizationId,
  onError,
}: {
  trialBalance?: TrialBalance;
  journals?: ApiPage<JournalEntry>;
  organizationId: string;
  onError: (message: string) => void;
}) {
  const [journalPage, setJournalPage] = useState(journals);
  const [loadingMore, setLoadingMore] = useState(false);
  useEffect(() => setJournalPage(journals), [journals]);

  async function loadMore() {
    if (!journalPage?.nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const next = await getPage<JournalEntry>(
        queryPath("/business/journal-entries?limit=50&status=POSTED", journalPage.nextCursor),
        organizationId,
      );
      setJournalPage((current) => current && ({
        ...next,
        items: [...current.items, ...next.items],
      }));
      onError("");
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "Could not load more journal entries.");
    } finally {
      setLoadingMore(false);
    }
  }

  if (!trialBalance || !journalPage) return <EmptyModuleState>No accounting data is available.</EmptyModuleState>;
  return (
    <div className="advanced-stack">
      <p className="advanced-note">Read-only view of posted journal activity and accrual-basis trial balance.</p>
      <div className={trialBalance.balanced ? "advanced-status good" : "advanced-status bad"} role="status">
        Trial balance {trialBalance.balanced ? "balances" : "is out of balance"} · Debits {trialBalance.totalDebits} · Credits {trialBalance.totalCredits}
      </div>
      <h4>Account balances and trial balance</h4>
      {trialBalance.accounts.length === 0 ? (
        <EmptyModuleState>No chart-of-accounts balances are available yet.</EmptyModuleState>
      ) : (
        <ModuleTable label="Trial balance accounts">
          <thead><tr><th>Code</th><th>Account</th><th>Type</th><th>Debits</th><th>Credits</th><th>Balance</th></tr></thead>
          <tbody>{trialBalance.accounts.map((account) => (
            <tr key={account.id}>
              <td>{account.code}</td><td>{account.name}</td><td>{account.type}</td>
              <td>{account.debit}</td><td>{account.credit}</td><td>{account.balance}</td>
            </tr>
          ))}</tbody>
        </ModuleTable>
      )}
      <h4>Posted journal entries</h4>
      {journalPage.items.length === 0 ? (
        <EmptyModuleState>No posted journal entries are available yet.</EmptyModuleState>
      ) : (
        <div className="advanced-stack">
          {journalPage.items.map((entry) => (
            <details className="advanced-entry" key={entry.id}>
              <summary>
                <span>{entry.description}</span>
                <span>{entry.reference ?? "No reference"} · {dateLabel(entry.postedAt ?? entry.createdAt)}</span>
              </summary>
              <ModuleTable label={`Journal lines for ${entry.description}`}>
                <thead><tr><th>Account</th><th>Type</th><th>Debit</th><th>Credit</th></tr></thead>
                <tbody>{entry.lines.map((line) => (
                  <tr key={line.id}>
                    <td>{line.account.code} · {line.account.name}</td>
                    <td>{line.account.type}</td><td>{line.debit}</td><td>{line.credit}</td>
                  </tr>
                ))}</tbody>
              </ModuleTable>
            </details>
          ))}
        </div>
      )}
      {journalPage.hasMore && (
        <button className="advanced-button" type="button" onClick={loadMore} disabled={loadingMore}>
          {loadingMore ? "Loading…" : "Load more entries"}
        </button>
      )}
    </div>
  );
}

/**
 * Read-only assistant surface plus draft proposals.
 *
 * Answers come only from the API's allowlisted, organization-scoped intents;
 * the panel never computes business numbers itself. Proposals are drafts: the
 * UI can create and approve them, but approval writes an audit record only and
 * never posts a sale, payment or stock movement (OPS-08 stays with the normal
 * authorized endpoints).
 */
const ASSISTANT_INTENTS: Array<[string, string]> = [
  ["sales_summary", "Sales summary"],
  ["low_stock", "Low stock"],
  ["top_products", "Top products"],
  ["outstanding_receivables", "Outstanding receivables"],
  ["inventory_value", "Inventory value"],
];

const PROPOSAL_KINDS: Array<[string, string]> = [
  ["create_sale", "Create sale"],
  ["record_payment", "Record payment"],
  ["adjust_stock", "Adjust stock"],
];

function AssistantPanel({
  proposals,
  organizationId,
  canManage,
  onNotice,
  onError,
  onChanged,
}: {
  proposals: Proposal[];
  organizationId: string;
  canManage: boolean;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
  onChanged: () => void;
}) {
  const [answer, setAnswer] = useState<AssistantAnswer | null>(null);
  const [asking, setAsking] = useState(false);
  const [busyId, setBusyId] = useState("");

  async function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const intent = String(new FormData(event.currentTarget).get("intent") ?? "");
    if (!intent) return;
    setAsking(true);
    setAnswer(null);
    onError("");
    try {
      setAnswer(
        await api<AssistantAnswer>("/business/assistant/ask", organizationId, {
          method: "POST",
          body: JSON.stringify({ intent }),
        }),
      );
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "The assistant could not answer.");
    } finally {
      setAsking(false);
    }
  }

  async function createProposal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const kind = String(values.get("kind") ?? "");
    const rationale = String(values.get("rationale") ?? "").trim();
    const payload = String(values.get("payload") ?? "").trim();
    if (!kind || !payload) {
      onError("Choose a proposal kind and describe the proposed action.");
      return;
    }
    try {
      await api("/business/assistant/proposals", organizationId, {
        method: "POST",
        body: JSON.stringify({ kind, rationale, payload }),
      });
      form.reset();
      onNotice("Draft proposal recorded. Approving it records an audit decision only.");
      onChanged();
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "The proposal could not be created.");
    }
  }

  async function approve(proposal: Proposal) {
    if (busyId) return;
    setBusyId(proposal.id);
    onError("");
    try {
      const result = await api<{ id: string; status: string }>(
        `/business/assistant/proposals/${proposal.id}/approve`,
        organizationId,
        { method: "POST" },
      );
      onNotice(
        result.status === "APPROVED"
          ? "Proposal approved. Record the change with the normal module form."
          : `Proposal status: ${result.status}.`,
      );
      onChanged();
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "The proposal could not be approved.");
    } finally {
      setBusyId("");
    }
  }

  return (
    <div className="advanced-stack">
      <section className="advanced-card" aria-labelledby="assistant-ask-title">
        <h3 id="assistant-ask-title">Ask the assistant (read-only)</h3>
        <p className="advanced-muted">
          Answers are computed from this organization&apos;s stored records. The
          assistant cannot read other organizations and never performs writes.
        </p>
        <form className="advanced-inline-form" onSubmit={ask}>
          <label>
            Question
            <select name="intent" defaultValue="sales_summary" required>
              {ASSISTANT_INTENTS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <button className="advanced-button" type="submit" disabled={asking}>
            {asking ? "Computing…" : "Ask"}
          </button>
        </form>
        {answer && (
          <div className="advanced-answer" role="status">
            <p className="advanced-muted">
              Computed {dateLabel(answer.observedAt)} · read-only · scope organization
            </p>
            <dl className="advanced-facts">
              {Object.entries(answer.answer).map(([key, value]) => (
                <div key={key}>
                  <dt>{key.replace(/_/g, " ")}</dt>
                  <dd>
                    {typeof value === "object" && value !== null
                      ? JSON.stringify(value)
                      : String(value)}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="advanced-muted">{answer.disclaimer}</p>
          </div>
        )}
      </section>

      {canManage && (
        <section className="advanced-card" aria-labelledby="assistant-proposal-title">
          <h4 id="assistant-proposal-title">Draft a proposal</h4>
          <p className="advanced-muted">
            Proposals are drafts. Approval records the decision and never posts a
            sale, payment or stock movement.
          </p>
          <form className="advanced-form" onSubmit={createProposal}>
            <label>
              Proposal kind
              <select name="kind" defaultValue="create_sale" required>
                {PROPOSAL_KINDS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Rationale
              <input name="rationale" maxLength={240} placeholder="Why this is suggested" />
            </label>
            <label>
              Proposed action
              <textarea name="payload" rows={3} maxLength={2000} required />
            </label>
            <button className="advanced-button" type="submit">
              Record draft proposal
            </button>
          </form>
        </section>
      )}

      <section className="advanced-card" aria-labelledby="assistant-proposals-title">
        <h4 id="assistant-proposals-title">Proposals</h4>
        {proposals.length === 0 ? (
          <EmptyModuleState>No proposals have been recorded yet.</EmptyModuleState>
        ) : (
          <ModuleTable label="Assistant proposals">
            <thead>
              <tr>
                <th scope="col">Kind</th>
                <th scope="col">Status</th>
                <th scope="col">Rationale</th>
                <th scope="col">Created</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {proposals.map((proposal) => {
                const status = proposal.metadata?.status ?? "UNKNOWN";
                return (
                  <tr key={proposal.id}>
                    <td>{proposal.metadata?.kind ?? "unknown"}</td>
                    <td>
                      <span className="advanced-status">{status}</span>
                    </td>
                    <td>{proposal.metadata?.rationale || "—"}</td>
                    <td>{dateLabel(proposal.createdAt)}</td>
                    <td>
                      {status === "PENDING_APPROVAL" && canManage ? (
                        <button
                          className="advanced-button"
                          type="button"
                          onClick={() => approve(proposal)}
                          disabled={busyId === proposal.id}
                        >
                          {busyId === proposal.id ? "Approving…" : "Approve"}
                        </button>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </ModuleTable>
        )}
      </section>
    </div>
  );
}

function TeamPanel({
  members,
  roles,
  availablePermissions,
  invitations,
  canManage,
  organizationId,
  inviteUrl,
  permissions,
  roleKey,
  currentUserId,
  mutate,
  onCreated,
  onError,
}: {
  members?: { items: Member[]; total: number; truncated: boolean };
  roles: Role[];
  availablePermissions: Permission[];
  invitations: Invitation[];
  canManage: boolean;
  organizationId: string;
  inviteUrl: string;
  permissions: string[];
  roleKey: string;
  currentUserId: string;
  mutate: (
    path: string,
    method: "POST" | "PATCH" | "DELETE",
    body: Record<string, unknown> | undefined,
    message: string,
  ) => Promise<boolean>;
  onCreated: (inviteUrl: string) => void;
  onError: (message: string) => void;
}) {
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRoleId, setInviteRoleId] = useState("");
  const [newRoleName, setNewRoleName] = useState("");
  const [newRoleKey, setNewRoleKey] = useState("");
  const [newRolePermissions, setNewRolePermissions] = useState<string[]>([]);
  const [editingRole, setEditingRole] = useState<Role | null>(null);
  const [editingRoleName, setEditingRoleName] = useState("");
  const [editingRolePermissions, setEditingRolePermissions] = useState<string[]>([]);
  const [loadingInvite, setLoadingInvite] = useState(false);
  const manageableRoles = roles.filter((role) =>
    role.key === "owner"
      ? roleKey === "owner"
      : role.permissions.every((permission) => permissions.includes(permission)),
  );
  const assignablePermissions = availablePermissions.filter((permission) =>
    permissions.includes(permission.key),
  );

  async function createInvitation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!inviteRoleId) return;
    setLoadingInvite(true);
    onError("");
    try {
      const result = await api<{ token: string }>(
        "/business/team/invitations",
        organizationId,
        { method: "POST", body: JSON.stringify({ email: inviteEmail, roleId: inviteRoleId }) },
      );
      const url = new URL("/invitations/accept", window.location.origin);
      url.searchParams.set("token", result.token);
      setInviteEmail("");
      setInviteRoleId("");
      onCreated(url.toString());
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "Could not create the invitation.");
    } finally {
      setLoadingInvite(false);
    }
  }

  async function createRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newRolePermissions.length) return;
    const created = await mutate(
      "/business/team/roles",
      "POST",
      { name: newRoleName, key: newRoleKey, permissions: newRolePermissions },
      "Role created.",
    );
    if (created) {
      setNewRoleName("");
      setNewRoleKey("");
      setNewRolePermissions([]);
    }
  }

  async function updateRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingRole) return;
    const updated = await mutate(
      `/business/team/roles/${encodeURIComponent(editingRole.id)}`,
      "PATCH",
      { name: editingRoleName, permissions: editingRolePermissions },
      "Role permissions updated.",
    );
    if (updated) setEditingRole(null);
  }

  if (!members) return <EmptyModuleState>Organization membership data is unavailable.</EmptyModuleState>;
  return (
    <div className="advanced-stack">
      <p className="advanced-note">
        {members.total} members. Role assignments are organization-scoped; only roles and
        permissions allowed by your own role can be granted.
      </p>
      {members.truncated && <p className="advanced-note">Only the first 100 members are shown.</p>}
      {members.items.length === 0 ? (
        <EmptyModuleState>No organization members are available.</EmptyModuleState>
      ) : (
        <ModuleTable label="Organization members and roles">
          <thead><tr><th>Member</th><th>Email</th><th>Role</th><th>Employee status</th>{canManage && <th>Manage role</th>}</tr></thead>
          <tbody>{members.items.map((member) => (
            <tr key={member.id}>
              <td>{member.user.name}{member.isCurrentUser ? " (you)" : ""}</td>
              <td>{member.user.email}</td>
              <td>{member.role.name}</td>
              <td>{member.employee?.status ?? "—"}</td>
              {canManage && <td>
                <label className="advanced-visually-hidden" htmlFor={`role-${member.id}`}>Role for {member.user.name}</label>
                <select
                  id={`role-${member.id}`}
                  value={member.role.id}
                  disabled={member.user.id === currentUserId || manageableRoles.length === 0}
                  onChange={(event) => void mutate(
                    `/business/team/members/${encodeURIComponent(member.id)}/role`,
                    "PATCH",
                    { roleId: event.target.value },
                    "Member role updated.",
                  )}
                >
                  {manageableRoles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
                </select>
              </td>}
            </tr>
          ))}</tbody>
        </ModuleTable>
      )}
      {canManage && (
        <>
          <h4>Pending and completed invitations</h4>
          {invitations.length === 0 ? (
            <EmptyModuleState>No invitations have been issued.</EmptyModuleState>
          ) : (
            <ModuleTable label="Organization invitations">
              <thead><tr><th>Email</th><th>Role</th><th>Status</th><th>Expires</th><th>Action</th></tr></thead>
              <tbody>{invitations.map((invitation) => (
                <tr key={invitation.id}>
                  <td>{invitation.email}</td><td>{invitation.role.name}</td>
                  <td>{invitation.expired ? "EXPIRED" : invitation.status}</td>
                  <td>{dateLabel(invitation.expiresAt)}</td>
                  <td>{invitation.status === "PENDING" && !invitation.expired
                    ? <button className="advanced-button" type="button" onClick={() => void mutate(
                      `/business/team/invitations/${encodeURIComponent(invitation.id)}`,
                      "DELETE",
                      undefined,
                      "Invitation revoked.",
                    )}>Revoke</button>
                    : "—"}</td>
                </tr>
              ))}</tbody>
            </ModuleTable>
          )}
          {inviteUrl && (
            <div className="advanced-invite-link" role="status">
              <p>This one-time invitation link is shown only after creation. Deliver it securely to the invited email address.</p>
              <label htmlFor="invitation-link">Invitation link</label>
              <input id="invitation-link" readOnly value={inviteUrl} onFocus={(event) => event.currentTarget.select()} />
            </div>
          )}
          <form className="advanced-form" onSubmit={createInvitation}>
            <h4>Invite a team member</h4>
            <label htmlFor="invite-email">Work email</label>
            <input id="invite-email" type="email" autoComplete="email" maxLength={320} required value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} />
            <label htmlFor="invite-role">Role</label>
            <select id="invite-role" required value={inviteRoleId} onChange={(event) => setInviteRoleId(event.target.value)}>
              <option value="" disabled>Select a permitted role</option>
              {manageableRoles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
            </select>
            <button className="advanced-button primary" type="submit" disabled={loadingInvite || manageableRoles.length === 0}>
              {loadingInvite ? "Creating…" : "Create invitation"}
            </button>
          </form>
          <details className="advanced-entry">
            <summary>Create a role</summary>
            <form className="advanced-form" onSubmit={createRole}>
              <label htmlFor="new-role-name">Role name</label>
              <input id="new-role-name" required maxLength={80} value={newRoleName} onChange={(event) => setNewRoleName(event.target.value)} />
              <label htmlFor="new-role-key">Role key</label>
              <input id="new-role-key" required maxLength={80} pattern="[a-z][a-z0-9_-]*" value={newRoleKey} onChange={(event) => setNewRoleKey(event.target.value)} />
              <fieldset className="advanced-permissions">
                <legend>Permissions you can grant</legend>
                {assignablePermissions.map((permission) => (
                  <label key={permission.key}>
                    <input
                      type="checkbox"
                      checked={newRolePermissions.includes(permission.key)}
                      onChange={(event) => setNewRolePermissions((current) =>
                        event.target.checked
                          ? [...current, permission.key]
                          : current.filter((key) => key !== permission.key),
                      )}
                    />
                    <span><strong>{permission.key}</strong> — {permission.description}</span>
                  </label>
                ))}
                {assignablePermissions.length === 0 && <p>No grantable permissions are available for this role.</p>}
              </fieldset>
              <button className="advanced-button primary" type="submit" disabled={!newRolePermissions.length}>Create role</button>
            </form>
          </details>
          <h4>Roles</h4>
          {editingRole && (
            <form className="advanced-form" onSubmit={updateRole}>
              <h4>Edit {editingRole.name}</h4>
              <label htmlFor="edit-role-name">Role name</label>
              <input
                id="edit-role-name"
                required
                maxLength={80}
                value={editingRoleName}
                onChange={(event) => setEditingRoleName(event.target.value)}
              />
              <fieldset className="advanced-permissions">
                <legend>Permissions you can grant</legend>
                {assignablePermissions.map((permission) => (
                  <label key={permission.key}>
                    <input
                      type="checkbox"
                      checked={editingRolePermissions.includes(permission.key)}
                      onChange={(event) => setEditingRolePermissions((current) =>
                        event.target.checked
                          ? [...current, permission.key]
                          : current.filter((key) => key !== permission.key),
                      )}
                    />
                    <span><strong>{permission.key}</strong> — {permission.description}</span>
                  </label>
                ))}
              </fieldset>
              <div className="advanced-actions">
                <button className="advanced-button primary" type="submit">Save role permissions</button>
                <button className="advanced-button" type="button" onClick={() => setEditingRole(null)}>Cancel</button>
              </div>
            </form>
          )}
          {roles.length === 0 ? (
            <EmptyModuleState>No roles are available.</EmptyModuleState>
          ) : (
            <ModuleTable label="Organization roles and permissions">
              <thead><tr><th>Role</th><th>Members</th><th>Permissions</th>{canManage && <th>Actions</th>}</tr></thead>
              <tbody>{roles.map((role) => (
                <tr key={role.id}>
                  <td>{role.name}</td><td>{role.memberCount}</td><td>{role.permissions.join(", ") || "No permissions"}</td>
                  {canManage && <td>
                    {role.key !== "owner" && manageableRoles.some((item) => item.id === role.id) && (
                      <button className="advanced-button" type="button" onClick={() => {
                        setEditingRole(role);
                        setEditingRoleName(role.name);
                        setEditingRolePermissions(role.permissions.filter((permission) =>
                          assignablePermissions.some((item) => item.key === permission),
                        ));
                      }}>Edit permissions</button>
                    )}
                  </td>}
                </tr>
              ))}</tbody>
            </ModuleTable>
          )}
        </>
      )}
    </div>
  );
}
