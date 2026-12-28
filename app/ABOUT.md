# ABOUT — qbriq.click

**v0.2.112:** Gap-only artwork repair with unique source/asset matching across the existing timeline, no automatic repeated stills, and preservation of existing footage. Unresolved gaps remain visible for another search.

**v0.2.111:** Compact timeline placement controls and context actions. Storyboard update workflow separates missing-interval repair, selected-clip artwork refresh and full storyboard creation; existing timing and soundtrack are preserved during partial updates.

**v0.2.110:** Caption-aware fallback matching and repair of explicit black timeline placeholders and uncovered soundtrack intervals. Amber GAP markers, review/live repair, rescan, strict fallback option and unchanged non-placeholder footage.

**v0.2.109:** Website-based storyboard sourcing, metadata and concept ranking, explicit asset rights, Flickr and StockSnap filters via Openverse, Wikimedia video sourcing, silent video placement with looping and existing live storyboard workflow.

**v0.2.108:** Separate licensed artwork sequence and timeline capacity (1200 clips) from paid generation batches (180 shots). Retain 20-minute duration ceiling. Existing repository search remains unchanged.

**v0.2.107:** Add fixed-left word-by-word caption reveal with reserved full-caption layout, stable left anchor, and caption-level entrance animation. Preserve existing centered mode; support preview and ASS export. Selecting the new mode at the default horizontal position moves the anchor to 8%.

**v0.2.106:** Display actual caption engine in job status and history, expose completed chunks and caption count, and constrain timeline status and placement controls to prevent wrapping.

**v0.2.105:** Add private-installation local Whisper caption engine, default in the caption UI, with multilingual base model, automatic or explicit language, 180-second checkpointed chunks, on-demand runtime provisioning and no Meta fallback. Retain explicit paid Meta option and legacy API defaults. Existing captions remain until reviewed and saved.

**v0.2.104:** Rebuild re-encoded audio timestamps from decoded samples to avoid AAC timing drift. Report input estimate and converted duration with release identifier on duration rejection. Existing 20-minute limit retained.

**v0.2.103:** Validate audio duration after bounded conversion instead of rejecting raw AAC bitrate-based estimates. Preserve valid recordings and reject decoded audio exceeding the existing 20-minute limit; remove partial output on failure. Audio conversion timeout increased to 420 seconds.

**v0.2.102:** Add independent asset placement modes Append, Replace clip, Overwrite and Ripple insert. Overwrite preserves timing outside the selected range; duration options include one 24 fps frame, custom seconds, selected clip and IN/OUT. Allow millisecond visual fragments in saved state. Correct Metal export regression assertion to account for appended palette arguments. Clipboard mode remains independent. Browser and native Metal validation pending.

## Executive overview

qbriq.click is a browser-based audiovisual production studio for music videos, AI-assisted storyboards, editing, experimental video processing and motion-driven 3D performance. It combines a local macOS workflow with a hosted Ubuntu service. The following inventory describes implemented code, not a certification of every feature in production.


## 01 — Product scope and production workflow

QBRIQ is a project-oriented audiovisual authoring environment. A typical production begins with an imported score, progresses through timed lyrics, visual concepts and generated or imported shots, and ends with an edited picture track and locally rendered master. The same project can contain hand-drawn references, screen recordings, extracted frames and motion-stage captures. AI generation is optional: editing, local media preparation and rendering are independent of paid generation services.

The local Studio and hosted Studio share the application code but not automatically their project data. The browser is the editing surface; the server owns durable project state and media; the background worker performs long-running jobs. The application is not a general-purpose DAW, a collaborative multi-user timeline or a replacement for a professional skeletal animation package.

## 02 — Workspace, project lifecycle and media management

