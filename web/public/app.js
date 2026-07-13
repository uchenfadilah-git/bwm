const state = {
  activeTool: "add",
  media: [],
  removeMedia: [],
  watermark: null,
  mode: "image",
  position: "bottom-right",
  customPosition: { x: 100, y: 100 },
  preview: {
    mediaUrl: "",
    watermarkUrl: "",
    mediaImage: null,
    mediaVideo: null,
    watermarkImage: null,
    dragging: false,
    playing: false,
    animationFrame: 0,
    watermarkRect: null
  },
  progressItems: []
};

const $ = (selector) => document.querySelector(selector);

const els = {
  tabAdd: $("#tabAdd"),
  tabRemove: $("#tabRemove"),
  addWorkspace: $("#addWorkspace"),
  removeWorkspace: $("#removeWorkspace"),
  addSettings: $("#addSettings"),
  removeSettings: $("#removeSettings"),
  mediaInput: $("#mediaInput"),
  removeMediaInput: $("#removeMediaInput"),
  removeFileList: $("#removeFileList"),
  removeStatus: $("#removeStatus"),
  removeNoteText: $("#removeNoteText"),
  removeSetupCommand: $("#removeSetupCommand"),
  removeHelp: $("#removeHelp"),
  watermarkInput: $("#watermarkInput"),
  watermarkName: $("#watermarkName"),
  fileMeta: $("#fileMeta"),
  fileList: $("#fileList"),
  previewCanvas: $("#previewCanvas"),
  previewMeta: $("#previewMeta"),
  playPreview: $("#playPreview"),
  resetPosition: $("#resetPosition"),
  positionMeta: $("#positionMeta"),
  processBtn: $("#processBtn"),
  status: $("#status"),
  results: $("#results"),
  resultMeta: $("#resultMeta"),
  resultList: $("#resultList"),
  zipLink: $("#zipLink"),
  cleanupBtn: $("#cleanupBtn"),
  modeImage: $("#modeImage"),
  modeText: $("#modeText"),
  imageControls: $("#imageControls"),
  textControls: $("#textControls"),
  scale: $("#scale"),
  scaleValue: $("#scaleValue"),
  fontSize: $("#fontSize"),
  fontSizeValue: $("#fontSizeValue"),
  opacity: $("#opacity"),
  opacityValue: $("#opacityValue"),
  quality: $("#quality"),
  qualityValue: $("#qualityValue"),
  maxBboxPercent: $("#maxBboxPercent"),
  maxBboxValue: $("#maxBboxValue"),
  detectionSkip: $("#detectionSkip"),
  detectionSkipValue: $("#detectionSkipValue")
};

els.tabAdd.addEventListener("click", () => setActiveTool("add"));
els.tabRemove.addEventListener("click", () => setActiveTool("remove"));

els.mediaInput.addEventListener("change", () => {
  revokePreviewUrl("mediaUrl");
  state.media = [...els.mediaInput.files];
  renderFiles();
  loadPreviewMedia();
});

els.removeMediaInput.addEventListener("change", () => {
  state.removeMedia = [...els.removeMediaInput.files];
  renderRemoveFiles();
});

els.watermarkInput.addEventListener("change", () => {
  revokePreviewUrl("watermarkUrl");
  state.watermark = els.watermarkInput.files[0] || null;
  els.watermarkName.textContent = state.watermark ? state.watermark.name : "Belum dipilih.";
  loadPreviewWatermark();
});

els.modeImage.addEventListener("click", () => setMode("image"));
els.modeText.addEventListener("click", () => setMode("text"));
els.processBtn.addEventListener("click", processFiles);
els.cleanupBtn.addEventListener("click", cleanupOutput);
els.playPreview.addEventListener("click", togglePreviewPlayback);
els.resetPosition.addEventListener("click", () => setPresetPosition("bottom-right"));

els.previewCanvas.addEventListener("pointerdown", startDrag);
els.previewCanvas.addEventListener("pointermove", dragWatermark);
els.previewCanvas.addEventListener("pointerup", endDrag);
els.previewCanvas.addEventListener("pointerleave", endDrag);

document.querySelectorAll("[data-position]").forEach((button) => {
  button.addEventListener("click", () => {
    setPresetPosition(button.dataset.position);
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
    drawPreview();
  });
});

