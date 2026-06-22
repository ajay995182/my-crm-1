#!/usr/bin/env node
/**
 * Partner API Test Script
 * 
 * Tests all /api/partner/* endpoints against your real V-CRM deployment.
 * 
 * SETUP:
 *   1. Copy this file to your project root: test-partner-api.mjs
 *   2. Fill in the CONFIG section below
 *   3. Run: node test-partner-api.mjs
 * 
 * You need Node 18+ (uses built-in fetch + crypto).
 */

import crypto from 'crypto'

// ============================================================
// CONFIG — fill these in before running
// ============================================================
const CONFIG = {
  // Your V-CRM deployment URL (no trailing slash)
  CRM_BASE_URL: 'https://your-project.vercel.app',

  // The shared secret — must match PARTNER_API_KEY in your CRM's .env.local
  PARTNER_API_KEY: 'your-64-char-hex-key-here',

  // A real WhatsApp test number (E.164, with country code, no +)
  // e.g. '919876543210' for India
  TEST_PHONE: '919876543210',

  // A Meta template name that EXISTS and is APPROVED in your CRM account
  TEST_TEMPLATE: 'hello_world',
  TEST_LANGUAGE: 'en_US',

  // A message ID returned from a previous broadcast test
  // (fill in after running the broadcast test)
  TEST_MESSAGE_ID: 'wamid.example_fill_in_after_broadcast_test',
}
// ============================================================

const PASS = '\x1b[32m✓\x1b[0m'
const FAIL = '\x1b[31m✗\x1b[0m'
const INFO = '\x1b[36mℹ\x1b[0m'

let passed = 0
let failed = 0

function sign(body, key) {
  return crypto.createHmac('sha256', key).update(body, 'utf8').digest('hex')
}

async function partnerRequest(method, path, payload) {
  const url = CONFIG.CRM_BASE_URL + path
  const rawBody = payload !== undefined ? JSON.stringify(payload) : ''
  const sig = sign(rawBody, CONFIG.PARTNER_API_KEY)

  const headers = {
    'Content-Type': 'application/json',
    'X-CRM-Encryption-Key': CONFIG.PARTNER_API_KEY,
    'X-CRM-Signature': sig,
    'X-CRM-Source': 'test-script',
  }

  const res = await fetch(url, {
    method,
    headers,
    body: rawBody || undefined,
  })

  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* non-JSON */ }

  return { status: res.status, json, text }
}

function assert(label, condition, detail = '') {
  if (condition) {
    console.log(`  ${PASS} ${label}`)
    passed++
  } else {
    console.log(`  ${FAIL} ${label}${detail ? ' — ' + detail : ''}`)
    failed++
  }
}

// ── Tests ────────────────────────────────────────────────────

async function testPing() {
  console.log('\n\x1b[1m1. POST /api/partner/ping\x1b[0m')

  const { status, json } = await partnerRequest('POST', '/api/partner/ping', {})
  assert('HTTP 200', status === 200, `got ${status}`)
  assert('status = "ok"', json?.status === 'ok', JSON.stringify(json))
  console.log(`  ${INFO} Response:`, JSON.stringify(json))
}

async function testPingBadKey() {
  console.log('\n\x1b[1m1b. Ping with wrong key → 401\x1b[0m')

  const url = CONFIG.CRM_BASE_URL + '/api/partner/ping'
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CRM-Encryption-Key': 'wrong-key',
      'X-CRM-Signature': 'bad-sig',
    },
    body: '{}',
  })
  assert('HTTP 401 on bad key', res.status === 401, `got ${res.status}`)
}

async function testPingNoHeaders() {
  console.log('\n\x1b[1m1c. Ping with no auth headers → 401\x1b[0m')

  const url = CONFIG.CRM_BASE_URL + '/api/partner/ping'
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
  assert('HTTP 401 on missing headers', res.status === 401, `got ${res.status}`)
}

async function testBroadcast() {
  console.log('\n\x1b[1m2. POST /api/partner/broadcast\x1b[0m')

  const { status, json } = await partnerRequest('POST', '/api/partner/broadcast', {
    template: CONFIG.TEST_TEMPLATE,
    language: CONFIG.TEST_LANGUAGE,
    contacts: [
      {
        phone: CONFIG.TEST_PHONE,
        name: 'Test Student',
        params: ['Test Student', 'Class 10-A'],
      },
    ],
  })

  assert('HTTP 200', status === 200, `got ${status}`)
  assert('"results" array present', Array.isArray(json?.results), JSON.stringify(json))
  assert('"total" = 1', json?.total === 1, JSON.stringify(json))

  const result = json?.results?.[0]
  if (result?.status === 'sent') {
    assert('status = "sent"', true)
    console.log(`  ${INFO} Message ID: ${result.message_id}`)
    console.log(`  ${INFO} Copy this into CONFIG.TEST_MESSAGE_ID for the status test.`)
    // Update for subsequent status test
    CONFIG.TEST_MESSAGE_ID = result.message_id
  } else {
    assert('status = "sent"', false, `got: ${result?.status} — error: ${result?.error}`)
    console.log(`  ${INFO} Full result:`, JSON.stringify(result))
    console.log(`  ${INFO} Note: "recipient_not_in_allowed_list" means your test number`)
    console.log(`         is not in the Meta test number allow-list. Add it in Meta for Developers.`)
  }
}

