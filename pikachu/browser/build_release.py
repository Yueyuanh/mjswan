"""Prepare the local gh/pikachu_site checkout from a reviewed site build, without pushing."""

from __future__ import annotations

import argparse
import shutil
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parents[1]
ROOT = HERE.parent
BRANCH = "gh/pikachu_site"


def prepare(source: Path, checkout: Path) -> None:
    source, checkout = source.resolve(), checkout.resolve()
    if (
        not (source / "manifest.json").is_file()
        or not (source / "index.html").is_file()
    ):
        raise ValueError(f"No complete site build at {source}")
    if (
        source == checkout
        or source.is_relative_to(checkout)
        or checkout.is_relative_to(source)
    ):
        raise ValueError("The build and release checkout must be separate directories.")
    if not checkout.exists():
        checkout.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(
            ["git", "worktree", "add", str(checkout), BRANCH], cwd=ROOT, check=True
        )
    branch = subprocess.check_output(
        ["git", "branch", "--show-current"], cwd=checkout, text=True
    ).strip()
    if branch != BRANCH:
        raise ValueError(f"Expected {BRANCH}, found {branch!r} at {checkout}")
    dirty = subprocess.check_output(
        ["git", "status", "--porcelain"], cwd=checkout, text=True
    )
    if dirty:
        raise ValueError(f"Release checkout has uncommitted changes: {checkout}")
    keep = {".git", ".gitignore", ".assetsignore", "wrangler.jsonc", "CNAME"}
    if (source / ".git").exists():
        raise ValueError("The build must not contain Git metadata.")
    for path in checkout.iterdir():
        if path.name in keep:
            continue
        if path.is_dir() and not path.is_symlink():
            shutil.rmtree(path)
        else:
            path.unlink()
    shutil.copytree(source, checkout, dirs_exist_ok=True)
    (checkout / ".nojekyll").touch()
    print(f"Prepared {checkout} on {BRANCH}. No commit or push was performed.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=HERE / "dist")
    parser.add_argument("--checkout", type=Path, default=HERE / ".cache/site_release")
    args = parser.parse_args()
    prepare(args.source, args.checkout)


if __name__ == "__main__":
    main()
