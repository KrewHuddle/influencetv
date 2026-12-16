# Assistant and bot tools

Outside assistants (Claude, Grok Bot, others that take a custom MCP server) connect to
`https://influencetvnetwork.com/api/mcp` with an access key from Admin → Assistant. A key acts as
the person who made it, limited to the areas ticked when it was made:

| Area | What it can do |
|---|---|
| Scheduling | The 14 scheduling tools. Keys made before areas existed have only this. |
| Videos and shows | Import from Google Drive, edit details and artwork, make shows, file episodes, release videos, Transit TV options |
| Ad sales | Add advertisers; save sponsorships and campaigns **switched off**; prepare invoices **without sending them** |

Give each bot its own key with only the areas it needs, so one can be switched off alone.

## Releases

A video imported by a tool is held: it finishes processing as `scheduled`, which no viewer-facing
query returns. It goes public when someone releases it (Admin → Content Library → Waiting to
release, or the `release_video` tool) or at its release time (checked every 30 seconds by
`apex-worker`). Phone alerts go out at release, not before. A database trigger enforces the hold,
so no code path can publish a held video by setting `status = 'ready'`.

In the assistant app, set `release_video` to ask for approval every time.

## Google Drive

Without setup, a single file shared as "Anyone with the link" can be imported. To list folders and
keep files private:

1. In Google Cloud, enable the Drive API and make a service account with a JSON key. No roles needed.
2. Put the key file on the platform server, readable by root only, and set `GOOGLE_DRIVE_KEY_FILE`
   in `/root/apex/.env` to its path. Restart `apex-api` and `apex-worker`.
3. Share the Drive folder with the service account's email as a Viewer.

Files are copied to the uploads bucket in 64 MB pieces by `apex-worker` (no disk used), up to 10 GB,
then go through the normal processing queue. The same Drive file is never imported twice.
