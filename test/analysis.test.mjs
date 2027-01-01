// Replays the frozen Phase 0 fixtures through the counter in index.html.
//
//   node --test test/analysis.test.mjs
//
// fixtures/ is a copy of swimlab-ai/phase0/fixtures (as of swimlab-ai 974c996).
// expected.json is the acceptance contract; intermediates.json is the Python
// stage-level oracle, compared here within its own 1e-6 tolerance so a port
// error shows up at the stage that caused it, not as an unexplained count.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import analysis from "./load-analysis.mjs";

const { ANALYSIS_CONFIG, analyzeStrokes, detectActiveWindow, interpolateShortGaps, savgolWindowFrames } = analysis;

const load = (name) => JSON.parse(readFileSync(new URL(`fixtures/${name}`, import.meta.url)));
const expected = load("expected.json").expected;
const oracle = load("intermediates.json");
const TOL = oracle.numeric_tolerance_abs;

// JSON gaps are null; the engine uses NaN.
const fromJson = (signal) => signal.map((v) => (v === null ? NaN : v));

function assertClose(actual, wanted, path) {
  if (wanted === null) return assert.equal(actual, null, path);
  assert.ok(Math.abs(actual - wanted) <= TOL, `${path}: ${actual} vs ${wanted}`);
}

function assertSignal(actual, wanted, path) {
  assert.equal(actual.length, wanted.length, `${path} length`);
  fromJson(wanted).forEach((w, i) => {
    if (Number.isNaN(w)) assert.ok(Number.isNaN(actual[i]), `${path}[${i}]: ${actual[i]} vs null`);
    else assertClose(actual[i], w, `${path}[${i}]`);
  });
}

test("pipeline constants match the Python oracle", () => {
  const c = oracle.pipeline_constants;
  assert.deepEqual(
    {
      visibility_threshold: ANALYSIS_CONFIG.visibilityThreshold,
      max_interpolation_gap_s: ANALYSIS_CONFIG.maxInterpolationGapS,
      smooth_window_s: ANALYSIS_CONFIG.smoothWindowS,
      savgol_polyorder: ANALYSIS_CONFIG.savgolPolyorder,
      prominence_std_fraction: ANALYSIS_CONFIG.prominenceStdFraction,
      min_period_s: ANALYSIS_CONFIG.minPeriodS,
      max_period_s: ANALYSIS_CONFIG.maxPeriodS,
      periodicity_min_ac: ANALYSIS_CONFIG.periodicityMinAc,
      cycle_max_stroke_s: ANALYSIS_CONFIG.cycleMaxStrokeS,
      active_window_s: ANALYSIS_CONFIG.activeWindowS,
    },
    c,
  );
});

test("a short bounded lull does not split the active window", () => {
  // Mirrors test_fixtures.py: two 14-frame active runs one inactive frame apart.
  const signal = new Array(32).fill(0);
  signal[8] = 1;
  signal[23] = 1;
  assert.deepEqual(detectActiveWindow(signal, 10), [2, 31]);
});

test("frame windows round like Python at the web app's 25 fps", () => {
  // 0.5 s × 25 fps = 12.5 frames; Python's round() gives 12, Math.round 13.
  // The fixtures (~30 fps) never land on a .5, so pin it here.
  const gap = (len) => [1, ...new Array(len).fill(NaN), 2];
  assert.deepEqual(interpolateShortGaps(gap(12), 25).excluded, [[1, 13]]);
  assert.deepEqual(interpolateShortGaps(gap(11), 25).excluded, []);
  assert.equal(savgolWindowFrames(25), 9); // round(7.5) = 8, bumped to odd
});

// validate_pose.analyze() on the same fixtures (swimlab-ai 974c996): pose %
// of active frames, then per wrist % of pose frames and longest gap.
const PYTHON_TRACKING = {
  "ben_landmarks.json": { pose: 84.71337579617834, l: [30.827067669172934, 3.273989151873767], r: [97.36842105263158, 0.20251479289940827], ok: true },
  "jcc_v2_landmarks.json": { pose: 66.25766871165644, l: [88.88888888888889, 0.7601523809523809], r: [44.44444444444444, 1.8658285714285714], ok: true },
  "yt_short_closeup_landmarks.json": { pose: 65.06666666666666, l: [89.34426229508196, 1.3354535761154855], r: [57.377049180327866, 1.4022262549212599], ok: false },
};

