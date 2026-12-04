# Demo script for the submission video (Thu 7 Jan 2027)

> **DRAFT: not the author's narration.** The "Say (draft)" column is placeholder wording to show
> timing and content. Sai rewrites every spoken line in his own words before recording; the
> challenge rules do not allow AI-generated narration. Do not publish or read this text as is.

Rules to follow: under 2 minutes, public on YouTube, **Sai explaining in his own voice**
(not AI-generated narration), shows one real interaction end to end. Target 1:50 so there is slack.
The words below are a draft for Sai to rewrite in his own words; read it aloud once and cut what
does not sound like you. Everything on screen is synthetic.

**Before recording:** run `npm run e2e` (must be green), start all origins, open the asker in a clean
browser profile, clear the disclosure ledger, have the vendor's status page open in a second tab.
Screen at 1080p, browser zoom 125%, notifications off. Record the real run once without pausing.

| Time | On screen | Say (draft) |
|---|---|---|
| 0:00 | Vendor status page: all green. Then the asker's dashboard with a wrong-looking `notional` column | "Our data feed's status page says everything is fine. Our numbers say otherwise. Status pages answer 'is it down?' Common Cause answers 'is it wrong?'" |
| 0:15 | Asker page: type "notional looks 1000 times too big since last night". The query card appears: field notional, deviation unit shift, 72 h baseline | "I describe the symptom. The model only picks values from a fixed list. My code builds the question, one yes/no question, no free text, so nothing else can leave my browser." |
| 0:30 | Consent cards for the first responder and the first tally (click through quickly), ledger filling | "Every site I contact asks my permission first, and the ledger records the exact bytes sent to each one." |
| 0:42 | Receipts arriving for 7 companies; count appears: "4 of 7 saw it too" | "Seven other customers answer. Each splits its answer into two encrypted shares for two tally servers. My browser gets back only receipts, never anyone's answer. I get one number: four of seven." |
| 1:02 | Click one ledger row to show the request body; show a receipt (no answer in it) | "Here is exactly what went out, and what came back: a receipt, not a yes or a no." |
| 1:12 | Changelog panel: vendor v2.3.0, 02:05; anomalies from 02:10; "likely cause" badge | "Then my agent reads the vendor's raw changelog. Version 2.3.0 shipped at 02:05, and the anomalies start at 02:10. The vendor changed the unit and did not say so." |
| 1:25 | Filing card: destination vendor, arguments shown, idempotency key; click Confirm; incident id appears | "With my consent it files one joint incident on the vendor's site: count only, never who said yes. If the connection drops, it will not retry by itself; a resend with the same key can't create a duplicate." |
| 1:40 | README threat-model section, then `kit/test-kit` conformance output green | "I run all of these companies and both tally servers, so this demonstrates the protocol, not a real split of operators; collusion, fake companies and lying peers are limits I name in the README. The query schema and a conformance test kit are open source so other sites can join." |
| 1:52 | Title card: Common Cause, repo URL | "Common Cause." |

## Shot list and checks

- Capture the asker window, not the desktop. Hide bookmarks and tabs unrelated to the demo.
- If the live run is slow, record the run once and speed up only the waiting, never the narration.
- Do not show any key entry (BYOK) on screen. If a model key is used, enter it off camera.
- Do not claim: "private from me", "DAP-compatible", "production ready", "proves the vendor is wrong".
  Do say: "demonstrates the protocol", "synthetic data".
- Final check: video length under 2:00, public link works logged out, repo link in the description.

## No-key fallback (if the model is unavailable on the day)

Use the asker's no-key mode: the same query is built from three drop-downs (field, deviation,
baseline). Say so on camera: "No model key needed: this form builds the same query." The rest of the
script is unchanged.
