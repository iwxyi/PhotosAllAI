# Local RAW develop preview

In development the photo editor looks for the Python environment at the repository's `.cache/raw-develop`. The packaged app looks in its user data directory under `raw-develop`. The `PHOTOALLISAI_RAW_PYTHON` environment variable can point to a different Python executable with the same dependencies.

Create the development environment with Python 3.12 from the repository root:

```sh
python3.12 -m venv .cache/raw-develop
.cache/raw-develop/bin/python -m pip install -r apps/desktop/raw-develop/requirements.txt
```

On Windows, use `py -3.12 -m venv .cache/raw-develop` and `.cache\raw-develop\Scripts\python.exe`. The Electron installer ships the engine script and calibration data. The Python runtime and binary wheels are installed independently.

Select a photo in the catalog and press **D** to open the viewer and its **修图** sidebar. The sidebar follows the current photo while navigating the filmstrip, including when files are opened in the temporary viewer. The editor starts from an available RAW in the same camera pair. The separate **预设** page groups looks and applies them to the current selection. The **对比原图** control previews that source at its default develop settings. The editor autosaves adjustments, RGB curves and HSL by source asset in the catalog. Unlinked files use a separate record keyed by their canonical path in the same local database. The temporary viewer edits the opened file and restores its adjustments when reopened. HSL applies before the master RGB and channel curves. The same pipeline is used for preview and export. Selected photos can be edited together. Their context menu copies, pastes and resets adjustments, and exports full-resolution sRGB JPEG copies to new paths.

The prototype profile was calibrated on six Canon EOS R6 Mark II CR3 files. Other RAW files use the decoder's color transform and a generic tone curve if LibRaw supports them. The included Lensfun data covers the five tested RF lenses.

## Optional SpektraLab film simulation on macOS

Use the engine from the [SpektraLab 2.5.0 source release](https://github.com/JamesQiu2005/SpektraLab/tree/spektralab-v2.5.0).
Build the shared library with its `engine/build.sh dylib` script and use the
matching `EngineResources` directory from the official 2.5.0 macOS app.
Place `libspektralab_engine.dylib` and `EngineResources/` in
`.cache/raw-develop/spektralab/`, or set `PHOTOALLISAI_SPEKTRALAB` to
the directory containing them. The default directory for any installation is
`spektralab/` under the RAW Python environment.

Reopen Develop and select a film in **胶片模拟**. Select a paper and toggle
grain or halation if desired. Exposure and white balance feed the simulation.
Curves, HSL, local adjustments and cropping operate on the resulting print.
Preview and full-resolution export both use the saved settings.

The engine and profiles are installed separately from PhotosAllAI.
SpektraLab's engine is GPL-3.0-or-later. See the
[SpektraLab license notices](https://github.com/JamesQiu2005/SpektraLab/tree/spektralab-v2.5.0/license)
for the engine and bundled profile licenses.

## Lens data attribution

`canon-rf.xml` includes Lensfun calibration data by the [Lensfun contributors](https://github.com/lensfun/lensfun/graphs/contributors) under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). It is derived from [the Canon mirrorless database at f6becae](https://github.com/lensfun/lensfun/blob/f6becae1fff2016dd4efeaef9373b4d43b995a4c/data/db/mil-canon.xml), converted with Lensfun's v2-to-v1 converter and filtered to the EOS R6 Mark II and five Canon RF lenses. This derived XML is distributed under CC BY-SA 3.0.

## On-device person masks

Run `.cache/raw-develop/bin/python apps/desktop/raw-develop/setup-masks.py` using the same interpreter configured for RAW develop. On Windows use the interpreter in `Scripts\python.exe`. The optional setup installs LiteRT and checks the SHA-256 of Google's MediaPipe Selfie Multiclass Segmentation model before placing it in the environment. The application processes photos locally. `PHOTOALLISAI_MASK_MODEL` can select an alternate installation path for the same model. Manual masks work without the model.

[MediaPipe model documentation](https://developers.google.com/edge/mediapipe/solutions/vision/image_segmenter) · [Model card and Apache 2.0 license information](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20Multiclass%20Segmentation.pdf)

## Optional scene-mask prototype

Use ONNX Runtime in the configured develop environment. The scene prototype expects the SegFormer-B0 ADE 150 ONNX export at `models/segformer-b0-ade.onnx` under that environment, or at the path set by `PHOTOALLISAI_SCENE_MODEL`. The tested ONNX revision is `2bf5f1f4b8a892dc4bef101929c8299fd0efd1c9` with SHA-256 `3e5c18a4be395f16646438d54c42377ddc202edfa33d5eced0c9506de75c44c2`. The model is used for local development evaluation. Its upstream weights are not included in the application or the model installer. Distribution requires a model with suitable license terms.

[ONNX export and class map](https://huggingface.co/Xenova/segformer-b0-finetuned-ade-512-512/tree/2bf5f1f4b8a892dc4bef101929c8299fd0efd1c9) · [Upstream model and license](https://huggingface.co/nvidia/segformer-b0-finetuned-ade-512-512) · [Upstream license text](https://github.com/NVlabs/SegFormer/blob/master/LICENSE)
