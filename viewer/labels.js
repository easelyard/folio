// UI language is independent of the document's font and number formats.
const messages = {
  local: ['仅在本机处理', 'On this device only', 'この端末で処理'],
  'welcome-title': ['打开 Office 文件', 'Open an Office file', 'Office ファイルを開く'],
  formats: [
    '拖入 Word、Excel 或 PowerPoint 文件',
    'Drop a Word, Excel or PowerPoint file here',
    'Word、Excel、PowerPoint のファイルをドロップ',
  ],
  'choose-label': ['选择本地文件', 'Choose a local file', 'ファイルを選択'],
  'open-label': ['打开', 'Open', '開く'],
  open: ['打开其他文件', 'Open another file', '別のファイルを開く'],
  close: ['关闭文件', 'Close file', '閉じる'],
  find: ['查找', 'Find', '検索'],
  query: ['在文档中查找', 'Find in document', '文書内を検索'],
  prior: ['上一个结果', 'Previous result', '前の結果'],
  following: ['下一个结果', 'Next result', '次の結果'],
  dismiss: ['关闭查找', 'Close search', '検索を閉じる'],
  case: ['区分大小写', 'Match case', '大文字と小文字を区別'],
  whole: ['全字匹配', 'Whole words', '単語単位で検索'],
  compact: ['连续', 'Flow', '連続'],
  paper: ['分页', 'Paper', 'ページ'],
  stage: ['文档内容', 'Document', '文書'],
  tabs: ['工作表', 'Sheets', 'シート'],
  pages: ['翻页', 'Page navigation', 'ページ移動'],
  thumbnails: ['页面缩略图', 'Thumbnails', 'サムネイル'],
  page: ['页码', 'Page number', 'ページ番号'],
  previous: ['上一页', 'Previous page', '前のページ'],
  next: ['下一页', 'Next page', '次のページ'],
  zoom: ['缩放', 'Zoom', 'ズーム'],
  larger: ['放大', 'Zoom in', '拡大'],
  smaller: ['缩小', 'Zoom out', '縮小'],
  fit: ['恢复自适应大小', 'Reset zoom', '表示倍率をリセット'],
  drop: ['松开以打开文件', 'Drop to open', 'ドロップして開く'],
  searching: ['查找中…', 'Searching…', '検索中…'],
  noMatch: ['未找到', 'No match', '一致なし'],
  searchFailed: ['查找失败', 'Search failed', '検索エラー'],
  loading: ['正在打开…', 'Opening…', '開いています…'],
  limit: ['文件超出预览限制。', 'This file exceeds the preview limits.', 'プレビューの上限を超えています。'],
  encrypted: [
    '文件已加密，无法预览。',
    'Encrypted files cannot be previewed.',
    '暗号化されたファイルは開けません。',
  ],
  failed: [
    '无法显示此文件。请确认文件内容完整且格式受支持。',
    'Cannot open this file. Check the format and file contents.',
    'ファイルを開けません。形式と内容を確認してください。',
  ],
  pageLabel: ['第 # 页', 'Page #', '# ページ'],
  pageFailed: ['第 # 页无法显示', 'Cannot display page #', '# ページを表示できません'],
}

let language = 0
export function t(key, index) {
  const value = messages[key][language]
  return index == null ? value : value.replace('#', index + 1)
}
export function setLanguage(locale) {
  language = ['zh', 'en', 'ja'].indexOf(locale?.slice(0, 2))
  if (language < 0) language = 0
  document.documentElement.lang = ['zh-CN', 'en', 'ja'][language]
  document.body.dataset.drop = t('drop')
  for (const id of ['local', 'welcome-title', 'formats', 'choose-label', 'open-label', 'compact', 'paper'])
    document.getElementById(id).textContent = t(id)
  for (const el of document.querySelectorAll('[aria-label], #fit')) {
    const key = el.id === 'sidebar' ? 'thumbnails' : el.id
    if (!messages[key]) continue
    el.setAttribute('aria-label', t(key))
    if (el.tagName === 'BUTTON') el.title = t(key) + (key === 'find' ? ' (Ctrl + F)' : '')
  }
  document.getElementById('query').placeholder = t('query')
}
