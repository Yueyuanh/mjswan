"""Build the versioned Pikachu site for local review before publication."""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Sequence

import onnx
from mjlab import MJLAB_SRC_PATH
from mjlab.scene import Scene
from mjlab.sim2sim.controllers import build_controller_specs, env_cfg_for
from mjlab.sim2sim.env_cfg import make_sim2sim_env_cfg

import mjswan
from pikachu.browser import terms  # noqa: F401
from pikachu.browser.versions import VERSIONS, sync_pilot

HERE = Path(__file__).resolve().parents[1]
DIST = HERE / "dist"
#: Skins the repo carries, added to every build unless --no-skin.
DEFAULT_SKINS = HERE / "vrm" / "pikachu_v1"
MODELS = HERE / "models" / "v0375"
#: The four actor graphs sync_models copies from the mjlab checkout.
MODEL_FILES = ("biped.onnx", "crawl.onnx", "transition_down.onnx", "transition_up.onnx")


def initial_qpos(cfg, spec):
    model = Scene(cfg.scene, device="cpu").spec.compile()
    qpos = model.key_qpos[0].copy() if model.nkey else model.qpos0.copy()
    robot = cfg.scene.entities["robot"].init_state
    root = model.joint("robot/floating_base")
    adr = int(root.qposadr[0])
    qpos[adr : adr + 3] = robot.pos
    qpos[adr + 3 : adr + 7] = robot.rot
    for name, position in zip(spec.joint_names, spec.default_joint_pos, strict=True):
        qpos[int(model.joint(f"robot/{name}").qposadr[0])] = position
    return qpos.tolist()


def collect_skins(paths: Sequence[Path]) -> list[Path]:
    """Expand a directory to its VRMs and GLBs (scaled copies excluded)."""
    found: list[Path] = []
    for path in paths:
        path = Path(path).resolve()
        if path.is_dir():
            candidates = list(path.iterdir())
            for directory in path.iterdir():
                if directory.is_dir() and not directory.name.startswith("."):
                    candidates.extend(directory.iterdir())
            found.extend(
                sorted(
                    p
                    for p in candidates
                    if p.is_file()
                    and p.suffix.lower() in (".vrm", ".glb")
                    and "_x" not in p.stem
                )
            )
        else:
            found.append(path)
    return list(dict.fromkeys(found))


def add_version(builder, version: str, skins: Sequence[Path]):
    project = builder.add_project(name=VERSIONS[version])
    specs = build_controller_specs(version=version)
    from pikachu.browser.animal_skin import add_animal_skins
    from pikachu.browser.avatar_skin import add_avatar_skins
    from pikachu.browser.gated import add_gate

    humans = [p for p in skins if p.suffix.lower() == ".vrm"]
    animals = [p for p in skins if p.suffix.lower() == ".glb"]
    add_gate(project, humans, animals, version=version)
    reference_cfg = make_sim2sim_env_cfg(version=version)
    reference = project.add_scene_mjlab(
        specs["transition_down"].task_id,
        name="Reference",
        env_cfg=reference_cfg,
        events={},
    )
    if humans:
        add_avatar_skins(reference, humans)
    if animals:
        add_animal_skins(reference, animals)
    for name, label in (("biped", "Biped walking"), ("crawl", "Quadruped crawling")):
        cfg = env_cfg_for(name, version=version)
        cfg.events = {}
        cfg.terminations = {}
        cfg.rewards = {}
        cfg.curriculum = {}
        cfg.metrics = {}
        scene = project.add_scene_mjlab(specs[name].task_id, name=label, env_cfg=cfg)
        cmd = cfg.commands["twist"]
        ranges = cmd.ranges
        crawl_limit = (-0.5, 0.5) if version == "v038_pilot" else (-0.3, 0.3)
        observations = cfg.observations["actor"]
        if version == "v038_pilot" and name == "biped":
            from mjlab.asset_zoo.robots.pikachu.pikachu_v038_constants import (
                BIPED_STAND_HEIGHT,
            )

            from mjswan.mjlab import adapt_observations

            observations = adapt_observations(observations)["actor"]
            binding = mjswan.ObservationBinding(
                ts_name="V038StandHold",
                ts_src=str(HERE / "browser/gate_observation.ts"),
            )
            mjswan.register_observation("V038StandHold", binding)
            observations.terms["stand_hold"] = mjswan.ObservationTermCfg(
                func=binding, params={"stand_height": BIPED_STAND_HEIGHT}
            )
        scene.add_policy(
            name=label,
            policy=onnx.load(HERE / "models" / version / f"{name}.onnx"),
            observations=observations,
            actions=cfg.actions,
            commands={
                "twist": mjswan.velocity_command(
                    lin_vel_x=crawl_limit if name == "crawl" else ranges.lin_vel_x,
                    lin_vel_y=crawl_limit if name == "crawl" else ranges.lin_vel_y,
                    ang_vel_z=crawl_limit if name == "crawl" else ranges.ang_vel_z,
                    default_lin_vel_x=0.0,
                )
            },
            terminations={},
            events={},
            policy_joint_names=[f"robot/{joint}" for joint in specs[name].joint_names],
            default_joint_pos=list(specs[name].default_joint_pos),
            encoder_bias=[0.0] * len(specs[name].joint_names),
            initial_qpos=initial_qpos(cfg, specs[name]),
        )
        if humans:
            add_avatar_skins(scene, humans)
        if animals and name == "crawl":
            add_animal_skins(scene, animals)


