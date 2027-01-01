# Automations

For native workflows, see [Recipe Marketplace](RECIPE-MARKETPLACE.md).

Recipes for n8n (self-hosted, free) and other tools that talk to the NectarOS server.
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
- The server address as n8n sees it, for example `http://nectaros:8787`
- The id of the letting agent's contact (open the contact in the app; the id is in the address
  bar after `#/contact/`). Optional, but it lets the duplicate check work per agent.

### Nodes

1. **Gmail Trigger** (or **Email Trigger (IMAP)**)
   - Poll every hour
   - Filters: `from:` the agent's address, `has:attachment filename:pdf`
   - Options: Download attachments = on
2. **HTTP Request**
   - Method `POST`
   - URL `http://nectaros:8787/api/statements?agent_contact_id=<contact id>`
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
first address line, and sorts lines with the phrases in Settings › Finance › Agent statement wording.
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

With a Companies House key saved in Settings › Connections (free from developer.company-information.service.gov.uk):

1. **Schedule Trigger**: every Monday 07:00
2. **HTTP Request**: `POST http://nectaros:8787/api/companies-house/refresh` with the
   automation token and `X-Actor: n8n`

Each company's next accounts and confirmation statement dates update, and Today shows them when
they are close (Settings › Finance › Company filing alerts).

## 4. FreeAgent bank fetch, daily

Once each entity is connected (Settings > FreeAgent):

1. **Schedule Trigger**: every day 06:30
2. **HTTP Request**: `POST http://nectaros:8787/api/freeagent/sync-all` with the automation
   token and `X-Actor: n8n`

Each run also mirrors the last 60 days of FreeAgent explanations into the books, so Finance,
Dashboards and every report match FreeAgent by the morning (lines changed or deleted in FreeAgent
change here too). New bank lines are imported and each entity's share of the agent's payment is matched to the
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
full BRR score instead. Tune in Settings › Deals (`digest`, `listing_intake`) and the buy box.

## 6. Hermes (or any assistant) and the approval queue

The rule: an assistant may read anything and draft anything, but whatever leaves the system
(an email, a message) or changes money (posting to the books, FreeAgent) goes through the
approval queue first. The executor carries out an approved item. Items with executor
`app`, such as a phone call, are done by NectarOS the moment you approve.

A phone call is `{ "kind": "call", "payload": { "contactId": "<id>", "brief": "..." } }`. The number comes
from the saved contact. If it can't be made yet (call hours, daily limit, paused), it stays waiting and says why.

1. **Propose** (messages proposed this way always wait for a person, whatever Settings says): `POST /api/approvals` with the automation token and `X-Actor: hermes`:
   ```json
   { "kind": "email", "title": "Ask the agent for the EICR at 12 Sample Street",
     "summary": "The EICR on file ran out on 1 December.",
     "payload": { "to": "agent@example.com", "subject": "EICR", "body": "..." },
     "record_type": "property", "record_id": "<id>", "executor": "n8n" }
   ```
   It shows on Today under "Waiting for your approval" (and on your phone, see below). You can
   approve, reject, or (through the API) approve with an edited `payload`. Unanswered items
   expire after `approvals.expireAfterDays`.
2. **Carry out**: n8n polls `GET /api/approvals?status=approved&executor=n8n` every few minutes,
   does the action (Gmail: Send with `payload.to/subject/body`), then reports
   `POST /api/approvals/<id>/complete` with `{ "ok": true, "result": { ... } }` (or `ok: false`).
3. **Cannot self-approve**: `POST /api/approvals/<id>/decide` refuses the automation token on
   its own. A person signed in to the app, or Home Assistant with `X-Approval-Token`, decides.

Token spending:

- Before a paid job: `GET /api/ai/allowance?estimateGbp=0.05` → `{ allowed, spent, cap }`.
  Free models (price 0) are always allowed.
- After each call: `POST /api/ai/usage` `{ "job": "overnight-drafts", "model": "...",
  "promptTokens": 1200, "completionTokens": 300 }` (or `costGbp` if the provider tells you).
  Cost comes from Settings > Assistant > Model prices when not given.
- The app's own AI calls (statement reader, Ask) are logged automatically and stop with a
  clear error when the month's cap is spent on a paid model.
- Cap and warning level: Settings › AI and Hermes › AI spending cap.

Chasers the app drafts itself:

- **Schedule Trigger** every weekday 08:00 → **HTTP Request** `POST /api/chasers/run` (body `{}`).
  It drafts one email per letting agent listing certificates missing or due within
  `chasers.complianceLeadDays`, and one query per repair over `approval_limits.repairGbp` on posted
  statements. The same chaser isn't drafted again while one is waiting, or for
  `chasers.repeatAfterDays` after it was sent. When n8n reports a certificate chaser `done`, those
  certificates are marked "requested"; entering the new certificate date sets them back to ok.

## 7. Approve from your phone (n8n, or Home Assistant)

Approving a **message** (an email, text, WhatsApp or call) this way is off until you turn on **Links and buttons in ntfy, n8n or
Home Assistant** in **Settings › Message approval**, because these work without signing in. Until then `approve` answers 403 and
`reject` still works. Other approvals are not affected. Telegram has its own switch.

