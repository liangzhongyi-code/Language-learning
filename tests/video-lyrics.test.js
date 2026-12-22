import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWordIndex, lookupWord, sentenceSegments } from '../assets/js/core/reading-lookup.js';
import {
  MAX_CUES_PER_VIDEO,
  autoKanjiSegments,
  exportCuesToLrc,
  extractYoutubeId,
  findActiveCueIndex,
  formatCueInlineText,
  formatTimestamp,
  parseInlineRuby,
  parseLyricsInput,
  parseTimestampSec,
  parseVideoBundleJson,
  sanitizeVideoItem,
  serializeCuesForEditor,
  shouldLoopCue,
} from '../assets/js/core/video-lyrics.js';

test('extractYoutubeId：支援所有常見 YouTube 網址與純 11 碼 ID，拒絕惡意或非白名單網址', () => {
  assert.equal(extractYoutubeId('CkvWJNt77mU'), 'CkvWJNt77mU');
  assert.equal(extractYoutubeId('https://www.youtube.com/watch?v=CkvWJNt77mU&t=12s'), 'CkvWJNt77mU');
  assert.equal(extractYoutubeId('https://youtu.be/CkvWJNt77mU?si=abc'), 'CkvWJNt77mU');
  assert.equal(extractYoutubeId('https://m.youtube.com/watch?v=CkvWJNt77mU'), 'CkvWJNt77mU');
  assert.equal(extractYoutubeId('https://music.youtube.com/watch?v=CkvWJNt77mU'), 'CkvWJNt77mU');
  assert.equal(extractYoutubeId('https://www.youtube.com/shorts/CkvWJNt77mU'), 'CkvWJNt77mU');
  assert.equal(extractYoutubeId('https://www.youtube-nocookie.com/embed/CkvWJNt77mU'), 'CkvWJNt77mU');

  assert.equal(extractYoutubeId('javascript:alert(1)'), null);
  assert.equal(extractYoutubeId('https://evil.example/watch?v=CkvWJNt77mU'), null);
  assert.equal(extractYoutubeId('https://youtube.com.evil.com/watch?v=CkvWJNt77mU'), null);
  assert.equal(extractYoutubeId('short'), null);
  assert.equal(extractYoutubeId('https://www.youtube.com/watch?v=bad<script>'), null);
});

test('parseInlineRuby：只轉換漢字後緊接的假名括號，不誤傷英文或中文附註', () => {
  const res = parseInlineRuby('晴(は)るる空(そら)に花(はな)を咲(さ)かせて (Live)');
  assert.equal(res.text, '晴るる空に花を咲かせて (Live)');
  assert.equal(res.reading, 'はるるそらにはなをさかせて (Live)');
  assert.equal(res.ruby.length, 4);
  assert.deepEqual(res.ruby[0], { text: '晴', reading: 'は', at: 0 });
  assert.deepEqual(res.ruby[1], { text: '空', reading: 'そら', at: 3 });
});

test('parseLyricsInput：支援標準 LRC、同時間戳雙語合併、一行多標籤與中繼標籤', () => {
  const raw = [
    '[ti:晴る]',
    '[ar:ヨルシカ]',
    '[00:12.40] 貴方(あなた)の風(かぜ)になるように',
    '[00:12.40] 願化作吹拂著你的風',
    '[00:18.00-00:24.50] 晴(は)るる空(そら)に | 在放晴的天空 | 文語連體形',
    '[00:30.00][01:05.50] 繰り返すメロディ',
  ].join('\n');

  const parsed = parseLyricsInput(raw);
  assert.equal(parsed.format, 'lrc');
  assert.equal(parsed.hasTimestamps, true);
  assert.equal(parsed.meta.title, '晴る');
  assert.equal(parsed.meta.artist, 'ヨルシカ');
  assert.equal(parsed.cues.length, 4);

  assert.equal(parsed.cues[0].text, '貴方の風になるように');
  assert.equal(parsed.cues[0].reading, 'あなたのかぜになるように');
  assert.equal(parsed.cues[0].zh, '願化作吹拂著你的風');
  assert.equal(parsed.cues[0].startSec, 12.4);
  assert.equal(parsed.cues[0].endSec, 18);

  assert.equal(parsed.cues[1].endSec, 24.5);
  assert.equal(parsed.cues[1].note, '文語連體形');

  assert.equal(parsed.cues[2].startSec, 30);
  assert.equal(parsed.cues[3].startSec, 65.5);
});

test('parseLyricsInput：支援 SRT 格式與無時間碼純文字歌詞', () => {
  const srt = [
    '1',
    '00:00:05,200 --> 00:00:09,800',
    '朝(あさ)の空(そら)',
    '早晨的天空',
    '',
    '2',
    '00:00:10,000 --> 00:00:14,500',
    '風が吹く',
    '微風吹拂',
  ].join('\n');
  const parsedSrt = parseLyricsInput(srt);
  assert.equal(parsedSrt.format, 'srt');
  assert.equal(parsedSrt.cues.length, 2);
  assert.equal(parsedSrt.cues[0].startSec, 5.2);
  assert.equal(parsedSrt.cues[0].endSec, 9.8);
  assert.equal(parsedSrt.cues[0].zh, '早晨的天空');

  const plain = parseLyricsInput('第一句 | 中文一\n第二句 | 中文二 | 備註');
  assert.equal(plain.format, 'plain');
  assert.equal(plain.hasTimestamps, false);
  assert.equal(plain.cues.length, 2);
  assert.equal(plain.cues[0].startSec, null);
  assert.equal(plain.cues[1].note, '備註');
});

