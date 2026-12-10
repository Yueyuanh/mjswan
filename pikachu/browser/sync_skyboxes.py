"""Convert the native viewer's local sky library into portable site backgrounds."""

from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

from mjlab.viewer.viser.skybox import discover_skies, panorama

HERE = Path(__file__).resolve().parents[1]


def sync(source: Path, output: Path) -> None:
    skies = discover_skies(source / "field-skyboxes")
    skies.update(discover_skies(source))
    if not skies:
        raise ValueError(f"No complete skyboxes at {source}")
    output.mkdir(parents=True, exist_ok=True)
    entries = [{"id": "black", "label": "Black", "path": None}]
    for name, folder in skies.items():
        filename = name.lower() + ".jpg"
        panorama(folder).save(output / filename, quality=93)
        label = {"Footballfield": "Football 1", "Footballfield2": "Football 2"}.get(
            name, name
        )
        entries.append({"id": name, "label": label, "path": filename})
        print(f"Converted {name}", flush=True)
    (output / "index.json").write_text(json.dumps(entries, indent=2) + "\n")
    shutil.copy2(
        source / "field-skyboxes/Meadow/readme.txt", output / "FIELD-LICENSE.txt"
    )
    shutil.copy2(source / "envmap_miramar/README.TXT", output / "MIRAMAR-LICENSE.txt")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=HERE.parents[1] / "skybox")
    parser.add_argument("--out", type=Path, default=HERE / "skybox")
    args = parser.parse_args()
    sync(args.source, args.out)


if __name__ == "__main__":
    main()
