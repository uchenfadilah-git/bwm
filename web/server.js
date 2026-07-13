const express = require("express");
const multer = require("multer");
const archiver = require("archiver");
const path = require("node:path");
const fs = require("node:fs");
const { spawn, spawnSync } = require("node:child_process");

const app = express();
const port = process.env.PORT || 4173;
const root = path.resolve(__dirname, "..");
const uploadRoot = path.join(root, "web-output", "uploads");
const outputRoot = path.join(root, "web-output", "runs");
const removerRepo = path.resolve(root, "..", "WatermarkRemover-AI");
const removerScript = path.join(removerRepo, "remwm.py");
const removerPython = path.join(removerRepo, "python", "python.exe");
const jobs = new Map();

const videoExtensions = new Set([".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v"]);
const imageExtensions = new Set([".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff"]);

fs.mkdirSync(uploadRoot, { recursive: true });
fs.mkdirSync(outputRoot, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadRoot),
  filename: (_req, file, cb) => {
    const safe = file.originalname.replace(/[^\w.\-() ]+/g, "_");
    cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}-${safe}`);
  }
});

const upload = multer({ storage });

app.use(express.static(path.join(__dirname, "public")));
app.use("/outputs", express.static(outputRoot));
app.use(express.json());

app.post(
  "/api/process",
  upload.fields([
    { name: "media", maxCount: 200 },
    { name: "watermark", maxCount: 1 }
  ]),
  async (req, res) => {
    const media = req.files?.media || [];
    const watermark = req.files?.watermark?.[0] || null;
    const settings = normalizeSettings(req.body, watermark);

    if (!media.length) return res.status(400).json({ error: "Pilih minimal satu file." });
    if (settings.mode === "image" && !watermark) {
      return res.status(400).json({ error: "Pilih gambar watermark dulu." });
    }
    if (settings.mode === "text" && !settings.text.trim()) {
      return res.status(400).json({ error: "Isi teks watermark dulu." });
    }

    const runId = new Date().toISOString().replace(/[:.]/g, "-");
    const runDir = path.join(outputRoot, runId);
    fs.mkdirSync(runDir, { recursive: true });

    const job = createJob(runId, runDir, media.length);
    res.json({ jobId: job.id, runId });
    processJob(job, media, settings);
  }
);

app.get("/api/remove/status", (_req, res) => {
  const repoExists = fs.existsSync(removerScript);
  const portablePythonExists = fs.existsSync(removerPython);
  const missingDependencies = repoExists && portablePythonExists ? getMissingRemoverDependencies() : [];
  res.json({
    repoExists,
    portablePythonExists,
    missingDependencies,
    ready: repoExists && portablePythonExists && missingDependencies.length === 0,
    repoPath: removerRepo,
    pythonPath: portablePythonExists ? removerPython : "python",
    setupCommand: `cd /d "${removerRepo}" && powershell -ExecutionPolicy Bypass -File setup.ps1`
  });
});

app.post(
  "/api/remove/process",
  upload.fields([{ name: "removeMedia", maxCount: 50 }]),
  async (req, res) => {
    const media = req.files?.removeMedia || [];
    if (!media.length) return res.status(400).json({ error: "Pilih minimal satu file." });
    if (!fs.existsSync(removerScript)) return res.status(400).json({ error: `Repo AI tidak ditemukan: ${removerRepo}` });

    const runId = `remove-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    const runDir = path.join(outputRoot, runId);
    fs.mkdirSync(runDir, { recursive: true });

    const job = createJob(runId, runDir, media.length);
    res.json({ jobId: job.id, runId });
    processRemoveJob(job, media, normalizeRemoveSettings(req.body));
  }
);

app.get("/api/jobs/:jobId/events", (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) return res.status(404).end();

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  job.clients.add(res);
  for (const event of job.history) writeSse(res, event.type, event.data);
  if (job.status === "done" || job.status === "error") {
    job.clients.delete(res);
    res.end();
    return;
  }

  req.on("close", () => {
    job.clients.delete(res);
  });
});

