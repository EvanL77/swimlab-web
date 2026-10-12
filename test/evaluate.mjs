// Scores the counter against hand counts on real clips.
//
//   node test/evaluate.mjs
//
// Replays the landmarks the browser app extracted from each clip in
// test/clips/ (see labels.json) through the counter in index.html. This is a
// report, not a pass/fail test: the fixture tests pin the algorithm, this
// measures it.
import { readFileSync } from "node:fs";
import analysis from "./load-analysis.mjs";

const { analyzeStrokes } = analysis;

const dir = new URL("clips/", import.meta.url);
const { clips } = JSON.parse(readFileSync(new URL("labels.json", dir)));

const rows = [];
for (const [name, label] of Object.entries(clips)) {
  const d = JSON.parse(readFileSync(new URL(`${name}.json`, dir)));
  const r = analyzeStrokes(d.frames.map((f) => ({ tMS: f.t_ms, landmarks: f.landmarks })), d.fps);
  const [lo, hi] = [label.manual].flat().reduce(([a, b], v) => [Math.min(a, v), Math.max(b, v)], [Infinity, -Infinity]);
  const delta = r.strokeCount < lo ? r.strokeCount - lo : r.strokeCount > hi ? r.strokeCount - hi : 0;
  const t = r.tracking;
  rows.push({
    clip: name,
    manual: [label.manual].flat().join("/") + (label.approximate ? "~" : ""),
    app: r.strokeCount,
    delta: delta > 0 ? `+${delta}` : `${delta}`,
    warned: !t.ok || !r.periodic || r.events.length < 3 ? "yes" : "",
    regime: r.cycleRegime ? "cycle x2" : "stroke",
    pose: `${t.posePct.toFixed(0)}%`,
    wrist: `${t.bestWristPct.toFixed(0)}%`,
    gap: `${t.bestWristGapS.toFixed(2)}s`,
    rhythm: r.periodicityStrength.toFixed(2),
    absDelta: Math.abs(delta),
  });
}

console.table(rows.map(({ absDelta, ...row }) => row));
const within = (list) => `${list.filter((r) => r.absDelta <= 1).length}/${list.length}`;
const quiet = rows.filter((r) => !r.warned);
console.log(`within ±1 of the hand count: ${within(rows)} overall, ${within(quiet)} where the app shows no warning`);
