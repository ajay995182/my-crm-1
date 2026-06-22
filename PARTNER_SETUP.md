# V-CRM ↔ SchoolHub PHP Integration — Setup Guide

Complete guide to connecting your SchoolHub ERP (PHP/MySQL) to V-CRM (Next.js + Supabase).

---

## What was added

| File | Purpose |
|------|---------|
| `src/lib/partner/auth.ts` | HMAC-SHA256 request verification + SSO token validator |
| `src/lib/partner/cors.ts` | CORS helpers scoped to your PHP site's origin |
| `src/app/api/partner/ping/route.ts` | Health check endpoint |
| `src/app/api/partner/broadcast/route.ts` | Bulk template send endpoint |
| `src/app/api/partner/contacts/sync/route.ts` | Upsert student → CRM contact |
| `src/app/api/partner/messages/status/route.ts` | Delivery status lookup |
| `src/app/embed/dashboard/page.tsx` | SSO embed dashboard (iframe) |
| `src/app/embed/dashboard/client.tsx` | Embed UI component |
| `src/app/embed/layout.tsx` | Minimal layout (no CRM shell) |
| `supabase/migrations/partner_contacts.sql` | Supabase table for partner metadata |
| `php-integration/embed_token.php` | PHP token generator (copy to your PHP site) |
| `test-partner-api.mjs` | Node.js test script |

---

## Step 1 — Add environment variables to V-CRM

