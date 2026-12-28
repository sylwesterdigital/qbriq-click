# Release history

## v0.2.112
- Remove automatic nearby-still reuse from artwork sourcing. Broader search may select only unused results; unmatched gap intervals remain marked instead of being filled with repeated images.
- Gap repair excludes media IDs and source identities already on the timeline, including earlier repair runs; validate search, manual selection, review and live placement. Reject overlaps with existing footage, duplicate replacements and videos that would require looping. Preserve untouched clip records exactly.
- Regression coverage for repeated repair, distinct artwork, stale scope, duplicate asset aliases and short videos. Existing repeated clips are not automatically changed.

## v0.2.111
- Consolidate add placement, conditional duration, and clipboard paste mode into one compact timeline control. Move duplicate, trim and keyboard shortcuts into the existing clip actions menu. Compact job status and responsive toolbar labels.
- Storyboard opens a focused update workflow for existing edits: fill marked gaps, refresh selected picture clips using licensed artwork, or build/rebuild using the caption and generation settings. Selected refresh preserves timing, unrelated footage and soundtrack; stale cuts are rejected.
- Preserve valid sub-100 ms picture fragments during artwork placement. Added offline UI coverage of placement controls, selected refresh and stale-target protection.

## v0.2.110
- Add default artwork fallback matching: try nearby caption or visual-direction keywords, then weaker licensed results; reuse the closest available artwork still for otherwise empty scenes. Strict mode remains available. Label approximate matches and remaining intervals; do not bypass source refusals or rate limits.
- Add Repair black gaps in Storyboard and Find artwork, with timestamped missing intervals, caption-aware splitting, preserved non-placeholder clips and soundtrack, review/live placement, rescan and stale-timeline protection. Include uncovered soundtrack tail; deliberately black user footage is not detected or replaced.
- Mark explicit black timeline placeholders with amber striped GAP thumbnails. Add regression coverage of partial-gap repair, fallback reuse, weak matches, stale targets and review/live placement.

## v0.2.109
- Add public HTTPS website crawler in Find artwork: linked-page indexing, HTML and structured media metadata, reusable licence checks or explicit user-confirmed permission, bounded requests, robots rules, public-IP DNS pinning and signed imports.
- Add dedicated Flickr and StockSnap search filters through Openverse, and Wikimedia Commons video search. Web video imports are silent; trim or loop to caption intervals without altering the soundtrack.
- Rank website results by caption keywords, metadata and a lightweight concept vocabulary. Reuse the crawl for successive scenes. No LLM or image embeddings, and no Google/Bing integration in this release.
- Add offline crawler, rights, SSRF, video conversion, placement and endpoint regression tests. Live website availability and full deployment suite require verification.

## v0.2.108
- Separate licensed artwork sequence and timeline capacity (1200 clips) from paid generation batches (180 shots). Retain 20-minute duration ceiling. Existing repository search remains unchanged.

## v0.2.107
- Add fixed-left word-by-word caption reveal with reserved full-caption layout, stable left anchor, and caption-level entrance animation. Preserve existing centered mode; support preview and ASS export. Selecting the new mode at the default horizontal position moves the anchor to 8%.

## v0.2.106
- Display actual caption engine in job status and history, expose completed chunks and caption count, and constrain timeline status and placement controls to prevent wrapping.

## v0.2.105
- Add private-installation local Whisper caption engine, default in the caption UI, with multilingual base model, automatic or explicit language, 180-second checkpointed chunks, on-demand runtime provisioning and no Meta fallback. Retain explicit paid Meta option and legacy API defaults. Existing captions remain until reviewed and saved.

## v0.2.104
- Rebuild re-encoded audio timestamps from decoded samples to avoid AAC timing drift. Report input estimate and converted duration with release identifier on duration rejection. Existing 20-minute limit retained.

## v0.2.103
- Validate audio duration after bounded conversion instead of rejecting raw AAC bitrate-based estimates. Preserve valid recordings and reject decoded audio exceeding the existing 20-minute limit; remove partial output on failure. Audio conversion timeout increased to 420 seconds.

## v0.2.102
- Add independent asset placement modes Append, Replace clip, Overwrite and Ripple insert. Overwrite preserves timing outside the selected range; duration options include one 24 fps frame, custom seconds, selected clip and IN/OUT. Allow millisecond visual fragments in saved state. Correct Metal export regression assertion to account for appended palette arguments. Clipboard mode remains independent. Browser and native Metal validation pending.

## v0.2.101
- Fix Procedural FX preview sampling at the actual playhead, update playhead and current-clip targets, hide stale preview immediately, and render a 0.75-second loop at up to 480 pixels without a second transcode. Add optional source-derived nearest palette, gradient and monochrome mapping after Metal effects, with 2–32 colours and first-frame locking. Existing colour behavior remains default. Native Metal and browser interaction validation pending.

