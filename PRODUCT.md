# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
People trying to cut down how many nicotine pouches they use, or how strong the pouches are. The owner is one of them. They log on a phone, usually when putting a pouch in or taking it out, and sometimes later to record one they missed.

## Product Purpose
Pouch Tracker (the app is branded "Trail") tracks pouch use, shows what it does to the body, and steps use down toward zero. The flow is: track, understand the impact, coach a decrease, quit. Logging is the input to everything else, so it has to be fast and low-effort or the rest of the app has no data.

## Positioning
Repository-derived, not yet confirmed by the owner: the app estimates blood nicotine in ng/mL with a range, from the pouch's strength and time in mouth, using published release curves. It shows the level against the user's own usual level and explains the effect system by system, with sources.

## Operating Context
Installed to the phone home screen as a web app and used offline. Data is one browser on one device, with manual backup and import. The logging flow covers:
- Logging a pouch in and out (now).
- Logging a pouch retroactively (an earlier time).
- Editing or deleting an entry, and the day's log.
- Prompts: "Still in?" and the check-in ("Have you had none?").
- Craving logging ("I'm craving"). The owner expects this to be rarely used.

## Capabilities and Constraints
- Local-only: no network calls in normal use, no accounts, no payments, no monetisation. The earlier payment flow experiments are abandoned.
- Data compatibility: existing entries, settings and cravings stored in the browser, and existing backups, must keep working.
- Seen in the repository, not stated as constraints by the owner: no build step (plain HTML, CSS and JS), offline support through a service worker.
- Open: what specifically is clunky in the logging flow. To be found by critique.

## Brand Commitments
Name "Trail", with the logo at `icons/logo.svg`. No other voice or identity commitments recorded.

## Evidence on Hand
`README.md` documents screens and storage. `learn.js` holds the Learn screen text with study sources. No user research, analytics or testimonials exist and none should be invented.

## Product Principles
- Logging must cost as little effort as possible, because every other feature depends on it.
- Show what the owner needs to act on now; keep history and edits reachable but out of the way.
- Rare flows (cravings, retroactive edits) must not slow down the common one (pouch in, pouch out).
- User data stays on the device and stays readable by future versions.

## Accessibility & Inclusion
No standard or specific needs established.
