# SwimLab AI Web

A small browser app for running MediaPipe pose tracking on a swim video,
counting strokes from the wrist motion, reviewing the arm overlay,
checking tracking quality, and exporting the landmarks as JSON.

## Run locally

Open `index.html` in a browser (double-clicking it works), choose a video, and
select **Run tracking**. The page is self-contained, so it needs no server, but
serving the folder works too:

```bash
python3 -m http.server 8123
```

If tracking slows to about one frame per second, bring the tab to the
foreground: browsers can throttle the frame callbacks it waits on in background
tabs.

The MediaPipe library and pose model load from their public CDNs, so an internet
connection is required when the page starts.

## Playback overlay

Playback defaults to **Arms**: shoulder–elbow–wrist lines with blue left and
orange right wrist markers matching the chart. This keeps the stroke visible
without drawing the head and torso. Use the **Overlay** menu on the video to
switch to **Full pose** for tracking inspection, or **Off** for a clear view.
The menu only changes the drawing; pose extraction, counting, and exports
use all the original landmarks.

## Stroke counting

The counter (the `<script id="analysis">` tag in `index.html`, kept inline so
the page works from disk) is a port of the SwimLab Phase 0 analysis pipeline,
the same algorithm as the Python validator and the iOS `AnalysisEngine`. For
each wrist it tracks `(wrist_y - mid_shoulder_y) / torso_length`, smooths it,
estimates the stroke period by autocorrelation, and counts peaks, merging
near-simultaneous left/right peaks because MediaPipe swaps wrist labels as the
body rolls. When only one arm is tracked cleanly, each arm cycle counts as two
strokes. Every hand entry is one stroke.

Counting is only as good as the tracking. It works best on a steady,
perpendicular side view from deck level with the whole swimmer in frame and
the swimmer filling a good part of the frame. Distant, oblique, or
screen-recorded footage tracks poorly. The app warns when tracking misses the
Phase 0 gate's criteria (pose in at least 60% of the active swim, the clearest
wrist in at least 80% of those frames, no gap over 1 s) or when the wrist
rhythm is too weak to trust; strokes inside tracking gaps are never seen.

The one-arm doubling assumes training pace: it treats events more than 1.8 s
apart as full arm cycles. At race pace a full cycle is shorter than that, so
footage that tracks only one arm can be counted at half its strokes.

## Tests

```bash
node --test test/analysis.test.mjs
```

The tests replay the Phase 0 fixtures in `test/fixtures/` (copied from
`swimlab-ai/phase0/fixtures`) and require every pipeline stage to match the
Python output within 1e-6, plus the final count, rate, period, and cycle
regime in `expected.json`.

To measure accuracy rather than parity, score the counter against hand counts:

```bash
node test/evaluate.mjs
```

`test/clips/` holds the landmarks this app extracted from each clip in
`data/clips`, with the hand counts in `labels.json`.

To score a tracking change, re-extract the clips with the harness, which runs
the page's own extraction code (the `<script id="tracking">` tag):

```bash
node test/extract-server.mjs
```

Open `http://localhost:8124/test/extract.html?rotation=none` (or `cw` / `ccw`
to turn frames a quarter turn first) and keep the tab in front until it
finishes. It writes `test/extracted/<variant>/`, which you score with
`node test/evaluate.mjs test/extracted/<variant>`.