app.post("/api/cleanup", (_req, res) => {
  cleanupDirectory(uploadRoot);
  cleanupDirectory(outputRoot);
  res.json({ ok: true });
});

app.get("/api/download-zip/:runId", (req, res) => {
  const runId = req.params.runId;
  const runDir = path.join(outputRoot, runId);
  if (!fs.existsSync(runDir)) return res.status(404).send("Output tidak ditemukan.");

  res.attachment(`bulk-watermark-${runId}.zip`);
  const archive = archiver("zip", { zlib: { level: 9 } });
  archive.on("error", (error) => res.status(500).send(error.message));
  archive.pipe(res);
  archive.directory(runDir, false);
  archive.finalize();
});

app.listen(port, () => {
  console.log(`Bulk Watermark Studio web jalan di http://localhost:${port}`);
  console.log(`Output tersimpan di ${outputRoot}`);
});

async function processJob(job, media, settings) {
  const results = [];
  sendJobEvent(job, "job-start", { total: media.length, outputFolder: job.runDir });

  for (let index = 0; index < media.length; index += 1) {
    const file = media[index];
    const item = fileToItem(file.path, file.originalname);
    sendJobEvent(job, "file-start", { index, name: file.originalname, mediaType: item.mediaType });

    if (!item.mediaType) {
      const result = { name: file.originalname, ok: false, error: "Format tidak didukung." };
      results.push(result);
      sendJobEvent(job, "file-error", { index, ...result });
      continue;
    }

    const outputPath = uniqueOutputPath(job.runDir, file.originalname, settings.suffix, item.mediaType);
    try {
      await runFfmpeg(item, outputPath, settings, (progress) => {
        sendJobEvent(job, "file-progress", { index, progress });
      });
      const outputName = path.basename(outputPath);
      const result = {
        name: file.originalname,
        ok: true,
        mediaType: item.mediaType,
        outputName,
        downloadUrl: `/outputs/${job.id}/${encodeURIComponent(outputName)}`
      };
      results.push(result);
      sendJobEvent(job, "file-done", { index, ...result });
    } catch (error) {
      const result = { name: file.originalname, ok: false, error: error.message };
      results.push(result);
      sendJobEvent(job, "file-error", { index, ...result });
    }
  }

  job.status = "done";
  job.publicResult = {
    runId: job.id,
    outputFolder: job.runDir,
    zipUrl: `/api/download-zip/${job.id}`,
    results
  };
  sendJobEvent(job, "complete", job.publicResult);
  closeJobClients(job);
}

async function processRemoveJob(job, media, settings) {
  const results = [];
  sendJobEvent(job, "job-start", { total: media.length, outputFolder: job.runDir });

  for (let index = 0; index < media.length; index += 1) {
    const file = media[index];
    const item = fileToItem(file.path, file.originalname);
    sendJobEvent(job, "file-start", { index, name: file.originalname, mediaType: item.mediaType });

    if (!item.mediaType) {
      const result = { name: file.originalname, ok: false, error: "Format tidak didukung." };
      results.push(result);
      sendJobEvent(job, "file-error", { index, ...result });
      continue;
    }

    try {
      const outputPath = await runWatermarkRemover(file.path, job.runDir, settings, (progress) => {
        sendJobEvent(job, "file-progress", { index, progress });
      });
      const outputName = path.basename(outputPath);
      const result = {
        name: file.originalname,
        ok: true,
        mediaType: item.mediaType,
        outputName,
        downloadUrl: `/outputs/${job.id}/${encodeURIComponent(outputName)}`
      };
      results.push(result);
      sendJobEvent(job, "file-done", { index, ...result });
    } catch (error) {
      const result = { name: file.originalname, ok: false, error: error.message };
      results.push(result);
      sendJobEvent(job, "file-error", { index, ...result });
    }
  }

  job.status = "done";
  job.publicResult = {
    runId: job.id,
    outputFolder: job.runDir,
    zipUrl: `/api/download-zip/${job.id}`,
    results
  };
  sendJobEvent(job, "complete", job.publicResult);
  closeJobClients(job);
}

