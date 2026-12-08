// Interface words (both languages) and small text helpers for the cosmos page.
// Data texts are never stored here: they come from the feed as language objects.

export const UI = {
  en: {
    title_tpl: '{short}: the sources as a cosmos',
    loading: 'Opening the sky',
    sources: 'Sources', home: 'Home', read: 'Read aloud', help: 'Help', close: 'Close',
    speed: 'Speed', forward: 'Forward', back: 'Back',
    works: 'Works', satellites: 'Satellite sources',
    help_title: 'How to fly',
    help_intro: 'Every light here is a source in the database. Each galaxy is a work, each small cluster a study, commentary or reference linked to it, and the threads between them are shared passages and notes.',
    help_keys: [
      ['W A S D / arrows', 'fly forward, left, back, right'],
      ['Q or Space / E or Shift', 'down / up'],
      ['Drag', 'look around'],
      ['Wheel or pinch', 'thrust toward the pointer'],
      ['Click a light or its name', 'fly there; click again to enter'],
      ['[ and ]', 'slower, faster'],
      ['1 to 9', 'fly to a work'],
      ['H', 'back to the whole sky']
    ],
    help_touch: 'On a touch screen: one finger looks, two fingers pinch to fly, and the two round buttons hold to fly forward and back.',
    help_go: 'Start flying',
    no_webgl: 'This page draws with WebGL, which this browser or device does not offer. Try another browser, or turn on hardware acceleration.',
    feed_fail: 'The sky could not be loaded from the database.',
    retry: 'Try again',
    kind_work: 'work', kind_satellite: 'satellite source',
    period: 'Period', created_by: 'Created by', reference: 'Reference',
    background: 'Background', holds: 'What it holds', text_source: 'Text source',
    linked: 'Linked sources', toc: 'Contents', start: 'Where to start', examples: 'Questions it can answer',
    enter: 'Enter and see its chapters', approach: 'Fly closer',
    detail_loading: 'Reading the catalog', detail_fail: 'The details could not be loaded.',
    juan: 'juan', juan_n: 'Juan {n}', verses: 'verses', chars: 'characters', names: 'name mentions',
    tables: 'tables', translated: 'translated', loaded: 'loaded', rows: 'entries', links: 'links to the texts',
    refs: 'Verses', q: 'Q', a: 'A',
    no_voice: 'This device has no voice for this language, so read-aloud stays silent here.',
    read_on: 'Read-aloud is on', read_off: 'Read-aloud is off',
    parallel: 'parallel passages', satellite: 'linked',
    rel: {}
  },
  zh: {
    title_tpl: '{short}：史料宇宙',
    loading: '正在開啟星空',
    sources: '史料', home: '全景', read: '朗讀', help: '說明', close: '關閉',
    speed: '速度', forward: '前進', back: '後退',
    works: '典籍', satellites: '相關資料',
    help_title: '如何飛行',
    help_intro: '這裡的每一點光都是資料庫中的一種史料。每個星系是一部典籍，每個小星團是與之相連的研究、注釋或工具書，其間的光絲是共有的段落與注記。',
    help_keys: [
      ['W A S D／方向鍵', '前、左、後、右'],
      ['Q 或空白鍵／E 或 Shift', '下降／上升'],
      ['拖曳', '環顧四周'],
      ['滾輪或雙指縮放', '朝指標方向推進'],
      ['點選光點或名稱', '飛往該處；再點一次進入其中'],
      ['[ 與 ]', '減速、加速'],
      ['1 至 9', '飛往一部典籍'],
      ['H', '回到全景']
    ],
    help_touch: '觸控螢幕：單指環顧，雙指縮放飛行，兩個圓形按鈕按住即可前進與後退。',
    help_go: '開始飛行',
    no_webgl: '本頁以 WebGL 繪製，而此瀏覽器或裝置並不支援。請改用其他瀏覽器，或開啟硬體加速。',
    feed_fail: '無法從資料庫載入星空。',
    retry: '再試一次',
    kind_work: '典籍', kind_satellite: '相關資料',
    period: '時期', created_by: '編撰', reference: '出處',
    background: '背景', holds: '內容', text_source: '文本來源',
    linked: '相連的史料', toc: '目錄', start: '從何讀起', examples: '可以回答的問題',
    enter: '進入並查看各卷', approach: '靠近',
    detail_loading: '正在讀取目錄', detail_fail: '無法載入詳細資料。',
    juan: '卷', juan_n: '卷{n}', verses: '句', chars: '字', names: '名稱出現次數',
    tables: '表', translated: '已翻譯', loaded: '已載入', rows: '條目', links: '與文本的連結',
    refs: '句碼', q: '問', a: '答',
    no_voice: '此裝置沒有這種語言的語音，因此朗讀在此保持靜默。',
    read_on: '朗讀已開啟', read_off: '朗讀已關閉',
    parallel: '平行段落', satellite: '相連',
    rel: {
      'comments': '注釋', 'agrees': '相合', 'cites': '引用', 'glosses': '釋詞', 'translates': '翻譯',
      'renders': '譯寫', 'parallels': '對應', 'parallel passages': '平行段落'
    }
  }
};

// Pick a text from a language object: chosen language, then English, then any.
// Returns [text, languageUsed]; text is '' when nothing is there.
export function pickL(obj, lang) {
  if (obj == null) return ['', lang];
  if (typeof obj === 'string' || typeof obj === 'number') return [String(obj).trim(), 'en'];
  if (typeof obj !== 'object') return ['', lang];
  const ok = (v) => typeof v === 'string' && v.trim() !== '';
  if (ok(obj[lang])) return [obj[lang].trim(), lang];
  if (ok(obj.en)) return [obj.en.trim(), 'en'];
  for (const k of Object.keys(obj)) if (ok(obj[k])) return [obj[k].trim(), k];
  return ['', lang];
}
export const pick = (obj, lang) => pickL(obj, lang)[0];

export function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function fmt(n) {
  const v = Number(n);
  if (!isFinite(v)) return '';
  return v.toLocaleString('en-US');
}

export function num(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return isFinite(n) ? n : null;
}

export function yearSpan(a, b) {
  a = num(a); b = num(b);
  const y = (v) => (v < 0 ? (-v) + ' BCE' : String(v));
  if (a != null && b != null) return a === b ? y(a) : y(a) + '-' + y(b);
  if (a != null) return y(a);
  if (b != null) return y(b);
  return '';
}
