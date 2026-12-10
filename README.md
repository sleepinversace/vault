# Vault

Your notes, connected. A notes app that runs in the browser and installs as an app (PWA). Notes live in your own Supabase project, behind your sign-in.

- Notes in folders, shown in the side panel
- Graph view: notes glow in their folder colour; hover lights up a note's neighbours
- "Mentioned in" list under each note, `#tags`, tick boxes, coloured boxes, highlights
- Home screen with your recently touched notes, and a Today note for each day
- Import an Obsidian vault (or loose `.md` files); download everything as a `.zip`

## Writing

No codes to remember. What you see is what you get.

| To | Do this |
|---|---|
| Link to another note | Type `@` and pick it (or choose New note) |
| Highlight, bold, italic, link | Select text and use the floating toolbar (highlight is also Ctrl/⌘ Shift H) |
| Heading | Start a line with `#`, `##` or `###` and a space, or use H in the toolbar |
| Bullet / numbered list | Start a line with `-` or `1.` and a space |
| Tick box | Start a line with `[]` and a space |
| Coloured box | Start a line with `!!` and a space; click its icon to change the colour |
| Quote | Start a line with `>` and a space |
| Edit a table or code block | Double-click it |

Notes are still stored as plain Markdown, so they stay readable anywhere and an Obsidian export imports cleanly.

## Shortcuts

| Keys | Action |
|---|---|
| Ctrl/⌘ K | Find a note, or create one |
| Ctrl/⌘ Alt N | New note |
| Ctrl/⌘ G | Graph |

Right-click a note or folder in the side panel to rename, move or delete it.

## Supabase setup

1. Create a free project at supabase.com.
2. Open SQL Editor, paste in `supabase.sql` from this folder and press Run.
3. Open Vault. Under "Supabase project" paste the Project URL and the publishable (anon) key, type an email and password, and press Create account.
4. Recommended: once your account exists, turn off new sign-ups (Authentication → Sign In / Providers).

The publishable key is meant to be public. Row Level Security in `supabase.sql` means only your signed-in account can read or change your notes. Never put the `service_role` key in the app.

## Run it locally

Any static file server works. From this folder:

```
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Publish on GitHub Pages

Settings → Pages → Deploy from a branch → `main`, `/ (root)`. When you change any file, bump `VERSION` in `sw.js` so installed copies update.

## Files

```
index.html            app shell
css/app.css           all styles (dark and light)
js/app.js             screens, side panel, menus, routing
js/editor.js          the writing surface: @ links, toolbar, quick starts
js/md.js              Markdown in and out of the editor
js/graph.js           graph view
js/store.js           Supabase sign-in and storage, zip export
js/paths.js           works out folder paths when importing a vault
supabase.sql          tables and privacy rules for Supabase
sw.js                 offline cache for the app itself
vendor/               marked (MIT), DOMPurify (Apache-2.0/MPL-2.0)
fonts/                Inter, Source Serif 4, JetBrains Mono (SIL OFL)
```
