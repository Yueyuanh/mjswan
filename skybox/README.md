# Pikachu skybox library

These 4096 x 2048 JPEG panoramas are derived from the same local cube-map library
used by `mjlab.sim2sim_gate --v038`. Source photographs are in the sibling
`skybox/field-skyboxes/` and `skybox/envmap_miramar/` directories. The original six
faces are resampled with upstream `mjlab.viewer.viser.skybox.panorama`, including
its Miramar polar-face orientation corrections. JPEG encoding uses quality 93.

FishPond, Footballfield, Footballfield2, Meadow, Sorsele, Sorsele2 and Sorsele3 are
by Emil Persson (Humus), https://www.humus.name/, under CC BY 3.0:
https://creativecommons.org/licenses/by/3.0/. See `FIELD-LICENSE.txt`.
Miramar is by Jockum Skoglund (hipshot), https://www.zfight.com/. The original
author permits modification with attribution. See `MIRAMAR-LICENSE.txt`.

`index.json` lists the library and a black-background entry. Background selection
changes rendering only. The original simulation ground, lights, collision and
policy remain in place. Photo ground projection belongs to the native viewer.

To regenerate from the repository root:

```sh
env -u VIRTUAL_ENV PYTHONPATH=src:../mjlab_pikachu/src \
  uv run --project ../mjlab_pikachu --no-sync \
  python -m pikachu.browser.sync_skyboxes
```

The site build copies this directory into `pikachu/dist/skybox/` for static
hosting. The live development frontend uses that same directory through its data
server. No external image CDN is required.