for (const [name, want] of Object.entries(PYTHON_TRACKING)) {
  test(`tracking coverage matches the Python validator: ${name}`, () => {
    const fixture = load(name);
    const { tracking } = analyzeStrokes(fixture.frames.map((f) => ({ tMS: f.t_ms, landmarks: f.landmarks })), fixture.fps);
    assertClose(tracking.posePct, want.pose, "pose %");
    for (const w of ["l", "r"]) {
      assertClose(tracking.coverage[`${w}_wrist`].pctOfPose, want[w][0], `${w}_wrist % of pose`);
      assertClose(tracking.coverage[`${w}_wrist`].longestGapS, want[w][1], `${w}_wrist gap`);
    }
    assert.equal(tracking.ok, want.ok);
  });
}

for (const [name, want] of Object.entries(expected)) {
  test(`fixture ${name}`, async (t) => {
    const fixture = load(name);
    const frames = fixture.frames.map((f) => ({ tMS: f.t_ms, landmarks: f.landmarks }));
    const result = analyzeStrokes(frames, fixture.fps);
    const o = oracle.fixtures[name];
    const trace = result.trace;

    await t.test("stage-level parity with intermediates.json", () => {
      assert.equal(o.frame_count, frames.length);
      assert.deepEqual(
        [result.activeWindow.start, result.activeWindow.endExclusive, result.poseFramesInActiveWindow],
        [o.active_window_frames.start, o.active_window_frames.end_exclusive, o.active_window_frames.pose_frames],
      );
      assert.equal(savgolWindowFrames(fixture.fps), o.derived_windows.savgol_window_frames);
      assertSignal(trace.combinedRaw, o.combined_raw_signal, "combined_raw_signal");

      for (const [w, ow] of Object.entries(o.wrists)) {
        const tw = trace.wrists[w];
        assertSignal(tw.raw, ow.raw_signal, `${w}.raw_signal`);
        assertSignal(tw.filled, ow.filled_signal, `${w}.filled_signal`);
        assertSignal(tw.smoothed, ow.smoothed_signal, `${w}.smoothed_signal`);
        assert.deepEqual(tw.excluded, ow.excluded_gaps, `${w}.excluded_gaps`);
        assertClose(tw.periodFrames, ow.period_frames, `${w}.period_frames`);
        assertClose(tw.acStrength, ow.ac_strength, `${w}.ac_strength`);
        assertClose(tw.signalStd ?? null, ow.signal_std, `${w}.signal_std`);
        assertClose(tw.prominence ?? null, ow.prominence, `${w}.prominence`);
        assert.equal(tw.distanceFrames ?? null, ow.distance_frames, `${w}.distance_frames`);
        assert.deepEqual(tw.candidatePeaks, ow.candidate_peak_indices, `${w}.candidate_peak_indices`);
        assert.deepEqual(tw.peaks, ow.peak_indices, `${w}.peak_indices`);
      }

      assert.equal(trace.periodWrist, o.selected_period.wrist);
      assertClose(trace.periodFrames, o.selected_period.frames, "selected_period.frames");
      assertClose(result.periodS, o.selected_period.seconds, "selected_period.seconds");
      assertClose(result.periodicityStrength, o.selected_period.ac_strength, "selected_period.ac_strength");
      assertClose(trace.dedupTolS, o.dedup_tolerance_s, "dedup_tolerance_s");
      assert.deepEqual(trace.allPeaks.map((p) => p.tMS), o.all_peak_t_ms);
      assert.deepEqual(trace.mergedPeaksMS, o.stroke_t_ms);
      trace.eventIntervalsS.forEach((v, i) => assertClose(v, o.event_intervals_s[i], `event_intervals_s[${i}]`));
      assert.equal(trace.eventIntervalsS.length, o.event_intervals_s.length);
      assert.equal(trace.acceptedIntervalsS.length, o.accepted_intervals_s.length);
      assertClose(trace.observedIntervalS, o.observed_interval_s, "observed_interval_s");
      // The oracle halves the merged interval; one-sided clips re-measure it
      // from the tracked arm alone, covered by the rate tolerance below.
      assertClose(trace.observedIntervalS / (result.cycleRegime ? 2 : 1), o.stroke_interval_s, "stroke_interval_s");
    });

    await t.test("final metrics within expected.json tolerances", () => {
      const tol = want.tolerances;
      assert.ok(Math.abs(result.strokeCount - want.stroke_count) <= tol.stroke_count, `count ${result.strokeCount} vs ${want.stroke_count}`);
      assert.ok(Math.abs(result.rateSpm / want.rate_spm - 1) * 100 <= tol.rate_pct, `rate ${result.rateSpm} vs ${want.rate_spm}`);
      assert.ok(Math.abs(result.periodS / want.period_s - 1) * 100 <= tol.period_pct, `period ${result.periodS} vs ${want.period_s}`);
      assert.equal(result.cycleRegime, want.cycle_regime);
    });
  });
}

