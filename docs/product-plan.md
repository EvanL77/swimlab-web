# Freestyle race metrics: scope and plan

Status: proposal, 2026-10-23. Nothing in this plan is built yet. Each phase
ends at a gate that Evan signs off, the same way the swimlab-ai roadmap works.

Goal: import a swim video (practice or race), pick a swimmer, and get
freestyle metrics accurate enough to coach from: stroke count, stroke rate
(SR), distance per stroke (DPS), stroke index (SI), and per-length splits.

## 1. Bottom line

- **Every metric on the list is buildable, but not from every kind of
  footage.** What the camera sees decides what can be measured at all. Stroke
  counts need the swimmer in view for the whole length. Splits need the walls
  in view, or the official splits. DPS and SI need a distance reference in the
  frame. Section 4 maps footage types to metrics.
- **Wrong stroke counts come from tracking, not from the counting math.** On
  the four clips where the app shows no warning, the counter is within one
  stroke every time. On the four largest misses (the 50, 100 and 1500 clips
  and the broadcast clip), MediaPipe never held the swimmer for longer than
  0.44 s at a time, which is less than half a stroke cycle in each of them. No change
  to the counting can recover strokes the tracker never saw. The fix is a new
  front end. First find and follow the swimmer. Then measure strokes inside
  the swimmer's own region, with a signal that does not need a full-body pose.
- **Multiple swimmers need the same fix.** A swimmer detector and tracker give
  each swimmer an identity. You tap the swimmer you want, and everything after
  that runs on that swimmer alone.
- **Recommended v1: one swimmer at a time, chosen by tap, filmed by a static
  camera that sees a whole length.** That means a tripod on deck, across the
  pool, or in the stands, at practice or at a meet. This view supports every
  metric on the list. Side-view clips from the deck, which is today's footage,
  keep working. Handheld and broadcast race footage get a semi-automatic mode:
  you enter the official splits, the app measures stroke rate and counts, and
  you confirm them.
- **"No mistakes" cannot mean the computer vision never errs.** Splash,
  occlusion and refraction guarantee it will. It can mean that every number is
  measured against hand labels before release, the app says when it is unsure,
  and any wrong stroke or lap boundary is fixed with one tap, after which every
  metric recomputes. This plan holds itself to that standard.
- **The first step is measurement, not features.** Today's 10 test clips are
  3.5 to 16.6 s long, single-swimmer, labeled with a count only, and were also
  used to tune the counter. They cannot measure laps, splits, DPS or multiple
  swimmers. Phase 0 builds a labeled test set that matches the target footage,
  and runs three cheap experiments that decide the architecture.

## 2. Where things stand

### Accuracy today

`node test/evaluate.mjs`, run 2026-10-23:

| Clips | Within one stroke of the hand count |
|---|---|
| All 10 | 5 |
| The 4 with no warning shown | 4 |

All five misses undercount, all five show a warning, and they are the clips
with the poorest tracking: a pose is found in only 3 to 56% of their frames.

> **Update, 2026-12-02:** two clips were recounted by hand (`yt_short.mp4`
> 11 → 13, `1500.mov` 6 → 7). With those labels the same run gives 4 of 10
> overall and 3 of 4 with no warning. `yt_short.mp4` is now a miss of two
> strokes that shows no warning: it cuts from a close to a wide view
> partway through. The current numbers are in the README.

### Why the misses happen

How long MediaPipe holds a pose before losing it, from the landmarks in
`test/clips/`:

| Clip | Hand count | App | Longest unbroken pose | Median |
|---|---|---|---|---|
| ben.MOV | 12 | 12 | 3.68 s | 0.12 s |
| ben2.MOV | 13 | 12 | 3.72 s | 0.84 s |
| jcc_v2.mov | 10 | 10 | 1.52 s | 0.12 s |
| yt_short.mp4 | 11 | 11 | 1.48 s | 0.08 s |
| wiffen.mov | 8 | 8 | 0.40 s | 0.04 s |
| evan2.MOV | 11 | 9 | 1.40 s | 0.12 s |
| ncaa.MOV (broadcast) | 6 | 3 | 0.44 s | 0.16 s |
| 1500.mov | 6 | 2 | 0.24 s | 0.04 s |
| 100.mov | 6 or 7 | 1 | 0.08 s | 0.08 s |
| 50.mov | about 8 | 1 | 0.08 s | 0.08 s |

