# qbriq.click · v0.2.87

A single-page music video studio for macOS and Ubuntu. Flask serves the editor and private media. SQLite keeps accounts, edits, prompts, references and render jobs. A separate worker talks to Meta and renders local MP4s with FFmpeg. Frontend libraries, fonts and the sample project ship with the release.

## Updating to v0.2.87

When the project shows **Saved** and current renders have finished, put the intact `QBRIQ_CLICK_RELEASE_v0.2.87.zip` in `updates/`. The existing watcher picks it up. Refresh Studio after the local service restarts and check the version beside the logo. See ABOUT.md and CHANGELOG.md for the feature inventory and release history.

### Update disk-space preflight

Updates require at least **1 GiB of physical free space** on each relevant release, runtime and test temporary volume. Free at least 2 GiB where practical; larger renders and fresh dependency installations may need substantially more. The watcher pauses pending updates without stopping the existing Studio or deleting media, then resumes automatically after space recovers. Earlier watchers may report a blocked install until this release is installed. All regression checks and production media storage limits remain enabled. Ubuntu reports capacity during the read-only preflight. If a deployment volume is below the reserve, the installer automatically reclaims only verified retired QBRIQ releases and unused installer-created Python runtimes on that volume. Capacity is rechecked after each removal. Current and previous code, all their runtime owners, the pending release, database backups, project media, keys, model weights and other applications are retained. Unknown, mounted or ambiguous paths are skipped. Successful cleanup can remove older code history beyond the immediate rollback release; if it cannot recover enough space, deployment pauses without changing the active service. Automatic cleanup does not rotate database backups or system-wide caches. In that case the server operator must free more space.

### Automatic macOS video acceleration

Workspace shows the detected video-processing backend. On macOS, QBRIQ probes the installed FFmpeg for working Apple VideoToolbox H.264 hardware encoding and decoding and uses it automatically where appropriate. No extra software is required. Import, reference preparation, clip extraction, export and native-effect pipelines use the shared codec path. Ubuntu keeps its existing software codecs. Software retries handle incompatible codecs and failed hardware sessions; a segmented export is rebuilt consistently if an AVC compatibility check fails. Hardware and software H.264 compression are not bit-identical, and output size can differ. Filters, captions, audio analysis, local AI inference, C++ effects and resumable raw burst segments retain their existing processing engines. VideoToolbox is not an AI acceleration or a guarantee that every export will be faster. The optional environment setting `QBRIQ_VIDEO_ACCEL=software` disables acceleration for diagnostics.

### DreamShaper burst (Apple Silicon Mac)
With the local model ready, select an image or use Image at playhead, choose DreamShaper, then switch **Still → Burst** in the Image Director. The existing prompt, reference, quality, influence and guidance are shared between modes. Set cadence (images/second or seconds/image) and reference mode; expand **Range & options** for a custom or IN/OUT range, seed and live placement. Click **Generate burst**. Fixed source creates related independent variations; previous frame evolves the sequence. Up to 2,400 images per job. Live placement is on by default: a single MP4 grows at the chosen range and the playhead follows new checkpoints. The soundtrack and everything outside the generated range stay intact. While editing or playing, placement pauses; if the timeline changes, the burst continues in Media. Jobs can place the latest completed video if the saved range still matches.

The native silent source uses 24, 30, 48, 60, 120 or 240 fps according to cadence. Slower cadences hold images for the selected interval. Project exports still output 24 fps. Model generation speed is independent of output cadence; very dense bursts take substantial time. **Stop & keep frames** stops subsequent generations, allows the current inference a short grace period and then interrupts it if needed. All committed images are kept in one playable video; a partial prefix shorter than 0.1 seconds holds its last image to meet the editor minimum. If saving fails, **Finalize saved frames** in Jobs retries without generating additional images. Local inference incurs no API charges.

To extend a generated video, select its timeline clip and choose **Continue from last frame** in the video director (also in the clip menu). Studio extracts the frame immediately before the trimmed source out point, uses it as the reference, and opens the same Burst controls with the previous burst recipe loaded when available. The duration field is editable and the start is fixed to the preceding clip's end. Continuing over existing footage is explicitly indicated; only that following range is replaced and Undo restores it. The source clip and soundtrack are unchanged. Related frames are generated by image-to-image inference; this is not motion interpolation.

### Live storyboard placement

In **Storyboard → Timeline placement**, select **Live · place and follow each scene** before generating. The dialog closes and scenes appear progressively in the picture track at their saved caption-group intervals. The playhead jumps to the new scene/caption and the preview shows it, even when zoomed into the timeline. This also works for single-caption generation, resumed AI batches and Find artwork (including automatic search and individual scene imports). **Review results first** remains available.

Each placement is saved as an undoable edit. The soundtrack, captions, original assets and existing picture footage outside completed scene ranges are preserved. Uncovered intervals preceding a placed scene use a reusable black gap. When a dialog is open or playback is running, AI placement waits; it stops if the timeline/audio/captions/format changes. **Stop live placement** stops following without cancelling already queued AI generation; any remaining results can be recovered from Media/Results. For artwork it stops further searches after the current request. Following is scoped to the open project and browser session; switching projects or reloading stops it.

### Generate captions directly from the timeline

Click **Captions** below the Music track (or click the empty caption lane). Choose **Generate captions** to send only the edited soundtrack to the existing Muse Voice Transcribe pipeline, with the estimated charge displayed before submitting. The resulting timestamped captions can be reviewed, edited and applied to the timeline independently of storyboard image/video generation. The original captions remain intact until applied. Use **Add at playhead** for a manual caption, import SRT/VTT, or paste original lyrics to correct transcription with Muse Spark. Click an existing caption event to edit it individually. Use the separate Storyboard button when you want AI-generated pictures or video clips.

### xAI generation compatibility

Check the selected xAI model directly in Storyboard using **Check model access**. The same read-only check runs before the first submission of each batch; it checks the provider's image or video model catalog and only sends a generation once the exact selected model is listed. The two provider-published global hosts are checked as needed. No model is substituted or paid request retried automatically.

