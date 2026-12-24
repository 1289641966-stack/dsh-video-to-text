const React = require('react')
const h = React.createElement
const { useCallback, useEffect, useMemo, useRef, useState } = React

const API = '/api/video-to-text'
const NS = 'videoToText.ui'
const PANEL_ID = 'video-to-text'
const PREFS_KEY = 'dsh.videoToText.prefs.v1'
// Preferences stay in memory. Move an old localStorage value into memory
// and erase the legacy key immediately, so uninstall leaves nothing behind.
let transientPrefsJson = null
try {
  transientPrefsJson = window.localStorage.getItem(PREFS_KEY)
  window.localStorage.removeItem(PREFS_KEY)
} catch { /* storage unavailable: defaults apply */ }
const OCR_INTERVAL_MIN = 0.01
const OCR_INTERVAL_MAX = 86400
const LANGUAGE_OPTIONS = ['auto', 'zh', 'en', 'yue', 'ja', 'ko']
const DEFAULT_PREFS = {
  mode: 'file', localLanguage: 'auto', localOcr: true,
  localDiarize: false, urlLanguage: 'auto', urlOcr: false, urlDiarize: false,
  localAiProofread: false, urlAiProofread: false, aiInstructions: '',
  aiModel: '',
  diarizeSpeakers: 0, ocrIntervalSeconds: 8, terms: '',
}
const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'wma'])
const TABS = ['all', 'timeline', 'ocr']
const SPEAKER_TONE_COUNT = 8
const ACCEPT = '.mp4,.m4v,.mov,.mkv,.webm,.avi,.wmv,.flv,.mpg,.mpeg,.ts,.mts,.m2ts,.3gp,.mp3,.wav,.m4a,.aac,.flac,.ogg,.opus,.wma,video/*,audio/*'
const MAX_PICKER_TRANSCRIPTS = 10