`wiffen.mov` comes out right despite pose runs as short as the misses, and the
app warns on it. A correct count under a warning is luck, not something to
build on.

Four causes, roughly in order of impact:

1. **The pose model finds people by their face.** BlazePose, the model behind
   MediaPipe Pose, uses a face detector as a stand-in for a person detector,
   then tracks from frame to frame. When tracking drops, it has to detect
   again. A freestyle swimmer's face is in the water most of the time,
   especially at race pace, and splash and motion blur break the tracking.
   The face-detector design is documented. That it is the main cause here is
   a hypothesis, and Phase 0 tests it.
2. **Swimmers that are small in pixels.** Found earlier in swimlab-ai:
   cropping rescues swimmers that are small within the frame, but not
   swimmers that are small in pixels (about 70 px long is the floor). It also
   cost accuracy on well-framed swimmers when the crop was tight.
3. **The far arm is hidden.** From the side, the far wrist is visible in about
   a third of pose frames. That is physics, and the "best wrist" gating
   already exists because of it.
4. **The counting rules assume training pace.** When only one arm is tracked,
   events more than 1.8 s apart are treated as whole arm cycles and doubled.
   At race pace a cycle is shorter than that, so the count halves.

### Multiple swimmers

The page asks MediaPipe for one pose (`numPoses: 1`) and keeps no identity
between frames. With several swimmers in view, it follows whichever person it
happens to find, and that can change from frame to frame.

### Limits of the test set

- 10 clips, each 3.5 to 16.6 s, all of one swimmer, none covering a full
  length, a turn or a wall.
- Labels are one count per clip, with no stroke times. A +1 and a −1 can
  cancel out unseen, and the counter's timing cannot be checked.
- The constants were tuned on these same clips, so the scores are optimistic.
  There is no held-out set.

### Housekeeping

- The pose model loads from `float16/latest`, even though the library is
  pinned to 1.0.1. A fixed `float16/1/` URL exists (checked: same 9,398,198
  bytes). If Google changes `latest`, results change silently.
- The `extraction-harness` branch (the re-extraction harness) has not been
  pushed. The plan builds on it.

## 3. Metric definitions

Race analysis and coaching apps use different conventions. Mixing them gives
numbers that are off by a factor of two, so these definitions come first.

| Metric | Definition | Shown as | Notes |
|---|---|---|---|
| Stroke | One hand entry | strokes | Freestyle counts left and right. |
| Cycle | Two strokes (left plus right) | cycles | |
| Stroke count | Hand entries in a length, from the first stroke after breakout to the last entry before the wall | strokes per length | The exact boundary rule is written into the labeling guide in Phase 0. The `yt_short` dispute is what an unwritten rule costs. |
| Stroke rate (SR) | Cycles per minute over the clean-swim part of a length | cycles/min, plus strokes/min and s/cycle | Race analysis uses cycles: Craig and Pendergast report 46 to 54 cycles/min for men's 200 to 100 free. The app shows strokes/min today, which is twice that. |
| Velocity, lap average | Length distance ÷ length time | m/s | Includes the start or turn. |
| Velocity, clean swim | Distance between two known marks ÷ time the head takes to cover it | m/s | Needs a distance reference. |
| DPS (stroke length) | Clean-swim velocity ÷ cycle frequency | m/cycle, plus m/stroke | Without a distance reference the only option is "lap DPS" = length ÷ cycles. That counts underwater distance as if it were swum, so it overstates DPS. It is shown under that name. |
| Stroke index (SI) | Velocity × DPS per cycle | m²/s | Costill and colleagues, 1985. Using DPS per stroke would halve it. |
| Split / length time | Time at each wall since the start / time for each length | s | Official race splits come from touchpads at 0.01 s. Video cannot match that (see 6.3). |

