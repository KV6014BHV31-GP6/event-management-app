# Ben · Registration and review

This directory contains the editable Blender performance and two Remotion compositions. `BenPilot14` is 420 frames. `BenRegistration75` is 2,250 frames. Both use 1920 × 1080 at 30 fps. The source can be replayed independently of the application checkout.

The film worker authored the source on BEEAWA-46 and opened, built, measured and sampled the scene with Windows Blender 5.2.5. The generic adult participant has a skinned MPFB body, the default 163-bone armature, fitted eyelids, eyes, lashes, brows, teeth, tongue, short hair and a collared outfit. Each of the ten image textures is packed. `assets.json` records the MPFB pin, CC0 pack, relative asset paths and 32 constituent file hashes. The portable Blender distribution supplies the bundled Inter font. Its copyright and OFL 1.1 text accompany the font under `remotion/font`. The scene geometry, paper lettering, performance and synthesized handling sounds were authored for this edit.

## Picture and sound edit

| Master frames, end exclusive | Picture |
| --- | --- |
| 0–180 | Shoulder initiates the reach. The wrist settles, thumb and fingers close on the handset, the elbow bears the lift, and the other hand pinches the sample sheet. |
| 180–690 | Signed-in Participant, supporting-file control, filename, upload and submission from actual footage. |
| 690–960 | Same application's actual Pending receipt. |
| 960–1350 | Authorized Organizer opens that application, inspects its file and records eligibility. |
| 1350–1620 | Separate, labelled fixtures. Available-place outcome, then full-event Pending → authorized decision → saved waiting state and count. |
| 1620–2100 | Source-backed peer observation, change and same-build technical retest. The chosen before image must be cleared for display and stripped of private data. Use the owner's evaluation evidence to finalize the words. |
| 2100–2250 | Same participant lowers the phone, lays the sheet beside it and withdraws both hands. |

The pilot uses actor frames 0–179, 90 frames of the real picker/filename interaction, then actor frames 180–329. `edit.json` fixes the cuts and contains short English reads for the voice owner to reconcile with receipts before recording. The app's file control and the selected filename are the filmed evidence. The capture plan records the system file-choice dialog outside the browser video. The handset's enamel back faces the camera during the lift.

## Recreate the scene

Use Python 3.11+ and the prepared MPFB 2.0.18 extension and core pack. The runtime directory contains `extension-repository/mpfb/` and `assets/`. An alternate asset root can be passed with `--assets`. Each invocation creates a **new** attempt directory containing its command, PID, exit status, log and output. For an interrupted job inspect its `job.json`, Blender PID and output directory before starting another attempt. All five Blender user resource paths are attempt-local. The rebuild uses Cycles CPU, seed 2811 and disabled denoising.

Run these Windows commands from this production source directory. The paths below identify this task's prepared runtime and film evidence directory.

```powershell
$r = 'E:/NU_BEN_EXEC_20261128/production/runtime'
$b = Join-Path $r 'blender/blender-5.2.5-windows-x64/blender.exe'
$d = '../../.nu-ben-evidence/film/replay'
python -B blender/run.py --blender $b --runtime $r --attempt "$d/actor" actor
python -B blender/run.py --blender $b --runtime $r --scene "$d/actor/actor.blend" --attempt "$d/build" build --seed 2811
python -B blender/run.py --blender $b --runtime $r --scene "$d/build/performance.blend" --attempt "$d/contact" inspect --all
python -B blender/run.py --blender $b --runtime $r --scene "$d/build/performance.blend" --threads 2 --attempt "$d/stills" render --frames 140,61,278,329 --percent 32 --samples 24
```

For Linux cloud replay set `BEN_RUNTIME` to the prepared runtime directory and `BEN_OUT` to a fresh output root. Build the scene with the Linux binary so each host reads its own Blender file format.

```sh
b=$(command -v blender)
python3 -B blender/run.py --blender "$b" --runtime "$BEN_RUNTIME" --attempt "$BEN_OUT/actor" actor
python3 -B blender/run.py --blender "$b" --runtime "$BEN_RUNTIME" --scene "$BEN_OUT/actor/actor.blend" --attempt "$BEN_OUT/build" build
scene="$BEN_OUT/build/performance.blend"
python3 -B blender/run.py --blender "$b" --runtime "$BEN_RUNTIME" --scene "$scene" --attempt "$BEN_OUT/contact" inspect --all
python3 -B blender/run.py --blender "$b" --runtime "$BEN_RUNTIME" --scene "$scene" --threads 2 --attempt "$BEN_OUT/bench" render --frames 140,61,278,329 --percent 32 --samples 24
```