Set `APPROVAL_WEBHOOK_URL` to an n8n Webhook node. Each new proposal is posted to it:

```json
{ "event": "approval.created",
  "approval": { "id": "…", "kind": "email", "title": "Chase gas safety for 12 Sample Street", "summary": "…" },
  "decide": { "method": "POST", "url": "https://app.example/api/approvals/<id>/decide",
              "approve": { "decision": "approve" }, "reject": { "decision": "reject" } },
  "open": "https://app.example/#/" }
```

A simple n8n flow: Webhook → Telegram (or email, or a message to Hermes) with two buttons →
on a button press, an HTTP Request node calls `decide.url` with the body for that button and the
headers `Authorization: Bearer <API_TOKEN>`, `X-Approval-Token: <APPROVAL_TOKEN>` and
`X-Actor: n8n-phone`. Set `APPROVAL_WEBHOOK_SECRET` and check `X-Webhook-Secret` in the webhook
so only this server can post to it. Items the app carries out itself (explaining a bank line in
FreeAgent) run the moment they are approved; everything else is picked up by the executor
(section 6).

Home Assistant still works if you use it (`HA_URL`, `HA_TOKEN`, `HA_NOTIFY_SERVICE`): add to HA's
`configuration.yaml` (secrets in `secrets.yaml`):

```yaml
rest_command:
  nectaros_decide:
    url: "http://nectaros:8787/api/approvals/{{ id }}/decide"
    method: POST
    headers:
      Authorization: !secret nectaros_bearer       # "Bearer <API_TOKEN>"
      X-Approval-Token: !secret nectaros_approval  # APPROVAL_TOKEN
      X-Actor: home-assistant
    content_type: application/json
    payload: '{"decision": "{{ decision }}"}'
```

and an automation on `mobile_app_notification_action` whose action starts with `PROPERTY_OS_`
(`PROPERTY_OS_APPROVE_<id>` or `PROPERTY_OS_REJECT_<id>`).

## 8. Ask your documents

PDFs and text files are read when uploaded and indexed for search (Postgres full-text). Photos
and scanned PDFs are read with OCR when Tesseract is installed (the Docker image has it). Files uploaded before this
existed: Settings > Assistant > "Read new documents".

The Ask page searches them; with `ASK_AI_*` (or `STATEMENT_AI_*`) set it also answers the
question from the best matching passages and marks which documents it used. Privacy: those
passages are sent to that AI endpoint. Use "Search only" to keep everything on the server.

## 9. Dates in your calendar

Settings › Calendar shows a private address. In Google Calendar: Other calendars › + › From URL,
paste it. Google reads it every few hours, so the server must be reachable from the internet
(set it in Settings › Domain, and let `/api/calendar/feed/*` past any sign-in page in front of it); Apple Calendar on the home network works without that. No n8n needed.
Anyone with the address sees the dates (property names, no money), so use "New address" if it leaks.

## 10. Emails on contact timelines

An n8n Gmail (or IMAP) trigger on new mail, sent and received, then an HTTP Request node:

```
POST {APP}/api/intake/email   Authorization: Bearer {API_TOKEN}   X-Actor: n8n-mail
{ "messageId": "{{$json.messageId}}", "from": "{{$json.from}}", "to": "{{$json.to}}", "cc": "{{$json.cc}}",
  "subject": "{{$json.subject}}", "text": "{{$json.text}}", "date": "{{$json.date}}" }
```

Only emails from or to an address saved on a contact are kept (subject and the first lines, no
attachments). Add your own addresses in Settings › Email › Emails on contact timelines so sent
mail is logged as "out". Portal alert domains are ignored by default.

The listing and rent intake (section 5) now asks the AI model (`ASK_AI_*` or `STATEMENT_AI_*`)
when the built-in reader finds nothing in an alert email; the reply says `reader: "ai"`. Without
an AI model nothing changes.

## 11. Hermes: tools and chat

Two links, both set up once:

1. **Hermes reads the app** through the MCP server in `connectors/hermes-mcp/` (today's work,
   properties, deals, contacts, documents, cashflow; it proposes emails and tasks into the approval
   queue and can't approve). Setup: `connectors/hermes-mcp/README.md`.
2. **You chat with Hermes from the app** (Chat page, or **Ask** on any page). The app talks
   to Hermes's OpenAI-compatible API server. Settings › Hermes chat lists each Hermes server (one
   per profile), finds the agents with "Find my agents", and picks the one to use. The panel tells
   Hermes which page you're on, so "is this one compliant?" works from a property.

## 12. FreeAgent explanations

After the morning fetch (section 4), each agent payment that matched a statement is split by
category (rent in, fees and repairs out) and put in the approval queue, once the categories are
mapped in Settings › FreeAgent (one mapping per entity, because each has its own FreeAgent
account). Approving writes the explanations to that entity's FreeAgent; rejecting leaves the
bank line for you. Payments out can be sent the same way from Finance › Bank.

## 13. Sign-in links

