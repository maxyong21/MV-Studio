# WhatsApp follow-ups

**Customers → WhatsApp follow-up** in the admin. Paste businesses with their mobile numbers, and each one gets an "Open WhatsApp" button with your message already written. You press Send in WhatsApp.

## Why it does not send by itself

WhatsApp can only send automatically through the paid Business API, and the first message to anyone must be a template Meta has approved. Meta also forbids messaging people who have not agreed to hear from you. Tools that drive WhatsApp Web automatically break WhatsApp's terms and get numbers banned. One click per business, sent by you, avoids all three.

## Setup

Run `supabase/migrations/20261203_whatsapp_followups.sql` in the Supabase SQL editor. It is safe to run twice. Then deploy the frontend. No function to deploy.

Until the SQL is run, the page still works, but "I sent it" is remembered only in that browser, and the page says so.

## How to use it

1. Choose English, BM or 中文 and check the message. `{{business}}` becomes each business name and `{{sender}}` your name. `*text*` is bold in WhatsApp.
2. Paste one business per line, for example `Key2Win Tuition Centre <012-345 6789>`. A comma or space before the number also works.
3. Press **Open WhatsApp**. The chat opens with the message written. Press Send in WhatsApp.
4. Come back and press **I sent it**. Press Undo if you did not send it after all.

## Phone number checks

| Number | What happens |
|---|---|
| Mobile (010–014, 016–019, 011) | Ready. |
| Outside Malaysia (+65 …) | Ready, with a note to check the country code. |
| Landline (03, 04–07, 09, 082–089) | Alert. The button stays off until you tick "this number uses WhatsApp". |
| 015 internet line, 1-300 / 1-800 | Alert, the same as a landline. |
| Letters, too short, too long, no leading 0 or +60 | Alert. No button. |
| Same number twice in the list | Alert on the second one. No button. |
| Messaged before (by anyone in the team) | Alert with the date. The button stays off until you tick "message again anyway". |
| No business name | Alert. No button. |

A broken message (an unknown placeholder such as `{{company}}`, or an empty message) switches every button off until it is fixed.

## Fallbacks

- **WhatsApp does not open:** "Copy message" copies the text, and the number is shown to start the chat yourself.
- **The database refuses "I sent it":** the send is kept in that browser instead, and you are told.
- **History cannot be loaded:** a Retry button appears, and you can still send.

## Limits and privacy

- Send at most about 15 a day from a new number. The page warns you from 15.
- Only administrators can read or record follow-ups, and only in their own name. With the second sign-in step on, a password-only session sees nothing.
- The message and your name stay in your browser. The pasted list and any on-device history are removed when you sign out.

## Files

- `src/admin/whatsapp-followup.mjs`: number checks, list reading, message and link building.
- `src/admin/WhatsappFollowup.jsx`, `whatsapp-followup.css`: the page.
- `tests/whatsapp-followup.test.mjs`: the rules and the database permissions.