If an older batch failed on a submission with HTTP 404 before receiving a request ID, an explicit Resume runs a fresh model access check, preferring the other documented host. For images it uses the standard (non-deferred) request shape. Accepted request IDs and synchronous image results remain pinned to their originating host and are reused rather than generated again. Provider 404 errors include method, host and route, without showing raw upstream data. If the model is not listed, use the available model list to select a different model in Storyboard. The additional Grok Imagine Image (original) option is $0.02 per image at 1K or 2K, based on published pricing.

### API key diagnostics

In Workspace, select **Test connection** for Meta or xAI. Leave the password field blank to test the saved key, or enter a replacement to test it without saving. Checks use read-only provider endpoints, show HTTP status, response time, returned model IDs, and any returned rate-limit headers; xAI also reports key/team restrictions. No render or generation request is submitted. The lists reflect the provider response and do not guarantee sufficient credits or access to every generation mode.

For Meta, open the provider's usage/billing dashboard for account credit and token usage. For xAI, expand **Check prepaid credits** and supply a separate Management API key with billing read access. Studio resolves the team from the inference key and reads the prepaid ledger for that team. The management key is used for that request only and is not saved. Token usage and other billing information remain accessible in the xAI Console. Rate-limit token/request counts are not credit balances. No automatic diagnostic calls run in the background.

### Media panel

The thumbnail grid keeps its aspect ratio and column sizing even with large storyboard batches. The media list scrolls inside its panel, while the header, filters and Import button remain fixed. The scroll position is retained when the Media list repaints. Switching projects or filters starts at the top.

### Creative MP4 exports

For a short test export, enable **IN / OUT** in the timeline toolbar. Drag the two gold needles against the picture, waveform and captions, or position the green playhead and press **I** or **O**. Focus either marker and use arrow keys for one frame (Shift for one second). The marks follow timeline zoom and scrolling and cannot extend beyond the last picture. Choose **Export** to render the selected interval; **Adjust on timeline** returns to the editor without discarding unsent treatment and caption settings. Disable IN / OUT or choose **Use full timeline** for a full export. The range is an editor-only selection; it does not trim clips or change the saved project. Temporal effects start at IN.

Choose **Export** and an **Export treatment**. For an evolving single composition, choose one of the **Continuous** treatments:
 
- **Liquid Continuum** — a slow spatial flow advects image material, with persistent feedback retaining texture and colours across cuts.
- **Time Loom** — a moving fabric-like delay map samples and interpolates earlier full-resolution frames, weaving new and older images together.
- **Contour Imprint** — local edges and motion differences leave travelling luminous trails without a forced colour grade.

These treatments run over the complete selected range, including still images and shot boundaries. A spatially evolving reveal introduces the new source from the previous displayed composition without shifting timeline timing. Start with the defaults or lower Source fidelity to favour abstraction. Increase Temporal memory (0.25–3 s) to retain previous imagery for longer; Flow speed and Sound response change movement independently. A zero sound response still produces procedural motion; 100% Source fidelity bypasses the native effect. Intensity, deterministic seed and output resolution remain available. Temporal state starts at IN, so a test render begins afresh. These are continuous 2D image compositions rather than generated camera choreography or 3D scene reconstruction. All three use the existing local C++17/FFmpeg toolchain, preserve soundtrack and captions, and require additional intermediate disk space. 

Clean is the original exporter. The earlier shot-based creative presets remain available:

- **Cinematic Drift** – slow centred zoom and soft crossfades.
- **Pulse** – smoothed bass and volume drive a centred zoom.
- **Kinetic** – stronger centred zoom, warm grading and seeded transitions.
- **Spectral** – cyberpunk cyan, changing hue and accent-triggered chromatic glitch.
- **Redline** – the supplied REDLINE Slit-scan Vandalizer's stereo spectrum analysis, carbon/vermilion/cold CRT/silver print palettes, rhythmic micro-edits, interpolated row, column, wave, radial and fluid time maps, macroblock tearing, temporal smear, RGB displacement and analog grain. Full-HD class output by default.

Select **Custom** or **Customise this preset** to choose the standard or REDLINE reference engine, grade, temporal scan mode, scan spread (1–32 frames), coverage, resolution, effects, transition and seed. The Matrix and Cyberpunk reference grades are available in Custom. Bass boost, dynamics compression and short echo remain opt-in. Named presets use their current defaults; the same seed gives repeatable effects on the same edit.

The reference engine is a C++17 port of the supplied script's visual and FFT analysis algorithms, compiled into a temporary job-local binary. It processes RGB frames at the chosen output resolution with a bounded temporal cache and fractional sampling instead of six coarse delayed bands. Standard presets retain smooth centred camera motion. REDLINE uses short, centred micro-edits and local optical tearing, not whole-camera shake. Unlike the standalone script, it preserves the edited timeline's source order, shot lengths and 24 fps; it does **not** shuffle media or enable hard flashes, gabber blackouts or flash-source inserts. Static images use centred reframing to give time maps actual variation.

Export resolution is 720p class or 1080p class, matched to the project aspect ratio. For example landscape 1080p is 1920×1080 and portrait is 1080×1920. Upscaling an already downsampled source cannot restore detail lost at ingest. REDLINE remains full-resolution through the processing pipe, is not re-encoded between effects, and uses CRF 16 and Rec.709 colour tags. Caption burn-in is optional and composited after all effects. Audio remains unchanged apart from normal MP4 encoding unless audio finishing is explicitly enabled. The editable timeline and direct Muse timeline references remain unmodified.

REDLINE and actual temporal slit-scans require a local C++17 compiler (macOS: Command Line Tools, `xcode-select --install`; Linux: g++). The deployment installer checks for this compiler, and other exports still work without it. No compiler or packages are downloaded by a render job. Reference effects are CPU-intensive and 1080p exports require more storage. Clean exports retain their original renderer. The worker logs analysis, shot and mux stages.

### Caption overlay