async function testContactSync() {
  console.log('\n\x1b[1m3. POST /api/partner/contacts/sync\x1b[0m')

  const { status, json } = await partnerRequest('POST', '/api/partner/contacts/sync', {
    external_id: 999001,
    name: 'Test Student (API)',
    phone: CONFIG.TEST_PHONE,
    class_name: 'Class 10-A',
    is_active: true,
    admission_number: 'TEST-001',
    source: 'test-script',
  })

  assert('HTTP 200', status === 200, `got ${status}`)
  assert('"ok" = true', json?.ok === true, JSON.stringify(json))
  assert('"action" present', ['created', 'updated', 'skipped'].includes(json?.action), JSON.stringify(json))
  assert('"contact_id" present', !!json?.contact_id, JSON.stringify(json))
  console.log(`  ${INFO} Action: ${json?.action}, Contact ID: ${json?.contact_id}`)

  // Run again to test idempotency (should update, not duplicate)
  const { status: status2, json: json2 } = await partnerRequest('POST', '/api/partner/contacts/sync', {
    external_id: 999001,
    name: 'Test Student (API) Updated',
    phone: CONFIG.TEST_PHONE,
    class_name: 'Class 11-B',
    is_active: false,
    source: 'test-script',
  })

  assert('Idempotent: HTTP 200 on re-sync', status2 === 200, `got ${status2}`)
  assert('Idempotent: action = "updated"', json2?.action === 'updated', JSON.stringify(json2))
  console.log(`  ${INFO} Re-sync action: ${json2?.action}`)
}

async function testMessageStatus() {
  console.log('\n\x1b[1m4. POST /api/partner/messages/status\x1b[0m')

  if (CONFIG.TEST_MESSAGE_ID === 'wamid.example_fill_in_after_broadcast_test') {
    console.log(`  ${INFO} Skipping: fill in CONFIG.TEST_MESSAGE_ID with a real message ID.`)
    console.log(`         Run the broadcast test first and copy the message_id here.`)
    return
  }

  const { status, json } = await partnerRequest('POST', '/api/partner/messages/status', {
    message_ids: [CONFIG.TEST_MESSAGE_ID, 'wamid.fake_id_12345'],
  })

  assert('HTTP 200', status === 200, `got ${status}`)
  assert('"statuses" array present', Array.isArray(json?.statuses), JSON.stringify(json))
  assert('2 results returned', json?.statuses?.length === 2, JSON.stringify(json))

  const real = json?.statuses?.find((s) => s.message_id === CONFIG.TEST_MESSAGE_ID)
  const fake = json?.statuses?.find((s) => s.message_id === 'wamid.fake_id_12345')

  assert('Real ID has status', real && real.status !== undefined, JSON.stringify(real))
  assert('Fake ID = "unknown"', fake?.status === 'unknown', JSON.stringify(fake))
  console.log(`  ${INFO} Real message status: ${real?.status}`)
}

async function testCorsOptions() {
  console.log('\n\x1b[1m5. CORS OPTIONS preflight\x1b[0m')

  const url = CONFIG.CRM_BASE_URL + '/api/partner/ping'
  const res = await fetch(url, {
    method: 'OPTIONS',
    headers: {
      'Origin': 'https://your-php-site.example.com',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'Content-Type, X-CRM-Encryption-Key, X-CRM-Signature',
    },
  })
  console.log(`  ${INFO} OPTIONS status: ${res.status} (204 = CORS handled, 403 = origin not allowed)`)
  console.log(`  ${INFO} ACAO header: ${res.headers.get('access-control-allow-origin') ?? 'not set (expected — origin mismatch)'}`)
  assert('OPTIONS does not 500', res.status !== 500, `got ${res.status}`)
}

// ── Runner ───────────────────────────────────────────────────

;(async () => {
  console.log('\x1b[1m\nV-CRM Partner API Test Suite\x1b[0m')
  console.log('Target:', CONFIG.CRM_BASE_URL)
  console.log('Key:   ', CONFIG.PARTNER_API_KEY.slice(0, 8) + '...')

  try {
    await testPing()
    await testPingBadKey()
    await testPingNoHeaders()
    await testBroadcast()
    await testContactSync()
    await testMessageStatus()
    await testCorsOptions()
  } catch (err) {
    console.error('\n\x1b[31mFatal error:\x1b[0m', err)
  }

  const total = passed + failed
  console.log(`\n\x1b[1mResults: ${passed}/${total} passed\x1b[0m`)
  if (failed > 0) {
    console.log(`\x1b[31m${failed} test(s) failed.\x1b[0m`)
    process.exit(1)
  } else {
    console.log('\x1b[32mAll tests passed.\x1b[0m')
  }
})()