**Error propagation.** SI = v² ÷ f, so its relative error is about twice the
velocity error plus the rate error. A 3% velocity error and a 2% rate error
give up to 8% on SI. Velocity accuracy matters most.

## 4. What each kind of footage allows

Four capture profiles:

- **P1, deck side view.** A handheld phone on deck follows one swimmer. All of
  today's clips are this kind.
- **P2, static full length.** A camera on a tripod sees a whole length, from
  the deck, from across the pool or from the stands. Works at practice and at
  meets.
- **P3, handheld meet footage.** Filmed from the stands, following one swimmer
  among others, with pans and zooms. This is the most common race footage for
  age-group and college swimmers.
- **P4, broadcast or stream.** A moving camera, cuts and on-screen graphics.

✅ automatic · ◐ semi-automatic or conditional · ✗ not measurable

| | P1 | P2 | P3 | P4 |
|---|---|---|---|---|
| Pick one swimmer among several | n/a | ✅ | ✅ (tap again after a loss) | ◐ (tap again after each cut) |
| Stroke rate | ✅ | ✅ if the Phase 0 experiment passes | ◐ | ◐ while the swimmer is in view |
| Stroke count per length | ✅ if the clip covers the whole length | ✅ if the Phase 0 experiment passes | ◐ | ✗ usually (the camera cuts away) |
| Splits | ◐ only when walls are in frame | ✅ video timing, ±0.2 s | ◐ official splits entered | ◐ official splits entered |
| Velocity, lap average | ◐ with a known length time | ✅ | ◐ from official splits | ◐ from official splits |
| Velocity, DPS and SI, clean swim | ✗ | ✅ after calibration | ✗ in v1 (later: marker crossing) | ✗ in v1 (later: marker crossing) |

**P2 framing.** Fitting 25 m across the frame takes a phone about 18 m away
with the main lens (about 70° wide), or about 9 to 10 m away with the
ultra-wide (13 mm equivalent, about 108°). Stabilization crops a little more.
Shoot in 4K: near lanes get far more pixels per swimmer than far lanes. A
50 m pool from the stands makes swimmers small. Phase 0 checks all of this
with real footage before P2 is committed to.

## 5. Scope

### In v1 (recommended)

- Freestyle only.
- Any number of swimmers in view. You analyze one at a time, chosen by tap.
  Analyzing another swimmer means another run.
- **P2, automatic:** a per-length table (split, stroke count, SR, lap
  velocity, clean-swim velocity, DPS, SI), a summary for the race or set, and
  charts by length.
- **P1, as today but better:** count and SR for the clip. Lap DPS once you
  enter the distance.
- **P3 and P4, semi-automatic:** mark the start and enter the official
  splits. The app measures SR and counts wherever the swimmer is in view, and
  flags lengths it could not see in full.
- **Review and correct:** add or remove a stroke by tapping the timeline,
  drag lap boundaries, or tag strokes manually at slow speed. Every metric
  recomputes immediately.
- Export to CSV and JSON, plus a summary image.
- Processing stays on the device. No video is uploaded.

### Not in v1

- Backstroke, breaststroke, butterfly, IM.
- Every lane at once. One swimmer per run; batch runs come later.
- Fully automatic broadcast analysis: cut handling, reading split graphics,
  marker crossing (Phase 6).
- Underwater metrics beyond breakout time, such as kick count or underwater
  speed.
- Touchpad-precision splits from video.
- Live analysis while recording.
- Changes to the iOS app.

### Accuracy targets (proposed, agreed at the Phase 0 gate)

| Metric | Target | Measured on |
|---|---|---|
| Stroke count | Within one stroke on ≥ 90% of the lengths the app marks reliable | Locked test set, P1 and P2 |
| Stroke rate | Within 3% | Same |
| Splits (video) | Within 0.2 s of labeled wall times on ≥ 95% of lengths | P2 |
| Clean-swim velocity | Within 4% | P2, calibrated |
| DPS | Within 5% | P2, calibrated |
| SI | Within 8% (follows from the two above) | P2, calibrated |
| Reliable coverage | Reported for every profile, never hidden | All |

