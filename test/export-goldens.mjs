// Writes golden files for the Swift port (swimlab-ios) to replay.
//
//   node test/export-goldens.mjs <output-dir> [extra-landmarks.json ...]
//
// The counter in index.html is the oracle for the review layer, which exists
// only in JavaScript. For the three Phase 0 fixtures and the ten clips in
// test/clips/, this writes one JSON file per clip holding what analyzeStrokes,
// strokeRateSeries, strokeFlags, liveStrokeMetrics and editStrokes return for
// it, plus one scripted correction (remove a stroke, add one, re-flag). The
// Swift tests read the same landmark files, run the Swift engine and compare:
// counts, regime, flags and ids exactly, numbers within 1e-6.
//
// Extra landmark files (for example ones the iOS app exported) get golden
// files too, named "extra_<file name>", so the Swift tests can cover cases
// none of the clips here reach.
//
// Nothing is written inside this repository. Re-run after any change to the
// analysis and copy the output over swimlab-ios's
// Packages/AnalysisEngine/Tests/AnalysisEngineTests/Fixtures/web/.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import analysis from "./load-analysis.mjs";

const { analyzeStrokes, liveStrokeMetrics, strokeRateSeries, editStrokes, strokeFlags, TRACKING_GATE, FLAG_CONFIG, ANALYSIS_CONFIG } = analysis;

const outDir = process.argv[2];
if (!outDir) {
  console.error("usage: node test/export-goldens.mjs <output-dir>");
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

const here = (path) => new URL(path, import.meta.url);
const { clips } = JSON.parse(readFileSync(here("clips/labels.json")));
const sources = [
  ...["ben_landmarks.json", "jcc_v2_landmarks.json", "yt_short_closeup_landmarks.json"].map((file) => ({
    name: file.replace(/\.json$/, ""),
    landmarks: `fixtures/${file}`,
  })),
  ...Object.keys(clips).map((clip) => ({ name: clip, landmarks: `clips/${clip}.json` })),
  ...process.argv.slice(3).map((file) => ({
    name: `extra_${basename(file).replace(/\.json$/, "")}`,
    landmarks: pathToFileURL(resolve(file)).href,
  })),
];

// JSON has no NaN or Infinity; both become null, as in the Phase 0 oracle.
const num = (v) => (Number.isFinite(v) ? v : null);
const signal = (values) => values.map(num);

function strokesGolden(s) {
  return {
    edited: s.edited === true,
    strokeCount: s.strokeCount,
    rateSpm: s.rateSpm,
    strokeIntervalS: s.strokeIntervalS,
    cycleRegime: s.cycleRegime,
    activeStartMS: s.activeWindow.startMS,
    activeEndMS: s.activeWindow.endMS,
    strokeTimesMS: s.strokeTimesMS,
    events: s.events.map((e) => ({
      tMS: e.tMS,
      contribution: e.contribution,
      strokeTimesMS: e.strokeTimesMS,
      peaks: e.peaks.map((p) => ({ wrist: p.wrist, frameIndex: p.frameIndex, tMS: p.tMS })),
    })),
  };
}

// Live readout at a fixed grid, and on and either side of every stroke, where
// the count steps.
function liveGolden(s, lastMS) {
  const times = new Set();
  for (let t = -250; t <= lastMS + 500; t += 250) times.add(t);
  for (const t of s.strokeTimesMS) for (const d of [-1, 0, 1]) times.add(t + d);
  times.add(s.activeWindow.startMS).add(s.activeWindow.endMS).add(s.activeWindow.endMS - 1);
  return [...times].sort((a, b) => a - b).map((timeMS) => ({ timeMS, ...liveStrokeMetrics(s, timeMS) }));
}

function derivedGolden(base, s, lastMS) {
  return {
    strokes: strokesGolden(s),
    rate: strokeRateSeries(s),
    flags: strokeFlags(base, s),
    live: liveGolden(s, lastMS),
  };
}

// One correction a swimmer could make: remove the middle stroke and add one
// halfway between the first two that remain (or mid-swim when there are
// fewer), then a second pass that also removes the first stroke of the
// original and adds one a second past the end of the active swim, which moves
// the active window's end.
function scriptedEdits(base) {
  const times = base.strokeTimesMS;
  const removed = times.length ? [times[times.length >> 1]] : [];
  const left = times.filter((t) => !removed.includes(t));
  const mid = left.length >= 2 ? (left[0] + left[1]) / 2 : (base.activeWindow.startMS + base.activeWindow.endMS) / 2;
  let added = Math.round(mid);
  while (times.includes(added)) added += 1;
  const first = { addedMS: [added], removedMS: removed };
  const second = {
    addedMS: [added, base.activeWindow.endMS + 1000],
    removedMS: times.length >= 2 && times[0] !== removed[0] ? [...removed, times[0]] : removed,
  };
  return [first, second];
}

for (const { name, landmarks } of sources) {
  const d = JSON.parse(readFileSync(landmarks.startsWith("file:") ? new URL(landmarks) : here(landmarks)));
  const frames = d.frames.map((f) => ({ tMS: f.t_ms, landmarks: f.landmarks }));
  const base = analyzeStrokes(frames, d.fps);
  const lastMS = frames.at(-1).tMS;
  const wrists = {};
  for (const [wrist, t] of Object.entries(base.trace.wrists)) {
    wrists[wrist] = {
      smoothed: signal(t.smoothed),
      periodFrames: t.periodFrames,
      acStrength: t.acStrength,
      signalStd: t.signalStd ?? null,
      prominence: t.prominence ?? null,
      distanceFrames: t.distanceFrames ?? null,
      peaks: t.peaks,
    };
  }
  const golden = {
    name,
    landmarks: landmarks.startsWith("file:") ? basename(new URL(landmarks).pathname) : landmarks,
    source: "swimlab-web test/export-goldens.mjs",
    constants: { analysis: ANALYSIS_CONFIG, trackingGate: TRACKING_GATE, flags: FLAG_CONFIG },
    fps: d.fps,
    frameCount: frames.length,
    lastMS,
    analysis: {
      periodS: base.periodS,
      periodicityStrength: base.periodicityStrength,
      periodic: base.periodic,
      // The warning the page and test/evaluate.mjs show.
      warned: !base.tracking.ok || !base.periodic || base.events.length < 3,
      activeWindow: base.activeWindow,
      poseFramesInActiveWindow: base.poseFramesInActiveWindow,
      rawPeakCount: base.rawPeakCount,
      tracking: base.tracking,
      trace: { periodWrist: base.trace.periodWrist, periodFrames: base.trace.periodFrames, wrists },
    },
    ...derivedGolden(base, base, lastMS),
    edits: scriptedEdits(base).map(({ addedMS, removedMS }) => ({
      addedMS,
      removedMS,
      ...derivedGolden(base, editStrokes(base, addedMS, removedMS), lastMS),
    })),
  };
  writeFileSync(resolve(outDir, `${name}.golden.json`), JSON.stringify(golden, (_, v) => (typeof v === "number" ? num(v) : v), 1) + "\n");
  console.log(`${name}: ${base.strokeCount} strokes, ${golden.flags.length} flags, ${golden.live.length} live samples`);
}