test("live metrics follow playback and settle on the whole-swim figures", () => {
  const { liveStrokeMetrics } = analysis;
  // Strokes every 1.0 s, then every 0.5 s, with one 3 s tracking gap between.
  const strokes = {
    activeWindow: { startMS: 1000, endMS: 10000 },
    strokeTimesMS: [2000, 3000, 4000, 7000, 7500, 8000, 8500],
    rateSpm: 80,
    strokeIntervalS: 0.75,
  };
  const at = (ms) => liveStrokeMetrics(strokes, ms);

  assert.deepEqual(at(0), { final: false, strokeCount: 0, rateSpm: null, strokeIntervalS: null, swimTimeS: 0 });
  assert.equal(at(2500).rateSpm, null, "one stroke gives no interval yet");
  assert.equal(at(2500).swimTimeS, 1.5);
  assert.equal(at(4000).strokeCount, 3);
  assert.equal(at(4000).rateSpm, 60);
  assert.equal(at(7200).rateSpm, 60, "the gap interval is skipped, not averaged in");
  assert.equal(at(8600).rateSpm, 120, "rate follows the recent strokes");
  assert.deepEqual(at(12000), { final: true, strokeCount: 7, rateSpm: 80, strokeIntervalS: 0.75, swimTimeS: 9 });
});

test("stroke rate series skips gaps and measures variation and fade", () => {
  const { strokeRateSeries } = analysis;
  const event = (tMS, contribution = 1) => ({ tMS, contribution });
  // Six strokes 1.0 s apart, a 4 s tracking gap, then six 1.25 s apart.
  const times = [0, 1000, 2000, 3000, 4000, 5000, 9000, 10250, 11500, 12750, 14000, 15250];
  const series = strokeRateSeries({ events: times.map((t) => event(t)), strokeIntervalS: 1.1 });

  assert.equal(series.points.length, 10, "the gap interval is not a point");
  assert.deepEqual(series.points.map((p) => p.afterGap), [true, false, false, false, false, true, false, false, false, false]);
  assert.equal(series.points[4].smoothedRateSpm, 60);
  assert.equal(series.points[5].smoothedRateSpm, 48, "smoothing restarts after the gap");
  assert.equal(series.minRateSpm, 48);
  assert.equal(series.maxRateSpm, 60);
  assert.equal(series.startRateSpm, 60);
  assert.equal(series.endRateSpm, 48);
  assert.ok(Math.abs(series.fadePct - -20) < 1e-9);
  assert.ok(Math.abs(series.variationPct - (100 * 0.125) / 1.125) < 1e-9);

  // Whole arm cycles count as two strokes each: 2 s apart is 60 strokes/min.
  const cycles = strokeRateSeries({ events: [0, 2000, 4000].map((t) => event(t, 2)), strokeIntervalS: 1 });
  assert.deepEqual(cycles.points.map((p) => p.rateSpm), [60, 60]);
  assert.equal(cycles.fadePct, null, "too few strokes for a fade");
  assert.equal(cycles.variationPct, null);

  assert.deepEqual(strokeRateSeries({ events: [], strokeIntervalS: null }).points, []);
});