Settings › People and access › Sign-in links. Set `SIGN_IN_WEBHOOK_URL` to an n8n Webhook node;
the app posts `{ "event": "sign_in.link", "email", "name", "url", "expires_at" }` and n8n sends
`url` to `email` (Gmail node). Links work once and expire (15 minutes by default).

## 14. Google Drive copies, nightly

With Drive switched on (Settings › Server and data › File storage), new files are copied as they
arrive. A nightly `POST /api/storage/gdrive/push` copies any that failed and, if "keep a copy on
this server" is off, removes local copies that are safely in Drive.

## 15. Email (Hermes reads the mailboxes)

1. Settings › Email: add each domain (e.g. your letting agent's) and its type. Pick who sends
   approved replies (Hermes or n8n).
2. Copy the Hermes job from the same page and run it on the Hermes machine (gateway running).
3. Each new email lands in the Email section. Known senders are linked to
   their contact; nobody is added until you press Add Contact on the email. Attachments are proposed for
   filing on the property; agent statements are read and proposed for posting; money lines Hermes
   read from invoices are proposed; a reply is drafted. All of it waits on Today.
4. Replies: edit, Send (that is the approval), Save draft or Reject with a reason. Sent replies and
   rejection reasons for the same type of sender go into later drafts, so they improve.
5. n8n instead of Hermes: an IMAP trigger posts `POST /api/email/intake` with the automation token
   (`message_id, from, to, cc, subject, date, text, attachments[{filename, content_type,
   data_base64}]`). Sending is a second workflow: Settings › Email › Sending approved emails has it to
   download ([the JSON](../connectors/hermes-workshop/n8n-email-send.json)) with the steps. Every minute it
   calls `POST /api/email/outbox/claim` (`{ mailbox?, files? }`, one copy per mailbox; send `files: true` only if your copy attaches `attachments[{filename, mime, data}]`, base64), which hands over each
   approved email once, sends it by SMTP and calls `POST /api/approvals/:id/complete`. If you built your
   own sender on `GET /api/approvals?status=approved&executor=n8n`, use one or the other, not both.
   For a Gmail account already signed in to n8n, use [the Gmail version](../connectors/hermes-workshop/n8n-gmail-send.json)
   instead of SMTP. It asks Gmail which account it is signed in to and collects only that account's email (and its
   `name+tag@` addresses), so make one copy per account
   and change the sign-in on all four Gmail steps. Gmail refuses to send if they don't match. It keeps replies in their conversation and reports Gmail's
   thread ID and the message ID. It needs a Gmail OAuth2 credential; an IMAP sign-in can only read.
   While n8n is chosen, `GET /api/approvals?status=approved&executor=hermes` leaves emails out, so a Hermes
   job can't send them too. Pause that job anyway. A recipe's email step chooses
   one of the accounts in Settings › Email, and the approval shows it and can change it. With none chosen the
   default account sends. Older recipes that say personal or work use the account with that name, or the default.
   **Signatures.** Settings › Email › Add signature takes HTML for each account. The claim then has `html` beside
   `text`, with the signature already under it, and the workflows send both. One imported before 23 December
   2026 ignores `html` and sends plain text, so import it again. Hermes sends plain text.
   **The receipt.** Whoever sends must complete with `result: { mailbox, rfcMessageId }`, and `threadId` if
   it has one. Without `rfcMessageId` a later "wait for a reply" step stops, because a reply can't be matched.
6. An approved email nobody has reported sent after 15 minutes (35 with Hermes, which looks every 15) shows on Today, in the bell and in
   Settings › Email. One approved more than 24 hours ago is not handed over until you press Send again.

## 16. Ideas for next recipes

- Weekly: Hermes reads `today`, drafts a summary email to you into the approval queue
- Monthly: export FreeAgent bank CSV and import it (Settings > Import) until the live link is set up

## Manual email and Engagement

**Email › Sync now** asks the default Hermes agent to call `email_settings`, read the permitted mailbox window and submit matching messages with `submit_email`. It needs the existing mail reader and the NectarOS MCP tools. It honours the sent-folder option and the current domain list. The request runs on the server even if you leave the page. The count measures emails received by NectarOS during the check, including any concurrent scheduled intake. Message IDs keep repeats out. An incomplete response is reported separately from a confirmed empty check. The manual prompt never asks to send, approve, delete or mark messages read. Limit the reader's permissions in Hermes.

In **Relationships › Engagement**, choose a starter, compose a message or ask the default Hermes agent to write a template. AI generation sends the brief and a description of the search areas and price ceiling. Keep private details out of the brief. Preview the contact, address, subject, message and dates. Use `{{first_name}}`, `{{buy_box}}` and `{{signature}}` for the latest contact, public search criteria and Email signature. Removing a template leaves workflow copies intact. Start with the **Engage** link on a contact to fill in the recipient.

The native Debian Node service checks once a minute. UK calendar dates include the end date. Set `ENGAGEMENT_WORKER=off` to disable automatic preparation. You can still prepare due drafts manually. The scheduler skips missed dates and waits for a decision and delivery result before preparing another email. Pausing or removing a workflow withdraws pending drafts. Previously approved sends can still be delivered. Check each message on Today. Recipient changes require a new check.

