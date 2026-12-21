# ABOUT — qbriq.click

## Purpose
qbriq.click is a browser-based audiovisual production studio for music videos, AI-assisted storyboards, editing, experimental video processing and motion-driven 3D performance. It combines a local macOS workflow with a hosted Ubuntu service. The following inventory describes implemented code, not a certification of every feature in production.

## Projects and media
Create, rename, duplicate and delete independent projects; autosave edits, restore history and undo changes. Import images, video and audio, browse thumbnails, preview and download assets, extract clips, still frames and audio. Workspace storage quotas and project limits apply. A sample project, Red Signal, is included. Suno audio can be imported as files; there is no Suno account integration.

## Timeline and editing
Picture and music tracks, playback, scrubbing, frame stepping, zoom, clip ordering, splitting, duplication, trimming, source slipping, speed and soundtrack offset controls. Reference ranges and export ranges are independent of the editable timeline. Project aspect ratios support landscape, portrait and other formats. Drawing, camera and screen capture and Object Stage provide additional source material.

## AI production
Meta Muse video creation, continuation and editing with numbered image, video and audio references, previous shots, timeline ranges and song excerpts. xAI Grok Imagine image and video storyboard generation, model access checks, provider host compatibility and asynchronous job recovery. User-supplied encrypted API keys, connection diagnostics, cost estimates, explicit generation confirmation and xAI prepaid balance lookup using a separate management key. Provider access, pricing and availability depend on the account and external services.

## Captions and storyboards
Transcribe the edited soundtrack with Muse Voice Transcribe, correct lyrics with Muse Spark, import SRT/VTT, manually edit timed events, export SRT and style preview captions or burn them into MP4. Generate caption-driven image/video storyboards, group captions, use visual references and continuity, review partial results and place generated images on the timeline without replacing the soundtrack.

## Rendering and creative effects
Local FFmpeg H.264/AAC MP4 rendering, 24 fps, 720p/1080p class output, optional captions and audio finishing. IN/OUT markers support short test exports. Six creative treatments plus Clean: Cinematic Drift, Pulse, Kinetic, Spectral, Redline and Datamosh. Nine Art School adaptations: Bitplane, Temporal Echo, Lag Trails, Jet Colour, Pseudocolour, Temporal Difference, Temporal XOR, Rainbow Trails and Channel Remix. Custom settings include grade, temporal scan, seed, intensity and transitions. Redline uses a C++17 temporal processing engine with slit scans, tearing, RGB displacement and audio-reactive edits. Datamosh manipulates predictive frames within and across clips. Temporal Difference uses monochrome frame differences. Export jobs support recovery and retained downloads.

## 3D and motion performance
Full-window 3D Stage incorporates WebXR Personas: webcam, uploaded video and project video inputs; body, face, hand and multi-person tracking; GLB/FBX avatars, retargeting, motion recording and replay, action mixing, accessories, secondary physics, interactive environments, particles, audio and speech controls. Rendered stills can be saved to project media. The original primitive-based Object Stage remains separate. The motion stage inherits the QBRIQ session and stores user-specific data; legacy standalone profiles are not automatically migrated. Browser permissions, WebGL and external tracking model availability affect operation. Local speech uses Whisper; timeline caption transcription is a separate provider-based workflow.

## Accounts, architecture and operations
Flask HTTP application, SQLite persistent records, private media storage, separate background worker, browser JavaScript and FFmpeg. Hosted accounts use authenticated sessions and user-scoped access; local loopback mode uses a convenience workspace and must not be publicly exposed. Hosted and local data are separate. The watcher validates release manifests, hashes and syntax, provisions runtime dependencies, runs offline regressions, installs releases, restarts local services and coordinates Ubuntu deployment and GitHub publication. Ubuntu uses nginx, Gunicorn, systemd, TLS, versioned releases, health checks and code rollback. Deployment provisions Whisper and CPU PyTorch. Rollback is not a full data restore; SQLite backups do not include media. Release history records changes, not proof of successful installation.

## Administrative records
The About view and release history are available to signed-in workspace users; no separate administrator role is introduced. Operational logs remain on the host. See CHANGELOG.md for release history and README.md for detailed workflows and limits. Live browser tracking, provider calls and Ubuntu deployment require environment-specific verification.