- Create, name, rename, duplicate and delete projects. Duplication copies project content into an independent edit; history supports restoring a previous edit or reusing its prompt. Undo and redo apply to editing operations.
- Autosave prompt changes after approximately 2.2 seconds of inactivity, on blur or page hiding; explicit save is also available. Project data includes timeline, prompts, references, captions and caption appearance.
- Media browsing includes thumbnail grid, filters, scroll retention, previews and downloads. Assets can be reused across operations within a project. Extract a shorter video range, a still frame or an audio track without overwriting the source.
- Import JPG, PNG, WebP and the first frame of GIF (24 MiB per upload); MP4, MOV, WebM, M4V and MKV (250 MiB, five minutes); MP3, WAV, M4A, AAC, FLAC, OGG and AIFF (128 MiB, twenty minutes). These are documented default limits, not provider guarantees.
- The documented timeline ceiling is 1200 clips and twenty minutes per track. Default media quotas are 20 GiB locally and 2 GiB per hosted account. Video ingestion normalizes supported dimensions and 24 fps; later upscaling cannot recover lost source detail.
- Red Signal supplies an editable demonstration with four stills and a synthesized 96 BPM score. Suno material is imported as ordinary audio files, not through an account connector.

## 03 — Non-destructive editing and reference authoring

- Picture and music tracks have independent ordering and gap closure. Select, drag, trim, split, duplicate, copy/paste and remove clips. Exact source timing and duration are available through clip controls. Playback speed ranges from 0.25× to 4×.
- Shift-click selects a range of picture or music clips. Copy retains all selected clips in timeline order; Paste: Append (default) appends to their track, while Paste: Insert places the range at the playhead and shifts only that track. Insert can split an existing clip or fill an empty picture region with a black gap. Source trims, speed and framing are retained; group pastes are one undoable edit. The clipboard is project-local.
- Slip editing changes the source interval while retaining the timeline boundaries and speed. Freeze-frame insertion creates a resizable still; reverse playback renders a local derivative with source audio when available. Original assets are retained.
- Playback supports scrubbing, frame and second stepping, zoom and keyboard shortcuts. Music can be appended, replaced or offset. With a score, the edited music drives the output; without it, clip audio is retained.
- Capture the current timeline or media frame as an image reference. Numbered tags can be inserted into prompts, replaced or removed. A selected timeline range can be rendered as a video reference independently of the final export.
- Draw provides temporary strokes that can be captured as media. Camera and screen capture support snapshots and recordings subject to browser permissions. Object Stage retains primitive-based WebGL scene authoring and still capture separately from Motion Stage.

## 04 — AI generation, provider controls and job lifecycle

- Meta Muse supports Create, Continue and Edit. Attach numbered image, video and audio references; the previous video in Continue is separate from numbered video references. Song excerpts follow the edited soundtrack and are explicitly enabled.
- Documented Muse Video 2 constraints: 4–30 whole seconds, 720p, six aspect ratios (16:9, 9:16, 4:3, 3:4, 1:1, 21:9); up to five video references and thirty seconds combined, including previous video. Continue returns new footage rather than the whole sequence.
- xAI Grok Imagine supports image and video storyboard generation, exact model access checks, provider-host compatibility and asynchronous result recovery. Model access checks do not silently substitute another model. Accepted request IDs remain tied to their originating host.
- Connection diagnostics report HTTP status, latency, available model IDs and returned rate-limit information. xAI prepaid balance lookup uses a separate management key for the request only. Rate limits are not credit balances. Prices and access remain provider-dependent.
- Paid generation requires confirmation with estimated cost. User API keys are encrypted at rest. Jobs expose results, history and recovery; an ambiguous upstream submission without a saved ID may require review to avoid duplicate charges.

## 05 — Lyrics, captions and storyboard production

- Generate captions from the edited soundtrack alone through Muse Voice Transcribe. Review timestamps and text before applying; existing captions remain intact until application. Manual events, SRT/VTT import and SRT export are supported.
- Muse Spark corrects recognized text against supplied lyrics while preserving caption intervals. This is not word-level forced alignment; sung vocals and instrumental mixes may require manual correction.
- Caption styling includes font family, bold/italic, size, text and current-word colour, outline width/colour and background colour/opacity. Full-line, single-word, karaoke highlight and progressive reveal modes use estimated word boundaries within timed caption events. Entrance animation (fade, pop, rise, slide, spin), position, volume pulse and seeded random position/scale/rotation can be adjusted with a looping drag-position preview. Motion follows the edited soundtrack’s normalized stored waveform and is reproducible at 24 fps in preview and local FFmpeg/libass exports (font metrics may differ). Preview visibility and export burn-in are independent. Style persists with the project and follows aspect ratio; SRT export remains plain timed text.
- Storyboards group 1–60 captions per image, up to 180 images per batch, with visual direction, optional references and continuity. Review partial results and resume remaining work. Placing images on the timeline replaces the picture track in an undoable operation while preserving the score; first and last images cover instrumental gaps. Optional live timeline placement progressively inserts each completed AI image/video or licensed-artwork scene at the saved caption-group time, follows it in the main preview and scrolls the timeline. Each insertion is undoable; unrelated footage and the soundtrack remain intact. Stop following without cancelling a queued paid generation; remaining output is retained in Media/Results. Live following is scoped to the open project/browser session, and stops on incompatible timeline changes.