test("edits and flags: a missed stroke is flagged, and adding it clears the flag", () => {
  const { editStrokes, strokeFlags } = analysis;
  // Strokes 1 s apart with one missing at 4 s and a double count at 7.3 s.
  const times = [1000, 2000, 3000, 5000, 6000, 7000, 7300, 8000];
  const base = {
    strokeTimesMS: times,
    strokeIntervalS: 1,
    rateSpm: 60,
    strokeCount: times.length,
    activeWindow: { startMS: 500, endMS: 8500, measuredStartMS: 500, measuredEndMS: 8500 },
    events: times.map((tMS) => ({ tMS, contribution: 1, peaks: [], strokeTimesMS: [tMS] })),
    trace: { wrists: {} },
  };
  assert.equal(editStrokes(base, [], []), base, "no edits returns the analysis untouched");

  const flags = strokeFlags(base, base);
  assert.deepEqual(flags.map((f) => f.id), ["gap:3000:5000", "short:7300"]);
  assert.equal(flags[0].missing, 1);
  assert.deepEqual(flags[0].suggestedMS, [4000]);
  assert.deepEqual(flags[1].removeMS, [7300]);

  const fixed = editStrokes(base, flags[0].suggestedMS, flags[1].removeMS);
  assert.deepEqual(fixed.strokeTimesMS, [1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000]);
  assert.equal(fixed.strokeCount, 8);
  assert.equal(fixed.rateSpm, 60);
  assert.deepEqual(strokeFlags(base, fixed), []);

  // A saved correction can land on a stroke the counter now finds by itself.
  const same = editStrokes(base, [base.strokeTimesMS[1], base.strokeTimesMS[1] + 20], []);
  assert.equal(same, base, "nothing changed, so nothing is edited");

  // A stroke added outside the detected swim stretches the swim to cover it.
  assert.equal(editStrokes(base, [9500], []).activeWindow.endMS, 9500);

  // A three-interval hole suggests two evenly spaced strokes.
  const hole = strokeFlags(base, { ...base, strokeTimesMS: [1000, 2000, 5000, 6000] });
  assert.equal(hole[0].missing, 2);
  assert.deepEqual(hole[0].suggestedMS, [3000, 4000]);
});

test("one-sided tracking doubles events between 1.4 and 1.8 s apart", () => {
  // One arm, wrist peaks every 1.6 s. Only the near (left) wrist is tracked
  // in most frames; the far one is seen in the first 40% of the clip.
  const fps = 25;
  const n = 15 * fps;
  const point = (x, y) => ({ x, y, visibility: 0.99 });
  const hidden = { x: 0.5, y: 0.5, visibility: 0.1 };
  const frames = Array.from({ length: n }, (_, i) => {
    const t = i / fps;
    const depth = Math.sin((2 * Math.PI * t) / 1.6);
    return {
      tMS: Math.round(t * 1000),
      landmarks: {
        l_shoulder: point(0.4, 0.4),
        r_shoulder: point(0.41, 0.4),
        l_hip: point(0.6, 0.42),
        r_hip: point(0.61, 0.42),
        l_wrist: point(0.3, 0.45 + 0.08 * depth),
        r_wrist: i < 0.4 * n ? point(0.3, 0.45 + 0.08 * depth) : hidden,
      },
    };
  });
  const r = analyzeStrokes(frames, fps);
  assert.ok(r.trace.observedIntervalS > 1.4 && r.trace.observedIntervalS < 1.8, `interval ${r.trace.observedIntervalS}`);
  assert.ok(r.tracking.coverage.l_wrist.pctOfPose >= 90 && r.tracking.coverage.r_wrist.pctOfPose <= 50);
  assert.equal(r.cycleRegime, true);
  assert.equal(r.strokeCount, 18);
  assert.equal(r.strokeCount, r.strokeTimesMS.length);
  assert.ok(r.events.every((e) => e.contribution === 2));

  // The near arm takes the other label over its peak at 3.6 s. Coming back at
  // 4 s it leaves a false peak at the edge; at 4.2 s it leaves none.
  const swapped = (toMS) => frames.slice(0, 12.6 * fps).map((f) => {
    const { l_wrist, ...rest } = f.landmarks;
    const swap = f.tMS >= 3200 && f.tMS < toMS;
    return { ...f, landmarks: { ...rest, l_wrist: swap ? hidden : l_wrist, r_wrist: swap ? l_wrist : hidden } };
  });
  for (const toMS of [4000, 4200]) {
    const kept = analyzeStrokes(swapped(toMS), fps);
    assert.equal(kept.strokeCount, 16, `back at ${toMS}`);
    assert.deepEqual(kept.events.map((e) => e.tMS), [400, 2000, 3600, 5200, 6800, 8400, 10000, 11600], `back at ${toMS}`);
  }

  // The rate comes from the corrected times: peaks 2 s apart, one of them swapped.
  const short = Array.from({ length: 140 }, (_, i) => {
    const t = i / fps;
    const near = point(0.3, 0.45 + 0.08 * Math.sin(Math.PI * (t - 0.02)));
    const swap = t >= 4.16 && t < 4.72;
    return { tMS: Math.round(t * 1000), landmarks: { ...frames[0].landmarks, l_wrist: swap ? hidden : near, r_wrist: swap ? near : hidden } };
  });
  assert.deepEqual(analyzeStrokes(short, fps).events.map((e) => e.tMS), [520, 2520, 4520]);
  assert.ok(Math.abs(analyzeStrokes(short, fps).rateSpm - 60) < 1e-9);

  // The same rhythm with both arms tracked counts each event once.
  const both = frames.map((f) => ({ ...f, landmarks: { ...f.landmarks, r_wrist: f.landmarks.l_wrist } }));
  assert.equal(analyzeStrokes(both, fps).cycleRegime, false);
});

