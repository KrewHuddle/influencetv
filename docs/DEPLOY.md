# Deploying

Two GitHub Actions workflows deploy production on every push to `main`:

| Workflow | File | Target | What it does |
|---|---|---|---|
| Deploy Apex | `.github/workflows/deploy.yml` | `itvn-api` droplet | tests, then over SSH: `git pull`, `pnpm install`, build api + web + transit-web, `db:migrate`, nginx snippets, pm2 restarts |
| Deploy Streaming | `.github/workflows/deploy-streaming.yml` | `itvn-streaming` droplet | runs after a successful Deploy Apex: nginx-rtmp config, build api, pm2 restarts for playout, webcam relay, transcode and the Media Factory workers (the busy ones are left running) |

Both are serialised with a `concurrency` group (`deploy-apex`, `deploy-streaming`),
run their SSH step with a 30 minute `command_timeout`, and start pm2 processes
through a `pm2_up NAME <pm2 start args>` helper that restarts the one existing
process or starts exactly one, deleting duplicates first. Deploy Apex also keeps
the previous web build and rolls back to it if `next build` fails or produces no
`BUILD_ID`, so `apex-web` is never restarted without a build to serve.

## Incident, 2026-12-14: four deploys at once

Four pull requests merged within two minutes. Without a concurrency group the
four Deploy Apex runs (and then three Deploy Streaming runs) ran on the same
droplets at the same time:

- Two `pnpm install`s on the streaming box raced; one failed with
  `ENOENT: no such file or directory, chmod '.../node_modules/eslint/bin/eslint.js'`.
- One run's `next build` emptied `packages/web/.next` while another run restarted
  `apex-web`. The web process crash-looped on
  `Could not find a production build in the '.next' directory` and
  influencetvnetwork.com returned 502 for about an hour. The API was unaffected.
- One run hit the SSH action's default 10 minute command timeout in the middle
  of `next build`. GitHub marked the run finished, but the build process stayed
  behind on the droplet, orphaned and hung, and never wrote a `BUILD_ID`.
- The `pm2 restart X || pm2 start X` fallback started second copies of
  `apex-worker` and `apex-transit` when the restart lost a race; the second
  `apex-transit` crash-looped on `EADDRINUSE :3002` tens of thousands of times.

Recovery was a re-run of the last Deploy Apex (`gh run rerun <id> --failed`)
once nothing else was deploying.

## Runbook

**Site 502, `apex-web` restarting**: check `pm2 ls` and
`tail /root/.pm2/logs/apex-web-error.log`. If it says there is no production
build, look for a hung build (`ps -eo pid,etime,time,args | grep 'next build'`;
long elapsed time with seconds of CPU means hung) and kill it, then re-run the
latest Deploy Apex from the Actions tab or `gh run rerun <run-id>`. Do not start
a second build while one is still running.

**Duplicate pm2 processes** (`pm2 ls` shows a name twice, often one of them
crash-looping): delete the extra copy by its id and save the list.

```bash
pm2 ls
pm2 delete <pm_id-of-the-duplicate>
pm2 save
```

The deploy helper now does this itself the next time it runs, but a copy that
is crash-looping on a port is worth removing straight away.

**Streaming workers left running on purpose**: Deploy Streaming skips
`apex-transcode` and `apex-factory-prod` while they are processing a video. They
pick up the new code on the next deploy that finds them idle, or on a manual
`pm2 restart <name>` when nothing is being processed.