Saved timed captions follow playback and scrubbing. Use **CC** in the preview toolbar to show or hide the overlay. The adjacent gear opens **Caption appearance**, with a looping sample and draggable caption anchor.

- **Display:** Full caption, One word at a time, Highlight current word (karaoke), or Reveal word by word. Set text and current-word colours independently.
- **Entrance:** None, Fade in, Pop/overshoot, Rise, Slide in or Spin in, with adjustable duration. Single-word and progressive display animate on word changes; full-caption and karaoke entrance effects start at the caption boundary.
- **Position and sound motion:** horizontal/vertical position or drag on the sample; volume pulse, random position, rotation and scale; Still, Pulse, Kinetic and Wild shortcuts or individual controls. A deterministic seed changes the trajectory. The actual stored, per-source normalized peak waveform is interpolated through the edited audio track including slips and speed changes at 24 fps. It is relative peak volume (not beat detection or a new transcript). Preview and export share the calculation.
- **Typography:** font family, bold, italic, text size, colour, outline and background settings. Word timings are distributed evenly across each saved caption (not forced alignment); precise karaoke can be authored by splitting caption events manually.

Apply to save the appearance with the project; Undo, History and project duplication preserve these settings. The size scales with the frame, including portrait and fullscreen preview. Standard SRT export remains plain timed text; animation is burned into video only when selected.

For an MP4, use **Burn in timed captions** in the Export dialog. This is independent of the preview toggle; the style dialog can set the default. FFmpeg uses its existing libass filter to burn subtitles into the picture after creative effects, even in continuous composition and Datamosh. Motion and word selection use absolute timeline frames so a cut or IN marker does not restart an existing caption. Clean exports and Muse timeline video references remain subtitle-free unless the captions were already part of a source clip. A build of FFmpeg without libass can still create clean exports. Actual fonts and wrapping may vary slightly between the browser and FFmpeg on the rendering host. If the soundtrack is edited, review the caption timing in Storyboard before displaying or exporting the captions.

### Lyrics storyboard from a soundtrack

Open **Storyboard** in the timeline toolbar. **Transcribe vocals** sends the edited soundtrack (including its trims, placement and timing) to Muse Voice Transcribe using the existing Meta API key. Review the editable timestamps and text. Long speech turns are split into estimated caption intervals; sung vocals mixed with music may need manual correction. Timed SRT or VTT subtitles can be imported as an alternative. Save captions with the project or download SRT.

Paste the original lyrics, or import a plain-text lyrics file, and choose **Correct captions** to have Muse Spark correct the recognised words against that source while retaining the caption intervals. Review the result before generating images. This is text correction rather than word-level forced alignment.

Choose how many captions each image represents (1–60), Preview or HD resolution, visual direction, optional image references and visual continuity with the previous generated image. The planned number of images and estimated image cost are shown before submission. A batch is limited to 180 images. Generated images are saved individually in the project; open the job in Jobs to review results and resume the remaining images after a failure. Review ambiguous provider failures before resuming, as the service may have charged for a request whose response was lost.

Choose **Place images on timeline** when the results are ready. This replaces the picture track in one undoable edit, with the original soundtrack unchanged. The first and last images also cover the instrumental introduction and outro. Export the resulting composition normally, or select a supported interval to use it as a video reference. Captions remain editable project data and can be exported as SRT or optionally burned into the MP4.

No Whisper installation, local model weights or additional server dependencies are required. Transcription and images use the existing Meta API integration; optional lyrics correction uses token-based billing.

### Use the timeline as a video reference

Click **Timeline** in References and attach the whole cut (up to 30 seconds) or choose a range. It becomes **@Video1**. The green outline marks the selected range on the picture track. Select its tile to adjust the start or length, or remove it with ×. Existing video tags are renumbered automatically.

The reference always uses the saved timeline at generation submission. It includes trims, speed changes, cut order and the timeline audio mix. Output duration is a separate setting. Review the cost, then Generate. The worker builds and validates the reference automatically in its temporary folder before submitting to Meta. No manual export or extra media asset is created. Existing video references and a previous video count toward the 30-second combined limit. If an edit shortens the timeline beyond the selected range, adjust it before generating.

### Duplicate a project

In **Projects**, choose **Duplicate** under a project. From the open editor, click the project name and choose **Duplicate project**. Accept the suggested name or type a new one, then click **Duplicate & open**. Studio saves pending edits first. When you duplicate the open project, your playhead, zoom and clip selection carry over.

Each copy has its own timeline, soundtrack, prompts, references, settings and media files, including unused media and finished renders. You can edit or delete either version independently. The dialog shows how much workspace storage the new files will use. The copy keeps **History** and past render records, with a fresh undo stack. Running jobs stay with the original. Duplicating never sends a request to Meta.

A 3D scene saved in this browser for the source project is copied here too. Imported GLB meshes are excluded from scene saves. For scenes saved before v0.2.7, use **Load** and **Save** in the original project's 3D Stage to associate the scene with that project.

### Slip a trimmed video or music clip

Hover over a clip that uses part of a longer file. Drag **↔ Slip** to the right to use a later section or to the left to use an earlier one. The handle covers the available source range. For example, a five-second shot can move from seconds 2–7 to 12–17 while both timeline cuts stay in place.

The preview or waveform and source times update as you drag. Release to apply the change in one undo step. **Esc** cancels it. For fine control, hold **Option** on Mac or **Alt** on Windows or Linux and drag the clip body at the current timeline zoom. For narrow clips, double-click and use **Slip source**. On a touchscreen, select the clip to reveal the handle.

Speed and length stay fixed. A video's own sound follows the picture. A separate music track stays in place unless you slip that track. Stills and clips using their full source have no slip handle.

### Use one frame as a reference