test("one-sided strokes come from the tracked arm, reach back to the start and stop at the end", () => {
  // Near (left) wrist deepest at 1, 3, 5 ... 13 s, untracked before 2 s. The
  // far wrist is seen only from 7.4 to 8.6 s, with a stray peak at 8 s. The
  // clip ends at 13.6 s, before the far arm's stroke at 14 s.
  const fps = 25;
  const point = (x, y) => ({ x, y, visibility: 0.99 });
  const hidden = { x: 0.5, y: 0.5, visibility: 0.1 };
  // Along the body the arm swings a full torso length each way.
  const near = (t, visibility) => ({ x: 0.4 + 0.2 * Math.sin(Math.PI * t), y: 0.45 - 0.08 * Math.cos(Math.PI * t), visibility });
  const clip = (inViewFromS, still = false) =>
    Array.from({ length: 13.6 * fps }, (_, i) => {
      const t = i / fps;
      const landmarks = {
        l_shoulder: point(0.4, 0.4),
        r_shoulder: point(0.41, 0.4),
        l_hip: point(0.6, 0.42),
        r_hip: point(0.61, 0.42),
        l_wrist: t >= 2 ? near(t, 0.99) : still ? hidden : near(t, 0.1),
        r_wrist: t > 7.4 && t < 8.6 ? point(0.3, 0.45 + 0.08 * Math.cos(Math.PI * (t - 8))) : hidden,
      };
      return { tMS: Math.round(t * 1000), landmarks: t < inViewFromS ? null : landmarks };
    });

  const r = analyzeStrokes(clip(0), fps);
  assert.equal(r.cycleRegime, true);
  assert.ok(r.trace.allPeaks.some((p) => p.wrist === "r_wrist"), "the stray peak is really there");
  assert.deepEqual(r.events.map((e) => e.tMS), [3000, 5000, 7000, 9000, 11000, 13000]);
  // 0 to 2 s are carried back; nothing at 8 s beyond the ordinary estimate; no 14 s.
  assert.deepEqual(r.strokeTimesMS, [0, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000, 11000, 12000, 13000]);
  assert.equal(r.strokeCount, 14);
  assert.equal(r.rateSpm, 60);
  assert.equal(r.activeWindow.startMS, 0, "the swim starts with its first stroke");
  assert.ok(r.activeWindow.measuredStartMS > 1000, "tracking is measured only where a wrist was seen");
  assert.equal(analysis.strokeRateSeries(r).points.length, 5, "estimates add no rate points");
  // Without its lead-in strokes the swim starts where tracking does.
  assert.equal(analysis.editStrokes(r, [], [0, 1000, 2000]).activeWindow.startMS, r.activeWindow.measuredStartMS);
  // Doubting the first peak leaves the lead-in: it stands on the whole rhythm.
  const weak = analysis.strokeFlags(r, r, { ...analysis.FLAG_CONFIG, weakProminenceRatio: 100 }).filter((f) => f.kind === "weak");
  assert.deepEqual(weak[0].removeMS, [3000, 4000]);

  // No swimmer in view, no strokes: only what follows 1.5 s is carried back.
  assert.equal(analyzeStrokes(clip(1.5), fps).strokeTimesMS[0], 2000);
  // In view but with the arm still until 2 s: nothing before it moves.
  assert.equal(analyzeStrokes(clip(0, true), fps).strokeTimesMS[0], 2000);
});

