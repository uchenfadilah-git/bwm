# Bulk Watermark Studio

Local web app for bulk watermarking images/videos, with an optional AI watermark remover integration.

## Features

- Bulk add watermark to images and videos
- Image or text watermark
- Drag watermark position in preview
- Video preview playback
- Progress per file
- Output preview and ZIP download
- Optional `Remove Watermark AI` tab using `D-Ogi/WatermarkRemover-AI`

## Run

```powershell
npm install
npm start
```

Open:

```text
http://localhost:4173
```

## Optional FFmpeg

The app uses FFmpeg for add-watermark processing. Install FFmpeg and add it to `PATH`, or place `ffmpeg.exe` at:

```text
bin/ffmpeg.exe
```

`bin/` is ignored by git because the binary is large.

## Optional AI Remover

The `Remove Watermark AI` tab expects this repo next to this project:

```text
D:\project\WatermarkRemover-AI
```

Setup:

```powershell
git clone https://github.com/D-Ogi/WatermarkRemover-AI.git D:\project\WatermarkRemover-AI
cd D:\project\WatermarkRemover-AI
powershell -ExecutionPolicy Bypass -File setup.ps1
```

Use the AI remover only for files you own or have permission to edit.

## Build Desktop App

```powershell
npm run package
npm run dist
```

Build outputs are ignored by git.
