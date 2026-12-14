# Automations

Recipes for n8n (self-hosted, free) and other tools that talk to the Property OS server.
Every recipe uses the automation token:

- Header `Authorization: Bearer <API_TOKEN>` (set `API_TOKEN` in the server's `.env`)
- Header `X-Actor: n8n` so the audit log shows who did it

Nothing here sends messages to anyone or posts money on its own. Statements arrive as drafts
and wait for a person to press "Post to ledger".

## 1. Letting agent statements by email

The agent emails a PDF statement each month. This workflow sends it straight into
Finance > Agent statements, where it is read, checked and waits for your review.

### What you need

- n8n with a Gmail (or IMAP) credential for the mailbox that receives statements
- The server address as n8n sees it, for example `http://property-os:8787`
- The id of the letting agent's contact (open the contact in the app; the id is in the address
  bar after `#/contact/`). Optional, but it lets the duplicate check work per agent.

### Nodes

1. **Gmail Trigger** (or **Email Trigger (IMAP)**)
   - Poll every hour
   - Filters: `from:` the agent's address, `has:attachment filename:pdf`
   - Options: Download attachments = on
2. **HTTP Request**
   - Method `POST`
   - URL `http://property-os:8787/api/statements?agent_contact_id=<contact id>`
   - Authentication: Generic > Header Auth, name `Authorization`, value `Bearer <API_TOKEN>`
   - Send headers: `X-Actor` = `n8n`
   - Body content type: `Form-Data (multipart)`
   - Body parameter: type `n8n Binary File`, name `file`, input data field name `attachment_0`
     (add more parameters named `file` for `attachment_1` and so on if the agent sends several PDFs)
3. **Gmail** (optional): add a label such as `Statements/Imported` to the message, so you can
   see what has been sent in.
4. **IF** on the reply (optional): `{{ $json.statement.problems.some(p => p.level === 'error') }}`
   is true, then send yourself a notification (Home Assistant, Telegram, email) with
   `{{ $json.statement.problems.map(p => p.message).join('\n') }}`.

The server answers with the statement, its lines, the checks and the split by owner. A file that
is not a PDF is refused with a 400.

### Testing without email

```bash
curl -X POST "http://localhost:8787/api/statements?parser=rules" \
  -H "Authorization: Bearer $API_TOKEN" -H "X-Actor: test" \
  -F "file=@statement.pdf;type=application/pdf"
```

Or paste text instead of a PDF:

```bash
curl -X POST http://localhost:8787/api/statements \
  -H "Authorization: Bearer $API_TOKEN" -H "content-type: application/json" \
  -d '{"text": "12 Sample Street, AB1 2CD\n01/11/2026 Rent received 950.00\nTotal paid to you 950.00"}'
```

## 2. Reading statements with an AI model (optional)

The built-in reader is free and works offline. It recognises properties by postcode, name or
first address line, and sorts lines with the phrases in Settings > Rules > Agent statement wording.
If your agent's layout confuses it, set an AI reader on the server:

| Variable | Example | What |
| --- | --- | --- |
| `STATEMENT_AI_URL` | `https://openrouter.ai/api/v1`, `http://hermes:8080/v1`, `https://api.openai.com/v1` | Any OpenAI-compatible endpoint (it must accept `POST /chat/completions`) |
| `STATEMENT_AI_KEY` | | API key, if the endpoint needs one |
| `STATEMENT_AI_MODEL` | a free model on your Hermes or OpenRouter account | Model name |
| `STATEMENT_PARSER` | `rules` or `ai` | Default reader when a request does not say. `rules` if unset |

Privacy: the AI reader sends the statement's text and your property names and postcodes to that
endpoint. The built-in reader sends nothing anywhere. You can pick the reader per upload, and
"Read with AI" on a statement re-reads one statement only. If the AI call fails, the built-in
reader is used and the statement says so.

## 3. Company filing dates, weekly

With `COMPANIES_HOUSE_API_KEY` set on the server (free from developer.company-information.service.gov.uk):

1. **Schedule Trigger**: every Monday 07:00
2. **HTTP Request**: `POST http://property-os:8787/api/companies-house/refresh` with the
   automation token and `X-Actor: n8n`

Each company's next accounts and confirmation statement dates update, and Today shows them when
they are close (Settings > Rules > Company filing alerts).

## 4. FreeAgent bank fetch, daily

Once each entity is connected (Settings > FreeAgent):

1. **Schedule Trigger**: every day 06:30
2. **HTTP Request**: `POST http://property-os:8787/api/freeagent/sync-all` with the automation
   token and `X-Actor: n8n`

New bank lines are imported and each entity's share of the agent's payment is matched to the
posted statement when there is exactly one payment of that amount in the window (Settings >
Rules > `reconciliation`). Anything else waits in Finance > Bank. Today warns when a statement's
money has not arrived after `alertAfterDays`.

## 5. Portal alerts into deals, daily digest

Set up saved-search email alerts on Rightmove, Zoopla and OnTheMarket (free) for your buy box,
sent to a mailbox n8n can read. Do the same with to-rent searches for your areas: those become
rent comparables, which give each new listing a yield estimate.

1. **Gmail Trigger**: poll every 15 minutes; filter `from:(rightmove.co.uk OR zoopla.co.uk OR onthemarket.com)`
2. **IF** the subject contains "to rent" (or check the sender's alert type)
   - yes: **HTTP Request** `POST /api/intake/rents`
   - no: **HTTP Request** `POST /api/intake/listings`
   - JSON body for both: `{ "email": { "subject": {{$json.subject}}, "text": {{$json.text}}, "html": {{$json.html}} } }`
3. The reply says how many were `found`, `created` and `priceChanged`. `found: 0` means the reader
   saw no portal links (portals send tracked redirect links sometimes): forward one such email to
   yourself and adjust, or have n8n pull the listings out (its AI node or an HTML extract node) and
   send `{ "listings": [...] }` instead.

Morning digest:

1. **Schedule Trigger** every day at 07:00
2. **HTTP Request** `GET /api/digest.txt?base=https://your-server` (text)
3. **Gmail: Send** to yourself (or Home Assistant notify). This only emails you.

Scores: 50 to start, +15 price within the buy box (−25 over), +10 in your areas (−20 outside),
+20 yield at or above target from the rent estimate (−15 well under), +5 for each motivated-seller
signal (up to +15), −10 for each lender red flag. Deals with ARV, rent and works filled in use the
full BRR score instead. Tune in Settings > Rules (`digest`, `listing_intake`) and the buy box.

## 6. Ideas for next recipes

- Certificate expiry reminders to the letting agent (Phase 1, needs approval before sending)
- Log emails with a contact to their timeline (`POST /api/contact-activities`)
