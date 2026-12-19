# Deploy and roll back 2.1.0

## Shared store layouts in 2.1.4

Apply [the store layout migration](../supabase/migrations/20261219140601_household_store_layouts.sql) to the Shopping List project before publishing the frontend. Verify household row access and the Realtime publication. If the frontend needs to roll back, revert the 2.1.4 release and leave the new table in place to preserve layouts for phones still using 2.1.4.

## Deployment

1. Preserve the production Git commit and a Git bundle. Export the live public schema and deployed Edge Functions to private storage. The 2.0.5 baseline is `3658743cf9002c89068d4228c0d6f558b9a76ab4`. Its deployed functions were `lounge-ai` 31 and `google-calendar-oauth` 5.
2. Run `npm ci`, `npm test`, `npm run test:browser` and `git diff --check`. Run Supabase security and performance advisors.
3. Apply the [versioned SQL migration](../supabase/migrations/20261129213105_shopping_offline_and_list_sharing.sql) to project `vzyllteamuhvbgmoyfgr` with a linked CLI or authenticated Supabase migration integration. Production records it as `20261129213105`. Verify the shopping RPCs, category RPC, publication entries, RLS and authenticated-only privileges. Old clients can continue to write shopping items during rollout.
4. Publish the reviewed branch to `main`. Verify Pages, HTML version, service worker, manifest and versioned scripts. Update both phones before using per-list sharing.
5. Run post-release advisors and verify the deployed function versions. This release requires no Edge Function deployment, new secrets or paid resources.

The PostgreSQL fixture uses the relevant production table, trigger and RLS definitions. Playwright runs the app, auth client and service worker against an isolated PostgreSQL-backed API fixture. Hosted Realtime, Google authorisation, provider responses and physical iOS and Android PWAs require device checks.

## Rollback

If the frontend needs rolling back, let any 2.1.0 clients confirm their pending operations where possible. Revert the release commit on `main` and wait for Pages. Keep the additive SQL installed so clients still on 2.1.0 can finish replaying saved operations. The 2.0.5 frontend uses legacy sharing. Reapplying 2.1.0 on the same browser profile resumes any remaining queue.

For database remediation, preserve the new receipts and share records. Use the private schema backup to restore affected function definitions, permissions, policies, and publication membership in a forward migration after clients have drained their queues. Dropping the new tables would remove the retry and sharing history. The Lounge and Calendar functions require no rollback for this release.

## Phone checks

- Update both phones and open two lists online. Put one phone in airplane mode. Tick and untick items in Shopping Mode, change a quantity and category, and add and delete an item.
- Close and reopen the PWA offline. Check the pending count and changes, then reconnect and watch the count clear. Check that the other phone shows the same results.
- Share two lists, like one and dismiss the other. Switch and reopen the app. Share the dismissed list again and check that only the recipient gets the new prompt.
- Open Menu, Favourites, Calendar and Lounge. Send a normal Lounge message to check the conversation on both phones.