- **Timeline** — Move the playhead to the image you want. Use the left and right arrows for precise steps. Click **Use frame** above the preview or press **Shift+F**. The right-click menu offers the same action.
- **Media** — Open a video, scrub to the moment and step with the arrows below it. The last two digits on this counter show the frame within a second, from 00 to 23. Click **Use frame as reference** or press **Shift+F**. This also works on short clips and new renders.
- The studio saves the still in Media and attaches it as an `@Image` reference. The cut stays in place. The same source frame can be reused. Select **@** to insert its tag in a prompt. Only a confirmed generation sends your chosen references to Meta.
- Click a reference thumbnail to replace it or its **×** to detach it. Use **Clear all** to empty the reference row. **+ → Import** accepts your own files. The previous video for Continue has a separate remove control.

### Copy / paste multiple clips

Click the first clip and Shift-click the last (in either direction) on the same track. Press **Cmd/Ctrl+C** or right-click the highlighted range and choose Copy. Use **Paste: Append** inside the timeline Add placement control to append to the end of that track, or click the toggle to switch to **Paste: Insert**. Move the playhead to the insertion point and press **Cmd/Ctrl+V** or choose Paste in the clip actions menu. Insert splits an existing clip at the playhead when needed, moves later clips on that same track, and does not shift other tracks or captions. If picture ends before the playhead, a black gap preserves that empty interval; audio cannot be inserted beyond its track end. Minimum clip lengths and the 180-clip / 20-minute limit still apply. The pasted group retains the original source trims, speed and framing. Undo restores the entire previous arrangement in one step; the clipboard remains available until switching projects.

### Timeline shortcuts

Select a picture or music clip to see its green outline. Drag its left or right edge to trim, drag the centre to reorder, or double-click to enter exact values. The tracks close gaps independently. Right-click a clip or use **•••** for clip actions and speed from 0.25× to 4×. Changes to speed keep the chosen source range and adjust the clip length. **Music → Append audio clip** adds another file to the score. The song reference follows the edited music track, including cuts and rate changes.

| Action | Keys |
| --- | --- |
| Play or pause | Space |
| Step one frame or one second | Left or Right, hold Shift for seconds |
| Use the current frame as an image reference | Shift+F |
| Insert a two-second hold on the current video frame | F |
| Play a selected video backwards or restore forward playback | R |
| Slip a trimmed video or music clip | Drag ↔ Slip or Option/Alt-drag the clip body |
| Cancel an in-progress slip or trim | Esc |
| Split at the playhead on the selected track | S |
| Duplicate the selected clip | Shift+D |
| Copy or paste within the current project | Cmd/Ctrl+C or Cmd/Ctrl+V |
| Remove the selected clip from the timeline | X, Backspace or Delete |
| Undo or redo | Cmd/Ctrl+Z or Cmd/Ctrl+Shift+Z |
| Save now | Cmd/Ctrl+S |
| Open the shortcut guide | ? |

A freeze inserts a still you can resize. A reversed range is rendered locally, including its original audio when available. Its first use can take time. Both operations keep the original media. Paste places a copy on its original track after the selected clip or the clip at the playhead. Shortcut letters typed into a prompt or form remain text.

Prompt edits save after 2.2 seconds without typing, on blur, when the page is hidden or on explicit save. The editor embeds its icons in the page. It checks the status of active jobs only, about every 10 seconds for Muse and 2.2 seconds for local exports. The worker checks Meta separately.

## First run on a Mac

Use Python 3.10 or newer, FFmpeg with libx264, and a recent browser. Homebrew can install both dependencies.

```bash
brew install python@3.12 ffmpeg
```

Start in the root of the existing `qbriq-click` clone. Save the original ZIP in `updates/`. Keep its exact filename. Some browsers unpack downloads automatically. If that happens, save the intact ZIP again. The first release includes the watcher.

```bash
unzip -p updates/QBRIQ_CLICK_RELEASE_v0.2.14.zip watch-updates.sh > watch-updates.sh
chmod +x watch-updates.sh
./watch-updates.sh --serve
```