## v0.2.100
- Add all 14 Metal post-processing intensity controls to Custom music video export. Apply one continuous GPU pass across the selected composition after existing treatments and captions, before soundtrack muxing. Local Metal capability required; preserve timeline and default clean export. Native GPU validation pending.

## v0.2.99
- Restore independent halftone controls with 3D geometry and apply the original halftone kernel to the geometry composite before post-processing. Preserve all mark shapes and settings. Native Metal validation pending.

## v0.2.98
- Add 14 stackable Metal post-processing passes with independent intensity, fixed processing order and previous-frame history. Pixel sorting is a directional brightness streak approximation; slit scan uses one previous frame. Native Metal validation pending.

## v0.2.97
- Serialize native Metal command arguments to strings at the command boundary, fixing the macOS geometry regression test subprocess TypeError.
- Update argument layout tests and assert subprocess-compatible argument types on all hosts.

## v0.2.96
- Add native Metal depth-tested pixel geometry: point clouds, instanced cubes and extruded columns, triangulated surfaces, ribbons and shaded sphere sprites. Sample source RGB and derive depth from luminance, channels, noise or audio.
- Compact existing FX inspector controls for density, depth, object size, camera angles, orbit, zoom, inversion and audio modulation. Use existing composited preview and render pipeline; geometry is an alternative to flat shader/halftone processing.
- No MiDaS model or additional dependency. Native GPU rendering requires macOS validation.

## v0.2.95
- Replace colour-channel displacement with shader-specific spatial warps, including rotational Swirl, bilinear sampling and mirrored edges. Add independent distortion strength (0–300%) and full-strength distortion compositing.
- Report preview readiness only after video data loads; explicitly position the preview video inside the composition frame.
- Native Metal and browser playback require platform validation.

## v0.2.94
- Fix compact FX numeric scrubber sizing, clipped focus outlines and obstructive hover tooltips.
- Preserve drag continuity when Shift changes, clamp at bounds, support keyboard adjustment and retain direct entry.

## v0.2.93
- Move Procedural FX into the existing director and composition frame; remove the modal and duplicate preview.
- Group halftone controls, preserve parameters, add original comparison and refresh the looping rendered sample after paused scrubbing. Use MP4 Blob URLs and keep the prior sample until the next loads.
- Native Metal and browser interaction require validation.

## v0.2.92
- Replace static samples with a muted looping MP4 preview of up to 1.5 seconds, downscaled to 480 pixels after rendering.
- Expand Metal halftone with source-only mode, mark geometry, tone, colour, motion, audio modulation and blend controls. Sharpness adjusts mark edges.
- Native Metal and browser interaction require macOS validation.

## v0.2.91
- Replace full-width FX sliders with compact editable numeric fields and horizontal drag handles with fine adjustment. Group controls in a narrow inspector beside a larger primary rendered frame and two secondary samples. Hide inactive halftone controls and irrelevant Metal caption information. Keep render actions accessible and preserve existing rendering and placement.
- Browser interaction and native Metal require platform validation.

## v0.2.90
- Add an inline three-frame Procedural FX preview using the real selected renderer, source footage, soundtrack and output resolution. Automatically refresh after adjustments, serialize requests, discard stale results and retain the previous preview while rendering. No project media or jobs are created.
- Replace effect parameter steppers with sliders and live numeric readouts; retain direct numeric entry for timing and seed without spinner buttons. Expand the panel and keep the preview visible while adjusting controls.
- Bound preview samples to the opening half-second and limit concurrent server requests. Native Metal and browser interaction require platform validation.

## v0.2.89
- Add optional Metal halftone post-processing adapted from the supplied effects script: dot, square, diamond, triangle, cross, plus, star and deterministic glyphs. Adjustable pitch and straight/offset lattice, audio-reactive ink coverage, cell-centre colour sampling and antialiasing. Preserve existing shader modes and default off.
- Expose controls only in the Metal engine; retain existing Ubuntu graphics. Native GPU execution requires macOS validation.

## v0.2.88
- Add native Metal compute shaders from the supplied effects script to Procedural FX: Fluid, Swirl, Waves, Fractal, Tunnel, Kaleidoscope, Plasma, Vortex, Fire and continuous six-second hue/chroma transitions.
- Probe actual Metal compilation and frame rendering on local macOS before exposing the engine. Generate, overlay or distort existing footage, with speed, scale, turbulence and soundtrack modulation. Reuse existing timeline placement, encoding and storage guards; Ubuntu retains Graphics. No new packages.
- Metal uses the original shader palettes; caption glyphs remain in Graphics. Native Metal execution requires macOS validation.

