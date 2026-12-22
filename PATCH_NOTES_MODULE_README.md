# Patch Notes Module

This module automatically formats Discord patch notes and saves drafts for dashboard review, uploads the screenshots to the DigitalOcean Space, and writes the
patch-notes feed that the patcher, game client and website read.

## Features

- Automatically finds the last version post by EnigmaFactory
- Collects all messages after the version post
- **Uses AI (Claude) to format** according to the Patch Notes Formatting Guide
- **Auto-batches large patches** (150+ notes by default) to avoid output truncation
- Saves draft JSON for dashboard editing and publishing
- Posts formatted notes back to Discord on publish (handles message limits)
- Uploads screenshots to the Space (`!patchnotes -withimages`), see [Screenshots](#screenshots)
- Writes the version into aoa-web's patch-notes feed file on publish

## Usage

### Discord Command

```
!patchnotes
!patchnotes -withimages
```

The bot will:
1. Find the last version post (e.g., "0.10.43") by EnigmaFactory in the patch notes channel
2. Collect all messages after that post
3. Format them according to the formatting guide (batched automatically for large patches)
4. Save a draft for dashboard review
5. Provide a link to edit before publishing

### Channel Configuration

The patch notes channel ID is configured in `commands/patchNotesCommand.js`:
```javascript
const PATCH_NOTES_CHANNEL_ID = '988344623028137995';
```

### Dashboard Access

After running `!patchnotes`, open the editor:

- **Editor**: `{DASHBOARD_URL}/dashboard/patchnotes/{version}`
- **Draft API**: `/api/patch-notes/drafts/{version}`

## Large Patch Batching

When a patch has many Discord entries, the bot splits AI formatting into batches instead of one giant request.

**Default behavior:**
- **Under 150 notes**: single AI formatting call (Discord pass, then deterministic HTML)
- **150+ notes**: batch Pass 1 (Discord formatting), merge programmatically, build HTML deterministically

During batch processing, the bot posts progress in Discord:
- `Batch 1/6 formatting...`
- `Merging 312 notes from 6 batch(es)...`

Merged output is stitched together without a second AI merge call. Categories are normalized to the standard order, the Class section is sorted alphabetically, and exact duplicate bullets are removed.

### Environment Variables

| Variable | Default | Purpose |
|----------|---------|---------|
| `PATCH_NOTES_BATCH_THRESHOLD` | `150` | Switch to batched mode at this many raw notes |
| `PATCH_NOTES_BATCH_SIZE` | `50` | Notes per AI batch |
| `PATCH_NOTES_BATCH_CONCURRENCY` | `2` | Parallel batch API calls |
| `PATCH_NOTES_MAX_TOKENS` | `32000` | Max output tokens per AI call (cap 64000) |
| `PATCH_NOTES_LEGACY_SINGLE_CALL` | off | Restore old single JSON call (`discord` + `html` together) |
| `PATCH_NOTES_AI_HTML` | off | Use AI for HTML pass on small patches (default uses deterministic HTML) |

**Expected runtime for large patches:** ~6–8 batches × ~30–60 seconds each (depends on note count and API speed).

### Troubleshooting

- **Incomplete JSON / truncated response**: Lower `PATCH_NOTES_BATCH_SIZE` or raise `PATCH_NOTES_MAX_TOKENS`
- **Missing notes after merge**: Check logs for low note ratio warning; re-run with smaller batches
- **Need old behavior**: Set `PATCH_NOTES_LEGACY_SINGLE_CALL=true`

Run merge/batch unit tests (no AI):
```bash
node scripts/testPatchNotesBatching.js
```

## Formatting Rules

The module uses AI (Claude) to format according to the Patch Notes Formatting Guide:
- Headline Case for all text
- Brief, concise notes
- Proper categorization (Content, Class, Systems, Performance, Interface, Crafting, Guilds, Bug Fixes), and only those.
  Spelling variants (UI/Chat, Bugs, Classes) map to their standard heading; any other heading the AI
  invents (VFX, Gathering, Quests...) is folded into Systems, and the bot says so in Discord.
- Alphabetical ordering for Class section
- The feed's HTML div structure (`patch-header2`, `patch-note`, `patch-image`, `spacer-N`)

The AI reads the formatting guide (`PATCH_NOTES_FORMATTING_GUIDE.md` in this repo, falling back to a short built-in copy) and applies all formatting rules automatically.

## Screenshots

`!patchnotes -withimages` downloads each screenshot to `data/patch-notes-images/<version>/`, then, once
the notes are formatted, uploads it to the Space `adrullanonline` under
`web-assets/images/patch-notes/<version>/` as the five files aoa-web's
[docs/patch-notes.md](https://github.com/EverCraftOnline/aoa-web/blob/main/docs/patch-notes.md)
("Screenshots") defines:

| File | What |
| --- | --- |
| `<nn>.png` or `<nn>.jpg` | The original, unchanged (a GIF or WebP becomes PNG). The feed's `<img src>` points here. |
| `<nn>.webp` | 1920 wide at most, quality 82, for the website |
| `<nn>-640.webp` | 640 wide at most, quality 80, for the website |
| `<nn>-1920.jpg` | 1920 wide at most, quality 82, for the game client's enlarged view |
| `<nn>-640.jpg` | 640 wide at most, quality 80, for the game client and the launcher (Unity can't decode WebP) |

`nn` is two digits, in the order the notes show the screenshots. Smaller originals are never enlarged. All five are public-read with
`Cache-Control: public, max-age=31536000`, so a URL never gets a different picture: re-running
`!patchnotes` keeps the number of every screenshot already uploaded for that version (matched by its
Discord attachment) and gives new ones the next free number. The draft stores each image's URL as
`cdnUrl` (with `cdnNumber`).

`lib/spaceUploader.js` does the upload with `aws s3 cp`, like aoa-web's `scripts/cdn-upload.mjs`.
Its settings (bucket, endpoint, prefix, public base, AWS CLI profile) come from
`..\aoa-web\scripts\cdn.config.json` (`CDN_CONFIG_PATH` overrides the path), and its credentials
are that AWS CLI profile (`adrullan`, set up by aoa-web's `scripts/cdn-setup.ps1`). No key lives in
this repo or in `.env`.

If the config file or the profile is missing, the bot says so in Discord and the draft keeps the
Discord attachment URLs, which expire within days: fix the setup and re-run before publishing.

Check the setup with a throwaway upload (it uploads a sample to `patch-notes/0.0.0-test/`, checks
the three public URLs, then deletes the folder):

```bash
node scripts/testSpaceUpload.js            # add --dry to only convert and list the keys
```

The dashboard's CAT screenshot manager (`/dashboard/cat-screenshots`) uploads the shots you pick,
unchanged, to `web-assets/images/cat-screenshots/<session>/`, public like everything on the Space.

## Message Limits

Discord has a 2000 character limit per message. The module automatically splits long formatted notes into multiple messages when publishing.

## Files

- `commands/patchNotesCommand.js` - Discord command handler
- `lib/patchNotesAiFormatter.js` - AI formatting (single + batched modes)
- `lib/patchNotesMerge.js` - Batch merge, category ordering, deterministic HTML
- `lib/patchNotesDraft.js` - Draft save/load/update
- `lib/patchNotesFormatter.js` - HTML with images for publish
- `lib/spaceUploader.js` - Screenshot upload to the Space
- `data/patch-notes-drafts/draft-{version}.json` - Draft files
- `public/patchnotes-editor.html` - Dashboard editor

## Integration

The module is integrated into `bot.js`. Use `!patchnotes` in Discord, review in the dashboard, then publish to Discord and the feed file from there.

## After publishing: the feed

The patcher and the game client's main menu read the patch-notes feed, not Discord.

1. In the dashboard's Publish dialog, check **Sync Patch-Notes Feed**. `lib/syncPatchFeed.js` adds or
   replaces the version in `..\aoa-web\data\patch-notes\patch-notes-feed.json`, so the aoa-web
   checkout must sit next to this repo.
2. Push that file live from the aoa-web repo:
   `npm run feed -- data/patch-notes/patch-notes-feed.json` (add `--dry` to check it first).
   It uploads to the DigitalOcean Space, and `https://www.adrullan.online/public/patch-notes-feed.json`
   serves it within a minute. No site release is needed.
3. The website's `/patch-notes` pages read the live feed in the browser, so the new patch shows there
   too. A later site release bakes it into the prerendered pages and the sitemap.

The full flow, feed format and gotchas are in aoa-web's
[docs/patch-notes.md](https://github.com/EverCraftOnline/aoa-web/blob/main/docs/patch-notes.md).
This is interim: the notes move to the database later.