Open `.env.local` (or your hosting platform's environment settings) and add:

```bash
# Shared secret — PHP site sends this in X-CRM-Encryption-Key header
# and uses it to HMAC-sign every request body.
# Generate: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
PARTNER_API_KEY=your-64-char-hex-key-here

# Your PHP school site's exact origin (scheme + host, no trailing slash)
PARTNER_ALLOWED_ORIGIN=https://schoolhub.your-domain.com
```

> **On Vercel:** go to Project → Settings → Environment Variables and add both.
> Redeploy after saving.

---

## Step 2 — Run the Supabase migration

1. Open your Supabase project → **SQL Editor**
2. Paste the contents of `supabase/migrations/partner_contacts.sql`
3. Click **Run**

This creates the `partner_contacts` table (links MySQL student IDs to CRM contact UUIDs)
and adds a `source` column to `messages` so you can tell partner broadcasts apart.

---

## Step 3 — Configure the PHP site

### 3a. Copy the embed token file

Copy `php-integration/embed_token.php` into your PHP project at:

```
includes/embed_token.php
```

Then add this line to `includes/crm_client.php` (near the top, after the `define` guard):

```php
require_once __DIR__ . '/embed_token.php';
```

### 3b. Fill in CRM Settings in SchoolHub

Navigate to **Admin → CRM Settings** in your PHP site and fill in:

| Field | Value |
|-------|-------|
| CRM Base URL | `https://your-crm-project.vercel.app` |
| Encryption Key | The same value you put in `PARTNER_API_KEY` above |
| Default Template | A Meta-approved template name, e.g. `hello_world` |
| Default Language | `en_US` (or your template's language code) |

Click **Save**, then **Test Connection** — you should see "Connection successful!"

---

## Step 4 — Test with the Node.js script

```bash
# Edit test-partner-api.mjs and fill in CONFIG at the top
node test-partner-api.mjs
```

Expected output (all 5 test groups passing):

```
✓ HTTP 200
✓ status = "ok"
...
Results: 14/14 passed
All tests passed.
```

---

## Step 5 — Embed the dashboard in PHP (optional)

In any PHP admin page where you want to show the CRM dashboard:

```php
<?php
require_once '../includes/crm_client.php';
require_once '../includes/embed_token.php';

$user = currentUser(); // your existing auth function
echo crmEmbedIframe($pdo, $user['username'], 'admin');
```

Or to generate just the token (for custom iframe markup):

```php
$token = generateCrmEmbedToken($pdo, $user['username'], 'admin', 300); // 5-min TTL
$src   = $settings['crm_base_url'] . '/embed/dashboard?token=' . urlencode($token);
echo '<iframe src="' . htmlspecialchars($src) . '" width="100%" height="520" frameborder="0"></iframe>';
```

---

## API Reference

All endpoints require two headers on every request:

```
X-CRM-Encryption-Key: <your PARTNER_API_KEY>
X-CRM-Signature:      <HMAC-SHA256(raw_json_body, PARTNER_API_KEY)>
```

### POST /api/partner/ping

Health check.

```json
// Response
{ "status": "ok", "service": "v-crm", "timestamp": "2024-01-01T00:00:00Z" }
```

---

### POST /api/partner/broadcast

Send a WhatsApp template to multiple contacts.

```json
// Request
{
  "template": "hello_world",
  "language": "en_US",
  "phone_number_id": "1234567890",   // optional — resolved from stored config if omitted
  "contacts": [
    { "phone": "919876543210", "name": "Amit Kumar", "params": ["Amit Kumar", "Class 10-A"] },
    { "phone": "919876543211", "name": "Priya Shah",  "params": ["Priya Shah",  "Class 11-B"] }
  ]
}

// Response
{
  "ok": true,
  "total": 2,
  "sent": 2,
  "failed": 0,
  "results": [
    { "phone": "919876543210", "message_id": "wamid.xxx...", "status": "sent" },
    { "phone": "919876543211", "message_id": "wamid.yyy...", "status": "sent" }
  ]
}
```

> **params** maps to `{{1}}`, `{{2}}`, … variables in your template body.

---

### POST /api/partner/contacts/sync

Upsert a student as a CRM contact. Idempotent — safe to call on every student update.

```json
// Request
{
  "external_id": 1042,               // student.id from MySQL — required
  "name": "Amit Kumar",
  "phone": "919876543210",           // E.164 without +, or with +
  "class_name": "Class 10-A",
  "admission_number": "ADM-2024-001",
  "is_active": true,
  "source": "schoolhub-erp"
}

// Response
{
  "ok": true,
  "action": "created",               // or "updated"
  "contact_id": "uuid-of-crm-contact",
  "message": "Contact created successfully"
}
```

---

### POST /api/partner/messages/status

Check delivery/read status for a batch of message IDs.

```json
// Request
{ "message_ids": ["wamid.xxx...", "wamid.yyy..."] }

// Response
{
  "ok": true,
  "statuses": [
    { "message_id": "wamid.xxx...", "status": "read" },
    { "message_id": "wamid.yyy...", "status": "delivered" }
  ]
}
```

Possible status values: `sent` | `delivered` | `read` | `failed` | `unknown`

---

## Security notes

- `PARTNER_API_KEY` is separate from `ENCRYPTION_KEY` (the WhatsApp token cipher key). Rotate them independently.
- All partner routes use constant-time comparison (`crypto.timingSafeEqual`) to prevent timing attacks.
- The embed token has a configurable TTL (default 5 minutes). Generate a fresh token on every page load.
- CORS is restricted to `PARTNER_ALLOWED_ORIGIN` only — no wildcard fallback.
- The embed iframe is protected by `frame-ancestors` CSP; the rest of the CRM keeps `frame-ancestors 'none'`.

---

## Troubleshooting

| Symptom | Fix |
|---------|-----|
| `{"error":"Partner API is not configured"}` | `PARTNER_API_KEY` not set in CRM .env.local |
| `{"error":"Invalid X-CRM-Encryption-Key"}` | PHP encryption_key ≠ CRM PARTNER_API_KEY |
| `{"error":"X-CRM-Signature mismatch"}` | Body was modified in transit, or key has extra whitespace |
| `{"error":"WhatsApp config not found"}` | No WhatsApp number saved in CRM Settings |
| Broadcast → `recipient_not_in_allowed_list` | Add the phone in Meta for Developers → Test Numbers |
| Embed → "Authentication failed: Token has expired" | Generate a fresh token on each page load (TTL default = 5 min) |
| Contact sync → 500 "partner_contacts table not found" | Run `supabase/migrations/partner_contacts.sql` in Supabase |