test('findActiveCueIndex 與 shouldLoopCue：正確定位並觸發單句 A-B 循環', () => {
  const cues = [
    { id: 'c1', startSec: 2, endSec: 6, text: 'a' },
    { id: 'c2', startSec: 6, endSec: 11, text: 'b' },
    { id: 'c3', startSec: 15, endSec: 20, text: 'c' },
  ];
  assert.equal(findActiveCueIndex(cues, 0.5), -1);
  assert.equal(findActiveCueIndex(cues, 2.0), 0);
  assert.equal(findActiveCueIndex(cues, 8.3), 1);
  assert.equal(findActiveCueIndex(cues, 13.0), -1);
  assert.equal(findActiveCueIndex(cues, 19.9), 2);

  assert.equal(shouldLoopCue(cues[0], 5.9, { loopEnabled: true }), false);
  assert.equal(shouldLoopCue(cues[0], 6.15, { loopEnabled: true }), true);
  assert.equal(shouldLoopCue(cues[0], 6.5, { loopEnabled: false }), false);
});

test('序列化、LRC 匯出、autoKanjiSegments 與時間格式化', () => {
  assert.equal(formatTimestamp(65.45, { decimals: 2 }), '01:05.45');
  assert.equal(formatTimestamp(-1), '--:--');

  const segs = autoKanjiSegments('朝の空が晴れる');
  assert.deepEqual(
    segs.filter((s) => s.lookup).map((s) => s.text),
    ['朝', '空', '晴'],
  );

  const cues = [
    {
      id: 'c1',
      startSec: 12.4,
      endSec: 18,
      text: '朝の空',
      reading: 'あさのそら',
      ruby: [{ text: '朝', reading: 'あさ', at: 0 }, { text: '空', reading: 'そら', at: 2 }],
      zh: '早晨的天空',
      note: '示範',
    },
  ];
  const editable = serializeCuesForEditor(cues);
  assert.match(editable, /\[00:12\.40-00:18\.00\] 朝\(あさ\)の空\(そら\) \| 早晨的天空 \| 示範/);
  const lrc = exportCuesToLrc(cues, { title: '測試歌', artist: '歌手' });
  assert.match(lrc, /\[ti:測試歌\]/);
  assert.match(lrc, /\[00:12\.40\] 朝の空/);
  assert.match(lrc, /\[00:12\.40\] 早晨的天空/);
});

test('sanitizeVideoItem 與 parseVideoBundleJson：阻擋無效資料、超額與異常欄位', () => {
  assert.equal(sanitizeVideoItem({ youtubeId: 'bad', title: 'x', cues: [{ text: 'a' }] }), null);
  const ok = sanitizeVideoItem({
    id: 'custom-123',
    youtubeId: 'https://youtu.be/CkvWJNt77mU',
    title: '測試歌曲',
    level: 99,
    cues: Array.from({ length: MAX_CUES_PER_VIDEO + 20 }, (_, i) => ({ startSec: i, text: `line ${i}` })),
  });
  assert.ok(ok);
  assert.equal(ok.youtubeId, 'CkvWJNt77mU');
  assert.equal(ok.level, 1);
  assert.equal(ok.cues.length, MAX_CUES_PER_VIDEO);

  const bundle = parseVideoBundleJson(JSON.stringify({ videos: [ok] }));
  assert.equal(bundle.ok, true);
  assert.equal(bundle.videos.length, 1);
  assert.equal(parseVideoBundleJson('{broken').ok, false);
});

