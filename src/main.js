const { app, BrowserWindow, dialog, ipcMain, shell } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { spawn } = require("node:child_process");

let mainWindow;
let activeProcess = null;
let cancelRequested = false;

const videoExtensions = new Set([".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v"]);
const imageExtensions = new Set([".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff"]);
const mediaExtensions = new Set([...videoExtensions, ...imageExtensions]);
const watermarkExtensions = new Set([".png", ".jpg", ".jpeg", ".webp"]);

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1220,
    height: 780,
    minWidth: 980,
    minHeight: 660,
    backgroundColor: "#101316",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, "index.html"));
}

app.whenReady().then(createWindow);

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

ipcMain.handle("select-media", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Pilih gambar atau video",
    properties: ["openFile", "multiSelections"],
    filters: [
      { name: "Media", extensions: [...mediaExtensions].map((ext) => ext.slice(1)) },
      { name: "Video", extensions: [...videoExtensions].map((ext) => ext.slice(1)) },
      { name: "Gambar", extensions: [...imageExtensions].map((ext) => ext.slice(1)) }
    ]
  });

  if (result.canceled) return [];
  return result.filePaths.map(fileToItem);
});

ipcMain.handle("select-folder-media", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Pilih folder gambar/video",
    properties: ["openDirectory"]
  });

  if (result.canceled) return [];
  return readMediaFolder(result.filePaths[0]).map(fileToItem);
});

ipcMain.handle("select-watermark", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Pilih gambar watermark",
    properties: ["openFile"],
    filters: [{ name: "Watermark image", extensions: [...watermarkExtensions].map((ext) => ext.slice(1)) }]
  });

  if (result.canceled) return null;
  return result.filePaths[0];
});

ipcMain.handle("select-output-folder", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Pilih folder output",
    properties: ["openDirectory", "createDirectory"]
  });

  if (result.canceled) return null;
  return result.filePaths[0];
});

ipcMain.handle("open-path", async (_event, targetPath) => {
  if (targetPath) await shell.openPath(targetPath);
});

ipcMain.handle("cancel-batch", () => {
  cancelRequested = true;
  if (activeProcess) activeProcess.kill("SIGTERM");
});

ipcMain.handle("run-batch", async (event, payload) => {
  cancelRequested = false;
  const items = payload.items || [];
  const settings = payload.settings || {};

  validatePayload(items, settings);
  fs.mkdirSync(settings.outputFolder, { recursive: true });

  const results = [];
  for (let index = 0; index < items.length; index += 1) {
    if (cancelRequested) break;

    const item = items[index];
    const outputPath = uniqueOutputPath(settings.outputFolder, item.path, settings.suffix || "_wm");
    event.sender.send("batch-event", { type: "start", index, outputPath });

    try {
      await runFfmpeg(item, outputPath, settings, (progress) => {
        event.sender.send("batch-event", { type: "progress", index, progress });
      });
      results.push({ input: item.path, output: outputPath, ok: true });
      event.sender.send("batch-event", { type: "done", index, outputPath });
    } catch (error) {
      if (cancelRequested) {
        event.sender.send("batch-event", { type: "cancelled", index });
        break;
      }
      results.push({ input: item.path, output: outputPath, ok: false, error: error.message });
      event.sender.send("batch-event", { type: "error", index, error: error.message });
    }
  }

  activeProcess = null;
  return { cancelled: cancelRequested, results };
});

function readMediaFolder(folder) {
  return fs
    .readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isFile() && mediaExtensions.has(path.extname(entry.name).toLowerCase()))
    .map((entry) => path.join(folder, entry.name));
}

function validatePayload(items, settings) {
  if (!items.length) throw new Error("Belum ada file di antrean.");
  if (!settings.outputFolder) throw new Error("Pilih folder output dulu.");
  if (settings.mode === "image" && !settings.watermarkPath) {
    throw new Error("Pilih gambar watermark dulu.");
  }
  if (settings.mode === "text" && !settings.text?.trim()) {
    throw new Error("Isi teks watermark dulu.");
  }
}

function fileToItem(filePath) {
  const stat = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  return {
    path: filePath,
    name: path.basename(filePath),
    size: stat.size,
    ext,
    mediaType: videoExtensions.has(ext) ? "video" : "image"
  };
}