Use your existing approvals executor from Settings › Email. After approval, handle `kind=email` and `payload.action=send_email`. Engagement is a new message, without a reply thread or draft ID. Read `payload.to`, `subject` and `body`. Use the approval ID to prevent repeat sends. Report completion or failure on `POST /api/approvals/:id/complete`. The app does not deliver email itself.

## 17. Instant property inbox

Use the existing private n8n installation and the existing Email inbox. It leaves originals and read flags in Gmail alone. The listener reads all arriving messages in the chosen folder, including attachments. It sends sender, recipients, subject, identifiers and up to 100,000 characters of message text to your NectarOS server. NectarOS discards misses. Only matches proceed to attachment transfer and storage. Production execution history is disabled in the template. Keep n8n, logs and binary storage private. A manual test can display personal mail.

Everything is set in **Settings → Email**, which has one list of **Email accounts** and two cards of rules, **What counts as urgent mail** and **Who to keep and who to ignore**:

- **Email accounts** (`settings.email.accounts`: `[{address, label, importAll, sent, propertyId?}]`). Add every address you use. `propertyId` is the property to link when nothing in the email names one; it never decides whether an email is imported. `importAll` means every message to that address is property mail (a dedicated property mailbox, or a plus alias such as `name+property@gmail.com`, matched on the mailbox or To/Cc/Delivered-To). `sent` means n8n also reads that account's Sent folder for follow-ups. The page shows when each account last delivered an email, so a broken workflow is easy to spot. Older settings (`ownAddresses`, `includeSent`, `dedicatedMailbox`, `propertyInbox`) are read as accounts until the page is saved (`emailAccounts()` in `server/src/domain/email.js`).
- **What counts as urgent mail**: what an email says decides, by AI or by key words (`classifyEmailAttention()` in `email.js`), and who sent it counts too. Mail from a domain listed under **Senders who matter**, or its subdomains, always needs attention, and softer words such as `by Friday` or `still waiting` are then enough to make it urgent (`weighSender()`). AI is told the sender is on the list and leans towards urgent when it could go either way. Automatic replies and senders on Always ignored are left out, and `*` only lets mail in. A listed domain is also always imported.
- **Who to keep and who to ignore**: single addresses, phrases such as `mortgage offer`, and **Never import from** domains (`ignoreDomains`, which beat every rule but a followed conversation). Known properties, tenants and letting agents always count.
- **Let AI judge what is urgent** (`aiTriage`, optional `triageNotes`). Mail the rules miss goes to the agent set for *Email scraping & triage* in Settings → AI and Hermes, which returns whether it is property business, needs action and is urgent (`server/src/domain/emailTriage.js`, through `chatJson()` so the AI cap applies). With AI on, it also sets urgency for matched mail. The verdict is stored per message in `email_triage` (sender and subject only, kept 30 days), so the check pass and the post with files cost one call. If no agent is set or it fails, unmatched mail is skipped, never imported. **Recently skipped by AI** lists what was left out, with **Follow sender** to always import it. This lets n8n read a whole mailbox.

1. In **Settings → Email**, add your accounts, then domains, people or phrases. Turn on AI if n8n reads a busy personal inbox.
2. For complete separation, connect a dedicated property mailbox and set it to **Import every email**. A Gmail filter that labels property messages and an IMAP trigger monitoring only that label also reduce what n8n reads.
3. In **Settings → Email → How to connect**, download the workflow or import [the JSON](../connectors/hermes-workshop/n8n-email-ingest.json) into n8n. Disable the old polling version and any scheduled Hermes mailbox reads for this same inbox. Keep the separate outgoing approvals executor running.
4. Connect **Incoming mail** to an IMAP credential. Gmail uses `imap.gmail.com`, port 993 with TLS, full email and a Google app password where available with two-step verification. Enter credentials in n8n only. If your organisation disables IMAP or app passwords, use an authorised mailbox or retain the OAuth Gmail trigger with its polling interval. Keep **Action** set to **Nothing**, **Fetch Only New Emails** on, and **Format** set to **Resolved**. New mail notifications depend on the live IMAP connection. Initial activation may also read earlier messages from that day.
5. Use the same HTTP Header Auth credential on **Check relevance** and **POST to NectarOS n8n-ingest**. Set `Authorization` to `Bearer <API_TOKEN>` and use the private NectarOS address on both nodes. The template reads `NECTAROS_URL`. If n8n blocks environment expressions, replace both URLs with the full private URL ending in `/api/email/n8n-ingest`. Never expose this route publicly.
6. Activate the workflow. Test a neutral message from an unfollowed sender, a followed sender and an address-specific message. The latter two should appear once. `checkOnly:true` performs the same relevance check without writing. Messages need a stable Message-ID. Over-limit files stay in Gmail and the message gets the tag `check-files-in-gmail`. The open inbox listens for inserts on its server process. Reload after disconnection or when running several server processes.
7. Optionally enable maintenance proposals in Email settings. An incoming repair message from the property's linked letting agent can propose a Maintenance project for approval. Repeated messages on the same mailbox thread reuse the open job. No contractor instructions or expenditure are authorised. Use **Check with Hermes (AI)** only for an intentional manual AI check.

