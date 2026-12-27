# 2026-12-27-001：主畫面測驗頁新增 50 音單行細項分組與不限題數／自訂題數

## 基本資訊

- 日期／時區：2026-12-27（Asia/Taipei）
- 類型：功能／測驗範圍／出題引擎／交易紀錄保存
- 狀態：已驗證並部署 Cloudflare Workers（Version `4ffa5609-0dc7-4b79-812c-7b0d17f04d57`）
- 核准狀態與依據：使用者於 2026-12-27 要求主畫面 50 音測驗改為如桌寵般可逐行細選（不再三個三個綁死），並解除題數限制（支援不限題數與自由題數）
- change-id／規格：不適用（既有測驗功能擴充）
- 相關前次紀錄：[2026-11-24-001 五十音選擇題與五十音對照表](2026-11-24-001-kana-quiz.md)、[2026-12-22-007 角落迷你學習模式](2026-12-22-007-desktop-corner-widget.md)
- 分支／commit：`feature/add-cloud-sync`（本次提交同步納入）

## 需求與原因

1. 原本主畫面測驗頁（`ja/quiz.html`）的五十音清音被綁成 `seion-1`（あ・か・さ行 15 字）、`seion-2`（た・な・は行 15 字）、`seion-3`（ま・や・ら・わ行・ん 16 字），初學者無法像桌寵一樣只挑單一行（如 `あ行` 5 字或 `あ行＋か行` 10 字）逐行精練。
2. 原本測驗頁的題數只有 `10 題`、`20 題`、`全部（N）`，且會被題池大小夾死上限（只勾 5 個假名時一局最多只能出 5 題），沒有「不限題數（無限連刷）」或自由指定任意題數的能力。

## 變更前與變更後

| 情境 | 變更前 | 變更後 |
|---|---|---|
| 五十音出題範圍（`assets/js/core/kana-quiz.js`） | 6 組（清音三組各 15～16 字＋濁音＋半濁音＋拗音） | 11 組（`あ`、`か`、`さ`、`た`、`な`、`は`、`ま` 行各 5 字獨立、`や・ら・わ・ん` 11 字、濁音 20 字、半濁音 5 字、拗音 33 字）；預設從 `あ行` 開始，並附「只選 あ行」「全選清音」「全選全部」快捷鈕與已熟練 `✓` 標記 |
| 舊版 `seion-1`／`seion-2`／`seion-3` 分組鍵 | 唯一有效鍵 | 透過 `expandKanaGroups` 向下相容自動展開為對應新分組，不破壞既有呼叫 |
| 測驗題數選擇（`assets/js/core/quiz-setup.js`、`assets/js/ui/quiz-view.js`） | 僅 `10 題`、`20 題`、`全部（N）`，且大於題池時強制退回「全部」 | 提供 **`不限題數（無限連刷）`**、`10`、`20`、`30`、`50`、`全部（N）` 及 **自訂 1～500 題輸入框**；支援重複輪迴抽題的題型（五十音、單字、句型、混合、填空、情境、漢字、文法）即使題池只有 5 字也能刷滿 10／20／自訂題數（相鄰不重複） |
| 不限題數作答與紀錄保存（`assets/js/core/quiz-engine.js`、`assets/js/ui/platform/quiz-service.js`） | 無限模式不存在 | `drawNextQuestion` 動態抽下一題（避開剛答過的題目、套用目前出題頻率權重）；每答一題走正規交易 `submitUnlimited` 寫入 `reviewEvents`、`itemStates`、`progress`、`stats`、`achievements`；點「結束並看結果」呼叫 `finishUnlimited` 結算並顯示錯題檢討；另附「答對自動下一題」開關 |

## 規則、邊界與取捨

- 正常路徑：11 個假名細項總和恰好 104 字且每組至少 5 字，單獨選任何一組都湊得出四選一；無限連刷每答一題即入帳，隨時可按「結束並看結果」結算。
- 空資料、失敗、取消、重試與競態：
  - 無限模式若一題未答就按退出，直接返回設定頁不增加完成局數。
  - `finishUnlimited` 嚴守 `stats` schema（僅保留 `answered`／`correct`／`sessions`），不寫入多餘欄位。
  - 閱讀與 JLPT 讀解按篇抽題不啟用固定局重複抽題（仍支援「不限題數」）。
  - 保留原有 `sessionCount`、`countChip` 與 `buildSession` 預設 `allowRepeat = false`，既有單元測試與續答流程零破壞。
- 分級／語言／平台差異：五十音細項分組僅在日文測驗頁顯示；不限題數、自訂題數與答對自動下一題適用於日文與英文測驗頁。
- 為什麼採這個方案？放棄什麼？放棄幫無限連刷寫入預先展開的 `sessions` 快照（無法預知總題數），改採逐題透過共用 `reviewChanges` 直接入帳，結算時再累計局數，兼顧即時保存與既有資料模型一致性。

## 影響範圍

- `assets/js/core/kana-quiz.js`：拆分為 11 組細項分組，新增 `KANA_SEION_GROUP_KEYS`、`LEGACY_KANA_GROUP_ALIASES`、`expandKanaGroups`。
- `assets/js/core/quiz-setup.js`：新增 `CUSTOM_COUNT_MIN`、`CUSTOM_COUNT_MAX`、`clampCustomCount`、`resolveQuizCount`。
- `assets/js/core/quiz-engine.js`：新增 `allowRepeat` 分輪防連重複抽題與 `drawNextQuestion` 單題動態抽題。
- `assets/js/ui/platform/quiz-service.js`：新增 `submitUnlimited` 與 `finishUnlimited`。
- `assets/js/ui/quiz-view.js`、`assets/css/layout-quiz.css`：實作細項分組與快捷全選、熟練標記、不限題數與自訂題數 UI、無限作答進度與結算、「答對自動下一題」開關。
- `tests/kana-quiz.test.js`、`tests/quiz-setup.test.js`、`tests/browser/suites/kana-quiz.mjs`：補齊新分組、向下相容、重複抽題、無限連刷與紀錄保存回歸測試。

## 資料相容、遷移與回復

- 無資料庫或儲存 schema 異動；既有假名學習紀錄（`ja-k-*-hira`／`ja-k-*-kata`）直接延用並自動反映在各行熟練標記上。

## 驗證紀錄

| 日期 | 指令／人工操作 | 實際結果 | 未覆蓋部分 |
|---|---|---|---|
| 2026-12-27 | `node --test tests/kana-quiz.test.js tests/kana-combo.test.js tests/kana-records.test.js tests/quiz-setup.test.js tests/quiz-engine.test.js tests/structure.test.js` | PASS（108/108 通過） | 不含非測驗模組單元測試 |
| 2026-12-27 | `npm run check:preload` | PASS（preload 28 頁） | — |
| 2026-12-27 | `node tests/browser/run.mjs --suite kana-quiz` | PASS（含 11 分組、快捷全選、單行 10 題、小抄、續答、無限連刷 3 題入帳與後續組合題寫入驗證） | 未人工實測全部 500 題大自訂局 |
| 2026-12-27 | `npx.cmd wrangler deploy` | PASS（線上部署完成） | — |

## 未完成項目與發布狀態

- 尚待處理：無。
- 提交／發布證據：已部署 Cloudflare Workers 並推送 `feature/add-cloud-sync`。

## 後續更正／取代

無。