## v0.2.87
- Report Ubuntu capacity in read-only deployment preflight, including low-space cleanup candidates. Reclaim storage automatically on a low deployment volume before package provisioning, only from verified obsolete QBRIQ software releases and unreferenced installer-created Python runtimes. Remeasure capacity after every removal and stop as soon as the update reserve is restored.
- Preserve active and previous releases, selected destination, all referenced Python runtime owners and other deployment dependencies. Skip unknown directories, symlinks, unexpected contents, and mounted trees. Never remove project data, credentials, media, database backups, model caches or other applications.
- Report a clean storage-blocked exit if safe cleanup is insufficient; retain the 1 GiB minimum, all production storage guards and full offline regression gates. Add tests for dependency chains, orphan detection, mounted/unknown paths, healthy-volume preservation and interrupted cleanup.

## v0.2.86
- Detect insufficient physical disk space before local dependency provisioning and offline regression tests, with measured available capacity and a minimum of 1 GiB per relevant volume. Recheck after provisioning; do not bypass existing media storage guards or delete user files.
- Watcher v0.1.10 pauses pending ZIP updates on low disk space, keeps the existing Studio available, avoids repeated failure storms, and resumes automatically when capacity recovers. Ubuntu checks free space before dependencies, release staging and tests.
- Retain v0.2.85 VideoToolbox acceleration and software fallback unchanged. Add low-capacity, deduplication, recovery and installer preflight regressions.

## v0.2.85
- Automatically probe real Apple VideoToolbox H.264 compression and decompression sessions through the installed FFmpeg on macOS; cache results per process. Use hardware encoding and eligible video decoding across import, clip derivatives, reference preparation, frame extraction, full and range exports, captions, REDLINE, Continuum and procedural graphics. Retain H.264/AAC MP4 compatibility, timings and existing visual effects.
- Use VideoToolbox constant-quality mode where supported, or a high-quality bitrate profile otherwise. Keep Ubuntu on the existing software media path; retain software for unsupported operations, audio, effect computation, predictive-frame manipulation and resumable raw H.264 burst segments. Stream-copy muxing is unchanged.
- Retry failed hardware decoding in software, and restart a multi-segment render with a consistent software encoder if hardware encoding or AVC parameter/frame validation fails. Preserve resource-limit errors. Report detected support in Workspace and processing logs, with no added dependencies or reinstall of existing tools.
- Add offline command-routing, capability, fallback, segment-compatibility, pipeline and real-FFmpeg regressions. Actual Mac hardware acceleration and speedup depend on the installed FFmpeg build and media engine.

## v0.2.84
- Copy the full Shift-selected clip range in timeline order, using immutable clip snapshots that preserve source trims, speed and framing. Right-clicking a selected clip keeps the group selected; the menu displays the clip count. Clipboard is scoped to the open project.
- Add a compact timeline Paste: Append / Insert toggle. Append defaults to the end of the copied track. Insert places at the exact playhead, splitting a clip if necessary and shifting later clips only on that track. On picture tracks, an empty region is represented by the existing black gap asset; music and captions are not shifted by picture insertion. Audio insertion beyond the music track is rejected.
- Paste groups atomically, respect clip and duration limits, select the pasted range, and undo or redo the entire operation in one step. Fix stale multi-selection after structural edits. Add offline UI regression coverage for Shift-selection, context menu, keyboard, both modes, trim preservation, gap placement and limits. No new dependencies.

## v0.2.83
- Add Continue from last frame to the video director and video clip context menu when local DreamShaper is ready. Extract the actual final displayed source frame before the clip's out point, respecting trims, playback speed and native video timestamps up to 240 fps, without assuming 24 fps.
- Open the existing compact Burst director with the extracted reference already selected. Recover saved prompt, quality, influence, guidance, cadence, reference mode and next seed from current or older burst jobs. Default to the source clip's duration, bounded by the timeline and burst image limit; display an explicit warning if the chosen duration replaces following footage. Place from the original clip end without altering that clip or shifting the soundtrack; reject changed source timelines before submission.
- Persist editable burst recipes on newly generated videos and cache project-owned last-frame assets. Add offline regressions checking decoded frame pixels at 240 and 24 fps, old/new burst settings and the continuation UI submission path. No cloud charges, dependency or weight changes.

## v0.2.82
- Integrate DreamShaper Burst directly into the Image Director and Image at playhead. Switch Still/Burst in the existing generation stack; reuse the selected reference, edited prompt, quality, image influence and guidance without duplicating controls or opening a modal.
- Show compact cadence and reference-mode controls, with range, seed and live-follow options collapsed by default. The single generation action changes to Generate burst, shows an inline image-count estimate and validates the current selection. Remove the separate toolbar Burst button. Keep the existing worker, checkpoint video placement and Stop & keep frames functionality.
- Add offline director regressions for mode switching, source and prompt reuse, frequency and range validation, shared inference settings, and submitting without a popup. No runtime dependency or model changes.

