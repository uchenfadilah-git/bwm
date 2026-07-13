const state = {
  items: [],
  mode: "image",
  position: "bottom-right",
  watermarkPath: "",
  outputFolder: "",
  running: false,
  startTimes: new Map()
};

const els = {
  pickMedia: document.querySelector("#pickMedia"),
  pickFolder: document.querySelector("#pickFolder"),
  clearQueue: document.querySelector("#clearQueue"),
  queueMeta: document.querySelector("#queueMeta"),
  queueList: document.querySelector("#queueList"),
  modeImage: document.querySelector("#modeImage"),
  modeText: document.querySelector("#modeText"),
  imageControls: document.querySelector("#imageControls"),
  textControls: document.querySelector("#textControls"),
  pickWatermark: document.querySelector("#pickWatermark"),
  watermarkPath: document.querySelector("#watermarkPath"),
  pickOutput: document.querySelector("#pickOutput"),
  outputPath: document.querySelector("#outputPath"),
  runBatch: document.querySelector("#runBatch"),
  cancelBatch: document.querySelector("#cancelBatch"),
  openOutput: document.querySelector("#openOutput"),
  statusLine: document.querySelector("#statusLine"),
  scale: document.querySelector("#scale"),
  scaleValue: document.querySelector("#scaleValue"),
  fontSize: document.querySelector("#fontSize"),
  fontSizeValue: document.querySelector("#fontSizeValue"),
  opacity: document.querySelector("#opacity"),
  opacityValue: document.querySelector("#opacityValue"),
  margin: document.querySelector("#margin"),
  suffix: document.querySelector("#suffix"),
  quality: document.querySelector("#quality"),
  qualityValue: document.querySelector("#qualityValue"),
  preset: document.querySelector("#preset"),
  watermarkText: document.querySelector("#watermarkText")
};

els.pickMedia.addEventListener("click", async () => {
  addItems(await window.watermarkApi.selectMedia());
});

els.pickFolder.addEventListener("click", async () => {
  addItems(await window.watermarkApi.selectFolderMedia());
});

els.clearQueue.addEventListener("click", () => {
  if (state.running) return;
  state.items = [];
  renderQueue();
});

els.modeImage.addEventListener("click", () => setMode("image"));
els.modeText.addEventListener("click", () => setMode("text"));

els.pickWatermark.addEventListener("click", async () => {
  const selected = await window.watermarkApi.selectWatermark();
  if (!selected) return;
  state.watermarkPath = selected;
  els.watermarkPath.textContent = selected;
});

els.pickOutput.addEventListener("click", async () => {
  const selected = await window.watermarkApi.selectOutputFolder();
  if (!selected) return;
  state.outputFolder = selected;
  els.outputPath.textContent = selected;
  els.openOutput.disabled = false;
});

els.openOutput.addEventListener("click", () => {
  if (state.outputFolder) window.watermarkApi.openPath(state.outputFolder);
});

els.runBatch.addEventListener("click", runBatch);
els.cancelBatch.addEventListener("click", () => window.watermarkApi.cancelBatch());

document.querySelectorAll("[data-position]").forEach((button) => {
  button.addEventListener("click", () => {
    state.position = button.dataset.position;
    document.querySelectorAll("[data-position]").forEach((item) => item.classList.remove("active"));
    button.classList.add("active");
  });
});

[
  [els.scale, els.scaleValue, "%"],
  [els.fontSize, els.fontSizeValue, "%"],
  [els.opacity, els.opacityValue, "%"],
  [els.quality, els.qualityValue, ""]
].forEach(([input, output, suffix]) => {
  input.addEventListener("input", () => {
    output.textContent = `${input.value}${suffix}`;
  });
});