test('回歸測試：重複漢字 ruby.at、LRC 空行結尾與百分鐘時間碼、SRT 日文換行、部分對時保留與 createdAt 防護', () => {
  /* 1. 重複漢字 ruby.at 精準對齊第二個「目」 */
  const dup = parseInlineRuby('一目見たら、目(め)が合った');
  const segs = sentenceSegments(dup.text, dup.ruby);
  const rubySeg = segs.find((s) => s.reading === 'め');
  assert.equal(rubySeg?.at, 6);
  assert.equal(formatCueInlineText(dup), '一目見たら、目(め)が合った');

  /* 2. LRC 空時間行作結尾時間、同時間 3 行合併、100 分鐘以上時間碼 */
  const lrc = [
    '[00:10.00] 朝の空',
    '[00:10.00] 早晨的天空',
    '[00:10.00] asa no sora',
    '[00:14.50]',
    '[102:05.00-102:10.00] 長尺テスト | 超過百分鐘',
  ].join('\n');
  const parsedLrc = parseLyricsInput(lrc);
  assert.equal(parsedLrc.cues.length, 2);
  assert.equal(parsedLrc.cues[0].endSec, 14.5);
  assert.equal(parsedLrc.cues[0].zh, '早晨的天空');
  assert.match(parsedLrc.cues[0].note, /asa no sora/);
  assert.equal(parsedLrc.cues[1].startSec, 102 * 60 + 5);

  /* 3. SRT 日文兩行換行合併並移除 <i> 標籤 */
  const srt = [
    '1',
    '00:00:01,000 --> 00:00:05,000',
    '<i>朝の空が</i>',
    'ゆっくり晴れてきた',
    '早晨的天空慢慢放晴了',
  ].join('\n');
  const parsedSrt = parseLyricsInput(srt);
  assert.equal(parsedSrt.cues[0].text, '朝の空が ゆっくり晴れてきた');
  assert.equal(parsedSrt.cues[0].zh, '早晨的天空慢慢放晴了');

  /* 4. Tap-to-Sync 部分對時保留未標記句，且前段仍可正確二分搜尋 */
  const partial = sanitizeVideoItem({
    youtubeId: 'CkvWJNt77mU',
    title: '部分對時測試',
    createdAt: 'x'.repeat(500),
    cues: [
      { startSec: 2, endSec: 6, text: '第一句' },
      { startSec: 6, endSec: 10, text: '第二句' },
      { startSec: null, endSec: null, text: '尚未對時第三句' },
      { startSec: null, endSec: null, text: '尚未對時第四句' },
    ],
  });
  assert.equal(partial.cues.length, 4);
  assert.equal(partial.cues[2].text, '尚未對時第三句');
  assert.equal(partial.cues[2].startSec, null);
  assert.equal(findActiveCueIndex(partial.cues, 7.5), 1);
  assert.ok(partial.createdAt.length <= 40);
});

test('二次複查回歸：6000 個百分秒零漂移、部分對時編輯來回不掉句、退回首句不洗牌、無 reading 多義動詞精準查詞', async () => {
  /* 1. 0.00～59.99 共 6000 個百分秒 formatTimestamp → parseTimestampSec 零誤差 */
  let drift = 0;
  for (let i = 0; i < 6000; i += 1) {
    const sec = i / 100;
    const rt = parseTimestampSec(formatTimestamp(sec, { decimals: 2 }));
    if (Math.abs(rt - sec) > 1e-6) drift += 1;
  }
  assert.equal(drift, 0, '百分秒往返不可有任何 -0.01s 漂移');

  /* 2. 部分對時經 serializeCuesForEditor → parseLyricsInput 來回不丟失未標記句 */
  const mixed = [
    { id: 'c1', startSec: 2, endSec: 6, text: '第一句', reading: 'だいいっく', ruby: [], zh: '一', note: '' },
    { id: 'c2', startSec: null, endSec: null, text: '未標記第二句', reading: 'みひょうき', ruby: [], zh: '二', note: '' },
    { id: 'c3', startSec: 12, endSec: 16, text: '第三句', reading: 'だいさんく', ruby: [], zh: '三', note: '' },
  ];
  const reparsed = parseLyricsInput(serializeCuesForEditor(mixed));
  assert.equal(reparsed.cues.length, 3);
  assert.deepEqual(reparsed.cues.map((c) => c.text), ['第一句', '未標記第二句', '第三句']);
  assert.equal(reparsed.cues[1].startSec, null);
  assert.equal(findActiveCueIndex(reparsed.cues, 13.5), 2);

  /* 3. 對時退回第 1 句（startSec: null）經 sanitizeVideoItem 仍維持原歌詞順序，不被搬到最後 */
  const keptOrder = sanitizeVideoItem({
    youtubeId: 'CkvWJNt77mU',
    title: '退回首句順序測試',
    cues: [
      { startSec: null, endSec: null, text: '原本第一句' },
      { startSec: 5, endSec: 10, text: '原本第二句' },
      { startSec: 10, endSec: 15, text: '原本第三句' },
    ],
  });
  assert.deepEqual(keptOrder.cues.map((c) => c.text), ['原本第一句', '原本第二句', '原本第三句']);
  assert.equal(findActiveCueIndex(keptOrder.cues, 11), 2);

  /* 4. 針對真實站內日文單字庫：無 reading 純漢字查詞區分多義動詞與副助詞名詞 */
  const { loadWords } = await import('../assets/js/data/catalog.js');
  const words = await loadWords('ja');
  const idx = buildWordIndex(words);
  assert.equal(lookupWord(idx, '外に出た', 2, '出', '')?.target, '出る');
  assert.equal(lookupWord(idx, '駅に着いた', 2, '着', '')?.target, '着く');
  assert.equal(lookupWord(idx, '事件が起こった', 3, '起', '')?.target, '起こる');
  assert.equal(lookupWord(idx, '話だけ', 0, '話', '')?.target, '話');
  assert.equal(lookupWord(idx, '光だけ', 0, '光', '')?.target, '光');
});