## v0.2.81
- Add Mac-only DreamShaper Burst with fixed-source or evolving image-to-image reference, adjustable influence, prompt guidance, quality and seed. Choose selected clip, playhead, IN/OUT or a custom range; set cadence from one image per 50 seconds to 240 images per second (maximum 2,400 generated images per job).
- Generate each still once, encode its held frames and progressively publish one growing silent H.264 MP4 at 24–240 fps. Live mode follows the most recent published frame, replaces only the requested range without moving other footage, and preserves the soundtrack. Dense bursts publish checkpoints rather than thousands of timeline clips. The existing project exporter remains 24 fps; cadence does not represent real-time model speed.
- Show frame counts and latest generated image in Studio and log generation/checkpoints in the watcher. Stop & keep frames cancels subsequent inference, interrupts a nonresponsive local inference after a short grace period, and finalizes completed images; incomplete finalization retains frames for a recovery attempt. No new model weights, dependencies or API charges. Include real FFmpeg and browser-controller regressions.

## v0.2.80
- Add genuine DreamShaper image-to-image controls in the Image Director and Storyboard: Image influence 10–90% (inverted denoising strength 0.90–0.10) and prompt guidance 3–13. New generations default to 65% source influence (0.35 denoise) and guidance 5 rather than the previous fixed 0.75 denoise and guidance 8. Use 80–90% influence and guidance 3–5 for close variations; the influence is a noise control, not a literal image blend or guaranteed similarity.
- Pass validated settings through saved drafts, direct generation jobs, local worker IPC and the real LCM pipeline, including storyboard continuity and identical-parameter CPU fallback. Retain the exact settings in generated image provenance so selecting a generated clip restores them. Older queued/resumed jobs without these fields retain their prior settings. At the strongest influence values, cap the HD step count to the available LCM timestep schedule.
- Log local inference guidance and reference strength, hide the settings for cloud models and disable image influence when no reference applies. No changes to model weights, dependencies, API costs or Ubuntu availability. Add regressions for validation, worker routing, source fidelity options, scheduler step cap, saved settings and UI selection.

## v0.2.79
- Add an opt-in Live timeline placement mode for AI-generated caption storyboards (including image and video models, single captions and resumed batches) and licensed-artwork search/import. Each completed scene is inserted at its saved time range, the playhead follows to its caption, the main preview updates immediately and the timeline scrolls to reveal the scene. Review-first mode remains the default.
- Show unobtrusive progress and Stop live placement beside the timeline. Preserve the soundtrack, original media and footage outside completed ranges; each insertion is independently undoable and saved. Pausing/stopping follow does not resubmit or cancel a paid AI request. Pause AI placement while playing or using a modal; stop on changed picture/audio/captions/aspect ratio or a project change. Closing/reloading Studio ends browser-session following; remaining AI results are retained in Media/Results. Artwork search stops after the current request when following is stopped.
- Add offline integration regressions for partial/final/failed jobs, multiple results between polls, sparse artwork, caption-aligned following, zoom scrolling, duplicate suppression, user-edit protection, and review-first compatibility. No new dependencies or provider charges.

## v0.2.78
- Address black DreamShaper renders with full float32 Apple MPS inference and tiled VAE processing; detect invalid pixel casts, wrong output dimensions and effectively black output before saving. Retry a failed numerical/MPS render once using CPU float32 with the same seed, logging the fallback; if still invalid, fail the job without replacing the timeline. CPU fallback is slower and float32 uses more memory.
- Add genuine LCM image-to-image generation using the same cached checkpoint, with one selectable source image, centered aspect-ratio crop and 0.75 variation strength. Image Director defaults to the selected still and permits a different project image or text-only mode; storyboard can use one initial reference and/or the previous generated image for continuity. Save actual reference provenance and remove the outdated text-only notice for DreamShaper. No new model weights or dependencies.
- Add offline regression coverage for black output rejection, CPU fallback, image-to-image argument routing, source selection and continuity. Ubuntu and cloud provider behaviour remain unchanged.

## v0.2.77
- Local Apple Silicon DreamShaper: remove the optional post-generation image classifier at the user’s request; save the generated image instead of rejecting benign artwork. Existing model weights and isolated runtime remain compatible and cached. New installations download only the required generation components (~4.3 GB). Cloud provider behaviour and Ubuntu deployments are unchanged. Add offline pipeline loading and image-return regressions.

## v0.2.76
- Add DreamShaper 7 LCM as a zero-API-credit, text-to-image model for the local Apple Silicon macOS Studio. Generate caption storyboards, single caption images, new images at the playhead and split-clip variations; retain prompts, original assets, timing and undo. Use 4-step preview or 8-step higher resolution at the project aspect ratio.
- The local service provisions a separate persistent PyTorch/MPS runtime and downloads only required pinned DreamShaper safetensors (~5.5 GB) in the background, reporting progress in the watcher. Validate runtime and checkpoint before enabling the selector; reuse cached dependencies and model across updates. No remote model code, pickle weights, API keys or prompt transmission during inference; safety checker retained. Keep the model warm between local images.
- Hide the selectable model on Ubuntu, public deployments, unsupported Macs and incomplete installations; reject unavailable-model jobs on the server and worker. No automatic paid-provider fallback. Add platform, readiness, cache reuse, zero-credit worker, prompt and UI regression coverage.

