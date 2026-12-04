# Interactive 3D demos (`demo3d.js`, `assets/demo3d/`)

Three viewers after the project video: geometry-aligned actions, counterfactual action following (withdraw / reroute), dexterous execution in simulation.
three.js r170 is vendored in `assets/vendor/` (import map in `index.html`). Each viewer is driven by its paired video (the video is the clock).

| Demo | Data | Built by | Source |
|---|---|---|---|
| geometry | `assets/demo3d/geometry/` (+ `action_ours.mp4`: action video over EgoSpace video, 16 fps) | `export_pc.py` | HOT3D clip-003120 0-80, project-video scene 3 (`EgoSpace/page/tools/video/scene3d.py`); background points (flag 2) only in head-camera view |
| counterfactual | `assets/demo3d/cf_{withdraw,reroute}/` + page videos `cf-withdraw-clip-001995.mp4`, `cf-reroute.mp4` | `export_pc.py` | units 001995_69-149 / 002054_69-149 via `cf3d.CF3D` (same crop and depth rescale as the cf3d videos) |
| sim | `assets/demo3d/sim/` (+ `egospace.mp4`, the H2O EgoSpace rollout) | `export_sim.py` (any python with mujoco + fast_simplification) | SPIDER task `pico_plate_edit/h2o_evaluation/spider_dataset/processed/h2o/xhand/bimanual/reconstructed__subject3_ego__o2__2` |

The HOT3D SPIDER rollouts of sim examples 2/3 (002301, 002140) were under `/DATA2/jc/jc/outputs`, which was empty on 2026-12-04, so only the H2O example is interactive.