### Following replies across mailboxes

In **Screen text only** set `account` to the primary Gmail address of the IMAP credential. Use one workflow per inbox. The account must match the mailbox sent by Hermes, including when using aliases. Keep the Inbox listener enabled for replies from new colleagues. A folder filtered by sender alone can miss these. For a busy personal inbox, a dedicated account limits what the listener reads. Set that account to **Import every email** in Settings → Email. Every incoming message there qualifies. Monitor Inbox and optionally Sent only, leaving Spam and Trash out.

**Reference codes**: every email sent through n8n or Hermes ends with a line such as `Ref: NOS-1A2B3C4D5E`. An incoming email that quotes a real code is imported whoever it is from, even if the conversation was resolved or the domain is on the never-import list. Spam is still skipped. The code is worked out from the approval's id (`server/src/domain/replyCode.js`). Turn it off in **Settings → Email → Replies and follow-ups**. A reply that deletes the quoted text has no code, so the thread checks below still apply.

**Follow conversation** tracks one thread without adding a sender rule. A confirmed NectarOS send starts tracking automatically. The listener checks the Gmail thread and all RFC references in that mailbox before the usual property rules. A colleague can take over by replying in the same thread. An unrelated fresh thread needs its own match. If the property, sender, mailbox and subject match an open maintenance job, confirm the suggested link yourself. This keeps separate threads intact. **Resolve conversation** removes the follow-up from Today and stops importing solely by thread. Other filters still apply. **Done** applies to one message. Manage running recipes separately.

For **optional Sent monitoring**, turn on **Track sent mail** for the account in Settings → Email and duplicate the workflow for the Gmail Sent folder (often `[Gmail]/Sent Mail`). Set `sentCopy = true` and the same account on that copy only. The first pass omits sent body and subject. Personal sent copies qualify on tracked threads or when all external To and Cc recipients are followed. A dedicated mailbox accepts all external recipients. Sent attachments are skipped. The original Gmail messages stay in place.

Report the actual `mailbox`, `threadId` and `rfcMessageId` in the send receipt, including angle brackets for the RFC ID. Update the Hermes MCP connector for the expanded `report_sent` inputs. Receipts without a mailbox require the original recipient to reply. Without reliable identifiers, check Gmail manually. Recognised auto-replies and delivery failures do not count as human replies. Review **Delivery failed** messages and pause any affected recipe before its next follow-up. Matching uses message metadata, which does not authenticate the sender or authorise spending.

Payload accepted by `POST /api/email/n8n-ingest`:
```json
{
  "from": "jane@agent.example",
  "fromName": "Jane Lettings",
  "to": "you@example.com",
  "subject": "Boiler service at 12 Sample Street AB1 2CD",
  "bodyText": "Hi, please find the invoice attached.",
  "messageId": "<unique-message-id>",
  "mailbox": "you@example.com",
  "threadRef": "gmail-thread-id",
  "inReplyTo": "<previous@example.com>",
  "references": ["<first@example.com>", "<previous@example.com>"],
  "receivedAt": "2026-12-19T09:00:00Z",
  "attachments": [
    { "filename": "invoice.pdf", "content_type": "application/pdf", "data_base64": "..." }
  ]
}
```
NectarOS checks each message against your properties (postcode, address, name), active tenants, letting agents, and `settings.email.domains` / `settings.email.contacts` (including wildcard domains like `*.agent.co.uk`), then AI if `aiTriage` is on. Unmatched personal mail returns `{ "ignored": true, "relevant": false, "reason": "..." }` without storing anything. When nothing passes, n8n stops after **Only matches with their files**: open the output of **Check relevance** to read the reason. Mail from one of your own accounts to another counts as received in the inbox it arrived in. An account's own sent mail is only read by the Sent workflow.

## 18. Common n8n ↔ Hermes API / Webhook framework

All endpoints below authenticate with `Authorization: Bearer <API_TOKEN>` and audit with `X-Actor: n8n`.

- **Invoke any Hermes agent**: `POST /api/hermes/webhook/run`
  ```json
  {
    "agent": "env::landlord",
    "prompt": "Summarise open maintenance tasks for 12 Sample Street",
    "context": { "property_id": "..." },
    "callbackUrl": "https://n8n.local/webhook/optional-callback"
  }
  ```
  Returns `{ "ok": true, "agent": "...", "model": "...", "output": "...", "parsed": { ... }, "usage": { ... } }`. If `callbackUrl` is supplied, NectarOS also POSTs the result JSON there.

- **Store / upsert any NectarOS record**: `POST /api/hermes/webhook/store`
  ```json
  {
    "resource": "contacts",
    "id": "optional-existing-id",
    "data": { "name": "Alex Builder", "kind": "Builder", "email": "alex@build.example" }
  }
  ```
  Creates a new record (HTTP 201) or updates the existing record when `id` exists, enforcing ownership and audit rules.

- **Query any NectarOS resource**: `GET /api/hermes/webhook/query?resource=properties&q=Sample`
  Returns `{ "resource": "properties", "count": 1, "records": [...] }`.

## 19. Calendar sync for viewings, tasks and approved bookings

