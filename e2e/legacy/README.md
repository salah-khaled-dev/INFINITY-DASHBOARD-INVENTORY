# Legacy e2e scripts (local-storage era)

These scripts tested the app when it stored data in the browser (IndexedDB) and
auto-seeded a demo catalog (PPF لامع, PPF ألوان, …). Both no longer exist: the data now
lives in Supabase, and the database starts empty with no demo data.

They read or inject IndexedDB directly and expect the demo products, so they do not run
against the current app. They are kept for reference only (the UI steps can be reused).

Current scripts:
- `e2e/login.mjs`: the login page and route guard.
- `e2e/sidebar.mjs`: navigation (signs in first).
- `e2e/live-db.mjs`: the live database flow (catalog, inventory, closing, access control).
  It cleans up after itself with `supabase/scripts/cleanup-e2e.sql`.
