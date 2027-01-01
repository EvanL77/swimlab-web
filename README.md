<p align="center">
  <img src="docs/images/hero.png" width="100%" alt="SwimLab: stroke counting from pose tracking">
</p>

# SwimLab

[![tests](https://github.com/EvanL77/swimlab-web/actions/workflows/test.yml/badge.svg)](https://github.com/EvanL77/swimlab-web/actions/workflows/test.yml)

**Count freestyle strokes and measure stroke rate from an ordinary phone
video, entirely in the browser.**

**[Try it live →](https://evanl77.github.io/swimlab-web/)** Choose a
side-view clip of one swimmer and press **Analyze**. The video never
leaves your computer.

<!-- Screenshot: docs/screenshot.png (the analyzed clip with the arm overlay,
     stroke ticks and stroke-rate graph) -->

I swim in college, and the two numbers coaches ask for most are stroke
count per length and stroke rate. Counting them by hand from video is
slow and easy to get wrong. SwimLab tracks the swimmer's body pose in
each frame, turns the wrist motion into a signal, and counts strokes
from it. It then shows every stroke it counted so the swimmer can check
it and correct it.

## What it does

- **Pose tracking in the browser.** It runs MediaPipe Pose Landmarker
  (WebAssembly) over the video at a fixed 25 fps. No server, no
  upload, no account.
- **Stroke count and stroke rate.** It shows live counts during
  playback, plus a stroke-rate graph over the whole swim.
- **Review and correction.** Every counted stroke is a tick on the
  timeline. The app flags the strokes it is least sure about (long gaps,
  faint peaks, two strokes very close together) and asks a yes/no
  question about each one. You can add or remove strokes by hand, and the
  metrics update right away.
- **Tracking quality report.** The app says when the footage is too
  poorly tracked to trust instead of showing a number that looks
  confident.
- **Export.** It downloads the raw landmarks as JSON for further
  analysis.

## How the counter works

```
video ──► MediaPipe pose (33 landmarks / frame)
      ──► per-wrist signal: (wrist_y − mid_shoulder_y) / torso_length
      ──► active-swim window ─► fill gaps < 0.5 s ─► Savitzky–Golay smoothing
      ──► stroke period by autocorrelation
      ──► peak detection (prominence ≥ 0.5 σ, spacing ≥ 0.7 × period)
      ──► merge left/right peaks within 0.35 × period
      ──► stroke events ─► count, rate, per-stroke flags
```

Normalizing by torso length makes the signal independent of how far away
the swimmer is. Two details took the most work:

- **Wrist label swaps.** As the body rolls, MediaPipe often swaps the
  left and right wrists, so both signals can fire on the same stroke.
  Peaks from the two wrists that land within 0.35 of a stroke period are
  merged into one stroke.
- **One-arm tracking.** From a side view, the far arm is often hidden by
  the body. When the rhythm is clearly periodic and events come more than
  1.8 s apart, or more than 1.4 s apart with only one arm tracked well,
  each event is a full arm cycle and counts as two strokes.
  With one arm tracked, events come from that arm only (unless it has
  no clear rhythm), and the last estimated stroke is left out if the
  swim ends more than a quarter stroke before it. The rhythm is carried back (at most two cycles)
  over a start where the wrist was not tracked yet but the arm was
  moving. Those strokes are estimates.

The algorithm is a port of a pipeline I first built and validated in
Python for a companion iOS app. To keep the two from drifting apart, the
tests replay the Python pipeline's recorded inputs and require **every
intermediate stage** (signal, gap filling, smoothing, period, peaks) to
match the Python output within 1e-6. A port bug then shows up at the
stage that caused it, not as an unexplained wrong count.

## How accurate is it?

Scored against my own hand counts (every hand entry is one stroke) with
`node test/evaluate.mjs`:

| Footage | Clips | Within ±1 stroke |
|---|---|---|
| Deck-level side view, filmed by me (the target use) | 4 | **3** |
| Internet clips (broadcasts, screen recordings, shorts) | 6 | 1 |
| All | 10 | 4 |

Nearly all the misses come from **tracking, not counting.** On the three
worst clips MediaPipe finds a pose in only 3–12% of frames, and on the
worst four it never holds the swimmer for more than 0.44 s at a time,
less than half a stroke cycle. No counting logic can recover strokes the
tracker never saw, so the app flags this footage instead of guessing.
All but one of the clips that missed by more than one stroke were
flagged. The exception is a short clip that cuts from a close to a wide
view partway through.

That finding shaped the next step. The plan in
[docs/product-plan.md](docs/product-plan.md) replaces the full-body pose
front end with a swimmer detector and tracker, and measures strokes
inside the swimmer's own region. It also builds a larger hand-labeled
test set from real race footage (per-length stroke counts and lap times
for a NESCAC livestream, in `test/clips/livestream-labels.json`).

### Known limitations

- It needs a steady, roughly perpendicular side view with one swimmer
  fully in frame. Distant, oblique, panning or screen-recorded footage
  tracks poorly.
- It handles freestyle only.
- Strokes inside tracking gaps are never seen. The review step asks
  about long gaps so you can add them back.

## Run it locally

Open `index.html` in a browser. It is one self-contained file on
purpose: browsers refuse to load sibling scripts from a page opened from
disk, so keeping everything inline means double-clicking the file just
works. MediaPipe and its model load from public CDNs, so the page needs
an internet connection when it starts. To serve it instead:

```bash
python3 -m http.server 8123
```

Keep the tab in front while it analyzes. Browsers slow down the frame
callbacks in background tabs.

## Tests and evaluation

Requires Node 20 or later. There are no dependencies to install.

```bash
node --test test/analysis.test.mjs
```

```bash
node test/evaluate.mjs
```

The first command checks that the port matches the Python pipeline
stage by stage (fixtures in `test/fixtures/`). The second measures
accuracy against the hand counts in `test/clips/labels.json`, using the
landmarks the app extracted from each clip. The source videos are not in
the repo.

To score a change to the tracking front end, re-extract landmarks with
the harness, which runs the page's own extraction code:

```bash
node test/extract-server.mjs
```

Open `http://localhost:8124/test/extract.html?rotation=none` (or `cw` /
`ccw` to turn frames a quarter turn first) and keep the tab in front
until it finishes. Then score the result:

```bash
node test/evaluate.mjs test/extracted/none
```

## Repository layout

| Path | What it is |
|---|---|
| `index.html` | The whole app: UI, tracking (`<script id="tracking">`), counter (`<script id="analysis">`) |
| `test/analysis.test.mjs` | Stage-by-stage parity tests against the Python pipeline |
| `test/evaluate.mjs` | Accuracy report against hand counts |
| `test/clips/` | Extracted landmarks and hand labels for the evaluation clips |
| `test/extract*.{html,mjs}` | Harness for re-extracting landmarks in a real browser |
| `docs/product-plan.md` | Failure analysis and the plan for race footage |
| `docs/stroke-review-features.md` | Design notes for the review and correction features |

## License

[MIT](LICENSE)