window.watermarkApi.onBatchEvent((event) => {
  const item = state.items[event.index];
  if (!item) return;

  if (event.type === "start") {
    state.startTimes.set(event.index, Date.now());
    item.status = "Proses";
    item.outputPath = event.outputPath;
    item.progress = 8;
  }

  if (event.type === "progress") {
    const elapsed = Math.floor((Date.now() - (state.startTimes.get(event.index) || Date.now())) / 1000);
    item.status = `Proses ${formatDuration(elapsed)}`;
    item.progress = item.mediaType === "image" ? 65 : Math.max(item.progress || 0, Math.min(94, (item.progress || 0) + 1));
  }

  if (event.type === "done") {
    item.status = "Selesai";
    item.progress = 100;
    item.outputPath = event.outputPath;
  }

  if (event.type === "error") {
    item.status = "Gagal";
    item.error = event.error;
    item.progress = 100;
  }

  if (event.type === "cancelled") {
    item.status = "Dibatalkan";
  }

  renderQueue();
});

function addItems(items) {
  const existing = new Set(state.items.map((item) => item.path));
  for (const item of items) {
    if (!existing.has(item.path)) state.items.push({ ...item, status: "Menunggu", progress: 0 });
  }
  renderQueue();
}

function setMode(mode) {
  state.mode = mode;
  els.modeImage.classList.toggle("active", mode === "image");
  els.modeText.classList.toggle("active", mode === "text");
  els.imageControls.classList.toggle("hidden", mode !== "image");
  els.textControls.classList.toggle("hidden", mode !== "text");
}

async function runBatch() {
  if (state.running) return;
  setRunning(true);
  state.items = state.items.map((item) => ({ ...item, status: "Menunggu", progress: 0, error: "" }));
  renderQueue();

  try {
    const result = await window.watermarkApi.runBatch({
      items: state.items,
      settings: collectSettings()
    });
    els.statusLine.textContent = result.cancelled ? "Proses dibatalkan." : "Semua antrean selesai.";
  } catch (error) {
    els.statusLine.textContent = error.message;
  } finally {
    setRunning(false);
  }
}

function collectSettings() {
  return {
    mode: state.mode,
    position: state.position,
    watermarkPath: state.watermarkPath,
    outputFolder: state.outputFolder,
    scale: Number(els.scale.value),
    opacity: Number(els.opacity.value),
    margin: Number(els.margin.value),
    suffix: els.suffix.value.trim() || "_wm",
    quality: Number(els.quality.value),
    preset: els.preset.value,
    text: els.watermarkText.value,
    fontSize: Number(els.fontSize.value)
  };
}

function setRunning(running) {
  state.running = running;
  els.runBatch.disabled = running;
  els.cancelBatch.disabled = !running;
  els.pickMedia.disabled = running;
  els.pickFolder.disabled = running;
  els.clearQueue.disabled = running;
  els.statusLine.textContent = running ? "Memproses antrean..." : "Siap.";
}

function renderQueue() {
  const totalSize = state.items.reduce((sum, item) => sum + item.size, 0);
  const imageCount = state.items.filter((item) => item.mediaType === "image").length;
  const videoCount = state.items.filter((item) => item.mediaType === "video").length;
  els.queueMeta.textContent = state.items.length
    ? `${state.items.length} file: ${imageCount} gambar, ${videoCount} video, total ${formatBytes(totalSize)}`
    : "Belum ada file.";

  els.queueList.innerHTML = state.items
    .map(
      (item, index) => `
        <article class="queue-item">
          <div class="media-pill">${escapeHtml(item.mediaType)}</div>
          <div>
            <div class="queue-name" title="${escapeHtml(item.path)}">${escapeHtml(item.name)}</div>
            <div class="queue-detail">${formatBytes(item.size)} - ${escapeHtml(item.path)}</div>
            ${item.error ? `<div class="queue-detail">${escapeHtml(item.error)}</div>` : ""}
            <div class="progress"><span style="width:${item.progress || 0}%"></span></div>
          </div>
          <button class="badge" data-remove="${index}" ${state.running ? "disabled" : ""}>${escapeHtml(item.status)}</button>
        </article>
      `
    )
    .join("");

  document.querySelectorAll("[data-remove]").forEach((button) => {
    button.addEventListener("click", () => {
      if (state.running) return;
      state.items.splice(Number(button.dataset.remove), 1);
      renderQueue();
    });
  });
}

function formatBytes(bytes) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(index ? 1 : 0)} ${units[index]}`;
}

function formatDuration(seconds) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return mins ? `${mins}m ${secs}s` : `${secs}s`;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

renderQueue();
