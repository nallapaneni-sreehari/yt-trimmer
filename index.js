const { spawn } = require("child_process");
const fs = require("fs");
const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const downloadsDir = path.resolve(__dirname, "downloads");

if (!fs.existsSync(downloadsDir)) {
  fs.mkdirSync(downloadsDir, { recursive: true });
}


function downloadTrimmed(url, start, end, tempPath) {
  return new Promise((resolve, reject) => {
    const args = [
      "-f",
      // Prefer H.264 (avc1) video to avoid AV1/VP9 when available.
      "bv*[vcodec^=avc1]+ba/b[ext=mp4]",
      "--force-overwrites",
      "--download-sections",
      `*${start}-${end}`,
      "--merge-output-format",
      "mp4",
      "-o",
      tempPath,
      url,
    ];

    console.log("Running:", ["yt-dlp", ...args].join(" "));

    const child = spawn("yt-dlp", args, { shell: false });

    child.stdout.on("data", (data) => process.stdout.write(data));
    child.stderr.on("data", (data) => process.stderr.write(data));

    child.on("error", (err) => reject(err));
    child.on("close", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`yt-dlp exited with code ${code}`));
      }
    });
  });
}


function transcodeToH264(inputPath, outputPath) {
  return new Promise((resolve, reject) => {
    const args = [
      "-y",
      "-i",
      inputPath,
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "23",
      "-c:a",
      "aac",
      "-b:a",
      "160k",
      "-movflags",
      "+faststart",
      outputPath,
    ];

    console.log("Running:", ["ffmpeg", ...args].join(" "));

    const child = spawn("ffmpeg", args, { shell: false });

    child.stdout.on("data", (data) => process.stdout.write(data));
    child.stderr.on("data", (data) => process.stderr.write(data));

    child.on("error", (err) => reject(err));
    child.on("close", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`ffmpeg exited with code ${code}`));
      }
    });
  });
}

function sanitizeFilename(name) {
  const base = path.basename(name || `clip-${Date.now()}.mp4`);
  return base.toLowerCase().endsWith(".mp4") ? base : `${base}.mp4`;
}

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, "public")));
app.use("/downloads", express.static(downloadsDir));

app.post("/api/trim", async (req, res) => {
  const { url, start, end, filename } = req.body || {};

  if (!url || !start || !end) {
    return res.status(400).json({ ok: false, error: "url, start, end are required" });
  }

  const safeName = sanitizeFilename(filename);
  const outPath = path.join(downloadsDir, safeName);
  const tempPath = path.join(downloadsDir, `raw-${Date.now()}-${safeName}`);

  try {
    await downloadTrimmed(url.trim(), start.trim(), end.trim(), tempPath);
    await transcodeToH264(tempPath, outPath);
    fs.rmSync(tempPath, { force: true });
    return res.json({
      ok: true,
      file: `/downloads/${encodeURIComponent(safeName)}`,
      download: `/api/download?file=${encodeURIComponent(safeName)}`,
      name: safeName,
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ ok: false, error: err.message });
  } finally {
    if (fs.existsSync(tempPath)) {
      fs.rmSync(tempPath, { force: true });
    }
  }
});

app.get("/api/download", (req, res) => {
  const file = req.query.file;
  if (!file) return res.status(400).send("file is required");

  const candidate = path.resolve(downloadsDir, file);
  if (!candidate.startsWith(downloadsDir)) {
    return res.status(400).send("invalid path");
  }

  if (!fs.existsSync(candidate)) {
    return res.status(404).send("file not found");
  }

  return res.download(candidate, file);
});

app.listen(PORT, () => {
  console.log(`🚀 UI available at http://localhost:${PORT}`);
});
