import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startDeviceFlow, DeviceFlowSession } from '../../dist/auth.js'

const realFetch = globalThis.fetch

function mockFetch(handler) {
  const calls = []
  globalThis.fetch = async (url, init) => {
    const body = init && typeof init.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ url: String(url), body })
    return handler(String(url), body)
  }
  return calls
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

test.afterEach(() => { globalThis.fetch = realFetch })

test('device flow start returns the user code and verification URL', async () => {
  const calls = mockFetch(() => jsonResponse({
    device_code: 'device-123',
    user_code: 'ABCD-1234',
    verification_uri: 'https://github.com/login/device',
    expires_in: 900,
    interval: 5,
  }))
  const session = await startDeviceFlow({ clientId: 'Iv1.test', host: 'github.com', scopes: ['repo'] })
  assert.equal(session.start.userCode, 'ABCD-1234')
  assert.equal(session.start.verificationUri, 'https://github.com/login/device')
  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /\/login\/device\/code$/)
  assert.equal(calls[0].body.client_id, 'Iv1.test')
  assert.equal(calls[0].body.scope, 'repo')
})

test('polling sends the device code, not the user code', async () => {
  const calls = mockFetch(() => jsonResponse({ error: 'authorization_pending' }))
  const session = new DeviceFlowSession('Iv1.test', 'github.com', ['repo'], {
    userCode: 'ABCD-1234',
    verificationUri: 'https://github.com/login/device',
    expiresIn: 900,
    interval: 5,
  }, 'device-123')
  const result = await session.poll()
  assert.deepEqual(result, { status: 'pending' })
  assert.equal(calls[0].body.device_code, 'device-123')
  assert.equal(calls[0].body.grant_type, 'urn:ietf:params:oauth:grant-type:device_code')
})

test('slow_down widens the polling interval', async () => {
  mockFetch(() => jsonResponse({ error: 'slow_down' }))
  const session = new DeviceFlowSession('Iv1.test', 'github.com', ['repo'], {
    userCode: 'ABCD-1234', verificationUri: 'x', expiresIn: 900, interval: 5,
  }, 'device-123')
  assert.equal(session.intervalMs, 5000)
  assert.deepEqual(await session.poll(), { status: 'slow_down' })
  assert.equal(session.intervalMs, 10000)
})

test('a successful poll returns the token and scopes', async () => {
  mockFetch(() => jsonResponse({ access_token: 'gho_token', scope: 'repo, workflow', token_type: 'bearer' }))
  const session = new DeviceFlowSession('Iv1.test', 'github.com', ['repo'], {
    userCode: 'ABCD-1234', verificationUri: 'x', expiresIn: 900, interval: 5,
  }, 'device-123')
  const result = await session.poll()
  assert.equal(result.status, 'success')
  assert.equal(result.token, 'gho_token')
  assert.deepEqual(result.scopes, ['repo', 'workflow'])
})

test('terminal errors are reported distinctly', async () => {
  for (const [error, expected] of [['expired_token', 'expired'], ['access_denied', 'denied']]) {
    mockFetch(() => jsonResponse({ error }))
    const session = new DeviceFlowSession('Iv1.test', 'github.com', ['repo'], {
      userCode: 'A', verificationUri: 'x', expiresIn: 900, interval: 5,
    }, 'device-123')
    assert.equal((await session.poll()).status, expected)
  }
})

test('an unknown OAuth error surfaces its description', async () => {
  mockFetch(() => jsonResponse({ error: 'invalid_client', error_description: 'bad client id' }))
  const session = new DeviceFlowSession('Iv1.test', 'github.com', ['repo'], {
    userCode: 'A', verificationUri: 'x', expiresIn: 900, interval: 5,
  }, 'device-123')
  assert.deepEqual(await session.poll(), { status: 'error', message: 'bad client id' })
})

test('starting without a client id fails with guidance', async () => {
  await assert.rejects(
    () => startDeviceFlow({ clientId: '  ', host: 'github.com', scopes: ['repo'] }),
    /oauthClientId/,
  )
})

test('a rejected start reports the HTTP failure', async () => {
  mockFetch(() => jsonResponse({ error: 'unauthorized' }, 401))
  await assert.rejects(
    () => startDeviceFlow({ clientId: 'Iv1.test', host: 'github.com', scopes: ['repo'] }),
    /could not start the GitHub device flow/,
  )
})