Coverage is a headline number too. A counter that marks every length
"unreliable" is never wrong and never useful.

How many lengths a claim needs: with 30 labeled lengths, a measured 90% has a
95% interval of roughly ±11 points. With 100 lengths it is roughly ±6.
Lengths from the same video are not independent, so spread the footage
across swimmers and pools.

## 6. Technical approach

### 6.1 Find and follow the swimmer

- Detect swimmers every frame, or every few frames, and link the detections
  into tracks with identities (a Kalman filter with box-overlap matching, in
  the style of ByteTrack). On a static camera, add a lane rule: swimmers do
  not change lanes.
- You tap the swimmer once. When the swimmer disappears (the dive, underwater
  after a turn, behind another swimmer), the tracker predicts along the lane
  and picks the swimmer up again at breakout. The timeline shows any gaps,
  and tapping the swimmer again fixes a lost track.
- Detector candidates that run in the browser and are Apache-2.0 licensed:
  MediaPipe Object Detector (EfficientDet-Lite, from the library the app
  already uses) and RF-DETR Nano or Small (ONNX on WebGPU through
  onnxruntime-web). Avoid Ultralytics YOLO unless a commercial license is
  bought: it is AGPL-3.0.
- Risk: general-purpose detectors were not trained on half-submerged
  swimmers. Woinoski and Bajić had to train their own swimmer detector, and on
  footage it had not seen, their tracking scored a MOTA of 11%. If recall is
  low, fine-tune on boxes the tracker and your taps produce almost for free.

### 6.2 Stroke signal

Up to three sources. The app picks between them for each stretch of video by
their measured quality.

