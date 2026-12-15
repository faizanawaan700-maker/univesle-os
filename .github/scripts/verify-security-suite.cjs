#!/usr/bin/env node
// CI security suite verification script
// Runs HTTP security assertions against the running NestJS application using Node's built-in fetch.

const API_BASE_URL = process.env.API_BASE_URL || 'http://127.0.0.1:4000';

async function request(path, { method = 'GET', headers = {}, body } = {}) {
  return fetch(`${API_BASE_URL}${path}`, {
    method,
    headers: {
      ...headers,
      ...(body === undefined ? {} : { 'content-type': 'application/json' })
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
}

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (condition) {
    passed++;
    console.log(`  ✓ ${message}`);
  } else {
    failed++;
    console.error(`  ✗ ${message}`);
  }
}



async function runSecurityTests() {
  console.log('=== UBOS Security Suite ===\n');

  const runId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const password = 'security-suite-password-123';
  const origin = process.env.FRONTEND_ORIGIN || 'http://127.0.0.1:3000';

  async function register(label) {
    const res = await request('/auth/register', {
      method: 'POST',
      body: {
        email: `security-${label}-${runId}@example.com`,
        password,
        name: `Security ${label}`,
        organizationName: `Security Org ${label}`
      },
      headers: { origin }
    });
    if (res.status !== 201) {
      throw new Error(`Registration failed: ${res.status}`);
    }
    const setCookie = res.headers.get('set-cookie') || '';
    const cookie = setCookie.split(';')[0];
    const body = await res.json();
    return { cookie, organizationId: body.user.organizations[0].id };
  }

  let ownerA;
  let ownerB;
  try {
    ownerA = await register('a');
    ownerB = await register('b');
  } catch (error) {
    assert(false, `Real tenant setup succeeded: ${error.message}`);
    process.exit(1);
  }

  console.log('1. Cross-organization access');
  try {
    const res = await request('/business/categories', {
      headers: { origin, cookie: ownerA.cookie, 'x-organization-id': ownerB.organizationId }
    });
    assert(res.status === 403, 'Cross-organization access rejected');
  } catch {
    assert(false, 'Cross-organization request failed');
  }

  console.log('2. Existing foreign-tenant object IDOR');
  try {
    const created = await request('/business/products', {
      method: 'POST',
      body: { name: `Foreign tenant product ${runId}`, unitPrice: '1.00', costPrice: '0.50' },
      headers: { origin, cookie: ownerB.cookie, 'x-organization-id': ownerB.organizationId }
    });
    if (created.status !== 201) {
      throw new Error(`Foreign-object fixture creation failed: ${created.status}`);
    }
    const product = await created.json();
    const denied = await request(`/business/products/${product.id}`, {
      headers: { origin, cookie: ownerA.cookie, 'x-organization-id': ownerA.organizationId }
    });
    const ownerRead = await request(`/business/products/${product.id}`, {
      headers: { origin, cookie: ownerB.cookie, 'x-organization-id': ownerB.organizationId }
    });
    const ownerProduct = await ownerRead.json();
    assert(
      denied.status === 404 && ownerRead.status === 200 && ownerProduct.id === product.id,
      'Existing foreign-tenant object is denied to the other tenant and remains readable to its owner'
    );
  } catch {
    assert(false, 'Existing-object IDOR request failed');
  }

  console.log('3. RBAC owner baseline');
  try {
    const res = await request('/business/accounts', {
      method: 'POST',
      body: { code: 'TEST', name: 'Test', type: 'ASSET', normalBalance: 'DEBIT', isActive: true },
      headers: { origin, cookie: ownerA.cookie, 'x-organization-id': ownerA.organizationId }
    });
    assert(res.status === 201, 'Owner RBAC baseline allowed');
  } catch {
    assert(false, 'RBAC request failed');
  }

  console.log('4. Authenticated branch endpoint baseline');
  try {
    const res = await request('/business/branches', {
      headers: { origin, cookie: ownerA.cookie, 'x-organization-id': ownerA.organizationId }
    });
    assert(res.status === 200, 'Member-scoped branch access allowed');
  } catch {
    assert(false, 'Branch request failed');
  }

  console.log('5. Session expiry/revocation');
  try {
    await request('/auth/logout', {
      method: 'POST',
      headers: { origin, cookie: ownerA.cookie }
    });
    const res = await request('/auth/me', {
      headers: { origin, cookie: ownerA.cookie }
    });
    assert(res.status === 401, 'Revoked session rejected');
  } catch {
    assert(false, 'Session revocation request failed');
  }

  console.log('6. Mass assignment');
  try {
    const res = await request('/business/products', {
      method: 'POST',
      body: { name: 'Mass Assignment Test', unitPrice: '1.00', costPrice: '0.50', organizationId: ownerB.organizationId },
      headers: { origin, cookie: ownerB.cookie, 'x-organization-id': ownerB.organizationId }
    });
    assert(res.status === 400, 'Mass-assigned organization field rejected');
  } catch {
    assert(false, 'Mass assignment request failed');
  }

  console.log('7. Invitation authentication');
  try {
    const unauthenticated = await request('/business/team/invitations', {
      method: 'POST',
      body: { email: 'test@example.com', roleId: 'role-1' },
      headers: { origin }
    });
    assert(unauthenticated.status === 401, 'Unauthenticated invitation rejected');
  } catch {
    assert(false, 'Invitation request failed');
  }

  console.log('8. Financial route rejects missing organization scope');
  try {
    const res = await request('/business/payments', {
      method: 'POST',
      body: { amount: '100.00', method: 'cash' },
      headers: { origin, cookie: ownerB.cookie }
    });
    assert(res.status === 403, 'Payment without organization scope rejected');
  } catch {
    assert(false, 'Payment authorization request failed');
  }

  console.log('9. Sensitive error leakage');
  try {
    const res = await request('/business/invalid-endpoint', {
      headers: { origin, cookie: ownerB.cookie, 'x-organization-id': ownerB.organizationId }
    });
    const responseBody = await res.text();
    const normalizedBody = responseBody.toLowerCase();
    const leaked = [
      'postgresql://',
      'postgres://',
      'database_url',
      'password',
      'node_modules',
      'prisma',
      'sqlstate',
      'stack trace'
    ].some((marker) => normalizedBody.includes(marker));
    assert(!leaked, 'No sensitive data leaked in error messages');
  } catch {
    assert(false, 'Sensitive error request failed');
  }

  console.log(`\n=== Results: ${passed} passed, ${failed} failed ===`);
  process.exit(failed > 0 ? 1 : 0);
}

runSecurityTests().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});