## v0.2.75
- Move the project aspect-ratio selector permanently into the Preview toolbar, including Image Director and empty playhead modes. Switch between 16:9, 9:16 and the other supported ratios without leaving the selected clip. Existing media and timing stay intact; Fill frame / Entire image continues to control framing, and generation/export use the saved ratio.
- Verify the entered OpenAI project key during interactive Save; retain the prior key on HTTP 401, distinguish saved-but-unverified credentials, and reject organization Admin keys for inference. Add read-only exact OpenAI model checks to Storyboard, Image Director and failed results. Require model visibility before the first image of a new or resumed OpenAI job. No paid request is made when preflight fails.
- Use explicit Bearer authentication for OpenAI requests so local Requests .netrc credentials cannot replace the saved project key; keep configured TLS/proxy behaviour and disable redirects. Report sanitized known API error codes, field diagnostics and safe request IDs rather than leaking provider text or secrets. Distinguish authentication, access, model, billing and rate-limit failures. Correct OpenAI resolution logging and keep synchronous generation free of automatic retries. Add offline worker, auth, request, UI and key-save regressions. No new dependencies.

## v0.2.74
- Fix artwork search previews that emitted ERR_BLOCKED_BY_RESPONSE.NotSameOrigin: never embed unverified repository URLs directly as image elements. Browser mode uses anonymous CORS image fetches and local blob previews; Openverse uses approved provider thumbnails/originals where available, avoiding unnecessary aggregator thumbnail requests.
- Load visible previews lazily with at most two concurrent requests, bounded image sizes, timeout, cancellation and object URL cleanup. Keep honest unavailable-card states and per-source diagnostics when a repository refuses CORS or image access; do not retry rate-limited hosts or silently change search connection. Imported images still display from project-local media.
- Studio server search uses a project-scoped, signed, size/type-checked binary preview endpoint, without importing or saving the asset. Test connections explicitly indicates that previous search results are unchanged. Add offline preview, CORS refusal, cooldown, ownership and lifecycle regression coverage. No new dependencies.

## v0.2.73
- Add per-clip Fill frame and Entire image framing. Fill automatically uses the larger of the width/height scale factors to cover the video area, with centered cropping and no stretching; Entire image retains the full asset with borders when proportions differ. New artwork placements default to Fill frame, including custom-search append and Media insertion. Existing clips retain their previous framing.
- Choose framing in Find artwork and apply it to newly selected scenes or all existing artwork clips. The Preview toolbar controls the picture under the playhead; the timeline clip menu also supports selected picture clips. All edits are undoable, persist in the project and preserve original media, attribution, soundtrack and timing.
- Match preview and FFmpeg framing in clean, creative, selected-range and timeline reference rendering, including procedural overlays. Preserve framing across split/copy/replacement and protect pending timeline edits against stale framing snapshots. Add orientation, pixel, save/restore and UI regressions. No new dependencies.

## v0.2.72
- Remove external browsing/manual-download workflow from Find Artwork. Default to direct anonymous Browser connection for Openverse, Wikimedia Commons, Chicago, Cleveland and Wellcome where the provider permits CORS; Studio server remains an explicit all-seven-source option. No API tokens, browser extensions, third-party proxy or manual file selection.
- Browser queries use the same keyword planner and licence/result parsers as server searches. Automatically fetch original/large image bytes through approved HTTPS hosts, transfer them to the selected project, re-encode, retain attribution and select the scene. Show the project-local thumbnail after import, then apply selected scenes at their original timing. Single-result Use for scene performs import and selection in one click.
- Bind browser metadata normalization and transfer to authenticated project-scoped signed tickets; validate metadata shape, source, size, image type and workspace ownership. Record browser-provided licence metadata separately because it is not independently retrieved from the provider by Studio. Do not use Studio for network fetches on this path.
- Keep anonymous requests credential-free, honour rate limits and refusals, report CORS errors, enforce browser and server transfer limits, and never automatically reroute rejected requests. Test connections now tests the selected connection. Add offline browser search-to-upload, parsing, authorization and deduplication regressions.

