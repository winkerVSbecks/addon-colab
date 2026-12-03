/**
 * Long review comments for the comment UI's stories: 3–4 paragraphs each, as a person or an agent
 * writes them in a real review, and one long unbroken URL.
 */

export const LONG_USER_COMMENT = [
  'The checkout summary reads well on desktop, but on the small mobile viewport the order total drops below the fold and the Pay button sits right against the bottom edge of the card. On a 568px-tall screen I have to scroll to see what I am about to pay, which is the one number that should never be hidden.',
  'I compared it with the cart page: there the total is pinned above the button and the line items are 12px apart, not 8px. Could the summary use the same spacing tokens so the two pages feel like one flow? It would also fix the cramped look of the tax row.',
  'The discount row is confusing too. It shows a negative amount in the same colour as the prices, so at a glance it reads as an extra charge. The design file uses the positive green for discounts, with the code in a muted label after the amount.',
  'Last thing: the Edit links next to each section are 11px and hard to hit on touch. Our guideline asks for a 44px target, so either the whole row becomes the link or the link gets padding. I would rather keep the row static and pad the link.',
].join('\n\n');

export const LONG_AGENT_REPLY = [
  'I made the changes in CheckoutSummary.tsx and the Summary stories. The total and the Pay button now sit in a footer that sticks to the bottom of the card, so on Small mobile both stay in view while the line items scroll above them.',
  'Line items use space-3 (12px) between rows, the same token as the cart page, and the tax row has the same height as the others. I left the 8px gap inside each row (label to amount), since the cart page does that too.',
  'Discounts now use the positive text colour, with the code after the amount in a muted label, as in the design file. I also gave the amount a leading minus sign that screen readers announce as "minus", because the colour alone did not say it was a discount.',
  'The Edit links keep their 11px label but now have 12px of padding all round, which makes the target 44px tall. Can you check the Small mobile story again and tell me whether the footer looks right to you?',
].join('\n\n');

export const LONG_DRAFT = [
  'Thanks, this is much better. The sticky footer works on Small mobile and the total never leaves the screen, even with ten line items.',
  'Two small things before I resolve it. The footer has no top border in the dark theme, so the line items seem to slide under the total without any separation; the light theme has the border. And the Pay button is still full width on tablet, where the design has it at 240px aligned right.',
  'Could you also add a story with a very long product name? The names in the cart can be 80 characters or more, and I want to see how the line item wraps next to the price before we ship this.',
].join('\n\n');

/** One unbroken 500-character link, as pasted from a trace viewer or a CI log. */
export const LONG_URL = `https://ci.example.com/acme/storefront/runs/48213/trace?token=${'eyJydW4iOjQ4MjEzLCJzdGVwIjoicGF5'.repeat(14)}`;

export const URL_COMMENT = `The visual diff on CI shows the footer overlapping the last line item. Trace: ${LONG_URL} (open it in a new tab, step "pay-button").`;