## 06 — Rendering and experimental audiovisual processing

- On supported macOS systems, a cached runtime probe enables FFmpeg's Apple VideoToolbox H.264 hardware encoder and eligible hardware decoding throughout local video processing, including import, clip derivatives, references, exports and native effect pipelines. AVC parameter and frame-count validation protects joined streams; failures retry with software. Workspace displays capability status. Ubuntu, audio and effect engines, raw resumable burst segments and codec-specific datamoshing retain their existing paths. Hardware support and performance vary by device and codec.

- Local MP4 output uses H.264/AAC at 24 fps. Output follows project aspect ratio, with 720p and 1080p class creative resolutions. Picture duration determines output length; a short score is padded with silence. Captions are optionally composited after effects. No paid provider call is required for local rendering.
- IN and OUT export markers isolate a test interval without changing the edit. Temporal effects initialize at the selected start. Full export remains available.
- Clean preserves the conventional edit. Cinematic Drift adds slow centred reframing and soft transitions; Pulse uses smoothed bass/volume; Kinetic strengthens motion and warm grading; Spectral uses cyan/hue and chromatic accents. These are not whole-camera shake effects.
- Redline is a C++17 reference-engine adaptation with stereo spectrum analysis, carbon/vermilion/cold CRT/silver print palettes, interpolated row/column/wave/radial/fluid time maps, macroblock tearing, temporal smear, RGB displacement and grain. It preserves shot order and duration rather than shuffling the edit. The compiler and temporal cache are runtime considerations.
- Datamosh manipulates predictive frames inside clips and across transitions. Strength influences recovery duration. Results depend on source motion and encoding; a static source is not guaranteed to exhibit conspicuous artifacts.
- Art School adaptations: Bitplane isolates bit-level image structure; Temporal Echo mixes recent frames; Lag Trails retains fading temporal detail; Jet Colour and Pseudocolour remap intensity; Temporal Difference shows monochrome adjacent-frame changes; Temporal XOR combines temporal samples bitwise; Rainbow Trails combines hue changes with temporal mixing; Channel Remix remaps colour channels. These are native adaptations, not a claim to reproduce every upstream script.
- **Continuous composition** offers Liquid Continuum (audio-reactive local flow with persistent image material), Time Loom (moving temporal folds sampling earlier frames), and Contour Imprint (luminous contour trails). Effects span the whole export and retain memory through cuts with spatially evolving reveals; they also animate static sources. Memory, flow speed, source fidelity, sound response, intensity and seed are adjustable. Full-HD class output is the default, with 720p available. Local C++17/FFmpeg rendering preserves the soundtrack and shot timing; it does not reconstruct a continuous physical camera scene. History initializes at the timeline IN marker.
- Custom treatments expose grade, scan mode, spread (1–32 frames), coverage, resolution, seed, transitions and optional audio finishing (bass boost, compression, echo). Seeded operations are repeatable on the same edit. Export recovery and retained downloads are separate from provider generation recovery.

## 07 — 3D and motion performance

The full-window Motion Stage embeds the Personas engine inside QBRIQ authentication. It is a browser-side motion and avatar performance workspace, not a separate account service. The following subsystem inventory describes the incorporated engine; live hardware and imported rig compatibility require verification.

