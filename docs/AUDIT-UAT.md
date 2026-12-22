# Audit 0.2.0: owner checks

Use a test property and your own email address as the agent's. Leave real approvals alone.

## Before relying on it

- **Version workflow** After a merge to main, check Actions › Version runs. If it says "startup failure", check Settings › Actions › General: Actions allowed, and workflows allowed to write.
- **Vapi** Settings › Recipes & calls › Providers. Make one test call. The webhook should say delivered, and the call should appear once after a sync.
- **Do not call** On a test call, let the assistant say "do not call" and don't repeat it. The contact stays callable. Then ask it not to call you again. The contact is blocked.

## Repairs

1. Email a repair from the agent's address. Approve opening the project.
2. Repair progress shows a quote request to approve. Send it. Nothing else is sent.
3. Reply with one price. You get an accept message naming the price and your limit. Send it.
4. Reply "the work is completed" with no photo. It asks for photos. Send one.
5. Send an invoice above the quote. The project, Today and the bell all say so.
6. Record or fetch the matching payment. The job closes and the property's Activity shows the outcome.

Also try a quote with two prices: it should ask you, not choose.

## Look and feel

- Phone and desktop: Today, Inbox, Portfolio, Work and Finance open from the bottom bar or sidebar.
- Hidden menu items are still hidden. A custom order starts again once.
- Open Actions on a deal, contact, property and recipe. They look and close the same way.
- In headers and dialogs the orange button is last. Approve is still before Reject.
