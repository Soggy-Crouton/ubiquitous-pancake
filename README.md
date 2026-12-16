# ubiquitous-pancake
Boo food stock app
# Our food stock

A mobile-friendly shared inventory for a freezer, fridge, pantry, and cupboards.

## Set up Supabase

1. Create a free project at https://supabase.com
2. In **SQL Editor**, run `supabase-schema.sql`.
3. In **Authentication -> URL Configuration**, add your app URL to **Site URL** and **Redirect URLs**.
4. Copy the project URL and anon/publishable key from **Project Settings -> API**.
5. Put them in `config.js`.

If the database was already set up, run the updated `supabase-schema.sql` again
to add the barcode column used by the scanner.

## Run locally

```bash
python3 -m http.server 4173
```

Open `http://localhost:4173`. For each person to use it remotely, deploy this folder to a static host such as GitHub Pages or Netlify.

## Using the app

- One person creates a household and shares the invite code shown under `•••`.
- The other person signs in with email and enters that code.
- Stock, quantities, places, and dates update live for both users.
- Scan a product barcode to look it up and save it with an item. On phones, camera
  scanning requires a secure app URL (HTTPS) and camera permission; typing the
  barcode remains available if camera access is unavailable.

## If household setup does nothing

The database setup must be run in Supabase **before** creating or joining a household:

1. Open **Supabase → SQL Editor → New query**
2. Copy all of `supabase-schema.sql`
3. Click **Run**
4. Refresh the app and try again

If setup is successful, the app will show household setup errors directly under the heading instead of failing silently.