- Inputs: webcam, local video, project video and synthetic motion demo; independent body, face and hand tracking, mirror, smoothing, confidence gating, inference rate cap and neutral-face calibration. MediaPipe inference runs in the browser, with GPU preference and CPU fallback. Video transport and slow playback support motion capture from existing footage.
- Behaviour: live mirror, delayed echo (0–3 seconds), responsive gesture-triggered blends and hold pose. Gesture recognition is heuristic, not emotional inference. Tracking loss can hold or blend toward idle motion.
- Retargeting: 33 pose landmarks, 21 landmarks per hand, face expression coefficients, independent head yaw/pitch/roll, torso and pelvis rotation, palm orientation, finger flexion/spread and fist correction. Missing or occluded landmarks use confidence-based fallbacks. Imported rigs require compatible bones and facial morph targets for full expression support.
- Avatar assets: built-in humanoid, GLB/FBX import, rig mapping and diagnostics, texture repair, saved avatar library, embedded actions and action mixing. GLB with embedded textures is preferred. Multi-person tracking supports assigning avatars to tracked subjects; identity continuity is approximate.
- Stage geometry: orbit/zoom, framing, skeleton diagnostics, root translation, shared floor contact, experimental source-floor calibration and jump estimation, free vertical motion. Grounding is not full foot-lock inverse kinematics.
- Performance capture: motion recording, pause/resume, replay, saved recording library and transitions between actions. Motion recordings are distinct from original source video and from the main QBRIQ timeline. Rendered stills can be transferred to project media; a complete motion-stage-to-timeline video export is not asserted here.
- Physics and effects: playground interactions, secondary motion, hair and spring response, reactive waist belt/spikes/hoops, hand particle wand with spark or smoke trails, audio-reactive spectrum, snowfall and Christmas trees. Accessory dimensions, colours and response are adjustable; some effects target the primary avatar only. Particle smoke is not fluid simulation.
- Interface: floating collapsible inspectors, source preview, camera and tracking diagnostics, avatar controls, recorder, playground and Fun effects. User-specific settings, presets, avatars and recordings use the QBRIQ session. Legacy standalone profiles are not migrated automatically.
- Speech: microphone and local speech transcription through server-side Whisper are distinct from Muse timeline captions. Browser permissions and external model/CDN availability remain dependencies. The integrated stage does not require a separate watcher or login.

## 08 — Architecture, data protection and administrative operations

- Flask serves the browser application and JSON API; SQLite stores account, project and job records; private filesystem storage holds media. A separate worker performs provider polling and local rendering. Three.js/WebGL powers the stages; FFmpeg handles media normalization and output.
- Hosted accounts use hashed passwords, authenticated sessions, user-scoped access and encrypted provider keys. The operator controls the encryption key. Local loopback mode is a convenience workspace, not a public authentication boundary. There is no separate administrator role, email verification or self-service password recovery in the documented implementation.
- Backups must include the database, WAL state, media and persistent encryption/session keys. Code rollback is not a full data restore. Provider-side retention is independent of local deletion. Basic throttling and quotas do not replace production monitoring or abuse controls.
- The watcher verifies manifest, hashes and syntax; provisions runtime dependencies; executes offline regression tests; installs releases; restarts services; and coordinates GitHub publication and Ubuntu deployment. Hosted deployment uses nginx, Gunicorn, systemd, TLS, versioned releases and health checks. Whisper and CPU PyTorch are provisioned by deployment code.
- Release notes are mandatory for new releases and recorded in the watcher log. The About inventory describes implemented code, not proof of successful deployment. Operational logs remain host-side; provider calls, real browser tracking and actual Ubuntu operation require environment-specific verification.

## 09 — Documentation and verification boundaries

This inventory is maintained with the codebase. CHANGELOG.md records release changes. README.md provides detailed QBRIQ workflows and limits; motion_stage/README.md preserves the upstream Personas technical history, including historical standalone instructions that do not apply to the integrated authentication or deployment. The automated tests use fixtures and simulated provider responses; their results must not be represented as live service certification.

### Import diagnostics
Uploads display transfer percentage, elapsed time and server processing stages, with persistent failure messages. Video imports are converted to browser-compatible MP4 and limited to five minutes.

