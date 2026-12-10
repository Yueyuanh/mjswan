# Tests, CI, release and deployment

## Tests

`tests/` is the pytest suite, plus the `dump_*_fixture.py` generators for the TypeScript parity fixtures. `@pytest.mark.slow` marks a test that triggers a full frontend (npm + Vite) build; it is excluded from pre-commit (`pytest -m "not slow"`), and unmarked tests are fast and always run. `make test` runs everything. The template's own suite is vitest (`frontend.yml`); `e2e/` holds Playwright specs against a real canvas. The parity layers, and what each proves, are in [tracing.md](tracing.md).

## Workflows

- **`pytest.yml`** runs `pytest -m "not slow"` across Python 3.11 / 3.12 / 3.13 with the `dev` extra only. Its `core` job installs mjswan with no extra and runs `tests/test_core_install.py` (import, a model-only build, and the extra each source names), which skips anywhere an extra is installed. The `dev` extra brings mjlab and torch but not `onnxruntime` (only `examples` does), and the parity tests are `slow`, so none runs there.
- **`parity.yml`** is separate and heavier: it installs the `examples` extras (mjlab, torch, onnxruntime), caches warp's CPU kernels, and runs the ONNX numeric-parity sweep over the reference mjlab tasks. It runs on `workflow_dispatch`, on a pull request that touches `compile/`, `build/mdp/`, `mjlab/env.py`, the parity tests or `uv.lock` (what can silently change a traced term's numbers), and weekly, for *upstream* drift: mjlab moves fast, and a changed term definition would otherwise surface as a mysterious runtime difference rather than a failing check.
- **`frontend.yml`** lints the template and runs its vitest suite, sharing one dependency install.
- **`release.yml`** writes one version into `_version.py`, `package.json` and `package-lock.json`, commits it to main for a stable release, tags it, and calls `publish-pypi.yml` and `publish-npm.yml`, which set the version from the input again so a prerelease needs no commit. The Python and npm versions are therefore one string by construction ([document.md](document.md) relies on it).
- Also: `ruff.yml`, `deploy.yml` (below), `sync-contributors.yml`.

Every workflow installs Python dependencies from `uv.lock` alone (`uv sync --locked`, `uv run --locked`), so a release published since the last lock never reaches CI, torch included (the locked Linux wheel is the CUDA build). The `core` job's pytest is the `test` dependency group, locked like an extra but not published as one. Every action is pinned to a commit SHA with its release tag beside it. How the lock admits new releases is in [dependencies.md](dependencies.md).

## Deployment

`pikachu_site` is the primary development branch for the Pikachu source and ignores
`pikachu/dist/`. Reviewed changes are squash-merged into `main`; the development
branch remains available for ongoing work. `pikachu.browser.main` builds both supported robot profiles
locally. `pikachu.browser.build_release` prepares a separate local `gh/pikachu_site`
worktree from a complete build, retaining hosting configuration and refusing a dirty
checkout. It never commits, pushes or changes hosting settings. The static branch
contains only release files at its root. Cloud publication requires the user's
explicit instruction after local review; old publication branches remain available.

WebXR development uses `pikachu_xr` from `pikachu_site`, with `gh/pikachu_xr`
from `gh/pikachu_site` for static releases. Pass `--branch gh/pikachu_xr` to
`pikachu.browser.build_release` to prepare `pikachu/.cache/xr_release/`.
The default release command still targets `gh/pikachu_site`. Local branch creation
never changes hosting. The separate `Yueyuanh/pikachu_xr` repository publishes the
root of `gh/pikachu_xr` through GitHub Pages at `/pikachu_xr/`. Its static release
contains no local TLS certificates, diagnostic logs or caches. Validate relative
asset URLs, manifest references and browser startup under that repository path.
The existing Cloudflare upload checks apply to Cloudflare publication; GitHub Pages
publication uses `pikachu/browser/check_pages.mjs` without content-hash verification.
The pre-push hook selects that check for the `Yueyuanh/pikachu_xr.git` remote. It
exports the outgoing commit with `git archive`, validates relative manifest/HTML
references and asset sizes, then starts the policy in Chromium under `/pikachu_xr/`.

`make site-check-install` installs the pinned deployment tooling and enables the
repository's pre-push hook. Cloudflare pushes updating `gh/pikachu_site` or `gh/pikachu_xr` run `make site-check`
against the exact outgoing commit. It uses an ordinary clone with a 26 MiB Git-pack
sentinel, validates the explicit `previews` block, runs Wrangler's real upload asset
scanner and checks manifest/HTML references and the plugin's content hash. Chromium
then loads the cloned site, its plugin and the running policy. A failure blocks the
push; the local report records the tested commit. Source-only pushes are unaffected.

The tooling pins Wrangler 4.170.0 and Playwright. The asset scanner adapter exposes
Wrangler's existing scanner in memory, without changing the installed package;
changing Wrangler requires reviewing that adapter. `wrangler deploy --dry-run` alone
does not exercise upload-time size checks. These checks establish local packaging
and startup, not Cloudflare account permissions, production branch selection, edge
cache state or a successful authenticated deployment. Incident evidence is recorded
in [the Cloudflare build report](../pikachu/doc/cloudflare_build_failures_20261203.md).

The seven Node regression checks run with `--test-isolation=none`: Wrangler's bundled
runtime can break Node's test-worker serialization channel. Running the same assertions
in one process avoids that transport failure; no test is skipped or bypassed.

Pikachu ONNX promotion requires passing local native sim2sim validation of the exact
exported policy with the intended robot and control configuration before it enters
the browser app or published site. Record the checksum, validation command/configuration
and result with the promotion; changes to the ONNX, robot or control configuration require
validation again. Export success, numerical checks and browser reference playback
alone are insufficient. See [the promotion rule](../pikachu/README.md#onnx-promotion).

The demo app is built by `examples/demo/main.py` and deployed to GitHub Pages by `deploy.yml` on every push to `main` that touches relevant paths. It installs only the `demo` extra and needs no credentials: models, checkpoints and skins come from the public Hub repository `ttktjmt/mjswan` (the comment beside `HF_REPO` in `main.py` lists how to mirror a task's W&B checkpoints there), and WBC-Mjlab's policy and clips from its deploy repository on GitHub at a pinned commit. The `MJSWAN_BASE_PATH` and `MJSWAN_NO_LAUNCH` env vars, which `main.py` reads, control the build. Cloudflare Pages builds a preview of the same demo for every pull request. The GentleHumanoid and MuscleMimic demos are deployed to Cloudflare Pages too, from sources in mjswan_playground. `mjswan publish` is the alternative to hosting a `dist/` at all ([cloud.md](cloud.md)).
