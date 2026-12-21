# Release 0.3.4 — External FBX textures

- Import one FBX together with its JPG/PNG/WebP/GIF/BMP textures, or select a parent directory using **Import folder**. Subfolders such as `.fbm` are included. If a folder has several models, select the desired model and images manually.
- A per-import Three.js LoadingManager resolves supplied images by relative path, longest matching path suffix, then unique case-insensitive basename. Embedded blob/data resources remain supported. Missing or ambiguous names use a neutral image and are reported in the panel and browser diagnostics, not fetched from stale URLs.
- **Add / repair textures** reloads an existing FBX with supplied images; save the repaired asset as a new library entry. The existing entry is unchanged.
- Model bytes and texture bytes are retained in the private SQLite avatar library. Textured downloads return a ZIP with the original model and supplied relative image paths; internal FBX paths are not rewritten. Extract and use Import folder to reopen. External applications may still require relinking.
- Limits: 80 MiB model, 80 MiB additional textures, 32 MiB per image, 64 images, 500 MiB total per library. Browser-supported image formats only. Browser access is limited to explicitly selected files.
- Validation: 42 tests passed; 9 test errors caused by missing Flask, including the new API round-trip test. FBX loader lifecycle is mocked; no real model was supplied for rendering verification.

# PERSONAS / Motion Lab

A local-first Flask + SQLite motion studio: webcam or local video → browser landmark inference → motion interpretation → a rigged 3D persona. An original stylised adult female avatar is constructed in Three.js with a Mixamo-style bone hierarchy, segment-skinned body meshes, articulated fingers and a procedural expressive face. No commercial avatar assets are redistributed.

## Run on macOS — managed updates

One-time setup: stop any old Flask or watcher process (Ctrl+C in its terminal). Save the separate `watch.zsh` file in your repository root and place the version ZIP in `updates/`. Do not extract the release ZIP. Preserve `.git/` and `instance/`.

```bash
cd ~/Documents/works/webxr-personas
chmod +x watch.zsh
mkdir -p updates
./watch.zsh
```