[
  [els.maxBboxPercent, els.maxBboxValue, "%"],
  [els.detectionSkip, els.detectionSkipValue, ""]
].forEach(([input, output, suffix]) => {
  input.addEventListener("input", () => {
    output.textContent = `${input.value}${suffix}`;
  });
});

function setActiveTool(tool) {
  state.activeTool = tool;
  const isAdd = tool === "add";
  els.tabAdd.classList.toggle("active", isAdd);
  els.tabRemove.classList.toggle("active", !isAdd);
  els.addWorkspace.classList.toggle("hidden", !isAdd);
  els.removeWorkspace.classList.toggle("hidden", isAdd);
  els.addSettings.classList.toggle("hidden", !isAdd);
  els.removeSettings.classList.toggle("hidden", isAdd);
  els.processBtn.textContent = isAdd ? "Proses" : "Remove";
  setStatus(isAdd ? "Siap." : els.removeHelp.textContent || "Siap.");
  if (!isAdd) checkRemoveStatus();
}

["#text", "#margin"].forEach((selector) => {
  $(selector).addEventListener("input", drawPreview);
});

function setMode(mode) {
  state.mode = mode;
  els.modeImage.classList.toggle("active", mode === "image");
  els.modeText.classList.toggle("active", mode === "text");
  els.imageControls.classList.toggle("hidden", mode !== "image");
  els.textControls.classList.toggle("hidden", mode !== "text");
  drawPreview();
}

function setPresetPosition(position) {
  state.position = position;
  document.querySelectorAll("[data-position]").forEach((item) => item.classList.toggle("active", item.dataset.position === position));
  const labels = {
    "top-left": "Kiri Atas",
    "top-right": "Kanan Atas",
    center: "Tengah",
    "bottom-left": "Kiri Bawah",
    "bottom-right": "Kanan Bawah",
    custom: "Custom"
  };
  els.positionMeta.textContent = labels[position] || "Custom";
  drawPreview();
}

async function processFiles() {
  if (state.activeTool === "remove") return processRemoveFiles();
  if (!state.media.length) return setStatus("Pilih file input dulu.");
  if (state.mode === "image" && !state.watermark) return setStatus("Pilih gambar watermark dulu.");

  const form = new FormData();
  state.media.forEach((file) => form.append("media", file));
  if (state.watermark) form.append("watermark", state.watermark);

  for (const [key, value] of Object.entries(collectSettings())) {
    form.append(key, value);
  }

  els.processBtn.disabled = true;
  renderProgressStart();
  setStatus("Mengupload file...");

  try {
    const response = await fetch("/api/process", { method: "POST", body: form });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Proses gagal.");
    setStatus("Memproses file...");
    subscribeJob(data.jobId);
  } catch (error) {
    setStatus(error.message);
    els.processBtn.disabled = false;
  }
}

async function processRemoveFiles() {
  if (!state.removeMedia.length) return setRemoveStatus("Pilih file input dulu.");

  const form = new FormData();
  state.removeMedia.forEach((file) => form.append("removeMedia", file));
  for (const [key, value] of Object.entries(collectRemoveSettings())) {
    form.append(key, value);
  }

  els.processBtn.disabled = true;
  renderProgressStart(state.removeMedia);
  setRemoveStatus("Mengupload file ke AI remover...");

  try {
    const response = await fetch("/api/remove/process", { method: "POST", body: form });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Proses AI remover gagal.");
    setRemoveStatus("AI remover sedang memproses...");
    subscribeJob(data.jobId);
  } catch (error) {
    setRemoveStatus(error.message);
    els.processBtn.disabled = false;
  }
}