## v0.2.71
- Add free keyless Cleveland Museum of Art and Wellcome Collection sources with explicit per-image licence checks, creator/source attribution and large-image downloads. Keep all five existing sources.
- Recognise sung syllables, elongated vocals and non-visual filler captions: use nearby meaningful caption context or skip with an editable keyword prompt. Preserve scene-specific keyword overrides throughout automatic search.
- Add a Test connections action using a known visual query independently of the lyrics, reporting individual source responses, content types, proxy/CDN indicators and retry windows without exposing raw remote errors or proxy credentials. Distinguish a blocked repository from a legitimate empty search.
- Use descriptive API-specific request headers, Commons formatversion 2 and maxlag, validate JSON result shapes and isolate retired Met records. Respect rate limits and access refusals, and pause all-source failures rather than resubmitting automatically.
- Offer manual official Openverse/Commons search links and import a downloaded image directly into the chosen scene when outbound server access is unavailable. Manual imports are user-reviewed, not automatically licence-verified. No new runtime dependencies.

## v0.2.70
- Add anonymous Openverse photo/artwork discovery alongside Wikimedia Commons, Art Institute of Chicago, the Metropolitan Museum and Library of Congress. Search all repositories or choose one; no API keys, AI tokens or new dependencies. Openverse broadens coverage through its indexed collections, with public-domain, CC0 and attributable CC BY filtering.
- Extract broader visual queries offline, including Polish technology, domestic objects and descriptive subjects; show suggested alternatives and preserve per-source progress, HTTP status and rate-limit retry details. Stop automated scene searches when all sources are unavailable, retaining successful imports and selected scenes.
- Deduplicate source records and original URLs across aggregators, allow only approved HTTPS image hosts and redirects, try original/full-size downloads first and label preview-sized fallbacks. Retain source, creator and licence metadata. Visible watermark and rights review remains necessary.
- Log HTTP 5xx and database-lock failures, show actionable job API response details, and back off failed status polling without resubmitting paid work. Offline tests cover search variants, licences, downloads, duplicates and unavailable repositories.

## v0.2.69
- Expand Caption appearance into a compact animated typography editor with an automatically looping sample, draggable video position and four display modes: full caption, one word at a time, karaoke current-word highlighting and progressive word reveal. Word timings are estimated within saved caption intervals.
- Add separate active-word colour, six entrance choices (none, fade, pop, rise, slide, spin), entrance duration, adjustable text size and position, as well as existing typography, outlines and background.
- Add volume-based text pulse, smoothly seeded random position, rotation and scale, plus Still, Pulse, Kinetic and Wild motion shortcuts. Preview and export use the same smoothed per-source normalized waveform envelope through timeline trims and speed changes; no extra audio decode, API or dependencies.
- Burn animated captions locally with FFmpeg/libass at absolute 24fps timeline positions, including across cuts, selected-range exports and continuous composition. Datamosh now composites captions after predictive-frame effects. Preserve existing caption defaults, editable events and plain SRT export.
- Add browser-math parity, validation, range continuity and actual video pixel regressions for karaoke colour changes, placement and louder-audio scaling.

## v0.2.68
- Add three whole-range continuous audiovisual compositions: Liquid Continuum (smooth evolving fluid transport and feedback), Time Loom (interpolated temporal folds) and Contour Imprint (source-coloured luminous contours and residual image trails). The native renderer maintains temporal state through cuts, uses spatially evolving reveals to introduce new imagery seamlessly and animates even a single still, without full-frame pulsation or camera shake.
- Expose independent memory, speed, source fidelity, audio response, intensity and seed controls; defaults to Full HD class, with 720p for test renders. Audio energy is measured from the actual mixed soundtrack; there are no API calls or new runtime dependencies.
- Process the selected range as one frame stream with bounded memory, consistent 24fps timing, source-colour preservation, final caption compositing and unchanged soundtrack. Temporal state begins at IN. This is procedural continuity, not AI reconstruction of a physical camera move.
- Add whole-range render progress, disk-space checks, and native, real MP4 and UI regression tests; retain the existing effects and original timeline.

## v0.2.67
- Add **Procedural FX** directly to the timeline toolbar and picture clip menu. Create an independent graphics clip or overlay it on existing still/video footage for the current clip, timeline IN/OUT or an interval from the playhead.
- Original native grid renderer supports dots, lines, squares, crosses, triangles, diamonds, ASCII bitmap glyphs and mixed shapes; frequency matrix, ripple, wave and scatter patterns; grid density, shape size, colour palette, opacity, sensitivity, deterministic seed and 720p/1080p output.
- Analyze the actual edited soundtrack locally with FFmpeg: volume, bass, midrange, treble and transient energy. Timed caption words influence the grid and ASCII content; word timing is distributed within saved caption intervals, not individually transcribed. No provider or tokens.
- Generate standard 24fps H.264 clips, apply the result to the original range automatically and show it in the main preview. Preserve surrounding footage and the independent music track; keep embedded source audio when no soundtrack exists. Guard stale picture, music and caption timing, and preserve the source media and undo history.
- Limit each procedural render to 0.1–120 seconds for bounded local resource use. Add native renderer, worker, placement and API regression tests. Reuse the existing C++17 and FFmpeg deployment prerequisites; no new runtime dependencies.

