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

## Run locally

```bash
python3 -m http.server 4173
```

Open `http://localhost:4173`. For each person to use it remotely, deploy this folder to a static host such as GitHub Pages or Netlify.

## Using the app

- One person creates a household and shares the invite code shown under `•••`.
- The other person signs in with email and enters that code.
- Stock, quantities, places, and dates update live for both users.
