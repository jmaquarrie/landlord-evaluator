# Deal research and map

Use **Settings › Deals** to run a saved search. Use **Deals › Deal inbox** to review
what it found. **Deals › Pipeline › Map** shows existing deal cards, including those you
choose to create from the inbox.

## Set up one search

1. Sign in as the owner on a server backed by PostgreSQL. Under **Settings › Hermes chat**,
   connect a dedicated Hermes profile with read-only web search and browsing. A lighter
   profile can handle sourcing while another handles chat. Check the profile's enabled
   tools in Hermes and leave out shell, private files, messaging and write-capable tools.
   A prompt alone cannot restrict an agent's permissions. See the
   [Hermes API server guide](https://hermesagent.com/docs/user-guide/features/api-server).
2. In **Settings › AI and Hermes**, check the monthly cap and prices for the chosen
   model. Each website uses a separate call. Usage is recorded as `deal-research`.
   The cap checks recorded spend before each paid call. A call can take you past the
   cap and providers may omit usage or charge separately for search tools.
3. Choose **Deal research › + New search**. Enter a name, full UK postcode and radius in
   miles. Choose websites or paste public HTTPS search pages. Use sites you have permission
   to search, without login links, private tokens or personal information in the URL.
   The selected agent receives the URL, search criteria, postcode, date and result limit.
   It may send queries to its own web providers.
4. Set asking price, property types, bedrooms, bathrooms, days on market and current EPC
   bands. Leave an optional limit blank to accept any value. Set minimum and maximum equal
   for an exact number. For example, for a 2–3 bed terrace up to £125,000, set those limits,
   select Terraced and leave other types clear. If you accept EPC A–C or an absent rating,
   select A, B and C and tick **Ignore if not found** for EPC only. A known D still fails.
5. Choose the research agent, number of results per site and repeat interval. Save with
   automatic runs off and try **Run now**. Inspect **Latest run** and check a few original
   listings. Use **Edit** to schedule a first run. **Duplicate** copies the criteria and
   leaves the new postcode blank, with the new schedule off. Each search is independent.

## What happens during a run

- The API checks for due searches every 30 seconds, even with your browser closed.
  On a direct Debian install this runs inside the same Node service as NectarOS. There is
  no extra daemon or cron entry. The first time uses the browser's local time. Repeats
  are elapsed intervals from that time, so the clock time can shift at daylight saving.
  After downtime the server runs a due search once and skips missed intervals.
- Saving, pausing or archiving a running search invalidates its results. Work already
  started on the provider may still be billed. A database claim prevents two copies
  of the same search from running concurrently. A hard stop can leave a claim for up
  to 15 minutes. The default limit is three minutes per site unless changed in Settings. Edit **Minutes per website**
  to choose 1–30 minutes. Progress appears while each site runs.
- When the gateway advertises [Hermes runs](https://hermesagent.com/docs/user-guide/features/api-server),
  the server submits once per site and polls its status, retrying temporary read failures.
  Older gateways use chat completions, which may hit shorter proxy timeouts. If a site
  times out, try a public search results URL, reduce the result limit to 3–5 and check
  that the agent can browse that page. If the site blocks access, use another permitted
  source. **Retry failed sites** makes new calls only for errors in the latest run of the
  current search version. The button shows the longer limit for timed-out sites only
  (twice the saved minutes, capped at 30). Other errors keep the saved limit. Scheduled
  searches and the original search settings are unchanged.
- For bare Rightmove, Zoopla and OnTheMarket homepages, NectarOS suggests a postcode
  results page for the agent to verify. The portal radius may round up to the next option.
  The saved radius and evidence checks still apply. Custom URLs take precedence.
- Open the run log to see why listings were filtered. A missing value means a required
  field could not be verified. One listing can fail several filters. Copy log includes
  reasons even for completed sites in older runs where the counts were saved.
- Nobody is there to answer when Hermes asks for permission, for example to run code. NectarOS
  always says no, up to five times for each site, and lets the agent carry on with its web tools.
  It never grants anything. If the site then fails, the report says what was asked for. To stop
  the requests, turn off terminal and code execution for that profile's API server:
  `hermes tools disable terminal code_execution --platform api_server`, then restart its gateway.
- Run reports separate sites reporting no matches from blocked sites, failures, invalid
  records, duplicates and filter rejections. Each result needs a public listing URL on
  the chosen host, an address and a short reported excerpt. NectarOS applies the rules
  locally. Hermes supplies the evidence, including whether it checked the site. It may
  miss listings or make mistakes. Always check the source before relying on a result.
- Where possible, distance is the straight-line distance between postcode centres.
  If the listing lacks a usable postcode, a distance explicitly reported from the
  selected search centre can be used. Ignoring missing distance can include homes
  outside the radius. A failed lookup is reported. If the search centre itself cannot
  be located, the search stops. Time on market uses the original listing date when
  available, or the advertised number of days at the last check.
- To suspend automatic runs server-wide, set `DEAL_RESEARCH_WORKER=off` in the service
  environment and restart the app. Manual searches remain available. Leave searches
  paused when testing a restored database. Never point a second test instance at live
  credentials. See [server operations](OPERATIONS.md).

## Decide what to keep

Open **Deal inbox** from Today, Deals or a search report. Filter by search and open
**Why this matched** to inspect the limits at discovery, missing fields, reported
excerpt, source links and price changes. A strong URL or numbered address and postcode
match can link several searches to a single item. Dismissed results stay dismissed
until restored. The inbox also keeps your shortlist and links to converted deals.

**Convert to deal** creates one Lead. If a matching deal has already arrived by another
route it opens that deal without replacing its figures. A fresh Lead carries the source,
listing details and history. Check **Notes and offers** for missing information. Enter
the price, rent, value after works, works cost and time to refinance in **BRR** before
using the purchase plan. A real zero for works is valid. The inbox never makes an
offer, contacts an agent or creates a purchase for you.

Owner sessions can manage searches and review candidates. The automation token can
read research but cannot edit searches, start runs or convert items. The optional
Hermes MCP connector exposes the read-only `research_inbox` tool for reviewing matches
in chat. Restart that connector after updating the code if you use it.

## Explore the pipeline

Switch **Board / Map / Table**. Filter by stage or passing deals. Hover, focus or tap a
marker for the stage and deal details, then open the card. A count groups deals at the
same point. Use the list below the map to find an individual card or fix a missing
postcode. Pins are approximate and never identify an exact front door.

The map works in browser-only mode. On opening it, uncached postcodes are resolved
through [postcodes.io bulk lookup](https://postcodes.io/docs/api/bulk-postcode-lookup/)
in batches of up to 100. The browser requests map tiles for the visible area from
OpenStreetMap. The requests exclude deal notes, prices and addresses. Keep attribution
visible and follow the [tile use policy](https://operations.osmfoundation.org/policies/tiles/).
For self-hosted OpenStreetMap tiles set `VITE_DEAL_MAP_TILES` to your HTTPS template
containing `{z}`, `{x}` and `{y}` before building. The other views still work offline.
