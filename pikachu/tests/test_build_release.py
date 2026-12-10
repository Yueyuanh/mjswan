"""Protect release checkouts and hosting settings when replacing static files."""

import subprocess

import pytest

from pikachu.browser import build_release


@pytest.fixture
def release(tmp_path, monkeypatch):
    repo = tmp_path / "repo"
    repo.mkdir()
    monkeypatch.setattr(build_release, "ROOT", repo)
    subprocess.run(["git", "init", "-b", build_release.BRANCH, str(repo)], check=True)
    (repo / "CNAME").write_text("robot.example.com\n")
    (repo / "old.js").write_text("old build\n")
    subprocess.run(["git", "add", "."], cwd=repo, check=True)
    subprocess.run(
        [
            "git",
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.com",
            "commit",
            "-m",
            "Initial site",
        ],
        cwd=repo,
        check=True,
    )
    source = tmp_path / "dist"
    source.mkdir()
    (source / "index.html").write_text("new build\n")
    (source / "manifest.json").write_text("{}\n")
    return source, repo


def test_replaces_old_build_preserving_domain(release):
    source, checkout = release
    build_release.prepare(source, checkout)
    assert not (checkout / "old.js").exists()
    assert (checkout / "index.html").read_text() == "new build\n"
    assert (checkout / "CNAME").read_text() == "robot.example.com\n"
    assert (checkout / ".nojekyll").is_file()


def test_refuses_dirty_checkout_without_deleting_files(release):
    source, checkout = release
    (checkout / "draft.txt").write_text("keep me\n")
    with pytest.raises(ValueError, match="uncommitted changes"):
        build_release.prepare(source, checkout)
    assert (checkout / "draft.txt").read_text() == "keep me\n"
    assert (checkout / "old.js").exists()
    assert not (checkout / "index.html").exists()


def test_refuses_git_metadata_in_build(release):
    source, checkout = release
    (source / ".git").write_text("unexpected metadata\n")
    with pytest.raises(ValueError, match="Git metadata"):
        build_release.prepare(source, checkout)
    assert (checkout / "old.js").exists()


def test_refuses_wrong_release_branch(release):
    source, checkout = release
    with pytest.raises(ValueError, match="Expected gh/pikachu_xr"):
        build_release.prepare(source, checkout, "gh/pikachu_xr")
    assert (checkout / "old.js").exists()


def test_prepares_separate_xr_worktree(release):
    source, repo = release
    subprocess.run(["git", "branch", "gh/pikachu_xr"], cwd=repo, check=True)
    checkout = repo.parent / "xr_release"
    build_release.prepare(source, checkout, "gh/pikachu_xr")
    branch = subprocess.check_output(
        ["git", "branch", "--show-current"], cwd=checkout, text=True
    ).strip()
    assert branch == "gh/pikachu_xr"
    assert (checkout / "index.html").read_text() == "new build\n"
    assert (repo / "old.js").read_text() == "old build\n"
