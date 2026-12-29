<p align="center"><img src="static/images/long_logo.png" alt="Mozarie" width="400"></p>
<p align="center"><a href="https://raw.githubusercontent.com/norqis/mozarie/main/site/assets/demo1.png"><img src="https://raw.githubusercontent.com/norqis/mozarie/main/site/assets/demo1.png" alt="Mozarie workspace" width="960"></a></p>

[日本語](README.md) · [Latest release](https://github.com/norqis/mozarie/releases/latest) · [Report an issue](https://github.com/norqis/mozarie/issues)

Mozarie is a local Windows app for detecting, reviewing, editing, and saving mosaic areas in images.

## Key features

- Load PNG, JPEG, and WebP images or folders; run automatic detection on the current image or all images.
- Candidate review, exclusion, removal, and editing with mosaic/exclusion brushes, erasers, and the boundary tool.
- Hand-area exclusion and forced exclusions that take priority over mosaics.
- Save copies of current, mosaicked, and reviewed images, or overwrite the source.
- Hidden images stay in the project with their source and edits, but are excluded from normal listing, all-image detection, saving, and mask export until shown again.

## Installation

1. Download the [Windows package (mozarie-windows.zip)](https://github.com/norqis/mozarie/releases/latest/download/mozarie-windows.zip) and extract it to a writable folder.
2. Open `Mozarie.exe` in that folder. On first launch, choose NVIDIA GPU, AMD / Intel GPU, or CPU and click **セットアップ開始** (Start setup).
3. Choose a primary model in **Settings > Detection** when the dedicated window opens. For subsequent launches, open `Mozarie.exe`.

You need 64-bit Windows and an internet connection for setup. Mozarie installs Python and Microsoft Edge WebView2 if needed. Downloads can reach several GB depending on your choice. On first use and when the window component changes, Mozarie downloads the WebView2 SDK from NuGet, verifies its SHA-256 hash, and caches the required files in `%LOCALAPPDATA%\Mozarie`.

Drop an image into the dedicated window to overwrite it without selecting its parent folder again. **Changing the extension in overwrite mode replaces the original file with the new file.**

If you used the in-app updater in an older release, run `run.bat` once to create `Mozarie.exe` in the same folder. The `mozarie.zip` update package supports older versions.

<details>
<summary>Legacy setup and launch with batch files</summary>

- 64-bit Python (Python Launcher `py`)
  - NVIDIA/CUDA: Python 3.11–3.14
  - AMD/DirectML: Python 3.11 or 3.12
  - CPU: Python 3.11 or 3.12

#### Setup

```powershell
.\setup.bat
```

`setup.bat` detects the GPU and selects NVIDIA/CUDA, AMD/DirectML, or CPU in that order. You can select a backend before setup.

| Value | Backend |
| --- | --- |
| `cuda` | NVIDIA/CUDA |
| `directml` | AMD/DirectML |
| `cpu` | CPU |

Example: select AMD/DirectML.

```powershell
$env:MOZARIE_RUNTIME = "directml"
.\setup.bat
```

Do not mix the CUDA and DirectML ONNX Runtime packages in the same `.venv`. If an existing environment does not match the selected backend, `setup.bat` stops without changing its packages. To switch backends, back up `.venv` if needed, remove it, and run `setup.bat` again.

`run.bat` does not start when its `.venv` setup information is missing; run `setup.bat` again.

#### Run

```powershell
.\run.bat
```

Use `.\run.bat --browser` to open your usual browser. Use the same browser profile and port as before to access existing file permissions and recover pending saves.

</details>

## Models

### Download in the app

In **Settings > Detection**, select **Download** for the model you need. Mozarie downloads only the selected SAM type.

| Use | File | Source |
| --- | --- | --- |
| Contour refinement, boundary tool, hand exclusion | <ul><li><code>sam_vit_b_01ec64.pth</code></li><li><code>sam_vit_l_0b3195.pth</code></li><li><code>sam_vit_h_4b8939.pth</code></li></ul> | [Meta Segment Anything](https://github.com/facebookresearch/segment-anything#model-checkpoints) |
| Anime-style hand detection | ONNX | [anime_hand_detection](https://huggingface.co/deepghs/anime_hand_detection) |
| Hand contour refinement | safetensors | [HandSegNet anime SDXL](https://huggingface.co/Ov3rLoRd-MLEngineer/handsegnet-anime-sdxl) |

### User-provided models

NTD11 is an adult model. Sign in to Civitai.com, complete its age check, then download and extract its ZIP. Anonymous downloads are not guaranteed.

Select models with **Browse** in **Settings > Detection**.

| Use | What to prepare | Source |
| --- | --- | --- |
| Primary genital detection | ONNX from the source; no conversion | [Source](https://huggingface.co/01miku/anime-nsfw-segm-yolo26) |
| NTD11 supplemental detection | Convert the `.pt` file in the NTD11 ZIP to ONNX | [Download the NTD11 ZIP](https://civitai.com/api/download/models/2350456?fileId=2240838) |
| Sensitive supplemental detection | Convert the Sensitive `.pt` file to ONNX | [Source](https://huggingface.co/sugarknight/sensitive-detect) |

> **About `.pt` files:** PyTorch `.pt` files, including NTD files, can execute code through pickle while loading, so do not run a `.pt` obtained from any source other than those listed here.

After setup, open PowerShell in the Mozarie folder and run the conversion command.

Convert NTD11:

```powershell
& ".\.venv\Scripts\yolo.exe" export model="path\to\downloaded\NTD11.pt" format=onnx imgsz=1024 batch=1 dynamic=False simplify=False opset=17 nms=False end2end=False device=cpu
```

Convert Sensitive:

```powershell
& ".\.venv\Scripts\yolo.exe" export model="path\to\downloaded\Sensitive.pt" format=onnx imgsz=1024 batch=1 dynamic=False simplify=False opset=17 nms=False end2end=False device=cpu
```

The converted ONNX file is saved beside the source `.pt` with the same stem. Select it in Settings, confirm that its model status is valid, then run detection.

Review each model's source terms and licenses and the [third-party notices and model sources](THIRD_PARTY_NOTICES.md).

## Use

Set one or more workers for automatic detection on GPU or CPU. The number of selected images is the effective upper limit. DirectML uses one effective worker.

1. Load images or a folder.
2. Run automatic detection for the current image or all images.
3. Review the candidates at right; correct them with brushes, erasers, or the boundary tool as needed.
4. Choose a save target; save a copy or overwrite the source.

Hide does not delete the source image or its candidates, manual edits, or review state. A hidden image cannot start detection, saving, or mask export; show it again before editing or exporting it.

Deleting a project keeps the original files by default. **If you also choose to delete the image files**, Mozarie permanently removes the project's originals from disk, including hidden images and files used by other projects.

For GPU processing, select a GPU in **Settings > Detection**. CPU assists unsupported operators. Mozarie does not automatically retry on CPU when GPU initialization or execution fails. If GPU memory runs out, close other GPU apps or switch to CPU.

## Updates

Open **Settings > Info > Check for updates**. If a new version is available, select **Update**, then **Download and verify**. After verification, choose **Exit and update**. Mozarie closes and restarts automatically when the update finishes. Your settings, models, and working images stay in place.

If you launched with `run.bat`, restart Mozarie manually after the update. You can also close Mozarie and run `update.bat`.

## Troubleshooting

- **A model cannot load:** Check the file format and the selected SAM type/file combination.
- **GPU, CUDA, or DirectML error:** Close other GPU apps, select another GPU, or switch to CPU.
- **Still stuck:** Include the error text in a [GitHub issue](https://github.com/norqis/mozarie/issues).

## Tests

Install the test dependencies, then run the backend and frontend suites.

```powershell
& ".\.venv\Scripts\python.exe" -m pip install -r requirements-test.txt
npm ci
node scripts/test-quiet.cjs all
```

The automated suites verify HTTP, SQLite, real-file, and browser UI contracts. `frontend` and `all` run the uninstrumented 20,000-item catalogue performance scenario once after coverage completes. The [test traceability document](https://github.com/norqis/mozarie/blob/main/docs/test-traceability.md) records verified contracts and observations excluded from automated verification.

## License

Mozarie is released under the [MIT License](LICENSE). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for third-party components and model sources.