The camera cuts and FK keys are baked at every integer frame. The two-piece upper and lower arms solve to the wrist target. Forearm twist follows the grip, finger chains solve towards the prop surfaces, the neck and eyes follow the props, and eyelids and mouth corners have separate keys. The prop and wrist share one continuous world-space path during each hold. Independent finger opening and hand retraction take place after the props settle on their supports.

## Benchmark and actor plates

The Windows final-source test used two threads at 32% and 24 samples. Frames 140, 61, 278 and 329 took 12.63, 11.94, 10.49 and 9.59 seconds respectively. Measure the same frames on the replay machine. Inspect grain on skin, alpha hair, dark sleeve and moving paper. Then measure frames 61 and 140 at 100%/32 samples with four CPU threads. Use `--samples 64` for the same two frames if grain or temporal shimmer remains visible. Choose the thread count to suit the available CPU allocation. Estimate the 180 opening frames and 150 closing frames using the measured medium-shot and insert costs. Keep timing receipts from the chosen host and settings.

The following are controller replay commands for the **pilot** after setting `BEN_SAMPLES` and `BEN_THREADS` from that benchmark. The 330 actor frames serve both edits. Input start numbers and inclusive frame ranges are explicit.

```sh
python3 -B blender/run.py --blender "$b" --runtime "$BEN_RUNTIME" --scene "$scene" --threads "$BEN_THREADS" --attempt "$BEN_OUT/plates" render --frames 0-329 --percent 100 --samples "$BEN_SAMPLES"
ffmpeg -n -v error -framerate 30 -start_number 0 -i "$BEN_OUT/plates/%04d.png" -frames:v 180 -an -c:v libx264 -crf 14 -pix_fmt yuv420p "$BEN_OUT/opening.mp4"
ffmpeg -n -v error -framerate 30 -start_number 180 -i "$BEN_OUT/plates/%04d.png" -frames:v 150 -an -c:v libx264 -crf 14 -pix_fmt yuv420p "$BEN_OUT/closing.mp4"
```

Use `--frames 60-74` or `--frames 278,140,61` with a fresh attempt to rerender a range or seek out of order. Keep earlier candidates. Use the build receipt and frame identities when assembling the plates from several attempts.

## Load the real footage and measured English takes

From the project directory use `python -B conform.py template pilot PATH` or `python -B conform.py template master PATH` to create a new editable input JSON. Paths can be absolute or relative to that JSON. These templates contain planned take names and draft words. An unresolved pin or required frame window stops preparation.

1. Set `buildSha` to the filmed build's full Git SHA. Pin the capture worker's completed `public/source-manifest.json` in `captureManifest` with `path` and lowercase `sha256`. Use its recorded fixture IDs for `fixtures.primary` and `fixtures.full`.
2. For each actual browser excerpt select its `take` from that manifest. Watch the raw footage against its action log. Set `inFrame` in 30-fps **composition ticks** from the start of the source video. Native 25-fps footage can be used directly. Set `playFrames` to the desired moving interval. A shorter interval explicitly holds the last selected source frame until the cut. Allocate holds for the filename, receipt, organizer detail and both terminal states. Check every interval on the actual video.
3. For the actor clips or a cleared evaluation still, leave `take` null and supply the actual file path and SHA-256. A still uses `kind: "still"` and `inFrame: 0`. Both actor clips reference their `build.json` receipt by ID in `performanceReceipt`. Each shot carries its receipt IDs in `receipts`. The master uses the same primary fixture from participant submission through its available-place outcome, then the second fixture for all three full-event shots. Give evaluation derivatives their actual `sourceBuild`. Preserve the historical origin of the peer observation.
4. The top-level `receipts` object maps an editor-selected ID to a real `{path,sha256}`. Point to the matching raw action log, readback, evaluation artefact, or actor build record. The controller verifies what those receipts establish. The staged public directory contains media and the caption font. Receipts stay local.
5. For each intended voice window, have the voice owner record the final reconciled text with Kokoro 0.6.1 and `bm_george`. The supplied voice runtime records MIT package and Apache-2.0 model licences. Use the actual PCM WAV, hash, source receipt IDs and a start frame inside its window. Enter phrase-level `cues` with the exact spoken `text`, `startMs` and `endMs` measured **relative to that take**. The conformer measures the WAV header and refuses clipped takes, overlapping cues or word mismatches. Re-record a shorter line if it overflows. Burned English captions and UTF-8 SRT come from the same conformed cue objects.
6. For the master, `gates.freeze` names a real root acceptance receipt with `status: "ACCEPTED"`, `by: "root"` and the matching `buildSha`. `gates.pilotApproval` names root's sound-and-picture review receipt with the same status and reviewer, the `pilotSha256` of the approved MP4, and `actorPerformance.opening` and `.closing` set to the SHA-256 of the corresponding performance receipts. `gates.approvedPilot` pins the actual pilot MP4. A controller may record this small machine-readable acknowledgement alongside its detailed review. The frozen-candidate record alone leaves this gate open.

