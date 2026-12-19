# Luke & Beth Shopping List 2.1.3

A mobile-first household PWA with Supabase Auth, Postgres, Realtime and Edge Functions. [Open the app on GitHub Pages](https://stankie1989.github.io/luke-beth-shopping-list/).

## Shopping offline

Under Settings → Stores, add a store and use the up and down buttons to arrange its categories. Select the store in Shopping Mode to remember that order on this device. Choose Default order to return to the usual display. Store profiles and the selection are saved in the account's local IndexedDB record and do not follow other devices. New categories are appended to the saved order. Renaming or deleting a category in this app updates the local orders.

Load your lists online at least once on each phone. The app and previously loaded lists then work offline in the same browser or installed PWA. Ticks, unticks, additions, deletions, quantity changes and item category changes are saved to IndexedDB before they appear as saved. Reopen the app with a usable connection and leave it open until the pending count clears. An offline restart uses the existing session and that account's saved data.

Quantity buttons apply increments and decrements. Changes to different fields merge. Competing assignments to the same field follow server commit order. Deletion takes precedence over later edits to that item. Concurrent adds of the same normalised name resolve to one item. Changes that lose access to their list stay queued and are flagged for attention.

Clearing site data clears unsent operations. The browser or operating system can also evict local storage. List management, household category definitions, meal planning, Calendar and Lounge need connectivity.

## Sharing

Each shared list has its own version, share events, likes and dismissals. Only the intended recipient gets a review notification. A dismissal synchronises to the recipient's account. A later share can generate a new notification. Edits to another list cannot invalidate a like. Household-wide approval rows are retained for compatibility and retired from the new frontend. Use 2.1.0 on both phones for per-list sharing.

## Development

Run `npm ci`, `npm test` and `npm run test:browser`. The browser tests use installed Microsoft Edge by default. Set `SHOPPING_TEST_CHROMIUM=chrome` for Chrome. Tests use local fixtures. See the [changelog](CHANGELOG.md) and [deployment and rollback instructions](docs/deployment.md).