- **S1, the wrist signal from pose** (today's pipeline), run on a crop around
  the tracked swimmer. Best on close side views, and it tells left from
  right.
- **S2, a motion signal.** Each arm recovery and hand entry makes a burst of
  motion at the water surface, once per stroke. Measure motion inside the
  tracked box (with camera motion removed), find the period by
  autocorrelation, and pick events. It needs neither the face nor a full
  pose, so it should survive race pace and small swimmers. It is unproven,
  hence experiment C in Phase 0.
- **S3, a learned stroke-phase model** run on the swimmer crop (Phase 6).
  Woinoski and Bajić (2021), using a model design from Victor and colleagues
  (2017), found stroke peaks on race video with an F1 of about 0.87 (within 3
  frames). It needs hundreds of labeled lengths, which the labeling tool
  produces as a side effect.
- **Top-down pose, revisited.** RTMPose run on detector boxes does not depend
  on the face. swimlab-ai deferred it with the note "revisit only if footage
  robustness becomes the limiting problem". It now is, so experiment B
  includes it.
- **Consistency checks** feed a confidence score for each length: the count
  against the count implied by rate × swim time, left/right alternation, and
  agreement between S1 and S2.
- **Retire the 1.8 s doubling rule** wherever an alternating signal exists. It
  halves counts at race pace.
- **Align phases before scoring.** S1 peaks near the deepest point of the
  pull, while labels mark hand entry. The scorer must line up phases before matching events, and
  counts near a wall must follow the entry rule.

### 6.3 Lengths, turns and splits

- **P2:** track the swimmer's position along the lane. A turn is where the
  position reaches the wall zone and reverses. A finish is where it reaches
  the wall and stops. Breakout is the first stroke after the push-off.
- **Video splits are not touchpad splits.** At a flip turn the feet hitting
  the wall is usually hidden. The turn time comes from the head's path, and
  its offset from the true wall contact is measured on labeled frames in
  Phase 3 and corrected. They are labeled as video splits.
- **Race start:** you tap the start frame. Detecting the start beep in the
  audio is a later improvement.
- **Official splits:** you type or paste them, and the app lines them up with
  the start. That gives exact length boundaries for P3, P4 and P2 races.

### 6.4 Distance: velocity, DPS, SI

- Pool presets: 25 y, 25 m, 50 m.
- **Static camera:** click four or more points on the water surface whose
  pool positions are known. Examples: where the lane ropes meet each wall,
  and the distinct floats at 5 m and 15 m (25 m too in 50 m pools).
  Competition pools follow the World Aquatics rules for these marks;
  recreational pools vary, which is why you click the points rather than the
  app assuming them. The points must lie on the water surface: backstroke
  flags hang 1.8 m above it, and the floor markings sit under refracting
  water, so neither works. From
  those points the app computes a homography that gives the head's position
  in metres in every frame. The app shows the fit error, and withholds
  clean-swim metrics when the calibration is poor.
- **The head (cap) is the reference point.** Race analysis uses it, and it is
  above water, so refraction does not shift it.
- **Clean swim** is the middle of each length, after breakout and before the
  approach to the wall. Exact bands per pool length are set in Phase 4.
- **Panning cameras (P1, P3, P4):** time when the head passes marks that are
  visible in the frame. It needs no camera calibration, because the head and
  the mark are in the same frame, but it depends on the venue. Phase 6.

### 6.5 Review, correction and manual tagging

swimlab-ai lists "every automatic value will be correctable" as a product
principle, and it has never been built. In v1 it is core. The timeline under
the video shows stroke ticks and lap boundaries. Click to add or remove a
stroke, drag a boundary, or tag strokes with the keyboard at slow speed.
Every metric recomputes in under 100 ms. The same component is the Phase 0
labeling tool, so it gets built once.

### 6.6 Platform

- Stay client-side. The video never leaves the device, as the project
  principles require.
- Host it as a static site (GitHub Pages or Cloudflare Pages) and drop
  support for opening `index.html` straight from disk. Chrome blocks web
  workers and ES modules on pages opened from disk, and also blocks loading
  model files stored next to the page. Local development keeps
  `python3 -m http.server`.
- Split `index.html` (1,464 lines) into modules: decode, detect and track,
  pose, signals, laps, calibration, metrics, UI. Keep the frozen analysis and
  its parity tests.
- Run inference in a web worker. Decode with WebCodecs where the browser
  supports it, and fall back to today's seek-per-frame path. Three gains:
  - It is faster than seeking frame by frame.
  - It ends "keep the tab in front".
  - It should make Safari usable: swimlab-ai measured seeking in the
    WebKit-based preview pane at about 1,000 times slower than Chrome.
    Safari itself is still to be checked.
- Pin every model and library:
  - tasks-vision stays at 1.0.1. The latest is 1.1.1; upgrade on purpose,
    with a re-score.
  - The pose model moves from `latest` to `float16/1/`.
  - Detector weights are pinned by hash.
- Use only Apache-2.0 or MIT licensed models unless Evan decides otherwise.

### 6.7 The frozen Phase 0 engine and iOS

By contract, the web counter matches the Python pipeline to within 1e-6, and
the Swift engine mirrors both. New analysis will diverge from them.
Recommendation: freeze today's analysis as engine v0 and keep its tests, build
v1 in the web repo, and record the decision in the swimlab-ai findings log
and the vault. iOS stays on v0 until someone deliberately ports v1. This is
the "explicit product decision" the organization rule asks for.

## 7. Phases and gates

### Phase 0: foundations and feasibility

Goal: be able to measure what is being built, and settle the riskiest
assumptions cheaply.

1. Push and merge `extraction-harness`.
2. Pin the pose model URL.
3. Write the metric definitions and labeling rules (section 3) into
   `docs/metrics.md`.
4. Build the labeling tool, `tools/label.html`:
   - It steps through the video frame by frame.
   - Keys mark hand entry, push-off, breakout, wall (turn or finish) and the
     start, and you draw a box around the swimmer.
   - It saves the labels as JSON. Later this becomes the review timeline.
5. Build dataset v1:
   - Relabel the 10 existing clips with stroke times.
   - Collect and label new footage (section 10).
   - Split it into a development set and a locked test set. Tuning never
     touches the test set.
6. Extend the scorer:
   - Event precision, recall and F1, with phases aligned.
   - Count error per length, SR error, split error, velocity error.
   - Reliable coverage.
7. Run three experiments, each answering one question. Record the numbers in
   `docs/findings-log.md`.
   - **A. Detection:** how often MediaPipe Object Detector and RF-DETR find
     swimmers, per profile, on sampled frames.
   - **B. Pose front end:** MediaPipe on the full frame (today), MediaPipe on
     a detector crop, and RTMPose on detector boxes, compared on pose
     continuity and wrist coverage, race-pace clips above all. Also test
     whether re-detection follows breaths (the face hypothesis).
   - **C. Motion signal:** SR error and event F1 of S2 on the race-pace and
     small-swimmer clips.

**Gate:**
- The dataset exists and the test set is locked.
- The accuracy targets are agreed.
- The experiments pick the detector and the stroke-signal design, and the v1
  profile is confirmed.
- If C fails and B does not rescue race pace either, counts on race footage
  in v1 rely on manual tagging. That is decided explicitly, not discovered
  later.

### Phase 1: pick and follow a swimmer

- Restructure the platform: modules, a worker, hosting.
- Detector and tracker. Tap to select, a track overlay, and a clear state
  when the track is lost.
- Pose runs on a crop around the selected swimmer. The landmark export
  includes the track.

**Gate:**
- On multi-swimmer test clips, the selected swimmer is followed in ≥ 95% of
  the frames where they are above water.
- No identity switches on static footage, and at most one re-tap per length
  on handheld footage.
- Well-framed clips do not regress: pose coverage within 2 points of today.
- Counts on the existing clips are no worse.

### Phase 2: strokes v1 and correction

- S1 on the crop, plus S2 and the logic that picks between them.
- A confidence score per length, and the consistency checks.
- The review timeline (add and remove strokes) and manual tagging.
- Metrics shown with explicit units.

**Gate:**
- The count and SR targets are met on the locked test set for P1 and P2.
- Coverage is reported for every profile.
- Corrections recompute instantly.

### Phase 3: lengths and splits

- Turn and finish detection on P2. Length boundaries on P1 when the walls are
  in frame.
- Editable boundaries and start marking.
- Official-split entry and alignment.
- The per-length table, and the measured offset of video splits from true
  wall contact.

**Gate:**
- The number of lengths is exact on every test video.
- Video split error is ≤ 0.2 s on ≥ 95% of P2 lengths.
- Per-length counts agree with the boundaries.

### Phase 4: distance (velocity, DPS, SI)

- Pool presets, and the calibration UI with its fit check.
- The head's path along the lane.
- Clean-swim and lap-average velocity, DPS, SI and breakout distance.

**Gate:**
- Velocity is within 4% of ground truth on the P2 test set. Ground truth is
  the labeled times at which the head crosses marks.
- DPS is within 5%.
- Lap-average values are labeled as lap averages.

### Phase 5: product polish

- A guided flow: import, set up the pool, select the swimmer, analyze,
  review, results.
- A results view: the per-length table, charts of SR, DPS and velocity by
  length, and a summary.
- Exports.
- A local library of sessions (IndexedDB), with side-by-side comparison.
- A filming guide.
- WebCodecs decoding and a processing-speed budget.
- Browser support: Chrome, Edge and Safari, with Firefox best-effort.
- Error states, accessibility, deployment.

**Gate:**
- A coach or teammate who has never seen the app analyzes a new video from
  start to finish without help.
- 1080p processes at least as fast as real time on the target laptop.
- No regressions on the test set.

### Phase 6: beyond v1 (in order of value)

1. The learned stroke-phase model (S3), trained on the accumulated labels.
2. Automation for handheld and broadcast footage: marker-crossing velocity,
   cut detection and re-acquisition, reading split graphics.
3. Start-beep detection.
4. All lanes in one run.
5. The other strokes.
6. Mobile web, and porting engine v1 to iOS.

## 8. Risks

| Risk | Effect | Fallback |
|---|---|---|
| The motion signal cannot separate strokes at race pace | Counts on race footage are not automatic | Top-down pose, then the learned model; manual tagging meanwhile |
| Off-the-shelf detectors miss half-submerged swimmers | Gaps in tracking | The lane rule and prediction through gaps; fine-tune on semi-automatic boxes |
| Too little labeled footage | Claims cannot be checked | The labeling tool comes first; every correction becomes a label |
| Constants tuned to the test clips | Accuracy looks better than it is (already happened: early tuning used one clip) | A locked test set; tune on the development set only |
| Far lanes too small in P2 | Far lanes unreliable | 4K, a placement guide, warnings for far lanes |
| Long races process slowly in the browser | Slow analysis | Worker and WebCodecs; detect every few frames and track in between |
| Strokes and cycles mixed up | Numbers off by 2× | Units on every number, and tests for each conversion |
| Video splits differ from touchpad splits | Up to about ±0.2 s | Labeled as video splits; official splits can be entered |

## 9. Decisions for Evan

1. **v1 footage profile.** Recommended: P2 (a static camera seeing a whole
   length). The alternative is P3 (handheld meet footage) first.
2. **Host as a static site and drop opening from disk.** Recommended: yes.
3. **Build engine v1 in the web repo and freeze v0 for iOS parity.**
   Recommended: yes, recorded in the findings log and the vault.
4. **Default stroke-rate unit.** Recommended: cycles/min (the race-analysis
   convention), with strokes/min next to it. The alternative is to keep
   strokes/min first, as the app shows today.
5. **Who v1 is for:** you, your team and coach, or the public. This decides
   licensing, privacy and how much support it needs.
6. **The accuracy targets**, agreed at the Phase 0 gate.

## 10. Footage to collect

- **P2 practice:** a tripod with a whole 25 y or 25 m length in frame, 4K at
  30 or 60 fps, one swimmer per lane. Four to eight lengths each at easy,
  moderate and race pace, from two pools if possible. Thirty lengths or more.
- **P2 meets:** a tripod in the stands seeing a whole length. Two or three
  races with known official splits.
- **P3:** handheld meet footage of three to five races with official splits.
- **P4:** three to five broadcast race clips, with official splits from the
  results.
- **Velocity ground truth:** footage where the lane-rope marks are visible.
  The labels give the head's crossing times.
- Keep videos out of git (`data/` is already ignored) and commit only labels.
  Ask the people you film for consent.

## 11. Sources

- BlazePose paper (face detector as the person detector):
  https://arxiv.org/abs/2006.10204
- Woinoski and Bajić, "Swimmer Stroke Rate Estimation From Overhead Race
  Video" (2021): https://arxiv.org/abs/2104.12056
- Victor et al., "Continuous Video to Simple Signals for Swimming Stroke
  Detection with Convolutional Neural Networks" (2017):
  https://arxiv.org/abs/1705.09894
- Tran et al., "Dronaquatics: Real-time Swimming Analytics Using Drone
  Captured Imagery" (WACV 2026). Overhead drone footage; the abstract reports
  a median lap-time error of 0.03 s, a speed error under 4%, and a stroke-count
  error typically under one per lap:
  https://wacv.thecvf.com/virtual/2026/poster/433
- Craig and Pendergast (1979), stroke rate, distance per stroke and velocity:
  https://www.sponet.de/sponet/Record/4003988
- Stroke index (Costill et al., 1985), summary:
  https://ctyeh.com/swimming/stroke-index?lang=en
- Lane-rope and backstroke-flag markings (FINA facilities rules 2017–2021):
  https://artisticswimming.ca/wp-content/uploads/2021/10/fina_facilities_2017-2021.pdf
- RF-DETR license (Apache-2.0 for Nano to Large): https://rfdetr.roboflow.com/latest/
- Ultralytics licensing (AGPL-3.0 or enterprise): https://ultralytics.com/license-backup
- swimlab-ai `docs/05-findings-log.md`: crop tracking (2026-07-07), the
  ≤720 downscale (2026-08-23), the label-swap ceiling (2026-08-22), and the
  rejected period estimators.
