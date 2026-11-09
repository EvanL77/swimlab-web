# SwimLab Feature Plan: Stroke Review

2026-11-09

Build these four features in order so a swimmer can see, fix, and trust every stroke behind the count and rate. Each step builds on the one before: ticks show the strokes, editing fixes them, confidence shows where to look, and the filming guide keeps bad footage out in the first place.

## 1. Stroke ticks on the timeline, with tap-to-jump

**What it is:** a strip right under the video that works like a scrub bar, with a small tick at every moment the app counted a stroke (each hand entry).

**What the swimmer does:** clicks a tick and the video jumps to that frame, so they can see the hand entering the water. The tick for the current stroke lights up as the video plays.

**Why first:** the swimmer can check every stroke behind the number. Without it, "14 strokes" is just a number they have to trust. With it, they can watch and agree.

**What changes:** mostly UI. The stroke times already exist (the live counter uses them). This moves them from the technical chart in the bottom panel to a timeline under the video.

## 2. Add / remove strokes, with live recalculation

**What it is:** the swimmer fixes the app's mistakes directly on that timeline.

**What the swimmer does:**

- Sees a tick where no stroke happened (e.g. a head bob counted as a stroke), selects it and presses Delete. The tick disappears.
- Sees a hand entry with no tick (e.g. during a tracking gap): pauses on that frame and presses S or clicks "Add stroke here." A tick appears.
- Made a mistake: presses Undo.

**What updates:** the stroke count and stroke rate at the top recalculate right away, and a small label says "Edited: 1 added, 2 removed". That way the number on screen is always one the swimmer has approved.

**Why:** you chose "show it, let them fix it." This step is what turns "the AI is roughly right" into "this number is correct."

**What changes:** the counter has to accept an edited stroke list as input. Rate is currently computed from the detection pipeline, so you'd decide how rate is recalculated from the edited list (e.g. from the median time between strokes).

## 3. Confidence label and shaded tracking gaps

**What it is:** two ways of showing the swimmer how much to trust the result.

- **Confidence label:** one word next to the stroke count: High, Check, or Low. It comes from checks you already run (pose found in ≥60% of the swim, wrist tracked in ≥80% of those frames, no gap over 1 s, a steady rhythm). Today those show as a technical warning (`index.html:1238`). This boils them down to one label at the top.
- **Shaded gaps:** sections of the timeline where tracking lost the swimmer are greyed out, labelled "Not tracked: strokes may be missing."

**Why:** it shows the swimmer where to look. If the count seems low and there's a grey patch, they know to check there and add any missing strokes (step 2). Ticks in shaky sections could also get a lighter "uncertain" style.

**What changes:** mostly UI over data you already compute.

## 4. Filming guide cards and plain-language failure messages

**What it is:**

- **Before upload (first visit):** 3–4 picture cards replace today's empty "Choose a side-view swim clip" screen (`index.html:275`):
    - Good: side of the deck, standing height, swimmer fills a good part of the frame
    - Bad: from the stands, far away
    - Bad: from the end of the lane
    - Bad: a screen recording of a video

    After the first visit, these collapse to a "Filming tips" link.
- **After a bad result:** messages that tell the swimmer what to change. Instead of "pose detected in 52% of frames," show "The swimmer was too small in the frame. Try filming closer." Each failed check maps to a filming fix.

**Why:** accuracy depends mostly on the footage. Teaching people to film well up front improves results more than any algorithm change.

**What changes:** content and design work (you'd need example photos, ideally from your own deck footage), plus a short table mapping each failed check to its fix.