function subscribeJob(jobId) {
  const events = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/events`);

  events.addEventListener("file-start", (event) => {
    const data = JSON.parse(event.data);
    updateProgressItem(data.index, { status: "Proses", progress: 2 });
  });

  events.addEventListener("file-progress", (event) => {
    const data = JSON.parse(event.data);
    updateProgressItem(data.index, { status: `Proses ${Math.round(data.progress)}%`, progress: data.progress });
  });

  events.addEventListener("file-done", (event) => {
    const data = JSON.parse(event.data);
    updateProgressItem(data.index, { status: "Selesai", progress: 100 });
  });

  events.addEventListener("file-error", (event) => {
    const data = JSON.parse(event.data);
    updateProgressItem(data.index, { status: "Gagal", progress: 100, error: data.error });
  });

  events.addEventListener("complete", (event) => {
    const data = JSON.parse(event.data);
    events.close();
    renderResults(data);
    setStatus(`Selesai. Output folder: ${data.outputFolder}`);
    els.processBtn.disabled = false;
  });

  events.onerror = () => {
    events.close();
    els.processBtn.disabled = false;
    setStatus("Koneksi progress terputus. Cek output atau coba proses lagi.");
  };
}

async function cleanupOutput() {
  els.cleanupBtn.disabled = true;
  setStatus("Membersihkan output...");
  try {
    const response = await fetch("/api/cleanup", { method: "POST" });
    if (!response.ok) throw new Error("Gagal membersihkan output.");
    els.results.classList.add("hidden");
    els.resultList.innerHTML = "";
    els.zipLink.href = "#";
    els.zipLink.classList.add("disabled");
    setStatus("Output dan upload sementara sudah dibersihkan.");
  } catch (error) {
    setStatus(error.message);
  } finally {
    els.cleanupBtn.disabled = false;
  }
}

function collectSettings() {
  return {
    mode: state.mode,
    position: state.position,
    scale: $("#scale").value,
    opacity: $("#opacity").value,
    margin: $("#margin").value,
    suffix: $("#suffix").value || "_wm",
    quality: $("#quality").value,
    preset: $("#preset").value,
    text: $("#text").value,
    fontSize: $("#fontSize").value,
    xPercent: state.customPosition.x.toFixed(3),
    yPercent: state.customPosition.y.toFixed(3)
  };
}

function collectRemoveSettings() {
  return {
    detectionPrompt: $("#detectionPrompt").value || "logo watermark",
    maxBboxPercent: $("#maxBboxPercent").value,
    detectionSkip: $("#detectionSkip").value,
    fadeIn: $("#fadeIn").value,
    fadeOut: $("#fadeOut").value,
    transparent: $("#transparentRemove").checked ? "true" : "false"
  };
}

function renderFiles() {
  const total = state.media.reduce((sum, file) => sum + file.size, 0);
  els.fileMeta.textContent = state.media.length ? `${state.media.length} file, total ${formatBytes(total)}` : "Belum ada file.";
  els.fileList.innerHTML = state.media
    .map((file) => {
      const type = file.type.startsWith("video/") ? "video" : "image";
      return `
        <article class="file-item">
          <div class="pill">${type}</div>
          <div>
            <div class="name">${escapeHtml(file.name)}</div>
            <div class="detail">${formatBytes(file.size)} - ${escapeHtml(file.type || "unknown")}</div>
          </div>
          <div class="detail">input</div>
        </article>
      `;
    })
    .join("");
}

function renderRemoveFiles() {
  const total = state.removeMedia.reduce((sum, file) => sum + file.size, 0);
  const meta = state.removeMedia.length ? `${state.removeMedia.length} file, total ${formatBytes(total)}` : "Belum ada file.";
  els.removeStatus.textContent = meta;
  els.removeFileList.innerHTML = state.removeMedia
    .map((file) => {
      const type = file.type.startsWith("video/") ? "video" : "image";
      return `
        <article class="file-item">
          <div class="pill">${type}</div>
          <div>
            <div class="name">${escapeHtml(file.name)}</div>
            <div class="detail">${formatBytes(file.size)} - ${escapeHtml(file.type || "unknown")}</div>
          </div>
          <div class="detail">remove</div>
        </article>
      `;
    })
    .join("");
}

function renderResults(data) {
  els.results.classList.remove("hidden");
  const okCount = data.results.filter((item) => item.ok).length;
  els.resultMeta.textContent = `${okCount}/${data.results.length} file berhasil.`;
  els.zipLink.href = data.zipUrl;
  els.zipLink.classList.toggle("disabled", okCount === 0);
  els.resultList.innerHTML = data.results
    .map((item) => {
      const preview = item.ok ? renderResultPreview(item) : "";
      const action = item.ok ? `<a class="button-link" href="${item.downloadUrl}" download>Download</a>` : `<div class="detail">Gagal</div>`;
      return `
        <article class="file-item result-item">
          <div class="pill">${item.ok ? "ok" : "fail"}</div>
          <div>
            <div class="name">${escapeHtml(item.name)}</div>
            <div class="detail">${escapeHtml(item.ok ? item.outputName : item.error)}</div>
            ${preview}
          </div>
          ${action}
        </article>
      `;
    })
    .join("");
}

function renderProgressStart(files = state.media) {
  state.progressItems = files.map((file) => ({
    name: file.name,
    type: file.type.startsWith("video/") ? "video" : "image",
    size: file.size,
    status: "Menunggu",
    progress: 0
  }));
  els.results.classList.remove("hidden");
  els.resultMeta.textContent = "Menunggu proses dimulai.";
  els.zipLink.href = "#";
  els.zipLink.classList.add("disabled");
  renderProgressList();
}

function updateProgressItem(index, patch) {
  state.progressItems[index] = { ...state.progressItems[index], ...patch };
  const doneCount = state.progressItems.filter((item) => item.progress >= 100).length;
  els.resultMeta.textContent = `${doneCount}/${state.progressItems.length} file selesai.`;
  renderProgressList();
}

function renderProgressList() {
  els.resultList.innerHTML = state.progressItems
    .map(
      (item) => `
        <article class="file-item">
          <div class="pill">${escapeHtml(item.type)}</div>
          <div>
            <div class="name">${escapeHtml(item.name)}</div>
            <div class="detail">${formatBytes(item.size)} - ${escapeHtml(item.error || item.status)}</div>
            <div class="progress"><span style="width:${Math.max(0, Math.min(100, item.progress || 0))}%"></span></div>
          </div>
          <div class="detail">${Math.round(item.progress || 0)}%</div>
        </article>
      `
    )
    .join("");
}

function renderResultPreview(item) {
  const url = escapeHtml(item.downloadUrl);
  if (item.mediaType === "video") {
    return `<video class="result-preview" src="${url}" controls muted></video>`;
  }
  return `<img class="result-preview" src="${url}" alt="${escapeHtml(item.outputName)}" />`;
}

function setStatus(message) {
  els.status.textContent = message;
  els.removeHelp.textContent = message;
}

function setRemoveStatus(message) {
  els.removeHelp.textContent = message;
  els.status.textContent = message;
}

async function checkRemoveStatus() {
  try {
    const response = await fetch("/api/remove/status");
    const data = await response.json();
    if (!data.repoExists) {
      els.removeStatus.textContent = "Repo WatermarkRemover-AI belum ditemukan.";
      els.removeSetupCommand.textContent = "git clone https://github.com/D-Ogi/WatermarkRemover-AI.git D:\\project\\WatermarkRemover-AI";
      els.removeSetupCommand.classList.remove("hidden");
      els.removeNoteText.textContent = "Repo AI belum ada. Jalankan command di bawah dulu.";
      setRemoveStatus("AI remover belum siap.");
      return;
    }

    els.removeSetupCommand.textContent = data.setupCommand;
    if (data.ready) {
      els.removeStatus.textContent = `AI remover siap: ${data.pythonPath}`;
      els.removeSetupCommand.classList.add("hidden");
      els.removeNoteText.textContent = "AI remover sudah siap. Video bisa lambat, terutama tanpa GPU.";
      setRemoveStatus("AI remover siap.");
    } else {
      els.removeStatus.textContent = "Repo AI ada, tapi portable Python/model belum disetup.";
      els.removeSetupCommand.classList.remove("hidden");
      els.removeNoteText.textContent = "AI remover butuh setup Python/model lebih dulu. Jalankan command di bawah.";
      setRemoveStatus("Jalankan setup command di atas dulu sebelum proses AI.");
    }
  } catch (error) {
    els.removeStatus.textContent = "Gagal cek AI remover.";
    setRemoveStatus(error.message);
  }
}

function loadPreviewMedia() {
  stopPreviewPlayback();
  state.preview.mediaImage = null;
  state.preview.mediaVideo = null;
  els.playPreview.disabled = true;
  els.playPreview.textContent = "Play";
  const file = state.media[0];

  if (!file) {
    els.previewMeta.textContent = "Pilih file untuk melihat preview.";
    drawPreview();
    return;
  }

  state.preview.mediaUrl = URL.createObjectURL(file);
  if (file.type.startsWith("video/")) {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.loop = true;
    video.preload = "metadata";
    video.src = state.preview.mediaUrl;
    video.addEventListener("loadeddata", () => {
      state.preview.mediaVideo = video;
      els.previewMeta.textContent = `${file.name} - frame video`;
      els.playPreview.disabled = false;
      drawPreview();
    });
    video.addEventListener("ended", stopPreviewPlayback);
    video.load();
    return;
  }

  const image = new Image();
  image.onload = () => {
    state.preview.mediaImage = image;
    els.previewMeta.textContent = file.name;
    drawPreview();
  };
  image.src = state.preview.mediaUrl;
}

function loadPreviewWatermark() {
  state.preview.watermarkImage = null;
  if (!state.watermark) {
    drawPreview();
    return;
  }

  state.preview.watermarkUrl = URL.createObjectURL(state.watermark);
  const image = new Image();
  image.onload = () => {
    state.preview.watermarkImage = image;
    drawPreview();
  };
  image.src = state.preview.watermarkUrl;
}

function drawPreview() {
  const canvas = els.previewCanvas;
  const ctx = canvas.getContext("2d");
  const source = state.preview.mediaImage || state.preview.mediaVideo;

  if (!source) {
    setCanvasSize(960, 540);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#111619";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#9aa7ad";
    ctx.font = "26px Segoe UI, Arial";
    ctx.textAlign = "center";
    ctx.fillText("Preview akan muncul di sini", canvas.width / 2, canvas.height / 2);
    state.preview.watermarkRect = null;
    return;
  }

  const mediaWidth = source.videoWidth || source.naturalWidth;
  const mediaHeight = source.videoHeight || source.naturalHeight;
  setCanvasSize(mediaWidth, mediaHeight);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#111619";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const frame = fitRect(mediaWidth, mediaHeight, canvas.width, canvas.height);
  ctx.drawImage(source, frame.x, frame.y, frame.w, frame.h);

  const wmRect = getWatermarkRect(ctx, frame);
  state.preview.watermarkRect = wmRect;
  if (!wmRect) return;

  ctx.save();
  ctx.globalAlpha = Number($("#opacity").value) / 100;
  if (state.mode === "image" && state.preview.watermarkImage) {
    ctx.drawImage(state.preview.watermarkImage, wmRect.x, wmRect.y, wmRect.w, wmRect.h);
  } else {
    drawTextWatermark(ctx, wmRect);
  }
  ctx.restore();
}

function togglePreviewPlayback() {
  const video = state.preview.mediaVideo;
  if (!video) return;

  if (state.preview.playing) {
    stopPreviewPlayback();
    return;
  }

  state.preview.playing = true;
  els.playPreview.textContent = "Pause";
  video.play();
  animateVideoPreview();
}

function animateVideoPreview() {
  if (!state.preview.playing) return;
  drawPreview();
  state.preview.animationFrame = requestAnimationFrame(animateVideoPreview);
}

function stopPreviewPlayback() {
  const video = state.preview.mediaVideo;
  state.preview.playing = false;
  els.playPreview.textContent = "Play";
  if (state.preview.animationFrame) {
    cancelAnimationFrame(state.preview.animationFrame);
    state.preview.animationFrame = 0;
  }
  if (video) video.pause();
  drawPreview();
}

function getWatermarkRect(ctx, frame) {
  if (state.mode === "image") {
    const image = state.preview.watermarkImage;
    if (!image) return null;
    const width = frame.w * (Number($("#scale").value) / 100);
    const height = width * (image.naturalHeight / image.naturalWidth);
    const pos = resolvePreviewPosition(frame, width, height);
    return { ...pos, w: width, h: height };
  }

  const text = $("#text").value || "";
  const fontSize = frame.h * (Number($("#fontSize").value) / 100);
  ctx.font = `${fontSize}px Segoe UI, Arial`;
  const textWidth = Math.max(40, ctx.measureText(text).width);
  const width = textWidth + 24;
  const height = fontSize + 24;
  const pos = resolvePreviewPosition(frame, width, height);
  return { ...pos, w: width, h: height, text, fontSize };
}

function resolvePreviewPosition(frame, wmWidth, wmHeight) {
  const margin = Number($("#margin").value) || 0;
  const scaledMargin = margin * (frame.w / 1920);
  const map = {
    "top-left": { x: frame.x + scaledMargin, y: frame.y + scaledMargin },
    "top-right": { x: frame.x + frame.w - wmWidth - scaledMargin, y: frame.y + scaledMargin },
    center: { x: frame.x + (frame.w - wmWidth) / 2, y: frame.y + (frame.h - wmHeight) / 2 },
    "bottom-left": { x: frame.x + scaledMargin, y: frame.y + frame.h - wmHeight - scaledMargin },
    "bottom-right": { x: frame.x + frame.w - wmWidth - scaledMargin, y: frame.y + frame.h - wmHeight - scaledMargin }
  };

  if (state.position !== "custom") return map[state.position] || map["bottom-right"];

  return {
    x: frame.x + ((frame.w - wmWidth) * state.customPosition.x) / 100,
    y: frame.y + ((frame.h - wmHeight) * state.customPosition.y) / 100
  };
}

function drawTextWatermark(ctx, rect) {
  ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  ctx.fillStyle = "#ffffff";
  ctx.font = `${rect.fontSize}px Segoe UI, Arial`;
  ctx.textBaseline = "middle";
  ctx.fillText(rect.text, rect.x + 12, rect.y + rect.h / 2);
}

function startDrag(event) {
  const rect = state.preview.watermarkRect;
  if (!rect) return;
  const point = canvasPoint(event);
  if (point.x < rect.x || point.x > rect.x + rect.w || point.y < rect.y || point.y > rect.y + rect.h) return;

  state.preview.dragging = true;
  state.preview.dragOffset = { x: point.x - rect.x, y: point.y - rect.y };
  els.previewCanvas.classList.add("dragging");
  els.previewCanvas.setPointerCapture(event.pointerId);
}

function dragWatermark(event) {
  if (!state.preview.dragging) return;
  const source = state.preview.mediaImage || state.preview.mediaVideo;
  const rect = state.preview.watermarkRect;
  if (!source || !rect) return;

  const mediaWidth = source.videoWidth || source.naturalWidth;
  const mediaHeight = source.videoHeight || source.naturalHeight;
  const frame = fitRect(mediaWidth, mediaHeight, els.previewCanvas.width, els.previewCanvas.height);
  const point = canvasPoint(event);
  const nextX = clamp(point.x - state.preview.dragOffset.x, frame.x, frame.x + frame.w - rect.w);
  const nextY = clamp(point.y - state.preview.dragOffset.y, frame.y, frame.y + frame.h - rect.h);

  state.customPosition = {
    x: ((nextX - frame.x) / Math.max(1, frame.w - rect.w)) * 100,
    y: ((nextY - frame.y) / Math.max(1, frame.h - rect.h)) * 100
  };
  state.position = "custom";
  document.querySelectorAll("[data-position]").forEach((item) => item.classList.remove("active"));
  els.positionMeta.textContent = `Custom ${Math.round(state.customPosition.x)}%, ${Math.round(state.customPosition.y)}%`;
  drawPreview();
}

function endDrag(event) {
  if (!state.preview.dragging) return;
  state.preview.dragging = false;
  els.previewCanvas.classList.remove("dragging");
  if (event.pointerId !== undefined) {
    try {
      els.previewCanvas.releasePointerCapture(event.pointerId);
    } catch (_error) {}
  }
}

function canvasPoint(event) {
  const rect = els.previewCanvas.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) / rect.width) * els.previewCanvas.width,
    y: ((event.clientY - rect.top) / rect.height) * els.previewCanvas.height
  };
}

function fitRect(sourceWidth, sourceHeight, targetWidth, targetHeight) {
  const scale = Math.min(targetWidth / sourceWidth, targetHeight / sourceHeight);
  const w = sourceWidth * scale;
  const h = sourceHeight * scale;
  return { x: (targetWidth - w) / 2, y: (targetHeight - h) / 2, w, h };
}

function setCanvasSize(sourceWidth, sourceHeight) {
  const maxWidth = 1280;
  const maxHeight = 1280;
  const scale = Math.min(1, maxWidth / sourceWidth, maxHeight / sourceHeight);
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));

  if (els.previewCanvas.width !== width) els.previewCanvas.width = width;
  if (els.previewCanvas.height !== height) els.previewCanvas.height = height;
}

function revokePreviewUrl(key) {
  if (state.preview[key]) URL.revokeObjectURL(state.preview[key]);
  state.preview[key] = "";
}

function formatBytes(bytes) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(index ? 1 : 0)} ${units[index]}`;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

renderFiles();
renderRemoveFiles();
checkRemoveStatus();
drawPreview();
