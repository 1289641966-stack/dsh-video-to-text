window.__ModuleLoader__.load({
  id: '@local/dsh-video-to-text',
  factory(require) {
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

    const STRINGS = {
      zh: {
        panel: '视频转文字',
        pageTitle: '视频转文字',
        subtitle: '语音逐句转写 · 画面文字识别 · 仅在本机处理',
        privacy: '本机处理',
        modelReady: '语音模型已就绪',
        modelMissing: '首次使用将下载约 240 MB 模型',
        loadingState: '正在读取转写记录…',
        loadFailed: '暂时无法读取转写记录',
        loadFailedHint: '请确认 DSH 仍在运行，然后再试一次。',
        retry: '重试',
        newJob: '新建转写',
        recent: '最近转写',
        recentCount: '{n} 条',
        delete: '删除',
        confirmDelete: '删除这条记录？',
        cancel: '取消',
        deleting: '删除中…',
        dismiss: '关闭提示',
        'tab.all': '全文',
        'tab.timeline': '逐句时间轴',
        'tab.ocr': '画面文字',
        'lang.auto': '自动检测',
        'lang.zh': '中文',
        'lang.en': 'English',
        'lang.yue': '粤语',
        'lang.ja': '日本語',
        'lang.ko': '한국어',
        'status.completed': '已完成',
        'status.processing': '进行中',
        'status.failed': '未完成',
        'status.cancelled': '已取消',
        'status.uploading': '上传中',
        'stage.uploading': '正在上传到本机服务…',
        'stage.probe': '正在读取视频信息…',
        'stage.extract_audio': '正在提取音轨…',
        'stage.model': '正在准备语音模型…',
        'stage.modelWaiting': '等待另一条任务完成共享模型准备…',
        'stage.modelWaitingDetail': '模型准备完成后会自动继续，无需重复下载。',
        'stage.speech': '正在识别语音…',
        'stage.ocr': '正在识别画面文字…',
        'stage.finalize': '正在整理文字稿…',
        'stage.modelDetail': '首次运行会下载约 240 MB，仅需一次。',
        'stage.audioDetail': '已解码 {current} / {total}',
        'stage.speechDetail': '已处理 {current} / {total} · {count} 个片段',
        'stage.ocrDetail': '已抽帧 {current} / {total} 帧 · {blocks} 段文字',
        'stage.finalizeDetail': '正在合并语音与画面文字，生成清晰文稿。',
        'stage.url_resolve': '正在解析视频链接…',
        'stage.subtitles': '正在提取平台字幕…',
        'stage.download_media': '正在下载音视频素材…',
        'stage.urlResolveDetail': '正在读取标题、作者与可用字幕信息。',
        'stage.subtitlesDetail': '先尝试人工/官方字幕，再尝试自动字幕。',
        'stage.downloadDetail': '已下载 {done} / {total}',
        'stage.downloadAudioDetail': '正在下载音频，随后用本地 ASR 兜底。',
        'stage.downloadVideoDetail': '正在下载视频，用于画面文字识别。',
        'stage.downloadDouyinDetail': '正在下载抖音视频，随后提取音轨。',
        'stage.downloadDone': '素材下载完成。',
        'stage.diarize': '正在区分说话人…',
        'stage.diarizeModel': '正在准备说话人模型…',
        'stage.diarizeModelWaiting': '等待另一条任务完成说话人模型准备…',
        'stage.diarizeModelWaitingDetail': '共享模型正在由另一条任务准备，完成后会自动继续，无需重复下载。',
        'stage.diarizeDetail': '正在本地分析声音并整理对话记录；不会识别真实姓名。',
        'stage.diarizeModelDetail': '首次使用会额外下载约 34 MB 的说话人模型（仅需一次）。',
        eyebrow: '本机处理 · 文件与链接',
        heroTitle: '把视频里的内容，完整变成文字。',
        heroCopy: '上传本地视频，或粘贴抖音、B 站、YouTube 链接。优先提取平台字幕，没有字幕时自动用本地 ASR 兜底，还可识别画面文字。',
        uploadCta: '选择视频或音频',
        uploadDrop: '也可以把文件拖到这里',
        uploadFormats: '支持 MP4、MOV、MKV、WebM、AVI、MP3、WAV 等常见格式 · 最大 {size}',
        uploadFirstRun: '首次转写会自动下载约 240 MB 的本地语音模型，仅需一次。',
        pythonRuntimeInstalling: '首次运行：正在自动安装 Python 运行时依赖…',
        pythonRuntimeInstallingHint: '只需一次。正在准备 OCR 和链接解析所需的 Python 包，完成后会自动消失。',
        pythonRuntimeStageOcr: '正在安装 OCR 组件',
        pythonRuntimeStageUrl: '正在安装链接解析组件',
        pythonRuntimeFailed: 'Python 运行时自动安装失败',
        pythonRuntimeRetry: '重试安装',
        pythonRuntimeRetryHint: '请确认网络可用，且本机已有 Python 3.10+ 和 pip，然后重试。',
        uploadModelReady: '语音模型已就绪，可直接开始转写。',
        uploadDropActive: '松开即可开始转写',
        uploadBusy: '已达到同时转写上限（{max} 条）。完成或取消其中一个任务后，就可以开始新的转写。',
        uploadConcurrent: '当前有 {running}/{max} 条转写同时进行，还可以继续添加新任务。',
        newJobBusy: '当前操作尚未完成，请稍候再开始新的转写。',
        viewUpload: '查看上传进度',
        viewActive: '查看正在进行的任务',
        uploadProcessing: '上传完成，正在启动转写…',
        uploadStarting: '正在上传…',
        uploadPercent: '已上传 {percent}%',
        optionsTitle: '转写选项',
        optionsLanguage: '语音语言',
        optionsOcr: '识别画面文字',
        optionsOcrDesc: '自动抽帧识别字幕、课件与画面文字。',
        optionsOcrInterval: '抽帧间隔',
        optionsSeconds: '{n} 秒',
        optionsOcrIntervalHint: '可自由填写 0.01–86400 秒；关闭 OCR 时只保存设置，开启后才实际抽帧。间隔越小、视频越长，耗时越久。',
        optionsNote: '本地文件用 SenseVoice 转写；链接优先提取平台字幕，缺失时本地 ASR 兜底。画面文字由 RapidOCR 识别。',
        sourceLocal: '本地文件',
        sourceUrl: '视频链接',
        sourceModeLabel: '视频来源',
        urlInputLabel: '抖音、B站或 YouTube 视频链接',
        urlPlaceholder: '粘贴视频链接，或包含链接的分享文案',
        urlSubmit: '解析并转写',
        urlSubmitting: '正在解析链接…',
        urlDetected: '检测到 {platform}',
        urlHint: '优先提取人工/官方字幕，其次自动字幕；没有可用字幕时自动下载音频并用本地 ASR 兜底。',
        urlPlatformsLabel: '支持',
        urlOcrTitle: '同时识别画面文字',
        urlOcrDesc: '需要额外下载视频；即使已有字幕也可开启，耗时更长。',
        urlNeedText: '请输入视频链接。',
        urlNoLink: '没有找到抖音、B站或 YouTube 链接。',
        urlPrivacy: '链接解析与媒体下载会访问对应平台；转写、清洗仍在本机完成。',
        optionsUrlLanguage: '字幕 / 语音语言',
        termsLabel: '专业术语（可选）',
        termsPlaceholder: '每行一个人名或术语；用 错词=>正确词 指定替换。\n例如：GitHub\n张珊=>张三\n机器学习',
        termsHelp: '在字幕和语音识别后的清洗阶段生效：修复错字、统一英文大小写；不会重新训练语音模型。',
        termsCount: '已设置 {n} 个词条/规则',
        termsEmpty: '未设置术语',
        diarizeTitle: '区分说话人（实验性）',
        diarizeDescLocal: '本地分离声音并整理成对话记录稿；首次会额外下载约 34 MB 模型。自动检测可能把一人拆成多个编号，已知人数时请填写预计人数。',
        diarizeDescUrl: '会额外下载音频来区分说话人；说话人只显示为编号，不会知道真实姓名。自动检测可能过度拆分，已知人数时请填写预计人数。',
        speakerLabel: 'speaker {n}',
        diarizeCount: '说话人 {n} 位',
        diarizationAutoHint: '自动说话人聚类可能把同一人拆成多个编号。如果人数已知，建议再次转写时填写「预计说话人数」，或使用下方 AI 校对按对话内容整理。',
        diarizeSpeakers: '预计说话人数',
        diarizeSpeakersAuto: '自动检测',
        diarizeSpeakersN: '{n} 人',
        'feature.localTitle': '只在本机处理',
        'feature.localDesc': '本地文件不会离开这台电脑；链接解析只访问对应平台。临时音视频在转写结束后删除。',
        'feature.speechTitle': '多平台字幕 / ASR',
        'feature.speechDesc': '抖音、B站、YouTube 链接优先取字幕；无字幕时自动下载音频，用本地 SenseVoice 兜底。可选区分说话人，整理成对话记录稿。',
        'feature.ocrTitle': '画面文字 OCR',
        'feature.ocrDesc': '定时抽帧识别课件、标题和字幕，自动跳过重复画面。',
        'feature.exportTitle': '清洗与导出',
        'feature.exportDesc': '自动整理字幕、去重和术语纠错，导出 Markdown、TXT、SRT 与 JSON。',
        'upload.errorUnsupported': '这个文件类型暂不支持。请选择常见的视频或音频文件。',
        'upload.errorTooLarge': '文件超过上限（{size}）。',
        'upload.errorEmpty': '请选择一个视频或音频文件。',
        runningTitle: '正在把视频变成文字',
        runningCancel: '取消转写',
        runningCancelling: '正在取消…',
        runningKeepOpen: '可以离开本页，任务会在本机继续运行；完成后会出现在“最近转写”中。',
        runningSegments: '已识别的语音片段',
        runningUploadTitle: '正在上传视频',
        runningUploadCancel: '取消上传',
        'announce.uploading': '正在上传 {name}',
        'announce.uploadPreparing': '上传完成，正在启动转写',
        'announce.progress': '{name}：{stage}',
        'announce.completed': '{name} 转写完成',
        'announce.failed': '{name} 转写未完成',
        'announce.cancelled': '{name} 转写已取消',
        'announce.urlSubmitting': '正在提交视频链接',
        stepPrepare: '准备素材',
        stepSpeech: '语音识别',
        stepOcr: '画面文字',
        stepFinalize: '整理成稿',
        stepLink: '解析链接',
        stepSubtitle: '字幕 / 语音',
        stepClean: '清洗成稿',
        stepSkipped: '已跳过',
        cancelledTitle: '转写已取消',
        cancelledDesc: '原视频已从任务目录移除。你可以重新选择一个文件开始。',
        failedTitle: '这次转写没有完成',
        failedHint: '你可以重新选择视频，或根据下面的提示处理后重试。',
        pickAgain: '重新选择视频',
        jobMetaDuration: '时长 {value}',
        jobMetaResolution: '{w} × {h}',
        jobMetaSize: '{value}',
        jobNoText: '正在等待第一段文字…',
        resultDone: '转写完成',
        resultMetaDuration: '时长 {value}',
        resultMetaLanguage: '语言 {value}',
        resultMetaWords: '{n} 字',
        resultMetaSpeech: '语音 {n} 句',
        resultMetaOcr: '画面 {n} 段',
        resultSourceChip: '来源：{value}',
        resultAuthorChip: '作者：{value}',
        resultCleaningSummary: '清洗：{details}',
        resultDialogueTitle: '对话记录',
        resultDialogueHint: '按 speaker 分组：同一 speaker 的连续内容合为一段，编号按首次出现顺序排列。',
        resultCopyAll: '复制全文',
        resultCopied: '已复制',
        resultCopyFailed: '复制失败',
        resultCopiedSpeech: '已复制',
        resultCopiedOcr: '已复制',
        resultExportMd: 'Markdown',
        resultExportSrt: 'SRT 字幕',
        resultExportTxt: 'TXT',
        resultExportJson: 'JSON',
        resultSpeechTitle: '语音文稿',
        resultScreenTitle: '画面文字',
        resultSpeechEmpty: '没有识别到语音内容。',
        resultOcrEmpty: '没有识别到画面文字。',
        resultOcrDisabled: '本次转写未启用画面文字识别。',
        resultOcrNoVideo: '这个文件没有画面，本次只转写了语音。',
        resultOcrFailed: '画面文字识别未完成。',
        resultSpeechHint: '按语音停顿整理成段；时间保留在逐句时间轴中。',
        resultTimelineHint: '时间来自语音停顿；句内时间按文字长度估算。',
        resultOcrHint: '仅展示画面文字发生变化的片段；相似画面已跳过。',
        resultOcrAdjusted: '视频较长，抽帧间隔已自动调整为 {n} 秒。',
        resultWarnings: '处理提示',
        resultNew: '再转一个',
        resultCopySpeech: '复制语音文稿',
        resultCopyDialogue: '复制对话记录',
        aiTitle: 'AI 校对',
        aiOptionTitle: '完成后自动 AI 校对（消耗 token）',
        aiOptionDesc: '转写完成后自动把文字稿（含时间戳、术语表和说话人编号）发给所选模型（默认跟随 DSH 当前配置），修正错词、专名，并结合上下文复核说话人：可纠正编号错配、合并被拆分的同一人，证据明确时也会新增匿名编号来拆分被合并的说话人。仅发送文字，不发送音视频；可在结果页检查、还原。',
        aiDescription: '把文稿、时间戳和术语表发给所选模型（默认跟随 DSH 当前配置），结合上下文修正错词、专名，并复核说话人编号：可纠正错配、合并被拆分的同一人，证据明确时也会新增匿名编号来拆分被合并的说话人。会消耗 token；模型可能改写文字或调整说话人，请检查。',
        aiButton: 'AI 校对文稿',
        aiWorking: 'AI 正在校对文稿…（会消耗 token）',
        aiInstructionsLabel: '给校对模型的补充要求（可选）',
        aiInstructionsPlaceholder: '例如：把“Dc”统一改为“DeepSeek”；说话人 1 是主持人，说话人 2 是受访者。',
        aiModelLabel: 'AI 校对模型',
        aiModelDefault: '跟随 DSH 默认模型（{name}）',
        aiModelDefaultPlain: '跟随 DSH 默认模型',
        aiModelHint: '列表来自 DSH 当前可调用的模型；调用所选模型会消耗对应 token。',
        aiModelUnavailable: '暂时无法读取 DSH 可调用模型列表，将使用 DSH 默认模型。',
        aiApplied: '已由 {model} 校对：修改 {changed} 句，说话人调整 {speakers} 句。',
        aiUsage: '用量：输入 {input} / 输出 {output} tokens',
        aiRevert: '还原 AI 校对前的文稿',
        aiReview: 'AI 校对可能改写原文或调整说话人编号，请核对关键信息后再导出。',
        aiNotes: '模型校对说明',
        aiRetry: '重新校对',
        aiFailed: 'AI 校对未完成，原文没有被修改。',
        aiCancelled: 'AI 校对已取消，原文没有被修改。',
        resultCopyOcr: '复制画面文字',
        resultCopiedLabel: '已复制',
        resultCopyFailedLabel: '复制失败',
        cleaningReplaced: '术语替换 {n} 处',
        cleaningDeduped: '去重 {n} 处',
        cleaningNoise: '去除噪声标注 {n} 处',
        cleaningTraditional: '繁→简',
        cleaningNormalized: '空白与标点已整理',
        copy: '复制',
        'warning.OCR_FAILED': '画面文字识别未完成。',
        'warning.NO_SPEECH': '未在音轨中检测到清晰语音。',
        'warning.NO_AUDIO': '这个文件没有音轨，结果仅来自画面文字。',
        'warning.NO_VIDEO': '这个文件没有画面，本次只转写了语音。',
        'warning.OCR_INTERVAL_ADJUSTED': '视频较长，画面抽帧间隔已自动调整。',
        'warning.SUBTITLES_FALLBACK': '没有可用的平台字幕，已使用本地 ASR 兜底。',
        'warning.DIARIZATION_FAILED': '说话人区分未完成，已保留普通文稿。',
        'platform.douyin': '抖音',
        'platform.bilibili': 'B站',
        'platform.youtube': 'YouTube',
        'source.local-file': '本地语音转写',
        'source.manual-subtitles': '平台字幕（人工/官方）',
        'source.auto-subtitles': '平台字幕（自动）',
        'source.asr-fallback': '本地 ASR 兜底',
        'error.UNKNOWN': '操作失败，请稍后重试。',
        'error.NETWORK_ERROR': '无法连接本机转写服务，请确认 DSH 正在运行。',
        'error.BUSY': '已达到同时转写上限，请等待其中一个任务完成或先取消一个正在进行的任务。',
        'error.AI_BUSY': '这篇文稿正在处理中，请等待完成或先取消后再试。',
        'error.NOT_FOUND': '找不到这条转写记录，可能已被删除。',
        'error.INVALID_REQUEST': '请求内容无效，请重试。',
        'error.REQUEST_TOO_LARGE': '请求内容过大。',
        'error.URL_REQUIRED': '请输入视频链接。',
        'error.URL_INVALID': '视频链接格式无效，请检查后重试。',
        'error.UNSUPPORTED_PLATFORM': '目前仅支持抖音、B站和 YouTube 的视频链接。',
        'error.URL_PROXY_INVALID': '代理地址无效，请检查插件配置中的 urlProxy。',
        'error.URL_RUNTIME_MISSING': '链接解析依赖不可用，本机尚未安装 yt-dlp 或 OpenCC 运行依赖。',
        'error.URL_RESOLVE_FAILED': '无法解析这个视频链接。请确认视频公开可见、链接有效，并检查网络或代理设置。',
        'error.DOUYIN_FETCH_FAILED': '抖音分享页暂时无法读取，可能链接已失效或受到风控限制。',
        'error.URL_DOWNLOAD_FAILED': '音视频素材下载失败，请稍后重试或检查网络/代理设置。',
        'error.URL_SUBTITLE_FETCH_FAILED': '平台字幕提取失败，将尝试本地 ASR 兜底。',
        'error.URL_WORKER_FAILED': '链接处理失败，请稍后重试。',
        'error.GLOSSARY_TOO_LONG': '术语表过长，请缩减到 20,000 字符以内。',
        'error.GLOSSARY_TOO_LARGE': '术语表词条太多，请缩减到 500 个以内。',
        'error.OCR_VIDEO_UNAVAILABLE': '没有可用于画面文字识别的视频文件。',
        'error.DIARIZATION_FAILED': '说话人区分没有完成，已保留普通文稿。',
        'error.DIARIZATION_NO_AUDIO': '没有可用的音轨，无法区分说话人。',
        'error.DIARIZATION_RUNTIME_MISSING': '无法加载本机的说话人分离运行时。',
        'error.DIARIZATION_MODEL_DOWNLOAD_FAILED': '说话人模型下载失败，请检查网络后重试。',
        'error.DIARIZATION_MODEL_VERIFY_FAILED': '说话人模型校验失败，请重试下载。',
        'error.AI_UNAVAILABLE': '当前没有可用的 DSH 模型服务，无法进行 AI 校对。',
        'error.AI_PROOFREAD_FAILED': 'AI 校对没有完成，原文没有被修改。请稍后重试。',
        'error.AI_OUTPUT_INVALID': '模型返回的校对结果不合规，已丢弃，原文没有被修改。',
        'error.AI_OUTPUT_TRUNCATED': '模型输出达到长度上限，校对结果不完整，已丢弃，原文没有被修改。',
        'error.AI_TEXT_TOO_LONG': '文稿太长，单次 AI 校对可能超出模型上下文。',
        'error.AI_TEXT_EMPTY': '没有可供 AI 校对的文稿。',
        'error.AI_NOT_READY': '转写尚未完成，暂时不能 AI 校对。',
        'error.AI_ALREADY_APPLIED': '这篇文稿已应用过 AI 校对，请先还原原文再试。',
        'error.AI_NOT_APPLIED': '这篇文稿没有可还原的 AI 校对结果。',
        'error.AI_PROOFREAD_CANCELLED': 'AI 校对已取消。',
        'error.UPLOAD_SESSION_NOT_FOUND': '上传会话已失效，请重新选择文件。',
        'error.UNSUPPORTED_MEDIA': '这个文件类型暂不支持。请选择常见的视频或音频文件。',
        'error.UPLOAD_TOO_LARGE': '文件超过本机允许的最大上传大小。',
        'error.UPLOAD_FAILED': '上传没有完成，请重试。',
        'error.UPLOAD_ABORTED': '上传已取消。',
        'error.UPLOAD_CANCELLED': '上传已取消。',
        'error.EMPTY_FILE': '文件是空的，请选择其他文件。',
        'error.INVALID_MEDIA': '无法读取这个视频，请确认文件完整且没有损坏。',
        'error.NO_MEDIA_STREAM': '这个文件里没有可用的视频或音频。',
        'error.NO_TRANSCRIBABLE_CONTENT': '没有检测到可转写的语音，而且画面文字识别未启用。',
        'error.PYTHON_MISSING': '找不到 Python 运行环境。请安装 Python 3.10 或更新版本，并确认 python 命令在 PATH 中。',
        'error.PYTHON_RUNTIME_INSTALL_FAILED': 'Python 运行时依赖自动安装没有成功。请检查网络和 Python / pip 后，点击页面上的「重试安装」。',
        'error.PYTHON_RUNTIME_INSTALLING': '首次运行所需的 Python 运行时依赖还在自动安装，请稍候再开始转写。',
        'error.MODEL_DOWNLOAD_FAILED': '语音模型下载失败，请检查网络后重试。',
        'error.MODEL_VERIFY_FAILED': '语音模型校验失败，请重试下载。',
        'error.ASR_RUNTIME_MISSING': '无法加载 DSH 内置的本地语音识别运行时。',
        'error.ASR_FAILED': '语音识别没有完成，请重试。',
        'error.OCR_UNAVAILABLE': '画面文字识别依赖不可用，本机尚未完成 OCR 运行环境安装。',
        'error.MEDIA_RUNTIME_MISSING': '视频解码依赖不可用，本机尚未完成媒体运行环境安装。',
        'error.CANCELLED': '任务已取消。',
        'error.INTERRUPTED': 'DSH 在任务完成前退出，请重新上传这个视频。',
        'error.PLUGIN_DISPOSED': '插件已停用，请重新打开视频转写页面。',
        'error.INVALID_FORMAT': '不支持这种导出格式。',
        'error.NOT_READY': '转写尚未完成，暂时无法导出。',
        'error.CANCEL_UNAVAILABLE': '当前阶段无法取消，请稍后再试。',
        'error.INTERNAL': '插件内部错误，请重试。',
        'error.COPY_FAILED': '复制失败，请手动选择文字复制。',
        'error.DELETE_FAILED': '暂时无法删除这条记录，请稍后再试。',
        commandLabel: 'Video to Text',
        commandDescription: '从视频转写记录中选择文稿，加入当前聊天草稿（不会自动发送）',
        pickerTitle: '从视频转写记录选择',
        pickerSubtitle: '选择已有文稿作为当前对话草稿的附件，不会自动发送。',
        pickerClose: '关闭',
        pickerLoading: '正在读取转写记录…',
        pickerLoadFailed: '无法读取转写记录',
        pickerLoadFailedHint: '请确认 DSH 仍在运行，然后重试。',
        pickerLoadNetwork: '无法连接视频转写服务，请确认 DSH 仍在运行。',
        pickerInvalidResponse: '转写记录列表的响应不完整，请重试。',
        pickerEmptyTitle: '还没有可用的转写文稿',
        pickerEmptyHint: '请先在「视频转文字」页面完成一次转写，再回来选择。',
        pickerSearchPlaceholder: '搜索文件名或文稿内容',
        pickerSearchEmptyTitle: '没有匹配的转写记录',
        pickerSearchEmptyHint: '换一个关键词，或清空搜索查看全部可用文稿。',
        pickerClearSearch: '清空搜索',
        pickerRefresh: '刷新列表',
        pickerRefreshing: '正在刷新…',
        pickerListLabel: '可用的转写文稿',
        pickerSelect: '选择 {name}',
        pickerSelectedCount: '已选择 {count} / {max} 条',
        pickerLimit: '一次最多选择 {max} 条转写记录。',
        pickerClearSelection: '清空选择',
        pickerConfirm: '加入当前对话',
        pickerConfirming: '正在获取文稿…',
        pickerCancelExport: '取消导出',
        pickerProgress: '正在获取 {current}/{total}：{name}',
        pickerAdded: '已将 {count} 条转写文稿加入当前对话草稿。',
        pickerCancelled: '已取消获取文稿。',
        pickerThisRecord: '这条记录',
        pickerCreated: '创建于 {time}',
        pickerCompleted: '完成于 {time}',
        pickerMetaSpeakers: '说话人 {n} 位',
        pickerSessionUnavailable: '当前对话已关闭或不可用，请重新打开对话后再试。',
        pickerSessionBusy: '当前对话正在提交或切换中，请稍候再试。',
        pickerExportNotFound: '找不到「{name}」的转写记录，它可能已被删除。',
        pickerExportNetwork: '获取「{name}」的文稿时网络连接失败，请确认 DSH 仍在运行。',
        pickerExportEmpty: '「{name}」的导出文稿为空，无法加入对话。',
        pickerExportInvalid: '「{name}」的导出内容不完整或格式异常，请重试。',
        pickerExportHttp: '获取「{name}」的文稿失败（HTTP {status}），请重试。',
        pickerExportFailed: '无法获取「{name}」的文稿：{reason}',
        pickerAttachFailed: '无法把文稿加入当前对话草稿，附件已清理，请重试。',
      },
      en: {
        panel: 'Video to text',
        pageTitle: 'Video to text',
        subtitle: 'Speech transcription · On-screen OCR · Local processing',
        privacy: 'On this device',
        modelReady: 'Speech model ready',
        modelMissing: 'First use downloads a ~240 MB model',
        loadingState: 'Loading transcription history…',
        loadFailed: 'Could not load transcription history',
        loadFailedHint: 'Make sure DSH is still running and try again.',
        retry: 'Retry',
        newJob: 'New transcription',
        recent: 'Recent transcriptions',
        recentCount: '{n}',
        delete: 'Delete',
        confirmDelete: 'Delete this record?',
        cancel: 'Cancel',
        deleting: 'Deleting…',
        dismiss: 'Dismiss message',
        'tab.all': 'Full text',
        'tab.timeline': 'Timeline',
        'tab.ocr': 'On-screen text',
        'lang.auto': 'Auto detect',
        'lang.zh': 'Chinese',
        'lang.en': 'English',
        'lang.yue': 'Cantonese',
        'lang.ja': 'Japanese',
        'lang.ko': 'Korean',
        'status.completed': 'Completed',
        'status.processing': 'In progress',
        'status.failed': 'Failed',
        'status.cancelled': 'Cancelled',
        'status.uploading': 'Uploading',
        'stage.uploading': 'Uploading to the local service…',
        'stage.probe': 'Reading video information…',
        'stage.extract_audio': 'Extracting the audio track…',
        'stage.model': 'Preparing the speech model…',
        'stage.modelWaiting': 'Waiting for another task to prepare the shared model…',
        'stage.modelWaitingDetail': 'This transcription will continue automatically when the model is ready — there is no need to download it again.',
        'stage.speech': 'Recognizing speech…',
        'stage.ocr': 'Recognizing on-screen text…',
        'stage.finalize': 'Shaping the transcript…',
        'stage.modelDetail': 'The first run downloads about 240 MB once.',
        'stage.audioDetail': 'Decoded {current} / {total}',
        'stage.speechDetail': 'Processed {current} / {total} · {count} segments',
        'stage.ocrDetail': 'Frames {current} / {total} · {blocks} text blocks',
        'stage.finalizeDetail': 'Combining speech and on-screen text into a clean transcript.',
        'stage.url_resolve': 'Resolving the video link…',
        'stage.subtitles': 'Fetching platform subtitles…',
        'stage.download_media': 'Downloading media…',
        'stage.urlResolveDetail': 'Reading the title, author and available subtitle tracks.',
        'stage.subtitlesDetail': 'Trying manual/official subtitles first, then automatic captions.',
        'stage.downloadDetail': 'Downloaded {done} / {total}',
        'stage.downloadAudioDetail': 'Downloading audio for local ASR fallback.',
        'stage.downloadVideoDetail': 'Downloading video for on-screen text recognition.',
        'stage.downloadDouyinDetail': 'Downloading the Douyin video before extracting audio.',
        'stage.downloadDone': 'Media download complete.',
        'stage.diarize': 'Separating speakers…',
        'stage.diarizeModel': 'Preparing speaker models…',
        'stage.diarizeModelWaiting': 'Waiting for another task to prepare speaker models…',
        'stage.diarizeModelWaitingDetail': 'Another task is preparing the shared models. This transcription will continue automatically when they are ready.',
        'stage.diarizeDetail': 'Analyzing voices locally and building a dialogue transcript; real names are not identified.',
        'stage.diarizeModelDetail': 'The first use downloads about 34 MB of local speaker models once.',
        eyebrow: 'On this device · Files & links',
        heroTitle: 'Turn everything in a video into text.',
        heroCopy: 'Upload a local video or paste a Douyin, Bilibili or YouTube link. Platform subtitles come first, local ASR is the fallback, and on-screen text recognition is optional.',
        uploadCta: 'Choose a video or audio file',
        uploadDrop: 'or drop a file here',
        uploadFormats: 'MP4, MOV, MKV, WebM, AVI, MP3, WAV and more · up to {size}',
        uploadFirstRun: 'The first transcription downloads a ~240 MB local speech model once.',
        pythonRuntimeInstalling: 'First run: installing the Python runtime dependencies…',
        pythonRuntimeInstallingHint: 'One-time setup. Preparing the Python packages needed for OCR and link processing; this notice disappears when it is done.',
        pythonRuntimeStageOcr: 'Installing OCR components',
        pythonRuntimeStageUrl: 'Installing link-processing components',
        pythonRuntimeFailed: 'Automatic Python runtime setup failed',
        pythonRuntimeRetry: 'Retry installation',
        pythonRuntimeRetryHint: 'Check your network and make sure Python 3.10+ with pip is available, then retry.',
        uploadModelReady: 'Speech model ready. Choose a file to start.',
        uploadDropActive: 'Release to start transcription',
        uploadBusy: 'The concurrent transcription limit ({max}) has been reached. Finish or cancel one of the running tasks before starting another.',
        uploadConcurrent: '{running} of {max} transcription slots are in use. You can add another task now.',
        newJobBusy: 'The current action is still in progress. Please wait before starting a new transcription.',
        viewUpload: 'View upload progress',
        viewActive: 'View the active task',
        uploadProcessing: 'Upload complete. Starting transcription…',
        uploadStarting: 'Uploading…',
        uploadPercent: '{percent}% uploaded',
        optionsTitle: 'Transcription options',
        optionsLanguage: 'Speech language',
        optionsOcr: 'Recognize on-screen text',
        optionsOcrDesc: 'Sample frames for captions, slides, and other visual text.',
        optionsOcrInterval: 'Frame interval',
        optionsSeconds: '{n} seconds',
        optionsOcrIntervalHint: 'Enter any value from 0.01 to 86400 seconds. With OCR off this only saves the setting; sampling starts when OCR is on. Smaller intervals and longer videos take much longer.',
        optionsNote: 'Local files use SenseVoice; links prefer platform subtitles and fall back to local ASR. On-screen text uses RapidOCR.',
        sourceLocal: 'Local file',
        sourceUrl: 'Video link',
        sourceModeLabel: 'Video source',
        urlInputLabel: 'Douyin, Bilibili or YouTube link',
        urlPlaceholder: 'Paste a video link, or share text containing one',
        urlSubmit: 'Resolve and transcribe',
        urlSubmitting: 'Resolving…',
        urlDetected: 'Detected {platform}',
        urlHint: 'Tries manual/official subtitles first, then automatic captions; if none are usable, downloads audio and falls back to local ASR.',
        urlPlatformsLabel: 'Supports',
        urlOcrTitle: 'Also recognize on-screen text',
        urlOcrDesc: 'Downloads the video as well, even when subtitles are available; this takes longer.',
        urlNeedText: 'Enter a video link.',
        urlNoLink: 'No Douyin, Bilibili or YouTube link was found.',
        urlPrivacy: 'Link resolution and media download contact the platform; transcription and cleaning still run on this device.',
        optionsUrlLanguage: 'Subtitle / speech language',
        termsLabel: 'Domain glossary (optional)',
        termsPlaceholder: 'One name or term per line; use wrong=>right to force a replacement.\ne.g. GitHub\nKubernets=>Kubernetes\nmachine learning',
        termsHelp: 'Applied while cleaning subtitles and ASR output: fixes misheard text and canonicalizes Latin casing. It does not retrain the speech model.',
        termsCount: '{n} terms / rules',
        termsEmpty: 'No glossary terms',
        diarizeTitle: 'Separate speakers (experimental)',
        diarizeDescLocal: 'Separates voices locally into a dialogue transcript; the first use downloads about 34 MB of models. Auto mode may split one person into several numbers; set the expected count when known.',
        diarizeDescUrl: 'Downloads audio if needed to separate voices. Speakers are numbered, not named. Auto mode may over-split; set the expected count when known.',
        speakerLabel: 'speaker {n}',
        diarizeCount: '{n} speakers',
        diarizationAutoHint: 'Automatic clustering can split one person into several numbers. If you know the count, set “Expected speakers” on the next transcription, or use AI proofreading below to tidy speaker labels from dialogue context.',
        diarizeSpeakers: 'Expected speakers',
        diarizeSpeakersAuto: 'Auto detect',
        diarizeSpeakersN: '{n}',
        'feature.localTitle': 'Stays on this device',
        'feature.localDesc': 'Local files never leave this computer; link resolution only contacts the platform. Temporary media is deleted when done.',
        'feature.speechTitle': 'Multi-platform subtitles / ASR',
        'feature.speechDesc': 'Douyin, Bilibili and YouTube links use subtitles first; without them, audio is downloaded and SenseVoice runs locally. Optional speaker separation turns the result into a dialogue transcript.',
        'feature.ocrTitle': 'On-screen OCR',
        'feature.ocrDesc': 'Samples frames to read slides, titles and captions, skipping repeated images.',
        'feature.exportTitle': 'Cleaning & export',
        'feature.exportDesc': 'Normalize subtitles, remove duplicates and apply glossary fixes; export Markdown, TXT, SRT and JSON.',
        'upload.errorUnsupported': 'This file type is not supported. Choose a common video or audio file.',
        'upload.errorTooLarge': 'The file is larger than the {size} limit.',
        'upload.errorEmpty': 'Choose a video or audio file.',
        runningTitle: 'Turning your video into text',
        runningCancel: 'Cancel transcription',
        runningCancelling: 'Cancelling…',
        runningKeepOpen: 'You can leave this page. The task continues locally and will appear under Recent transcriptions when done.',
        runningSegments: 'Speech recognized so far',
        runningUploadTitle: 'Uploading your video',
        runningUploadCancel: 'Cancel upload',
        'announce.uploading': 'Uploading {name}',
        'announce.uploadPreparing': 'Upload complete. Starting transcription.',
        'announce.progress': '{name}: {stage}',
        'announce.completed': '{name} transcription complete',
        'announce.failed': '{name} transcription failed',
        'announce.cancelled': '{name} transcription cancelled',
        'announce.urlSubmitting': 'Submitting the video link',
        stepPrepare: 'Prepare media',
        stepSpeech: 'Speech',
        stepOcr: 'On-screen text',
        stepFinalize: 'Finish transcript',
        stepLink: 'Resolve link',
        stepSubtitle: 'Subtitles / speech',
        stepClean: 'Clean & finish',
        stepSkipped: 'Skipped',
        cancelledTitle: 'Transcription cancelled',
        cancelledDesc: 'The source video was removed from the job directory. You can start again with another file.',
        failedTitle: 'This transcription could not finish',
        failedHint: 'Choose the video again, or fix the issue described below and retry.',
        pickAgain: 'Choose another video',
        jobMetaDuration: 'Duration {value}',
        jobMetaResolution: '{w} × {h}',
        jobMetaSize: '{value}',
        jobNoText: 'Waiting for the first words…',
        resultDone: 'Transcription complete',
        resultMetaDuration: 'Duration {value}',
        resultMetaLanguage: 'Language {value}',
        resultMetaWords: '{n} characters',
        resultMetaSpeech: '{n} speech cues',
        resultMetaOcr: '{n} visual blocks',
        resultSourceChip: 'Source: {value}',
        resultAuthorChip: 'By {value}',
        resultCleaningSummary: 'Cleaning: {details}',
        resultDialogueTitle: 'Dialogue transcript',
        resultDialogueHint: 'Grouped by speaker: consecutive words from the same person form one paragraph; numbers follow first appearance.',
        resultCopyAll: 'Copy full text',
        resultCopied: 'Copied',
        resultCopyFailed: 'Copy failed',
        resultCopiedSpeech: 'Copied',
        resultCopiedOcr: 'Copied',
        resultExportMd: 'Markdown',
        resultExportSrt: 'SRT subtitles',
        resultExportTxt: 'TXT',
        resultExportJson: 'JSON',
        resultSpeechTitle: 'Speech transcript',
        resultScreenTitle: 'On-screen text',
        resultSpeechEmpty: 'No speech was recognized.',
        resultOcrEmpty: 'No on-screen text was recognized.',
        resultOcrDisabled: 'On-screen text recognition was off for this transcription.',
        resultOcrNoVideo: 'This file has no picture; only speech was transcribed.',
        resultOcrFailed: 'On-screen text recognition did not finish.',
        resultSpeechHint: 'Grouped into paragraphs at speech pauses; timestamps remain in the timeline view.',
        resultTimelineHint: 'Times come from speech pauses; times within a segment are estimated from text length.',
        resultOcrHint: 'Only blocks where on-screen text changed are shown; similar frames are skipped.',
        resultOcrAdjusted: 'This video is long, so the frame interval was adjusted to {n} seconds.',
        resultWarnings: 'Processing notes',
        resultNew: 'New transcription',
        resultCopySpeech: 'Copy speech transcript',
        resultCopyDialogue: 'Copy dialogue transcript',
        aiTitle: 'AI proofread',
        aiOptionTitle: 'AI proofread after transcription (uses tokens)',
        aiOptionDesc: 'After transcription, sends the transcript text (timestamps, glossary and speaker labels) to the selected model (DSH default unless chosen) to fix misheard words and names and review speakers using the conversation context: it can correct mislabeled cues, merge labels that split one speaker, and add an anonymous label when strong evidence shows several voices were merged. Text only; review or revert the result afterwards.',
        aiDescription: 'Sends the transcript, timestamps and glossary to the selected model (DSH default unless chosen) to fix misheard words and names in context and review speaker labels: correct mislabeled cues, merge labels that split one speaker, and add an anonymous label when strong evidence shows several voices were merged. Consumes tokens; the model may rewrite wording or change speaker labels, so check the result.',
        aiButton: 'Proofread transcript with AI',
        aiWorking: 'AI is proofreading the transcript… (uses tokens)',
        aiInstructionsLabel: 'Optional instructions for the proofreading model',
        aiInstructionsPlaceholder: 'e.g. change “Dc” to “DeepSeek”; speaker 1 is the host and speaker 2 is the guest.',
        aiModelLabel: 'AI proofreading model',
        aiModelDefault: 'Follow DSH default ({name})',
        aiModelDefaultPlain: 'Follow DSH default',
        aiModelHint: 'Models are the ones DSH can currently call; the chosen model consumes its own tokens.',
        aiModelUnavailable: 'The list of DSH-callable models is unavailable right now; the DSH default will be used.',
        aiApplied: 'Proofread by {model}: {changed} cues changed, {speakers} speaker assignments adjusted.',
        aiUsage: 'Usage: {input} input / {output} output tokens',
        aiRevert: 'Restore the text before AI proofreading',
        aiReview: 'AI proofreading may rewrite wording or change speaker labels. Check important facts before exporting.',
        aiNotes: 'Model proofreading notes',
        aiRetry: 'Try proofreading again',
        aiFailed: 'AI proofreading did not finish; the original text was not changed.',
        aiCancelled: 'AI proofreading was cancelled; the original text was not changed.',
        resultCopyOcr: 'Copy on-screen text',
        resultCopiedLabel: 'Copied',
        resultCopyFailedLabel: 'Copy failed',
        cleaningReplaced: '{n} glossary replacements',
        cleaningDeduped: '{n} duplicates removed',
        cleaningNoise: '{n} noise cues removed',
        cleaningTraditional: 'traditional→simplified',
        cleaningNormalized: 'whitespace and punctuation normalized',
        copy: 'Copy',
        'warning.OCR_FAILED': 'On-screen text recognition did not finish.',
        'warning.NO_SPEECH': 'No clear speech was detected in the audio.',
        'warning.NO_AUDIO': 'This file has no audio track, so the transcript comes from on-screen text only.',
        'warning.NO_VIDEO': 'This file has no picture, so only the speech was transcribed.',
        'warning.OCR_INTERVAL_ADJUSTED': 'This video is long, so the frame sampling interval was adjusted.',
        'warning.SUBTITLES_FALLBACK': 'No platform subtitles were available; local ASR was used instead.',
        'warning.DIARIZATION_FAILED': 'Speaker separation did not finish; the regular transcript was kept.',
        'platform.douyin': 'Douyin',
        'platform.bilibili': 'Bilibili',
        'platform.youtube': 'YouTube',
        'source.local-file': 'local speech transcription',
        'source.manual-subtitles': 'platform subtitles (manual/official)',
        'source.auto-subtitles': 'platform subtitles (automatic)',
        'source.asr-fallback': 'local ASR fallback',
        'error.UNKNOWN': 'The operation failed. Please try again.',
        'error.NETWORK_ERROR': 'Could not reach the local transcription service. Check that DSH is running.',
        'error.BUSY': 'The concurrent transcription limit has been reached. Wait for one task to finish or cancel an active task first.',
        'error.AI_BUSY': 'This transcript is still being processed. Wait for it to finish or cancel it first.',
        'error.NOT_FOUND': 'That transcription record could not be found. It may have been deleted.',
        'error.INVALID_REQUEST': 'The request was invalid. Please try again.',
        'error.REQUEST_TOO_LARGE': 'The request is too large.',
        'error.URL_REQUIRED': 'Enter a video link.',
        'error.URL_INVALID': 'That video link is not valid. Check it and try again.',
        'error.UNSUPPORTED_PLATFORM': 'Only Douyin, Bilibili and YouTube links are supported.',
        'error.URL_PROXY_INVALID': 'The proxy URL is invalid. Check urlProxy in the plugin configuration.',
        'error.URL_RUNTIME_MISSING': 'Link intake dependencies are unavailable. Install the yt-dlp and OpenCC runtime dependencies on this device.',
        'error.URL_RESOLVE_FAILED': 'Could not resolve this video link. Check that it is public and valid, then check your network or proxy.',
        'error.DOUYIN_FETCH_FAILED': 'The Douyin share page could not be read. The link may be expired or rate-limited.',
        'error.URL_DOWNLOAD_FAILED': 'Media download failed. Try again later or check your network/proxy.',
        'error.URL_SUBTITLE_FETCH_FAILED': 'Platform subtitle extraction failed; local ASR fallback will be tried.',
        'error.URL_WORKER_FAILED': 'Link processing failed. Please try again.',
        'error.GLOSSARY_TOO_LONG': 'The glossary is too long. Keep it under 20,000 characters.',
        'error.GLOSSARY_TOO_LARGE': 'The glossary has too many entries. Keep it under 500.',
        'error.OCR_VIDEO_UNAVAILABLE': 'No video file is available for on-screen text recognition.',
        'error.DIARIZATION_FAILED': 'Speaker separation did not finish; the regular transcript was kept.',
        'error.DIARIZATION_NO_AUDIO': 'There is no usable audio track to separate speakers.',
        'error.DIARIZATION_RUNTIME_MISSING': 'The local speaker separation runtime could not be loaded.',
        'error.DIARIZATION_MODEL_DOWNLOAD_FAILED': 'The speaker models could not be downloaded. Check your connection and retry.',
        'error.DIARIZATION_MODEL_VERIFY_FAILED': 'The speaker models failed their integrity check. Try downloading them again.',
        'error.AI_UNAVAILABLE': 'No DSH model service is available, so AI proofreading is unavailable.',
        'error.AI_PROOFREAD_FAILED': 'AI proofreading did not finish; the original text was not changed. Please try again later.',
        'error.AI_OUTPUT_INVALID': 'The model returned an invalid proofreading result. It was discarded and the original text was not changed.',
        'error.AI_OUTPUT_TRUNCATED': 'The model output reached the length limit, so the proofreading result was incomplete. It was discarded and the original text was not changed.',
        'error.AI_TEXT_TOO_LONG': 'The transcript is too long for a single AI proofreading request.',
        'error.AI_TEXT_EMPTY': 'There is no transcript to proofread.',
        'error.AI_NOT_READY': 'The transcription is not complete yet. AI proofreading is not available.',
        'error.AI_ALREADY_APPLIED': 'AI proofreading has already been applied. Restore the original before trying again.',
        'error.AI_NOT_APPLIED': 'This record has no AI proofreading result to restore.',
        'error.AI_PROOFREAD_CANCELLED': 'AI proofreading was cancelled.',
        'error.UPLOAD_SESSION_NOT_FOUND': 'The upload session expired. Choose the file again.',
        'error.UNSUPPORTED_MEDIA': 'This file type is not supported. Choose a common video or audio file.',
        'error.UPLOAD_TOO_LARGE': 'The file is larger than the upload limit.',
        'error.UPLOAD_FAILED': 'The upload did not finish. Please try again.',
        'error.UPLOAD_ABORTED': 'The upload was cancelled.',
        'error.UPLOAD_CANCELLED': 'The upload was cancelled.',
        'error.EMPTY_FILE': 'The file is empty. Choose another file.',
        'error.INVALID_MEDIA': 'This video could not be read. Check that the file is complete and intact.',
        'error.NO_MEDIA_STREAM': 'This file has no usable video or audio stream.',
        'error.NO_TRANSCRIBABLE_CONTENT': 'No transcribable speech was found, and on-screen text recognition is off.',
        'error.PYTHON_MISSING': 'Python was not found. Install Python 3.10 or newer and make sure python is on PATH.',
        'error.PYTHON_RUNTIME_INSTALL_FAILED': 'Automatic Python runtime setup did not finish. Check your network and Python / pip, then click “Retry installation” on this page.',
        'error.PYTHON_RUNTIME_INSTALLING': 'The Python runtime is still being installed for the first run. Wait a moment before starting a transcription.',
        'error.MODEL_DOWNLOAD_FAILED': 'The speech model could not be downloaded. Check your connection and retry.',
        'error.MODEL_VERIFY_FAILED': 'The speech model failed its integrity check. Try downloading it again.',
        'error.ASR_RUNTIME_MISSING': 'The local speech recognizer bundled with DSH could not be loaded.',
        'error.ASR_FAILED': 'Speech recognition did not finish. Please try again.',
        'error.OCR_UNAVAILABLE': 'The OCR dependency is unavailable; the local OCR runtime has not been installed yet.',
        'error.MEDIA_RUNTIME_MISSING': 'The media decoder is unavailable; the local media runtime has not been installed yet.',
        'error.CANCELLED': 'The task was cancelled.',
        'error.INTERRUPTED': 'DSH exited before the task finished. Upload the video again.',
        'error.PLUGIN_DISPOSED': 'The plugin was disabled. Reopen Video to text to try again.',
        'error.INVALID_FORMAT': 'This export format is not supported.',
        'error.NOT_READY': 'The transcription is not complete yet, so it cannot be exported.',
        'error.CANCEL_UNAVAILABLE': 'This stage cannot be cancelled yet. Please try again shortly.',
        'error.INTERNAL': 'The plugin hit an internal error. Please try again.',
        'error.COPY_FAILED': 'Copy failed. Select the text and copy it manually.',
        'error.DELETE_FAILED': 'Could not delete this record. Please try again shortly.',
        commandLabel: 'Video to Text',
        commandDescription: 'Choose a transcript from Video to Text and add it to the current chat draft (not sent automatically)',
        pickerTitle: 'Choose a transcript',
        pickerSubtitle: 'Add existing transcripts as attachments to the current chat draft. Nothing is sent automatically.',
        pickerClose: 'Close',
        pickerLoading: 'Loading transcripts…',
        pickerLoadFailed: 'Could not load transcripts',
        pickerLoadFailedHint: 'Make sure DSH is still running and try again.',
        pickerLoadNetwork: 'Could not reach the video transcription service. Check that DSH is still running.',
        pickerInvalidResponse: 'The transcript list response was incomplete. Please try again.',
        pickerEmptyTitle: 'No transcripts are ready yet',
        pickerEmptyHint: 'Finish a transcription in Video to Text first, then come back and choose it.',
        pickerSearchPlaceholder: 'Search file names or transcript text',
        pickerSearchEmptyTitle: 'No matching transcripts',
        pickerSearchEmptyHint: 'Try another keyword, or clear the search to see every available transcript.',
        pickerClearSearch: 'Clear search',
        pickerRefresh: 'Refresh list',
        pickerRefreshing: 'Refreshing…',
        pickerListLabel: 'Available transcripts',
        pickerSelect: 'Select {name}',
        pickerSelectedCount: '{count} of {max} selected',
        pickerLimit: 'You can choose up to {max} transcripts at a time.',
        pickerClearSelection: 'Clear selection',
        pickerConfirm: 'Add to chat',
        pickerConfirming: 'Fetching transcripts…',
        pickerCancelExport: 'Cancel export',
        pickerProgress: 'Fetching {current}/{total}: {name}',
        pickerAdded: 'Added {count} transcripts to the current chat draft.',
        pickerCancelled: 'Transcript export cancelled.',
        pickerThisRecord: 'this record',
        pickerCreated: 'Created {time}',
        pickerCompleted: 'Completed {time}',
        pickerMetaSpeakers: 'Speakers: {n}',
        pickerSessionUnavailable: 'This chat is closed or unavailable. Reopen the chat and try again.',
        pickerSessionBusy: 'This chat is submitting or changing. Wait a moment and try again.',
        pickerExportNotFound: 'The transcription record for “{name}” could not be found. It may have been deleted.',
        pickerExportNetwork: 'Could not reach DSH while fetching “{name}”. Check that DSH is still running.',
        pickerExportEmpty: 'The export for “{name}” is empty, so it cannot be added to the chat.',
        pickerExportInvalid: 'The export for “{name}” is incomplete or has an unexpected format. Please try again.',
        pickerExportHttp: 'Could not fetch the transcript for “{name}” (HTTP {status}). Please try again.',
        pickerExportFailed: 'Could not fetch the transcript for “{name}”: {reason}',
        pickerAttachFailed: 'Could not add the transcripts to the chat draft. The attachments were cleaned up; please try again.',
      },
    }

    const CSS = `
.vt-root { height:100%; min-height:0; display:flex; flex-direction:column; overflow:hidden; box-sizing:border-box; background:var(--dsw-alias-bg-base); color:var(--dsw-alias-label-primary); font-family:inherit; font-size:14px; line-height:1.6; }
.vt-root * { box-sizing:border-box; }
.vt-root button, .vt-root select, .vt-root input, .vt-root textarea { font:inherit; }
.vt-root button { color:inherit; }
.vt-root a { color:inherit; text-decoration:none; }
.vt-root button:focus-visible, .vt-root a:focus-visible, .vt-root select:focus-visible, .vt-root [role="button"]:focus-visible, .vt-root [role="tab"]:focus-visible { outline:2px solid var(--dsw-alias-brand-primary); outline-offset:2px; }
.vt-sr { position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip:rect(0,0,0,0); white-space:nowrap; border:0; }
.vt-header { flex:none; border-bottom:1px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-base); padding:12px clamp(16px,3.5vw,36px); }
.vt-header-inner { width:100%; max-width:1200px; margin:0 auto; display:flex; align-items:center; gap:13px; min-width:0; }
.vt-brand-tile { flex:none; width:44px; height:44px; display:flex; align-items:center; justify-content:center; border-radius:14px; border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 20%,var(--dsw-alias-border-l1)); background:color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,var(--dsw-alias-bg-layer-1)); }
.vt-brand-copy { min-width:0; }
.vt-brand-copy h1 { margin:0; font-size:19px; line-height:27px; font-weight:650; letter-spacing:-.015em; }
.vt-brand-copy p { margin:1px 0 0; color:var(--dsw-alias-label-secondary); font-size:12px; line-height:19px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.vt-header-side { margin-left:auto; display:flex; align-items:center; justify-content:flex-end; flex-wrap:wrap; gap:7px; }
.vt-pill { display:inline-flex; align-items:center; gap:6px; min-height:28px; padding:3px 10px; border:1px solid var(--dsw-alias-border-l1); border-radius:999px; background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-secondary); font-size:11.5px; line-height:18px; font-weight:500; white-space:nowrap; }
.vt-pill-dot { flex:none; width:6px; height:6px; border-radius:50%; background:var(--dsw-alias-state-idle-primary); }
.vt-pill.is-ready { color:var(--dsw-alias-state-success-primary); border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 22%,var(--dsw-alias-border-l1)); }
.vt-pill.is-ready .vt-pill-dot { background:var(--dsw-alias-state-success-primary); }
.vt-pill.is-missing { color:var(--dsw-alias-state-warn-primary); border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 24%,var(--dsw-alias-border-l1)); }
.vt-pill.is-missing .vt-pill-dot { background:var(--dsw-alias-state-warn-primary); }
.vt-scroll { flex:1; min-height:0; overflow-y:auto; scrollbar-gutter:stable; }
.vt-body { max-width:1200px; margin:0 auto; padding:26px clamp(14px,3vw,32px) 50px; }
.vt-layout { display:grid; grid-template-columns:minmax(0,1fr) 290px; align-items:start; gap:24px; }
.vt-layout.no-history { grid-template-columns:minmax(0,1fr); max-width:980px; margin:0 auto; }
.vt-main { min-width:0; display:flex; flex-direction:column; gap:16px; }
.vt-main:focus { outline:none; }
.vt-card { background:var(--dsw-alias-bg-layer-1); border:1px solid var(--dsw-alias-border-l1); border-radius:20px; }
.vt-hero { position:relative; overflow:hidden; padding:clamp(22px,3.6vw,38px); border:1px solid var(--dsw-alias-border-l1); border-radius:24px; background:linear-gradient(135deg,color-mix(in srgb,var(--dsw-alias-brand-primary) 9%,var(--dsw-alias-bg-layer-1)) 0%,var(--dsw-alias-bg-layer-1) 48%,color-mix(in srgb,var(--dsw-alias-state-success-primary) 6%,var(--dsw-alias-bg-layer-1)) 100%); }
.vt-hero::before { content:""; position:absolute; right:-100px; top:-130px; width:330px; height:330px; border-radius:50%; background:color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,transparent); pointer-events:none; }
.vt-hero > * { position:relative; }
.vt-eyebrow { display:inline-flex; align-items:center; gap:6px; color:var(--dsw-alias-brand-primary); font-size:11.5px; line-height:20px; font-weight:650; letter-spacing:.06em; text-transform:uppercase; }
.vt-eyebrow::before { content:""; width:17px; height:2px; border-radius:2px; background:var(--dsw-alias-brand-primary); }
.vt-hero h2 { margin:9px 0 10px; font-size:clamp(25px,3.25vw,36px); line-height:1.26; font-weight:680; letter-spacing:-.025em; max-width:720px; }
.vt-hero-copy { margin:0; max-width:680px; color:var(--dsw-alias-label-secondary); font-size:13.5px; line-height:1.8; }
.vt-dropzone { width:100%; margin-top:22px; display:flex; align-items:center; gap:16px; padding:18px 20px; border:1.5px dashed color-mix(in srgb,var(--dsw-alias-brand-primary) 42%,var(--dsw-alias-border-l2)); border-radius:18px; background:color-mix(in srgb,var(--dsw-alias-bg-base) 82%,var(--dsw-alias-brand-primary) 4%); cursor:pointer; transition:border-color .15s,background .15s,transform .15s; text-align:left; }
.vt-dropzone:hover, .vt-dropzone.is-drag { border-color:var(--dsw-alias-brand-primary); background:color-mix(in srgb,var(--dsw-alias-bg-base) 76%,var(--dsw-alias-brand-primary) 8%); }
.vt-dropzone.is-drag { transform:translateY(-1px); }
.vt-dropzone.is-busy { cursor:not-allowed; opacity:.64; border-color:var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-base); transform:none; }
.vt-drop-icon { flex:none; width:56px; height:56px; display:flex; align-items:center; justify-content:center; border-radius:17px; color:var(--dsw-alias-brand-primary); border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 18%,var(--dsw-alias-border-l1)); background:color-mix(in srgb,var(--dsw-alias-brand-primary) 9%,var(--dsw-alias-bg-layer-1)); }
.vt-drop-copy { flex:1; min-width:0; display:flex; flex-direction:column; gap:3px; }
.vt-drop-title { font-size:15px; line-height:23px; font-weight:650; color:var(--dsw-alias-label-primary); }
.vt-drop-sub { font-size:12.5px; line-height:20px; color:var(--dsw-alias-label-secondary); }
.vt-drop-cta { flex:none; display:inline-flex; align-items:center; gap:6px; min-height:36px; padding:0 14px; border-radius:11px; background:var(--dsw-alias-brand-primary); color:var(--dsw-alias-bg-base); font-size:12.5px; font-weight:650; white-space:nowrap; }
.vt-source-switch { display:inline-flex; gap:4px; margin-top:18px; padding:4px; border:1px solid var(--dsw-alias-border-l1); border-radius:13px; background:color-mix(in srgb,var(--dsw-alias-bg-base) 86%,var(--dsw-alias-bg-layer-1)); max-width:100%; }
.vt-source-tab { display:inline-flex; align-items:center; justify-content:center; gap:6px; min-height:34px; padding:0 14px; border:0; border-radius:9px; background:transparent; color:var(--dsw-alias-label-secondary); font-size:12.5px; font-weight:600; cursor:pointer; white-space:nowrap; }
.vt-source-tab:hover:not(:disabled) { color:var(--dsw-alias-label-primary); background:var(--dsw-alias-bg-layer-2); }
.vt-source-tab.is-active { color:var(--dsw-alias-label-primary); background:var(--dsw-alias-bg-layer-1); box-shadow:0 0 0 1px var(--dsw-alias-border-l1); }
.vt-source-tab:disabled { opacity:.6; cursor:not-allowed; }
.vt-link-form { margin-top:14px; }
.vt-url-row { display:flex; align-items:center; gap:9px; padding:8px 8px 8px 13px; border:1.5px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 38%,var(--dsw-alias-border-l2)); border-radius:16px; background:var(--dsw-alias-bg-base); transition:border-color .15s,box-shadow .15s; }
.vt-url-row:focus-within { border-color:var(--dsw-alias-brand-primary); box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent); }
.vt-url-icon { flex:none; display:inline-flex; color:var(--dsw-alias-brand-primary); }
.vt-url-input { flex:1; min-width:0; height:38px; padding:0; border:0; outline:none; background:transparent; color:var(--dsw-alias-label-primary); font-size:13.5px; line-height:22px; }
.vt-url-input::placeholder { color:var(--dsw-alias-label-secondary); opacity:.85; }
.vt-url-input:disabled { opacity:.62; cursor:not-allowed; }
.vt-url-submit { flex:none; min-height:38px; padding:0 15px; border-radius:11px; }
.vt-url-platforms { display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin:10px 3px 0; }
.vt-url-platforms-label { color:var(--dsw-alias-label-secondary); font-size:11.5px; }
.vt-platform-chip { display:inline-flex; align-items:center; height:22px; padding:0 8px; border-radius:6px; border:1px solid transparent; background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-secondary); font-size:10.5px; line-height:18px; white-space:nowrap; }
.vt-platform-chip.is-active { color:var(--dsw-alias-brand-primary); background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,var(--dsw-alias-bg-layer-1)); border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 25%,var(--dsw-alias-border-l1)); font-weight:600; }
.vt-url-detected { display:inline-flex; align-items:center; gap:4px; margin-left:auto; color:var(--dsw-alias-state-success-primary); font-size:11.5px; font-weight:600; white-space:nowrap; }
.vt-url-notes { list-style:none; margin:12px 2px 0; padding:0; display:flex; flex-direction:column; gap:6px; }
.vt-url-notes li { display:flex; align-items:flex-start; gap:6px; color:var(--dsw-alias-label-secondary); font-size:11.5px; line-height:1.7; }
.vt-url-notes svg { flex:none; margin-top:3px; color:var(--dsw-alias-brand-primary); }
.vt-url-notes li:last-child svg { color:var(--dsw-alias-label-secondary); }
.vt-options { margin-top:18px; padding-top:17px; border-top:1px solid var(--dsw-alias-border-l1); display:flex; flex-wrap:wrap; align-items:flex-end; gap:13px 18px; }
.vt-options-title { width:100%; margin:0 0 -4px; color:var(--dsw-alias-label-secondary); font-size:11.5px; line-height:20px; font-weight:650; letter-spacing:.03em; }
.vt-field { display:flex; flex-direction:column; gap:5px; min-width:138px; }
.vt-field-label { color:var(--dsw-alias-label-secondary); font-size:11.5px; line-height:19px; font-weight:600; }
.vt-select-wrap { position:relative; display:block; }
.vt-select { appearance:none; -webkit-appearance:none; display:block; width:100%; min-width:138px; height:36px; padding:0 32px 0 11px; border:1px solid var(--dsw-alias-border-l2); border-radius:10px; background:var(--dsw-alias-bg-base); color:var(--dsw-alias-label-primary); font-size:12.5px; line-height:22px; cursor:pointer; }
.vt-input-number { display:block; width:100%; min-width:138px; height:36px; padding:0 11px; border:1px solid var(--dsw-alias-border-l2); border-radius:10px; background:var(--dsw-alias-bg-base); color:var(--dsw-alias-label-primary); font-size:12.5px; line-height:22px; }
.vt-input-number:disabled { opacity:.6; cursor:not-allowed; }
.vt-input-number:focus-visible { outline:2px solid var(--dsw-alias-brand-primary); outline-offset:2px; }
.vt-select:hover:not(:disabled) { border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 48%,var(--dsw-alias-border-l2)); }
.vt-select:disabled { opacity:.52; cursor:not-allowed; }
.vt-select-chev { position:absolute; right:10px; top:50%; transform:translateY(-50%); color:var(--dsw-alias-label-secondary); pointer-events:none; }
.vt-switch-field { display:flex; flex-direction:column; gap:5px; min-width:220px; flex:1 1 220px; }
.vt-switch-row { display:flex; align-items:center; gap:10px; min-height:36px; }
.vt-switch { flex:none; width:38px; height:22px; padding:0; position:relative; border-radius:999px; border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-layer-2); cursor:pointer; transition:background .15s,border-color .15s; }
.vt-switch-thumb { position:absolute; left:2px; top:2px; width:16px; height:16px; border-radius:50%; background:var(--dsw-alias-bg-base); box-shadow:0 1px 2px color-mix(in srgb,var(--dsw-alias-label-primary) 20%,transparent); transition:transform .15s; }
.vt-switch.is-on { background:var(--dsw-alias-brand-primary); border-color:var(--dsw-alias-brand-primary); }
.vt-switch.is-on .vt-switch-thumb { transform:translateX(16px); }
.vt-switch-desc { color:var(--dsw-alias-label-secondary); font-size:11.5px; line-height:18px; }
.vt-options-note { width:100%; margin:-2px 0 0; color:var(--dsw-alias-label-secondary); font-size:11.5px; line-height:18px; }
.vt-glossary { width:100%; margin-top:4px; padding-top:14px; border-top:1px dashed var(--dsw-alias-border-l1); display:flex; flex-direction:column; gap:6px; }
.vt-glossary-head { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:4px 10px; }
.vt-glossary-count { color:var(--dsw-alias-label-secondary); font-size:11px; line-height:18px; }
.vt-glossary-input { width:100%; min-height:72px; max-height:180px; resize:vertical; padding:9px 11px; border:1px solid var(--dsw-alias-border-l2); border-radius:10px; background:var(--dsw-alias-bg-base); color:var(--dsw-alias-label-primary); font-size:12.5px; line-height:1.65; }
.vt-glossary-input::placeholder { color:var(--dsw-alias-label-secondary); opacity:.86; }
.vt-glossary-input:disabled { opacity:.6; cursor:not-allowed; }
.vt-glossary-input:focus-visible { outline:2px solid var(--dsw-alias-brand-primary); outline-offset:2px; }
.vt-glossary-help { margin:0; color:var(--dsw-alias-label-secondary); font-size:11px; line-height:1.55; }
.vt-first-run { margin:13px 2px 0; display:flex; align-items:center; gap:6px; color:var(--dsw-alias-label-secondary); font-size:11.5px; line-height:19px; }
.vt-first-run svg { flex:none; color:var(--dsw-alias-brand-primary); }
.vt-first-run.is-ready svg { color:var(--dsw-alias-state-success-primary); }
.vt-banner { display:flex; align-items:flex-start; gap:8px; padding:10px 12px; border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 32%,var(--dsw-alias-border-l1)); border-radius:12px; background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 6%,var(--dsw-alias-bg-layer-1)); color:var(--dsw-alias-label-primary); font-size:12.5px; line-height:1.7; }
.vt-banner.is-warn { border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 36%,var(--dsw-alias-border-l1)); background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 6%,var(--dsw-alias-bg-layer-1)); }
.vt-banner.is-info { border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 26%,var(--dsw-alias-border-l1)); background:color-mix(in srgb,var(--dsw-alias-brand-primary) 5%,var(--dsw-alias-bg-layer-1)); }
.vt-banner-icon { flex:none; margin-top:2px; color:var(--dsw-alias-state-error-primary); }
.vt-banner.is-warn .vt-banner-icon { color:var(--dsw-alias-state-warn-primary); }
.vt-banner.is-info .vt-banner-icon { color:var(--dsw-alias-brand-primary); }
.vt-banner-copy { flex:1; min-width:0; overflow-wrap:anywhere; }
.vt-banner-action { flex:none; align-self:center; }
.vt-banner-close { flex:none; width:26px; height:26px; padding:0; display:inline-flex; align-items:center; justify-content:center; border:0; border-radius:7px; background:transparent; color:var(--dsw-alias-label-secondary); cursor:pointer; }
.vt-banner-close:hover { background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary); }
.vt-feature-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(210px,1fr)); gap:11px; }
.vt-layout:not(.no-history) .vt-feature-grid { grid-template-columns:repeat(2,minmax(0,1fr)); }
.vt-feature { display:flex; align-items:flex-start; gap:11px; padding:15px 15px 16px; border:1px solid var(--dsw-alias-border-l1); border-radius:16px; background:var(--dsw-alias-bg-layer-1); }
.vt-feature-icon { flex:none; width:34px; height:34px; display:flex; align-items:center; justify-content:center; border-radius:10px; color:var(--dsw-alias-brand-primary); background:color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,transparent); }
.vt-feature h3 { margin:0 0 2px; font-size:13px; line-height:21px; font-weight:650; }
.vt-feature p { margin:0; color:var(--dsw-alias-label-secondary); font-size:12px; line-height:1.65; }
.vt-btn { display:inline-flex; align-items:center; justify-content:center; gap:6px; min-height:35px; padding:0 12px; border:1px solid var(--dsw-alias-border-l2); border-radius:10px; background:var(--dsw-alias-bg-base); color:var(--dsw-alias-label-primary); font-size:12px; line-height:20px; font-weight:600; white-space:nowrap; cursor:pointer; text-decoration:none; transition:border-color .15s,background .15s,color .15s; }
.vt-btn:hover:not(:disabled) { border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 50%,var(--dsw-alias-border-l2)); color:var(--dsw-alias-brand-primary); background:color-mix(in srgb,var(--dsw-alias-brand-primary) 4%,var(--dsw-alias-bg-base)); }
.vt-btn:disabled { opacity:.5; cursor:not-allowed; }
.vt-btn.is-primary { background:var(--dsw-alias-brand-primary); border-color:var(--dsw-alias-brand-primary); color:var(--dsw-alias-bg-base); }
.vt-btn.is-primary:hover:not(:disabled) { color:var(--dsw-alias-bg-base); background:color-mix(in srgb,var(--dsw-alias-brand-primary) 90%,var(--dsw-alias-label-primary)); border-color:var(--dsw-alias-brand-primary); }
.vt-btn.is-ghost { border-color:transparent; background:transparent; color:var(--dsw-alias-label-secondary); }
.vt-btn.is-ghost:hover:not(:disabled) { color:var(--dsw-alias-label-primary); background:var(--dsw-alias-bg-layer-2); border-color:transparent; }
.vt-btn.is-danger { color:var(--dsw-alias-state-error-primary); border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 32%,var(--dsw-alias-border-l2)); background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 4%,var(--dsw-alias-bg-base)); }
.vt-btn.is-danger:hover:not(:disabled) { color:var(--dsw-alias-state-error-primary); border-color:var(--dsw-alias-state-error-primary); background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,var(--dsw-alias-bg-base)); }
.vt-btn.is-sm { min-height:29px; padding:0 9px; border-radius:8px; font-size:11.5px; }
.vt-btn.is-icon { width:31px; min-height:31px; padding:0; border-radius:8px; }
.vt-center { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:9px; min-height:280px; padding:32px 18px; text-align:center; color:var(--dsw-alias-label-secondary); }
.vt-center-icon { width:48px; height:48px; display:flex; align-items:center; justify-content:center; border-radius:15px; color:var(--dsw-alias-brand-primary); background:color-mix(in srgb,var(--dsw-alias-brand-primary) 9%,var(--dsw-alias-bg-layer-1)); border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 15%,var(--dsw-alias-border-l1)); }
.vt-center-icon.is-error { color:var(--dsw-alias-state-error-primary); background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 7%,var(--dsw-alias-bg-layer-1)); border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 20%,var(--dsw-alias-border-l1)); }
.vt-center h2 { margin:3px 0 0; color:var(--dsw-alias-label-primary); font-size:17px; line-height:26px; font-weight:650; }
.vt-center p { margin:0; max-width:470px; font-size:12.5px; line-height:1.75; }
.vt-spinner { animation:vt-spin .9s linear infinite; }
@keyframes vt-spin { to { transform:rotate(360deg); } }
@keyframes vt-pulse { 0%,100% { opacity:1; } 50% { opacity:.45; } }
.vt-history { position:sticky; top:0; display:flex; flex-direction:column; gap:9px; min-width:0; }
.vt-history-head { display:flex; align-items:center; gap:8px; padding:1px 2px 3px; }
.vt-history-head h2 { margin:0; font-size:12.5px; line-height:22px; font-weight:650; color:var(--dsw-alias-label-primary); }
.vt-history-count { display:inline-flex; align-items:center; min-width:20px; height:19px; padding:0 6px; border-radius:999px; background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-secondary); font-size:10.5px; }
.vt-history-head .vt-btn { margin-left:auto; }
.vt-history-list { display:flex; flex-direction:column; gap:7px; max-height:calc(100vh - 240px); overflow-y:auto; padding:1px; }
.vt-history-item { flex:none; border:1px solid var(--dsw-alias-border-l1); border-radius:14px; background:var(--dsw-alias-bg-layer-1); overflow:hidden; transition:border-color .15s,background .15s; }
.vt-history-item:hover { border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 32%,var(--dsw-alias-border-l1)); }
.vt-history-item.is-active { border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 48%,var(--dsw-alias-border-l1)); background:color-mix(in srgb,var(--dsw-alias-brand-primary) 5%,var(--dsw-alias-bg-layer-1)); }
.vt-history-row { display:flex; align-items:stretch; min-width:0; }
.vt-history-main { flex:1; min-width:0; display:flex; align-items:flex-start; gap:9px; padding:11px 5px 11px 11px; border:0; background:transparent; text-align:left; cursor:pointer; }
.vt-history-main:hover { background:color-mix(in srgb,var(--dsw-alias-brand-primary) 4%,transparent); }
.vt-history-main:disabled { opacity:.55; cursor:not-allowed; }
.vt-history-main:disabled:hover { background:transparent; }
.vt-history-icon { flex:none; width:29px; height:29px; display:flex; align-items:center; justify-content:center; border-radius:9px; color:var(--dsw-alias-brand-primary); background:color-mix(in srgb,var(--dsw-alias-brand-primary) 9%,transparent); }
.vt-history-copy { flex:1; min-width:0; display:flex; flex-direction:column; gap:2px; }
.vt-history-name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:12px; line-height:19px; font-weight:600; color:var(--dsw-alias-label-primary); }
.vt-history-meta { display:flex; align-items:center; flex-wrap:wrap; gap:3px 6px; color:var(--dsw-alias-label-secondary); font-size:11px; line-height:17px; }
.vt-state-dot { flex:none; width:6px; height:6px; border-radius:50%; background:var(--dsw-alias-state-idle-primary); }
.vt-state-dot.is-completed { background:var(--dsw-alias-state-success-primary); }
.vt-state-dot.is-processing { background:var(--dsw-alias-brand-primary); animation:vt-pulse 1.25s ease-in-out infinite; }
.vt-state-dot.is-failed { background:var(--dsw-alias-state-error-primary); }
.vt-history-time { margin-left:auto; white-space:nowrap; opacity:.85; }
.vt-history-delete { flex:none; align-self:flex-start; width:29px; height:29px; margin:7px 5px 0 0; display:inline-flex; align-items:center; justify-content:center; border:0; border-radius:8px; background:transparent; color:var(--dsw-alias-label-secondary); cursor:pointer; }
.vt-history-delete:hover { color:var(--dsw-alias-state-error-primary); background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent); }
.vt-history-confirm { display:flex; align-items:center; flex-wrap:wrap; gap:6px; padding:8px 10px 10px 12px; border-top:1px solid var(--dsw-alias-border-l1); color:var(--dsw-alias-label-secondary); font-size:11.5px; line-height:19px; }
.vt-history-confirm span { flex:1; min-width:90px; }
.vt-history-empty { padding:18px 14px; border:1px dashed var(--dsw-alias-border-l1); border-radius:14px; color:var(--dsw-alias-label-secondary); font-size:12px; text-align:center; }
.vt-job-top { display:flex; align-items:flex-start; flex-wrap:wrap; gap:12px 14px; min-width:0; }
.vt-file-tile { flex:none; width:44px; height:44px; display:flex; align-items:center; justify-content:center; border-radius:13px; color:var(--dsw-alias-brand-primary); border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 16%,var(--dsw-alias-border-l1)); background:color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,var(--dsw-alias-bg-layer-1)); }
.vt-job-heading { flex:1; min-width:170px; }
.vt-job-heading h2 { margin:0; font-size:18px; line-height:1.45; font-weight:650; letter-spacing:-.01em; overflow-wrap:anywhere; }
.vt-meta-row { display:flex; flex-wrap:wrap; align-items:center; gap:5px 6px; margin-top:6px; }
.vt-chip { display:inline-flex; align-items:center; gap:4px; min-height:22px; padding:2px 8px; border-radius:6px; background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-secondary); font-size:10.5px; line-height:16px; white-space:nowrap; }
.vt-chip.is-source { color:var(--dsw-alias-brand-primary); background:color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,var(--dsw-alias-bg-layer-2)); font-weight:600; }
.vt-source-url { display:flex; align-items:flex-start; gap:5px; margin:8px 1px 0; color:var(--dsw-alias-label-secondary); font-size:11px; line-height:1.6; overflow-wrap:anywhere; }
.vt-source-url svg { flex:none; margin-top:2px; color:var(--dsw-alias-brand-primary); }
.vt-job-actions { margin-left:auto; display:flex; flex-wrap:wrap; align-items:center; gap:7px; }
.vt-card-pad { padding:20px 22px 22px; }
.vt-progress-title { display:flex; align-items:flex-start; justify-content:space-between; gap:14px; }
.vt-progress-title h2 { margin:0; font-size:16px; line-height:26px; font-weight:650; }
.vt-progress-sub { margin:4px 0 0; color:var(--dsw-alias-label-secondary); font-size:12px; line-height:1.7; }
.vt-progress-num { flex:none; color:var(--dsw-alias-brand-primary); font-size:16px; line-height:26px; font-weight:650; font-variant-numeric:tabular-nums; }
.vt-progress-track { height:8px; margin-top:17px; border-radius:999px; background:var(--dsw-alias-bg-layer-2); overflow:hidden; }
.vt-progress-fill { height:100%; border-radius:inherit; background:linear-gradient(90deg,color-mix(in srgb,var(--dsw-alias-brand-primary) 72%,transparent),var(--dsw-alias-brand-primary)); transition:width .3s ease; }
.vt-progress-detail { display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:5px 14px; margin-top:8px; color:var(--dsw-alias-label-secondary); font-size:11.5px; line-height:18px; }
.vt-steps { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:7px; margin-top:19px; }
.vt-step { display:flex; align-items:center; gap:6px; min-width:0; padding:8px 8px; border:1px solid var(--dsw-alias-border-l1); border-radius:10px; color:var(--dsw-alias-label-secondary); background:var(--dsw-alias-bg-base); font-size:11.5px; line-height:18px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.vt-step-num { flex:none; width:18px; height:18px; display:flex; align-items:center; justify-content:center; border-radius:50%; border:1px solid var(--dsw-alias-border-l2); color:var(--dsw-alias-label-secondary); font-size:10px; line-height:15px; }
.vt-step.is-active { color:var(--dsw-alias-label-primary); border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 40%,var(--dsw-alias-border-l1)); background:color-mix(in srgb,var(--dsw-alias-brand-primary) 5%,var(--dsw-alias-bg-base)); }
.vt-step.is-active .vt-step-num { background:var(--dsw-alias-brand-primary); border-color:var(--dsw-alias-brand-primary); color:var(--dsw-alias-bg-base); }
.vt-step.is-done { color:var(--dsw-alias-state-success-primary); border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 25%,var(--dsw-alias-border-l1)); }
.vt-step.is-done .vt-step-num { color:var(--dsw-alias-state-success-primary); border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 45%,var(--dsw-alias-border-l1)); }
.vt-step.is-skipped { opacity:.52; }
.vt-partial { margin-top:17px; padding-top:15px; border-top:1px solid var(--dsw-alias-border-l1); }
.vt-partial h3 { margin:0 0 8px; color:var(--dsw-alias-label-secondary); font-size:11.5px; line-height:19px; font-weight:650; letter-spacing:.02em; }
.vt-partial-list { display:flex; flex-direction:column; gap:7px; }
.vt-partial-row { display:grid; grid-template-columns:48px minmax(0,1fr); align-items:start; gap:9px; color:var(--dsw-alias-label-primary); font-size:12.5px; line-height:1.7; }
.vt-partial-time { color:var(--dsw-alias-brand-primary); font-size:11px; line-height:22px; font-variant-numeric:tabular-nums; }
.vt-partial-text { overflow-wrap:anywhere; }
.vt-running-note { margin:0; display:flex; align-items:flex-start; gap:6px; color:var(--dsw-alias-label-secondary); font-size:11.5px; line-height:1.7; }
.vt-running-note svg { flex:none; margin-top:3px; }
.vt-upload-actions { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; margin-top:16px; }
.vt-history-note { margin:0; color:var(--dsw-alias-label-secondary); font-size:11.5px; line-height:1.7; }
.vt-result-head { padding:20px 22px 19px; }
.vt-result-done { display:inline-flex; align-items:center; gap:5px; color:var(--dsw-alias-state-success-primary); font-size:11.5px; line-height:19px; font-weight:650; }
.vt-result-head h2 { margin:5px 0 0; font-size:21px; line-height:1.4; font-weight:670; letter-spacing:-.015em; overflow-wrap:anywhere; }
.vt-result-actions { display:flex; flex-wrap:wrap; align-items:center; gap:7px; margin-top:15px; padding-top:14px; border-top:1px solid var(--dsw-alias-border-l1); }
.vt-result-actions .vt-spacer { flex:1; }
.vt-ai-card { margin:12px 0 16px; padding:14px 16px; border:1px dashed color-mix(in srgb,var(--dsw-alias-brand-primary) 35%,var(--dsw-alias-border-l2)); border-radius:14px; background:color-mix(in srgb,var(--dsw-alias-brand-primary) 4%,var(--dsw-alias-bg-layer-1)); display:flex; flex-direction:column; gap:8px; }
.vt-ai-head { display:flex; align-items:center; gap:6px; }
.vt-ai-head h3 { margin:0; font-size:12px; font-weight:650; color:var(--dsw-alias-label-primary); }
.vt-ai-model { margin-left:auto; color:var(--dsw-alias-label-secondary); font-size:10.5px; overflow-wrap:anywhere; }
.vt-ai-description { margin:0; color:var(--dsw-alias-label-secondary); font-size:11.5px; line-height:1.7; }
.vt-ai-working { display:flex; align-items:center; gap:8px; color:var(--dsw-alias-label-primary); font-size:12px; }
.vt-ai-status { display:flex; align-items:flex-start; gap:6px; margin:0; color:var(--dsw-alias-label-primary); font-size:12px; line-height:1.7; }
.vt-ai-status svg { flex:none; margin-top:3px; color:var(--dsw-alias-state-success-primary); }
.vt-ai-usage { margin:0; color:var(--dsw-alias-label-secondary); font-size:11px; }
.vt-ai-warning { display:flex; align-items:flex-start; gap:5px; margin:0; color:var(--dsw-alias-label-secondary); font-size:11px; line-height:1.6; }
.vt-ai-warning svg { flex:none; margin-top:2px; color:var(--dsw-alias-brand-primary); }
.vt-ai-notes { color:var(--dsw-alias-label-secondary); font-size:11.5px; line-height:1.65; }
.vt-ai-notes strong { color:var(--dsw-alias-label-primary); font-weight:650; }
.vt-ai-notes ul { margin:3px 0 0; padding-left:18px; }
.vt-ai-error { margin:0; color:var(--dsw-alias-state-error-primary); font-size:12px; line-height:1.7; }
.vt-ai-field { display:flex; flex-direction:column; gap:5px; }
.vt-ai-input { width:100%; min-height:54px; resize:vertical; padding:8px 10px; border:1px solid var(--dsw-alias-border-l2); border-radius:9px; background:var(--dsw-alias-bg-base); color:var(--dsw-alias-label-primary); font-size:12px; line-height:1.65; }
.vt-ai-input::placeholder { color:var(--dsw-alias-label-secondary); opacity:.86; }
.vt-ai-input:focus-visible { outline:2px solid var(--dsw-alias-brand-primary); outline-offset:2px; }
.vt-ai-actions { display:flex; justify-content:flex-end; flex-wrap:wrap; gap:6px; }
.vt-opt-wide { flex-basis:100%; width:100%; }
.vt-tabs { display:flex; align-items:center; gap:3px; width:max-content; max-width:100%; padding:4px; border:1px solid var(--dsw-alias-border-l1); border-radius:12px; background:var(--dsw-alias-bg-base); overflow-x:auto; }
.vt-tab { flex:none; display:inline-flex; align-items:center; justify-content:center; gap:6px; min-height:31px; padding:0 12px; border:0; border-radius:8px; background:transparent; color:var(--dsw-alias-label-secondary); font-size:12px; line-height:20px; font-weight:600; white-space:nowrap; cursor:pointer; }
.vt-tab:hover { color:var(--dsw-alias-label-primary); background:var(--dsw-alias-bg-layer-2); }
.vt-tab.is-active { color:var(--dsw-alias-label-primary); background:var(--dsw-alias-bg-layer-1); box-shadow:0 0 0 1px var(--dsw-alias-border-l1); }
.vt-tab-count { display:inline-flex; align-items:center; justify-content:center; min-width:17px; height:17px; padding:0 5px; border-radius:999px; background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-secondary); font-size:10px; line-height:15px; font-weight:500; }
.vt-doc-card { padding:22px 24px 25px; border-radius:18px; }
.vt-doc-section + .vt-doc-section { margin-top:24px; padding-top:22px; border-top:1px solid var(--dsw-alias-border-l1); }
.vt-doc-heading { display:flex; align-items:center; flex-wrap:wrap; gap:7px; margin:0 0 12px; }
.vt-doc-heading h3 { margin:0; font-size:12px; line-height:20px; font-weight:650; letter-spacing:.025em; color:var(--dsw-alias-label-secondary); }
.vt-doc-heading-icon { display:inline-flex; color:var(--dsw-alias-brand-primary); }
.vt-doc-heading .vt-btn { margin-left:auto; }
.vt-hint { margin:0 0 13px; color:var(--dsw-alias-label-secondary); font-size:11.5px; line-height:1.7; }
.vt-paragraph { margin:0; padding:9px 0; }
.vt-paragraph.has-speaker { display:grid; grid-template-columns:88px minmax(0,1fr); column-gap:15px; align-items:start; }
.vt-paragraph:first-of-type { padding-top:0; }
.vt-root .vt-speaker-tone-1 { --vt-speaker-hue:0deg; }
.vt-root .vt-speaker-tone-2 { --vt-speaker-hue:65deg; }
.vt-root .vt-speaker-tone-3 { --vt-speaker-hue:115deg; }
.vt-root .vt-speaker-tone-4 { --vt-speaker-hue:160deg; }
.vt-root .vt-speaker-tone-5 { --vt-speaker-hue:205deg; }
.vt-root .vt-speaker-tone-6 { --vt-speaker-hue:250deg; }
.vt-root .vt-speaker-tone-7 { --vt-speaker-hue:295deg; }
.vt-root .vt-speaker-tone-8 { --vt-speaker-hue:330deg; }
.vt-paragraph-speaker { justify-self:start; display:inline-flex; align-items:center; min-height:25px; padding:2px 9px 2px 8px; border-left:3px solid var(--dsw-alias-brand-primary); border-radius:0 6px 6px 0; background:color-mix(in srgb,var(--dsw-alias-brand-primary) 16%,var(--dsw-alias-bg-layer-2)); color:color-mix(in srgb,var(--dsw-alias-brand-primary) 42%,var(--dsw-alias-label-primary)); font-size:11.5px; line-height:19px; font-weight:700; letter-spacing:.01em; white-space:nowrap; filter:hue-rotate(var(--vt-speaker-hue,0deg)); }
.vt-paragraph-text { margin:0; color:var(--dsw-alias-label-primary); font-size:15px; line-height:1.9; white-space:pre-wrap; overflow-wrap:anywhere; }
.vt-speaker-label { display:inline-block; margin-right:3px; padding:1px 7px; border-radius:5px; background:color-mix(in srgb,var(--dsw-alias-brand-primary) 16%,var(--dsw-alias-bg-layer-2)); color:color-mix(in srgb,var(--dsw-alias-brand-primary) 42%,var(--dsw-alias-label-primary)); font-size:11.5px; font-weight:700; line-height:1.55; white-space:nowrap; vertical-align:baseline; filter:hue-rotate(var(--vt-speaker-hue,0deg)); }
.vt-ocr-list { display:flex; flex-direction:column; gap:0; }
.vt-ocr-item { padding:14px 0; border-top:1px dashed var(--dsw-alias-border-l1); }
.vt-ocr-item:first-child { padding-top:0; border-top:0; }
.vt-ocr-time { display:inline-flex; align-items:center; gap:5px; margin:0 0 5px; color:var(--dsw-alias-brand-primary); font-size:11px; line-height:18px; font-weight:600; font-variant-numeric:tabular-nums; }
.vt-ocr-text { margin:0; color:var(--dsw-alias-label-primary); font-size:14px; line-height:1.8; white-space:pre-wrap; overflow-wrap:anywhere; }
.vt-cue-list { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; }
.vt-cue { display:grid; grid-template-columns:92px minmax(0,1fr); gap:12px; padding:11px 0; border-top:1px solid var(--dsw-alias-border-l1); }
.vt-cue:first-child { padding-top:0; border-top:0; }
.vt-cue-time { padding-top:3px; color:var(--dsw-alias-brand-primary); font-size:11px; line-height:18px; font-weight:600; font-variant-numeric:tabular-nums; white-space:nowrap; }
.vt-cue-text { margin:0; color:var(--dsw-alias-label-primary); font-size:14px; line-height:1.8; overflow-wrap:anywhere; }
.vt-empty { padding:14px 2px 5px; color:var(--dsw-alias-label-secondary); font-size:12.5px; line-height:1.8; }
.vt-warning-list { margin:0; padding-left:18px; }
.vt-warning-list li { margin:0; }
.vt-result-extra { display:flex; flex-direction:column; gap:9px; }
.vt-footer-note { margin:8px 3px 0; display:flex; align-items:flex-start; gap:6px; color:var(--dsw-alias-label-secondary); font-size:11px; line-height:1.65; }
.vt-footer-note svg { flex:none; margin-top:2px; }
.vt-file-badge { display:inline-flex; align-items:center; justify-content:center; }
@media (max-width:1040px) {
  .vt-layout { grid-template-columns:minmax(0,1fr); }
  .vt-history { position:static; order:2; }
  .vt-history-list { max-height:none; display:grid; grid-template-columns:repeat(auto-fit,minmax(230px,1fr)); }
  .vt-layout.no-history { max-width:none; }
}
@media (max-width:760px) {
  .vt-header { padding:10px 14px; }
  .vt-brand-tile { width:38px; height:38px; border-radius:12px; }
  .vt-brand-copy h1 { font-size:17px; line-height:24px; }
  .vt-brand-copy p { font-size:11px; }
  .vt-header-side .vt-pill.is-model { display:none; }
  .vt-body { padding:17px 12px 36px; }
  .vt-hero { padding:21px 17px 19px; border-radius:20px; }
  .vt-hero h2 { font-size:26px; }
  .vt-source-switch { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); width:100%; }
  .vt-url-row { flex-wrap:wrap; padding:9px 10px; }
  .vt-url-input { flex:1 1 140px; }
  .vt-url-submit { width:100%; }
  .vt-url-detected { flex-basis:100%; margin-left:0; }
  .vt-glossary-input { min-height:84px; }
  .vt-dropzone { flex-direction:column; align-items:center; text-align:center; gap:11px; padding:20px 13px; }
  .vt-drop-copy { align-items:center; }
  .vt-drop-cta { width:100%; }
  .vt-options { align-items:stretch; gap:12px; }
  .vt-field { flex:1 1 130px; }
  .vt-select, .vt-select-wrap { min-width:0; width:100%; }
  .vt-switch-field { flex-basis:100%; }
  .vt-card-pad, .vt-result-head { padding:17px 15px; }
  .vt-doc-card { padding:17px 15px 20px; border-radius:16px; }
  .vt-steps { grid-template-columns:repeat(2,minmax(0,1fr)); }
  .vt-job-actions { width:100%; margin-left:0; }
  .vt-job-actions .vt-btn { flex:1; }
  .vt-result-head h2 { font-size:19px; }
  .vt-result-actions { gap:6px; }
  .vt-result-actions .vt-btn { flex:1 1 auto; }
  .vt-result-actions .vt-spacer { display:none; }
  .vt-tabs { width:100%; }
  .vt-tab { flex:1; padding:0 8px; }
  .vt-paragraph.has-speaker { grid-template-columns:74px minmax(0,1fr); column-gap:10px; }
  .vt-paragraph-speaker { min-height:24px; padding:2px 7px 2px 6px; font-size:11px; }
  .vt-paragraph-text { font-size:14.5px; line-height:1.85; }
  .vt-cue { grid-template-columns:76px minmax(0,1fr); gap:9px; }
  .vt-cue-text { font-size:13.5px; }
  .vt-ocr-text { font-size:13.5px; }
  .vt-doc-heading .vt-btn { margin-left:0; }
}
@media (max-width:430px) {
  .vt-brand-copy p { display:none; }
  .vt-hero h2 { font-size:24px; }
  .vt-hero-copy { font-size:13px; }
  .vt-drop-title { font-size:14px; }
  .vt-feature-grid, .vt-layout:not(.no-history) .vt-feature-grid { grid-template-columns:minmax(0,1fr); }
  .vt-cue { grid-template-columns:68px minmax(0,1fr); }
}
@media (prefers-reduced-motion:reduce) {
  .vt-root *, .vt-root *::before, .vt-root *::after { animation:none !important; transition:none !important; scroll-behavior:auto !important; }
}
    /* Visual refresh: quieter surfaces and a clearer reading hierarchy. */
    .vt-header { padding:11px clamp(16px,2.6vw,28px); }
    .vt-header-inner { max-width:1120px; gap:11px; }
    .vt-brand-tile { width:36px; height:36px; border:0; border-radius:10px; background:transparent; }
    .vt-brand-copy h1 { font-size:17px; line-height:24px; font-weight:660; letter-spacing:-.01em; }
    .vt-brand-copy p { margin-top:0; font-size:11.5px; line-height:18px; }
    .vt-header-side { gap:6px; }
    .vt-pill { min-height:26px; padding:2px 9px; border-color:var(--dsw-alias-border-l1); background:transparent; font-size:11px; }
    .vt-body { max-width:1120px; padding:22px clamp(16px,2.6vw,28px) 42px; }
    .vt-layout { grid-template-columns:minmax(0,1fr) 256px; gap:22px; }
    .vt-layout.no-history { max-width:900px; }
    .vt-main { gap:14px; }
    .vt-card { border-radius:16px; }
    .vt-source-panel, .vt-options-panel { padding:26px clamp(20px,2.8vw,30px) 24px; }
    .vt-intro { max-width:720px; }
    .vt-eyebrow { font-size:10.5px; line-height:18px; letter-spacing:.08em; font-weight:650; }
    .vt-eyebrow::before { width:14px; height:1.5px; }
    .vt-intro h2 { margin:8px 0; font-size:clamp(24px,2.9vw,32px); line-height:1.28; font-weight:680; letter-spacing:-.022em; }
    .vt-hero-copy { max-width:690px; font-size:13px; line-height:1.8; }
    .vt-source-switch { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:3px; width:100%; max-width:none; margin-top:22px; padding:3px; border:0; border-radius:12px; background:var(--dsw-alias-bg-layer-2); }
    .vt-source-tab { min-height:35px; border-radius:9px; font-size:12.5px; }
    .vt-source-tab.is-active { background:var(--dsw-alias-bg-base); box-shadow:0 1px 2px color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent); }
    .vt-dropzone { margin-top:14px; padding:18px 20px; gap:14px; border:1px dashed var(--dsw-alias-border-l2); border-radius:14px; background:var(--dsw-alias-bg-base); }
    .vt-dropzone:hover, .vt-dropzone.is-drag { border-color:var(--dsw-alias-brand-primary); background:color-mix(in srgb,var(--dsw-alias-brand-primary) 3%,var(--dsw-alias-bg-base)); }
    .vt-dropzone.is-drag { transform:none; }
    .vt-drop-icon { width:48px; height:48px; border:0; border-radius:12px; }
    .vt-drop-title { font-size:14px; }
    .vt-drop-sub { font-size:12px; }
    .vt-drop-cta { min-height:34px; padding:0 12px; border-radius:9px; }
    .vt-url-row { gap:8px; padding:6px 6px 6px 12px; border:1px solid var(--dsw-alias-border-l2); border-radius:12px; background:var(--dsw-alias-bg-base); }
    .vt-url-row:focus-within { border-color:var(--dsw-alias-brand-primary); box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,transparent); }
    .vt-url-input { height:36px; font-size:13px; }
    .vt-url-submit { min-height:36px; border-radius:9px; }
    .vt-url-notes { gap:4px; margin-top:10px; }
    .vt-url-notes li { font-size:11px; line-height:1.6; }
    .vt-panel-head { display:flex; align-items:center; justify-content:space-between; margin-bottom:14px; }
    .vt-panel-title { margin:0; font-size:14px; line-height:22px; font-weight:660; letter-spacing:-.005em; }
    .vt-options { margin-top:0; padding-top:0; border-top:0; display:flex; flex-direction:column; flex-wrap:nowrap; align-items:stretch; gap:14px; }
    .vt-field-grid { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:14px; align-items:start; }
    .vt-field { gap:6px; min-width:0; }
    .vt-field-label { color:var(--dsw-alias-label-primary); font-size:12px; line-height:18px; font-weight:600; }
    .vt-field-help { margin:0; color:var(--dsw-alias-label-secondary); font-size:11px; line-height:1.55; }
    .vt-select, .vt-input-number { width:100%; min-width:0; height:38px; border-radius:10px; font-size:12.5px; }
    .vt-select { padding-left:12px; }
    .vt-input-number { padding:0 12px; }
    .vt-toggle-list { display:flex; flex-direction:column; gap:8px; }
    .vt-options .vt-switch-field { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; column-gap:14px; row-gap:3px; flex:none; min-width:0; padding:12px 14px; border:1px solid var(--dsw-alias-border-l1); border-radius:12px; background:var(--dsw-alias-bg-base); }
    .vt-options .vt-switch-field > .vt-field-label { grid-column:1; grid-row:1; }
    .vt-options .vt-switch-field > .vt-switch-row { display:contents; }
    .vt-options .vt-switch-field .vt-switch { grid-column:2; grid-row:1 / span 2; justify-self:end; }
    .vt-options .vt-switch-field .vt-switch-desc { grid-column:1; grid-row:2; font-size:11px; line-height:1.65; }
    .vt-switch { width:36px; height:20px; }
    .vt-switch-thumb { left:2px; top:2px; width:14px; height:14px; }
    .vt-switch.is-on .vt-switch-thumb { transform:translateX(16px); }
    .vt-subfield { max-width:250px; margin:0 0 2px 12px; padding-left:12px; border-left:2px solid var(--dsw-alias-border-l1); }
    .vt-ai-config { display:flex; flex-direction:column; gap:12px; padding:14px; border:1px solid var(--dsw-alias-border-l1); border-radius:12px; background:var(--dsw-alias-bg-base); }
    .vt-ai-field { gap:6px; }
    .vt-ai-input { min-height:58px; border-radius:10px; }
    .vt-glossary { margin-top:0; padding-top:14px; border-top:1px solid var(--dsw-alias-border-l1); gap:6px; }
    .vt-glossary-input { min-height:76px; border-radius:10px; }
    .vt-glossary-count { font-size:10.5px; }
    .vt-options-note { display:none; }
    .vt-first-run { margin:0 2px; font-size:11px; }
    .vt-first-run.is-ready { display:none; }
    .vt-banner { padding:9px 11px; border-radius:10px; font-size:12px; }
    .vt-layout .vt-feature-grid,
    .vt-layout:not(.no-history) .vt-feature-grid { grid-template-columns:repeat(4,minmax(0,1fr)); gap:16px 22px; padding-top:16px; border-top:1px solid var(--dsw-alias-border-l1); }
    .vt-feature { align-items:center; gap:9px; padding:0; border:0; border-radius:0; background:transparent; }
    .vt-feature-icon { width:28px; height:28px; border-radius:8px; }
    .vt-feature h3 { margin:0 0 1px; font-size:11.5px; line-height:18px; font-weight:650; }
    .vt-feature p { display:none; }
    .vt-history { gap:10px; }
    .vt-history-head { gap:7px; padding:0 1px 1px; }
    .vt-history-head h2 { font-size:12px; line-height:20px; letter-spacing:.02em; }
    .vt-history-count { min-width:18px; height:18px; border:1px solid var(--dsw-alias-border-l1); background:transparent; font-size:10px; }
    .vt-history-head .vt-btn { min-height:26px; padding:0 5px; border:0; background:transparent; color:var(--dsw-alias-brand-primary); font-size:11.5px; }
    .vt-history-list { gap:6px; padding:0; }
    .vt-history-item { border:1px solid transparent; border-radius:12px; background:transparent; }
    .vt-history-item:hover { border-color:var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-layer-1); }
    .vt-history-item.is-active { border-color:var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-layer-1); box-shadow:inset 2px 0 0 var(--dsw-alias-brand-primary); }
    .vt-history-main { gap:8px; padding:9px 8px 9px 10px; }
    .vt-history-icon { width:27px; height:27px; border-radius:8px; }
    .vt-history-name { font-size:11.5px; }
    .vt-history-delete { margin:6px 4px 0 0; }
    .vt-history-empty { padding:16px 12px; border-radius:12px; font-size:11.5px; }
    .vt-card-pad, .vt-result-head { padding:20px 22px; }
    .vt-result-head h2 { margin-top:6px; font-size:20px; line-height:1.4; }
    .vt-result-done { padding:2px 8px; border-radius:999px; background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 9%,transparent); font-size:11px; font-weight:600; }
    .vt-result-head .vt-meta-row { gap:5px; }
    .vt-result-actions { gap:6px; margin-top:14px; padding-top:14px; }
    .vt-result-actions .vt-btn { min-height:32px; padding:0 10px; font-size:11.5px; }
    .vt-ai-card { margin:0; padding:16px 18px; gap:9px; border:1px solid var(--dsw-alias-border-l1); border-radius:16px; background:var(--dsw-alias-bg-layer-1); }
    .vt-ai-head h3 { font-size:13px; }
    .vt-ai-description { font-size:11.5px; }
    .vt-tabs { width:max-content; max-width:100%; gap:4px; padding:0; border:0; border-radius:0; background:transparent; }
    .vt-tab { min-height:34px; padding:0 12px; border:1px solid transparent; border-radius:9px; }
    .vt-tab.is-active { border-color:var(--dsw-alias-border-l1); box-shadow:0 1px 2px color-mix(in srgb,var(--dsw-alias-label-primary) 6%,transparent); }
    .vt-doc-card { padding:22px 24px 26px; border-radius:16px; }
    .vt-doc-heading { margin-bottom:10px; }
    .vt-doc-heading h3 { font-size:11.5px; letter-spacing:.04em; }
    .vt-hint { margin-bottom:12px; font-size:11px; }
    .vt-paragraph { padding:10px 0; }
    .vt-progress-title h2 { font-size:15px; }
    .vt-progress-num { font-size:19px; }
    .vt-progress-track { height:6px; }
    .vt-steps { gap:6px; margin-top:16px; }
    .vt-step { padding:7px 8px; border-radius:9px; }
    @media (max-width:1040px) {
      .vt-layout { grid-template-columns:minmax(0,1fr); }
      .vt-layout .vt-feature-grid, .vt-layout:not(.no-history) .vt-feature-grid { grid-template-columns:repeat(2,minmax(0,1fr)); gap:14px 20px; }
    }
    @media (max-width:760px) {
      .vt-header { padding:10px 14px; }
      .vt-source-panel, .vt-options-panel { padding:20px 16px 18px; }
      .vt-field-grid { grid-template-columns:minmax(0,1fr); }
      .vt-options .vt-switch-field { padding:11px 12px; }
      .vt-tab { flex:0 1 auto; padding:0 10px; }
      .vt-tabs { width:100%; }
      .vt-result-actions .vt-btn { min-height:32px; }
      .vt-card-pad, .vt-result-head { padding:17px 15px; }
      .vt-doc-card { padding:18px 15px 22px; }
    }
    @media (max-width:520px) {
      .vt-layout .vt-feature-grid, .vt-layout:not(.no-history) .vt-feature-grid { grid-template-columns:minmax(0,1fr); }
    }
    .vtp-backdrop { position:fixed; inset:0; z-index:3000; display:flex; align-items:center; justify-content:center; padding:24px; background:color-mix(in srgb,var(--dsw-alias-label-primary) 27%,transparent); color:var(--dsw-alias-label-primary); font-family:inherit; font-size:13px; line-height:1.6; }
    .vtp-backdrop * { box-sizing:border-box; }
    .vtp-backdrop button, .vtp-backdrop input { font-family:inherit; }
    .vtp-backdrop button { color:inherit; }
    .vtp-backdrop button:focus-visible, .vtp-backdrop input:focus-visible { outline:2px solid var(--dsw-alias-brand-primary); outline-offset:2px; }
    .vtp-dialog { width:min(780px,100%); max-height:min(88vh,800px); display:flex; flex-direction:column; overflow:hidden; border:1px solid var(--dsw-alias-border-l1); border-radius:18px; background:var(--dsw-alias-bg-layer-1); box-shadow:0 24px 70px color-mix(in srgb,var(--dsw-alias-label-primary) 20%,transparent); }
    .vtp-dialog:focus { outline:none; }
    .vtp-head { flex:none; display:flex; align-items:flex-start; gap:12px; padding:18px 22px 12px; }
    .vtp-heading { flex:1; min-width:0; }
    .vtp-heading h2 { margin:0; font-size:17px; line-height:26px; font-weight:650; letter-spacing:-.01em; }
    .vtp-heading p { margin:3px 0 0; color:var(--dsw-alias-label-secondary); font-size:12px; line-height:1.65; }
    .vtp-close { flex:none; width:30px; height:30px; padding:0; display:inline-flex; align-items:center; justify-content:center; border:0; border-radius:8px; background:transparent; color:var(--dsw-alias-label-secondary); cursor:pointer; }
    .vtp-close:hover:not(:disabled) { background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary); }
    .vtp-close:disabled { opacity:.45; cursor:not-allowed; }
    .vtp-body { flex:1; min-height:0; display:flex; flex-direction:column; gap:9px; padding:0 22px 12px; overflow:hidden; }
    .vtp-toolbar { flex:none; display:flex; align-items:center; gap:7px; }
    .vtp-search { flex:1; min-width:0; height:36px; padding:0 11px; border:1px solid var(--dsw-alias-border-l2); border-radius:10px; background:var(--dsw-alias-bg-base); color:var(--dsw-alias-label-primary); font-size:12.5px; line-height:22px; }
    .vtp-search::placeholder { color:var(--dsw-alias-label-secondary); opacity:.85; }
    .vtp-search:disabled { opacity:.6; cursor:not-allowed; }
    .vtp-scroll { flex:1; min-height:120px; overflow-y:auto; display:flex; flex-direction:column; }
    .vtp-list { display:flex; flex-direction:column; gap:7px; padding:2px; }
    .vtp-row { display:flex; align-items:flex-start; gap:10px; padding:10px 11px; border:1px solid var(--dsw-alias-border-l1); border-radius:12px; background:var(--dsw-alias-bg-base); cursor:pointer; }
    .vtp-row:hover { border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 35%,var(--dsw-alias-border-l1)); }
    .vtp-row.is-selected { border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 46%,var(--dsw-alias-border-l1)); background:color-mix(in srgb,var(--dsw-alias-brand-primary) 5%,var(--dsw-alias-bg-base)); }
    .vtp-row > input { flex:none; width:15px; height:15px; margin:3px 0 0; accent-color:var(--dsw-alias-brand-primary); }
    .vtp-row-copy { flex:1; min-width:0; display:flex; flex-direction:column; gap:2px; }
    .vtp-name { display:block; font-size:12.5px; line-height:20px; font-weight:600; overflow-wrap:anywhere; }
    .vtp-excerpt { display:-webkit-box; margin:0; color:var(--dsw-alias-label-secondary); font-size:11.5px; line-height:1.6; overflow:hidden; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow-wrap:anywhere; }
    .vtp-meta { display:flex; flex-wrap:wrap; gap:4px 6px; margin-top:3px; color:var(--dsw-alias-label-secondary); font-size:10.5px; line-height:17px; }
    .vtp-chip { padding:1px 6px; border-radius:5px; background:var(--dsw-alias-bg-layer-2); white-space:nowrap; }
    .vtp-alert { flex:none; display:flex; align-items:flex-start; gap:7px; padding:9px 10px; border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 32%,var(--dsw-alias-border-l1)); border-radius:10px; background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 6%,var(--dsw-alias-bg-base)); color:var(--dsw-alias-label-primary); font-size:12px; line-height:1.65; overflow-wrap:anywhere; }
    .vtp-alert-icon { flex:none; margin-top:2px; color:var(--dsw-alias-state-error-primary); }
    .vtp-alert-copy { flex:1; min-width:0; display:flex; flex-direction:column; align-items:flex-start; gap:5px; }
    .vtp-center { flex:1; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:7px; padding:26px 18px; text-align:center; color:var(--dsw-alias-label-secondary); }
    .vtp-center-icon { width:44px; height:44px; display:flex; align-items:center; justify-content:center; border-radius:13px; color:var(--dsw-alias-brand-primary); background:color-mix(in srgb,var(--dsw-alias-brand-primary) 9%,var(--dsw-alias-bg-layer-1)); border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 15%,var(--dsw-alias-border-l1)); }
    .vtp-center h3 { margin:2px 0 0; color:var(--dsw-alias-label-primary); font-size:14px; line-height:22px; font-weight:650; }
    .vtp-center p { margin:0; max-width:470px; font-size:12px; line-height:1.75; }
    .vtp-foot { flex:none; display:flex; align-items:center; flex-wrap:wrap; gap:8px 12px; padding:12px 22px; border-top:1px solid var(--dsw-alias-border-l1); }
    .vtp-foot-copy { flex:1 1 150px; min-width:0; display:flex; flex-direction:column; gap:1px; }
    .vtp-count { color:var(--dsw-alias-label-secondary); font-size:11.5px; line-height:1.6; }
    .vtp-hint { color:var(--dsw-alias-label-secondary); font-size:11px; line-height:1.55; overflow-wrap:anywhere; }
    .vtp-actions { margin-left:auto; display:flex; flex-wrap:wrap; justify-content:flex-end; gap:7px; }
    @media (max-width:560px) {
      .vtp-backdrop { padding:10px; }
      .vtp-dialog { max-height:94vh; }
      .vtp-head { padding:15px 15px 10px; }
      .vtp-body { padding:0 15px 10px; }
      .vtp-foot { padding:10px 15px; }
      .vtp-toolbar { flex-wrap:wrap; }
      .vtp-search { flex-basis:100%; }
      .vtp-actions { width:100%; }
      .vtp-actions .vt-btn { flex:1; }
    }
    @media (prefers-reduced-motion:reduce) {
      .vtp-backdrop *, .vtp-backdrop *::before, .vtp-backdrop *::after { animation:none !important; transition:none !important; }
    }
`

    function iconBase(size, children, className, strokeWidth) {
      return h('svg', {
        viewBox: '0 0 24 24', width: size || 18, height: size || 18, fill: 'none',
        stroke: 'currentColor', strokeWidth: strokeWidth || 1.8, strokeLinecap: 'round',
        strokeLinejoin: 'round', 'aria-hidden': true, focusable: false,
        className: className || undefined,
      }, children)
    }

    function PanelIcon(props) {
      const size = props && typeof props.size === 'number' ? props.size : 20
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: false,
      },
      h('rect', { x: 3.2, y: 4.4, width: 17.6, height: 12.4, rx: 3.4 }),
      h('path', { d: 'M9.7 7.9 14.3 10.6 9.7 13.3Z', fill: 'currentColor', stroke: 'none' }),
      h('path', { d: 'M5.2 20h8.2M16.2 20h2.6' }))
    }

    function BrandGlyph({ size = 36 }) {
      return h('svg', { viewBox: '0 0 36 36', width: size, height: size, 'aria-hidden': true, focusable: false, style: { display: 'block' } },
        h('rect', { x: 4, y: 5, width: 25, height: 17.6, rx: 5, fill: '#376BD6' }),
        h('path', { d: 'M11.4 9.6 17.3 12.9 11.4 16.2Z', fill: '#FFFFFF' }),
        h('rect', { x: 14.5, y: 16.2, width: 17.5, height: 15.3, rx: 4.2, fill: '#F8FBFF', stroke: '#2756B4', strokeWidth: 1.3 }),
        h('path', { d: 'M18.2 20.5h9.2M18.2 23.9h6.6', fill: 'none', stroke: '#2B64D8', strokeWidth: 1.9, strokeLinecap: 'round' }),
        h('path', { d: 'M18.2 27.4h8.1', fill: 'none', stroke: '#279B8E', strokeWidth: 1.9, strokeLinecap: 'round' }))
    }

    function UploadIcon({ size = 26 }) {
      return iconBase(size, [
        h('path', { key: 'a', d: 'M12 15V4M7.5 8.5 12 4l4.5 4.5' }),
        h('path', { key: 'b', d: 'M4.5 15.5v2.8A2.2 2.2 0 0 0 6.7 20.5h10.6a2.2 2.2 0 0 0 2.2-2.2v-2.8' }),
      ], undefined, 1.75)
    }

    function LinkIcon({ size = 18 }) {
      return iconBase(size, [
        h('path', { key: 'a', d: 'M10.2 13.8a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.4 1.4' }),
        h('path', { key: 'b', d: 'M13.8 10.2a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.4-1.4' }),
      ], undefined, 1.8)
    }

    function LockIcon({ size = 15 }) {
      return iconBase(size, [
        h('rect', { key: 'a', x: 5, y: 10.5, width: 14, height: 10, rx: 2.5 }),
        h('path', { key: 'b', d: 'M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5M12 14.5v2.2' }),
      ], undefined, 1.7)
    }

    function WaveIcon({ size = 18 }) {
      return iconBase(size, [
        h('path', { key: 'a', d: 'M4 10v4M8 6.5v11M12 9.2v5.6M16 4.6v14.8M20 9.5v5' }),
      ], undefined, 1.8)
    }

    function ScanIcon({ size = 18 }) {
      return iconBase(size, [
        h('path', { key: 'a', d: 'M4 8.2V5.8A1.8 1.8 0 0 1 5.8 4h2.4M15.8 4h2.4A1.8 1.8 0 0 1 20 5.8v2.4M20 15.8v2.4a1.8 1.8 0 0 1-1.8 1.8h-2.4M8.2 20H5.8A1.8 1.8 0 0 1 4 18.2v-2.4' }),
        h('path', { key: 'b', d: 'M7.5 9h9M7.5 12h6.7M7.5 15h8.2' }),
      ], undefined, 1.7)
    }

    function DocIcon({ size = 18 }) {
      return iconBase(size, [
        h('path', { key: 'a', d: 'M6.3 3.5h8l3.7 3.7v12.1a1.2 1.2 0 0 1-1.2 1.2H6.3a1.2 1.2 0 0 1-1.2-1.2V4.7a1.2 1.2 0 0 1 1.2-1.2Z' }),
        h('path', { key: 'b', d: 'M14.3 3.5v3.7h3.7M8.2 11h7.1M8.2 14.3h7.1M8.2 17.4h4.7' }),
      ], undefined, 1.65)
    }

    function DownloadIcon({ size = 14 }) {
      return iconBase(size, [
        h('path', { key: 'a', d: 'M12 4v11M7.5 10.8 12 15.3l4.5-4.5M5 19.5h14' }),
      ], undefined, 1.8)
    }

    function CopyIcon({ size = 14 }) {
      return iconBase(size, [
        h('rect', { key: 'a', x: 8.2, y: 8.2, width: 11, height: 11, rx: 2 }),
        h('path', { key: 'b', d: 'M15.6 8.2V6.7A1.7 1.7 0 0 0 13.9 5H6.7A1.7 1.7 0 0 0 5 6.7v7.2a1.7 1.7 0 0 0 1.7 1.7h1.5' }),
      ], undefined, 1.7)
    }

    function CheckIcon({ size = 14 }) {
      return iconBase(size, [h('path', { key: 'a', d: 'm5 12.5 4.2 4.2L19 6.8' })], undefined, 2)
    }

    function CheckCircleIcon({ size = 15 }) {
      return iconBase(size, [
        h('circle', { key: 'a', cx: 12, cy: 12, r: 8.8 }),
        h('path', { key: 'b', d: 'm8 12.2 2.7 2.7 5.3-5.5' }),
      ], undefined, 1.8)
    }

    function AlertIcon({ size = 16 }) {
      return iconBase(size, [
        h('path', { key: 'a', d: 'M10.3 4.6 2.9 17a1.6 1.6 0 0 0 1.4 2.4h15.4a1.6 1.6 0 0 0 1.4-2.4L13.7 4.6a1.95 1.95 0 0 0-3.4 0Z' }),
        h('path', { key: 'b', d: 'M12 9v4.3M12 16.7h.01' }),
      ], undefined, 1.7)
    }

    function InfoIcon({ size = 14 }) {
      return iconBase(size, [
        h('circle', { key: 'a', cx: 12, cy: 12, r: 8.8 }),
        h('path', { key: 'b', d: 'M12 11v5.2M12 7.8h.01' }),
      ], undefined, 1.8)
    }

    function PlusIcon({ size = 14 }) {
      return iconBase(size, [h('path', { key: 'a', d: 'M12 5v14M5 12h14' })], undefined, 2)
    }

    function TrashIcon({ size = 14 }) {
      return iconBase(size, [
        h('path', { key: 'a', d: 'M4.5 7.2h15M9.3 7.2V4.8h5.4v2.4M6.7 7.2l.8 12.1h9l.8-12.1M10 11v4.7M14 11v4.7' }),
      ], undefined, 1.65)
    }

    function XIcon({ size = 15 }) {
      return iconBase(size, [h('path', { key: 'a', d: 'm6.5 6.5 11 11M17.5 6.5l-11 11' })], undefined, 1.9)
    }

    function RefreshIcon({ size = 15 }) {
      return iconBase(size, [
        h('path', { key: 'a', d: 'M20 11a8.1 8.1 0 0 0-14.7-3.7L4 9M4 4v5h5M4 13a8.1 8.1 0 0 0 14.7 3.7L20 15M20 20v-5h-5' }),
      ], undefined, 1.8)
    }

    function Spinner({ size = 18 }) {
      return iconBase(size, [
        h('path', { key: 'a', d: 'M20.4 12a8.4 8.4 0 1 1-2.5-6' }),
      ], 'vt-spinner', 2)
    }

    function ChevronIcon({ size = 13 }) {
      return iconBase(size, [h('path', { key: 'a', d: 'm6.5 9 5.5 5.5L17.5 9' })], undefined, 1.9)
    }

    function FilmIcon({ size = 18 }) {
      return iconBase(size, [
        h('rect', { key: 'a', x: 3.5, y: 5, width: 17, height: 14, rx: 3 }),
        h('path', { key: 'b', d: 'M8 5v14M16 5v14M3.5 9.5H8M3.5 14.5H8M16 9.5h4.5M16 14.5h4.5' }),
      ], undefined, 1.65)
    }

    function ClockIcon({ size = 12 }) {
      return iconBase(size, [
        h('circle', { key: 'a', cx: 12, cy: 12, r: 8.8 }),
        h('path', { key: 'b', d: 'M12 7.3v5l3.1 1.8' }),
      ], undefined, 1.8)
    }

    function formatClock(value) {
      const total = Math.max(0, Math.floor(Number(value) || 0))
      const h = Math.floor(total / 3600)
      const m = Math.floor((total % 3600) / 60)
      const s = total % 60
      const mm = String(m).padStart(2, '0')
      const ss = String(s).padStart(2, '0')
      return h > 0 ? `${String(h).padStart(2, '0')}:${mm}:${ss}` : `${mm}:${ss}`
    }

    function formatBytes(value) {
      const bytes = Number(value) || 0
      if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`
      if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
      if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`
      return `${bytes} B`
    }

    function formatDate(value, lang) {
      if (!value) return ''
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return ''
      try {
        return new Intl.DateTimeFormat(lang === 'zh' ? 'zh-CN' : 'en', {
          month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
        }).format(date)
      } catch {
        return date.toLocaleString()
      }
    }

    function fmt(t, key, vars) {
      let text = t(key)
      if (vars && typeof vars === 'object') {
        for (const name of Object.keys(vars)) text = text.split(`{${name}}`).join(String(vars[name]))
      }
      return text
    }

    function fileExtension(name) {
      const lower = String(name || '').toLowerCase()
      const dot = lower.lastIndexOf('.')
      return dot >= 0 ? lower.slice(dot + 1) : ''
    }

    function isAudioName(name) {
      return AUDIO_EXTENSIONS.has(fileExtension(name))
    }

    function fileStem(name) {
      return String(name || 'video').replace(/\.[A-Za-z0-9]{1,8}$/u, '')
    }

    function localizedError(error, t) {
      const code = error && typeof error.code === 'string' ? error.code : 'UNKNOWN'
      const detail = error && typeof error.message === 'string' ? error.message.trim() : ''
      // Invalid-output errors carry the concrete validation failure (truncated
      // output, duplicate cue index, text loss, ...). Keep that detail instead
      // of collapsing every case into a misleading generic toast.
      if (code === 'AI_OUTPUT_INVALID' && detail) return detail
      const mapped = t('error.' + code)
      if (mapped && mapped !== 'error.' + code) return mapped
      if (detail) return detail
      return t('error.UNKNOWN')
    }

    function localizedWarning(warning, t) {
      if (!warning || typeof warning !== 'object') return ''
      const mapped = warning.code ? t('warning.' + warning.code) : ''
      if (mapped && mapped !== 'warning.' + warning.code) return mapped
      return warning.message || ''
    }

    function languageLabel(code, t) {
      const key = 'lang.' + (code || 'auto')
      const value = t(key)
      return value === key ? (code || t('lang.auto')) : value
    }

    function StageSteps({ job, t }) {
      const isUrlJob = job?.source?.kind === 'url'
      const labels = isUrlJob
        ? [t('stepLink'), t('stepSubtitle'), t('stepOcr'), t('stepClean')]
        : [t('stepPrepare'), t('stepSpeech'), t('stepOcr'), t('stepFinalize')]
      const stage = job?.stage || 'uploading'
      let current = 0
      if (isUrlJob) {
        if (stage === 'url_resolve') current = 0
        else if (['subtitles', 'download_media', 'extract_audio', 'model', 'speech', 'diarize'].includes(stage)) current = 1
        else if (stage === 'ocr') current = 2
        else if (stage === 'finalize') current = 3
        else if (stage === 'done') current = 4
      } else {
        if (['speech', 'diarize'].includes(stage)) current = 1
        else if (stage === 'ocr') current = 2
        else if (stage === 'finalize') current = 3
        else if (stage === 'done') current = 4
      }
      const skipped = isUrlJob
        ? [false, false, !job?.options?.ocr || (job?.media && job.media.hasVideo === false), false]
        : [
            false,
            job?.media && job.media.hasAudio === false,
            !job?.options?.ocr || (job?.media && job.media.hasVideo === false),
            false,
          ]
      return h('div', { className: 'vt-steps', 'aria-hidden': true },
        labels.map((label, index) => {
          const state = skipped[index] ? 'is-skipped' : index < current ? 'is-done' : index === current ? 'is-active' : ''
          return h('div', { key: label, className: `vt-step ${state}`.trim() },
            h('span', { className: 'vt-step-num' }, index < current && !skipped[index] ? h(CheckIcon, { size: 11 }) : String(index + 1)),
            h('span', null, skipped[index] ? `${label} · ${t('stepSkipped')}` : label))
        }))
    }

    function MetaChips({ job, t, lang }) {
      const chips = []
      if (job.source?.kind === 'url' && job.source.platform) chips.push(platformLabel(job.source.platform, t))
      if (job.media?.duration) chips.push(fmt(t, 'jobMetaDuration', { value: formatClock(job.media.duration) }))
      if (job.media?.width && job.media?.height) chips.push(fmt(t, 'jobMetaResolution', { w: job.media.width, h: job.media.height }))
      if (job.fileSize) chips.push(fmt(t, 'jobMetaSize', { value: formatBytes(job.fileSize) }))
      return h('div', { className: 'vt-meta-row' },
        chips.map((text, index) => h('span', { key: index, className: 'vt-chip' }, text)))
    }

    function stageDetail(job, t) {
      const progress = job?.progress || {}
      if (progress.waiting) {
        if (progress.stage === 'model') return t('stage.modelWaitingDetail')
        if (progress.stage === 'diarize') return t('stage.diarizeModelWaitingDetail')
      }
      switch (progress.stage) {
        case 'url_resolve':
          return t('stage.urlResolveDetail')
        case 'subtitles':
          return t('stage.subtitlesDetail')
        case 'download_media': {
          const downloaded = Number(progress.downloadedBytes) || 0
          const total = Number(progress.totalBytes) || 0
          if (total > 0) return fmt(t, 'stage.downloadDetail', { done: formatBytes(downloaded), total: formatBytes(total) })
          if (downloaded > 0) return formatBytes(downloaded)
          if (progress.kind === 'audio') return t('stage.downloadAudioDetail')
          if (progress.kind === 'video') return t('stage.downloadVideoDetail')
          if (progress.kind === 'douyin') return t('stage.downloadDouyinDetail')
          return t('stage.downloadAudioDetail')
        }
        case 'extract_audio':
          return fmt(t, 'stage.audioDetail', { current: formatClock(progress.currentSeconds), total: formatClock(progress.durationSeconds) })
        case 'model':
          if (progress.asset && progress.assetBytes) {
            return `${progress.asset} · ${formatBytes(progress.assetGot)} / ${formatBytes(progress.assetBytes)}`
          }
          return t('stage.modelDetail')
        case 'speech':
          return fmt(t, 'stage.speechDetail', {
            current: formatClock((progress.processedSamples || 0) / 16000),
            total: formatClock((progress.totalSamples || 0) / 16000),
            count: progress.segments || (job.segments || []).length,
          })
        case 'diarize':
          if (progress.phase === 'model') {
            if (progress.asset && progress.assetBytes) {
              return `${progress.asset} · ${formatBytes(progress.assetGot)} / ${formatBytes(progress.assetBytes)}`
            }
            return t('stage.diarizeModelDetail')
          }
          return t('stage.diarizeDetail')
        case 'ocr': {
          const text = fmt(t, 'stage.ocrDetail', {
            current: progress.current || 0, total: progress.total || 0, blocks: progress.blocks || 0,
          })
          return progress.adjusted ? `${text} · ${fmt(t, 'resultOcrAdjusted', { n: progress.intervalSeconds })}` : text
        }
        case 'finalize':
          return t('stage.finalizeDetail')
        default:
          return ''
      }
    }

    function stageLabel(job, t) {
      const stage = job?.progress?.stage || job?.stage || 'uploading'
      if (job?.progress?.waiting) {
        if (stage === 'model') return t('stage.modelWaiting')
        if (stage === 'diarize') return t('stage.diarizeModelWaiting')
      }
      if (stage === 'diarize' && job?.progress?.phase === 'model') return t('stage.diarizeModel')
      const key = 'stage.' + stage
      const value = t(key)
      return value === key ? '' : value
    }

    function visibleSpeakerCount(job) {
      const speakers = new Set()
      for (const key of ['paragraphs', 'cues']) {
        for (const item of Array.isArray(job && job[key]) ? job[key] : []) {
          const value = item && item.speaker
          if (value === undefined || value === null || value === '') continue
          const number = Number(value)
          if (Number.isFinite(number)) speakers.add(number)
        }
      }
      return speakers.size
    }

    function speakerToneClass(value) {
      if (value === undefined || value === null || value === '') return ''
      const number = Number(value)
      if (!Number.isInteger(number) || number < 1) return ''
      return ` vt-speaker-tone-${((number - 1) % SPEAKER_TONE_COUNT) + 1}`
    }

    function clipboardText(job, t, scope, lang) {
      const parts = []
      const includeSpeech = !scope || scope === 'all' || scope === 'speech'
      const includeOcr = !scope || scope === 'all' || scope === 'ocr'
      const heading = title => lang === 'zh' ? `【${title}】` : `[${title}]`
      const dialogue = visibleSpeakerCount(job) > 1
      if (scope === 'all') parts.push(fileStem(job.fileName), '')
      if (includeSpeech) {
        if (scope === 'all') parts.push(heading(dialogue ? t('resultDialogueTitle') : t('resultSpeechTitle')))
        const paragraphs = Array.isArray(job.paragraphs) ? job.paragraphs : []
        if (paragraphs.length > 0) {
          paragraphs.forEach(paragraph => {
            const speaker = dialogue && paragraph.speaker !== undefined && paragraph.speaker !== null && paragraph.speaker !== ''
              ? `${fmt(t, 'speakerLabel', { n: paragraph.speaker })}: `
              : ''
            parts.push(`${speaker}${paragraph.text}`)
          })
        } else {
          parts.push(t('resultSpeechEmpty'))
        }
        parts.push('')
      }
      if (includeOcr) {
        if (scope === 'all') parts.push(heading(t('resultScreenTitle')))
        const blocks = Array.isArray(job.ocr?.blocks) ? job.ocr.blocks : []
        if (blocks.length > 0) {
          blocks.forEach(block => {
            parts.push(`[${formatClock(block.start)} – ${formatClock(block.end)}]`)
            parts.push(block.text)
            parts.push('')
          })
        } else {
          parts.push(job.ocr?.hasVideo === false ? t('resultOcrNoVideo') : job.ocr?.enabled === false ? t('resultOcrDisabled') : job.ocr?.error ? t('resultOcrFailed') : t('resultOcrEmpty'))
          parts.push('')
        }
      }
      return parts.join('\n').trim()
    }

    function detectLinkPlatform(raw) {
      const text = String(raw || '').trim()
      if (!text) return null
      if (/youtu\.be|youtube\.com/i.test(text)) return 'youtube'
      if (/bilibili\.com|b23\.tv|bili2233\.cn/i.test(text) || /\bBV[0-9A-Za-z]{10}\b/.test(text)) return 'bilibili'
      if (/douyin\.com|iesdouyin\.com/i.test(text) || /(?<!\d)\d{16,}(?!\d)/.test(text)) return 'douyin'
      return null
    }

    function platformLabel(platform, t) {
      const key = 'platform.' + (platform || '')
      const value = t(key)
      return value === key ? String(platform || '') : value
    }

    function sourceDisplay(job, t) {
      const source = job && job.source
      if (!source || source.kind !== 'url') return t('source.local-file')
      const key = 'source.' + (source.transcriptKind || 'asr-fallback')
      const method = t(key)
      return `${platformLabel(source.platform, t)} · ${method === key ? t('source.local-file') : method}`
    }

    function cleaningSummary(job, t) {
      const cleaning = job && job.cleaning
      if (!cleaning) return ''
      const parts = []
      if (cleaning.traditionalToSimplified) parts.push(t('cleaningTraditional'))
      if (cleaning.replacements) parts.push(fmt(t, 'cleaningReplaced', { n: cleaning.replacements }))
      if (cleaning.deduped) parts.push(fmt(t, 'cleaningDeduped', { n: cleaning.deduped }))
      if (cleaning.removedNoise) parts.push(fmt(t, 'cleaningNoise', { n: cleaning.removedNoise }))
      return parts.length > 0 ? parts.join(' · ') : t('cleaningNormalized')
    }

    function aiModelValue(provider, model) {
      return provider && model ? JSON.stringify([String(provider), String(model)]) : ''
    }

    function parseAiModelValue(value) {
      if (typeof value !== 'string' || !value) return null
      try {
        const parsed = JSON.parse(value)
        if (Array.isArray(parsed) && parsed.length === 2 && typeof parsed[0] === 'string' && typeof parsed[1] === 'string' && parsed[0] && parsed[1]) {
          return { provider: parsed[0], model: parsed[1] }
        }
      } catch { /* treat as the DSH default */ }
      return null
    }

    function resolveSelectedAiModel(prefs, server) {
      const parsed = parseAiModelValue(prefs?.aiModel)
      if (!parsed) return null
      const models = server?.aiModels?.models
      if (!Array.isArray(models) || !models.some(item => item.provider === parsed.provider && item.model === parsed.model)) return null
      return parsed
    }

    function aiModelSelectOptions(aiModels, t) {
      const catalog = aiModels && typeof aiModels === 'object' ? aiModels : {}
      const models = Array.isArray(catalog.models) ? catalog.models : []
      const fallback = catalog.default && catalog.default.provider && catalog.default.model ? catalog.default : null
      const defaultModel = fallback ? models.find(item => item.provider === fallback.provider && item.model === fallback.model) : null
      const defaultName = defaultModel?.name || fallback?.model || ''
      const result = [h('option', { key: 'dsh-default', value: '' },
        defaultName ? fmt(t, 'aiModelDefault', { name: defaultName }) : t('aiModelDefaultPlain'))]
      const groups = new Map()
      for (const item of models) {
        if (!item || !item.provider || !item.model) continue
        const label = item.providerName || item.provider
        if (!groups.has(label)) groups.set(label, [])
        groups.get(label).push(item)
      }
      for (const [label, items] of groups.entries()) {
        result.push(h('optgroup', { key: label, label },
          items.map(item => h('option', { key: `${item.provider}:${item.model}`, value: aiModelValue(item.provider, item.model) },
            item.name || item.model))))
      }
      return result
    }

    function countGlossaryEntries(raw) {
      let count = 0
      for (const rawLine of String(raw || '').split(/\r?\n/)) {
        const line = rawLine.trim()
        if (!line || line.startsWith('#')) continue
        if (line.includes('=>')) count += 1
        else count += line.split(/[，,、;；]+/).filter(part => part.trim()).length
      }
      return count
    }

    function defaultPrefsFromState(state) {
      const defaults = state && state.defaults ? state.defaults : {}
      const language = LANGUAGE_OPTIONS.includes(defaults.language) ? defaults.language : 'auto'
      return {
        mode: 'file',
        localLanguage: language,
        localOcr: defaults.ocr !== false,
        localDiarize: defaults.localDiarize === true,
        urlLanguage: language,
        urlOcr: defaults.urlOcr === true,
        urlDiarize: defaults.urlDiarize === true,
        diarizeSpeakers: 0,
        localAiProofread: false,
        urlAiProofread: false,
        aiInstructions: '',
        aiModel: '',
        ocrIntervalSeconds: Number(defaults.ocrIntervalSeconds) || 8,
        terms: '',
      }
    }

    function readStoredPrefs() {
      try {
        const raw = transientPrefsJson
        if (!raw) return null
        const value = JSON.parse(raw)
        if (!value || typeof value !== 'object') return null
        const fallbackLanguage = LANGUAGE_OPTIONS.includes(value.language) ? value.language : 'auto'
        const localLanguage = LANGUAGE_OPTIONS.includes(value.localLanguage) ? value.localLanguage : fallbackLanguage
        const urlLanguage = LANGUAGE_OPTIONS.includes(value.urlLanguage) ? value.urlLanguage : fallbackLanguage
        const localOcr = value.localOcr !== undefined ? value.localOcr !== false : value.ocr !== false
        const localDiarize = value.localDiarize === true
        const urlOcr = value.urlOcr === true
        const urlDiarize = value.urlDiarize === true
        const localAiProofread = value.localAiProofread === true
        const urlAiProofread = value.urlAiProofread === true
        const diarizeSpeakers = Number.isInteger(Number(value.diarizeSpeakers))
          ? Math.min(8, Math.max(0, Number(value.diarizeSpeakers))) : 0
        const interval = Number(value.ocrIntervalSeconds)
        return {
          mode: value.mode === 'url' ? 'url' : 'file',
          localLanguage,
          localOcr,
          localDiarize,
          urlLanguage,
          urlOcr,
          urlDiarize,
          diarizeSpeakers,
          localAiProofread,
          urlAiProofread,
          aiInstructions: typeof value.aiInstructions === 'string' ? value.aiInstructions.slice(0, 1200) : '',
          aiModel: typeof value.aiModel === 'string' ? value.aiModel.slice(0, 500) : '',
          ocrIntervalSeconds: Number.isFinite(interval) ? Math.min(OCR_INTERVAL_MAX, Math.max(OCR_INTERVAL_MIN, interval)) : 8,
          terms: typeof value.terms === 'string' ? value.terms.slice(0, 20000) : '',
        }
      } catch {
        return null
      }
    }

    async function requestJson(path, options) {
      let response
      try {
        response = await fetch(path, {
          credentials: 'same-origin',
          cache: 'no-store',
          ...(options || {}),
          headers: {
            accept: 'application/json',
            ...(options && options.headers ? options.headers : {}),
          },
        })
      } catch (cause) {
        const error = new Error('Network request failed')
        error.code = 'NETWORK_ERROR'
        error.cause = cause
        throw error
      }
      let payload
      try { payload = await response.json() } catch { payload = undefined }
      if (!response.ok || !payload || payload.ok === false) {
        const info = payload && payload.error ? payload.error : {}
        const error = new Error(info.message || `HTTP ${response.status}`)
        error.code = info.code || `HTTP_${response.status}`
        error.status = response.status
        throw error
      }
      return payload
    }

    function pickerError(code, message, extra) {
      const error = new Error(message || code)
      error.code = code
      if (extra && typeof extra === 'object') Object.assign(error, extra)
      return error
    }

    function pickerCancelledError() {
      const error = new Error('Cancelled')
      error.code = 'PICKER_CANCELLED'
      error.name = 'AbortError'
      return error
    }

    function pickerAborted(signal) {
      return Boolean(signal && signal.aborted)
    }

    function pickerAbortCheck(signal) {
      if (pickerAborted(signal)) throw pickerCancelledError()
    }

    function pickerStateRecords(payload) {
      if (!payload || !Array.isArray(payload.jobs)) {
        throw pickerError('PICKER_STATE_INVALID', 'The transcript list response was incomplete')
      }
      return pickerTranscriptRecords(payload.jobs)
    }

    function pickerTranscriptRecords(jobs) {
      if (!Array.isArray(jobs)) return []
      const ready = []
      for (const job of jobs) {
        if (!job || typeof job !== 'object') continue
        if (job.status !== 'completed') continue
        if (typeof job.id !== 'string' || !/^[a-f0-9]{16}$/.test(job.id)) continue
        const excerpt = typeof job.excerpt === 'string' ? job.excerpt.trim() : ''
        const stats = job.stats && typeof job.stats === 'object' ? job.stats : {}
        const totalChars = Number(stats.totalChars) || (Number(stats.speechChars) || 0) + (Number(stats.ocrChars) || 0)
        if (!excerpt && !(Number.isFinite(totalChars) && totalChars > 0)) continue
        ready.push(job)
      }
      const time = value => {
        const ms = Date.parse(typeof value === 'string' ? value : '')
        return Number.isFinite(ms) ? ms : 0
      }
      return ready.sort((a, b) => time(b.completedAt || b.createdAt) - time(a.completedAt || a.createdAt))
    }

    function pickerSearchText(job) {
      const source = job && job.source && typeof job.source === 'object' ? job.source : null
      return [job && job.fileName, job && job.excerpt, job && job.language, source && source.platform]
        .filter(value => typeof value === 'string' && value)
        .join(' ')
        .toLocaleLowerCase()
    }

    function transcriptAttachmentName(job, lang) {
      const zh = String(lang || '').toLowerCase().startsWith('zh')
      let raw = job && typeof job.fileName === 'string' ? job.fileName : ''
      raw = raw.split(/[\\/]/).pop() || ''
      let stem = raw.replace(/\.[^./\\]{1,16}$/u, '')
      stem = stem.replace(/[<>:"/\\|?*\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
      stem = stem.replace(/\s+/g, ' ').replace(/^[ .]+|[ .]+$/g, '')
      const chars = Array.from(stem)
      if (chars.length > 60) stem = chars.slice(0, 60).join('').replace(/[ .]+$/g, '')
      if (!stem) stem = zh ? '转写稿' : 'transcript'
      let id = String(job && job.id || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16)
      if (!id) id = 'unknown'
      return `${zh ? '转写' : 'transcript'}-${stem}-${id}.md`
    }

    async function fetchTranscriptMarkdown(job, lang, options) {
      const opts = options || {}
      const fetchImpl = typeof opts.fetchImpl === 'function' ? opts.fetchImpl : fetch
      const signal = opts.signal
      const recordName = job && typeof job.fileName === 'string' ? job.fileName : ''
      const langCode = String(lang || '').toLowerCase().startsWith('zh') ? 'zh' : 'en'
      pickerAbortCheck(signal)
      const jobId = job && job.id
      let response
      try {
        response = await fetchImpl(`${API}/jobs/${encodeURIComponent(String(jobId))}/export?format=markdown&lang=${langCode}`, {
          method: 'GET',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { accept: 'text/markdown, text/plain;q=0.9, */*;q=0.1' },
          ...(signal ? { signal } : {}),
        })
      } catch (cause) {
        if (pickerAborted(signal) || (cause && cause.name === 'AbortError')) throw pickerCancelledError()
        throw pickerError('PICKER_EXPORT_NETWORK', 'Network request failed', { cause, recordName })
      }
      if (!response || typeof response.ok !== 'boolean') {
        throw pickerError('PICKER_EXPORT_INVALID', 'Unexpected export response', { recordName })
      }
      if (!response.ok) {
        let payload = null
        try { payload = await response.json() } catch { /* non-JSON error body */ }
        if (pickerAborted(signal)) throw pickerCancelledError()
        const status = Number(response.status) || 0
        if (status === 404) throw pickerError('PICKER_EXPORT_NOT_FOUND', 'Transcription record not found', { status, recordName })
        const info = payload && payload.error && typeof payload.error === 'object' ? payload.error : null
        const code = info && typeof info.code === 'string' && info.code ? info.code : 'PICKER_EXPORT_HTTP'
        throw pickerError(code, info && typeof info.message === 'string' ? info.message : `HTTP ${status}`, { status, recordName })
      }
      let text
      try { text = await response.text() } catch (cause) {
        if (pickerAborted(signal) || (cause && cause.name === 'AbortError')) throw pickerCancelledError()
        throw pickerError('PICKER_EXPORT_INCOMPLETE', 'Could not read the export body', { cause, status: Number(response.status) || 0, recordName })
      }
      if (pickerAborted(signal)) throw pickerCancelledError()
      if (typeof text !== 'string' || text.trim() === '') {
        throw pickerError('PICKER_EXPORT_EMPTY', 'The export is empty', { recordName })
      }
      const headers = response.headers
      let contentType = ''
      if (headers && typeof headers.get === 'function') contentType = String(headers.get('content-type') || '').toLowerCase()
      if (/text\/html|application\/json/.test(contentType)) {
        throw pickerError('PICKER_EXPORT_INVALID', 'Unexpected export content type', { recordName })
      }
      if (headers && typeof headers.get === 'function' && typeof TextEncoder === 'function') {
        const encoding = String(headers.get('content-encoding') || '').toLowerCase()
        const declared = Number(headers.get('content-length'))
        if (!encoding && Number.isFinite(declared) && declared > 0) {
          let bytes = null
          try { bytes = new TextEncoder().encode(text).length } catch { bytes = null }
          if (bytes !== null && bytes !== declared) {
            throw pickerError('PICKER_EXPORT_INCOMPLETE', 'The export body was truncated', { recordName })
          }
        }
      }
      return text
    }

    async function prepareTranscriptAttachments(records, lang, options) {
      const opts = options || {}
      const list = Array.isArray(records) ? records : []
      const FileCtor = typeof opts.File === 'function' ? opts.File : File
      const files = []
      for (let index = 0; index < list.length; index += 1) {
        pickerAbortCheck(opts.signal)
        const record = list[index]
        try {
          if (typeof opts.onProgress === 'function') {
            opts.onProgress({ current: index + 1, total: list.length, name: record && record.fileName || '' })
          }
        } catch { /* progress is best-effort */ }
        let text
        try { text = await fetchTranscriptMarkdown(record, lang, opts) } catch (error) {
          if (error && typeof error === 'object' && !error.recordName) {
            try { error.recordName = record && record.fileName || '' } catch { /* ignore */ }
          }
          throw error
        }
        pickerAbortCheck(opts.signal)
        files.push(new FileCtor([text], transcriptAttachmentName(record, lang), {
          type: 'text/markdown;charset=utf-8',
          lastModified: Date.now(),
        }))
      }
      pickerAbortCheck(opts.signal)
      return files
    }

    function pickerTargetBlocker(sessions, conversation, sessionId) {
      if (typeof sessionId !== 'string' || !sessionId) return 'unavailable'
      if (!sessions || typeof sessions.binding !== 'function' || !conversation) return 'unavailable'
      if (!conversation.input || typeof conversation.input.for !== 'function') return 'unavailable'
      if (typeof conversation.createDrafts !== 'function' || typeof conversation.releaseDraftAttachments !== 'function') return 'unavailable'
      try {
        const binding = sessions.binding(sessionId)
        if (!binding || !binding.session || typeof binding.session.getSnapshot !== 'function') return 'unavailable'
        const snapshot = binding.session.getSnapshot()
        if (!snapshot || snapshot.removed || (snapshot.subagent !== null && snapshot.subagent !== undefined)) return 'unavailable'
        const input = conversation.input.for(binding.ctx)
        if (!input || typeof input.addAttachments !== 'function' || !input.state || typeof input.state.getSnapshot !== 'function') return 'unavailable'
        const inputState = input.state.getSnapshot()
        const phase = inputState && inputState.phase
        if (phase === 'adjudicating' || phase === 'submitting' || phase === 'sending') return 'busy'
        return ''
      } catch {
        return 'unavailable'
      }
    }

    function pickerTargetError(blocker) {
      const busy = blocker === 'busy'
      return pickerError(
        busy ? 'PICKER_SESSION_BUSY' : 'PICKER_SESSION_UNAVAILABLE',
        busy ? 'The chat is busy' : 'The chat is unavailable',
      )
    }

    function pickerLoadErrorText(error, t) {
      const code = error && typeof error.code === 'string' ? error.code : ''
      if (code === 'PICKER_STATE_INVALID') return t('pickerInvalidResponse')
      if (code === 'NETWORK_ERROR') return t('pickerLoadNetwork')
      if (code) {
        const mapped = t('error.' + code)
        if (mapped && mapped !== 'error.' + code) return mapped
      }
      return t('pickerLoadFailed')
    }

    function pickerExportErrorText(error, t) {
      const code = error && typeof error.code === 'string' ? error.code : ''
      const rawName = error && typeof error.recordName === 'string' ? error.recordName.trim() : ''
      const name = rawName || t('pickerThisRecord')
      if (code === 'PICKER_EXPORT_NOT_FOUND') return fmt(t, 'pickerExportNotFound', { name })
      if (code === 'PICKER_EXPORT_NETWORK' || code === 'NETWORK_ERROR') return fmt(t, 'pickerExportNetwork', { name })
      if (code === 'PICKER_EXPORT_EMPTY') return fmt(t, 'pickerExportEmpty', { name })
      if (code === 'PICKER_EXPORT_INVALID' || code === 'PICKER_EXPORT_INCOMPLETE') return fmt(t, 'pickerExportInvalid', { name })
      if (code === 'PICKER_EXPORT_HTTP') return fmt(t, 'pickerExportHttp', { name, status: error && error.status ? error.status : '?' })
      if (code === 'PICKER_SESSION_UNAVAILABLE') return t('pickerSessionUnavailable')
      if (code === 'PICKER_SESSION_BUSY') return t('pickerSessionBusy')
      if (code === 'PICKER_ATTACH_FAILED') return t('pickerAttachFailed')
      const mapped = code ? t('error.' + code) : ''
      if (mapped && mapped !== 'error.' + code) return fmt(t, 'pickerExportFailed', { name, reason: mapped })
      const detail = error && typeof error.message === 'string' ? error.message.trim() : ''
      return fmt(t, 'pickerExportFailed', { name, reason: detail || t('error.UNKNOWN') })
    }

    function transcriptMeta(job, t, lang) {
      const items = []
      if (job && job.status === 'completed') items.push(t('status.completed'))
      const mediaDuration = Number(job && job.media && job.media.duration)
      const statsDuration = Number(job && job.stats && job.stats.durationSeconds)
      const seconds = Number.isFinite(mediaDuration) && mediaDuration > 0
        ? mediaDuration
        : (Number.isFinite(statsDuration) && statsDuration > 0 ? statsDuration : 0)
      if (seconds > 0) items.push(fmt(t, 'jobMetaDuration', { value: formatClock(seconds) }))
      if (job && typeof job.language === 'string' && job.language.trim()) {
        items.push(fmt(t, 'resultMetaLanguage', { value: languageLabel(job.language.trim(), t) }))
      }
      let speakerCount = 0
      for (const value of [job && job.diarization && job.diarization.speakerCount, job && job.stats && job.stats.speakerCount]) {
        const number = Number(value)
        if (Number.isFinite(number) && number > 0) { speakerCount = number; break }
      }
      if (speakerCount > 0) items.push(fmt(t, 'pickerMetaSpeakers', { n: speakerCount }))
      const created = formatDate(job && job.createdAt, lang)
      if (created) items.push(fmt(t, 'pickerCreated', { time: created }))
      const completed = formatDate(job && job.completedAt, lang)
      if (completed) items.push(fmt(t, 'pickerCompleted', { time: completed }))
      if (job && job.source && typeof job.source.platform === 'string' && job.source.platform) {
        items.push(platformLabel(job.source.platform, t))
      }
      return items
    }

    function commitTranscriptDrafts(conversation, input, sessionId, files) {
      let drafts
      try { drafts = conversation.createDrafts(sessionId, files, true) } catch (cause) {
        throw pickerError('PICKER_ATTACH_FAILED', 'Could not create draft attachments', { cause })
      }
      if (!Array.isArray(drafts) || drafts.length !== files.length) {
        if (Array.isArray(drafts)) {
          try { conversation.releaseDraftAttachments(drafts) } catch { /* best-effort cleanup */ }
        }
        throw pickerError('PICKER_ATTACH_FAILED', 'Draft attachments were not created')
      }
      let accepted = false
      try { accepted = input.addAttachments(drafts.map(draft => draft.id)) === true } catch { accepted = false }
      if (!accepted) {
        try { conversation.releaseDraftAttachments(drafts) } catch { /* best-effort cleanup */ }
        throw pickerError('PICKER_ATTACH_FAILED', 'The chat did not accept the draft attachments')
      }
      return drafts
    }

    async function addTranscriptsToDraft(options) {
      const opts = options || {}
      const ctx = opts.ctx
      const sessionId = opts.sessionId
      const records = Array.isArray(opts.records) ? opts.records : []
      let services = {}
      try { services = { sessions: ctx.get('sessions'), conversation: ctx.get('conversation') } } catch { services = {} }
      const before = pickerTargetBlocker(services.sessions, services.conversation, sessionId)
      if (before) throw pickerTargetError(before)
      if (records.length === 0) return { drafts: [], input: null }
      const files = await prepareTranscriptAttachments(records, opts.lang, opts)
      pickerAbortCheck(opts.signal)
      let current = {}
      try { current = { sessions: ctx.get('sessions'), conversation: ctx.get('conversation') } } catch { current = {} }
      const blocker = pickerTargetBlocker(current.sessions, current.conversation, sessionId)
      if (blocker) throw pickerTargetError(blocker)
      let binding
      try { binding = current.sessions.binding(sessionId) } catch { binding = null }
      if (!binding) throw pickerTargetError('unavailable')
      let input
      try { input = current.conversation.input.for(binding.ctx) } catch { input = null }
      if (!input || typeof input.addAttachments !== 'function') throw pickerTargetError('unavailable')
      const drafts = commitTranscriptDrafts(current.conversation, input, sessionId, files)
      return { drafts, input }
    }

    function createTranscriptPickerStore() {
      let state = { open: false, sessionId: null, generation: 0 }
      const listeners = new Set()
      const emit = () => { for (const listener of listeners) listener() }
      return {
        getSnapshot: () => state,
        subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
        open(sessionId) {
          state = { open: true, sessionId, generation: state.generation + 1 }
          emit()
        },
        close() {
          if (!state.open) return
          state = { ...state, open: false, sessionId: null }
          emit()
        },
      }
    }

    function useTranscriptPickerStore(store) {
      const [, force] = React.useReducer(value => value + 1, 0)
      useEffect(() => store.subscribe(() => force(value => value + 1)), [store])
      return store.getSnapshot()
    }

    function useTranscriptDialogTrap(dialogRef, onEscape, onBackdrop) {
      const callbacks = useRef({ onEscape, onBackdrop })
      callbacks.current = { onEscape, onBackdrop }
      useEffect(() => {
        const previous = document.activeElement
        const body = document.body
        const previousOverflow = body ? body.style.overflow : ''
        if (body) body.style.overflow = 'hidden'
        const focusFirst = () => {
          const root = dialogRef.current
          if (!root) return
          const target = root.querySelector('[data-vt-picker-autofocus]')
            || root.querySelector('input:not([disabled]), button:not([disabled]), [href], select:not([disabled]), textarea:not([disabled])')
          if (target && typeof target.focus === 'function') target.focus()
          else if (typeof root.focus === 'function') root.focus()
        }
        const focusTimer = window.setTimeout(focusFirst, 0)
        const keydown = event => {
          if (event.key === 'Escape') {
            event.preventDefault()
            if (callbacks.current.onEscape) callbacks.current.onEscape()
            return
          }
          if (event.key !== 'Tab' || !dialogRef.current) return
          const nodes = [...dialogRef.current.querySelectorAll('button:not([disabled]), input:not([disabled]), [href], select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
            .filter(node => node.offsetParent !== null)
          if (nodes.length === 0) { event.preventDefault(); return }
          const first = nodes[0]
          const last = nodes[nodes.length - 1]
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
        }
        document.addEventListener('keydown', keydown)
        return () => {
          window.clearTimeout(focusTimer)
          document.removeEventListener('keydown', keydown)
          if (body) body.style.overflow = previousOverflow
          if (previous && previous.isConnected && typeof previous.focus === 'function') {
            try { previous.focus() } catch { /* element disappeared */ }
          }
        }
      }, [])
      return event => { if (event.target === event.currentTarget && callbacks.current.onBackdrop) callbacks.current.onBackdrop() }
    }

    function TranscriptPickerOverlay({ appCtx, store }) {
      const state = useTranscriptPickerStore(store)
      const [, forceLocale] = React.useReducer(value => value + 1, 0)
      useEffect(() => {
        if (!appCtx.locale || typeof appCtx.locale.subscribe !== 'function') return undefined
        const stop = appCtx.locale.subscribe(() => forceLocale(value => value + 1))
        return typeof stop === 'function' ? stop : undefined
      }, [appCtx])
      if (!state.open) return null
      const locale = appCtx.locale
      const snapshot = locale && typeof locale.getSnapshot === 'function' ? locale.getSnapshot() : null
      const active = locale && typeof locale.getLocale === 'function' ? locale.getLocale().active : snapshot && snapshot.active
      const lang = String(active || '').toLowerCase().startsWith('zh') ? 'zh' : 'en'
      return h(TranscriptPickerDialog, {
        key: state.generation,
        appCtx,
        store,
        sessionId: state.sessionId,
        t: locale.bind(NS),
        lang,
      })
    }

    function TranscriptPickerDialog({ appCtx, store, sessionId, t, lang }) {
      const [jobs, setJobs] = useState([])
      const [loading, setLoading] = useState(true)
      const [loadError, setLoadError] = useState(null)
      const [loadTick, setLoadTick] = useState(0)
      const [query, setQuery] = useState('')
      const [selected, setSelected] = useState(() => new Map())
      const [busy, setBusy] = useState(false)
      const [progress, setProgress] = useState(null)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const dialogRef = useRef(null)
      const abortRef = useRef(null)
      const loadSeq = useRef(0)
      const mountedRef = useRef(true)
      const busyRef = useRef(false)

      useEffect(() => {
        mountedRef.current = true
        return () => {
          mountedRef.current = false
          const controller = abortRef.current
          if (controller) {
            try { controller.abort() } catch { /* already aborted */ }
          }
        }
      }, [])

      useEffect(() => {
        const controller = new AbortController()
        const seq = loadSeq.current + 1
        loadSeq.current = seq
        let alive = true
        setLoading(true)
        setLoadError(null)
        requestJson(`${API}/state`, { signal: controller.signal }).then(payload => {
          if (!alive || seq !== loadSeq.current) return
          let records
          try { records = pickerStateRecords(payload) } catch (cause) {
            setLoadError(cause)
            setLoading(false)
            return
          }
          setJobs(records)
          setLoading(false)
        }).catch(cause => {
          if (!alive || seq !== loadSeq.current || controller.signal.aborted) return
          setLoadError(cause)
          setLoading(false)
        })
        return () => {
          alive = false
          controller.abort()
        }
      }, [loadTick])

      const selectedCount = selected.size
      const normalizedQuery = query.trim().toLocaleLowerCase()
      const visible = normalizedQuery ? jobs.filter(job => pickerSearchText(job).includes(normalizedQuery)) : jobs

      function close() {
        if (busyRef.current) return
        store.close()
      }

      const onBackdrop = useTranscriptDialogTrap(dialogRef, close, close)

      function reload() {
        if (busyRef.current) return
        setNotice('')
        setLoadTick(value => value + 1)
      }

      function toggle(job) {
        if (busyRef.current) return
        setError('')
        setNotice('')
        const next = new Map(selected)
        if (next.has(job.id)) {
          next.delete(job.id)
          setSelected(next)
          return
        }
        if (next.size >= MAX_PICKER_TRANSCRIPTS) {
          setError(fmt(t, 'pickerLimit', { max: MAX_PICKER_TRANSCRIPTS }))
          return
        }
        next.set(job.id, job)
        setSelected(next)
      }

      function clearSelection() {
        if (busyRef.current) return
        setSelected(new Map())
        setError('')
        setNotice('')
      }

      function cancelExport() {
        const controller = abortRef.current
        if (!controller) return
        try { controller.abort() } catch { /* already aborted */ }
      }

      async function addSelected() {
        if (busyRef.current || selected.size === 0) return
        busyRef.current = true
        setBusy(true)
        setError('')
        setNotice('')
        setProgress(null)
        const controller = new AbortController()
        abortRef.current = controller
        try {
          const result = await addTranscriptsToDraft({
            ctx: appCtx,
            sessionId,
            lang,
            records: Array.from(selected.values()),
            signal: controller.signal,
            onProgress: value => { if (mountedRef.current) setProgress(value) },
          })
          if (!mountedRef.current) return
          try { if (result.input && typeof result.input.focus === 'function') result.input.focus() } catch { /* focus is best-effort */ }
          try {
            if (result.input && typeof result.input.notify === 'function') {
              result.input.notify('info', fmt(t, 'pickerAdded', { count: result.drafts.length }))
            }
          } catch { /* notice is best-effort */ }
          busyRef.current = false
          if (abortRef.current === controller) abortRef.current = null
          store.close()
        } catch (cause) {
          if (!mountedRef.current) return
          setBusy(false)
          busyRef.current = false
          setProgress(null)
          if (cause && cause.code === 'PICKER_CANCELLED') {
            setNotice(t('pickerCancelled'))
          } else {
            setError(pickerExportErrorText(cause, t))
          }
        } finally {
          if (abortRef.current === controller) abortRef.current = null
        }
      }

      function renderRow(job) {
        const checked = selected.has(job.id)
        const excerpt = typeof job.excerpt === 'string' ? job.excerpt.replace(/\s+/g, ' ').trim() : ''
        const meta = transcriptMeta(job, t, lang)
        const name = typeof job.fileName === 'string' && job.fileName ? job.fileName : t('pickerThisRecord')
        return h('label', { key: job.id, className: `vtp-row${checked ? ' is-selected' : ''}` },
          h('input', {
            type: 'checkbox', checked, disabled: busy,
            'aria-label': fmt(t, 'pickerSelect', { name }),
            onChange: () => toggle(job),
          }),
          h('span', { className: 'vtp-row-copy' },
            h('span', { className: 'vtp-name' }, name),
            excerpt ? h('span', { className: 'vtp-excerpt' }, excerpt) : null,
            meta.length > 0 ? h('span', { className: 'vtp-meta' },
              meta.map((item, index) => h('span', { key: index, className: 'vtp-chip' }, item))) : null,
          ))
      }

      let content
      if (loading && jobs.length === 0) {
        content = h('div', { className: 'vtp-center', role: 'status' },
          h(Spinner, { size: 22 }),
          h('p', null, t('pickerLoading')))
      } else if (loadError && jobs.length === 0) {
        content = h('div', { className: 'vtp-center' },
          h('span', { className: 'vtp-center-icon' }, h(AlertIcon, { size: 22 })),
          h('h3', null, t('pickerLoadFailed')),
          h('p', null, pickerLoadErrorText(loadError, t)),
          h('p', null, t('pickerLoadFailedHint')),
          h('button', { type: 'button', className: 'vt-btn is-sm', onClick: reload },
            h(RefreshIcon, { size: 13 }), t('retry')))
      } else if (jobs.length === 0) {
        content = h('div', { className: 'vtp-center' },
          h('span', { className: 'vtp-center-icon' }, h(DocIcon, { size: 22 })),
          h('h3', null, t('pickerEmptyTitle')),
          h('p', null, t('pickerEmptyHint')))
      } else if (visible.length === 0) {
        content = h('div', { className: 'vtp-center' },
          h('span', { className: 'vtp-center-icon' }, h(DocIcon, { size: 22 })),
          h('h3', null, t('pickerSearchEmptyTitle')),
          h('p', null, t('pickerSearchEmptyHint')),
          h('button', { type: 'button', className: 'vt-btn is-sm', onClick: () => setQuery('') }, t('pickerClearSearch')))
      } else {
        content = h('div', { className: 'vtp-list', role: 'group', 'aria-label': t('pickerListLabel') },
          visible.map(renderRow))
      }

      const loadAlert = loadError && jobs.length > 0
        ? h('div', { className: 'vtp-alert', role: 'alert' },
          h('span', { className: 'vtp-alert-icon' }, h(AlertIcon, { size: 14 })),
          h('div', { className: 'vtp-alert-copy' },
            h('span', null, pickerLoadErrorText(loadError, t)),
            h('button', { type: 'button', className: 'vt-btn is-sm', onClick: reload }, t('retry'))))
        : null
      const actionAlert = error
        ? h('div', { className: 'vtp-alert', role: 'alert' },
          h('span', { className: 'vtp-alert-icon' }, h(AlertIcon, { size: 14 })),
          h('div', { className: 'vtp-alert-copy' }, h('span', null, error)))
        : null
      const busyLabel = progress
        ? fmt(t, 'pickerProgress', { current: progress.current, total: progress.total, name: progress.name || '' })
        : t('pickerConfirming')

      return h('div', { className: 'vtp-backdrop', onMouseDown: onBackdrop },
        h('style', null, CSS),
        h('section', {
          ref: dialogRef, className: 'vtp-dialog', role: 'dialog', 'aria-modal': 'true',
          'aria-labelledby': 'vtp-title', 'aria-describedby': 'vtp-subtitle', tabIndex: -1,
          'aria-busy': busy ? 'true' : undefined,
        },
        h('header', { className: 'vtp-head' },
          h('div', { className: 'vtp-heading' },
            h('h2', { id: 'vtp-title' }, t('pickerTitle')),
            h('p', { id: 'vtp-subtitle' }, t('pickerSubtitle'))),
          h('button', { type: 'button', className: 'vtp-close', 'aria-label': t('pickerClose'), onClick: close, disabled: busy },
            h(XIcon, { size: 16 }))),
        h('div', { className: 'vtp-body' },
          h('div', { className: 'vtp-toolbar' },
            h('input', {
              className: 'vtp-search', type: 'search', value: query,
              placeholder: t('pickerSearchPlaceholder'), 'aria-label': t('pickerSearchPlaceholder'),
              'data-vt-picker-autofocus': 'true', autoFocus: true, disabled: busy,
              onChange: event => setQuery(event.target.value),
            }),
            h('button', { type: 'button', className: 'vt-btn is-sm', onClick: reload, disabled: busy || loading, title: t('pickerRefresh') },
              h(RefreshIcon, { size: 13 }), t(loading ? 'pickerRefreshing' : 'pickerRefresh')),
            selectedCount > 0
              ? h('button', { type: 'button', className: 'vt-btn is-sm', onClick: clearSelection, disabled: busy }, t('pickerClearSelection'))
              : null),
          loadAlert,
          actionAlert,
          h('div', { className: 'vtp-scroll' }, content)),
        h('footer', { className: 'vtp-foot' },
          h('div', { className: 'vtp-foot-copy' },
            h('span', { className: 'vtp-count' }, fmt(t, 'pickerSelectedCount', { count: selectedCount, max: MAX_PICKER_TRANSCRIPTS })),
            busy || notice
              ? h('span', { className: 'vtp-hint', role: 'status' }, busy ? busyLabel : notice)
              : null),
          h('div', { className: 'vtp-actions' },
            h('button', { type: 'button', className: 'vt-btn', onClick: busy ? cancelExport : close }, busy ? t('pickerCancelExport') : t('cancel')),
            h('button', { type: 'button', className: 'vt-btn is-primary', disabled: busy || selectedCount === 0, onClick: addSelected },
              busy ? t('pickerConfirming') : t('pickerConfirm'))))))
    }

    function CopyButton({ label, copiedLabel, state, onClick, disabled, className }) {
      const active = state === 'ok' || state === 'failed'
      return h('button', {
        type: 'button', className: className || 'vt-btn is-sm', onClick, disabled: Boolean(disabled),
      },
      active && state === 'ok' ? h(CheckIcon, { size: 13 }) : h(CopyIcon, { size: 13 }),
      h('span', null, active ? copiedLabel : label))
    }

    function ComposeView({
      server, prefs, onPrefChange, onModeChange, busy, uploadError, onFile,
      onUrlSubmit, linkSubmitting, onViewActive, runningCount, maxConcurrent, t,
    }) {
      const inputRef = useRef(null)
      const dragDepth = useRef(0)
      const [dragging, setDragging] = useState(false)
      const [urlValue, setUrlValue] = useState('')
      const [intervalText, setIntervalText] = useState(() => String(prefs.ocrIntervalSeconds ?? 8))
      const mode = prefs.mode === 'url' ? 'url' : 'file'
      const isUrl = mode === 'url'
      const blocked = Boolean(busy) || Boolean(linkSubmitting)
      const capacityMessage = fmt(t, 'uploadBusy', { max: maxConcurrent })
      const runningMessage = fmt(t, 'uploadConcurrent', { running: runningCount, max: maxConcurrent })
      const canConfigure = !blocked
      const canUpload = !blocked && !isUrl
      const maxSize = server?.limits?.maxUploadBytes || 4 * 1024 ** 3
      const maxGlossary = server?.limits?.glossaryMaxChars || 20000
      const maxLabel = formatBytes(maxSize)
      const currentLanguage = isUrl ? prefs.urlLanguage : prefs.localLanguage
      const currentOcr = isUrl ? Boolean(prefs.urlOcr) : Boolean(prefs.localOcr)
      const currentDiarize = isUrl ? Boolean(prefs.urlDiarize) : Boolean(prefs.localDiarize)
      const currentAiProofread = isUrl ? Boolean(prefs.urlAiProofread) : Boolean(prefs.localAiProofread)
      const chosenAiModel = resolveSelectedAiModel(prefs, server)
      const currentAiModelValue = chosenAiModel ? aiModelValue(chosenAiModel.provider, chosenAiModel.model) : ''
      useEffect(() => {
        setIntervalText(String(prefs.ocrIntervalSeconds ?? 8))
      }, [prefs.ocrIntervalSeconds])
      const detectedPlatform = detectLinkPlatform(urlValue)
      const glossaryCount = countGlossaryEntries(prefs.terms)

      const openPicker = () => {
        if (canUpload) inputRef.current?.click()
      }
      const onDrop = (event) => {
        event.preventDefault()
        dragDepth.current = 0
        setDragging(false)
        if (!canUpload) return
        const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0]
        if (file) onFile(file)
      }
      const onKeyDown = (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          openPicker()
        }
      }
      const onUrlFormSubmit = (event) => {
        event.preventDefault()
        if (blocked) return
        onUrlSubmit(urlValue)
      }
      const onIntervalInput = (value) => {
        setIntervalText(value)
        const number = Number(value)
        if (value.trim() !== '' && Number.isFinite(number) && number >= OCR_INTERVAL_MIN && number <= OCR_INTERVAL_MAX) {
          onPrefChange({ ocrIntervalSeconds: number })
        }
      }
      const onIntervalBlur = () => {
        const number = Number(intervalText)
        if (intervalText.trim() === '' || !Number.isFinite(number) || number < OCR_INTERVAL_MIN || number > OCR_INTERVAL_MAX) {
          setIntervalText(String(prefs.ocrIntervalSeconds ?? 8))
        }
      }
      const localError = uploadError ? localizedUploadError(uploadError, t, maxSize) : null
      const features = [
        ['local', h(LockIcon, { size: 18 }), t('feature.localTitle'), t('feature.localDesc')],
        ['speech', h(WaveIcon, { size: 18 }), t('feature.speechTitle'), t('feature.speechDesc')],
        ['ocr', h(ScanIcon, { size: 18 }), t('feature.ocrTitle'), t('feature.ocrDesc')],
        ['export', h(DocIcon, { size: 18 }), t('feature.exportTitle'), t('feature.exportDesc')],
      ]
      const sourceSwitch = h('div', { className: 'vt-source-switch', role: 'group', 'aria-label': t('sourceModeLabel') },
        h('button', {
          type: 'button', className: `vt-source-tab ${!isUrl ? 'is-active' : ''}`.trim(),
          'aria-pressed': !isUrl, disabled: Boolean(linkSubmitting),
          onClick: () => onModeChange('file'),
        }, h(UploadIcon, { size: 16 }), t('sourceLocal')),
        h('button', {
          type: 'button', className: `vt-source-tab ${isUrl ? 'is-active' : ''}`.trim(),
          'aria-pressed': isUrl, disabled: Boolean(linkSubmitting),
          onClick: () => onModeChange('url'),
        }, h(LinkIcon, { size: 16 }), t('sourceUrl')))

      const fileSource = h(React.Fragment, null,
        h('input', {
          ref: inputRef, type: 'file', className: 'vt-sr', accept: ACCEPT, tabIndex: -1,
          'aria-hidden': true, onChange: event => {
            const file = event.target.files && event.target.files[0]
            event.target.value = ''
            if (file) onFile(file)
          },
        }),
        h('div', {
          className: `vt-dropzone ${dragging ? 'is-drag' : ''} ${!canUpload ? 'is-busy' : ''}`.trim(),
          role: 'button', tabIndex: canUpload ? 0 : -1, 'aria-disabled': !canUpload,
          'aria-label': canUpload ? t('uploadCta') : capacityMessage,
          onClick: openPicker, onKeyDown,
          onDragEnter: event => {
            event.preventDefault(); event.stopPropagation()
            if (!canUpload) return
            dragDepth.current += 1; setDragging(true)
          },
          onDragOver: event => { event.preventDefault(); event.stopPropagation() },
          onDragLeave: event => {
            event.preventDefault(); event.stopPropagation()
            dragDepth.current = Math.max(0, dragDepth.current - 1)
            if (dragDepth.current === 0) setDragging(false)
          },
          onDrop,
        },
        h('span', { className: 'vt-drop-icon' }, h(UploadIcon, { size: 27 })),
        h('span', { className: 'vt-drop-copy' },
          h('span', { className: 'vt-drop-title' }, dragging && canUpload ? t('uploadDropActive') : t('uploadCta')),
          h('span', { className: 'vt-drop-sub' }, dragging && canUpload ? t('uploadDropActive') : t('uploadDrop')),
          h('span', { className: 'vt-drop-sub' }, fmt(t, 'uploadFormats', { size: maxLabel }))),
        h('span', { className: 'vt-drop-cta', 'aria-hidden': true }, h(PlusIcon, { size: 14 }), t('uploadCta'))))

      const urlSource = h(React.Fragment, null,
        h('form', { className: 'vt-link-form', onSubmit: onUrlFormSubmit },
          h('label', { className: 'vt-sr', htmlFor: 'vt-url-input' }, t('urlInputLabel')),
          h('div', { className: 'vt-url-row' },
            h('span', { className: 'vt-url-icon', 'aria-hidden': true }, h(LinkIcon, { size: 20 })),
            h('input', {
              id: 'vt-url-input', className: 'vt-url-input', type: 'text', value: urlValue,
              onChange: event => setUrlValue(event.target.value),
              placeholder: t('urlPlaceholder'), disabled: blocked,
              autoComplete: 'off', autoCapitalize: 'off', spellCheck: false,
            }),
            h('button', {
              type: 'submit', className: 'vt-btn is-primary vt-url-submit', disabled: blocked,
            }, linkSubmitting ? h(Spinner, { size: 15 }) : h(LinkIcon, { size: 15 }),
            linkSubmitting ? t('urlSubmitting') : t('urlSubmit'))),
          h('div', { className: 'vt-url-platforms' },
            h('span', { className: 'vt-url-platforms-label' }, t('urlPlatformsLabel')),
            ['douyin', 'bilibili', 'youtube'].map(platform => h('span', {
              key: platform, className: `vt-platform-chip ${detectedPlatform === platform ? 'is-active' : ''}`.trim(),
            }, platformLabel(platform, t))),
            detectedPlatform ? h('span', { className: 'vt-url-detected' },
              h(CheckCircleIcon, { size: 12 }), fmt(t, 'urlDetected', { platform: platformLabel(detectedPlatform, t) })) : null),
          h('ul', { className: 'vt-url-notes' },
            h('li', null, h(InfoIcon, { size: 13 }), h('span', null, t('urlHint'))),
            h('li', null, h(LockIcon, { size: 13 }), h('span', null, t('urlPrivacy'))))))

      return h(React.Fragment, null,
        h('section', { className: 'vt-card vt-source-panel', 'aria-labelledby': 'vt-hero-title' },
          h('div', { className: 'vt-intro' },
            h('p', { className: 'vt-eyebrow' }, t('eyebrow')),
            h('h2', { id: 'vt-hero-title' }, t('heroTitle')),
            h('p', { className: 'vt-hero-copy' }, t('heroCopy'))),
          sourceSwitch,
          isUrl ? urlSource : fileSource,
          busy ? h('div', { className: 'vt-banner is-warn', role: 'status', style: { marginTop: 14 } },
            h('span', { className: 'vt-banner-icon' }, h(InfoIcon, { size: 15 })),
            h('span', { className: 'vt-banner-copy' }, capacityMessage),
            h('button', { type: 'button', className: 'vt-btn is-sm vt-banner-action', onClick: onViewActive }, t('viewActive')))
            : runningCount > 0 ? h('div', { className: 'vt-banner is-info', role: 'status', style: { marginTop: 14 } },
              h('span', { className: 'vt-banner-icon' }, h(InfoIcon, { size: 15 })),
              h('span', { className: 'vt-banner-copy' }, runningMessage),
              h('button', { type: 'button', className: 'vt-btn is-sm vt-banner-action', onClick: onViewActive }, t('viewActive'))) : null,
          localError ? h('div', { className: 'vt-banner', role: 'alert', style: { marginTop: 12 } },
            h('span', { className: 'vt-banner-icon' }, h(AlertIcon, { size: 15 })),
            h('span', { className: 'vt-banner-copy' }, localError)) : null),
        h('section', { className: 'vt-card vt-options-panel', 'aria-labelledby': 'vt-options-title' },
          h('div', { className: 'vt-panel-head' },
            h('h3', { id: 'vt-options-title', className: 'vt-panel-title' }, t('optionsTitle'))),
          h('div', { className: 'vt-options', role: 'group', 'aria-label': t('optionsTitle') },
            h('div', { className: 'vt-field-grid' },
              h('label', { className: 'vt-field' },
                h('span', { className: 'vt-field-label' }, isUrl ? t('optionsUrlLanguage') : t('optionsLanguage')),
                h('span', { className: 'vt-select-wrap' },
                  h('select', {
                    className: 'vt-select', value: currentLanguage, disabled: !canConfigure,
                    onChange: event => onPrefChange(isUrl ? { urlLanguage: event.target.value } : { localLanguage: event.target.value }),
                  }, LANGUAGE_OPTIONS.map(code => h('option', { key: code, value: code }, languageLabel(code, t)))),
                  h('span', { className: 'vt-select-chev', 'aria-hidden': true }, h(ChevronIcon, { size: 13 })))),
              h('label', { className: 'vt-field' },
                h('span', { className: 'vt-field-label' }, t('optionsOcrInterval')),
                h('input', {
                  type: 'text', inputMode: 'decimal', className: 'vt-input-number',
                  value: intervalText, disabled: !canConfigure, spellCheck: false, autoComplete: 'off',
                  'aria-label': t('optionsOcrInterval'), 'aria-describedby': 'vt-interval-hint',
                  onChange: event => onIntervalInput(event.target.value), onBlur: onIntervalBlur,
                }),
                h('p', { id: 'vt-interval-hint', className: 'vt-field-help' }, t('optionsOcrIntervalHint')))),
            h('div', { className: 'vt-toggle-list' },
              h('div', { className: 'vt-switch-field' },
                h('span', { className: 'vt-field-label' }, isUrl ? t('urlOcrTitle') : t('optionsOcr')),
                h('div', { className: 'vt-switch-row' },
                  h('button', {
                    type: 'button', role: 'switch', className: `vt-switch ${currentOcr ? 'is-on' : ''}`.trim(),
                    'aria-checked': currentOcr, 'aria-label': isUrl ? t('urlOcrTitle') : t('optionsOcr'), disabled: !canConfigure,
                    onClick: () => onPrefChange(isUrl ? { urlOcr: !currentOcr } : { localOcr: !currentOcr }),
                  }, h('span', { className: 'vt-switch-thumb' })),
                  h('span', { className: 'vt-switch-desc' }, isUrl ? t('urlOcrDesc') : t('optionsOcrDesc')))),
              h('div', { className: 'vt-switch-field' },
                h('span', { className: 'vt-field-label' }, t('diarizeTitle')),
                h('div', { className: 'vt-switch-row' },
                  h('button', {
                    type: 'button', role: 'switch', className: `vt-switch ${currentDiarize ? 'is-on' : ''}`.trim(),
                    'aria-checked': currentDiarize, 'aria-label': t('diarizeTitle'), disabled: !canConfigure,
                    onClick: () => onPrefChange(isUrl ? { urlDiarize: !currentDiarize } : { localDiarize: !currentDiarize }),
                  }, h('span', { className: 'vt-switch-thumb' })),
                  h('span', { className: 'vt-switch-desc' }, isUrl ? t('diarizeDescUrl') : t('diarizeDescLocal')))),
              currentDiarize ? h('label', { className: 'vt-field vt-subfield' },
                h('span', { className: 'vt-field-label' }, t('diarizeSpeakers')),
                h('span', { className: 'vt-select-wrap' },
                  h('select', {
                    className: 'vt-select', value: String(prefs.diarizeSpeakers || 0),
                    disabled: !canConfigure || !currentDiarize,
                    onChange: event => onPrefChange({ diarizeSpeakers: Number(event.target.value) }),
                  }, [
                    h('option', { key: 'auto', value: '0' }, t('diarizeSpeakersAuto')),
                    ...[1, 2, 3, 4, 5, 6, 8].map(n => h('option', { key: n, value: String(n) }, fmt(t, 'diarizeSpeakersN', { n }))),
                  ]),
                  h('span', { className: 'vt-select-chev', 'aria-hidden': true }, h(ChevronIcon, { size: 13 })))) : null,
              h('div', { className: 'vt-switch-field' },
                h('span', { className: 'vt-field-label' }, t('aiOptionTitle')),
                h('div', { className: 'vt-switch-row' },
                  h('button', {
                    type: 'button', role: 'switch', className: `vt-switch ${currentAiProofread ? 'is-on' : ''}`.trim(),
                    'aria-checked': currentAiProofread, 'aria-label': t('aiOptionTitle'), disabled: !canConfigure,
                    onClick: () => onPrefChange(isUrl ? { urlAiProofread: !currentAiProofread } : { localAiProofread: !currentAiProofread }),
                  }, h('span', { className: 'vt-switch-thumb' })),
                  h('span', { className: 'vt-switch-desc' }, t('aiOptionDesc')))),
              currentAiProofread ? h('div', { className: 'vt-ai-config' },
                h('label', { className: 'vt-field vt-ai-field' },
                  h('span', { className: 'vt-field-label', htmlFor: 'vt-ai-model-select' }, t('aiModelLabel')),
                  h('span', { className: 'vt-select-wrap' },
                    h('select', {
                      id: 'vt-ai-model-select', className: 'vt-select', value: currentAiModelValue, disabled: !canConfigure,
                      'aria-label': t('aiModelLabel'),
                      onChange: event => onPrefChange({ aiModel: event.target.value }),
                    }, aiModelSelectOptions(server?.aiModels, t)),
                    h('span', { className: 'vt-select-chev', 'aria-hidden': true }, h(ChevronIcon, { size: 13 }))),
                  h('p', { className: 'vt-field-help' }, server?.aiModels?.available === false ? t('aiModelUnavailable') : t('aiModelHint'))),
                h('label', { className: 'vt-field vt-ai-field' },
                  h('span', { className: 'vt-field-label', htmlFor: 'vt-ai-instructions-input' }, t('aiInstructionsLabel')),
                  h('textarea', {
                    id: 'vt-ai-instructions-input', className: 'vt-ai-input', rows: 2,
                    value: prefs.aiInstructions || '', maxLength: 1200, disabled: !canConfigure,
                    placeholder: t('aiInstructionsPlaceholder'), spellCheck: false,
                    onChange: event => onPrefChange({ aiInstructions: event.target.value }),
                  }))) : null),
            h('div', { className: 'vt-glossary' },
              h('div', { className: 'vt-glossary-head' },
                h('label', { className: 'vt-field-label', htmlFor: 'vt-glossary-input' }, t('termsLabel')),
                h('span', { className: 'vt-glossary-count' }, glossaryCount > 0 ? fmt(t, 'termsCount', { n: glossaryCount }) : t('termsEmpty'))),
              h('textarea', {
                id: 'vt-glossary-input', className: 'vt-glossary-input', rows: 3,
                value: prefs.terms || '', maxLength: maxGlossary, disabled: !canConfigure, spellCheck: false,
                placeholder: t('termsPlaceholder'),
                onChange: event => onPrefChange({ terms: event.target.value }),
              }),
              h('p', { className: 'vt-glossary-help' }, t('termsHelp'))),
            h('p', { className: 'vt-options-note' }, t('optionsNote')))),
        !server || !server.runtime?.modelReady
          ? h('p', { className: 'vt-first-run' }, h(InfoIcon, { size: 13 }), t('uploadFirstRun'))
          : h('p', { className: 'vt-first-run is-ready' }, h(CheckCircleIcon, { size: 14 }), t('uploadModelReady')),
        h('div', { className: 'vt-feature-grid' },
          features.map(([key, icon, title, desc]) => h('article', { key, className: 'vt-feature' },
            h('span', { className: 'vt-feature-icon' }, icon),
            h('div', null, h('h3', null, title), h('p', null, desc))))))
    }

    function localizedUploadError(error, t, maxSize) {
      const code = error && error.code
      if (code === 'UPLOAD_TOO_LARGE') return fmt(t, 'upload.errorTooLarge', { size: formatBytes(maxSize) })
      if (code === 'UNSUPPORTED_MEDIA') return t('upload.errorUnsupported')
      if (code === 'EMPTY_FILE') return t('upload.errorEmpty')
      return localizedError(error, t)
    }

    function UploadView({ upload, t, onCancel }) {
      const percent = Math.max(0, Math.min(100, Number(upload.percent) || 0))
      return h(React.Fragment, null,
        h('section', { className: 'vt-card vt-card-pad', 'aria-labelledby': 'vt-upload-title' },
          h('div', { className: 'vt-job-top' },
            h('span', { className: 'vt-file-tile' }, fileIcon(upload.fileName)),
            h('div', { className: 'vt-job-heading' },
              h('h2', { id: 'vt-upload-title' }, upload.fileName),
              h('div', { className: 'vt-meta-row' },
                h('span', { className: 'vt-chip' }, fmt(t, 'jobMetaSize', { value: formatBytes(upload.fileSize) })),
                h('span', { className: 'vt-chip' }, t('status.uploading'))
              )
            )
          ),
          h('div', { style: { marginTop: 20 } },
            h('div', { className: 'vt-progress-title' },
              h('div', null,
                h('h2', { style: { fontSize: 15 } }, t('runningUploadTitle')),
                h('p', { className: 'vt-progress-sub' }, percent >= 99.5 ? t('uploadProcessing') : t('uploadStarting'))
              ),
              h('span', { className: 'vt-progress-num' }, `${Math.round(percent)}%`)
            ),
            h('div', {
              className: 'vt-progress-track', role: 'progressbar', 'aria-label': t('runningUploadTitle'),
              'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(percent),
            }, h('div', { className: 'vt-progress-fill', style: { width: `${percent}%` } })),
            h('div', { className: 'vt-upload-actions' },
              h('p', { className: 'vt-history-note' }, t('stage.uploading')),
              h('button', { type: 'button', className: 'vt-btn is-danger', onClick: onCancel },
                h(XIcon, { size: 14 }), t('runningUploadCancel'))
            )
          )
        )
      )
    }

    function RunningView({ job, t, cancelling, cancelError, onCancel }) {
      const progress = job.progress || {}
      const percent = Math.max(0, Math.min(100, Number(progress.percent) || 0))
      const detail = stageDetail(job, t)
      const label = stageLabel(job, t) || t('runningTitle')
      const segments = Array.isArray(job.segments) ? job.segments.slice(-5) : []
      const top = h('div', { className: 'vt-job-top' },
        h('span', { className: 'vt-file-tile' }, fileIcon(job.fileName)),
        h('div', { className: 'vt-job-heading' },
          h('h2', { id: 'vt-running-title' }, job.fileName),
          h(MetaChips, { job, t })),
        h('div', { className: 'vt-job-actions' },
          h('button', {
            type: 'button', className: 'vt-btn is-danger', disabled: cancelling || progress.stage === 'uploading',
            onClick: onCancel,
          },
          cancelling ? h(Spinner, { size: 14 }) : h(XIcon, { size: 14 }),
          cancelling ? t('runningCancelling') : t('runningCancel'))))

      const progressTitle = h('div', { className: 'vt-progress-title' },
        h('div', null,
          h('h2', null, label),
          detail ? h('p', { className: 'vt-progress-sub' }, detail) : null),
        h('span', { className: 'vt-progress-num' }, `${Math.round(percent)}%`))

      const progressTrack = h('div', {
        className: 'vt-progress-track', role: 'progressbar', 'aria-label': label,
        'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(percent),
      }, h('div', { className: 'vt-progress-fill', style: { width: `${percent}%` } }))

      const partial = segments.length > 0 ? h('div', { className: 'vt-partial' },
        h('h3', null, `${t('runningSegments')} · ${(job.segments || []).length}`),
        h('div', { className: 'vt-partial-list', 'aria-live': 'polite' },
          segments.map((segment, index) => h('div', { key: segment.index ?? `${index}-${segment.start}`, className: 'vt-partial-row' },
            h('span', { className: 'vt-partial-time' }, formatClock(segment.start)),
            h('span', { className: 'vt-partial-text' }, segment.text))))) : null

      const cancelBanner = cancelError ? h('div', { className: 'vt-banner', role: 'alert', style: { marginTop: 14 } },
        h('span', { className: 'vt-banner-icon' }, h(AlertIcon, { size: 15 })),
        h('span', { className: 'vt-banner-copy' }, localizedError(cancelError, t))) : null

      const note = h('p', { className: 'vt-running-note', style: { marginTop: 17 } },
        h(InfoIcon, { size: 13 }), t('runningKeepOpen'))

      return h('section', { className: 'vt-card vt-card-pad', 'aria-labelledby': 'vt-running-title' },
        top,
        h('div', { style: { marginTop: 22 } },
          progressTitle,
          progressTrack,
          h(StageSteps, { job, t }),
          partial,
          cancelBanner,
          note))
    }

    function FailureView({ job, cancelled, t, onPickAgain, atCapacity, capacityMessage }) {
      const errorText = job.error ? localizedError(job.error, t) : ''
      return h('section', { className: 'vt-card vt-card-pad', role: 'alert' },
        h('div', { className: 'vt-job-top' },
          h('span', { className: 'vt-file-tile' }, fileIcon(job.fileName)),
          h('div', { className: 'vt-job-heading' },
            h('h2', null, job.fileName),
            h(MetaChips, { job, t }))),
        h('div', { className: 'vt-center', style: { minHeight: 0, padding: '28px 8px 16px' } },
          h('span', { className: 'vt-center-icon is-error' }, cancelled ? h(XIcon, { size: 22 }) : h(AlertIcon, { size: 22 })),
          h('h2', null, cancelled ? t('cancelledTitle') : t('failedTitle')),
          h('p', null, cancelled ? t('cancelledDesc') : (errorText || t('error.UNKNOWN'))),
          !cancelled && errorText ? h('p', { style: { opacity: .9 } }, t('failedHint')) : null,
          atCapacity
            ? h('p', { className: 'vt-hint', role: 'status', style: { marginTop: 5 } }, capacityMessage)
            : h('button', { type: 'button', className: 'vt-btn is-primary', onClick: onPickAgain, style: { marginTop: 5 } }, h(PlusIcon, { size: 14 }), t('pickAgain'))))
    }

    function fileIcon(name) {
      return isAudioName(name) ? h(WaveIcon, { size: 21 }) : h(FilmIcon, { size: 21 })
    }

    function ResultView({
      job, t, lang, tab, onTab, tabRefs, onTabKeyDown, copyState, onCopy,
      confirmDeleteId, onAskDelete, onCancelDelete, onConfirmDelete, deletingId, onNew,
      onAiCorrect, onAiRevert, aiModelCatalog, aiModel, onAiModelChange, atCapacity, capacityMessage,
    }) {
      const [aiInstructions, setAiInstructions] = useState('')
      const blocks = Array.isArray(job.ocr?.blocks) ? job.ocr.blocks : []
      const cues = Array.isArray(job.cues) ? job.cues : []
      const paragraphs = Array.isArray(job.paragraphs) ? job.paragraphs : []
      const stats = job.stats || {}
      const tabs = [
        { id: 'all', label: t('tab.all') },
        { id: 'timeline', label: t('tab.timeline'), count: cues.length },
        { id: 'ocr', label: t('tab.ocr'), count: blocks.length },
      ]
      const copyButtonState = copyState && copyState.scope === 'all' ? copyState.status : null
      const exportBase = `${API}/jobs/${job.id}/export?format=`
      const exportLang = lang === 'en' ? 'en' : 'zh'
      const exportSuffix = lang === 'zh' ? '-转写' : '-transcript'
      const warnings = Array.isArray(job.warnings) ? job.warnings : []
      const sourceInfo = sourceDisplay(job, t)
      const cleaningInfo = cleaningSummary(job, t)
      const speakerCount = visibleSpeakerCount(job)
      const dialogue = speakerCount > 1
      const speechTitle = dialogue ? t('resultDialogueTitle') : t('resultSpeechTitle')
      const speechHint = dialogue ? t('resultDialogueHint') : t('resultSpeechHint')
      const copySpeechLabel = dialogue ? t('resultCopyDialogue') : t('resultCopySpeech')
      const speakerPrefix = number => !dialogue || number === undefined || number === null
        ? null
        : h('span', { className: `vt-speaker-label${speakerToneClass(number)}` }, `${fmt(t, 'speakerLabel', { n: number })}: `)
      const ai = job.aiCorrection || null
      const aiBusy = ai?.status === 'processing'
      const aiApplied = Boolean(ai?.applied)
      const aiFailure = ai && (ai.status === 'failed' || ai.status === 'cancelled')
      const currentAiModelValue = resolveSelectedAiModel({ aiModel }, { aiModels: aiModelCatalog }) ? (aiModel || '') : ''
      const aiPanel = cues.length === 0 ? null : h('section', { className: 'vt-ai-card', 'aria-labelledby': 'vt-ai-title' },
        h('div', { className: 'vt-ai-head' },
          h('span', { className: 'vt-doc-heading-icon' }, h(DocIcon, { size: 16 })),
          h('h3', { id: 'vt-ai-title' }, t('aiTitle')),
          ai?.model ? h('span', { className: 'vt-ai-model' }, String(ai.model)) : null),
        aiBusy ? h('div', { className: 'vt-ai-working', role: 'status' },
          h(Spinner, { size: 16 }), h('span', null, t('aiWorking'))) : null,
        aiApplied ? h(React.Fragment, null,
          h('p', { className: 'vt-ai-status' }, h(CheckCircleIcon, { size: 14 }), h('span', null, fmt(t, 'aiApplied', {
            model: ai.model || '', changed: Number(ai.changedCues) || 0, speakers: Number(ai.changedSpeakers) || 0,
          }))),
          ai.usage ? h('p', { className: 'vt-ai-usage' }, fmt(t, 'aiUsage', {
            input: Number(ai.usage.inputTokens) || 0, output: Number(ai.usage.outputTokens) || 0,
          })) : null,
          h('p', { className: 'vt-ai-warning' }, h(InfoIcon, { size: 13 }), h('span', null, t('aiReview'))),
          Array.isArray(ai.notes) && ai.notes.length > 0 ? h('div', { className: 'vt-ai-notes' },
            h('strong', null, t('aiNotes')),
            h('ul', null, ai.notes.map((note, index) => h('li', { key: index }, note)))) : null,
          h('div', { className: 'vt-ai-actions' },
            h('button', { type: 'button', className: 'vt-btn is-ghost is-sm', onClick: onAiRevert }, t('aiRevert')))) : null,
        !aiBusy && !aiApplied ? h(React.Fragment, null,
          h('p', { className: 'vt-ai-description' }, t('aiDescription')),
          aiFailure ? h('p', { className: 'vt-ai-error', role: 'alert' },
            ai.status === 'cancelled' ? t('aiCancelled') : localizedError(ai.error, t)) : null,
          h('label', { className: 'vt-field vt-ai-field vt-opt-wide' },
            h('span', { className: 'vt-field-label', htmlFor: 'vt-ai-result-model' }, t('aiModelLabel')),
            h('span', { className: 'vt-select-wrap' },
              h('select', {
                id: 'vt-ai-result-model', className: 'vt-select', value: currentAiModelValue,
                disabled: !onAiModelChange, 'aria-label': t('aiModelLabel'),
                onChange: event => onAiModelChange && onAiModelChange(event.target.value),
              }, aiModelSelectOptions(aiModelCatalog, t)),
              h('span', { className: 'vt-select-chev', 'aria-hidden': true }, h(ChevronIcon, { size: 13 }))),
            h('p', { className: 'vt-glossary-help' }, aiModelCatalog?.available === false ? t('aiModelUnavailable') : t('aiModelHint'))),
          h('label', { className: 'vt-ai-field' },
            h('span', { className: 'vt-field-label' }, t('aiInstructionsLabel')),
            h('textarea', {
              className: 'vt-ai-input', rows: 2, value: aiInstructions, maxLength: 1200,
              placeholder: t('aiInstructionsPlaceholder'), spellCheck: false,
              onChange: event => setAiInstructions(event.target.value),
            })),
          h('div', { className: 'vt-ai-actions' },
            h('button', { type: 'button', className: 'vt-btn is-sm', onClick: () => onAiCorrect(aiInstructions) },
              h(DocIcon, { size: 14 }), aiFailure ? t('aiRetry') : t('aiButton')))) : null)
      return h(React.Fragment, null,
        h('section', { className: 'vt-card vt-result-head', 'aria-labelledby': 'vt-result-title' },
          h('span', { className: 'vt-result-done' }, h(CheckCircleIcon, { size: 15 }), t('resultDone')),
          h('h2', { id: 'vt-result-title' }, job.fileName),
          h('div', { className: 'vt-meta-row', style: { marginTop: 10 } },
            h('span', { className: 'vt-chip is-source' }, fmt(t, 'resultSourceChip', { value: sourceInfo })),
            job.source?.kind === 'url' && job.source.author ? h('span', { className: 'vt-chip' }, fmt(t, 'resultAuthorChip', { value: job.source.author })) : null,
            job.media?.duration ? h('span', { className: 'vt-chip' }, fmt(t, 'resultMetaDuration', { value: formatClock(job.media.duration) })) : null,
            job.media?.width && job.media?.height ? h('span', { className: 'vt-chip' }, `${job.media.width} × ${job.media.height}`) : null,
            job.language ? h('span', { className: 'vt-chip' }, fmt(t, 'resultMetaLanguage', { value: languageLabel(job.language, t) })) : null,
            stats.totalChars ? h('span', { className: 'vt-chip' }, fmt(t, 'resultMetaWords', { n: stats.totalChars })) : null,
            cues.length ? h('span', { className: 'vt-chip' }, fmt(t, 'resultMetaSpeech', { n: cues.length })) : null,
            dialogue ? h('span', { className: 'vt-chip' }, fmt(t, 'diarizeCount', { n: speakerCount })) : null,
            blocks.length ? h('span', { className: 'vt-chip' }, fmt(t, 'resultMetaOcr', { n: blocks.length })) : null,
            cleaningInfo ? h('span', { className: 'vt-chip' }, fmt(t, 'resultCleaningSummary', { details: cleaningInfo })) : null),
          job.source?.kind === 'url' && job.source.url
            ? h('p', { className: 'vt-source-url' }, h(LinkIcon, { size: 12 }), h('span', null, job.source.url))
            : null,
          dialogue && job.options?.diarize && !Number(job.options?.diarizeSpeakers || 0)
            ? h('p', { className: 'vt-hint', style: { marginTop: 10 } }, t('diarizationAutoHint'))
            : null,
          h('div', { className: 'vt-result-actions' },
            h(CopyButton, {
              label: t('resultCopyAll'), copiedLabel: copyButtonState === 'failed' ? t('resultCopyFailed') : t('resultCopied'),
              state: copyButtonState, onClick: () => onCopy('all'),
            }),
            h('a', { className: 'vt-btn is-primary', href: `${exportBase}markdown&lang=${exportLang}`, download: `${fileStem(job.fileName)}${exportSuffix}.md` },
              h(DownloadIcon, { size: 14 }), t('resultExportMd')),
            h('a', { className: 'vt-btn', href: `${exportBase}srt&lang=${exportLang}`, download: `${fileStem(job.fileName)}${exportSuffix}.srt` },
              h(DownloadIcon, { size: 14 }), t('resultExportSrt')),
            h('a', { className: 'vt-btn', href: `${exportBase}txt&lang=${exportLang}`, download: `${fileStem(job.fileName)}${exportSuffix}.txt` },
              h(DownloadIcon, { size: 14 }), t('resultExportTxt')),
            h('a', { className: 'vt-btn is-ghost', href: `${exportBase}json&lang=${exportLang}`, download: `${fileStem(job.fileName)}${exportSuffix}.json` },
              t('resultExportJson')),
            h('span', { className: 'vt-spacer' }),
            atCapacity
              ? h('span', { className: 'vt-hint', role: 'status' }, capacityMessage)
              : h('button', { type: 'button', className: 'vt-btn is-ghost', onClick: onNew }, h(PlusIcon, { size: 14 }), t('resultNew')))),
        warnings.length > 0 ? h('div', { className: 'vt-banner is-warn', role: 'status' },
          h('span', { className: 'vt-banner-icon' }, h(InfoIcon, { size: 15 })),
          h('div', { className: 'vt-banner-copy' },
            h('strong', { style: { fontWeight: 600 } }, `${t('resultWarnings')}${lang === 'zh' ? '：' : ': '}`),
            h('ul', { className: 'vt-warning-list' },
               warnings.map((warning, index) => h('li', { key: index }, localizedWarning(warning, t)))))) : null,
        aiPanel,
        h('div', { className: 'vt-tabs', role: 'tablist', 'aria-label': t('pageTitle') },
          tabs.map((item, index) => h('button', {
            key: item.id, ref: element => { tabRefs.current[index] = element }, type: 'button', role: 'tab',
            'aria-selected': tab === item.id,
            tabIndex: tab === item.id ? 0 : -1, className: `vt-tab ${tab === item.id ? 'is-active' : ''}`.trim(),
            onClick: () => onTab(item.id), onKeyDown: event => onTabKeyDown(event, index),
          }, h('span', null, item.label), item.count !== undefined ? h('span', { className: 'vt-tab-count' }, String(item.count)) : null))),
        h('section', {
          className: 'vt-card vt-doc-card', role: 'tabpanel',
          'aria-label': (tabs.find(item => item.id === tab) || tabs[0]).label, tabIndex: 0,
        },
        tab === 'all' ? h(React.Fragment, null,
          h('div', { className: 'vt-doc-section' },
            h('div', { className: 'vt-doc-heading' },
              h('span', { className: 'vt-doc-heading-icon' }, h(WaveIcon, { size: 16 })),
              h('h3', null, `${speechTitle} · ${cues.length}`),
              paragraphs.length > 0 ? h(CopyButton, {
                label: copySpeechLabel, copiedLabel: copyState?.scope === 'speech' && copyState.status === 'failed' ? t('resultCopyFailed') : t('resultCopiedLabel'),
                state: copyState?.scope === 'speech' ? copyState.status : null, onClick: () => onCopy('speech'),
              }) : null),
            paragraphs.length > 0 ? h('p', { className: 'vt-hint' }, speechHint) : null,
            paragraphs.length > 0
              ? paragraphs.map((paragraph, index) => h('div', {
                key: index, className: `vt-paragraph${dialogue ? ' has-speaker' : ''}`,
              },
              dialogue
                ? h('span', { className: `vt-paragraph-speaker${speakerToneClass(paragraph.speaker)}` },
                  paragraph.speaker === undefined || paragraph.speaker === null || paragraph.speaker === ''
                    ? '\u00a0'
                    : fmt(t, 'speakerLabel', { n: paragraph.speaker }))
                : null,
              h('p', { className: 'vt-paragraph-text' }, paragraph.text)))
              : h('p', { className: 'vt-empty' }, t('resultSpeechEmpty'))),
          h('div', { className: 'vt-doc-section' },
            h('div', { className: 'vt-doc-heading' },
              h('span', { className: 'vt-doc-heading-icon' }, h(ScanIcon, { size: 16 })),
              h('h3', null, `${t('resultScreenTitle')} · ${blocks.length}`),
              blocks.length > 0 ? h(CopyButton, {
                label: t('resultCopyOcr'), copiedLabel: copyState?.scope === 'ocr' && copyState.status === 'failed' ? t('resultCopyFailed') : t('resultCopiedLabel'),
                state: copyState?.scope === 'ocr' ? copyState.status : null, onClick: () => onCopy('ocr'),
              }) : null),
            renderOcrContent(job, blocks, t)))
        : null,
        tab === 'timeline' ? h(React.Fragment, null,
          h('div', { className: 'vt-doc-heading' },
            h('span', { className: 'vt-doc-heading-icon' }, h(ClockIcon, { size: 16 })),
            h('h3', null, `${speechTitle} · ${cues.length}`)),
          h('p', { className: 'vt-hint' }, t('resultTimelineHint')),
          cues.length > 0 ? h('ol', { className: 'vt-cue-list' },
            cues.map((cue, index) => h('li', { key: index, className: 'vt-cue' },
              h('span', { className: 'vt-cue-time' }, `${formatClock(cue.start)} – ${formatClock(cue.end)}`),
              h('p', { className: 'vt-cue-text' }, speakerPrefix(cue.speaker), cue.text))))
            : h('p', { className: 'vt-empty' }, t('resultSpeechEmpty')))
        : null,
        tab === 'ocr' ? h(React.Fragment, null,
          h('div', { className: 'vt-doc-heading' },
            h('span', { className: 'vt-doc-heading-icon' }, h(ScanIcon, { size: 16 })),
            h('h3', null, `${t('resultScreenTitle')} · ${blocks.length}`),
            blocks.length > 0 ? h(CopyButton, {
              label: t('resultCopyOcr'), copiedLabel: copyState?.scope === 'ocr' && copyState.status === 'failed' ? t('resultCopyFailed') : t('resultCopiedLabel'),
              state: copyState?.scope === 'ocr' ? copyState.status : null, onClick: () => onCopy('ocr'),
            }) : null),
          renderOcrContent(job, blocks, t)) : null))
    }

    function renderOcrContent(job, blocks, t) {
      if (job.ocr && job.ocr.hasVideo === false) return h('p', { className: 'vt-empty' }, t('resultOcrNoVideo'))
      if (!job.ocr || job.ocr.enabled === false) return h('p', { className: 'vt-empty' }, t('resultOcrDisabled'))
      if (job.ocr.error) {
        return h('div', { className: 'vt-banner is-warn', role: 'status' },
          h('span', { className: 'vt-banner-icon' }, h(InfoIcon, { size: 15 })),
          h('span', { className: 'vt-banner-copy' }, `${t('resultOcrFailed')} ${localizedError(job.ocr.error, t)}`))
      }
      if (blocks.length === 0) return h('p', { className: 'vt-empty' }, t('resultOcrEmpty'))
      return h(React.Fragment, null,
        h('p', { className: 'vt-hint' }, t('resultOcrHint')),
        h('div', { className: 'vt-ocr-list' },
          blocks.map((block, index) => h('div', { key: index, className: 'vt-ocr-item' },
            h('p', { className: 'vt-ocr-time' }, h(ClockIcon, { size: 11 }), `${formatClock(block.start)} – ${formatClock(block.end)}`),
            h('p', { className: 'vt-ocr-text' }, block.text)))))
    }

    function HistoryPanel({
      jobs, currentId, t, lang, confirmDeleteId, onSelect, onNew, onAskDelete, onCancelDelete,
      onConfirmDelete, deletingId, busy, busyMessage, locked,
    }) {
      const trashRefs = useRef(new Map())
      const mainRefs = useRef(new Map())
      const newRef = useRef(null)
      const previousConfirmRef = useRef(null)

      useEffect(() => {
        const previous = previousConfirmRef.current
        if (confirmDeleteId) {
          previousConfirmRef.current = confirmDeleteId
          return
        }
        if (!previous) return
        previousConfirmRef.current = null
        const trash = trashRefs.current.get(previous)
        if (trash && trash.isConnected && !trash.disabled) {
          trash.focus()
          return
        }
        for (const job of jobs) {
          const button = mainRefs.current.get(job.id)
          if (button && button.isConnected && !button.disabled) {
            button.focus()
            return
          }
        }
        if (newRef.current && newRef.current.isConnected && !newRef.current.disabled) newRef.current.focus()
      }, [confirmDeleteId, jobs])

      return h('aside', { className: 'vt-history', 'aria-label': t('recent') },
        h('div', { className: 'vt-history-head' },
          h('h2', null, t('recent')),
          h('span', { className: 'vt-history-count' }, fmt(t, 'recentCount', { n: jobs.length })),
          h('button', {
            ref: newRef, type: 'button', className: 'vt-btn is-sm', onClick: onNew, disabled: Boolean(busy),
            title: busy ? busyMessage : t('newJob'), 'aria-describedby': busy ? 'vt-history-busy-message' : undefined,
          }, h(PlusIcon, { size: 13 }), t('newJob'))),
        busy ? h('span', { id: 'vt-history-busy-message', className: 'vt-sr' }, busyMessage) : null,
        h('div', { className: 'vt-history-list' },
          jobs.length === 0 ? h('div', { className: 'vt-history-empty' }, t('recent'))
            : jobs.map(entry => h('div', { key: entry.id, className: `vt-history-item ${entry.id === currentId ? 'is-active' : ''}`.trim() },
              h('div', { className: 'vt-history-row' },
                h('button', {
                  ref: element => {
                    if (element) mainRefs.current.set(entry.id, element)
                    else mainRefs.current.delete(entry.id)
                  },
                  type: 'button', className: 'vt-history-main', onClick: () => onSelect(entry.id),
                  'aria-current': entry.id === currentId ? 'true' : undefined,
                },
                h('span', { className: 'vt-history-icon' }, fileIcon(entry.fileName)),
                h('span', { className: 'vt-history-copy' },
                  h('span', { className: 'vt-history-name', title: entry.fileName }, entry.fileName),
                  h('span', { className: 'vt-history-meta' },
                    h('span', { className: `vt-state-dot is-${entry.status === 'processing' ? 'processing' : entry.status}` }),
                    h('span', null, historyStatus(entry, t)),
                    h('span', { className: 'vt-history-time' }, formatDate(entry.updatedAt || entry.createdAt, lang))),
                  entry.excerpt ? h('span', { className: 'vt-history-meta', style: { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, entry.excerpt) : null)),
                entry.status === 'processing' || locked ? null : h('button', {
                  ref: element => {
                    if (element) trashRefs.current.set(entry.id, element)
                    else trashRefs.current.delete(entry.id)
                  },
                  type: 'button', className: 'vt-history-delete', title: t('delete'), 'aria-label': `${t('delete')} ${entry.fileName}`,
                  onClick: event => { event.stopPropagation(); onAskDelete(entry.id) },
                }, h(TrashIcon, { size: 14 }))),
              confirmDeleteId === entry.id && !locked ? h('div', { className: 'vt-history-confirm', role: 'group', 'aria-label': t('confirmDelete') },
                h('span', null, t('confirmDelete')),
                h('button', { type: 'button', className: 'vt-btn is-sm is-danger', onClick: () => onConfirmDelete(entry.id), disabled: deletingId === entry.id }, deletingId === entry.id ? t('deleting') : t('delete')),
                h('button', { type: 'button', className: 'vt-btn is-sm is-ghost', onClick: onCancelDelete, disabled: deletingId === entry.id }, t('cancel'))) : null))))
    }

    function historyStatus(entry, t) {
      const key = 'status.' + entry.status
      const value = t(key)
      const named = value === key ? entry.status : value
      if (entry.status === 'processing') {
        const stage = stageLabel(entry, t)
        const percent = Math.round(Number(entry.progress?.percent) || 0)
        return `${stage || named} ${percent}%`
      }
      if (entry.status === 'completed') {
        const stats = entry.stats || {}
        return `${fmt(t, 'resultMetaSpeech', { n: stats.speechCues || 0 })} · ${fmt(t, 'resultMetaOcr', { n: stats.ocrBlocks || 0 })}`
      }
      return named
    }

    function activeJobIdsFromState(state) {
      if (Array.isArray(state?.activeJobIds)) {
        return state.activeJobIds.filter(id => typeof id === 'string' && id)
      }
      return state?.activeJobId ? [state.activeJobId] : []
    }

    function primaryActiveJobId(state) {
      return activeJobIdsFromState(state)[0] || null
    }

    function makePage(t, getLang) {
      return function VideoToTextPage() {
        const lang = getLang()
        const [server, setServer] = useState(null)
        const [init, setInit] = useState(true)
        const [initNonce, setInitNonce] = useState(0)
        const [loadError, setLoadError] = useState(null)
        const [currentId, setCurrentId] = useState(null)
        const [currentJob, setCurrentJob] = useState(null)
        const [compose, setCompose] = useState(false)
        const [upload, setUpload] = useState(null)
        const [uploadError, setUploadError] = useState(null)
        const [jobError, setJobError] = useState(null)
        const [jobLoading, setJobLoading] = useState(false)
        const [bannerError, setBannerError] = useState(null)
        const [tab, setTab] = useState('all')
        const [copyState, setCopyState] = useState(null)
        const [cancelling, setCancelling] = useState(false)
        const [cancelError, setCancelError] = useState(null)
        const [confirmDeleteId, setConfirmDeleteId] = useState(null)
        const [deletingId, setDeletingId] = useState(null)
        const [initialPrefs] = useState(() => readStoredPrefs())
        const [prefs, setPrefs] = useState(() => initialPrefs || DEFAULT_PREFS)
        const [linkSubmitting, setLinkSubmitting] = useState(false)

        const aliveRef = useRef(true)
        const currentIdRef = useRef(null)
        currentIdRef.current = currentId
        const currentJobRef = useRef(null)
        currentJobRef.current = currentJob
        const composeRef = useRef(false)
        composeRef.current = compose
        const uploadRef = useRef(null)
        uploadRef.current = upload
        const xhrRef = useRef(null)
        const uploadSessionRef = useRef(null)
        const uploadControllerRef = useRef(null)
        const jobReqRef = useRef(0)
        const pollBusyRef = useRef(false)
        const scrollRef = useRef(null)
        const copyTimerRef = useRef(null)
        const tabRefs = useRef([])
        const prefsStoredRef = useRef(Boolean(initialPrefs))
        const mainRef = useRef(null)
        const lastViewRef = useRef(null)

        const loadJob = useCallback(async (id, quiet = false) => {
          const seq = ++jobReqRef.current
          if (!quiet && aliveRef.current) setJobLoading(true)
          try {
            const payload = await requestJson(`${API}/jobs/${id}`)
            if (!aliveRef.current || seq !== jobReqRef.current || currentIdRef.current !== id) return
            setCurrentJob(payload.job)
            setJobError(null)
          } catch (error) {
            if (!aliveRef.current || seq !== jobReqRef.current || currentIdRef.current !== id) return
            if (!quiet) setJobError(error)
          } finally {
            if (!quiet && aliveRef.current && currentIdRef.current === id) setJobLoading(false)
          }
        }, [])

        const applyServer = useCallback((state) => {
          if (aliveRef.current) setServer(state)
        }, [])

        const refreshServer = useCallback(async (silent = true) => {
          try {
            const state = await requestJson(`${API}/state`)
            applyServer(state)
            return state
          } catch (error) {
            if (!silent) throw error
            return null
          }
        }, [applyServer])

        const noteJobStarted = useCallback((newJob) => {
          setServer(previous => {
            if (!previous) return previous
            const previousIds = activeJobIdsFromState(previous)
            const alreadyActive = previousIds.includes(newJob.id)
            const activeIds = previousIds.filter(id => id !== newJob.id)
            const maxConcurrent = Number(previous.limits?.maxConcurrentJobs) || 1
            const activeTranscriptions = Math.min(
              maxConcurrent,
              (Number(previous.runtime?.activeTranscriptions) || 0) + (alreadyActive ? 0 : 1),
            )
            return {
              ...previous,
              activeJobId: activeIds[0] || newJob.id,
              activeJobIds: [...activeIds, newJob.id],
              runtime: { ...(previous.runtime || {}), processing: true, activeTranscriptions },
            }
          })
        }, [])

        const retryPythonRuntime = useCallback(async () => {
          try {
            await requestJson(`${API}/runtime/install`, { method: 'POST' })
            await refreshServer(true)
          } catch (error) {
            if (aliveRef.current) setBannerError(error)
          }
        }, [refreshServer])

        useEffect(() => {
          aliveRef.current = true
          let cancelled = false
          setInit(true)
          setLoadError(null)
          ;(async () => {
            try {
              const state = await requestJson(`${API}/state`)
              if (cancelled || !aliveRef.current) return
              setServer(state)
              const first = primaryActiveJobId(state) || (state.jobs[0] && state.jobs[0].id) || null
              currentIdRef.current = first
              setCurrentId(first)
              setCompose(!first)
              if (!prefsStoredRef.current) {
                setPrefs(defaultPrefsFromState(state))
              }
              if (first) await loadJob(first, true)
              if (!cancelled && aliveRef.current) setInit(false)
            } catch (error) {
              if (!cancelled && aliveRef.current) {
                setLoadError(error)
                setInit(false)
              }
            }
          })()
          return () => { cancelled = true }
        }, [initNonce, loadJob])

        useEffect(() => () => {
          aliveRef.current = false
          if (xhrRef.current) { try { xhrRef.current.abort() } catch { /* ignore */ } }
          if (uploadControllerRef.current) { try { uploadControllerRef.current.abort() } catch { /* ignore */ } }
          if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
        }, [])

        useEffect(() => {
          if (init || !server) return
          transientPrefsJson = JSON.stringify(prefs)
        }, [prefs, init, server])

        const live = Boolean(upload) || activeJobIdsFromState(server).length > 0 || currentJob?.status === 'processing'
          || currentJob?.aiCorrection?.status === 'processing'
          || server?.runtime?.pythonRuntime?.status === 'installing'
        useEffect(() => {
          if (!live) return undefined
          let stopped = false
          const tick = async () => {
            if (pollBusyRef.current) return
            pollBusyRef.current = true
            try {
              const state = await requestJson(`${API}/state`)
              if (stopped || !aliveRef.current) return
              setServer(state)
              const activeIds = activeJobIdsFromState(state)
              const current = currentIdRef.current
              if (current) {
                const entry = state.jobs.find(item => item.id === current)
                const currentIsRunning = currentJobRef.current && currentJobRef.current.id === current && currentJobRef.current.status === 'processing'
                const currentAiPending = currentJobRef.current && currentJobRef.current.id === current && currentJobRef.current.aiCorrection?.status === 'processing'
                if (entry) {
                  if (activeIds.includes(current) || entry.status === 'processing' || currentIsRunning || currentAiPending) await loadJob(current, true)
                  else if (!currentJobRef.current) await loadJob(current, true)
                }
                else if (!composeRef.current) {
                  const next = primaryActiveJobId(state) || (state.jobs[0] && state.jobs[0].id) || null
                  currentIdRef.current = next
                  setCurrentId(next)
                  setCompose(!next)
                  if (next) await loadJob(next, true)
                  else setCurrentJob(null)
                }
              }
            } catch { /* transient polling failure; the next tick retries */ } finally {
              pollBusyRef.current = false
            }
          }
          tick()
          const timer = setInterval(tick, 850)
          return () => { stopped = true; clearInterval(timer) }
        }, [live, loadJob])

        useEffect(() => {
          const scroller = scrollRef.current
          if (scroller) scroller.scrollTo({ top: 0, behavior: 'auto' })
        }, [currentId, compose, Boolean(upload)])

        useEffect(() => {
          if (copyTimerRef.current) { clearTimeout(copyTimerRef.current); copyTimerRef.current = null }
          setCopyState(null)
          setCancelError(null)
          setCancelling(false)
          setTab('all')
          setConfirmDeleteId(null)
        }, [currentId])

        const selectJob = useCallback((id) => {
          if (!id) return
          currentIdRef.current = id
          setCurrentId(id)
          setCompose(false)
          setUploadError(null)
          setJobError(null)
          setBannerError(null)
          setConfirmDeleteId(null)
          setCurrentJob(previous => previous && previous.id === id ? previous : null)
          loadJob(id, false)
        }, [loadJob])

        const openCompose = useCallback(() => {
          if (xhrRef.current) return
          currentIdRef.current = null
          setCurrentId(null)
          setCurrentJob(null)
          setCompose(true)
          setUploadError(null)
          setJobError(null)
          setBannerError(null)
          jobReqRef.current += 1
        }, [])

        const updatePrefs = useCallback((patch) => {
          setPrefs(previous => {
            const next = { ...previous, ...patch }
            prefsStoredRef.current = true
            return next
          })
        }, [])

        const changeSourceMode = useCallback((mode) => {
          setUploadError(null)
          updatePrefs({ mode: mode === 'url' ? 'url' : 'file' })
        }, [updatePrefs])

        const startUrlJob = useCallback(async (rawUrl) => {
          if (!server) return
          if (linkSubmitting) return
          const value = String(rawUrl || '').trim()
          if (!value) { setUploadError({ code: 'URL_REQUIRED', message: '' }); return }
          setLinkSubmitting(true)
          setUploadError(null)
          setBannerError(null)
          setJobError(null)
          setConfirmDeleteId(null)
          const selectedAiModel = resolveSelectedAiModel(prefs, server)
          try {
            const payload = await requestJson(`${API}/url-jobs`, {
              method: 'POST', headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                url: value,
                options: {
                  language: prefs.urlLanguage, ocr: Boolean(prefs.urlOcr),
                  ocrIntervalSeconds: prefs.ocrIntervalSeconds, glossary: prefs.terms || '',
                  diarize: Boolean(prefs.urlDiarize),
                  diarizeSpeakers: Number(prefs.diarizeSpeakers) || 0,
                  aiProofread: Boolean(prefs.urlAiProofread),
                  aiInstructions: prefs.aiInstructions || '',
                  aiProvider: selectedAiModel?.provider || '',
                  aiModel: selectedAiModel?.model || '',
                },
              }),
            })
            if (!aliveRef.current) return
            const newJob = payload.job
            jobReqRef.current += 1
            currentIdRef.current = newJob.id
            setCurrentId(newJob.id)
            setCurrentJob(newJob)
            setCompose(false)
            setTab('all')
            noteJobStarted(newJob)
            refreshServer(true)
          } catch (error) {
            if (aliveRef.current) setUploadError(error)
          } finally {
            if (aliveRef.current) setLinkSubmitting(false)
          }
        }, [server, prefs, linkSubmitting, refreshServer, noteJobStarted])

        const startAiCorrection = useCallback(async (instructions) => {
          const job = currentJobRef.current
          if (!job || job.status !== 'completed') return
          if (job.aiCorrection?.status === 'processing' || job.aiCorrection?.applied) return
          const selectedAiModel = resolveSelectedAiModel(prefs, server)
          try {
            const payload = await requestJson(`${API}/jobs/${job.id}/ai-correct`, {
              method: 'POST', headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                instructions: String(instructions || ''),
                provider: selectedAiModel?.provider || '',
                model: selectedAiModel?.model || '',
              }),
            })
            if (!aliveRef.current || currentIdRef.current !== job.id) return
            setCurrentJob(payload.job)
            setBannerError(null)
            refreshServer(true)
          } catch (error) {
            if (aliveRef.current) setBannerError(error)
          }
        }, [prefs, server, refreshServer])

        const revertAiCorrection = useCallback(async () => {
          const job = currentJobRef.current
          if (!job) return
          try {
            const payload = await requestJson(`${API}/jobs/${job.id}/ai-revert`, { method: 'POST' })
            if (!aliveRef.current || currentIdRef.current !== job.id) return
            setCurrentJob(payload.job)
            setBannerError(null)
            refreshServer(true)
          } catch (error) {
            if (aliveRef.current) setBannerError(error)
          }
        }, [refreshServer])

        const discardUploadSession = useCallback((sessionId) => {
          if (!sessionId) return
          fetch(`${API}/upload-sessions/${sessionId}`, { method: 'DELETE' }).catch(() => {})
        }, [])

        const finishUploadFailure = useCallback((info) => {
          const sessionId = uploadSessionRef.current
          uploadSessionRef.current = null
          const controller = uploadControllerRef.current
          uploadControllerRef.current = null
          if (controller) { try { controller.abort() } catch { /* ignore */ } }
          xhrRef.current = null
          if (sessionId) discardUploadSession(String(sessionId))
          if (!aliveRef.current) return
          setUpload(null)
          setUploadError(info)
          setCompose(true)
          currentIdRef.current = null
          setCurrentId(null)
          setCurrentJob(null)
          jobReqRef.current += 1
          refreshServer(true)
        }, [discardUploadSession, refreshServer])

        const startUpload = useCallback((file) => {
          if (!file) return
          if (xhrRef.current || uploadControllerRef.current) return
          if (!server) return
          const ext = fileExtension(file.name)
          const allowed = server.limits && Array.isArray(server.limits.allowedExtensions) ? server.limits.allowedExtensions : null
          if (!ext || (allowed && !allowed.includes(ext))) { setUploadError({ code: 'UNSUPPORTED_MEDIA', message: '' }); return }
          if (Number(file.size) > Number(server.limits?.maxUploadBytes || 0)) { setUploadError({ code: 'UPLOAD_TOO_LARGE', message: '' }); return }
          if (!(Number(file.size) > 0)) { setUploadError({ code: 'EMPTY_FILE', message: '' }); return }
          setUploadError(null)
          setBannerError(null)
          setJobError(null)
          setConfirmDeleteId(null)
          jobReqRef.current += 1
          currentIdRef.current = null
          setCurrentId(null)
          setCurrentJob(null)
          setCompose(false)
          setUpload({ fileName: file.name, fileSize: file.size, percent: 0 })
          const controller = new AbortController()
          uploadControllerRef.current = controller
          const selectedAiModel = resolveSelectedAiModel(prefs, server)
          const options = {
            language: prefs.localLanguage, ocr: Boolean(prefs.localOcr),
            ocrIntervalSeconds: prefs.ocrIntervalSeconds, glossary: prefs.terms || '',
            diarize: Boolean(prefs.localDiarize),
            diarizeSpeakers: Number(prefs.diarizeSpeakers) || 0,
            aiProofread: Boolean(prefs.localAiProofread),
            aiInstructions: prefs.aiInstructions || '',
            aiProvider: selectedAiModel?.provider || '',
            aiModel: selectedAiModel?.model || '',
          }
          ;(async () => {
            let session
            try {
              session = await requestJson(`${API}/upload-sessions`, {
                method: 'POST', headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ fileName: file.name, fileSize: file.size, options }),
                signal: controller.signal,
              })
            } catch (error) {
              if (!aliveRef.current) return
              if (controller.signal.aborted || uploadControllerRef.current !== controller) return
              finishUploadFailure(error && error.code ? error : { code: 'UPLOAD_FAILED', message: '' })
              return
            }
            if (!aliveRef.current) return
            if (controller.signal.aborted || uploadControllerRef.current !== controller) {
              const staleId = session.job?.id || session.upload?.jobId
              if (staleId) discardUploadSession(String(staleId))
              return
            }
            const sessionId = session.job?.id || session.upload?.jobId
            if (!sessionId || !session.uploadUrl) {
              finishUploadFailure({ code: 'UPLOAD_FAILED', message: '' })
              return
            }
            uploadSessionRef.current = String(sessionId)
            const xhr = new XMLHttpRequest()
            xhrRef.current = xhr
            xhr.open('POST', session.uploadUrl)
            xhr.setRequestHeader('Content-Type', 'application/octet-stream')
            xhr.upload.onprogress = event => {
              if (!aliveRef.current || xhrRef.current !== xhr) return
              const total = event.lengthComputable && event.total ? event.total : file.size
              const percent = total ? Math.min(100, event.loaded / total * 100) : 0
              setUpload(previous => previous ? { ...previous, percent } : previous)
            }
            xhr.onload = () => {
              if (xhrRef.current !== xhr) return
              let payload
              try { payload = JSON.parse(xhr.responseText) } catch { payload = null }
              if (xhr.status >= 200 && xhr.status < 300 && payload && payload.ok) {
                xhrRef.current = null
                uploadSessionRef.current = null
                uploadControllerRef.current = null
                const newJob = payload.job
                if (!aliveRef.current) return
                setUpload(null)
                setUploadError(null)
                currentIdRef.current = newJob.id
                setCurrentId(newJob.id)
                setCurrentJob(newJob)
                setCompose(false)
                setTab('all')
                noteJobStarted(newJob)
                jobReqRef.current += 1
                refreshServer(true)
              } else {
                const info = payload && payload.error ? payload.error : { code: 'UPLOAD_FAILED', message: '' }
                finishUploadFailure(info)
              }
            }
            xhr.onerror = () => {
              if (xhrRef.current === xhr) finishUploadFailure({ code: 'NETWORK_ERROR', message: '' })
            }
            xhr.onabort = () => {
              if (xhrRef.current === xhr) finishUploadFailure({ code: 'UPLOAD_CANCELLED', message: '' })
            }
            try { xhr.send(file) } catch {
              if (xhrRef.current === xhr) finishUploadFailure({ code: 'UPLOAD_FAILED', message: '' })
            }
          })()
        }, [server, prefs, finishUploadFailure, refreshServer, discardUploadSession, noteJobStarted])

        const cancelUpload = useCallback(() => {
          const xhr = xhrRef.current
          if (xhr) {
            xhrRef.current = null
            try { xhr.abort() } catch { /* ignore */ }
          }
          finishUploadFailure({ code: 'UPLOAD_CANCELLED', message: '' })
        }, [finishUploadFailure])

        const cancelJob = useCallback(async () => {
          const job = currentJob
          if (!job || cancelling) return
          setCancelling(true)
          setCancelError(null)
          try {
            const payload = await requestJson(`${API}/jobs/${job.id}/cancel`, { method: 'POST' })
            if (!aliveRef.current || currentIdRef.current !== job.id) return
            setCurrentJob(payload.job)
            await refreshServer(true)
          } catch (error) {
            if (aliveRef.current) setCancelError(error)
          } finally {
            if (aliveRef.current) setCancelling(false)
          }
        }, [currentJob, cancelling, refreshServer])

        const deleteJob = useCallback(async (id) => {
          if (!id || deletingId) return
          setDeletingId(id)
          try {
            await requestJson(`${API}/jobs/${id}`, { method: 'DELETE' })
            if (!aliveRef.current) return
            const state = await requestJson(`${API}/state`)
            if (!aliveRef.current) return
            setServer(state)
            setConfirmDeleteId(null)
            if (currentIdRef.current === id) {
              const next = primaryActiveJobId(state) || (state.jobs[0] && state.jobs[0].id) || null
              if (next) selectJob(next)
              else openCompose()
            }
          } catch (error) {
            if (aliveRef.current) setBannerError(error)
          } finally {
            if (aliveRef.current) setDeletingId(null)
          }
        }, [deletingId, selectJob, openCompose])

        const copy = useCallback(async (scope) => {
          if (!currentJob) return
          const text = clipboardText(currentJob, t, scope, lang)
          let ok = true
          try {
            if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
              await navigator.clipboard.writeText(text)
            } else {
              const area = document.createElement('textarea')
              area.value = text
              area.style.position = 'fixed'
              area.style.opacity = '0'
              document.body.appendChild(area)
              area.select()
              ok = document.execCommand('copy')
              document.body.removeChild(area)
              if (!ok) throw new Error('copy failed')
            }
          } catch {
            ok = false
          }
          if (!aliveRef.current) return
          setCopyState({ scope, status: ok ? 'ok' : 'failed' })
          if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
          copyTimerRef.current = setTimeout(() => {
            copyTimerRef.current = null
            if (aliveRef.current) setCopyState(previous => previous && previous.scope === scope ? null : previous)
          }, 1900)
        }, [currentJob, t, lang])

        const onTab = useCallback((next) => { setTab(next) }, [])
        const onTabKeyDown = useCallback((event, index) => {
          if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft' && event.key !== 'Home' && event.key !== 'End') return
          event.preventDefault()
          let nextIndex = index
          if (event.key === 'ArrowRight') nextIndex = (index + 1) % TABS.length
          else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + TABS.length) % TABS.length
          else if (event.key === 'Home') nextIndex = 0
          else nextIndex = TABS.length - 1
          setTab(TABS[nextIndex])
          const element = tabRefs.current[nextIndex]
          if (element && typeof element.focus === 'function') element.focus()
        }, [])

        const jobs = server && Array.isArray(server.jobs) ? server.jobs : []
        const maxConcurrentJobs = Math.max(1, Number(server?.limits?.maxConcurrentJobs) || 1)
        const reportedActive = Number(server?.runtime?.activeTranscriptions)
        const activeTranscriptions = Number.isFinite(reportedActive)
          ? reportedActive
          : jobs.filter(job => job.status === 'processing').length
        const atCapacity = Boolean(server) && activeTranscriptions >= maxConcurrentJobs
        const capacityMessage = fmt(t, 'uploadBusy', { max: maxConcurrentJobs })
        const activeIds = activeJobIdsFromState(server)
        const viewUpload = () => {
          if (!upload) return
          jobReqRef.current += 1
          currentIdRef.current = null
          setCurrentId(null)
          setCurrentJob(null)
          setJobLoading(false)
          setCompose(false)
          setJobError(null)
        }
        const viewActive = () => {
          const id = activeIds.find(candidate => jobs.some(job => job.id === candidate))
            || server?.activeJobId
          if (id) selectJob(id)
        }
        let mainContent
        if (init) {
          mainContent = h('div', { className: 'vt-center', role: 'status' },
            h('span', { className: 'vt-center-icon' }, h(Spinner, { size: 22 })),
            h('p', null, t('loadingState')))
        } else if (loadError && !server) {
          mainContent = h('div', { className: 'vt-card vt-center', role: 'alert' },
            h('span', { className: 'vt-center-icon is-error' }, h(AlertIcon, { size: 22 })),
            h('h2', null, t('loadFailed')),
            h('p', null, localizedError(loadError, t)),
            h('button', { type: 'button', className: 'vt-btn is-primary', onClick: () => setInitNonce(value => value + 1) }, h(RefreshIcon, { size: 14 }), t('retry')))
        } else if (upload && !currentId) {
          mainContent = h(UploadView, { upload, t, onCancel: cancelUpload })
        } else if (compose || !currentId) {
          mainContent = h(ComposeView, {
            server, prefs, onPrefChange: updatePrefs, busy: atCapacity,
            runningCount: activeTranscriptions, maxConcurrent: maxConcurrentJobs,
            onModeChange: changeSourceMode, uploadError, onFile: startUpload,
            onUrlSubmit: startUrlJob, linkSubmitting,
            onViewActive: viewActive, t,
          })
        } else if (jobLoading && !currentJob) {
          mainContent = h('div', { className: 'vt-center', role: 'status' },
            h('span', { className: 'vt-center-icon' }, h(Spinner, { size: 22 })),
            h('p', null, t('loadingState')))
        } else if (jobError && !currentJob) {
          mainContent = h('div', { className: 'vt-card vt-center', role: 'alert' },
            h('span', { className: 'vt-center-icon is-error' }, h(AlertIcon, { size: 22 })),
            h('h2', null, localizedError(jobError, t)),
            h('button', { type: 'button', className: 'vt-btn is-primary', onClick: () => loadJob(currentId, false) }, h(RefreshIcon, { size: 14 }), t('retry')))
        } else if (!currentJob || currentJob.id !== currentId) {
          mainContent = h('div', { className: 'vt-center', role: 'status' },
            h('span', { className: 'vt-center-icon' }, h(Spinner, { size: 22 })),
            h('p', null, t('loadingState')))
        } else if (currentJob.status === 'completed') {
          mainContent = h(ResultView, {
            job: currentJob, t, lang, tab, onTab, tabRefs, onTabKeyDown, copyState, onCopy: copy,
            confirmDeleteId, onAskDelete: setConfirmDeleteId, onCancelDelete: () => setConfirmDeleteId(null),
            onConfirmDelete: deleteJob, deletingId, onNew: openCompose,
            onAiCorrect: startAiCorrection, onAiRevert: revertAiCorrection,
            aiModelCatalog: server?.aiModels, aiModel: prefs.aiModel,
            onAiModelChange: value => updatePrefs({ aiModel: value }), atCapacity, capacityMessage,
          })
        } else if (currentJob.status === 'failed' || currentJob.status === 'cancelled') {
          mainContent = h(FailureView, {
            job: currentJob, cancelled: currentJob.status === 'cancelled', t, onPickAgain: openCompose,
            atCapacity, capacityMessage,
          })
        } else {
          mainContent = h(RunningView, { job: currentJob, t, cancelling, cancelError, onCancel: cancelJob })
        }

        let viewKey = 'init'
        if (!init) {
          if (loadError && !server) viewKey = 'load-error'
          else if (upload && !currentId) viewKey = 'upload'
          else if (compose || !currentId) viewKey = 'compose'
          else if (currentJob && currentJob.id === currentId) viewKey = `${currentJob.id}:${currentJob.status}`
          else viewKey = `loading:${currentId || ''}`
        }
        useEffect(() => {
          const previous = lastViewRef.current
          lastViewRef.current = viewKey
          if (!previous || previous === 'init' || previous === viewKey || viewKey === 'init') return
          const element = mainRef.current
          if (element && typeof element.focus === 'function') element.focus({ preventScroll: true })
        }, [viewKey])

        let announcement = ''
        if (linkSubmitting) {
          announcement = t('announce.urlSubmitting')
        } else if (upload) {
          announcement = upload.percent >= 99.5
            ? t('announce.uploadPreparing')
            : fmt(t, 'announce.uploading', { name: upload.fileName })
        } else if (server && currentJob && currentJob.id === currentId) {
          if (currentJob.status === 'processing') {
            announcement = fmt(t, 'announce.progress', {
              name: currentJob.fileName, stage: stageLabel(currentJob, t) || t('status.processing'),
            })
          } else if (currentJob.status === 'completed') {
            announcement = fmt(t, 'announce.completed', { name: currentJob.fileName })
          } else if (currentJob.status === 'cancelled') {
            announcement = fmt(t, 'announce.cancelled', { name: currentJob.fileName })
          } else if (currentJob.status === 'failed') {
            announcement = fmt(t, 'announce.failed', { name: currentJob.fileName })
          }
        }

        const hasHistory = jobs.length > 0
        const historyBusy = Boolean(upload || linkSubmitting || atCapacity)
        const historyBusyMessage = atCapacity ? capacityMessage : t('newJobBusy')
        const pythonRuntime = server?.runtime?.pythonRuntime || null
        return h('section', { className: 'vt-root', 'aria-labelledby': 'vt-page-title' },
          h('style', null, CSS),
          h('div', { className: 'vt-sr', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' }, announcement),
          h('header', { className: 'vt-header' },
            h('div', { className: 'vt-header-inner' },
              h('span', { className: 'vt-brand-tile' }, h(BrandGlyph, { size: 35 })),
              h('div', { className: 'vt-brand-copy' },
                h('h1', { id: 'vt-page-title' }, t('pageTitle')),
                h('p', null, t('subtitle'))),
              h('div', { className: 'vt-header-side' },
                server ? h('span', { className: `vt-pill is-model ${server.runtime?.modelReady ? 'is-ready' : 'is-missing'}` },
                  h('span', { className: 'vt-pill-dot' }), server.runtime?.modelReady ? t('modelReady') : t('modelMissing')) : null,
                h('span', { className: 'vt-pill' }, h(LockIcon, { size: 13 }), t('privacy'))))),
          h('div', { className: 'vt-scroll', ref: scrollRef },
            h('div', { className: 'vt-body' },
              bannerError ? h('div', { className: 'vt-banner', role: 'alert', style: { marginBottom: 14 } },
                h('span', { className: 'vt-banner-icon' }, h(AlertIcon, { size: 15 })),
                h('span', { className: 'vt-banner-copy' }, localizedError(bannerError, t)),
                h('button', { type: 'button', className: 'vt-banner-close', 'aria-label': t('dismiss'), onClick: () => setBannerError(null) }, h(XIcon, { size: 14 }))) : null,
              pythonRuntime && pythonRuntime.status === 'installing' ? h('div', { className: 'vt-banner is-info vt-runtime-banner', role: 'status', style: { marginBottom: 14 } },
                h('span', { className: 'vt-banner-icon' }, h(Spinner, { size: 15 })),
                h('div', { className: 'vt-banner-copy' },
                  h('strong', { style: { display: 'block', fontWeight: 600 } }, t('pythonRuntimeInstalling')),
                  h('p', { className: 'vt-glossary-help', style: { marginTop: 2 } },
                    `${pythonRuntime.stage === 'url' ? t('pythonRuntimeStageUrl') : t('pythonRuntimeStageOcr')} · ${t('pythonRuntimeInstallingHint')}`))) : null,
              pythonRuntime && pythonRuntime.status === 'failed' ? h('div', { className: 'vt-banner vt-runtime-banner', role: 'alert', style: { marginBottom: 14 } },
                h('span', { className: 'vt-banner-icon' }, h(AlertIcon, { size: 15 })),
                h('div', { className: 'vt-banner-copy' },
                  h('strong', { style: { display: 'block', fontWeight: 600 } }, t('pythonRuntimeFailed')),
                  h('p', { className: 'vt-glossary-help', style: { marginTop: 2 } }, localizedError(pythonRuntime.error, t)),
                  pythonRuntime.error?.message ? h('p', { className: 'vt-glossary-help', style: { marginTop: 2, overflowWrap: 'anywhere' } }, pythonRuntime.error.message) : null,
                  h('p', { className: 'vt-glossary-help', style: { marginTop: 2 } }, t('pythonRuntimeRetryHint'))),
                h('button', { type: 'button', className: 'vt-btn is-sm vt-banner-action', onClick: retryPythonRuntime },
                  h(RefreshIcon, { size: 13 }), t('pythonRuntimeRetry'))) : null,
              h('div', { className: `vt-layout ${hasHistory ? '' : 'no-history'}`.trim() },
                h('div', { className: 'vt-main', ref: mainRef, tabIndex: -1, 'aria-label': t('pageTitle') },
                  upload && currentId ? h('div', { className: 'vt-banner is-info', style: { marginBottom: 14, alignItems: 'center' } },
                    h('span', { className: 'vt-banner-icon' }, h(Spinner, { size: 15 })),
                    h('span', { className: 'vt-banner-copy' }, `${fmt(t, 'announce.uploading', { name: upload.fileName })} · ${Math.round(Number(upload.percent) || 0)}%`),
                    h('button', { type: 'button', className: 'vt-btn is-sm is-ghost', onClick: viewUpload }, t('viewUpload'))) : null,
                  mainContent),
                hasHistory ? h(HistoryPanel, {
                  jobs, currentId, t, lang, confirmDeleteId,
                  onSelect: selectJob, onNew: openCompose, onAskDelete: id => setConfirmDeleteId(previous => previous === id ? null : id),
                  onCancelDelete: () => setConfirmDeleteId(null), onConfirmDelete: deleteJob, deletingId,
                  busy: historyBusy, busyMessage: historyBusyMessage, locked: Boolean(upload),
                }) : null))))
      }
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => {
          const stopZh = ctx.locale.register(NS, 'zh', STRINGS.zh)
          const stopEn = ctx.locale.register(NS, 'en', STRINGS.en)
          return () => { stopZh(); stopEn() }
        }, 'video-to-text: UI dictionaries')
        const translate = ctx.locale.bind(NS)
        const getLang = () => String(ctx.locale.getLocale().active || '').toLowerCase().startsWith('zh') ? 'zh' : 'en'
        const Page = makePage((key) => translate(key), getLang)
        const picker = createTranscriptPickerStore()
        function PageWithLocale() {
          const [, force] = React.useReducer(value => value + 1, 0)
          useEffect(() => ctx.locale.subscribe(() => force()), [])
          return h(Page)
        }
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: PANEL_ID,
        }, PageWithLocale))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_ID, order: 6,
          label: () => translate('panel'),
        }, PanelIcon))
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay', id: 'video-to-text-transcript-picker', order: 120,
        }, function VideoToTextTranscriptPickerOverlay() {
          return h(TranscriptPickerOverlay, { appCtx: ctx, store: picker })
        }))
        ctx.inject(['commandUi', 'sessions', 'conversation'], scope => {
          const commandUi = scope.get('commandUi')
          const sessions = scope.get('sessions')
          const conversation = scope.get('conversation')
          if (!commandUi || !sessions || !conversation) return
          const available = session => {
            try { return !pickerTargetBlocker(sessions, conversation, session && session.sessionId) } catch { return false }
          }
          scope.effect(() => commandUi.register({
            name: 'video-to-text',
            label: () => translate('commandLabel'),
            description: () => translate('commandDescription'),
            icon: PanelIcon,
            available,
            ui: { kind: 'action', run: session => { picker.open(session.sessionId) } },
          }), 'video-to-text: add transcript picker to the + menu')
        })
      },
    }
  },
})