def build(
    output_dir: Path = DIST, skins: Sequence[Path] = (), versions=tuple(VERSIONS)
):
    builder = mjswan.Builder(base_path="./")
    for version in versions:
        add_version(builder, version, skins)
    app = builder.build(output_dir=output_dir)
    output = Path(output_dir)
    shutil.copytree(HERE / "skybox", output / "skybox", dirs_exist_ok=True)
    shutil.copytree(
        HERE.parent / "assets" / "pokeball", output / "pokeball", dirs_exist_ok=True
    )
    v038_ext = HERE / "models" / "v038_pilot" / "extended"
    v038_cfg = HERE / "models" / "v038_pilot" / "orchestrator_config.json"
    if "v038_pilot" in versions and v038_ext.is_dir() and v038_cfg.is_file():
        v038_dest = output / "v038_pilot"
        shutil.copytree(v038_ext, v038_dest, dirs_exist_ok=True)
        shutil.copy2(v038_cfg, v038_dest / "orchestrator_config.json")
    motion_source = MJLAB_SRC_PATH / "mocap/configs/v038/pikachu_v038_motions/motions"
    motion_files = sorted(motion_source.glob("*.json"))
    if not motion_files:
        raise FileNotFoundError(f"V038 reference motions not found: {motion_source}")
    from mjswan.document.ids import name2id

    for version in versions:
        motion_dest = output / "reference" / name2id(VERSIONS[version])
        motion_dest.mkdir(parents=True, exist_ok=True)
        for path in motion_files:
            shutil.copy2(path, motion_dest / path.name)
        (motion_dest / "index.json").write_text(
            json.dumps([p.stem for p in motion_files])
        )
    plugin = output / "assets" / "plugins.js"
    digest = hashlib.sha256(plugin.read_bytes()).hexdigest()[:16]
    versioned = plugin.with_name(f"plugins-{digest}.js")
    shutil.copy2(plugin, versioned)
    manifest = output / "manifest.json"
    data = json.loads(manifest.read_text())
    data["plugins"] = f"assets/{versioned.name}"
    manifest.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    index = output / "index.html"
    built_at = datetime.now(UTC).isoformat(timespec="seconds")
    index.write_text(
        index.read_text().replace(
            "</head>",
            f'<meta name="mjswan-build-date" content="{built_at}" />\n  </head>',
        )
    )
    return app


def ensure_models(versions=tuple(VERSIONS)) -> None:
    """Verify actors and rebuild composed gates when their source contracts change."""
    missing = [name for name in MODEL_FILES if not (MODELS / name).exists()]
    if missing and "v0375" in versions:
        raise SystemExit(
            f"Missing model files in {MODELS}: {', '.join(missing)}\n"
            "Sync them from the mjlab checkout first:\n"
            "  uv run --project ../mjlab_pikachu --no-sync "
            "python -m pikachu.gate.sync_models"
        )
    if "v038_pilot" in versions:
        sync_pilot()
    for version in versions:
        folder = HERE / "models" / version
        inputs = [folder / name for name in MODEL_FILES]
        inputs += [HERE / "gate/compose.py", HERE / "gate/wide.py"]
        inputs.append(MJLAB_SRC_PATH / "sim2sim/export_onnx.py")
        inputs.append(MJLAB_SRC_PATH / "sim2sim_gate/gating.py")
        if version == "v038_pilot":
            inputs.append(
                MJLAB_SRC_PATH
                / "tasks/velocity/config/pikachu_v038/stand_hold_runner.py"
            )
        specs = build_controller_specs(version=version)
        contract = json.dumps(
            {
                name: {"default": spec.default_joint_pos, "scale": spec.action_scale}
                for name, spec in specs.items()
            },
            sort_keys=True,
        ).encode()
        fingerprint = hashlib.sha256(
            contract + b"".join(path.read_bytes() for path in inputs)
        ).hexdigest()
        marker = folder / "gate_wide.gate.json"
        graph = folder / "gate_wide.onnx"
        if (
            graph.exists()
            and marker.exists()
            and json.loads(marker.read_text()).get("sources_sha256") == fingerprint
        ):
            continue
        subprocess.run(
            [
                sys.executable,
                "-m",
                "pikachu.gate.wide",
                "--version",
                version,
                "--out",
                str(graph),
            ],
            cwd=HERE.parent,
            check=True,
        )
        marker.write_text(json.dumps({"sources_sha256": fingerprint}) + "\n")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--version",
        action="append",
        choices=tuple(VERSIONS),
        help="Robot profile to include (default: both).",
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--build-only", action="store_true", help="Build pikachu/dist and exit."
    )
    mode.add_argument(
        "--no-build",
        action="store_true",
        help="Serve the existing pikachu/dist without rebuilding.",
    )
    parser.add_argument("--host", default="localhost", help="Host to bind.")
    parser.add_argument("--port", type=int, default=8080, help="Port to bind.")
    parser.add_argument(
        "--no-open", action="store_true", help="Print the URL instead of opening it."
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=DIST,
        help="Directory to build, or to serve with --no-build.",
    )
    parser.add_argument(
        "--skin",
        type=Path,
        action="append",
        default=None,
        help="Add skins (a file, or a directory of VRMs/GLBs).",
    )
    parser.add_argument(
        "--no-skin",
        action="store_true",
        help="Skip the repo's own skins in pikachu/vrm.",
    )
    args = parser.parse_args()
    out = args.out.resolve()

    if args.no_build:
        if not (out / "index.html").exists():
            raise SystemExit(f"{out} is not built; run without --no-build first.")
        app = mjswan.MjswanApp(out)
    else:
        versions = tuple(dict.fromkeys(args.version or VERSIONS))
        ensure_models(versions)
        paths = list(args.skin or [])
        if not args.no_skin and DEFAULT_SKINS.is_dir():
            paths.insert(0, DEFAULT_SKINS)
        app = build(out, collect_skins(paths), versions)
    if not args.build_only:
        app.launch(host=args.host, port=args.port, open_browser=not args.no_open)


if __name__ == "__main__":
    main()