Replace the old create-only workflow with [the updated template](../connectors/hermes-workshop/n8n-calendar-sync.json). Set the private NectarOS URL and Header Auth credential on Fetch Calendar Payload. Connect both Google HTTP nodes to the same Google Calendar OAuth2 credential. These nodes target the primary calendar. Change both URLs together if a different destination is needed.

In **Settings → Calendar**, enable sync and select event types. Booking export is off by default. In a live recipe run review the start and end on your device, then approve times for sync. Test runs, unapproved bookings and cancelled runs are excluded. **Sync now** requests collection. The active workflow also pulls hourly. Confirm the result in Google Calendar. Changing approved times updates the same Google event. A confirmed entry you agreed to in the recipe is approved for sync already. Its reminders reach Google only with the updated template, so import it again. This is one-way sync. Removing an item from the feed does not remove an existing Google event. Reconcile events from older connector versions once as their IDs may differ.

### Bringing Google calendars in

[The import workflow](../connectors/hermes-workshop/n8n-google-calendar-import.json) reads your Google account every 15 minutes and replaces the old ICS links, one calendar for each owner:

1. Under **Inbox → Calendar → Calendar sync**, download the workflow and import it into n8n.
2. Choose a **Google Calendar OAuth2** sign-in on **List my calendars** and **Read its events**. A Gmail sign-in does not cover calendars. For a second Google account, make a second copy.
3. Choose the Header Auth sign-in your other NectarOS workflows use on **Ask NectarOS which to read** and **Send to NectarOS**. Set `NECTAROS_URL` in n8n, or change the address in both.
4. Run it once and switch it on. Your calendars then show in Calendar sync, where you pick one for each owner and which others to show.
5. Optional: put the Production URL of its **Sync now** step in Calendar sync, so the button there works. It must start with n8n's address, such as `https://192.168.1.20:5678`, not the NectarOS domain. n8n shows the start from its own `WEBHOOK_URL` setting, so if that names the NectarOS domain, correct it in n8n.

Google stays the original. Events changed or removed there follow here; one you added a contact, a property, files or email to is cancelled instead of removed. Events NectarOS sent to Google are not read back. Once the workflow has run, the old ICS links stop being read and events they brought in are taken over. A calendar Google refuses keeps its events, and Calendar sync says so (`server/src/domain/googleCalendars.js`).

## 20. Opening n8n

**Settings → n8n → Open n8n** opens the n8n editor in a new tab. Set its address on the same page (default `https://192.168.1.152:5678/`). An address on the home network only opens while you are on it. n8n is no longer shown inside NectarOS.

## 21. Recipes, Calls, Vapi & Twilio

Multi-step automations (3-quotes, compliance renewal, agent chasing, viewing bookings, guest enquiries) run inside NectarOS with a 60-second durable scheduler (`RECIPE_WORKER=on`), defaulting all channels to `mock` until live providers are configured in **Settings › Recipes**.

### Connected operations

Apply migration 033 with the normal server update. Outgoing calls need no public address: NectarOS asks Vapi for the result of each call it placed, every 15 seconds for up to a day. Only recipes that start from an incoming call need an https address in Settings › Domain and the webhook secret. In **Settings → Recipes & calls**, save the provider details and use **Check saved integrations**. The check lists available resources, configuration and last Vapi reports. It does not test public reachability or send anything. The inbound assistant selection applies to assistant requests. If using a saved inbound assistant, configure the disclosure, recording policy and restrictions there. For an authorised test number verify the call, transcript, property assignment and next step in the run. A shared agent without a specific property stays unassigned. Review failed dispatches against provider history before starting a replacement run.

For a direct Hermes mail webhook set `MAIL_WEBHOOK_URL`. It is told about an email only once the email is approved. Return JSON with `mailbox`, `threadId` and `rfcMessageId` after sending. For IMAP reply matching, `rfcMessageId` (or legacy `messageId`) must be the actual RFC Message-ID including angle brackets. Gmail's internal ID is different. When using the approvals executor return these same fields inside `result` on completion. A wait after an email can stop a sequence on a matching reply. The recipe worker checks imported replies on its next tick. Without a usable receipt, check the sent conversation manually.

In Recipes create a sequence, insert register fields, choose an automatic start and lead time. The trigger runs on the matching London date across the portfolio. Select a specific recipient for loans and insurance. Compliance and tenancy sequences can use the linked agent. Each communication in the sequence needs approval. Resolve missing inputs from Today and start manually if the trigger date has passed. Built-in examples are excluded from automatic live starts. Duplicate and review an example before enabling its trigger, replacing all sample recipients.

### Following repairs
No workflow needed: the server checks open repairs hourly and whenever mail arrives. It relies on email
being fetched and on the approved-email sender reporting back to `/api/approvals/:id/complete`, because
a job moves on when a message is sent, not when it is approved. Days, photos and tolerance are in
Settings › Portfolio; wording is there too, under Message wording.

### Reverse proxy (Nginx Proxy Manager)
Skip this if you only make outgoing calls. It is for incoming calls and texts.

