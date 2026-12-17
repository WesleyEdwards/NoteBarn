# Notebarn

Self-hosted sync for Obsidian-style markdown vaults. You run the server, and it holds the notes. Obsidian (desktop and
mobile) syncs through a plugin, and a web app lets you read and edit the same vaults from any browser, including a
phone without Obsidian.

It's a personal project, used daily by its author. It works, but it hasn't been packaged for other people yet: there's
no Docker image, and the only tested deployment is on AWS (see [Self-hosting](#self-hosting)).

## What you get

**Sync**

- Every file in the vault: notes (`.md`, `.canvas`) and attachments (images, PDFs, audio, anything else, up to 100 MB
  each). `.obsidian/` and other hidden files stay on each device.
- Changes reach other devices within seconds, over a websocket.
- Nothing is silently overwritten. Edits to different lines of a note merge; edits that really collide keep the
  server's version and save yours next to it as `Name (conflict 2026-11-03 1405).md`, like Obsidian Sync.
- Version history for every note, kept by the server, and a list of recently deleted notes to restore from.
- Share a note through a read-only link anyone can open without an account.

**The web app** (installable as a PWA, works offline)

- Live preview editing like Obsidian's: markdown renders in place, and the lines the cursor is on show the plain
  markdown. There's also a reading view.
- `[[Wikilinks]]`, with renames and moves updating links in other notes; "Linked mentions" under each note.
- Embedded images, PDFs, audio and video; paste or drop a file into a note to attach it.
- Daily notes, find and replace, quick switcher, and a formatting bar above the phone's keyboard.
- Download a whole vault as a zip.

**Multiple users.** Each account has its own vaults. Anyone who can reach the server can sign up with an email
address (sign-in is by emailed code, no passwords); admins get an email when someone does.

## How it's built

```
server/     Kotlin (LightningServer) on MongoDB: vaults, notes, versioned writes, history, the change feed.
shared/     TypeScript shared by both clients: generated API client, merge, paths, and the sync engine.
web/        React + Vite + CodeMirror 6 web app.
plugin/     The Obsidian plugin.
test-sync/  A scratch vault with a few sample notes for trying the plugin.
```

Attachment bytes don't go through the server: clients upload and download them straight from file storage (S3, or a
local folder), each file stored once per vault.

## Trying it locally

You need Java 17 and Node. Everything runs on your machine, with an embedded MongoDB.

```bash
# Server on http://localhost:8085 (data in server/local/)
cd server && ./gradlew server:serve

# Web app on http://localhost:8917 (proxies /api to the server)
npm install && cd web && npm run dev
```

Locally, emails are printed instead of sent: sign up with any address and copy the code from the server's output. To
be an admin, put your email in `admins` in `server/settings.json`. Open `http://<computer-ip>:8917` on a phone on the
same Wi-Fi to try the web app there.

To try the plugin, `cd plugin && npm run install-test` builds it into `test-sync/`. Open that folder as a vault in
Obsidian, turn on community plugins, enable Notebarn, and set its server to `http://localhost:8085`.

## Self-hosting

### On AWS (the tested way)

The author's deployment is `server/server/src/main/kotlin/com/wesleyedwards/notebarn/deploy/WesleyDeployment.kt`,
which generates Terraform for the whole thing: AWS Lambda behind API Gateway (with a second API Gateway for
websockets at `ws.` in front of the server's domain), MongoDB Atlas on its free tier, S3 for attachments and
backups, SES for email, a DynamoDB cache, and spend and error alarms. At personal scale it fits in a few dollars a
month. The web app is a static site on S3 and CloudFront, in `web/terraform/wesley`.

You'll need an AWS account with a Route 53 zone for your domain, a MongoDB Atlas account, Terraform, and an S3
bucket for Terraform state. Then:

1. Copy `WesleyDeployment.kt` and change its domain, buckets, secrets location, Atlas org and contact email. Its
   `terraformRoot` must stay two folders inside `server/server/`, where the library expects it.
2. Run its `EditSettings.main` to create the encrypted settings (they include `admins`), then its `Deploy.main`.
3. Copy `web/terraform/wesley` the same way, and build the web app with `VITE_BACKEND_URL` and `VITE_WEBSOCKET_URL`
   set to your server's addresses.
4. Move SES out of its sandbox, or it only emails addresses you've verified.

### On your own machine (untested)

The server is an ordinary JVM program, so it should run anywhere with Java 17 and MongoDB. Nobody has run it this way
outside of development, so expect rough edges:

- Build it with `cd server && ./gradlew server:shadowJar` and run
  `java -jar server/build/libs/server-1.0-SNAPSHOT.jar --settings settings.json serve`.
- Start from `server/settings.json`: point `database` at your MongoDB, `files` at a folder or S3 bucket, set
  `publicUrl` and `wsUrl` to your addresses, and configure `email` to send through SMTP.
- Put it behind a reverse proxy for HTTPS. The plugin expects a server at `https://example.com` to take websockets at
  `wss://ws.example.com`, so route that name to the same server too. (Over plain `http`, it uses the server's own
  address.)
- Build the web app with `VITE_BACKEND_URL` and `VITE_WEBSOCKET_URL` set, and serve `web/dist` as static files.

### Pointing the clients at your server

The web app has its server built in, so you build and host your own copy. The plugin has a server setting, so the
published plugin works with any server.

## Using the plugin

Install it on each device with the BRAT plugin:

1. Settings → Community plugins: turn on community plugins and install **BRAT**.
2. In BRAT, "Add beta plugin": `WesleyEdwards/notebarn`. Enable **Notebarn**.
3. In Notebarn's settings, set your server, and sign in with the emailed code.
4. Choose the server vault (below), then run **Preview sync** before the first real sync and check what it plans.

Each Obsidian vault on each device syncs with one server vault. Plugins are per vault, so every vault needs the
plugin, even on a device that already has another vault syncing.

**An existing vault, not on the server yet:** back up the vault's folder first. Under **Server vault**, click **New**
(it's named after the local vault). The first sync uploads everything.

**Another device for a vault that's already syncing:** on the new device, create an empty vault (on Android, in **App
storage**). Under **Server vault**, choose the existing one; don't click **New**. Preview should show only "Get from
server".

**Two devices that both already have copies of the same notes:** choose the same server vault on both. The first sync
never deletes anything: identical files are recorded, files on only one side are copied over, and files that differ
become conflict copies to sort out by hand. If one copy is up to date, it's less work to start the other device from
an empty vault.

Things to avoid:

- **Don't point a vault that's already syncing at a different server vault.** Its first sync uploads all its notes
  there, mixing the two vaults together on the server and every other device. Make a new vault instead.
- **Don't sync two unrelated vaults with the same server vault**, for the same reason.

What doesn't sync: anything in `.obsidian/` (themes, hotkeys, other plugins and their settings), so set those up on
each device.

How the plugin behaves:

- It sends a file 1.5 s after you stop editing it, hears about the server's changes over the websocket, and checks
  anyway when you come back to Obsidian and every few minutes. It compares everything at startup and every 10 minutes.
- Files it deletes go to Obsidian's trash (following its "Deleted files" setting), so they can be restored.
- Its state lives in `.obsidian/plugins/notebarn/`. Deleting that folder's state just makes the next sync a first sync
  again.

## Your data

**History.** Before a note changes or is deleted, the server keeps a copy, so history works for every client. While a
note is being edited, a copy is taken at most every 10 minutes (an hour for notes over 200 KB), plus whenever text
that sat unchanged for 2 minutes is about to change. Copies last 14 days; the first copy of each note each day, and
deleted notes, last 90; the first copy of each note each month is kept forever (except for attachments, whose copies
would keep their bytes too).

**Backups.** Every night at 10:00 UTC the server saves the whole database (users, vaults, notes, history, shares) as
`<date>.json.gz` to the `backups` file storage and keeps the newest 30. Attachments aren't in it; they're already in
their own storage. Right after the backup, it deletes attachment bytes nothing uses anymore. If either fails, the
admins get an email.

To restore, load a backup into an **empty** database (it refuses otherwise): point `database` in a settings file at
it and run `./gradlew server:run --args="--settings <file> restore <backup>.json.gz"`.

**Shared links** show the note as it is now, read-only, with the attachments it embeds, and nothing else from the
vault. A link's secret is the share's random ID. Renaming the note in the web app keeps the link; deleting the note,
or renaming it in Obsidian (which the plugin syncs as a delete and a new file), ends it.

**Getting out.** Your notes are plain files in your vaults on every synced device, and the web app downloads any vault
as a zip.

## How syncing works

Every note is `(vault, path, content, version)`. Each vault has a counter; every change to any note in it takes the
next number, so "everything after version N" is how a client catches up.

- **Write** `POST /note/write {vault, path, content, baseVersion}` succeeds only if the note is still at
  `baseVersion` (`null` means "I think it doesn't exist"). Otherwise it returns the server's copy and the client
  merges. Writing to a deleted note brings it back: edits beat deletes.
- **Delete and rename** work the same way. Deletes leave a tombstone so other devices learn about them.
- **Changes** `POST /note/changes {vault, since}` returns every note changed after `since`, oldest first, paged.
- **Manifest** `POST /note/manifest` returns every path with its version and SHA-256 hash, so a client can
  double-check it hasn't missed anything.
- **Live Changes** websocket sends `{vault, latestVersion}` whenever a note in the vault changes; clients then ask for
  `changes`.

Attachments are notes too, with a hash and size instead of content. They're never merged: if both sides changed one,
the server's stays and the other becomes a conflict copy (`Photo (conflict …).png`).

Clients merge with a line-based three-way merge (`shared/src/merge.ts`): edits to different lines combine, and lines
both sides added at the same spot are both kept.

## Development

After changing server endpoints or models, regenerate the TypeScript client (`shared/src/api.ts`) while the server
runs: `cd shared && npm run generate-sdk`.

Tests: `cd server && ./gradlew server:test` and `npm test` (shared and web). To also run the two-device sync test
against a running local server: `NOTEBARN_SERVER=http://localhost:8085 NOTEBARN_SERVER_LOG=<file with the server's
output> npm test -w @notebarn/shared`.

## Not done yet

- A self-hosting package: a Docker image, and a tested setup off AWS.
- Web app: choose the sidebar's sort order (by name or modified time).
- Shares: check the share IDs can't be guessed, and maybe an optional expiry.
