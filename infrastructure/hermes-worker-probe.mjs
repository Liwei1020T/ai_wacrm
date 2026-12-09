import assert from 'node:assert/strict';

const endpoint = 'http://hermes:8642';
const key = process.env.API_SERVER_KEY;
assert.ok(key && key.length >= 32, 'Set a dedicated local Hermes API key');

const deadline = Date.now() + 30_000;
while (true) {
  try {
    const health = await fetch(endpoint + '/health', { signal: AbortSignal.timeout(2_000) });
    if (health.ok) break;
  } catch (error) {
    if (Date.now() >= deadline) throw error;
  }
  assert.ok(Date.now() < deadline, 'Hermes health endpoint did not become ready');
  await new Promise((resolve) => setTimeout(resolve, 1_000));
}

const rejected = await fetch(endpoint + '/v1/capabilities');
assert.equal(rejected.status, 401);
const headers = { Authorization: 'Bearer ' + key };
const capabilities = await fetch(endpoint + '/v1/capabilities', { headers });
assert.ok(capabilities.ok, 'Capabilities request failed');
const capabilitiesBody = await capabilities.json();
assert.equal(capabilitiesBody.platform, 'hermes-agent');

const response = await fetch(endpoint + '/v1/toolsets', { headers });
assert.ok(response.ok, 'Toolsets request failed');
const toolsets = (await response.json()).data;
assert.ok(Array.isArray(toolsets) && toolsets.length > 0, 'Tool list is missing');
assert.deepEqual(toolsets.filter((toolset) => toolset.enabled), []);
console.log('Hermes health, API authentication, capabilities and empty tool allowlist passed.');