Expose **ONLY** `/webhooks/*` over public HTTPS so Vapi and Twilio can reach NectarOS. Keep `/api/*` private on your LAN or VPN:
- `POST /webhooks/calls/vapi` — verified via `X-Vapi-Secret` (`VAPI_WEBHOOK_SECRET`; unsigned requests return `401`).
- `POST /webhooks/sms/twilio` — verified via `X-Twilio-Signature` (`TWILIO_AUTH_TOKEN`; unsigned requests return `401`), returns TwiML `<Response></Response>`.
- `POST /webhooks/email` — verified via `X-Webhook-Secret` (`EMAIL_WEBHOOK_SECRET` / `APPROVAL_WEBHOOK_SECRET`) or automation Bearer token.

### Vapi REST API vs Hermes Vapi OAuth MCP
- **NectarOS backend (Vapi REST API):** Configure `VAPI_API_KEY`, `VAPI_WEBHOOK_SECRET`, phone number ID, and assistant IDs in **Settings › Recipes** (secrets are stored encrypted with `APP_SECRET` and never returned to the browser). NectarOS uses `https://api.vapi.ai/call` with mandatory opening AI disclosure and per-call guardrails.
- **Hermes (Vapi OAuth MCP):** For interactive assistant/schema work, Hermes connects separately to `https://mcp.vapi.ai/mcp` with `auth: oauth` (no API key header, US org-bound, confirmation required for `create_call` and `run_simulations`).

### Twilio number import & SMS
1. Provision a UK number in Twilio, then import it into Vapi to obtain `vapiPhoneNumberId` for voice calls.
2. In Twilio Messaging settings for that number, point the inbound SMS webhook (`POST`) to `https://your-public-host/webhooks/sms/twilio` and save `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `twilioFromNumber` in **Settings › Recipes**.

### 11 locked safety rules (always enforced)
1. **Mandatory AI disclosure** on every call opening.
2. **No payments or bank details** — never request, take, or provide card/CVV/bank details.
3. **Named recipients only** — outbound comms must originate from contacts, run inputs, or `research.find`.
4. **Explicit owner approval before commits** (`approval.ask` required on all commit paths; default `mayCommit: false`).
5. **Do-not-call enforcement** — `do_not_call` contacts are blocked; verbal opt-out flags the contact and cancels the run.
6. **Global kill switch** (`recipe_kill_switch`) immediately blocks all outbound calls, SMS, emails, and commits.
7. **UK call hours (`Europe/London`)** — handles GMT/BST transitions and holds calls outside the hours in Settings until they next open. The owner can switch the hours off (Allow calls at any time) or press Run now on one held call.
8. **Monotonic rate & spend limits** — per-run, daily global, and per-contact caps can only be tightened, never loosened.
9. **Bounded waits & run expiry** — every `wait.event` requires a finite timeout and every run has `expires_at`.
10. **Untrusted external inputs** — inbound transcripts, emails, and search results cannot override guardrails.
11. **Complete audit trail & idempotency** — every action, decision, and safety block is written to `recipe_audit_events` and `audit_log`.


## Scans

**Inbox › Scans** (the camera at the top of a phone) reads a photo, PDF, Word or Excel file. It works out what it is and which
property it is about, then shows the exact fields that would change. Nothing on a record changes until the owner presses
**Save and update**. **Save file only** keeps the document without touching anything else.

- **Reads with** the agent chosen for Invoice extraction in Settings › AI and Hermes, or `STATEMENT_AI_*` / `ASK_AI_*`. Photos go to that
  model as pictures, so it must accept images. If it can't, the text the server reads from the photo is used. With no model, the type and
  property are worked out from the words and the rest is typed in. Use counts towards the monthly AI cap.
- **Emailed certificates** become a scan instead of a "file this" approval. The words come from the names of the compliance rules that repeat.
- **Saving a certificate** withdraws an unsent email asking the agent for it.
- **Bills** are filed only. Pay and book them in FreeAgent.
- Settings › Files and scans: whether photos go to the AI model, whether emailed certificates become scans, and how early reminders are suggested.

n8n or Hermes may add a scan with the automation token (`POST /api/captures`, multipart `files` and an optional `note`). Only a person can save or remove one.

## Letting agent watchdog

**Finance › Letting agents** lists questions for each agent. **Draft email** puts the ticked ones in one email under Approvals, and nothing is
sent until you approve it, unless Settings › Message approval says these go straight out. With no answer after 10 days (Settings) it comes back to Today. The wording is in Settings with the other emails.

## Rental rules

**Portfolio › Rental rules** can draft two emails to the letting agent: serve Form 4A for a rent increase, and pass on an answer to a pet
request. Both wait in Approvals, unless Settings › Message approval says these go straight out. The wording is in Settings › Assistant (`rentSubject`, `rentBody`, `petSubject`, `petBody`).

## 22. Calls you make yourself

**Call** on Calls, a contact, a call or an email rings someone without an AI. On a phone you can use the phone itself, which opens the dialler. In the browser the call goes over your own Telnyx number, so it costs Telnyx's rate for the call and nothing from Vapi.

1. In Telnyx, create a **SIP Credential Connection** and give it an outbound voice profile that allows the United Kingdom.
2. Give the connection your number, or use a number you have verified as caller ID.
3. In **Settings → Recipes & calls → Calls you make in the browser**, save the API key, the connection ID and the number. The key is stored encrypted and never sent back. `TELNYX_API_KEY` in `.env` works too.
4. Open NectarOS at its https address. Browsers only allow the microphone there or on localhost, so this doesn't work from a plain `http://` address on the home network.