## v0.2.66
- Move test export IN/OUT from the export modal onto the main timeline. Gold draggable needles and a shaded range span the picture, music and caption tracks, follow zoom and scroll, and stay independent of the green playhead.
- Toggle IN / OUT in the timeline toolbar; I and O mark the current playhead, and focused markers support frame-accurate arrow keys (Shift for one second). Ranges cannot cross or extend beyond the last picture.
- The export dialog displays a read-only range summary and an Adjust on timeline action; unsent creative treatment and caption choices survive range adjustment. Full timeline export remains available, and the summary reports the selected resolution and duration.
- Add an offline UI and job-payload regression covering drag, zoom and scroll coordinates, frame precision, switching projects and trimming the cut. No new runtime dependencies.

## v0.2.65
- Empty picture intervals, including black timeline spacers, automatically open new-image generation at the playhead instead of the last-selected clip. The empty preview has explicit Generate image here and Add existing shot actions.
- Single-image generation and variations automatically apply to the saved timeline interval and display the new image in the main preview. Undo restores the previous cut; if the picture track changed or the editor is busy, the result remains in Media and Results. No storyboard results popup for successful direct-image jobs.
- Use a sensible editable default duration rather than a fraction of a second at a caption boundary. Refresh suggested lyrics while moving the playhead without overwriting edited prompts. Keep original footage and audio intact outside the generated interval.
- Remove native generation confirmation alerts. Show estimated or variable token billing next to Generate, and report model and progress inline. Explicit Generate/Resume clicks authorize charges.
- Add offline regression coverage for automatic blank-head selection, preview placement, stale targets and split variations. No new runtime dependencies.

## v0.2.64
- Add Image at playhead in the timeline toolbar and image director. Generate one still with an editable duration and any supported image model, even without a soundtrack.
- Review and place at the snapshotted playhead interval. Preserve surrounding footage, still-image source offsets and the soundtrack; prevent stale or invalid placements before paid generation.
- Reuse one project-owned black spacer if the requested start lies beyond existing footage. Save prompt provenance and preserve placement snapshots when cloning.
- Add offline placement, generation and spacer regression tests. No new runtime dependencies.

## v0.2.63
- Save each generated image’s editable prompt, submitted prompt, model, quality and reference provenance with its media record; recover older prompts from saved storyboard jobs.
- Compact the image director with the selected clip, editable prompt, model/quality and a collapsed searchable thumbnail picker. The current image is the default editing reference.
- Split an image and generate a variation for either section without changing the other section, its duration or the soundtrack. Guard against stale picture edits before replacing a clip.
- Preserve prompt and reference provenance when duplicating projects. No new dependencies.

## v0.2.62
- Fix all three xAI regression failures by disabling demo-project reference images in text-only and continuity-only test fixtures.
- Explicitly test image reference-only and combined reference/continuity modes, comparing the actual bytes sent for each scene.
- Preserve the production reference editing, generation and recovery paths. No new dependencies.

## v0.2.61
- Separate text-only generation regression fixtures from reference continuity fixtures.
- Verify continuity submits the previous generated JPEG; validate reference files before submission.
- Preserve synchronous result recovery and existing reference editing.

## v0.2.60
- Grok Imagine 2.0 image editing with up to five private image references, including storyboard continuity.
- Select individual reference thumbnails in the timeline image director; submit actual image bytes to the edit endpoint.
- Add single and multiple reference payload regression coverage. No new dependencies.

## v0.2.59
- Contextual image director for selected timeline image clips, with prompt, model and quality.
- Meta image references and reviewable single-image replacement preserving clip timing.
- No new dependencies.

## v0.2.58
- Generate or regenerate a single caption image independently of batch grouping.
- Preserve generated variations in Media and apply individual caption ranges without replacing the entire cut.
- Add single-caption plan regression coverage; no new dependencies.

## v0.2.57
- Update provider credentials in place without rebuilding or reopening Workspace.
- Preserve expanded provider and scroll position; prevent duplicate saves and refresh key status.
- Extend browser regression checks for modal persistence. No new dependencies.

## v0.2.56
- Compact the entire Workspace layout and consolidate duplicate provider dashboard links.
- Group key actions together and keep the selected provider open after saving or removing credentials.
- Compact optional billing controls and bound model list height; update browser regression expectations.
- No new dependencies.

## v0.2.55
- Consolidate provider settings into consistent collapsible cards with aligned test/save controls and advanced billing details.
- Prioritize creative models in diagnostics and update browser regression selectors.
- No new dependencies.

## v0.2.54
- Add OpenAI read-only connection and key validation with model catalog and rate-limit diagnostics.
- Add optional organization Admin key usage and cost reporting; retain provider billing links and xAI prepaid checks.
- No new runtime dependencies.

