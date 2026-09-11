# SwimLab AI Web

A small browser app for running MediaPipe pose tracking on a swim video,
reviewing the skeleton overlay, checking tracking quality, and exporting the
landmarks as JSON.

## Run locally

```bash
python3 -m http.server 8123
```

Open `http://localhost:8123`, choose a video, and select **Run Tracking**.

The MediaPipe library and pose model load from their public CDNs, so an internet
connection is required when the page starts.

