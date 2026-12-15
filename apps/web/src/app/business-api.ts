import { getApiBaseUrl } from "./api-base";

export type Page<T> = { items: T[]; hasMore: boolean; nextCursor: string | null };

class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function api<T>(
  path: string,
  organizationId: string,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(`${getApiBaseUrl()}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      "X-Organization-Id": organizationId,
      ...init?.headers,
    },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const message = Array.isArray(body?.message)
      ? body.message.join(" ")
      : body?.message;
    throw new ApiError(
      message || `Request failed (${response.status}).`,
      response.status,
    );
  }
  return response.json() as Promise<T>;
}

export async function list<T>(path: string, organizationId: string): Promise<T[]> {
  const result = await api<Page<T> | T[]>(path, organizationId);
  return Array.isArray(result) ? result : (result.items ?? []);
}
