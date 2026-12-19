# Changelog

## 2.1.4

- Share store layouts across phones in the same household and keep the active store selection on each device.

## 2.1.3

- Add local store profiles with editable category orders and a Shopping Mode store selector.

## 2.1.2

- Prevent overlapping submissions when adding meal ingredients to shopping.

## 2.1.1

- Sort favourite meals A–Z in the Favourites list and the meal picker, regardless of capitalisation.

## 2.1.0

- Device-persistent shopping snapshots, a retry queue with server receipts, field-level conflict handling and account isolation.
- Sync status and pending counts in the list and Shopping Mode.
- List-specific sharing, content versions, approvals and dismissal. Legacy records remain available to the 2.0.5 client during rollout.
- Versioned offline assets and foreground recovery when Realtime or the network drops.
- Atomic category rename and removal, and a fix for list deletion when its items' history is cascading.
- Bounded Lounge recovery for transient HTTP failures using the original message ID and existing server deduplication.
- Isolated PostgreSQL, IndexedDB and Playwright regression tests.

## 2.0.5

Corrected legacy notification recipient checks, added device-local dismissal and limited approvals to the main list. Baseline commit `3658743cf9002c89068d4228c0d6f558b9a76ab4`.
