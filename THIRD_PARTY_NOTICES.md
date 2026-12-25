# Third-party notices

This plugin's link-intake design — resolving Douyin share pages, trying platform
captions before falling back to local speech recognition, and accepting a
user-provided term list — was informed by and adapted from:

## video-subtitle-parser

- Project: https://github.com/threerocks/video-subtitle-parser
- Copyright: Copyright (c) 2026 liulei
- License: MIT

The plugin reimplements that workflow for DeepSeek Harness in JavaScript and
Python, adds rolling-caption reconstruction and sentence coalescing, and uses
the plugin's existing RapidOCR/PyAV/SenseVoice pipeline instead of a separate
CLI. No Apple Silicon `mlx-whisper` dependency is included.

The MIT license text for that project follows:

```
MIT License

Copyright (c) 2026 liulei

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Speaker diarization models

These models are not bundled in the plugin package. They are downloaded at
runtime only when the user enables the optional "Separate speakers" switch,
and are cached under `<DSH_HOME>/video-to-text/models/diarization/`.

- **pyannote/segmentation-3.0** — segmentation model converted to ONNX for
  sherpa-onnx by the k2-fsa project. Original: https://huggingface.co/pyannote/segmentation-3.0 .
  Copyright (c) 2022 CNRS. MIT License. The full license text is in
  `licenses/pyannote-segmentation-3.0-LICENSE.txt`.
- **3D-Speaker CAM++ speaker embedding** — model
  `iic/speech_campplus_sv_zh_en_16k-common_advanced`, Alibaba DAMO Academy /
  3D-Speaker contributors, exported to ONNX by sherpa-onnx. Apache License 2.0.
  Upstream: https://github.com/modelscope/3D-Speaker . The full license text is
  in `licenses/3D-Speaker-LICENSE.txt`.
- **sherpa-onnx** (runtime bundled with DeepSeek Harness, not distributed by
  this plugin) — Apache License 2.0. The diarization API uses its
  `OfflineSpeakerDiarization` implementation.

The speaker labels are anonymous clusters produced locally. They are not a
biometric identification service and do not reveal the real name of a person.

## Runtime dependencies

The plugin downloads [uv](https://github.com/astral-sh/uv) (MIT or Apache-2.0)
from PyPI and, when required, a [standalone Python build](https://github.com/astral-sh/python-build-standalone).
Runtime packages are downloaded separately using requirements-runtime.txt.
The silent video in python/selfcheck.mp4 is an original test fixture.
Dependencies include

- [yt-dlp](https://github.com/yt-dlp/yt-dlp) — Unlicense. Used for public
  YouTube/Bilibili metadata, caption downloads and media download.
- [opencc-python-reimplemented](https://github.com/yichen0831/opencc-python) —
  Apache License 2.0. Used for optional Traditional → Simplified Chinese
  caption conversion.
- [RapidOCR](https://github.com/RapidAI/RapidOCR) and ONNX Runtime, PyAV,
  Pillow, NumPy, Requests — licenses are included with the installed packages
  in the private runtime.

These tools are used only to process links or temporary media that the user
chooses. Review the terms of the platform you use and only download content
that you are permitted to process.

## Timing prior ami-timing-3

The timing coefficients and aggregate evaluation in lib/boundary-model.js are derived from the AMI Meeting Corpus, AMI Consortium / AMI project, [manual annotations 1.6.2 and automatic annotations 1.5.1](https://groups.inf.ed.ac.uk/ami/download/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See the [original licence](https://groups.inf.ed.ac.uk/ami/corpus/license.shtml). Changes include timeline grouping, duration and gap features, logistic fitting and statistical evaluation. No original recordings, text, names or voice embeddings are distributed. No endorsement is implied. The generated model is offered under CC BY 4.0. See training/README.md in the source repository.