## v0.2.53
- Add OpenAI GPT Image 2.5 Flare and Sunburst storyboard generation with encrypted per-account credentials.
- Add low and medium quality, project aspect ratios, explicit variable-cost confirmation and per-scene worker persistence.
- Add mocked API regression coverage; no new runtime dependencies.

## v0.2.52
- Reuse existing artwork media by repository record or image URL, including a transactional duplicate check.
- Avoid duplicate automatic scene selections and duplicate media cards; preserve existing records.
- Add artwork identity and repeat-import regression coverage.

## v0.2.51
- Enable partial artwork placement at original scene timestamps, preserving unmatched existing footage and soundtrack.
- Fill uncovered gaps before selected scenes with a black placeholder; allow retry and removal of automatic selections.

## v0.2.50
- Reject unrelated automatic artwork matches; show active scene and preserve automatic selections across retries.
- Add repository cooldowns, deduplicated diagnostics, expanded offline Polish vocabulary and explicit-public-domain Library of Congress search.
- Add relevance and cooldown regression coverage.

## v0.2.49
- Reuse verified Ubuntu Python environments across releases, including existing Whisper and CPU PyTorch.
- Provision a separate runtime only when dependency checks fail; preserve rollback environments and full regression checks.
- Log runtime verification and skipped installations; add deployment regression tests.

## v0.2.48
- Remove paid Muse Spark calls from artwork discovery, including legacy requests.
- Add automatic all-scene search and import, title relevance ranking, progress and stop control.
- Preserve manual selection, licensing metadata and explicit timeline application.

## v0.2.47
- Add Metropolitan Museum public-domain artwork search and isolate concurrent repository failures.
- Extract supported Polish visual keywords offline and clarify optional Muse Spark translation.
- Simplify Chicago query parameters while retaining public-domain verification; add regression coverage.

## v0.2.46
- Stream local and Ubuntu regression tests and dependency installation output into the watcher log.
- Add ten-second elapsed-time heartbeats for silent operations, retaining command timeouts and failure handling.
- Bump watcher to v0.1.9; retain isolated per-release Ubuntu environments.

## v0.2.45
- Fixed artwork search and import HTTP 500 caused by a route function shadowing the repository module.
- Added endpoint regression coverage for manual search, signed results and download dispatch.
- Log repository failures and expose upstream HTTP status when available.

## v0.2.44
- Added storyboard artwork discovery from Wikimedia Commons and Art Institute of Chicago, with optional Muse Spark keyword planning.
- Added licensed image previews, signed project-scoped imports, persistent attribution and scene selection for timed picture sequences.
- Added repository licence and download-host regression tests.

## v0.2.43
- Added upload percentage, elapsed time, server-side processing stages and persistent import failure messages.
- Added authenticated project-scoped import progress polling and server stage logging.
- Report FFmpeg processing timeouts explicitly; preserve existing media conversion and validation.

## v0.2.42
- Replaced the brief About summary with a detailed administrative feature inventory covering nine functional and operational areas.
- Documented individual editing tools, provider constraints, rendering algorithms, motion tracking and accessory subsystems, data protection and verification boundaries.
- Render About and release history as structured headings and lists instead of raw Markdown.

## v0.2.41
- Added comprehensive ABOUT inventory and authenticated in-app About and release history view.
- Added versioned release notes to the watcher log and mandatory release-note validation for subsequent releases.
- Updated documentation version and added regression coverage for the About endpoint.

## v0.2.40
- Watcher v0.1.7: runtime provisioning and mandatory offline tests; automated Whisper deployment; removed manual installation guidance from the interface.

## v0.2.39
- Ubuntu Whisper provisioning, CPU PyTorch and executable discovery/configuration.

## v0.2.38
- Motion Stage inherits QBRIQ authentication; user-scoped storage and removal of separate login.

## v0.2.37
- Full-window Personas-based Motion Stage; original Object Stage retained.

## v0.2.36
- Datamosh within individual clips and across transitions, including short exports.

## v0.2.35
- Monochrome temporal difference and contrast control.

## v0.2.34
- IN/OUT export range controls.

## v0.2.33
- Cache-control regression assertion accepts valid no-store directives.

## v0.2.32
- Updated preset regression coverage for expanded library.

## v0.2.31
- Dynamic version badge and versioned frontend assets.

## v0.2.30
- Nine FFmpeg Art School effect adaptations.

## v0.2.29
- Predictive-frame datamosh treatment.

## v0.2.28
- Centred motion and Redline refinements.

## Earlier releases (consolidated)
- Redline reference engine, creative export presets, captions and lyrics storyboard workflows, xAI model compatibility and diagnostics, timeline references, project duplication, source slipping, frame extraction, media panel improvements, export recovery and core editing/deployment features. Earlier individual release notes are not reconstructed where exact changes are unavailable.
