# Vault

Offline-first notes app. A replacement for Obsidian, installable as an app (PWA).

- Markdown notes in folders, `[[wikilinks]]` with autocomplete, backlinks, `#tags`, tick-able tasks
- Graph view: notes glow in their folder colour, pulses travel along links, hover lights up a note's neighbours
- Works with no internet after the first visit
- Notes stay on your device by default, or in your own Supabase project if you sign in. They are never uploaded to GitHub.

## Where notes are stored

| Option | Where | Good for |
|---|---|---|
| This browser (default) | IndexedDB on the device | Phone, tablet, quick start |
| A folder on your computer | Plain `.md` files in a folder you pick (Chrome/Edge desktop) | Owning your files, letting AI agents read them, syncing with git |
| Supabase | Postgres in your own Supabase project, behind your sign-in | Same notes on every device |

Change it in Settings (gear icon). (Supabase needs a one-off setup; see below.) Settings also has import (an Obsidian vault folder or loose `.md` files) and a backup that downloads every note as a `.zip`.

## Supabase setup

1. Create a free project at supabase.com.
2. Open SQL Editor, paste in `supabase.sql` from this folder and press Run.
3. In Vault, open Settings. Paste the Project URL and the `anon` public key (Project Settings → API), type an email and password, and press Create account. If Supabase asks you to confirm the email, do that, then press Sign in.
4. Optional but recommended: once your account exists, turn off new sign-ups (Authentication → Sign In / Providers → Allow new users to sign up).

The anon key is meant to be public. Row Level Security in `supabase.sql` means only your signed-in account can read or change your notes. Never put the `service_role` key in the app.

With Supabase, you need internet to load and save notes.

## Shortcuts

| Keys | Action |
|---|---|
| Ctrl/⌘ K | Jump to any note, or create one |
| Ctrl/⌘ Alt N | New note |
| Ctrl/⌘ E | Switch between edit and read |
| Ctrl/⌘ G | Graph |
| Esc | Stop editing |
| `[[` | Link to a note |

## Run it locally

Any static file server works. From this folder:

```
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Publish on GitHub Pages

1. Create a new repository and push this folder to it.
2. In the repository, go to Settings → Pages → Build and deployment. Set Source to "Deploy from a branch", then pick `main` and `/ (root)`.
3. Open `https://<you>.github.io/<repo>/`, then use the browser's Install option (or Share → Add to Home Screen on iPhone).

When you change any file, bump `VERSION` in `sw.js` so installed copies update.

## Files

```
index.html            app shell
css/app.css           all styles (light and dark)
js/app.js             UI, editor, search, routing
js/graph.js           graph view
js/store.js           storage (browser, folder or Supabase) and zip export
js/md.js              markdown, wikilinks, tags, tasks
js/paths.js           works out folder paths when importing a vault
supabase.sql          tables and privacy rules for Supabase
sw.js                 offline cache
vendor/               marked (MIT), DOMPurify (Apache-2.0/MPL-2.0)
fonts/                Inter, Source Serif 4, JetBrains Mono (SIL OFL)
```
