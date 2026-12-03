# Cloudflare build and startup failures

## Evidence and scope

This record covers the Cloudflare Workers Builds logs supplied on December 3, 2026,
and the reported plugin import failure at `https://pikachu.robotics2202.xyz/`.
The published static branch is `gh/pikachu_site`; development uses `pikachu_site`.
All times quoted from build logs below are UTC as recorded by Cloudflare.

- `base_commit` (mjswan development): `38b827a73d522fdb2af96e8df120810cb0c837ca`.
- `base_commit` (site after hosting fixes): `075c12c5c3d8f30a17a654cbd0ba370617701ace`.
- `base_commit` (mjlab): `513e1beb17c9c9c8210d5384100a80c956e6e1e2`.
- `spec_read`: `spec/agent-defaults.md`, `spec/git-management.md`.
- Tool versions: Wrangler 4.170.0, Playwright 1.61.1, frontend Node 24.19.0.

## Local test-worker serialization

While checking the XR candidate, Node 24.19.0's isolated test worker failed with
`Unable to deserialize cloned data due to invalid or unsupported version` before
all seven assertions could report. This was a local test-runner transport failure,
not a successful deployment check or a new Cloudflare server error. The make target
now uses `--test-isolation=none`, running the same seven uploader regression checks
in one process. All seven then passed. The exact outgoing commit must still pass
the separate ordinary-clone upload scanner and browser startup gate.

## Missing preview configuration

The build at `2026-12-03T06:00:12Z` failed with:

```text
Your Wrangler configuration is missing a `previews` block to run this command.
```

Workers Builds ran `npx wrangler preview`. Its Wrangler configuration had static
assets and a compatibility date but no explicit preview configuration. The fix in
site commit `28a5eb56` adds `"previews": {}` while leaving assets at the top level.
The regression test rejects a missing block and accepts an explicit empty block.

Production deployments use `wrangler deploy`; preview builds use `wrangler preview`.
The command in the log alone does not identify the dashboard's selected production
branch. [Cloudflare preview configuration](https://developers.cloudflare.com/workers/previews/configuration/).

## Git history uploaded as a static asset

The build at `2026-12-03T06:16:32Z` reached the upload scanner and failed with:

```text
Asset too large.
.git/objects/pack/pack-5b4f047bf6de2d76e151f86532283697a35f090f.pack: 35.7 MiB
Cloudflare Workers supports assets with sizes of up to 25 MiB.
```

The asset directory was the repository root and `.assetsignore` did not exclude Git
metadata. Cloudflare's ordinary clone contains a `.git` directory. The earlier
local worktree had only a small `.git` pointer file, and `deploy --dry-run` did not
run the upload-time size validation. That local verification missed the failure.

Site commit `075c12c5` explicitly excludes `.git`, nested Git metadata, Wrangler
state and repository-only files. The regression suite uses Wrangler's own uploader
scanner and a 26 MiB file under `.git/objects/pack`. It rejects exposed Git metadata
and oversized public files separately. The complete site check uses a normal clone,
not a worktree. It verifies that required site assets survive the ignore rules.
[Cloudflare asset exclusions](https://developers.cloudflare.com/workers/static-assets/binding/#ignoring-assets).

## Old plugin reference returns 404

The reported URL was `assets/plugins-5ce96ede1825bc85.js`. This is the plugin named
by the older `gh/pikachu_v0375_gate` manifest. At inspection, the live URL returned
404 while the live manifest named `assets/plugins-6c27b2e978563ff7.js`, which returned
200 with `Content-Type: text/javascript`. That manifest matches the current static
branch's plugin identity. An old page state or cached manifest is consistent with
these observations; the user's browser state was not directly inspected.

A fresh reload fetches the current manifest. Do not substitute a new plugin's bytes
under the old hashed filename: its observation and control contracts can differ.
Regression checks reject missing/excluded plugin files and incorrect content hashes.
The local Chromium startup check must actually import the manifest's plugin and
start policy stepping without browser errors. It catches missing modules and wrong
JavaScript MIME responses that a file-size check cannot establish.

A fresh live Chromium startup check loaded the current plugin with HTTP 200 and
JavaScript MIME and started the policy without console or page errors. A separate,
broader online version-switch test did not fully pass: its final standalone crawl
slider check observed forward limits `[-0.6, 0.8]` instead of `[-0.5, 0.5]`. The
downloaded live and local manifests were identical and both declared the intended
`[-0.5, 0.5]` crawl inputs. That UI/runtime discrepancy is not counted as a passing
test or explained as a missing-plugin error; these hosting checks do not modify
policy contracts or claim complete locomotion/UI regression coverage.

## Reproduction and publication gate

From the source checkout:

```sh
make site-check-install
make site-check
```

The installed pre-push hook runs these same checks against each exact outgoing
`gh/pikachu_site` commit. A nonzero result stops publication. A failed candidate
removes an earlier passing report to avoid presenting stale evidence as current.
The local report is `pikachu/.cache/cloudflare-pre-push.json`.

Coverage includes the seven focused regressions, actual Wrangler upload scanning,
required HTML/manifest assets, plugin content identity and Chromium startup with
running physics/policy. On site commit `075c12c5`, the scanner retained 111 assets;
the largest was 13,961,845 bytes, below 26,214,400 bytes. It checked 58 required
references and loaded the expected plugin as JavaScript in the browser.

The pre-push hook was also exercised without a network push against two historical
site commits. It rejected `960ffaae` for its missing `previews` block and `28a5eb56`
for its exposed oversized Git pack. Each failure removed the previous passing
report. These checks establish that the publication gate fails closed for both
observed Cloudflare build errors.

This is local deployment-readiness evidence, not native policy qualification or a
claim that Cloudflare authentication, build settings, CDN/browser caches and live
deployment have passed. No policy export or training configuration changes are
part of these hosting checks.