## Existing artwork discovery
Storyboard → Find artwork searches Openverse (including its indexed Flickr and other collections), Wikimedia Commons, Art Institute of Chicago, Metropolitan Museum of Art, Library of Congress, Cleveland Museum of Art and Wellcome Collection. Choose all repositories or a single source, search a caption group or custom visual keywords, and review source rights and visible watermarks. The free search uses anonymous APIs and local keyword adaptation, including a limited Polish visual vocabulary; no AI tokens or provider keys are required. Results are restricted to public domain, CC0 or supported attributable CC BY licences.

Automated scene searches rank relevant candidates and avoid reusing the same source records or originals across scenes. Search details show attempted queries, source errors and retry times; unavailable repositories are not treated as ordinary zero matches. If all sources are unavailable, automation pauses, retaining completed selections. Import requests use approved HTTPS hosts, prefer original/large images and identify preview-sized fallbacks. Attribution stays in asset metadata. Upstream availability, licence accuracy and watermark-free results are not guaranteed.

Syllable-only and elongated vocal captions use nearby meaningful lyrics or are skipped; edit the scene keyword to override this before starting automation. Test connections searches for “forest” without placing or importing any candidates; it reports the sources that responded, HTTP status/content type and any configured outbound proxy indicator. HTTP 401/403 access refusal, 410 retired resources and 429 rate limits are respected. Browser · direct is now the default connection. The browser makes ordinary credential-free CORS requests to the public Openverse, Commons, Chicago, Cleveland and Wellcome APIs; Studio normalizes their returned metadata, and the browser automatically transfers image bytes into project media without opening another website or using a file picker. The Studio server connection retains all seven repositories. Choose a connection explicitly; requests refused by a provider are not automatically rerouted. Direct access depends on repository CORS and image-host policies. Browser-provided metadata is recorded as such, not independently confirmed by Studio. Review licence and source attribution as with server searches.

Search thumbnails are fetched lazily, two at a time. Browser · direct uses anonymous CORS requests and local blob URLs; Openverse prefers approved provider thumbnails or originals when available. Studio server search uses a signed, project-scoped same-origin preview endpoint, capped at 6 MiB per image. Preview failures are shown on affected cards and in Search details instead of broken external image elements. The browser connection cannot override an upstream CORS restriction or refusal; repositories that permit the Studio server connection can be selected there. No preview is automatically imported into project media.

Apply selected scenes at their saved caption boundaries, keeping unmatched existing footage and the soundtrack; uncovered gaps before selected scenes use a black placeholder. Retry missing scenes or search manually. Imports reuse matching project assets; pre-existing duplicate records are not automatically removed.

**Image framing:** New licensed artwork uses **Fill frame** by default: scale proportionally until both frame dimensions are covered, and center-crop the excess. Choose **Entire image** to preserve the entire artwork with borders where needed. Set this in Find artwork before placing scenes, or press Apply to existing artwork to update artwork already on the picture track. The Preview toolbar controls the clip at the playhead; the timeline clip menu also offers framing. Existing project clips retain their original fit until changed. Framing is saved per clip, is undoable, and matches local clean, creative, range and timeline-reference exports; source files are unchanged. Black bars already encoded into a source video are not detected or removed automatically.

Use the project ratio selector in the Preview toolbar to switch between landscape 16:9, portrait 9:16, square and the other supported formats, even while Image Director is active. The selected aspect ratio controls preview, new generation and exports. Existing images/video are not rewritten; select Fill frame to crop proportionally or Entire image to preserve the full source.

The update watcher checks physical storage before staging or testing; pending updates pause below 1 GiB free on each relevant volume and resume when space recovers. No user media is deleted and runtime media storage guards remain in force. Ubuntu reports storage in its read-only preflight and, when a deployment volume is low, can automatically remove verified retired QBRIQ code and unused installer-created Python environments. It rechecks capacity after every removal and preserves current/previous releases, referenced environments, all project data, backups, model caches and other applications. Unsafe or unknown candidates are skipped; if recovery is insufficient the previous service stays active.

Deployment diagnostics stream regression and dependency output to the watcher log, with elapsed-time heartbeats during silent operations. Ubuntu releases reuse verified compatible Python environments; incompatible runtimes are provisioned separately to preserve rollback.

