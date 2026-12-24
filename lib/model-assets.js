const HF_REPOSITORY = 'csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17'
const HF_REVISION = '2365baeacb507f821a0c8120fcee3d484dba7a07'
const VAD_REPOSITORY = 'csukuangfj/vad'
const VAD_REVISION = 'fba88cd2e921609e7675c3aaf51e0b9b295da4bc'
const DIARIZATION_SEGMENTATION_REVISION = '9403a6902bb58e3d5ae8c7e77c3422de279db2e0'

function hostedUrls(assetPath) {
  return [
    `https://huggingface.co/${HF_REPOSITORY}/resolve/${HF_REVISION}/${assetPath}`,
    `https://hf-mirror.com/${HF_REPOSITORY}/resolve/${HF_REVISION}/${assetPath}`,
  ]
}

export const MODEL_ASSETS = [
  {
    name: 'model.int8.onnx', bytes: 239233841,
    sha256: 'c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51',
    urls: hostedUrls('model.int8.onnx'),
  },
  {
    name: 'tokens.txt', bytes: 315894,
    sha256: 'f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc',
    urls: hostedUrls('tokens.txt'),
  },
  {
    name: 'silero_vad.onnx', bytes: 1807522,
    sha256: 'a35ebf52fd3ce5f1469b2a36158dba761bc47b973ea3382b3186ca15b1f5af28',
    urls: [
      `https://huggingface.co/${VAD_REPOSITORY}/resolve/${VAD_REVISION}/silero_vad.onnx`,
      `https://hf-mirror.com/${VAD_REPOSITORY}/resolve/${VAD_REVISION}/silero_vad.onnx`,
    ],
  },
]

// Speaker diarization models are separate from the SenseVoice assets and are
// only downloaded when the user enables speaker separation. The segmentation
// model is converted from pyannote/segmentation-3.0; the CAM++ embedding model
// is trained on Mandarin + English voices by the 3D-Speaker project.
export const DIARIZATION_ASSETS = [
  {
    name: 'segmentation.onnx', bytes: 5992913,
    sha256: '220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079',
    urls: [
      `https://huggingface.co/csukuangfj/sherpa-onnx-pyannote-segmentation-3-0/resolve/${DIARIZATION_SEGMENTATION_REVISION}/model.onnx`,
      `https://hf-mirror.com/csukuangfj/sherpa-onnx-pyannote-segmentation-3-0/resolve/${DIARIZATION_SEGMENTATION_REVISION}/model.onnx`,
    ],
  },
  {
    name: 'embedding.onnx', bytes: 28281165,
    sha256: '53cab20ba8f2eb2f6e2d89ecc18e88ef3222169b61b4419cbc13666744a4574b',
    urls: [
      'https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx',
    ],
  },
]

export function staticModelManifest(settings) {
  return { directory: settings.modelDir, assets: MODEL_ASSETS }
}