function normalizeRemoveSettings(body) {
  return {
    detectionPrompt: body.detectionPrompt || "logo watermark",
    detectionSkip: Math.max(1, Math.min(10, Number(body.detectionSkip || 3))),
    maxBboxPercent: Math.max(1, Math.min(80, Number(body.maxBboxPercent || 45))),
    fadeIn: Math.max(0, Number(body.fadeIn || 0)),
    fadeOut: Math.max(0, Number(body.fadeOut || 0)),
    transparent: body.transparent === "true"
  };
}

function runWatermarkRemover(inputPath, outputDir, settings, onProgress = () => {}) {
  return new Promise((resolve, reject) => {
    const before = snapshotFiles(outputDir);
    const args = [
      removerScript,
      inputPath,
      outputDir,
      "--overwrite",
      `--detection-prompt=${settings.detectionPrompt}`,
      `--detection-skip=${settings.detectionSkip}`,
      `--max-bbox-percent=${settings.maxBboxPercent}`,
      `--fade-in=${settings.fadeIn}`,
      `--fade-out=${settings.fadeOut}`
    ];
    if (settings.transparent) args.push("--transparent");

    const child = spawn(resolveRemoverPython(), args, {
      cwd: removerRepo,
      windowsHide: true,
      env: { ...process.env, PATH: `${path.dirname(resolveFfmpegPath())};${process.env.PATH || ""}` }
    });
    let output = "";
    let lastOutputPath = "";

    child.stdout.on("data", (data) => {
      const text = data.toString();
      output += text;
      const progress = parseOverallProgress(text);
      if (progress !== null) onProgress(progress);
      const parsedOutput = parseRemoverOutputPath(text);
      if (parsedOutput) lastOutputPath = parsedOutput;
    });

    child.stderr.on("data", (data) => {
      const text = data.toString();
      output += text;
      const progress = parseOverallProgress(text);
      if (progress !== null) onProgress(progress);
    });

    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(compactFfmpegError(output) || `WatermarkRemover-AI keluar dengan kode ${code}.`));
        return;
      }

      const outputPath = findRemoverOutput(outputDir, before, lastOutputPath);
      if (!outputPath) {
        reject(new Error("Proses selesai, tapi file output tidak ditemukan."));
        return;
      }

      onProgress(100);
      resolve(outputPath);
    });
  });
}

function snapshotFiles(dir) {
  return new Set(fs.existsSync(dir) ? fs.readdirSync(dir) : []);
}

function findRemoverOutput(outputDir, before, parsedPath) {
  if (parsedPath && fs.existsSync(parsedPath)) return parsedPath;
  const after = fs.readdirSync(outputDir)
    .filter((name) => !before.has(name))
    .map((name) => path.join(outputDir, name))
    .filter((filePath) => fs.statSync(filePath).isFile())
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return after[0] || "";
}

function parseOverallProgress(text) {
  const matches = [...text.matchAll(/overall_progress:([0-9.]+)%?/g)];
  if (!matches.length) return null;
  return Math.max(0, Math.min(100, Number(matches[matches.length - 1][1])));
}

function parseRemoverOutputPath(text) {
  const matches = [...text.matchAll(/output_path:([^,\r\n]+)/g)];
  return matches.length ? matches[matches.length - 1][1].trim() : "";
}

function resolveRemoverPython() {
  return fs.existsSync(removerPython) ? removerPython : "python";
}

function getMissingRemoverDependencies() {
  const code = "from importlib.util import find_spec; mods=['torch','torchvision','transformers','diffusers','cv2','PIL','iopaint','loguru','click','tqdm','psutil','yaml','pydantic','typer','einops','omegaconf','easydict','yacs']; print(','.join([m for m in mods if find_spec(m) is None]))";
  const result = spawnSync(resolveRemoverPython(), ["-c", code], {
    cwd: removerRepo,
    encoding: "utf8",
    timeout: 15000,
    windowsHide: true
  });

  if (result.error || result.status !== 0) return ["dependency-check-failed"];
  return result.stdout.trim() ? result.stdout.trim().split(",") : [];
}

