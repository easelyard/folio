import { element, input } from './dom.js'

// UI language is independent of the document's font and number formats.
const messages = {
  source: ['Folio 源码', 'Folio source code', 'Folio のソースコード'],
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
  original: ['原页', 'Slides', '原版'],
  storyboard: ['分镜', 'Steps', 'ステップ'],
  partial: ['部分效果未展开', 'Some effects could not be shown', '一部の効果は未対応です'],
  noSteps: ['没有可展开的分镜', 'No slide steps found', '展開できるステップがありません'],
  stepNumber: [
    '页码或分镜号，例如 1.2',
    'Slide or step, e.g. 1.2',
    'ページまたはステップ番号（例 1.2）',
  ],
  compact: ['连续', 'Flow', '連続'],
  paper: ['分页', 'Paper', 'ページ'],
  stage: ['文档内容', 'Document', '文書'],
  tabs: ['工作表', 'Sheets', 'シート'],
  'cell-value': ['完整单元格值', 'Full cell value', 'セルの表示値'],
  jump: ['跳转至 #', 'Go to #', '# に移動'],
  selectValue: [
    '选择单元格查看完整值',
    'Select a cell to read its full value',
    'セルを選択して値を表示',
  ],
  restore: [
    '恢复全部工作表的原始布局',
    'Restore original sizes on all sheets',
    '全シートのサイズを元に戻す',
  ],
  'restore-label': ['恢复布局', 'Reset sizes', 'サイズを戻す'],
  colSize: [
    '拖动调整列宽，双击自适应',
    'Drag to resize column. Double-click to fit',
    'ドラッグで列幅を変更、ダブルクリックで自動調整',
  ],
  rowSize: [
    '拖动调整行高，双击自适应',
    'Drag to resize row. Double-click to fit',
    'ドラッグで行高を変更、ダブルクリックで自動調整',
  ],
  invalidDate: [
    '日期超出范围，显示原值',
    'Date out of range. Raw value shown',
    '日付が範囲外のため元の値を表示',
  ],
  pages: ['翻页', 'Page navigation', 'ページ移動'],
  thumbnails: ['页面缩略图', 'Thumbnails', 'サムネイル'],
  page: ['页码', 'Page number', 'ページ番号'],
  previous: ['上一页', 'Previous page', '前のページ'],
  next: ['下一页', 'Next page', '次のページ'],
  zoom: ['缩放', 'Zoom', 'ズーム'],
  larger: ['放大', 'Zoom in', '拡大'],
  smaller: ['缩小', 'Zoom out', '縮小'],
  actual: ['恢复到 100%', 'Actual size (100%)', '100% に戻す'],
  width: ['适合宽度', 'Fit width', '幅に合わせる'],
  pageFit: ['适合整页', 'Fit page', 'ページ全体を表示'],
  wholeSheet: ['适合整张工作表', 'Fit sheet', 'シート全体を表示'],
  drop: ['松开以打开文件', 'Drop to open', 'ドロップして開く'],
  searching: ['查找中…', 'Searching…', '検索中…'],
  noMatch: ['未找到', 'No match', '一致なし'],
  searchFailed: ['查找失败', 'Search failed', '検索エラー'],
  loading: ['正在打开…', 'Opening…', '開いています…'],
  limit: [
    '文件超出预览限制。',
    'This file exceeds the preview limits.',
    'プレビューの上限を超えています。',
  ],
  encrypted: [
    '暂不支持此文件的加密方式。',
    'This encryption method is not supported.',
    'この暗号化方式には対応していません。',
  ],
  'locked-title': ['打开加密文档', 'Open encrypted document', '暗号化された文書を開く'],
  'password-label': ['文档密码', 'Document password', '文書のパスワード'],
  'cancel-open': ['取消', 'Cancel', 'キャンセル'],
  unlock: ['打开', 'Open', '開く'],
  'locked-note': [
    '密码仅用于在本机打开此文件，Folio 不会保存密码。',
    'Folio uses the password on this device only and does not store it.',
    'パスワードはこの端末でのみ使用され、Folio には保存されません。',
  ],
  incorrect: [
    '密码不正确，请重新输入。',
    'Incorrect password. Try again.',
    'パスワードが正しくありません。もう一度入力してください。',
  ],
  'fill-warning': [
    '部分图片或图案填充无法完整显示。',
    'Some picture or pattern fills could not be displayed in full.',
    '一部の画像やパターンの塗りつぶしを正しく表示できません。',
  ],
  integrity: [
    '文档完整性校验失败，请检查文件是否损坏。',
    'The document failed its integrity check. It may be damaged.',
    '文書の整合性を確認できません。ファイルが破損している可能性があります。',
  ],
  failed: [
    '无法显示此文件。请确认文件内容完整且格式受支持。',
    'Cannot open this file. Check the format and file contents.',
    'ファイルを開けません。形式と内容を確認してください。',
  ],
  pageLabel: ['第 # 页', 'Page #', '# ページ'],
  pageFailed: ['第 # 页无法显示', 'Cannot display page #', '# ページを表示できません'],
}

type Label = keyof typeof messages
let language = 0
export function t(key: Label, index?: string) {
  const value = messages[key][language]
  return index == null ? value : value.replace('#', () => index)
}
export function setLanguage(locale: string) {
  language = ['zh', 'en', 'ja'].indexOf(locale?.slice(0, 2))
  if (language < 0) language = 0
  document.documentElement.lang = ['zh-CN', 'en', 'ja'][language]
  document.body.dataset.drop = t('drop')
  for (const id of [
    'local',
    'fill-warning',
    'welcome-title',
    'locked-title',
    'password-label',
    'locked-note',
    'cancel-open',
    'unlock',
    'restore-label',
    'formats',
    'choose-label',
    'open-label',
    'original',
    'storyboard',
    'compact',
    'paper',
  ] as const)
    element(id).textContent = t(id)
  for (const el of document.querySelectorAll<HTMLElement>('[aria-label]')) {
    const key = el.id === 'sidebar' ? 'thumbnails' : el.id
    if (!Object.hasOwn(messages, key)) continue
    const label = t(key as Label)
    el.setAttribute('aria-label', label)
    if (el.tagName === 'BUTTON' || el.id === 'source')
      el.title = label + (key === 'find' ? ' (Ctrl + F)' : '')
  }
  input('query').placeholder = t('query')
}