test("one-sided: a peak at the edge of a dropout is not a stroke, and far-arm strays do not undo the doubling", () => {
  // Near wrist deepest at 1, 3 ... 13 s. It vanishes from 5.4 to 6.2 s and
  // comes back mid-descent, so 6.2 s looks like a peak. The far arm's strays
  // keep the shared period short enough to let that peak through.
  const fps = 25;
  const point = (x, y) => ({ x, y, visibility: 0.99 });
  const hidden = { x: 0.5, y: 0.5, visibility: 0.1 };
  const clip = (dropout, straysAtS, flat = false) =>
    Array.from({ length: 14 * fps }, (_, i) => {
      const t = i / fps;
      const bump = dropout && t >= 6.2 && t < 6.6 ? 0.35 * (6.6 - t) : 0;
      const stray = straysAtS.find((s) => Math.abs(t - s) < 0.5);
      return {
        tMS: Math.round(t * 1000),
        landmarks: dropout && t > 5.4 && t < 6.2 ? null : {
          l_shoulder: point(0.4, 0.4),
          r_shoulder: point(0.41, 0.4),
          l_hip: point(0.6, 0.42),
          r_hip: point(0.61, 0.42),
          l_wrist: point(0.4 + 0.2 * Math.sin(Math.PI * t), flat ? 0.45 : 0.45 - 0.08 * Math.cos(Math.PI * t) + bump),
          r_wrist: stray === undefined ? hidden : point(0.3, 0.45 + 0.08 * Math.cos(Math.PI * (t - stray))),
        },
      };
    });

  for (const [name, frames] of [["dropout", clip(true, [4, 8, 12])], ["strays", clip(false, [4, 8, 12])]]) {
    const r = analyzeStrokes(frames, fps);
    assert.equal(r.cycleRegime, true, name);
    assert.deepEqual(r.events.map((e) => e.tMS), [1000, 3000, 5000, 7000, 9000, 11000, 13000], name);
    assert.ok(Math.abs(r.rateSpm - 60) < 1e-9, name);
  }

  // Two tracked peaks set the rhythm, wherever the far arm's stray is, if any.
  for (const strays of [[], [2], [4]]) {
    assert.deepEqual(analyzeStrokes(clip(false, strays).slice(5, 120), fps).strokeTimesMS, [1000, 2000, 3000, 4000], `strays ${strays}`);
  }
  // A dropout peak must not hide the doubling on a short clip either.
  assert.deepEqual(analyzeStrokes(clip(true, [4, 8, 12]).slice(50, 215), fps).events.map((e) => e.tMS), [3000, 5000, 7000]);
  // A tracked arm with no rhythm of its own does not borrow the other's.
  const sparse = clip(false, [1, 3, 5, 7, 9, 11, 13], true).map((f) => {
    const off = Math.min(...[1, 7, 13].map((s) => Math.abs(f.tMS / 1000 - s)));
    const y = 0.45 + (off < 0.5 ? 0.08 * Math.cos(Math.PI * off) : 0);
    return { ...f, landmarks: { ...f.landmarks, l_wrist: { ...f.landmarks.l_wrist, y } } };
  });
  assert.equal(analyzeStrokes(sparse, fps).strokeCount, 14);
  // No peak at all from the tracked arm: the other arm's events still count.
  assert.equal(analyzeStrokes(clip(false, [1, 3, 5, 7, 9, 11, 13], true), fps).strokeCount, 14);
});