function uniqueOutputPath(outputFolder, inputPath, suffix) {
  const parsed = path.parse(inputPath);
  const inputExt = parsed.ext.toLowerCase();
  const ext = videoExtensions.has(inputExt) ? ".mp4" : normalizedImageExt(inputExt);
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

function runFfmpeg(item, outputPath, settings, onProgress) {
  return new Promise((resolve, reject) => {
    const args = buildArgs(item, outputPath, settings);
    const ffmpeg = spawn(resolveFfmpegPath(), args, { windowsHide: true });
    activeProcess = ffmpeg;

    let stderr = "";
    ffmpeg.stderr.on("data", (data) => {
      const text = data.toString();
      stderr += text;
      const match = text.match(/time=(\d{2}):(\d{2}):(\d{2}\.\d{2})/);
      if (match) onProgress(timeToSeconds(match));
    });

    ffmpeg.on("error", reject);
    ffmpeg.on("close", (code) => {
      activeProcess = null;
      if (code === 0) resolve();
      else reject(new Error(compactFfmpegError(stderr) || `FFmpeg keluar dengan kode ${code}.`));
    });
  });
}

function buildArgs(item, outputPath, settings) {
  const args = ["-y", "-hide_banner", "-i", item.path];
  if (settings.mode === "image") args.push("-i", settings.watermarkPath);

  args.push("-filter_complex", buildFilter(settings));
  args.push("-map", "[v]");

  if (item.mediaType === "video") {
    args.push("-map", "0:a?");
    args.push("-c:v", "libx264", "-preset", settings.preset || "veryfast", "-crf", String(settings.quality || 22));
    args.push("-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart");
  } else {
    args.push("-frames:v", "1");
    if (outputPath.toLowerCase().endsWith(".jpg")) args.push("-q:v", String(settings.imageQuality || 2));
    if (outputPath.toLowerCase().endsWith(".webp")) args.push("-quality", String(settings.webpQuality || 88));
  }

  args.push(outputPath);
  return args;
}

function resolveFfmpegPath() {
  const bundledPath = app.isPackaged
    ? path.join(process.resourcesPath, "bin", "ffmpeg.exe")
    : path.join(app.getAppPath(), "bin", "ffmpeg.exe");

  return fs.existsSync(bundledPath) ? bundledPath : "ffmpeg";
}

function buildFilter(settings) {
  const opacity = clamp(Number(settings.opacity) / 100, 0.05, 1).toFixed(2);
  const margin = Math.max(0, Number(settings.margin) || 0);
  const position = settings.position || "bottom-right";

  if (settings.mode === "image") {
    const scale = clamp(Number(settings.scale) / 100, 0.04, 0.8).toFixed(3);
    const overlay = overlayExpression(position, margin);
    return `[1:v][0:v]scale2ref=w=main_w*${scale}:h=-1[wm][base];[wm]format=rgba,colorchannelmixer=aa=${opacity}[wm2];[base][wm2]overlay=${overlay}[v]`;
  }

  const fontSize = clamp(Number(settings.fontSize) || 5, 1, 20).toFixed(1);
  const fontFile = "C\\:/Windows/Fonts/arial.ttf";
  const text = escapeDrawText(settings.text || "");
  const pos = drawTextPosition(position, margin);
  return `[0:v]drawtext=fontfile='${fontFile}':text='${text}':fontcolor=white@${opacity}:fontsize=h*${fontSize}/100:box=1:boxcolor=black@0.35:boxborderw=12:x=${pos.x}:y=${pos.y}[v]`;
}

function overlayExpression(position, margin) {
  const map = {
    "top-left": `${margin}:${margin}`,
    "top-right": `W-w-${margin}:${margin}`,
    center: `(W-w)/2:(H-h)/2`,
    "bottom-left": `${margin}:H-h-${margin}`,
    "bottom-right": `W-w-${margin}:H-h-${margin}`
  };
  return map[position] || map["bottom-right"];
}

function drawTextPosition(position, margin) {
  const map = {
    "top-left": { x: String(margin), y: String(margin) },
    "top-right": { x: `w-text_w-${margin}`, y: String(margin) },
    center: { x: `(w-text_w)/2`, y: `(h-text_h)/2` },
    "bottom-left": { x: String(margin), y: `h-text_h-${margin}` },
    "bottom-right": { x: `w-text_w-${margin}`, y: `h-text_h-${margin}` }
  };
  return map[position] || map["bottom-right"];
}

function escapeDrawText(value) {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/:/g, "\\:")
    .replace(/'/g, "\\'")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]");
}

function timeToSeconds(match) {
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

function compactFfmpegError(stderr) {
  return stderr
    .split(/\r?\n/)
    .filter(Boolean)
    .slice(-5)
    .join(" ");
}

function clamp(value, min, max) {
  if (Number.isNaN(value)) return min;
  return Math.min(max, Math.max(min, value));
}
