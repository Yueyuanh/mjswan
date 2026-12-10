"""Robot profiles and pinned native policies used by the local site build."""

from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
from pathlib import Path

from mjlab import MJLAB_SRC_PATH
from mjlab.sim2sim.controllers import build_controller_specs

HERE = Path(__file__).resolve().parents[1]
VERSIONS = {"v038_pilot": "Pikachu V038 Pilot", "v0375": "Pikachu V0375"}


def sync_pilot() -> None:
    """Copy only the exact ONNX files checked by the native pilot consumers."""
    try:
        from mjlab.sim2sim.v038_pilot import PILOT_ROOT
    except ModuleNotFoundError as error:
        if error.name != "mjlab.sim2sim.v038_pilot":
            raise
        raise SystemExit(
            "V038 Pilot requires the sibling mjlab_pikachu checkout. "
            f"Loaded mjlab from {MJLAB_SRC_PATH}.\n"
            "Run from the mjswan repository:\n"
            "  env -u VIRTUAL_ENV PYTHONPATH=src:../mjlab_pikachu/src "
            "uv run --project ../mjlab_pikachu --no-sync "
            "python -m pikachu.browser.main"
        ) from None

    from mjlab.asset_zoo.robots.pikachu.pikachu_v038_constants import (
        CRAWL_JOINT_POS,
        POLICY_ACTION_JOINT_NAMES,
    )
    from mjlab.sim2sim.env_cfg import make_sim2sim_env_cfg
    from mjlab.sim2sim.onnx_policy import OnnxController
    from mjlab.sim2sim.v038_pilot import PILOT_ENTRIES, PILOT_EXTENDED_ONNX
    from mjlab.tasks.getup.config.pikachu_v038.env_cfgs import LIMP_PRONE_JOINT_POS
    import numpy as np
    import yaml

    EXTENDED_KEYS = (
        "recovery",
        "getup",
        "motion_biped",
        "motion_crawl",
        "getup_getdown",
    )

    target = HERE / "models/v038_pilot"
    target.mkdir(parents=True, exist_ok=True)
    ext_dir = target / "extended"
    ext_dir.mkdir(parents=True, exist_ok=True)
    checksums = {}
    checkpoints = {}
    for name, spec in build_controller_specs(version="v038_pilot").items():
        OnnxController(spec)
        ckpt_sha = hashlib.sha256(spec.checkpoint.read_bytes()).hexdigest()
        expected_ckpt = PILOT_ENTRIES[name]["sha256"]
        if ckpt_sha != expected_ckpt:
            raise ValueError(
                f"{name}: checkpoint {ckpt_sha[:12]} differs from PILOT_ENTRIES {expected_ckpt[:12]}."
            )
        digest = hashlib.sha256(spec.onnx_path.read_bytes()).hexdigest()
        destination = target / f"{name}.onnx"
        shutil.copy2(spec.onnx_path, destination)
        checksums[destination.name] = digest
        checkpoints[name] = {
            "task_id": spec.task_id,
            "path": str(spec.checkpoint.relative_to(MJLAB_SRC_PATH.parents[1])),
            "sha256": ckpt_sha,
            "behavior": PILOT_ENTRIES[name].get("behavior", ""),
            "default_joint_pos": list(spec.default_joint_pos),
            "action_scale": list(spec.action_scale),
        }

    extended_checksums = {}
    for key in EXTENDED_KEYS:
        src = Path(PILOT_EXTENDED_ONNX[key])
        if not src.is_file():
            raise FileNotFoundError(f"Missing extended V038 ONNX model: {src}")
        dst = ext_dir / f"{key}.onnx"
        shutil.copy2(src, dst)
        extended_checksums[key] = {
            "file": f"extended/{key}.onnx",
            "source": str(src.relative_to(MJLAB_SRC_PATH.parents[1])),
            "sha256": hashlib.sha256(dst.read_bytes()).hexdigest(),
        }

    cfg_dir = MJLAB_SRC_PATH / "sim2sim_gate/config"
    transitions_yaml = yaml.safe_load(
        (cfg_dir / "v038_gate_transitions.yaml").read_text(encoding="utf-8")
    )
    safety_yaml = yaml.safe_load(
        (cfg_dir / "v038_gate_safety_guard.yaml").read_text(encoding="utf-8")
    )

    sim_cfg = make_sim2sim_env_cfg(version="v038_pilot")
    with np.load(sim_cfg.commands["motion_down"].motion_file) as clip:
        down_quats = clip["body_quat_w"][:, 0, :]
        ref_quat_biped = [float(x) for x in down_quats[0]]
        ref_quat_crawl = [float(x) for x in down_quats[-1]]
        ref_quats_down = [[round(float(x), 6) for x in row] for row in down_quats]
    with np.load(sim_cfg.commands["motion_up"].motion_file) as clip:
        up_quats = clip["body_quat_w"][:, 0, :]
        ref_quats_up = [[round(float(x), 6) for x in row] for row in up_quats]

    orch_config = {
        "joint_names": list(POLICY_ACTION_JOINT_NAMES),
        "limp_prone_joint_pos": [
            float(LIMP_PRONE_JOINT_POS[j]) for j in POLICY_ACTION_JOINT_NAMES
        ],
        "crawl_joint_pos": [
            float(CRAWL_JOINT_POS[j]) for j in POLICY_ACTION_JOINT_NAMES
        ],
        "ref_quat_biped": ref_quat_biped,
        "ref_quat_crawl": ref_quat_crawl,
        "ref_quats_down": ref_quats_down,
        "ref_quats_up": ref_quats_up,
        "transitions": transitions_yaml,
        "safety": safety_yaml,
        "extended_models": {k: f"v038_pilot/{k}.onnx" for k in EXTENDED_KEYS},
    }
    (target / "orchestrator_config.json").write_text(
        json.dumps(orch_config, indent=2) + "\n", encoding="utf-8"
    )

    manifest = {
        "profile": "v038_pilot",
        "status": "local-preview-only",
        "sha256": checksums,
        "extended": extended_checksums,
        "checkpoints": checkpoints,
        "native_source_commit": subprocess.check_output(
            ["git", "rev-parse", "HEAD"], cwd=MJLAB_SRC_PATH.parents[1], text=True
        ).strip(),
        "source": str(PILOT_ROOT.relative_to(MJLAB_SRC_PATH.parents[1])),
    }
    manifest_text = json.dumps(manifest, indent=2) + "\n"
    manifest_path = target / "manifest.json"
    if not manifest_path.exists() or manifest_path.read_text(encoding="utf-8") != manifest_text:
        manifest_path.write_text(manifest_text, encoding="utf-8")