Choose **Record call** to keep the sound. Tell the other person first. The browser records both sides and the server keeps the file with the call, for as long as your call recordings are kept. There is no automatic transcript, so write what was agreed in the notes when the call ends.

## 23. Answering your number in the browser

A call to your Telnyx number rings in every browser where a signed-in owner has NectarOS open, one tab in each. **Answer** picks it up. **Send to assistant**, no answer, or no browser open passes it to your Vapi assistant. A call you answer is kept in Calls with your notes, and the sound if you chose to record it.

Set it up in **Settings → Recipes & calls → Answer incoming calls in the browser**. The card has the steps, the webhook address and the backup instructions to copy.

- Telnyx has to reach `/webhooks/telnyx/voice` at your https address. Behind Cloudflare Access that path needs the Bypass rule in Settings → Domain. Every request is checked against your Telnyx public key.
- The SIP connection must accept SIP URI calls from your own connections. Without it the browser never rings (SIP 403) and calls go to Vapi.
- Put the backup instructions in a TeXML Bin and use its address as the TeXML application's failover URL. Telnyx uses them when NectarOS is off or refuses the request.
- Moving the number to the TeXML application takes it off the connection it was on. Calls out still show it, because it is still on your account. If Vapi was answering the number directly, test an AI call out afterwards too.
- A caller who rings off before anyone answers is kept in Calls as a missed call. One who rings off after the call has gone to Vapi is only known to Vapi.
- "Someone calls" recipes start from the calls Vapi took, not ones you answered yourself.
- The microphone needs the https address. A phone rings only while NectarOS is on its screen.

### Receiving texts on your Telnyx number

1. In Settings → Phone and messaging, save the receiving Telnyx number and the public key from the same Telnyx account. SMS works independently of browser ringing and Vapi.
2. In Telnyx, check inbound SMS capability and assign the number to a messaging profile. Set the profile’s inbound webhook to the HTTPS address copied from **Telnyx calls and incoming SMS**. Use API v2 and POST to `/webhooks/sms/telnyx`. Keep voice routing unchanged. If another service already receives this profile’s events, check that integration before replacing its URL.
3. Ensure the callback path reaches the server without an interactive sign-in page. The server validates Telnyx signatures, timestamps and the destination number. Keep the rest of the site protected.
4. Send a new text and check Calls & SMS → Type → SMS. Review the delivery attempt in Telnyx. A 401 suggests checking the public key, clock and reverse proxy. A 400 can mean the receiving number is missing. A successful response can also acknowledge an ignored duplicate, a different destination or a delivery receipt.

Incoming texts enter the inbox and existing SMS recipe handling. This does not retrieve historical texts, download media or change the outbound SMS provider.

## 24. WhatsApp

Open **Inbox → WhatsApp** to view logged WhatsApp conversations matched by UK/E.164 phone number to contacts and properties. A message you send yourself goes when you press Send, unless **Settings › Message approval** says to ask first. One written through the API with the automation token always waits as a `message` approval (`action: send_whatsapp`).

- **Inbound webhook:** `POST /api/whatsapp/webhook` accepts both generic n8n JSON (`{ from, to, body, sender_name, wa_message_id, property_id }`) signed with `X-Webhook-Secret` and Meta WhatsApp Cloud API payloads signed with `X-Hub-Signature-256` (`WHATSAPP_APP_SECRET`). `GET /api/whatsapp/webhook` answers Meta's `hub.challenge` using the configured verify token.
- **Outbound transport:** Choose **n8n webhook** (POSTs `{ to, body, approval_id, contact_id, property_id }` to your configured URL) or **Meta WhatsApp Cloud API** (uses `WHATSAPP_ACCESS_TOKEN` from server env and your Phone Number ID). Access tokens are never stored in the database.
- **n8n workflows:** import [Receive](../connectors/hermes-workshop/n8n-whatsapp-receive.json) and [Send](../connectors/hermes-workshop/n8n-whatsapp-send.json). One Header Auth credential, named `X-Webhook-Secret` with the Webhook secret from **WhatsApp → Setup** as its value, goes on both **Send to NectarOS** and **Approved reply**. **WhatsApp message** takes a WhatsApp OAuth credential (Meta App ID and App Secret) and needs a public https address for n8n (`N8N_WEBHOOK_URL`, or `WEBHOOK_URL` before n8n 2.30). Expose only paths matching `^/webhook/.*/webhook$`. **Send WhatsApp** takes a WhatsApp API credential, and you pick the sending number. Paste the Production URL of **Approved reply**, starting with n8n's home address, into Setup.
- **24 hours:** Meta only delivers a free-text reply within 24 hours of the person's last message. It can accept a late one and drop it afterwards, and NectarOS isn't told, so it still shows as sent.