## OpenAI storyboard images
Save a personal OpenAI API key in Workspace settings, then select GPT Image 2.5 Flare or Sunburst in Storyboard. Low and medium quality use variable API billing; confirm charges before queueing. Images are saved individually and use the project aspect ratio. Text-only generation; reference images and live credit lookup are not supported. Free artwork discovery remains separate.

Interactive OpenAI key saves perform a read-only model catalog check and retain the previous saved key when authentication is rejected. The Check model access action retrieves the exact selected model; the worker repeats this check once on each new or resumed job before sending an image generation request. A project key needs model-read and image-write permissions; verification of model visibility does not guarantee image permissions, organization verification or credits. HTTP 401 means authentication/account access was rejected and requires checking the key or account, not a new paid submission. Known provider error codes and safe request IDs are displayed; raw provider messages and secrets are not logged. Explicit Bearer authentication prevents a machine's .netrc settings from replacing the saved key.


Workspace provider diagnostics validate entered or saved keys without generation. OpenAI organization usage and costs require a temporary Admin key; prepaid balance is checked in the billing dashboard. Meta and xAI usage dashboards remain available. Rate limits are not credits.

Workspace uses compact provider cards with adjacent Test, Save and Remove controls, consolidated dashboard links and optional temporary billing credentials. Saving keeps the selected provider open and clears the credential input.

Workspace credential saves and removals update the existing provider card in place without closing the dialog.

### Individual caption images
Select a single caption in Generation scope to generate one image with the chosen image provider. Regenerate from its results, retain earlier variations in Media, and apply only its caption time range. Batch generation remains available.

### Timeline image regeneration
Select an image clip to open the compact image director. Generated images retain their editable prompts, model and quality; older prompts are recovered from saved storyboard jobs when available. Use Meta, Grok Imagine 2.0 or local DreamShaper to edit the selected image or add references with the searchable thumbnail picker; OpenAI and the original Grok model are text-only here. Split a still and generate a variation for either section. Automatically replace only that exact clip and show the result in the main preview; its duration, the other section, original media and soundtrack remain unchanged.

Grok Imagine 2.0 supports single and multi-image editing with up to five source images, including previous-scene continuity.


### New image at playhead
Move the playhead over an empty picture interval to open the image director automatically, or choose **Image at playhead** to generate at a position already containing footage. The empty preview offers **Generate image here** and **Add existing shot**. Set the duration, prompt, model and optional references. The director displays estimated or variable API billing and job progress inline; clicking Generate authorizes that generation without a browser alert. A completed direct-image job is automatically placed at its saved interval and shown in the main preview; Undo restores the previous cut. Only that interval is replaced or extended, and music remains unchanged. Any uncovered interval uses a reusable black spacer. If the picture track changed or the editor is busy, the image remains in Media and can be reviewed in Results. Existing clip variations use the same automatic placement workflow.

### Test export ranges
The main timeline provides two independent gold IN/OUT needles and a highlighted picture/music/caption range. Drag the handles or mark the playhead with I/O; keyboard adjustment is frame-accurate. The export dialog summarizes the chosen interval without duplicate sliders. Full export is available by disabling the range. Creative and caption settings are retained when returning from the dialog to adjust the marks; the rendered job snapshots the selected frame interval without trimming project media.

### Procedural audiovisual generation
The timeline **FX** tool creates locally rendered video clips for a selected picture, IN/OUT interval or playhead range. Generate a full-frame procedural graphics scene or overlay it on existing footage. The native C++17 renderer provides configurable dot, line, square, cross, triangle, diamond, ASCII and mixed-shape grids, four spatial patterns, palette and density controls, sensitivity, seed, opacity, and 720p/1080p H.264 output at 24 fps. FFmpeg measures actual volume, bass, midrange, treble and transient energy from the edited soundtrack. Saved caption words influence patterns and ASCII glyphs with estimated word timing within caption intervals. Processing occurs on the existing macOS or Ubuntu backend, with no provider keys or API token consumption. Each render is bounded to 120 seconds. Output becomes a project video asset and is automatically placed at the snapshotted range when still valid. The source footage and score remain intact outside the selected interval; Undo restores the prior cut.

