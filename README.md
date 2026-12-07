# Pikachu XR

Browser-based Pikachu robot simulation with WebXR hand interaction for Apple Vision Pro.

[Open Pikachu XR](https://yueyuanh.github.io/Pikachu_XR/)

This repository publishes the static site from the root of `gh/pikachu_xr`.
The site includes biped and quadruped locomotion, a collapsible left-hand menu,
photographic skies and ground, and the Poké Ball fetch interaction.

Right-hand gestures:

- Thumb and middle finger: summon and hold the ball, swing and release to throw.
- Thumb and pinky, held for 0.6 seconds: reset the simulation.
- Thumb and ring finger, held for 0.6 seconds: recenter the view.

The robot returns in front of the observer and faces them before presenting the ball.
Turn the left palm toward yourself to hide the menu. Turn the hand back to restore
its folded ball.

GitHub Pages provides HTTPS. Local certificate files and diagnostic logs are excluded.
The local XR development server provides log collection separately.

Original application: [mjswan](https://github.com/Yueyuanh/mjswan).
Asset and dependency credits are included in `NOTICE`, `THIRD_PARTY_LICENSES.md`
and `skybox/FIELD-LICENSE.txt` and `skybox/MIRAMAR-LICENSE.txt`.