If you downloaded the separate watcher, place it at the repository root and skip the unzip command. Open [the local studio](http://127.0.0.1:5178). The first launch installs Python packages inside `.qbriq/venv` and runs tests. Keep that terminal open. Stop with Ctrl+C. After installation `bash app/run.sh` runs just the local app, and `bash app/run.sh --test` runs the offline tests.

The local app binds to loopback. It opens a private-on-this-Mac workspace named `local` for convenience. Anyone with access to that local port can use it. Never proxy the local launcher to the internet. The hosted service requires sign-in and has open registration. Local and hosted workspaces have separate databases. Deploying code never publishes your local media, keys or accounts.

## Make a music video

1. Play **Red Signal** to try the controls without an API key. The editable sample uses four original AI-generated stills and a synthesized 96 BPM instrumental. It illustrates a storyboard with hard cuts. It is independent of Suno and Muse.
2. Choose **Projects → New project**, give the video a name, then import your downloaded Suno MP3 or WAV. The first imported audio file becomes the score. Click **Music** to replace it or change its starting offset. There is no Suno login or scraping.
3. Import images and footage, or use **Draw**, **3D Stage** or **Capture**. The camera and screen tools support snapshots and recordings. Choose the screen or browser tab containing a live stream. Recording requires permission in a compatible browser on localhost or HTTPS. The stage uses WebGL 2. Drawing and stage captures become media assets. Drawing strokes are temporary. Save the 3D scene in this browser to keep its primitives and settings.
4. Choose **Create**, **Continue** or **Edit**. Attach references with **+**. Use the **@** button to insert numbered prompt tags. Recheck tags after removing references. Describe a continuation as the next shot after “the previous video”. The previous video is separate from `@Video1`.
5. To guide a generation with the song, click the cue time beside **Song reference**, position the playhead and select **Use playhead** and **Use excerpt**. The highlighted region follows the requested shot length. The cue becomes the last audio tag. The main score stays on the studio server unless you enable this option or attach audio yourself.
6. Choose **Settings** and enter your own [Meta Model API key](https://dev.meta.ai/). Generate shows a cost confirmation before transmitting anything. A new request can incur a charge even if you have promotional credits. The estimate uses $0.08 per input and output video second. Check your account and [current pricing](https://dev.meta.ai/docs/pricing-rate-limits).
7. Muse returns a new shot. Preview each result, download it or add it to the timeline. Open **History → Jobs** to revisit renders. The worker polls every 15 seconds and downloads successful MP4s. It can resume polling by video ID after restart. If submission was interrupted before an ID was saved, check Meta activity before resubmitting.
8. Drag clips onto the timeline and reorder them. Double-click a shot or use the sliders button to change its in point, duration or order. Split at the playhead, duplicate or remove a shot. Press Space to play and arrow keys to step. Use Cmd/Ctrl+Z to undo. **History** can restore an older saved edit or reuse just the prompt. Click the project title to rename, duplicate or delete a project.
9. **Export** renders an MP4 at 24 fps, H.264 with AAC audio. It joins the shots in order, respects their saved Fill frame or Entire image framing in the chosen aspect ratio, and lays the edited music track over them. With no score it keeps clip audio. The last picture sets the export length. A short score is padded with silence. Exports are saved in Media. This step runs on the machine hosting the app and makes no Meta request.

### Media limits

| Input | Limits |
| --- | --- |
| Images | JPG, PNG, WebP, GIF first frame. Up to 24 MiB per upload and 20 references. |
| Video | MP4, MOV, WebM, M4V or MKV. Up to 250 MiB and 5 minutes per upload. Select a video and choose Extract clip for shorter input. |
| Audio | MP3, WAV, M4A, AAC, FLAC, OGG or AIFF. Up to 128 MiB per upload and 20 minutes. Up to 5 audio references, 128 MiB combined. |
| Timeline | 1200 clips per track, 20 minutes per track, 20 GiB of media per local workspace or 2 GiB per public account by default. |
| Muse Video 2 | 4–30 whole seconds, 720p. Ratios 16:9, 9:16, 4:3, 3:4, 1:1 and 21:9. Each video input must be at least 4 seconds. Up to 5 reference videos and 30 seconds combined including the previous clip. |

The importer normalizes footage to a supported frame size and 24 fps. An export uses letterboxing where needed. Render as many separate shots as needed for a long song. In **Continue**, Muse supplies only the new footage. Audio copying in a continuation is unsupported. Use the local soundtrack for a continuous score.

## Deploy to the existing Hetzner host

Run the watcher on your Mac with the same trusted SSH setup as Paint Lab. The server uses Ubuntu 22.04 or newer with Python 3.10+, systemd, apt, ports 80/443 reachable and an SSH key already authorized for root on port 333. The A record for `qbriq.click` should resolve directly to `46.62.232.64`. If AAAA is present it must also reach that server. The installer checks DNS and never edits it.

```bash
dig +short qbriq.click A
dig +short qbriq.click AAAA
ssh -p 333 root@46.62.232.64 'hostname; python3 --version'
git remote get-url origin
git branch --show-current
```

Verify any new SSH host fingerprint with your existing server records. Use the `main` branch and `git@github.com:sylwesterdigital/qbriq-click.git` origin with working push access. Review any local commits before publishing. Stop any earlier watcher and start the combined pipeline.

```bash
./watch-updates.sh --serve --deploy
```

Use `./watch-updates.sh --deploy` to omit the Mac web server. The watcher can promote an already installed local release. The first server run checks for conflicting services and unmanaged nginx configuration, installs missing packages, creates a separate service account, tests the staged code, obtains a certificate, checks local and public health, then commits the release files and pushes to GitHub main. Existing root README and unrelated files are left alone. Git deployment includes the application, manifest, watcher and sample media. No Paint Lab services or files are replaced.

The installer reuses an existing Certbot account. If there are several accounts, set `QBRIQ_CERTBOT_ACCOUNT`. On a new server only, read the [Let's Encrypt agreements](https://letsencrypt.org/repository/) first. If accepted, set `QBRIQ_CERTBOT_EMAIL` and `QBRIQ_AGREE_TOS=1` for first registration. A certificate renewal hook reloads nginx.

| Component | Location |
| --- | --- |
| Site and health | [qbriq.click](https://qbriq.click/) and [health](https://qbriq.click/api/health) |
| App and worker | `qbriq-click.service` and `qbriq-click-worker.service` |
| Gunicorn | `127.0.0.1:18767` with nginx proxy |
| Ubuntu releases | `/var/www/qbriq.click/releases/vX.Y.Z` with `current` and `previous` links |
| Private data | `/var/lib/qbriq-click` on Ubuntu and `.qbriq/data` on macOS |
| Site configuration | `/etc/nginx/sites-available/qbriq.click` |
| Backups made at activation | `/var/www/qbriq.click/backups` for SQLite only |

### Watcher commands and recovery

Keep the watcher in the repository root. For subsequent updates, drop only the new full ZIP into `updates/`. The highest newer version wins. A newer watcher replaces the running copy and restarts with the same arguments. The local process restarts when launched with `--serve`. Refresh the browser after an upgrade.

```bash
./watch-updates.sh --dry-run
./watch-updates.sh --once
./watch-updates.sh --status
./watch-updates.sh --tail
./watch-updates.sh --diagnose
./watch-updates.sh --rollback
```

These are separate commands. Dry run checks archive content, digests, version and syntax. Once installs the local update and exits. Status and tail inspect local state. Diagnose connects over SSH. Rollback switches the server to its previous code release and leaves SQLite, media and Git history in place. Stop an active watcher before rollback. When a deployment fails, inspect logs and restart with `--deploy` after fixing the cause. If Git publishing failed after activation, check the site and Git status before retrying. Keep the release installed locally. The local processed folder records installation, while `--status` tracks the last verified publication.

The watcher refuses to overwrite changed application files. It keeps older sources in `.qbriq/previous`, local logs in `.qbriq/watch.log` and ZIPs under `updates/processed`, `updates/rejected` or `updates/superseded`. Keep only trusted releases in this directory. SHA-256 entries check integrity, and anyone able to replace the ZIP can replace its manifest. The watcher runs installed code and the deployment installer uses root access. Limit write access to the repository accordingly.

### Data and operations

- The server accepts username/password sign-up. Each account has its own media, projects, render queue and API key. Passwords are hashed. API keys are encrypted with a host-side Fernet key. The server operator controls the decryption key. This version has no e-mail verification or self-service password recovery.
- The prompt, selected references and a stable pseudonymous identifier go to Meta only after generation confirmation. File uploads to Meta request a 24-hour expiry. Meta keeps finished jobs for up to 30 days. Deleting a studio project removes its local files and history. Meta retention is separate.
- Keep private copies of the entire data directory, including `vault.key`, `session.key`, `studio.sqlite`, its WAL files and `media/`. Stop both services for a consistent filesystem copy and preserve owner-only permissions. Restore the same directory and keys together. Store backups off the web host. Rotate old database backups manually based on available disk space; the installer can reclaim verified obsolete code and unreferenced runtimes on low deployment volumes.
- The service runs one render worker. Each account gets one active job at a time. For a public launch, monitor disk use and abuse, maintain OS security updates and configure your operator contact and privacy policy. The app has basic per-IP throttling. The media quota is set by `QBRIQ_QUOTA_MB` for both services. No third-party analytics are included.
- For an alternate server the watcher reads `QBRIQ_SSH_HOST`, `QBRIQ_SSH_PORT` and `QBRIQ_EXPECTED_IP`. For a different local port use `QBRIQ_PORT`. Avoid putting API keys in the repository.

### Development

Edit a separate working copy for new releases. Bump `app/version.json`. For watcher changes bump the embedded `VERSION` too. Run `bash app/run.sh --test` and `python3 app/tools/build_release.py`. The builder writes a full ZIP under `dist/`. Inspect its contents and copy it to the clean watcher checkout. The integration tests use fake Meta responses and temporary SQLite data.

[Video guide](https://dev.meta.ai/docs/muse-video) · [File uploads](https://dev.meta.ai/docs/file-handling) · [Prices](https://dev.meta.ai/docs/pricing-rate-limits). The app bundles Three.js, Lucide icons and Inter subsets. License notices are in `app/static/`.

### Optional browser regression

The slip, duplicate project, timeline reference, lyrics storyboard, caption overlay, creative export and media grid tests run against temporary projects on loopback. With Playwright for Python and Chromium installed in a development environment, run `python -m unittest discover -s tests -p 'browser_*.py' -v` from `app/`. Set `QBRIQ_TEST_CHROMIUM` to use a specific Chromium binary. These optional tests add no dependencies to the watcher or server.

### Caption events and media storage (v0.2.14)

The Captions lane shows saved timestamped lyrics beneath Music. Click any event to edit its text or start/end time, or delete it. Click the Captions track label to add an event at the playhead or edit the event under it. Caption changes are undoable, affect the preview and future captioned exports, and leave existing storyboard images intact. The CC preview toggle does not hide the editable timeline events. If the soundtrack has changed, review the alignment in Storyboard before editing.

The Media panel and Workspace settings show media used across all projects and the configured quota. Local Studio defaults to 20 GiB, public instances to 2 GiB/account. An explicit positive `QBRIQ_QUOTA_MB` overrides the default for both Studio and worker. Local settings also report free space on the data filesystem. Quota and physical disk capacity are separate checks; 512 MiB is reserved for safe operation (large jobs may need more scratch space). No storage is automatically deleted.

### Export recovery (v0.2.15)

Before queuing an export and again before rendering, Studio estimates the MP4 size from timeline duration and checks both workspace quota and scratch space (all shots, final mux, PCM and working headroom). The estimate is deliberately conservative; CRF encoding is unchanged, so the exact size varies with content. Completed local MP4s are atomically moved into private recoverable storage before import. If importing fails, Render Jobs offers Download MP4, Retry saving (no re-render) or Remove retained copy. Retrying an older failed export uses the saved original job snapshot; it must re-render if no retained file exists. A pending retained export must be resolved before another export in the same workspace. No Meta request is made for local exports.

### xAI storyboards (v0.2.16)

In Workspace, add a separate xAI API key. In Storyboard choose Meta Muse Image 2, Grok Imagine Image 2.0, Grok Imagine Video 1.5 Lite, or Grok Imagine Video 1.5. xAI models generate from caption text and shared visual direction; visual references and previous-image continuity remain Meta-only in this release. Image 2.0 offers 1K/low ($0.04/image) or 2K/medium ($0.08/image); video offers 480p or 720p, with Lite estimated at $0.02/$0.03 per second and 1.5 at $0.08/$0.14 per second. Generated duration rounds up to whole seconds, with longer scenes split into 15-second-or-shorter requests, and clips are placed at exact caption group timings. Generated video is requested without audio to preserve the edited soundtrack. Estimates are based on the published model rates, not a live account balance. Each request ID is saved before polling, and a known interrupted request is resumed without paying for a second submission. Completed media is imported individually. Captions/transcription and lyrics correction remain Meta-powered.

### Find artwork

**Fallback and repair (v0.2.112):** The default When no exact match setting tries broader contextual results, a nearby caption or visual direction, but never automatically reuses a nearby still. Gap repair excludes artwork already on the timeline by asset ID and source identity, including earlier repair runs. Missing matches leave marked gaps; no existing footage is replaced and no video is looped to fill a repair interval. Different source records containing visually similar images may still occur; there is no perceptual image matching. Existing repeated clips are not changed automatically. Fallbacks are identified in results and search details. Select Leave unmatched for strict matching. Unavailable repositories, rate limits, storage faults and user stops are not bypassed. If no usable source exists, an unmatched interval may remain.

Choose **Storyboard → Fill missing sections**, or **Find artwork → Fill missing sections**, to scan marked timeline-gap assets and the uncovered soundtrack tail. Amber striped GAP clips identify explicit placeholders; the repair scene menu lists exact target times and matching caption text. Choose another source if needed, search and apply, or select live placement. Existing real footage, source offsets, soundtrack and captions are preserved. Reopen or Rescan gaps after a repair to find remaining targets. The scanner does not guess whether a deliberately dark/black imported image or video should be replaced. No new dependency or paid AI inference is involved.


**Website crawler and video sourcing (v0.2.109):** Choose Website crawler in the Source menu, enter a public HTTPS gallery or website, select images/video/both, then search or run automatic scene matching. The Studio server indexes up to eight same-host HTML pages per crawl, with a 25-second crawl budget and ten-minute in-memory cache. It uses image/video tags, Open Graph and per-asset JSON-LD metadata. Explicit CC0/public-domain/CC BY metadata is required unless the user confirms permission to reuse assets, including embedded media; the crawler does not infer rights from a homepage. No sign-in, JavaScript rendering, paywall or robots bypass. Network connections resolve only public addresses and pin the resolved IP for TLS; redirects are checked, and robots rules are honoured. Images are limited to 20 MiB, video to 100 MiB and five minutes. Video files are re-encoded without audio and are trimmed or looped at the saved caption interval. Select Wikimedia · video footage for anonymous licensed video search, or Flickr/StockSnap for dedicated Openverse dataset filters. These options use the Studio server. Metadata-based ranking expands a small concept vocabulary and existing keyword variants, not pixel-based semantic embeddings or an LLM. A missing or inaccessible source leaves unmatched scenes unchanged. Google and Bing search are not connected. Test connections refreshes the selected website index.

Storyboard → Find artwork searches Openverse (including its indexed Flickr and other collections), Wikimedia Commons, Art Institute of Chicago, Metropolitan Museum of Art, Library of Congress, Cleveland Museum of Art and Wellcome Collection. Choose all repositories or a single source, search a caption group or custom visual keywords, and review source rights and visible watermarks. The free search uses anonymous APIs and local keyword adaptation, including a limited Polish visual vocabulary; no AI tokens or provider keys are required. Results are restricted to public domain, CC0 or supported attributable CC BY licences.

Automated scene searches rank relevant candidates and avoid reusing the same source records or originals across scenes. Search details show attempted queries, source errors and retry times; unavailable repositories are not treated as ordinary zero matches. If all sources are unavailable, automation pauses, retaining completed selections. Import requests use approved HTTPS hosts, prefer original/large images and identify preview-sized fallbacks. Attribution stays in asset metadata. Upstream availability, licence accuracy and watermark-free results are not guaranteed.

Syllable-only and elongated vocal captions use nearby meaningful lyrics or are skipped; edit the scene keyword to override this before starting automation. Test connections searches for “forest” without placing or importing any candidates; it reports the sources that responded, HTTP status/content type and any configured outbound proxy indicator. HTTP 401/403 access refusal, 410 retired resources and 429 rate limits are respected. Browser · direct is now the default connection. The browser makes ordinary credential-free CORS requests to the public Openverse, Commons, Chicago, Cleveland and Wellcome APIs; Studio normalizes their returned metadata, and the browser automatically transfers image bytes into project media without opening another website or using a file picker. The Studio server connection retains all seven repositories. Choose a connection explicitly; requests refused by a provider are not automatically rerouted. Direct access depends on repository CORS and image-host policies. Browser-provided metadata is recorded as such, not independently confirmed by Studio. Review licence and source attribution as with server searches.

Search thumbnails are fetched lazily, two at a time. Browser · direct uses anonymous CORS requests and local blob URLs; Openverse prefers approved provider thumbnails or originals when available. Studio server search uses a signed, project-scoped same-origin preview endpoint, capped at 6 MiB per image. Preview failures are shown on affected cards and in Search details instead of broken external image elements. The browser connection cannot override an upstream CORS restriction or refusal; repositories that permit the Studio server connection can be selected there. No preview is automatically imported into project media.

Apply selected scenes at their saved caption boundaries, keeping unmatched existing footage and the soundtrack; uncovered gaps before selected scenes use a black placeholder. Retry missing scenes or search manually. Imports reuse matching project assets; pre-existing duplicate records are not automatically removed.

**Image framing:** New licensed artwork uses **Fill frame** by default: scale proportionally until both frame dimensions are covered, and center-crop the excess. Choose **Entire image** to preserve the entire artwork with borders where needed. Set this in Find artwork before placing scenes, or press Apply to existing artwork to update artwork already on the picture track. The Preview toolbar controls the clip at the playhead; the timeline clip menu also offers framing. Existing project clips retain their original fit until changed. Framing is saved per clip, is undoable, and matches local clean, creative, range and timeline-reference exports; source files are unchanged. Black bars already encoded into a source video are not detected or removed automatically.

Use the project ratio selector in the Preview toolbar to switch between landscape 16:9, portrait 9:16, square and the other supported formats, even while Image Director is active. The selected aspect ratio controls preview, new generation and exports. Existing images/video are not rewritten; select Fill frame to crop proportionally or Entire image to preserve the full source.

### Ubuntu runtime reuse
Deployment verifies pinned dependencies, CPU Whisper, imports and pip consistency before reusing an existing runtime. A separate environment is provisioned only if no compatible runtime is available. Existing runtime directories must be retained for rollback.

## OpenAI storyboard images
Save a personal OpenAI API key in Workspace settings, then select GPT Image 2.5 Flare or Sunburst in Storyboard. Low and medium quality use variable API billing; confirm charges before queueing. Images are saved individually and use the project aspect ratio. Text-only generation; reference images and live credit lookup are not supported. Free artwork discovery remains separate.

Interactive OpenAI key saves perform a read-only model catalog check and retain the previous saved key when authentication is rejected. The Check model access action retrieves the exact selected model; the worker repeats this check once on each new or resumed job before sending an image generation request. A project key needs model-read and image-write permissions; verification of model visibility does not guarantee image permissions, organization verification or credits. HTTP 401 means authentication/account access was rejected and requires checking the key or account, not a new paid submission. Known provider error codes and safe request IDs are displayed; raw provider messages and secrets are not logged. Explicit Bearer authentication prevents a machine's .netrc settings from replacing the saved key.


Workspace provider diagnostics validate entered or saved keys without generation. OpenAI organization usage and costs require a temporary Admin key; prepaid balance is checked in the billing dashboard. Meta and xAI usage dashboards remain available. Rate limits are not credits.

Workspace uses compact provider cards with adjacent Test, Save and Remove controls, consolidated dashboard links and optional temporary billing credentials. Saving keeps the selected provider open and clears the credential input.

Workspace credential saves and removals update the existing provider card in place without closing the dialog.

### Individual caption images
Select a single caption in Generation scope to generate one image with the chosen image provider. Regenerate from its results, retain earlier variations in Media, and apply only its caption time range. Batch generation remains available.

### Timeline image regeneration
Select an image clip to open the compact image director. Generated images retain their editable prompts, model and quality; older prompts are recovered from saved storyboard jobs when available. Use Meta or Grok Imagine 2.0 to edit the selected image or add references with the searchable thumbnail picker; OpenAI and the original Grok model are text-only here. Split a still and generate a variation for either section. Automatically replace only that exact clip and show the result in the main preview; its duration, the other section, original media and soundtrack remain unchanged.


### New image at playhead
Move the playhead over an empty picture interval to open the image director automatically, or choose **Image at playhead** to generate at a position already containing footage. The empty preview offers **Generate image here** and **Add existing shot**. Set the duration, prompt, model and optional references. The director displays estimated or variable API billing and job progress inline; clicking Generate authorizes that generation without a browser alert. A completed direct-image job is automatically placed at its saved interval and shown in the main preview; Undo restores the previous cut. Only that interval is replaced or extended, and music remains unchanged. Any uncovered interval uses a reusable black spacer. If the picture track changed or the editor is busy, the image remains in Media and can be reviewed in Results. Existing clip variations use the same automatic placement workflow.

### Procedural FX — local audio-reactive clips
Click **FX** in the timeline toolbar or **Procedural FX** in a picture clip's context menu. Choose the current clip, the active IN/OUT range or a duration from the playhead (0.1–120 s). **Generate new graphics** creates a full-frame background and reactive grid; **Overlay on existing pictures** composites the grid over the actual edited footage in the target interval. A generated clip is a new MP4 media item, not a provider request or an export-only effect.

Choose dots, lines, squares, crosses, triangles, diamonds, ASCII glyphs or mixed shapes; frequency matrix, radial ripple, travelling wave or distributed motion; bass, midrange, treble, volume, transients or band-driven reaction. Set columns, size, sensitivity, opacity, colours, seed and 720p/1080p. ASCII mode uses an uppercase printable bitmap character set; caption words are transliterated where possible. Caption reaction follows the actual saved caption intervals, distributing word changes across each interval (not speech-to-word alignment). Without aligned captions, audio reaction still works; without audio, temporal patterns can still animate.

The local worker mixes the selected timeline soundtrack, measures audio bands using FFmpeg, compiles/runs a bounded C++17 rasterizer and encodes a standard H.264 MP4 at 24 fps. No API key, subscription or paid model is used. On completion, the result replaces only the requested interval and appears in the main preview; Undo restores the cut. If the picture, soundtrack or caption timing changed while rendering, the result stays in Media and Jobs. The independent soundtrack stays unchanged; with no music track, existing embedded clip audio is preserved. The original clip and generated settings remain available in Media. Existing C++17 and FFmpeg prerequisites are managed by the watcher/deployment suite.

## Local image generation — DreamShaper 7 LCM

On a native Apple Silicon Mac with Apple MPS and Python 3.10–3.13, the normal watcher-managed local Studio startup provisions a separate runtime in `.qbriq/dreamshaper` and downloads the required pinned [LCM DreamShaper v7 checkpoint](https://huggingface.co/SimianLuo/LCM_Dreamshaper_v7) (~4.3 GB for fresh installs). Allow additional disk space for dependencies and temporary files; setup progress appears in the local watcher output. This runs in the background, is not part of offline tests, and never runs on Ubuntu. Dependencies and weights persist between releases; setup retries at a subsequent local launch if interrupted. No manual commands or separate account are required.

Once verified, **DreamShaper 7 LCM · Local** appears in the Image Director and Storyboard model selectors (reload Studio or reopen Storyboard after setup). Select 4-step preview or 8-step higher resolution. Text prompts are processed offline using Apple MPS, with no paid API requests or keys. The local model does not run its optional post-generation image classifier; cloud provider checks are unchanged. Existing cached downloads are retained. DreamShaper supports text-to-image and image-to-image with one source image. With DreamShaper selected, use **Image influence** (10–90%) to control denoising and **Prompt guidance** (3–13) to control how strongly the prompt drives the result. Defaults are 65% influence (0.35 denoise) and guidance 5. For small edits try 80–90% influence and guidance 3–5. These are diffusion parameters, not a pixel blend or guarantee of exact identity. At very high influence, HD uses fewer inference steps if needed by the LCM scheduler. Settings are retained with generated media, saved storyboards and job snapshots. Older queued jobs retain the original parameters. For continuity, an initial reference can be followed by the previous generated scene. Numerical failures or effectively black output cause a single float32 CPU fallback; if still invalid, no result is placed. Float32 uses more memory than the earlier half-precision runtime, and CPU fallback is slower. Existing clip and caption placement, original-media retention, prompt history and undo remain the same. Local inference is not available on Intel Macs, Ubuntu or public service deployments. An unavailable saved model requires explicit selection of another model before generating; existing images remain usable.

### Updating an existing storyboard

Open **Storyboard** above the timeline to fill marked gaps, refresh selected picture clips with licensed artwork, or build/rebuild the full storyboard. Shift-click to select a clip range before refreshing. The refresh workflow reviews replacements before applying by default; live placement is optional. The other clips and music stay in place. For manual swaps, choose **Add: Replace** in the compact Add placement control, select one picture clip, and add a media asset. Duration controls appear only for overwrite or ripple insert. Duplicate, trim and shortcuts are in the clip actions (…) menu.