### Local generative images (macOS)
DreamShaper 7 LCM is an additional local text-to-image and image-to-image model for Apple Silicon macOS with MPS. The watcher-managed local service installs an isolated runtime and a pinned cached checkpoint once; no API charges or prompt transmission during inference. It is offered only after successful readiness checks, not on Ubuntu or public deployments. Supports caption storyboard generation, single caption images, playhead placement and split-clip variations with saved prompts, existing project aspect ratios and original media retention. The local model accepts one source image per generation, or text alone. Image influence (10–90%, inverse denoising strength) and prompt guidance (3–13) are adjustable in the Image Director and Storyboard. Defaults favour reference fidelity at 65% influence and guidance 5; saved generation metadata restores settings when an asset is selected. The scheduler bounds inference steps at very high influence; storyboard continuity uses the last generated image. Float32 MPS rendering rejects invalid or black images and retries once on CPU if needed.

**DreamShaper Burst:** an inline mode in the Image Director and Image at playhead, sharing the existing source, prompt, quality and influence controls. It generates closely related stills at a configurable timeline cadence of 0.02–240 images per second, with fixed or evolving image references, selectable range, influence, guidance, seed and quality. The worker assembles a single growing silent MP4 with native frame rate up to 240 fps; standard exports remain 24 fps. Live placement follows completed checkpoints and protects unrelated footage and audio. The 2,400-image job cap, progress reporting, graceful interruption and retained-frame finalization limit resource use and preserve completed work. The video director and clip menu offer last-frame continuation, extracting the actual decoded frame at the trimmed clip out point and restoring the previous burst recipe. The next burst begins at that clip’s end, with explicit warning if following footage will be replaced.
The local-only optional post-generation image classifier is disabled by request; hosted and cloud-provider behaviour is unchanged.

The FX editor uses the existing right-hand director and composition viewer, with a looping rendered sample, original comparison and collapsible controls. Scrubbing while paused requests a sample within the selected range. The preview is not continuous timeline playback.

## Native Metal procedural shaders

On local macOS, Procedural FX offers nine native GPU shader effects and continuous cycling when the renderer passes a real frame probe. Generate, overlay or distort the selected timeline range with speed, scale, turbulence and audio sensitivity controls. The existing Graphics engine remains available on all platforms. Metal clips use the existing 24 fps media pipeline and timeline placement; no paid service or additional dependency installation is required. Metal halftone post-processing supports eight mark shapes, adjustable pitch, straight or offset grids, shader-coloured ink on white, and audio-reactive mark size. It works with generated, overlaid and distorted pictures; the lattice stays fixed. Shader palettes are built in; caption glyphs remain a Graphics feature. Procedural FX includes a looping muted MP4 preview of up to 1.5 seconds from the actual renderer, downscaled after rendering, with compact draggable numeric controls. Halftone supports source-only footage, mark size, grid and mark angles, rotation, tone, exposure, saturation, hue, colour range, pixelation, edge sharpness, softness, inversion, ink and paper colours, audio modulation, opacity and blend modes. Previews do not create project assets.

Procedural FX numeric controls use compact editable fields with bounded horizontal scrubbing, Shift fine adjustment and keyboard arrows.

### Spatial distortion (v0.2.95)
Distort mode uses shader-specific inverse coordinate maps with bilinear sampling and mirrored edges, independent distortion strength and full compositing. The existing overlay mode retains its opacity control. Native Metal execution requires macOS validation.

### 3D pixel geometry (v0.2.96)

 v0.2.97 serializes all native renderer command arguments before subprocess execution.

Metal source-footage rendering supports depth-tested points, instanced voxels and columns, triangulated mesh, ribbons and shaded sphere sprites. Depth is derived from luminance, RGB channels, procedural noise or audio, not inferred scene depth. Camera orientation, orbit, zoom, grid density, object size and audio depth are adjustable in the existing inspector. Geometry replaces the flat shader/halftone pass; overlay preserves source pixels outside geometry. Native Metal execution requires platform validation.


### v0.2.98 — Post-processing
Add 14 stackable Metal post-processing passes with independent intensity, fixed processing order and previous-frame history. Pixel sorting is a directional brightness streak approximation; slit scan uses one previous frame. Native Metal validation pending.