Open the URL printed by the watcher in Chrome or Edge (normally http://127.0.0.1:8765). Keep its terminal running; Ctrl+C stops both the watcher and the managed Flask process. Use `./watch.zsh --port 8790` for another port. Python 3.10+ with venv/pip is required; Node.js is optional for JavaScript syntax checks. Internet access (or a populated pip cache) is needed for Python dependencies; the first browser run also loads CDN libraries and MediaPipe task models. No Node build step is required.

### Watcher diagnostics and rollback (v0.2.5)

Preferred port: 8765. Always try this port first on startup/restart; if occupied, try subsequent ports in ascending order (skip 5000 unless explicitly requested). A previous fallback recorded in runtime.json never overrides the preferred port. `--port` sets a different preferred port with the same fallback policy. The actual URL is written to `.deploy/runtime.json`. Port selection is best effort; a competing process can still bind before Flask starts. If the port changes, open the new URL manually.

Interactive terminals show a single in-place status line with cycle number, release, process status, ZIP count and URL. Idle scans never append to the terminal history or watcher.log. Non-interactive output contains events only. Colour is enabled on a terminal unless `NO_COLOR` is set. Build output is streamed to the terminal and recorded in per-release build logs. `.deploy/logs/watcher.log` contains plain text; `history.jsonl` contains package checksums, changed paths and file hashes, command outcomes, deployments and rollback events. Server logs are separate. Logs, snapshots and backups are retained locally; prune periodically.

While the watcher runs, open a second terminal in the repo and use:

```zsh
./watch.zsh --status
./watch.zsh --rollback 0.1.3
```

Rollback selects a previously successfully deployed release and reuses its environment; it keeps current SQLite data, creates a fresh backup, skips upgrade migrations and checks startup health. Schema-incompatible downgrades may need manual migration/restoration. Automatic failed-cutover recovery restores the pre-cutover database. Manual rollback does not downgrade the watcher. Use `./watch.zsh --interval 5` for a slower scan.

### Drop-in releases

Drop complete, trusted, versioned ZIP packages into `updates/`. The watcher checks every two seconds and waits for two matching file observations. For reliable delivery, write/copy to a `.part` file then rename it to `.zip` within `updates/`. It validates the manifest, SHA-256 hashes and version; unpacks a full app snapshot into a separate release directory; creates a per-release virtual environment; installs dependencies; runs pip check, Python unittest discovery and optional Node syntax checks. The current Flask app stays available during staging and testing. On success it stops the old process, backs up SQLite, runs an optional `migrations/upgrade.py`, starts the candidate and checks `/api/health` for its exact version. On failure it restores the database backup and restarts the previous app. Open studio tabs poll for a release change and reload automatically; camera input and imported models may need to be reselected. Unsaved UI state is lost on reload.

Build a full release from the Git working tree (not a diff):

```bash
python3 tools/release.py 0.1.6 --output updates/webxr-personas-0.1.6.zip
```

The builder includes `app.py`, `VERSION`, `requirements.txt`, `README.md`, and files in `static/`, `templates/`, `tests/`, `migrations/`, `personas/`, `services/`, `models/` and `app/`. Tests must use unittest discovery. An optional migration script should use the `PERSONAS_INSTANCE_DIR` environment variable to locate the live database, perform a transactional and idempotent upgrade, and exit nonzero on failure. It runs after the old server stops. Test migrations with a copy of the database before release. The watcher worker and its tools can be updated by application releases containing all four versioned watcher files. Package versions are strict numeric MAJOR.MINOR.PATCH and must exceed the active version. `VERSION` in the repository is not automatically modified by the builder or watcher; the package contains the selected version. Git is never automatically committed, pulled or pushed. The active files live in `.deploy/releases/`, not in the root Git working tree. Keep authoring source changes in Git, or use `--source` to package a different checkout.

| Location | Purpose |
| --- | --- |
| `updates/` | Incoming ZIPs |
| `updates/applied/` | Successfully deployed packages |
| `updates/rejected/` | Failed/stale packages and reason files |
| `.deploy/current.json` | Committed version and release directory |
| `.deploy/releases/` | Isolated source snapshots and environments |
| `.deploy/logs/` | Watcher, build and server logs |
| `.deploy/backups/` | SQLite backups before cutover |
| `instance/` | Persistent database and session signing key |

```bash
cat .deploy/current.json
tail -f .deploy/logs/watcher.log
./watch.zsh --status
python3 tools/test_watcher.py
```

The supervisor tests use an offline HTTP fixture instead of Flask. Application API tests are in `tests/`. The watcher runs them in each isolated release environment. A failed dependency install or test never stops the existing healthy server. A post-start failure triggers rollback; data changes during a failed cutover may be discarded. An interrupted cutover is recovered on the next watcher launch if no unmanaged server is listening. This is a local single-user developer workflow, not a production HA system. The process must be running to watch updates. Do not run as root or accept ZIPs from untrusted sources: package tests, migrations, application code and dependency installation execute with your user privileges. Hash checks are integrity checks, not publisher signatures. Releases and backups are retained; periodically prune inactive releases and old backups manually. Never remove the active release or the backup referenced by a pending deployment.

## Workflow

1. Open the studio and select **Run motion demo** to verify that the avatar and motion controls work before allowing camera access.
2. Select **Enable camera**, grant permission and wait for model initialisation. Alternatively open a local video file. Use **Stop** to release the camera.
3. Set mode, smoothing, body/hand/face influence, mirror mapping and inference FPS cap using the floating lil-gui controls (built-in fallback when lil-gui cannot load). Panels drag by their headers and collapse using the minus button. Toggle them individually, reset layout or use the fullscreen button.
4. Stand in good light with your torso and hands visible; step back for legs and feet. Look straight at the camera and press **Calibrate neutral face** to subtract baseline expression scores.
5. Switch between portrait, full-body and close-up framing. Drag the scene to orbit; scroll to zoom. Turn on the skeleton visualisation to debug mapping.
6. Sign in or create an account to save settings and named presets. Optionally tick **Save session summary on stop** before a session. Only duration, gesture count and mode are stored—not raw video, images or landmarks. Sessions started as a guest are not later attributed to an account.

## Behaviour modes

| Mode | Behaviour |
| --- | --- |
| Live mirror | Confidence-gated landmark following with exponential smoothing. |
| Delayed echo | Time-based buffer, adjustable from 0–3 seconds. |
| Responsive | Delayed reflection with stable gesture recognition, cooldown and short blended responses to a raised hand, smile, mouth opening or pinch. |
| Hold pose | Holds the last observed pose; change modes to resume. |

This is a deterministic interaction engine, not a conversational AI or emotional inference model. It does not claim to understand the user's thoughts. Gesture labels are visual movement heuristics; neutral idle motion continues when tracking is lost. For extensions, `MotionEngine.push`, `classify` and `apply` in `static/js/motion.js` are the integration points for behaviour policies, animation clips, or an explicitly consented conversational agent.

## Avatar specification and import

Use **Import rigged GLB / FBX** to load an avatar from disk. The model is not uploaded. GLB is recommended, with embedded textures and no external file dependencies; FBX support is basic and embedded textures are recommended. Prefer a front-facing +Z, Y-up humanoid in T-pose or A-pose. The importer normalises height and ground position. A Mixamo export converted to GLB in Blender is a practical workflow. The mapping recognises `mixamorig:Hips`, `mixamorig:LeftArm`, etc. and selected aliases. The rig report lists missing bones. Hips and Head must be present. All other recognised bones are optional; missing channels are skipped. The default rig is an original 65-bone Mixamo-style hierarchy (including head, toe and finger end bones).

A standard Mixamo body rig generally does **not** include a facial expression rig. For imported facial animation, supply morph targets matching MediaPipe/ARKit-style names (case-insensitive punctuation normalisation), such as `jawOpen`, `eyeBlinkLeft`, `eyeBlinkRight`, `mouthSmileLeft`, `mouthSmileRight`, `browInnerUp`, and the remaining supported categories. Facial mesh morphs are matched by name. The original avatar has procedural eyes, brows, lips and gaze rather than 52 sculpted blendshapes. For realistic rendering, use a licensed, production-quality PBR character with smooth skin weights and a compatible face rig. Imported models are not persisted; select the file again after reload.

### Architecture

```text
Camera / local video       Synthetic demo
         |                       |
 MediaPipe Tasks (local)          |
 pose / hands / face             |
         +------- frame ---------+
                     |
      confidence + temporal buffer
       gesture state + response policy
                     |
      rest-pose bone retarget + morphs
                     |
      Three.js / WebGL / OrbitControls

 Flask JSON API <--> SQLite
    account / settings / presets / opt-in summaries
```

`static/js/tracking.js` loads separate MediaPipe Pose, Hand and Face Landmark tasks (GPU preferred, CPU fallback) to provide independent partial tracking. Pose uses 33 landmarks, each hand has 21, and Face Landmarker provides facial landmarks and expression coefficients. The retargeter uses rest-axis rotations, approximate palm twist and per-finger joint directions; head rotation is estimated from face landmarks. No server-side pose inference is required. Model inference is synchronous with a configurable rate cap, so slower devices may drop rendering frames. A worker-based pipeline and constrained IK are future optimisation steps.

## Database and privacy

`instance/personas.sqlite3` and `instance/secret.key` are created automatically; neither belongs in Git. Passwords are hashed using Werkzeug; API changes require a CSRF token and account-protected records are scoped to the signed-in user. Set `PERSONAS_SECRET_KEY` to an appropriate persistent secret and `PERSONAS_HTTPS=1` for secure cookies behind HTTPS. This is a local development MVP; production deployment requires HTTPS, WSGI hosting, login throttling, operational monitoring, backups, dependency pinning/auditing, account management and a reviewed content/security policy. CDN requests expose normal network metadata; camera frames are not deliberately sent to any network endpoint by this app. Do not load untrusted imported assets. No recordings, biometric templates, or face identification are implemented.

## Tests and limitations

```bash
python -m unittest discover -s tests -v
for f in static/js/*.js; do node --input-type=module --check < "$f"; done
```

Manual smoke checklist: demo animation, camera permission and stop, partial model load, local video, facial calibration, hand occlusion, mirror side mapping, echo and hold, import a known Mixamo GLB with facial morphs, fullscreen and draggable panels, account registration, sign-out and re-login, preset isolation and session history deletion.

This build was authored in an offline execution environment: Python and JavaScript syntax were checked, but Flask dependency installation, live browser rendering, actual MediaPipe inference and imported-avatar compatibility could not be exercised there. A single monocular webcam cannot recover accurate depth or occluded fingers/legs; no foot locking, collision, locomotion, physics, WebXR device session, audio, or LLM integration is included. The default avatar uses simple segment skinning (not a photorealistic smooth-weighted production rig). The demo is synthetic and is not proof of webcam tracking accuracy.

## References

- Three.js: https://threejs.org/docs/ (MIT)
- MediaPipe Tasks: https://developers.google.com/edge/mediapipe/solutions/vision (Apache 2.0 code; model terms as distributed by Google)
- Flask / SQLite: https://flask.palletsprojects.com/en/stable/patterns/sqlite3/


# Self-updating watcher

One-time upgrade: stop the original watcher, save `watch.zsh` in the repository root, then run `chmod +x watch.zsh && ./watch.zsh`. Existing `.deploy/`, `instance/`, source files and Git history are preserved. A clean repository waits for the first ZIP instead of requiring unpacked application source.

Afterwards drop complete trusted release ZIPs into `updates/`. Application snapshots may include the four versioned watcher component files (`tools/watch.py`, `tools/release.py`, `tools/test_watcher.py`, `tools/WATCHER_VERSION`). The app version must increase, and the watcher version is compared separately. The existing worker validates and tests both components, deploys the app, then hands off to the stable supervisor. The supervisor starts the new worker and accepts it only after readiness and a short probation; if startup fails, it restarts the previous watcher. The successfully deployed application remains active. Watcher handoff restarts Flask briefly.

The recovery supervisor embedded in `watch.zsh` is intentionally not automatically replaced by worker packages. Changes to that recovery layer require a manual bootstrap patch. Only install trusted ZIPs. Hashes detect accidental corruption, not malicious authorship.

Inspect `.deploy/watcher-current.json` after the first watcher upgrade, `.deploy/watcher-rejected.json` for a failed handoff, and `.deploy/logs/watcher.log` for deployment activity. Before a successful watcher upgrade the embedded recovery worker is the default and `watcher-current.json` may not yet exist.

### v0.1.7 — Camera lifecycle and browser diagnostics

Camera input now requests the system-default camera without resolution constraints first, retries selected recoverable acquisition errors with low-resolution preferences, and supports explicit device selection. Permission, stream acquisition, playback and the first decoded frame have separate diagnostics and bounded waits; late streams are stopped. Camera preview does not depend on the availability of MediaPipe models. Use **Diagnostics** in the header to copy or download the recent browser log, including JavaScript errors, media events and tracking model initialization. Logs remain in browser memory (last 1,000 entries; display last 300) and are not uploaded. The developer console retains normal output. No database or watcher changes. Default port remains 8765. Browser-native permission/driver failures still require testing on the actual device. Model downloads require connectivity to the configured CDN and model host.

### v0.1.8 — Full-window scene, voice and compressed avatars

- The WebGL viewport fills the browser window. The compact toolbar floats over it rather than reserving a navigation row. Camera/tracking, motion, avatar and voice panels can be dragged and collapsed; Input/Voice/Motion/Avatar toggles visibility. Reset layout restores the panel defaults.
- New profiles default to live mirroring, full motion influence and 80 ms smoothing. Existing saved settings are preserved. Use **Live tracking check** to switch to these settings without waiting for a delayed echo. The screen-aware two-bone arm solver uses shoulder/elbow/wrist direction, aspect ratio and estimated depth; when the pose wrist is unreliable it can use a matched hand landmark. Arm state transitions are logged. Occlusion, rig orientation and monocular depth can still limit accuracy.
- **Voice** opens microphone and caption controls. Enable mic for local amplitude/spectral mouth animation (jaw opening and lip rounding); this is approximate, not phoneme-aligned lip sync. Start captions separately using the browser's speech recognition service. On-device recognition is the default when available; explicitly choose the browser speech service if local recognition is unsupported. Browser service may transmit audio to its provider. Captions are displayed over the scene, not saved; microphone data is not uploaded to Flask. Compatible facial morphs are required for imported-avatar mouth animation.
- GLB import detects `KHR_draco_mesh_compression` and `EXT_meshopt_compression`, configures Three.js DRACOLoader and MeshoptDecoder, logs detected extensions and decoding outcomes, and times out stalled imports. Draco WASM/JS files are fetched from the version-pinned Three.js 0.169.0 CDN, so network access is needed. KTX2/Basis texture decoding is not included. Uncompressed GLB and FBX remain supported; imported avatars still need a compatible rig.
- No watcher, database schema or port changes. New settings are compatible with existing profiles. JavaScript syntax, mocked loader wiring, synthetic overhead arm directions, audio envelope and mocked camera lifecycle were verified locally. Actual speech, camera, WebGL and compressed GLB decoding were not exercised in this environment; Flask dependencies were unavailable.

## 0.1.9 — inference scheduling

Tracking prefers a classic Web Worker with OffscreenCanvas and transferable ImageBitmap frames (max width 640, aspect preserved). One frame in flight; no queue. If worker startup or runtime fails, a paced main-thread fallback continues tracking outside the animation callback. Fallback can still generate long-task warnings. Per-model inference timings and periodic throughput summaries are logged during tracking. Diagnostics DOM updates occur only while its dialog is open. Arm state logs require a stable state for 350 ms. MediaPipe square ROI warning originates in its graph; this release does not modify that graph or suppress the warning. Browser/device compatibility requires live validation.

## 0.2.0 — Motion session recorder and microphone policy

- The Flask response now uses `microphone=(self)` rather than `microphone=()`, and allows same-origin on-device speech recognition. Microphone access still requires the browser/OS permission and a secure context (localhost or HTTPS). Diagnostics include the document policy and permission state.
- Open **Recorder** from the floating toolbar. Record captures the rendered avatar's local joint quaternions and effective facial coefficients at a target of 15 Hz. Pause removes the paused time from the timeline; Stop creates an unsaved draft. Name and Save writes it into SQLite. Save errors retain the draft; the draft can also be exported before saving. The release refresh is deferred while a draft exists. A take is limited to 300 seconds; the per-owner library is limited to 100 sessions/150 MiB of JSON, with 24 MiB per import/request.
- Optional caption events are captured only when checked. Raw camera frames, raw audio and original tracking landmarks are not recorded. No speech synthesis or recorded audio playback is included.
- Guest recordings are scoped to the browser's signed session cookie; sign in for account-scoped recordings. The library supports playback, rename, delete, export and import. Clearing cookies may make guest recordings inaccessible; export them first. Existing user tables and the database path are preserved.
- `*.personas.json` is the versioned native interchange format (`format: personas.motion`, `version: 1`, seconds, local XYZW rotations, named bones and rest transforms, normalized facial coefficients, optional caption timeline). Playback maps common bone names and rest-relative rotations, with interpolated joint and face values. Best fidelity is with the same rig; different bone axes/hierarchies may require external retargeting.
- `*.glb` is an animation-only glTF 2.0 hierarchy and joint rotation clip, with no mesh, skin, facial morph animation, captions or raw media. Use a compatible DCC retargeting workflow. Native JSON (not GLB) is the recorder's import format. Imported rigs with intervening unrecognized parent nodes may require additional retargeting. No guarantee of compatibility with every DCC importer.
- Tests: API tests cover permission header, guest/account isolation, lifecycle, validation and CSRF; JavaScript tests cover timeline interpolation and GLB binary structure. Browser webcam/microphone and DCC import need live verification.

### v0.2.1 — Saved avatars and combined input

- Avatar & scene: import a self-contained GLB or FBX, enter a name and click **Save current import**. Select a saved entry to Load, Rename, Download or Delete. The original bytes are stored in the persistent SQLite database, so compression and rig information survive a restart, watcher upgrade and export. Existing database backups include the library. Guest and account libraries are separate; a guest library requires the original browser session cookie. 80 MiB per file, 50 files / 500 MiB per library. FBX files should embed all textures; external assets are not bundled. GLB external buffer/image URLs are rejected on save. Store only trusted models.
- Camera & tracking: **Enable camera + mic** requests audio and video in one getUserMedia call, splitting their tracks for independent processing. **Camera only** and the Voice panel's **Enable mic** are still available. **Stop inputs** stops both. Speech captions remain separately opt-in (browser speech recognition may have additional permissions and network requirements). Browser/macOS permissions must still be granted; on failure use the individual device buttons and inspect Diagnostics. The input panel displays microphone status.
- Tests: combined request/track separation/cancellation and model validation, plus Flask API round-trip, account isolation and CSRF checks. Browser/media tests are mocked; verify actual devices on the target Mac.

## Physics playground (v0.2.2)

Open **Playground** in the floating toolbar and enable physics. The studio loads the pinned cannon-es 0.20.0 ES module from jsDelivr only when enabled. Gravity, rigid-body contacts, restitution, friction, fixed 60 Hz steps, kinematic avatar hand colliders and distance-constrained whip segments run locally in the browser. Balloons have low effective gravity and slowly descend; soft normal impacts bounce, harder impacts pop and play a short synthesized sound. Adjust the spawn interval and impact threshold; up to 16 balloons are active. The score counts pops and bounces, not unique people or gestures. Disable sound or the playground at any time.

The toolbox displays six original low-poly virtual props (stick, hammer, brush, whip, smartphone, camera) in a floating rack. Select the avatar hand in the panel, then click a prop in the scene or its button. Optionally enable gesture grabbing to equip a nearby prop using a fist or pinch/OK. A stable open palm after a short equip grace period releases the prop; it falls and returns to the rack after roughly three seconds. Release held tools manually if hand tracking is lost. The whip is a physically constrained eight-link chain, not a separate IK solver. Phone/camera are visual props, not actual recording controls.

Hand gestures use geometric heuristics over MediaPipe landmarks, with debounce and mirror-aware avatar-side mapping. The two-hand heart and forward gestures are approximate; fist motion is labelled punch. Tracking losses and unusual angles can misclassify. Gesture recognition does not require a separate model download. Use live mirror mode for direct interaction. Gesture transitions, physics errors and tool lifecycle events appear in browser diagnostics.

The simulation and scores are temporary; the existing motion recorder captures avatar animation, not the physics objects or scores. Physics is optional and off by default. No new server dependencies or migrations. Actual CDN loading, collision response and camera gesture accuracy require browser verification.

### 0.2.3
Microphone signal level (dBFS), microphone controls and live caption toggle now share the camera panel. Speech language and processing are under Speech settings. Saved recordings use one selector and shared actions; existing SQLite sessions remain unchanged.

Action transitions: choose a saved recording, choose **Closest matching pose** (default), **Same relative progress**, **Specified time** or **Beginning**, and set the transition duration (0–3 seconds, default 0.6). Click Play, or Switch / blend while an action is playing. The entry search uses weighted, sign-invariant quaternion distance in the source rig's rest basis, avoiding the final few frames when possible so the incoming clip has room to move. Each switch snapshots the currently displayed joint pose and facial coefficients, then blends with eased quaternion SLERP and linear facial coefficient mixing as the destination clip advances. When a settled clip is playing, both outgoing and incoming motion advance during the crossfade. Interrupting an in-progress transition starts from the actual displayed pose, not the original clip start. This is a pose-to-motion crossfade, not a simultaneous multi-track animation editor, foot locking or automatic motion synthesis. The native recording format and library are unchanged. Camera panel also has a separate overlay visibility checkbox for live and recorded captions; the microphone level continues updating during playback.

### 0.2.4 — local captions and input toggles
Default captions use the installed **OpenAI Whisper CLI** (`whisper`), not the browser speech service. Start microphone then toggle captions. Local Flask receives four-second PCM chunks, transcribes with Whisper `base` (override `PERSONAS_WHISPER_MODEL`), deletes temporary WAV/text, and does not persist audio. First use may download model weights. CLI processes reload the model per chunk, so slow machines can skip chunks while busy. Check `command -v whisper`, `command -v ffmpeg`; if Whisper is in another venv, launch watcher with `PERSONAS_WHISPER_BIN=/absolute/path/to/whisper ./watch.zsh`. No automatic heavy dependency installation. `whisper-cli` (whisper.cpp) is not supported by this adapter. Browser service remains explicitly selectable. Existing captions and recordings are preserved. 

### 0.2.5 — preview-first input controls
The offline preview is the combined activation surface. The compact in-preview toolbar provides independent camera, microphone, caption and file actions. Toggle labels describe the next action, icons show the actual state, and pending device requests can be cancelled. Device and speech configuration live in Input settings. The microphone meter is overlaid on the preview. Caption controls remain disabled until a microphone is active. No changes to the Whisper backend, saved data or watcher.

Embedded actions: GLB and FBX animations on the current avatar appear in a separate group in the same Action library selector as saved recordings. Selecting an action plays immediately, using the existing closest-pose / phase / time / beginning entry modes and eased crossfade. Replay selected is only for repeating the same selection. Embedded clips can be exported or saved as named SQLite recordings; rename/delete are available on the saved copy. Switching avatars replaces the embedded group, not the saved library. The native animation is sampled into the existing 15 FPS motion timeline, including recognised bone rotations, available local bone translations (optional `p` frame field), and supported named facial morph weights. GLB export includes rotations and available translations. Unrecognised nodes, scale animation, materials, arbitrary mesh animation and non-bone root transforms are not preserved; translation retargeting to different skeletons is approximate. Clips exceeding 300 seconds or with no compatible tracks report a diagnostic instead of silently playing. The saved original avatar file retains its complete embedded clips. Existing rotation-only recordings remain readable; no database schema change. No watcher changes.

### 0.2.6 — compact video HUD and local-file playback
- Preview buttons are 26×24 CSS pixels (previously 34×32), with centered 14px icons, docked 3px from the bottom. Microphone level moves to the top of the preview.
- Imported videos expose play/pause, seek, elapsed/duration, mute/unmute and volume controls. Video files start with sound when browser autoplay policy permits; otherwise they start muted and can be unmuted using the speaker button. Camera streams always remain muted to avoid acoustic feedback. The file stops at its end and can be replayed.
- While a file is paused the last tracked pose remains the retargeting input. Video-file audio is audible but not passed into the microphone caption pipeline; existing microphone caption controls remain independent.

### 0.2.7 — adaptive video preview

The floating camera panel now fits the decoded source's actual dimensions, including portrait, square, landscape and ultrawide media. Drag the horizontal resize handle in its title bar to change its width; click it to restore automatic fit. The video and skeleton overlay share the same surface, preserving alignment. File playback controls and source toggles are below the image rather than on top of it; camera controls remain in their compact overlay. Imported videos are not mirrored by default; an independent preview-mirror option is available in Input settings. This does not change the avatar's motion-mirroring parameter. The viewport limits the maximum visible frame size, preserving the entire frame rather than cropping it.

### 0.2.8 — camera-relative root motion

The avatar now has a separate stage root above the normalized imported asset. Motion controls: Stage movement, Body rotation, Vertical movement (off by default), Position sensitivity, Depth sensitivity, Recenter stage position. Calibration uses the first visible shoulders/hips; recenter resets the reference. Image-space torso displacement and relative projected torso size estimate lateral and depth motion. World shoulder/hip direction estimates yaw, including side and rear views where pose detection remains reliable. Tracking loss retains the last root target. Depth and yaw are monocular estimates, not calibrated metric tracking; occlusion and 180-degree turns can confuse pose landmarks. Use full-body framing or zoom out to see the larger movement range. No foot-contact IK is provided.

New motion recordings store optional per-frame stage root position and quaternion, and the static top-level skeleton basis. These fields are backward-compatible with the existing JSON schema. Root transforms interpolate during playback and crossfades; older and embedded actions without stage root data keep the position and heading at action entry. GLB export includes an animated root node for new recordings, with the captured skeleton normalization basis. No database migration is required. Existing watcher is unchanged.

### 0.2.9 — vertical root motion

Height tracking is enabled by default in both the browser and server settings. The stage root follows the calibrated hip centre, with an independent Height sensitivity control (0–2), range −0.85 to +0.95 stage units, and perspective compensation. Motion controls show current height and whether torso tracking is available. Existing explicitly saved disabled settings are preserved; Live tracking check enables both stage and vertical movement, or enable them manually and save settings. Recenter while standing neutrally. Full-body visibility helps avoid floating or floor penetration; foot-contact IK is not implemented and absolute height is approximate. No database migration or watcher changes.

## 0.3.0 — Slow video motion capture

- In the video transport, `Slow ×` accepts a factor from 1 (normal) to 16. For example 4 plays at 0.25× speed. Browser support for very low playback rates varies; errors are reported and the control reflects the actual rate. Pitch preservation is requested; some browsers mute audio at extreme rates.
- Start recording after tracking is ready, then play the video. Video recordings use source media timestamps rather than elapsed wall time. The scheduler uses requestVideoFrameCallback metadata where supported, avoiding reprocessing the same presented frame, and falls back to currentTime otherwise. The recorder samples only fresh tracking results with visible landmarks. Captured sample density depends on source FPS, tracking FPS and processing speed. No interpolated source frames are invented. Normal-speed playback and GLB export use the original timeline. The file take starts at its first valid tracked frame. Use Live mirror for direct motion capture; other modes still record the displayed avatar response.
- Pausing the video does not advance the take. Pausing the recorder removes the uncaptured interval; seeking or replacing the video stops the take for saving. End of video stops the take after a short grace period for pending inference. Changing slowdown during a take does not change the stored timebase. Camera/demo captures remain wall-clock based at 15 FPS.
- Existing limits remain 300 seconds of recorded motion, 4,501 frames and 24 MiB API request size. The recorder stops before the payload reaches the API limit. Dense captures may hit the frame or size limit before five minutes; save and begin another take. Captions are optional microphone events, not imported video audio transcription.
- Regression tests cover speed controls, source timestamps, duplicate filtering, pause/resume, and normal-speed GLB timeline. Offline Chromium playback with mocked inference on a 30 FPS test clip yielded 24 distinct samples at 1× and 47 at 3×, both about 1.5 seconds of recorded source motion. Real MediaPipe inference and Flask integration were not tested in this environment.

## 0.3.1 — Audio-reactive Fun Mode

Click **Fun** in the floating toolbar to enable or disable the visualiser. In Avatar → scene parameters, independently toggle the 360° spectrum and reactive floor rings, change the spectrum colour, or adjust audio intensity. Settings can be saved through the existing profile/preset system. Fun Mode is off by default; there is no additional CDN dependency.

The imported video's audible audio feeds a Web Audio analyser (4096-point FFT, 24 logarithmic bands) and remains connected to the speakers through a single media-element source. The surround repeats the bands across 96 instanced columns; four smaller platform rings use grouped frequency energy and overall RMS to vary colour, opacity and radius. The ring effects respect the existing Stage grid visibility setting. Attack/release smoothing avoids abrupt flashes. Muting, pausing, seeking or stopping the video decays the visualiser toward its idle appearance. The microphone is not routed to speakers or used for these effects. At extreme slow-motion rates browsers may suppress video audio; in that case the effects also fall idle. The effect does not change recorded poses or saved motion timing.

If audio analysis cannot start, click Play or re-enable Fun Mode and check Diagnostics for `[fun]` messages. A failed Web Audio initialization before media routing leaves ordinary media playback available. The graph is reused when changing files to avoid duplicate media-source errors.

Validation: 34 non-Flask regression tests passed, including three new audio/scene integration checks. A Chromium isolated browser test with a generated video/audio clip confirmed real spectrum data, pause/mute handling and media source replacement. Full Three.js scene rendering and Flask API tests were not exercised in this environment (Flask unavailable).

### 0.3.2 — Fun Mode: dance spectrum

Reworked 360-degree spectrum with saturated rainbow colours, larger frequency columns, additive halos and a continuously animated cylindrical background. Four brighter inner rings and travelling floor pulses respond to bass transients, frequency energy and volume. The colour control offsets the palette, and existing Fun Mode intensity and visibility controls remain in effect. No extra dependencies or changes to the avatar rig. The gradient and subtle ambient lighting remain visible during silence; audio-driven motion decays smoothly. No strobing or flashing full-screen lights.

## v0.3.3 — Experimental secondary motion

Open **Avatar & scene → Experimental secondary motion**. Choose Short, Medium or Long hair (off by default). Eleven tapered fashion locks use a pinned, distance-constrained Verlet chain with gravity, damping and approximate skull collision. This is a separate head-attached prop, not replacement hair or a hair mesh editor. Headpiece fit adjusts all dimensions; imported head bone orientation and existing hairstyles may need fitting. Collision does not include the full avatar mesh, shoulders, hands or other strands.

Torso elasticity is optional and off by default. A damped spring driven by torso acceleration adds at most 12 mm of world-space displacement. The included clothed studio avatar has two dedicated morph targets; imported rigs must supply weighted explicit left/right breast/pectoral/chestsoft/secondarychest bones or morph targets named `secondaryChestLeft` and `secondaryChestRight`. Unweighted bones cannot deform a mesh. Ordinary chest/spine bones are never used as soft-tissue targets. The spring guides are optional diagnostic lines, not permanent geometry. Morph channels are signed and should support the negative range. Secondary motion is applied after the base animation and removed before the next animation evaluation, so it does not accumulate or interfere with ordinary motion capture. It is generated at playback time and not baked into recordings or exports.

Parameters are saved through the existing profile/preset mechanism. No new dependency or database migration. Physics and wiring regression tests passed; browser/WebGL appearance, imported skinning and Flask integration are not verified in this environment.

### 0.3.5 — FBX texture recovery
When a model loads with missing external textures, Avatar & scene shows **Locate missing textures**. Choose its `.fbm` directory (or a parent folder), or select the exact missing images. Folder repair scans explicitly selected files, matches unresolved references, and reloads the existing FBX. Unrelated models and images are ignored. Ambiguous matches are reported instead of guessed. Save the repaired avatar to retain its textures. Browser file access requires explicit selection.

## 0.3.6 — Restorable workspace and compact input preview

- On the same browser origin/profile, restore the active saved avatar via its library ID, or restore a temporary GLB/FBX with its external images via IndexedDB. Cache the last video file separately in IndexedDB. Playback position, loop, volume, mute, speed, and preview limits use small localStorage records. The video opens paused; press Play to resume. No live camera or mic permission is requested by restoration.
- Cache is browser-local, subject to quota/eviction, and not a replacement for permanent SQLite avatar/session libraries. Browser data clearing or changing origin/port loses access to this cache. Media selected before this release must be loaded once more. Use Input settings → Preview size & workspace → Forget restored media to remove cached assets. Explicitly stopping/replacing the video clears its restore entry.
- Loop button repeats the video natively. A loop boundary is treated as a seek for motion capture: the current take stops to avoid a backwards timeline.
- Preview defaults to a maximum automatic image width of 400 CSS px; manual resizing uses a title-bar handle and respects user-defined max width/height (defaults 640×420 CSS px) and viewport caps. Native video aspect ratio is retained; resolution does not change preview size. Click the resize handle or Fit compact preview to reset manual sizing.
- Validation: 44 tests passed; nine Flask-dependent tests could not run due to missing Flask. Chromium fixture navigation was blocked by the execution environment; full browser integration not verified.

## 0.3.7 — Experimental two-person tracking

Pose Landmarker is configured for two bodies, Face Landmarker for two faces and Hand Landmarker for four hands. Camera and file sources show numbered, differently coloured skeletons. In Avatar & scene → Multi-person tracking, enable the second avatar, optionally select a saved library character, and adjust stage separation or swap assignments. A separate rig and motion engine drive the second character; short occlusions reserve the assignment. Spatial association is heuristic, not biometric identity, and people crossing or leaving the image can cause reassignment. The second avatar hides after tracking loss (paused video retains its visible state). Multi-person inference is active even when second avatar rendering is disabled, so inference can cost more. The recorder, action playback, playground, microphone-driven mouth motion and secondary-motion effects remain primary-avatar features. Second avatar choice is session-only. Synthetic association and scene wiring tests passed; live MediaPipe and browser rendering not tested.


## 0.3.8 — Flexible multi-person tracking
Under Avatar & scene → Multi-person tracking, choose 1–10 maximum bodies. Each numbered video-overlay slot can be assigned its own saved avatar, the procedural studio avatar, or None. The primary slot uses the existing avatar library and recorder. Auto-fill assigns studio avatars to the first four slots; others can be mapped manually. Use Frame group to widen the view; Stage spread adjusts initial spacing. Swap subjects to correct identity switches. Slot assignments and detection preferences are saved per browser workspace.

Body-only mode skips face/hand inference. Optional global modes share a maximum of two faces and four hands, matched spatially; row checkboxes disable their application, not individual model inference. Tracking count is applied to the MediaPipe Pose Landmarker via setOptions, including in the worker. Group inference may be slow and identities may switch during occlusion. Full group recording and individual face/hand ROI inference are not implemented; recorder and tools still use slot 1.

Validation: synthetic 10-person matching, dynamic model configuration, frame scheduler, and JavaScript syntax checks. Real MediaPipe/browser/Flask integration not tested in the build environment.

## 0.3.9 — Restore finger and fist tracking

- The pre-group builds (including 0.2.1 and 0.3.6) assigned the two detected hands directly to the single subject. The 0.3.7/0.3.8 spatial matcher introduced wrist visibility and distance gates that could discard valid hands before they reached the overlay and avatar. Single-subject matching now jointly pairs two hands with a wider safety bound; multiple subjects still use one-to-one spatial matching, with additional wrist/finger evidence for low-confidence wrists.
- The camera/video overlay draws all reported hand landmarks. Assigned hands use their subject colour; unassigned detections are amber. Hand landmarks are not subject to body-only visibility filtering. The input panel reports detected vs mapped hands separately and distinguishes disabled/missing/failed hand inference. The active avatar rig report lists its recognized finger joints (out of 30).
- With Full or Body + hands enabled, worker frames now retain up to 1280 pixels on the long edge, independent of the preview dimensions. The explicit one-skeleton setting uses the original two-hand model limit; group mode allows up to four hands. Hand detection and presence confidence are 0.45.
- If a visible wrist has no hand detection, an independent IMAGE-mode Hand Landmarker can inspect a square wrist crop and map recovered landmarks back to full-frame coordinates. It loads on demand, processes at most two missing wrists per frame and respects the global hand limit. This can increase inference cost; Body only and Body + face still skip hand work. No fake finger pose is produced on a failed detection.
- The existing finger bone retargeter, recording format and group avatar mapping are unchanged. The **Live tracking check** now enables Full detail and the primary slot's face/hand mapping.

Manual regression check: load a video or webcam, select **Avatar → Multi-person tracking → Maximum skeletons = 1**, select **Full**, and open/close each palm repeatedly in view. Check that the full 21-point hand skeleton follows the fist on the preview, that the hand status reports detected and mapped hands, and that the studio avatar closes and opens its fingers. If detected is positive but the user's imported character does not move its fingers, check the finger-joint count and skin weights. A zero detected count indicates a detector/visibility issue, rather than a missing finger bone. Try Body + hands if inference is slow. Amber means a detected hand has no body assignment.

Synthetic regression tests cover the previous single-subject failure, 21-point crop recovery, raw overlay, hand mode/resolution and multiple-subject isolation. Live MediaPipe GPU/CPU inference and visual fist closure still require a browser smoke test; the crop pass is experimental. Monocular tracking cannot recover completely hidden fingers.

## 0.3.10 — Independent head orientation

- Fixes a skeletal retargeting bug: the previous head solver explicitly zeroed yaw when root turning was enabled and hips/shoulders were not available. Its pose-only branch never estimated pitch, so a close webcam view could leave the head facing forward regardless of real movement.
- Head orientation now uses a 3D orthonormal basis from the face mesh, or the head landmarks of Pose Landmarker (ears, eyes, mouth, nose), without requiring any torso landmarks. Pose-only image geometry is a fallback when world landmarks are absent; nose/ear displacement supplements flattened depth. Lower confidence is accepted for head landmarks than for body limbs. Short losses hold the most recent valid orientation and smoothly relax after 500 ms. This is a monocular estimate, not exact 3D reconstruction.
- Yaw, pitch and roll are independent of the facial-expression gain and the global face inference toggle. Motion has a separate **Head rotation** influence (default 1) and **Facial expressions** gain. Head and neck are driven in camera-relative orientation accounting for the imported bones' bind axes; rotation is constrained relative to the actual parent/torso. Old presets default head rotation to enabled.
- Face association no longer checks the face mesh against body-landmark visibility. It uses head landmark proximity and keeps face assignments one-to-one. Explicit single-person mode restores one-face inference. The preview displays unmatched raw face points in amber, rather than hiding them.
- Camera & tracking includes compact direct **Face** and **Hands** toggles synchronized with the group tracking-detail selector, a head source and angle estimate, and an explicit face detector state. If the face mesh drops out when looking sideways, the Head readout should change to Pose and keep rotating the head.
- Manual check: use one or two skeletons with the camera framing head and shoulders only; test left/right, looking up/down, and ear-to-shoulder tilt. Turn Face off with the new input toggle and repeat: head should continue moving while facial expressions stop following the face detector. Repeat with the studio avatar and an imported Mixamo GLB. The Head readout reports estimated input orientation rather than measured rendered bone angles.
- 54 automated application tests pass, including synthetic head-only yaw/pitch/roll, mirror, profile occlusion, face-to-pose fallback and face assignment without visibility. Nine Flask tests are blocked by the missing Flask package in this environment. No live camera, MediaPipe model execution or actual imported-avatar render was available for verification.

## 0.3.11 — Palm roll, anatomical finger flexion and centred media controls

- Fixes active-state media icon misalignment. The strike-through span was only positioned absolutely when the button was off; when on, its empty element could create a second implicit grid row and push the icon upward. SVGs now sit at the same absolute center in every state. The off-state slash is an independent centered overlay, hidden when on or pending. Button sizes remain compact, and the video transport uses the same fixed center.
- The previous wrist retarget aimed at the middle finger and incrementally applied a clipped ±1.3 radian twist, then reset that aim every frame. The replacement builds a complete orthonormal palm frame from the wrist and four knuckle positions. It retargets the full orientation with quaternions (including palm/back-of-hand reversal) and calibrates the wrist axes from the avatar's actual bind-pose knuckles.
- Conventional forearm-to-hand rigs receive a limited share of the axial twist in the forearm while the wrist supplies the residual. The forearm's direction is preserved; the wrist target does not have the old roll clamp. Rigs without the necessary knuckle mapping fall back to direction-only wrist aiming.
- Each non-thumb digit is solved in palm coordinates with independent MCP spread and MCP/PIP/DIP flexion. Anatomical joint limits, compactness evidence and a continuous four-digit fist correction help prevent fingers splaying or bending backward during a fist. The thumb retains multi-axis opposition/pinch information. Finger targets follow the smoothed rendered palm orientation; terminal finger axes are inferred from preceding segments if the model omits end bones. Brief missed detections hold the last good hand for up to 320 ms; disabling Hands bypasses the hold.
- Existing pose, head, face, multi-person and recording formats are unchanged. Recorded actions continue to store the applied bone quaternions.
- Manual check: enable Hands, frame one raised open hand, turn it from facing the camera to showing the back, and return slowly through an edge-on pose. Close/open a fist at each orientation; repeat with both hands and Mirror on/off. Compare the original Studio avatar and the imported avatar. Check finger-joint count if an imported hand cannot bend. Toggle the camera, microphone and captions, confirm the icons occupy the exact same button center on/off/pending. Finger motion remains approximate for fully hidden fingertips or incomplete/poorly weighted rigs.
- 60 automated application tests passed, including synthetic 90/180/270-degree palm turns, both hands, mirrored poses, fist curl, partial gestures, short occlusion, bind-basis math and CSS positioning checks. Nine Flask-dependent cases could not run. The installed Chromium launcher does not have its actual browser executable in this environment; computed browser geometry, real MediaPipe and imported-avatar rendering therefore still need a live smoke test on the dev machine.

## 0.3.12 — Independent torso and pelvis rotation

- Fixes the webcam regression where head rotation worked but chest rotation stayed forward whenever the hips were out of frame. Previously the stage heading and spine calculation both required visible shoulders and hips; enabling stage rotation also zeroed the spine's yaw.
- Chest orientation now uses the signed 3D shoulder baseline independently of the hip baseline. The pose world landmarks are preferred, with image landmark depth as a fallback. The shoulder estimate allows a lower-confidence far shoulder during profile turns, but rejects missing/collapsed baselines. No facial orientation is used to infer chest yaw.
- The hips set the stage heading when they are visible. The chest follows the remaining relative shoulder rotation through the available spine bones, using their bind-pose axes. With only the shoulders visible, stage heading follows part of the shoulder turn to limit unnatural waist twisting; the rest goes into the chest. This stage turn is an estimate of the hidden pelvis, not a measurement. Switching off **Stage body turn** keeps the stage facing forward while chest yaw remains active, constrained to a plausible range.
- Translation and height calibration still require visible hips and shoulders. A cropped webcam holds the previous position rather than interpreting shoulder motion as a change of height or depth. The camera panel reports shoulder yaw and stage heading, identifying shoulder-only stage estimates and held measurements. Live tracking check enables stage rotation as well as the full motion gains.
- Existing recording format, avatars, head/hand tracking and multi-person assignments are unchanged. Manual live check: frame the shoulders but not the hips, turn the chest to either side with the head held approximately still, then turn the head alone. With full-body framing, keep the pelvis forward and rotate the shoulders, then turn the whole body. Repeat with Stage body turn off: the torso should still respond while the stage stays fixed. Check both mirrored and unmirrored views.
- 62 automated tests pass (71 discovered; nine Flask-dependent cases are blocked by missing Flask), including cropped shoulder-only orientation, independent hips/chest yaw, image-depth fallback, mirror, occlusion, translation hold, reacquisition and wraparound. All JavaScript files pass syntax checks. The real camera, pose model and imported-avatar rendering still require live verification.

## 0.3.13 — Shared floor contact and experimental source-plane calibration

- **Motion controls → Floor contact** defaults to **Feet on floor**. The old independent hip-based vertical position was susceptible to drift, different camera depths and crouching; it could leave multiple avatars floating above or penetrating the stage. In the new mode every live slot independently corrects its root height after the bones have been posed, placing the lowest sampled shoe surface on the common stage plane at Y=0. The visual stage and physics floor share that level. Stage translation and torso/head/hand rotation are otherwise unchanged.
- Foot contact is estimated from the imported rig itself: extrema of vertices weighted to the foot/toe bones are sampled at model load, and evaluated in their current skinned pose each render. Rigs with inadequate foot-weighted geometry use a bind-pose sole proxy at the foot bones. This avoids a full skin/bounds scan every frame; sparse samples/proxies are approximate and incompatible rigs without recognised feet report unavailable. This is vertical grounding, not full foot-lock IK; a planted foot can still slide sideways and a raised hand or knee can intersect the floor.
- A shared source-floor estimator reconstructs approximate camera-space heel/toe points from image and hip-centred world landmarks, under a fixed approximate pinhole focal length. It robustly fits a lower supported plane across subjects and recent frames, requiring lateral and depth spread and several consistent fits. Motion controls reports estimated pitch and roll; **Recalibrate source floor** discards calibration for a changed shot or camera. Seeking or changing sources also resets calibration. The stage remains horizontal; source slope is used to estimate signed foot clearance, not to tilt the rendered scene. This is not semantic floor recognition or metric camera calibration. With static/cropped footage, unusual lenses, moving cameras, occluded feet or poor monocular depth, the source plane may remain unavailable or be inaccurate.
- **Floor + jumps (experimental)** permits airborne clearance when both feet are reliably visible above a calibrated source plane; it falls back to ground contact with no usable estimate. Allow elevation and Height sensitivity control this mode. **Free vertical motion** restores the older hip-based vertical tracking. The default grounded mode intentionally suppresses jumps to prioritise eliminating floating.
- All live avatars use the same floor level. Slot 1 records the applied grounded root and bone positions; existing recorded/embedded actions are not rewritten or clamped during playback. Existing saved settings remain compatible; the floor mode can be saved in the profile.
- Manual verification: play a multi-person dance video, check Feet on floor with different imported models, crouching and feet crossing, then rotate the stage camera to inspect contact. Compare the estimated source pitch/roll and optional jump mode with a clip containing visible feet at different depths. Press Recalibrate source floor after a camera-angle change. Select Free vertical motion to compare the old behavior.
- 65 automated application tests pass (74 discovered; nine Flask-dependent cases blocked by missing Flask). The new tests cover perspective reconstruction, robust tilted-plane fitting with airborne outliers, inadequate spatial evidence, several subjects sharing a plane, and posed shoe sample/root clearance with a scene fixture. All JavaScript syntax checks pass. Real MediaPipe tracking, imported skinned-model rendering and contact on the user's video still require a live dev-machine check.

## 0.3.14 — 3D snowfall and compact floating inspectors

- The toolbar **Fun** button still enables/disables all scene effects. The adjacent sliders button opens the new **Fun effects** inspector: switch **Snowfall** on, which also enables Fun mode, then expand Snow settings. Spectrum, reactive floor rings and snow can be enabled independently; turn spectrum and rings off for a quiet snowy environment.
- Snow is a depth-tested, soft crystalline 3D point field surrounding the stage, not an image overlay. Controls include flake count (100–3,200), world size, fall speed, signed horizontal wind, turbulence, opacity, colour and optional audio response. Snow animates without playing audio. The particle simulation allocates one bounded buffer and one Points object lazily, recycles flakes at the stage floor, and hides immediately when disabled. It does not accumulate on the floor or simulate collisions with avatars. Snow and Fun settings are included in saved profile settings/presets.
- All floating inspectors use compact single-row label/control layouts, small but keyboard-accessible controls, shorter labels, ellipsised selects and tighter spacing. The workspace opens with only the Input panel; open Avatar, Motion, Recorder, Playground or Fun settings from the toolbar. Undragged inspectors share a single right-hand dock so they do not pile up. Drag the title bar to detach an inspector and keep several open; clicking a panel raises it. Reset layout returns to input-only with default positions. Collapse and visibility controls remain functional, and the Recorder toolbar indicates an active/paused recording even if its panel is hidden.
- Motion has collapsible stage/calibration, body/face/hand and performance sections. Echo delay only appears in echo/responsive modes. Elevation controls are hidden in grounded mode. Avatar selection and import are at the top; multi-person and secondary motion settings, model library tools and rig mapping are grouped separately. Hair and spring controls appear only when relevant. Missing texture repair remains exposed even with library tools collapsed. Fun settings have their own inspector, rather than extending the Avatar panel.
- The camera preview retains its native aspect ratio and resizing; its tracking meters/actions are tighter and detailed head/torso/hand diagnostics are in a disclosure. Recorder actions are contextual, with transition and library operations in disclosures. The playground hides its settings and tools while disabled. No source, avatar, motion, speech or physics features have been removed.
- 69 application tests passed on the final run (78 discovered; nine Flask-dependent cases blocked by missing Flask). Snow particle recycling, count/speed/wind limits, audio response, mocked point-renderer lifecycle, unique/connected DOM IDs, dock behavior and conditional controls are covered by new automated tests. An existing timing-sensitive tracking scheduler test failed once, then passed on rerun and on the final full suite. All JS syntax checks passed. Chromium's launcher is present but the actual browser executable is missing here, so final visual inspection, shader compilation in a real WebGL context, and performance with real video/models must be verified on the dev machine.

## 0.3.15 — Reactive wearables and Christmas stage

- In **Avatar → Waist attachments**, enable the belt and adjust its radius, depth ratio, band height, colour and vertical position. Elastic spikes are optional (0–24), with independent colour, length, height, stiffness and damping. Their world-space strands bend and lag when the hips move or turn.
- **Reactive hoops** work independently of the belt: 0–4 hoops with size, tube thickness, colour, vertical position and spring response. They follow hip position and rotation with inertial wobble rather than being rigidly parented to the model.
- **Avatar → Particle wand** equips a wand in either hand, even when the physics playground is disabled. Choose Spark trail or Smoke trail; tune emission rate, size, colour, lifetime, spread, length and height. One bounded point buffer keeps particles in world space as the wand moves. Off clears the effect. Existing playground props have a **Tool height (m)** control, applied to the equipped tool and its collision proxy, not to the hand's gesture/collision tracking.
- **Avatar → Hair & secondary motion → Hair height (m)** adjusts skull-local placement separately from fit. Hair defaults 7 cm lower than the previous release while keeping the collision approximation centred on the real head.
- **Fun effects → Christmas trees** enables festive low-poly firs (1–6), with snow caps, baubles and illuminated stars, outside the 360° audio columns. Tree scale and twinkle/audio response are adjustable. The backdrop expands while trees are enabled; the spectrum and snowfall remain independently switchable.
- All new controls are optional and stored by Save settings. The UI retains compact rows and only reveals the relevant accessory properties. The new props target the primary avatar (slot 1), as does the existing hair system. The attachments use normalized bone anchors and adjustable dimensions; they are visual effects rather than cloth/mesh colliders, or additional bones in exported recordings. The halo/circumference and spikes may require fitting to different body shapes. Smoke uses a visual particle approximation, not fluid simulation.
- Validation: 73 tests passed (82 discovered, 9 Flask-dependent tests blocked because Flask is not installed in this environment). New tests cover hoop inertia, particle life/recycling/world-space persistence, Christmas placement outside the spectrum, settings validation and integration mounts. All JavaScript syntax checks pass. The real webcam/WebGL renderer has not been visually tested here; verify imported-model fit and performance on the dev machine.
