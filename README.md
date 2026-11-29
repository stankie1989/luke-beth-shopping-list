# Luke & Beth Shopping List — 2.0.5

## Urgent sharing notification compatibility hotfix

Based on the supplied 2.0.4 GitHub snapshot (commit c9ca5fa028eea722cdfeeee3e19ddb03e9e6a62b).

- Only the intended recipient may see or approve an outstanding incoming share.
- A dismissal is saved locally per household, user and share ID; refreshing or switching lists does not clear it. A new share ID can show a new notification.
- Legacy household-wide share/approval controls are temporarily restricted to the oldest shared list named Shopping List (case-insensitive). Other lists remain usable and live synced; approval controls are hidden. If that main list is renamed or made private, approval controls are unavailable until a shared list with the original name exists.
- Corrected compact status labels and guarded sharing/approval actions.
- Version, asset query strings, manifest and service-worker cache bumped to 2.0.5.
- No SQL or Edge Function changes. Keep the existing Supabase deployment (including the Wallace acknowledgement hotfix, if still installed).
- Existing historical share records are household-wide and cannot be reliably assigned to a list; old records are displayed only on the main list. Changes in other lists can still invalidate legacy approvals. Full per-list approval tracking requires a coordinated future migration. Dismissal is device-local; re-sharing is needed to present a dismissed prompt again.

## Install
Upload and replace app.js, index.html, sw.js, manifest.webmanifest and README.md at the repository root in one GitHub commit. Do not delete other files. Open the app on both phones and apply the update prompt. Keep 2.0.4 as a rollback point. No Supabase changes are needed.

## Verify on both devices
- Sender never sees their own approval banner; recipient sees a pending valid share on the main list only.
- Dismiss, switch lists and reopen; the same share stays dismissed on that device. A fresh share can show again.
- Birthday/private lists never display legacy share controls; items still sync.
- Recipient can like a fresh current-version share; sender sees approved status. Changes invalidate approvals using existing household-wide rules.
- Check Lounge, Menu and Shopping Mode, which are otherwise unchanged.

Automated syntax and focused UI-state checks are performed locally; live two-device verification remains outstanding.

## Historical README (1.9.5; retained for reference only — do not follow its old deployment instructions)

# Luke & Beth Shopping List — 1.9.5

## Lounge character behaviour patch

Patch release built from 1.9.4. Existing app functionality, 300-request development allowance, 8-second cooldown, Lounge history loading, household context and menu behaviour are retained.

### Changes
- Direct Gromit address is now recognised when his name appears at the beginning or naturally at the end of a message, including questions such as “Do you like the rain, Gromit?” and “Fancy some cheese, Gromit?”.
- “Where's Gromit?” remains a location question for Wallace and does not invite Gromit to respond.
- Occasional Gromit appearances now use a genuine random selection rather than a deterministic message hash.
- The suitable-moment vocabulary is broadened to include everyday subjects such as rain, walks, cheese, biscuits, dogs and cosy household moments.
- Gromit remains optional and silent, with the existing spacing gate retained to prevent repeated appearances.
- Visible app version and CSS/JS asset query strings updated to 1.9.5.
- Service-worker cache bumped to `luke-beth-shopping-v115`.
- No new SQL migration is required.

### Supabase deployment
1. No new SQL migration is required. Keep the existing 1.9.1 usage migration installed.
2. Replace the existing `lounge-ai` Edge Function with the complete `supabase/functions/lounge-ai/index.ts` supplied separately in the ChatGPT conversation, then deploy it. It retains the 300-request rolling 24-hour allowance and 8-second cooldown.
3. Keep the existing secrets: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEYS` (or legacy `SUPABASE_ANON_KEY`), `SUPABASE_SECRET_KEYS` (or legacy `SUPABASE_SERVICE_ROLE_KEY`), and `GEMINI_API_KEY`.
4. Upload the contents of this ZIP to the existing frontend hosting location, replacing the previous frontend files.

### Testing status
- ZIP archive integrity and frontend JavaScript syntax should be checked before release.
- Not deployed or end-to-end tested against the live Supabase project.
- The 300-request allowance is intended for development testing; review and reduce it before considering the app production-final.