```sh
(cd remotion && npm ci --ignore-scripts --no-audit --no-fund)
python3 -B conform.py prepare "$BEN_OUT/pilot-input.json" "$BEN_OUT/pilot-edit"
python3 -B assemble.py "$BEN_OUT/pilot-edit" "$BEN_OUT/pilot-review"
```

On Windows from this production directory the corresponding invocations are:

```powershell
Push-Location remotion
npm.cmd ci --ignore-scripts --no-audit --no-fund
Pop-Location
$probe = 'E:/NU_Local_Environment_20261014/demo-video/20261027-114510-PR38/tools/ffprobe.exe'
$ff = 'E:/NU_Local_Environment_20261014/demo-video/tools/imageio_ffmpeg/binaries/ffmpeg-win-x86_64-v7.1.exe'
python -B conform.py prepare "$d/pilot-input.json" "$d/pilot-edit" --ffprobe $probe
python -B assemble.py "$d/pilot-edit" "$d/pilot-review" --ffmpeg $ff --ffprobe $probe
```

`assemble.py` uses the pinned installed CLI, renders H.264/AAC, remuxes with faststart, verifies the decoded frame count, frame PTS, duration and audio format, and performs a full audio/video decode. It retains the original encode, output hash and probe. The pilot outputs are `BenPilot14.mp4` and `BenPilot14.en.srt`. After root accepts the pilot with sound and clears the product freeze, run the same two commands with the master input and fresh master directories for `BenRegistration75.mp4` and `BenRegistration75.en.srt`.

## Contact and viewing review

`contact-review.json` lists the action, local frame and contact windows. `inspect --all` records both hands at every frame. Distances are millimetres between evaluated skinned finger vertices and oriented prop boxes. Surface intersections use evaluated mesh BVHs, including the handset trim, paper, supports and wardrobe. Distances include a small visible-surface allowance at the pads. The held-tail drift is measured in prop coordinates. `contact-summary.json` identifies each frame with a detected crossing. The script exits nonzero on crossings and retains its diagnostics.

At 1× with sound, inspect reach anticipation, the grip before lift, eye direction, the moment the page clears the folio, the phone touchdown, and both releases. Scrub the adjacent frames of 61, 66, 102, 262, 278, 287 and 300. Check that wrist rotation and finger silhouettes read naturally from both cameras. Listen for the phone tap and paper brush against speech. Watch the 14 seconds as a single cut, read the real filename at its intended size and verify the subtitle aloud against the take. Record timecoded corrections and compare the revised shots before authorizing the master.

Run the source-only regression checks with `python -B -m unittest discover -s . -p test_conform.py -v`. Local proof, failure attempts, selected stills and packed blends are in the film worktree's `.nu-ben-evidence/film/`. The local checks cover authored motion geometry, selected frames and composition bundling. Actual media conformance, voiced pilot playback, independent quality review, and the master require the controller's media and decisions.

Remotion guidance used for the implementation is version 4.0.547. [Markup](https://github.com/remotion-dev/remotion/blob/v4.0.547/packages/skills/skills/remotion-markup/SKILL.md) · [Captions](https://github.com/remotion-dev/remotion/blob/v4.0.547/packages/skills/skills/remotion-captions/SKILL.md) · [Render](https://github.com/remotion-dev/remotion/blob/v4.0.547/packages/skills/skills/remotion-render/SKILL.md)

## Controller render and exact duration

The controller added `blender/render_eevee.py` after benchmarking the unchanged articulated scene on the existing Windows graphics runtime. It uses EEVEE at 32 samples with compositor OpenImageDenoise, normal and diffuse-color guide passes. It preserves the actor, camera, keyframes and prop geometry. The pilot uses the full 1920 × 1080 render. Run the same isolated launcher with action `render_eevee`, for example:

```sh
python3 -B blender/run.py --blender "$b" --runtime "$BEN_RUNTIME" --scene "$scene" --threads 4 --attempt "$BEN_OUT/plates-eevee" render_eevee --frames 0-329 --percent 100 --samples 32
```

Every completed frame has a timing and SHA-256 entry in `render-receipt.json`. A task-local `stop.request` stops at the next frame boundary. A fresh attempt is required after a stop; previous images and logs remain unchanged. EEVEE requires a supported graphics context. The CPU Cycles renderer remains available for replay on a host without one.

`assemble.py` accepts an optional `--cli-entry` for the reviewed loopback-only cloud adapter. Its default is the installed native Remotion CLI. After rendering, the controller copies the video stream and conforms AAC presentation to the exact edit duration. The final verification checks video, audio and container duration, as well as decoded frame count and complete A/V decoding. This addresses the observed 1.003-second container from the one-second runtime smoke; it is not a claim that the final film has passed before its own probe and review.
