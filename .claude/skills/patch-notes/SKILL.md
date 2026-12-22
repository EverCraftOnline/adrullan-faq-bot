---
name: patch-notes
description: Draft and publish a patch's notes with this bot - !patchnotes from Discord, edit in the dashboard, publish to Discord and the feed file in aoa-web, then hand the feed to aoa-web's npm run feed. Use when the user has a new patch to write up, asks how patch notes get to the patcher/game/site, or a draft, image upload or feed sync misbehaves.
---

# Patch notes (bot side)

The bot turns the #patch-notes Discord channel into a draft, then into the patch-notes feed file. The
feed reaches players through aoa-web; the whole flow is in aoa-web's `docs/patch-notes.md`
(`E:\EverCraft Online\aoa-web\docs\patch-notes.md`). This repo's `PATCH_NOTES_MODULE_README.md` covers
formatting, batching and the env vars.

## Steps

1. **Discord.** EnigmaFactory posts the version number (e.g. `0.10.78`) in #patch-notes
   (`PATCH_NOTES_CHANNEL_ID` in `commands/patchNotesCommand.js`), then the notes and screenshots.
2. **Draft.** With the bot running locally (`npm start`, or pm2 via `ecosystem.config.js`), send
   `!patchnotes -withimages`. It collects every message after the version post, formats them with
   Claude (`lib/patchNotesAiFormatter.js`, batched past 150 notes, rules from
   `PATCH_NOTES_FORMATTING_GUIDE.md`), downloads screenshots to `data/patch-notes-images/<ver>/`,
   uploads each to the Space as `web-assets/images/patch-notes/<ver>/<nn>.png|.jpg` plus
   `<nn>.webp` and `<nn>-640.webp` (`lib/spaceUploader.js`, numbered in note order), and saves
   `data/patch-notes-drafts/draft-<ver>.json`. Re-running replaces the draft and loses manual edits, so
   warn the user before re-running on an edited draft.
3. **Edit.** `http://localhost:3000/dashboard/patchnotes/<ver>` (port `HEALTH_CHECK_PORT`).
4. **Publish.** In the dialog: Discord (posts the notes) and **Sync Patch-Notes Feed** (the one
   players see). The feed option runs `lib/syncPatchFeed.js`, which upserts the version at the top of
   `..\aoa-web\data\patch-notes\patch-notes-feed.json` and refuses any other target path.
5. **Go live.** In aoa-web: `npm run feed -- data/patch-notes/patch-notes-feed.json` (dry-run first
   with `--dry`). That's aoa-web's `patch-notes` skill; nothing here deploys the feed. The patcher,
   game client and website all read the uploaded feed.

## The feed item this bot writes

`buildFeedItem()` in `lib/syncPatchFeed.js`: `version`, `releaseDate` ("Sep 30, 2026, 8:58 PM"),
`displayDate` ("September 30, 2026"), `body`, `versionOrder`, `_id`, `_createdDate`, `_updatedDate`.
`body` comes from `lib/patchNotesFormatter.js`'s `generateHTMLWithImages`, which emits only
`patch-header2`, `patch-note`, `patch-image` and `spacer-N` divs. Those are the only classes the
patcher and the website parse, so keep any formatter change inside them.

## Gotchas

- **Screenshot upload.** Settings come from `..\aoa-web\scripts\cdn.config.json`, credentials from
  the AWS CLI profile `adrullan` (aoa-web's `scripts/cdn-setup.ps1`); nothing goes in `.env`. Without
  them, or when an upload fails, the bot says so in Discord and the image keeps its Discord attachment
  URL, which expires within days: check every image in the draft has `cdnUrl` before publishing, and
  re-run after fixing the setup. `node scripts/testSpaceUpload.js` checks the setup with a throwaway
  upload to `patch-notes/0.0.0-test/` and deletes it.
- **Screenshot numbers are permanent.** The files are cached for a year, so a number never gets a
  different picture. A re-run keeps the numbers of screenshots already uploaded for that version
  (matched by Discord attachment) and numbers new ones after the highest. Don't delete a draft and
  re-run on a version whose screenshots are already up: the numbering would start again at 01.
  The layout is aoa-web's `docs/patch-notes.md`, "Screenshots"; the website builds the WebP names
  from the `.png`/`.jpg` URL, so all three files must exist.
- The feed path is relative to this repo, so the checkout layout matters
  (`E:\EverCraft Online\adrullan-faq-bot` next to `E:\EverCraft Online\aoa-web`). eco-web is retired;
  nothing here reads or writes it.
- A running bot keeps the old code until it's restarted (`pm2 restart` or stop/`npm start`).
- Interim setup: patch notes move to the database later.
