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

    from mjlab.sim2sim.onnx_policy import OnnxController

    bundle = json.loads((PILOT_ROOT / "BUNDLE.json").read_text())
    validation = bundle["consumer_validation"]
    if validation["execution_status"] != "completed":
        raise ValueError("Native pilot consumer validation is incomplete.")
    reports = []
    for case in validation["cases"]:
        report = PILOT_ROOT / case["summary"]
        if (
            not report.is_file()
            or hashlib.sha256(report.read_bytes()).hexdigest() != case["summary_sha256"]
        ):
            raise ValueError(f"Missing or changed native validation report: {report}")
        reports.append(json.loads(report.read_text()))
    target = HERE / "models/v038_pilot"
    target.mkdir(parents=True, exist_ok=True)
    checksums = {}
    checkpoints = {}
    for name, spec in build_controller_specs(version="v038_pilot").items():
        OnnxController(spec)
        if (
            hashlib.sha256(spec.checkpoint.read_bytes()).hexdigest()
            != bundle["entries"][name]["checkpoint_sha256"]
        ):
            raise ValueError(
                f"{name}: checkpoint differs from the native pilot bundle."
            )
        checked = json.loads(
            (spec.checkpoint.parent / "exports/validation.json").read_text()
        )
        digest = hashlib.sha256(spec.onnx_path.read_bytes()).hexdigest()
        if digest != checked["consumer_sha256"]:
            raise ValueError(f"{name}: ONNX differs from native validation.")
        for report in reports:
            model = report["models"][name]
            if (
                model["onnx_sha256"] != digest
                or model["checkpoint_sha256"] != checked["checkpoint_sha256"]
                or model["task_id"] != spec.task_id
            ):
                raise ValueError(f"{name}: policy differs from the native rollout.")
        destination = target / f"{name}.onnx"
        if (
            destination.exists()
            and hashlib.sha256(destination.read_bytes()).hexdigest() != digest
        ):
            raise ValueError(f"Refusing to replace a different policy: {destination}")
        shutil.copy2(spec.onnx_path, destination)
        checksums[destination.name] = digest
        checkpoints[name] = {
            "task_id": spec.task_id,
            "path": str(spec.checkpoint.relative_to(MJLAB_SRC_PATH.parents[1])),
            "sha256": checked["checkpoint_sha256"],
            "validation": checked,
            "default_joint_pos": list(spec.default_joint_pos),
            "action_scale": list(spec.action_scale),
        }
    manifest = {
        "profile": "v038_pilot",
        "status": "local-preview-only",
        "sha256": checksums,
        "checkpoints": checkpoints,
        "native_source_commit": subprocess.check_output(
            ["git", "rev-parse", "HEAD"], cwd=MJLAB_SRC_PATH.parents[1], text=True
        ).strip(),
        "native_validation": validation,
        "source": str(PILOT_ROOT.relative_to(MJLAB_SRC_PATH.parents[1])),
    }
    (target / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