function createJob(id, runDir, total) {
  const job = {
    id,
    runDir,
    total,
    status: "running",
    history: [],
    clients: new Set(),
    publicResult: null
  };
  jobs.set(id, job);
  return job;
}

function sendJobEvent(job, type, data) {
  const event = { type, data };
  job.history.push(event);
  for (const client of job.clients) writeSse(client, type, data);
}

function writeSse(res, type, data) {
  res.write(`event: ${type}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function closeJobClients(job) {
  for (const client of job.clients) client.end();
  job.clients.clear();
}

function cleanupDirectory(dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const entry of fs.readdirSync(dir)) {
    fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
  }
}

function normalizeSettings(body, watermark) {
  return {
    mode: body.mode === "text" ? "text" : "image",
    watermarkPath: watermark?.path || "",
    text: body.text || "",
    position: body.position || "bottom-right",
    scale: Number(body.scale || 18),
    opacity: Number(body.opacity || 80),
    margin: Number(body.margin || 32),
    xPercent: Number(body.xPercent || 100),
    yPercent: Number(body.yPercent || 100),
    suffix: body.suffix?.trim() || "_wm",
    quality: Number(body.quality || 22),
    preset: body.preset || "veryfast",
    fontSize: Number(body.fontSize || 5)
  };
}

function fileToItem(filePath, originalName) {
  const ext = path.extname(originalName).toLowerCase();
  return {
    path: filePath,
    name: originalName,
    ext,
    mediaType: videoExtensions.has(ext) ? "video" : imageExtensions.has(ext) ? "image" : ""
  };
}

function uniqueOutputPath(outputFolder, originalName, suffix, mediaType) {
  const parsed = path.parse(originalName);
  const ext = mediaType === "video" ? ".mp4" : normalizedImageExt(parsed.ext.toLowerCase());
  let candidate = path.join(outputFolder, `${parsed.name}${suffix}${ext}`);
  let counter = 2;

  while (fs.existsSync(candidate)) {
    candidate = path.join(outputFolder, `${parsed.name}${suffix}_${counter}${ext}`);
    counter += 1;
  }

  return candidate;
}

function normalizedImageExt(ext) {
  if (ext === ".jpg" || ext === ".jpeg") return ".jpg";
  if (ext === ".webp") return ".webp";
  return ".png";
}

function runFfmpeg(item, outputPath, settings, onProgress = () => {}) {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn(resolveFfmpegPath(), buildArgs(item, outputPath, settings), { windowsHide: true });
    let stderr = "";
    let duration = 0;

    if (item.mediaType === "image") onProgress(35);

    ffmpeg.stderr.on("data", (data) => {
      const text = data.toString();
      stderr += text;
      duration = duration || parseDuration(text);
      const current = parseProgressTime(text);
      if (duration && current) onProgress(Math.min(98, Math.round((current / duration) * 100)));
    });
    ffmpeg.on("error", reject);
    ffmpeg.on("close", (code) => {
      if (code === 0) {
        onProgress(100);
        resolve();
      }
      else reject(new Error(compactFfmpegError(stderr) || `FFmpeg keluar dengan kode ${code}.`));
    });
  });
}

function buildArgs(item, outputPath, settings) {
  const args = ["-y", "-hide_banner", "-i", item.path];
  if (settings.mode === "image") args.push("-i", settings.watermarkPath);

  args.push("-filter_complex", buildFilter(settings), "-map", "[v]");

  if (item.mediaType === "video") {
    args.push("-map", "0:a?", "-c:v", "libx264", "-preset", settings.preset, "-crf", String(settings.quality));
    args.push("-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart");
  } else {
    args.push("-frames:v", "1");
    if (outputPath.toLowerCase().endsWith(".jpg")) args.push("-q:v", "2");
    if (outputPath.toLowerCase().endsWith(".webp")) args.push("-quality", "88");
  }

  args.push(outputPath);
  return args;
}

function buildFilter(settings) {
  const opacity = clamp(Number(settings.opacity) / 100, 0.05, 1).toFixed(2);
  const margin = Math.max(0, Number(settings.margin) || 0);

  if (settings.mode === "image") {
    const scale = clamp(Number(settings.scale) / 100, 0.04, 0.8).toFixed(3);
    return `[1:v][0:v]scale2ref=w=main_w*${scale}:h=-1[wm][base];[wm]format=rgba,colorchannelmixer=aa=${opacity}[wm2];[base][wm2]overlay=${overlayExpression(settings)}[v]`;
  }

  const fontSize = clamp(Number(settings.fontSize) || 5, 1, 20).toFixed(1);
  const text = escapeDrawText(settings.text || "");
  const pos = drawTextPosition(settings);
  return `[0:v]drawtext=fontfile='C\\:/Windows/Fonts/arial.ttf':text='${text}':fontcolor=white@${opacity}:fontsize=h*${fontSize}/100:box=1:boxcolor=black@0.35:boxborderw=12:x=${pos.x}:y=${pos.y}[v]`;
}

function overlayExpression(settings) {
  const margin = Math.max(0, Number(settings.margin) || 0);
  if (settings.position === "custom") {
    const x = (clamp(Number(settings.xPercent), 0, 100) / 100).toFixed(5);
    const y = (clamp(Number(settings.yPercent), 0, 100) / 100).toFixed(5);
    return `(W-w)*${x}:(H-h)*${y}`;
  }

  const map = {
    "top-left": `${margin}:${margin}`,
    "top-right": `W-w-${margin}:${margin}`,
    center: `(W-w)/2:(H-h)/2`,
    "bottom-left": `${margin}:H-h-${margin}`,
    "bottom-right": `W-w-${margin}:H-h-${margin}`
  };
  return map[settings.position] || map["bottom-right"];
}

function drawTextPosition(settings) {
  const margin = Math.max(0, Number(settings.margin) || 0);
  if (settings.position === "custom") {
    const x = (clamp(Number(settings.xPercent), 0, 100) / 100).toFixed(5);
    const y = (clamp(Number(settings.yPercent), 0, 100) / 100).toFixed(5);
    return { x: `(w-text_w)*${x}`, y: `(h-text_h)*${y}` };
  }

  const map = {
    "top-left": { x: String(margin), y: String(margin) },
    "top-right": { x: `w-text_w-${margin}`, y: String(margin) },
    center: { x: `(w-text_w)/2`, y: `(h-text_h)/2` },
    "bottom-left": { x: String(margin), y: `h-text_h-${margin}` },
    "bottom-right": { x: `w-text_w-${margin}`, y: `h-text_h-${margin}` }
  };
  return map[settings.position] || map["bottom-right"];
}

function escapeDrawText(value) {
  return value.replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'").replace(/\[/g, "\\[").replace(/\]/g, "\\]");
}

function compactFfmpegError(stderr) {
  return stderr.split(/\r?\n/).filter(Boolean).slice(-5).join(" ");
}

function parseDuration(text) {
  const match = text.match(/Duration:\s*(\d{2}):(\d{2}):(\d{2}\.\d{2})/);
  return match ? timePartsToSeconds(match) : 0;
}

function parseProgressTime(text) {
  const match = text.match(/time=(\d{2}):(\d{2}):(\d{2}\.\d{2})/);
  return match ? timePartsToSeconds(match) : 0;
}

function timePartsToSeconds(match) {
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

function clamp(value, min, max) {
  if (Number.isNaN(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function resolveFfmpegPath() {
  const bundled = path.join(root, "bin", "ffmpeg.exe");
  return fs.existsSync(bundled) ? bundled : "ffmpeg";
}
