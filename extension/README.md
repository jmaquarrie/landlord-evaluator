# NectarOS deal capture (Chrome extension)

Click the NectarOS button on a property listing and it reads the page into a short form. Check the
fields, add notes, and save: NectarOS creates a **Lead** deal (or, if the listing is already a deal,
records the new asking price). It works on Rightmove, Zoopla and OnTheMarket, and on most estate
agent websites.

![The popup after saving](screenshot.png)

## Install (about two minutes)

1. Get the folder onto the computer that runs Chrome: download the repository (Code > Download ZIP
   on GitHub, then unzip) or `git clone` it. You only need the `extension` folder.
2. In Chrome, open `chrome://extensions`, switch on **Developer mode** (top right), click
   **Load unpacked** and pick the `extension` folder.
3. Pin it: click the jigsaw icon in the toolbar, then the pin next to **NectarOS deal capture**.
4. Right-click the NectarOS button > **Options** (it also opens from the popup's **Settings** link):
   - **NectarOS address**: `http://192.168.1.152:8787` at home, or your own domain such as
     `https://app.example.com` to use it anywhere, then **Save and test**. Chrome asks once to let the extension reach that address: allow it.
   - **Sign in** with your NectarOS email and password. If two-step sign-in is on, a box
     for the code from your authenticator app appears next. Only owners can add deals. The password is
     not stored; the extension keeps a 30-day sign-in on this computer. Or paste the server's
     `API_TOKEN` under "Use the automation token instead" (never expires).
5. Open any listing and click the NectarOS button.

Edge and Brave take the same folder (`edge://extensions`, `brave://extensions`).

**Updating:** replace the folder with the new one, then click the reload arrow on the extension's
card in `chrome://extensions`. Settings are kept.

## Using it

- Fields the page didn't give are highlighted yellow. Everything is editable before you save.
- **Zoopla and OnTheMarket hide the full postcode.** The popup offers the postcode nearest the
  listing's map pin (from postcodes.io, free); it's an estimate, so check it.
- **Nation** is set from the postcode (stamp duty differs in Wales and Scotland). Check it near a border.
- If the listing is already in NectarOS the popup says so, with a link. Saving again records a new
  asking price and adds the "price reduced" signal when it dropped.
- Signals such as "no onward chain" or "needs modernisation" are picked up from the description
  by NectarOS, the same way as for alert emails.
- **Open the deal** opens it in NectarOS so you can run the numbers.

### In Gmail: contacts and companies

![The popup in Gmail](screenshot-gmail.png)

Open an email in Gmail and click the NectarOS button. The popup lists the people in the conversation
(newest sender first, never you) and reads the chosen person's signature from their newest message:
name, job title, phone (mobile first; an office number goes to the company), company name, website and
address. Check the fields and click **Push to NectarOS**:

- The **contact** is added, or, if that email address is already a contact, only their blank fields
  are filled. A "New" or "In NectarOS" tag shows which before you push.
- The **company** is added and linked to the contact. Colleagues on the same domain are linked to the
  same company. Untick **Company** to skip it.
- Personal addresses (gmail.com, hotmail.co.uk, btinternet.com…) get no company. The list is in
  NectarOS under Settings > Rules > **Contacts from email**. "Add one anyway" lets you type one in.
- **Also save this email to their timeline** logs the message on the contact (as before), and
  **Push future emails** adds them to the addresses Hermes/n8n reads into the NectarOS inbox.

It works wherever Chrome can reach the address you set: a home network address only at home or over
your VPN, your own domain anywhere.

**A domain behind Cloudflare Access** (or another sign-in page): the extension uses this browser's
own pass, so open the domain in Chrome and sign in there first. When that pass runs out the extension
says so, with a link to sign in again.

## Troubleshooting

| Message | Fix |
| --- | --- |
| Can't reach NectarOS at … | Check you're on the home network and the server is up (`http://192.168.1.152:8787/api/health` should show `{"ok":true}`). |
| … has its own sign-in page | Click **Sign in there**, sign in, then try again. |
| Something answers …, but it isn't NectarOS | The address is wrong. Copy it from the browser's address bar with NectarOS open. |
| Chrome needs your OK to reach … | Click **Allow**. You changed the address, or the permission was removed. |
| Enter the code from your authenticator app | Type the six figures, or a recovery code. Each code works once. |
| Sign in first / Session expired | Sign in again in Options (sign-ins last 30 days). |
| Only an owner can do this | Sign in as an owner, or use the automation token. |
| Couldn't read this page | Chrome doesn't let extensions read its own pages (`chrome://`, the Web Store). Use a normal listing page. |
| Fields mostly blank | The site has no listing data the extension knows. Fill them in by hand; it still saves the link. |

## How it works (for whoever maintains it)

- Manifest V3, no build step, no background worker. Files: `popup.*` (the form), `options.*`
  (address and sign-in), `settings.js` (storage and API calls), `scrape.js` (the readers),
  `signature.js` (contact and company from an email's text; tests in `test/signature.test.js`).
- Permissions: `activeTab` + `scripting` (read the current tab only when you click the button),
  `storage`, `api.postcodes.io`, and the NectarOS address as an optional host permission asked for
  in Options. Settings live in `chrome.storage.local`, never synced.
- `scrapeListing()` in `scrape.js` runs in the page (`world: 'MAIN'`) and must stay
  self-contained. It reads, in order:
  - **Rightmove**: `window.__PAGE_MODEL.data`, a flattened JSON array (each object's values are
    indexes into the array; `h(0).propertyData`). Older pages used `window.PAGE_MODEL.propertyData`.
    Postcode = `address.outcode + incode`. Checked on a live listing 2026-12-15.
  - **Zoopla**: JSON inside the page's scripts (`"tenure"`, `"numBedrooms"`, `"sizeSqft"`,
    `"branchName"`, `"epcRating"`, `"location":{"coordinates":…,"outcode"}`) plus JSON-LD
    `RealEstateListing` for price and description. Only the outcode is published; other postcodes
    in the scripts belong to nearby places, so don't read them. Checked 2026-12-15.
  - **OnTheMarket**: `__NEXT_DATA__` > `props.pageProps.initialReduxState.property` (`priceRaw`,
    `keyInfo` for tenure, lease and council tax, `epc.rating`, `agent.name`, `location`). Checked 2026-12-15.
  - **Any site**: schema.org JSON-LD (`RealEstateListing`, `SingleFamilyResidence`, `Offer`…),
    then Open Graph and the title, then the visible text (postcode, £ price, beds, tenure, lease,
    sq ft / m², EPC, council tax).
- It sends `POST /api/intake/listings` with `via: 'extension'` and checks
  `GET /api/intake/listings/match` first (see `docs/ARCHITECTURE.md`). Deals are matched by portal +
  listing id, then link, then address + postcode.
- **Gmail** (`scrapeGmail()`): each expanded message is `.adn`, its sender `.gD[email]`, recipients
  `.g2[email]`, body `.a3s`, date `.g3[title]`, subject `h2.hP`; the signed-in address comes from the
  tab title. The popup calls `GET /api/email/capture-contact` to see what's there and
  `POST /api/email/capture-contact` (then `/api/email/clip` for the email) to save. The sample page
  `test/gmail.html` copies Gmail's markup: if Gmail changes its class names, update both.
- When a portal changes its page, fix its block in `scrape.js` and check on a live listing. The
  end-to-end check runs the real popup against a local server and the sample pages in `test/` (two agent sites and a Gmail conversation):

  ```bash
  npm run server &               # in-memory API on :8787
  node extension/test/e2e.mjs    # needs Playwright + Chromium; SHOTS=dir saves screenshots
  ```
