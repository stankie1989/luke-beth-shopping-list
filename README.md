# Luke & Beth Shopping List 2.1.4

A mobile-first household PWA with Supabase Auth, Postgres, Realtime and Edge Functions. [Open the app on GitHub Pages](https://stankie1989.github.io/luke-beth-shopping-list/).

## Shopping offline

Under Settings → Stores, add a store and use the up and down buttons to arrange its categories. The layout is shared with your household. Existing device layouts are imported the first time each phone connects after updating. If a store name already exists in the household, the shared copy takes precedence. After that, cached layouts are available offline and editing shared layouts requires connectivity. Shopping Mode remembers the selected store on each device. Choose Default order to return to the usual display. New categories are appended, while renames and deletions update shared layouts.

Load your lists online at least once on each phone. The app and previously loaded lists then work offline in the same browser or installed PWA. Ticks, unticks, additions, deletions, quantity changes and item category changes are saved to IndexedDB before they appear as saved. Reopen the app with a usable connection and leave it open until the pending count clears. An offline restart uses the existing session and that account's saved data.

Quantity buttons apply increments and decrements. Changes to different fields merge. Competing assignments to the same field follow server commit order. Deletion takes precedence over later edits to that item. Concurrent adds of the same normalised name resolve to one item. Changes that lose access to their list stay queued and are flagged for attention.

Clearing site data clears unsent operations. The browser or operating system can also evict local storage. List management, household category definitions, meal planning, Calendar and Lounge need connectivity.

## Sharing

Each shared list has its own version, share events, likes and dismissals. Only the intended recipient gets a review notification. A dismissal synchronises to the recipient's account. A later share can generate a new notification. Edits to another list cannot invalidate a like. Household-wide approval rows are retained for compatibility and retired from the new frontend. Use 2.1.0 on both phones for per-list sharing.

## Development

Run `npm ci`, `npm test` and `npm run test:browser`. The browser tests use installed Microsoft Edge by default. Set `SHOPPING_TEST_CHROMIUM=chrome` for Chrome. Tests use local fixtures. See the [changelog](CHANGELOG.md) and [deployment and rollback instructions](docs/deployment.md).
