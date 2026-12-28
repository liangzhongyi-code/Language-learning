# QA Report: 語言學習網站 (lang-learn)

| Field | Value |
|-------|-------|
| **Date** | 2026-12-29 |
| **URL** | `https://lang-learn.lang-learn.workers.dev/` (Live audit) & `http://127.0.0.1:4173/` (Local E2E & post-fix re-verification) |
| **Branch** | `feature/add-cloud-sync` |
| **Baseline Commit** | `f3572ac` |
| **Final Commit** | `dc84ab2` (+ logic-change doc commit) |
| **Tier** | Exhaustive (Critical + High + Medium + Low) |
| **Scope** | Full app — all 31 live pages (Desktop 1440×900 & Mobile 390×844) + 8 local E2E mutating workflows |
| **Pages visited** | 31 / 31 (100%) |
| **Framework** | Vanilla ES Modules + Cloudflare Workers static/API |

## Health Score: 72/100 → 99/100 (+27)

| Category | Weight | Baseline | Final | Delta |
|----------|--------|----------|-------|-------|
| Console | 15% | 100 | 100 | 0 |
| Links | 10% | 100 | 100 | 0 |
| Visual | 10% | 44 | 100 | +56 |
| Functional | 20% | 20 | 100 | +80 |
| UX | 15% | 81 | 94 | +13 |
| Performance | 10% | 95 | 95 | 0 |
| Content | 5% | 92 | 100 | +8 |
| Accessibility | 15% | 82 | 100 | +18 |
| **Weighted Total** | **100%** | **72** | **99** | **+27** |

## Top 3 Things Fixed

1. **ISSUE-001 (Critical / Functional)**: `submitUnlimited()` wrote orphan `reviewEvents` without a corresponding `sessions` record, permanently breaking backup export (`複製代碼` / `下載檔案`) and cloud sync once a user ran unlimited quiz mode.
2. **ISSUE-002 (High / Functional)**: Switching daily new-word quota to `0 個` locked today's empty plan as `completed` so switching back to `5 / 10 / 20 個` stayed permanently stuck at 0 words.
3. **ISSUE-007 (High / Accessibility)**: CSS specificity bug (`.chip:hover:not(:disabled)` overriding `.chip[aria-pressed='true']`) caused active chips in `極簡墨夜` and `日系教室` to drop to ~1.2:1 contrast on hover.

## Console Health

| Error | Count | First seen |
|-------|-------|------------|
| Uncaught JS / console.error | 0 | — |
| Expected unauthenticated `GET /api/me -> 401` | 1 per page (live) | `https://lang-learn.lang-learn.workers.dev/` |

## Summary

| Severity | Found | Fixed & Verified | Deferred / By Design |
|----------|-------|------------------|----------------------|
| Critical | 1 | 1 | 0 |
| High | 5 | 5 | 0 |
| Medium | 7 | 7 | 0 |
| Low | 2 | 2 | 0 |
| By Design (UX note) | 1 (ISSUE-003) | — | 1 |
| **Total** | **15 (+1 note)** | **15** | **1** |

## Fixes Applied

| Issue | Severity | Category | Fix Status | Commit | Files Changed |
|-------|----------|----------|------------|--------|---------------|
| ISSUE-001 | Critical | Functional | verified | `63ed9a0` | `assets/js/ui/platform/quiz-service.js`, `tests/quiz-service.regression-1.test.js` |
| ISSUE-002 | High | Functional | verified | `330be09` | `assets/js/core/daily-plan.js`, `assets/js/ui/platform/daily-service.js`, `tests/daily-service.regression-1.test.js` |
| ISSUE-003 | Info | UX (By Design) | deferred | — | Hand-curated N5 practice seed excludes `魚` (same kanji as zh) & `寿司`; kept per spec |
| ISSUE-004 | High | Visual | verified | `522f87b` | `assets/css/layout-catalog.css` |
| ISSUE-005 | High | Visual | verified | `00352fe` | `assets/css/layout-catalog.css`, `assets/js/ui/vocab-view.js` |
| ISSUE-006 | High | Visual | verified | `caac38e` | `assets/css/base.css` |
| ISSUE-007 | High | Accessibility | verified | `4c500ec` | `assets/css/base.css`, `assets/css/layout-catalog.css` |
| ISSUE-008 | Medium | Functional/UI | verified | `faefeef` | `assets/js/core/jlpt-exam.js`, `assets/js/ui/exam-view.js`, `tests/jlpt-exam.regression-1.test.js` |
| ISSUE-009 | Medium | Functional/UX | verified | `db84100` | `assets/js/ui/library-view.js`, `tests/library-view.regression-1.test.js` |
| ISSUE-010 | Medium | Functional/UX | verified | `b94b1e5` | `assets/js/ui/quiz-view.js`, `tests/quiz-view-custom-count.regression-1.test.js` |
| ISSUE-011 | Medium | Visual | verified | `889ab9f` | `assets/css/layout-progress.css`, `assets/js/ui/history-view.js` |
| ISSUE-012 | Medium | UX/A11y | verified | `5c55351` | `assets/css/layout-widget.css`, `assets/js/ui/widget-view.js` |
| ISSUE-013 | Medium | Content | verified | `e112fa0` | `help.html`, `privacy.html`, `assets/js/ui/vocab-view.js`, `assets/js/ui/video-view.js` |
| ISSUE-014 | Low | Visual/UX | verified | `7396033` | `ja/index.html`, `assets/css/layout-home.css`, `assets/js/ui/admin-view.js` |
| ISSUE-015 | Medium | Functional | verified | `c8ebaf6` | `assets/js/ui/quiz-view.js`, `tests/quiz-kana.regression-1.test.js` |
| ISSUE-016 | Low | Tooling | verified | `88209f2` | `tools/build-catalog.mjs` |
| ISSUE-017 | Medium | Compatibility | verified | `dc84ab2` | `assets/js/core/video-lyrics.js`, `assets/js/ui/video-view.js` |

### Before/After Evidence

- **ISSUE-001**: Before `screenshots/issue-001-before.png` → After `screenshots/issue-001-after.png`
- **ISSUE-002**: Before `screenshots/issue-002-before.png` → After `screenshots/issue-002-after.png`
- **ISSUE-004**: Before `screenshots/issue-004-en-before.png` → After `screenshots/issue-004-en-after.png`
- **ISSUE-005**: Before `screenshots/issue-005-en-before.png`, `screenshots/issue-005-ja-before.png` → After `screenshots/issue-005-en-after.png`, `screenshots/issue-005-ja-after.png`
- **ISSUE-006**: Before `screenshots/issue-006-before.png` → After `screenshots/issue-006-after.png`
- **ISSUE-007**: Before `screenshots/issue-007-before.png` → After `screenshots/issue-007-after.png`
- **ISSUE-008**: Before `screenshots/issue-008-before.png` → After `screenshots/issue-008-after.png`
- **ISSUE-011**: Before `screenshots/issue-011-desktop-before.png`, `screenshots/issue-011-mobile-before.png` → After `screenshots/issue-011-desktop-after.png`, `screenshots/issue-011-mobile-after.png`
- **ISSUE-014**: Before `screenshots/issue-014-before.png` → After `screenshots/issue-014-after.png`

## Regression Tests

| Issue | Test File | Status | Description |
|-------|-----------|--------|-------------|
| ISSUE-001 | `tests/quiz-service.regression-1.test.js` | committed & pass | Unlimited quiz session persistence & backup round-trip |
| ISSUE-002 | `tests/daily-service.regression-1.test.js` | committed & pass | Daily quota `5 -> 0 -> 5 -> 10` replenishment & session sync |
| ISSUE-008 | `tests/jlpt-exam.regression-1.test.js` | committed & pass | N5 composite exam reading `ask !== stem` |
| ISSUE-009 | `tests/library-view.regression-1.test.js` | committed & pass | Wordbook validation errors mapped cleanly without storage error |
| ISSUE-010 | `tests/quiz-view-custom-count.regression-1.test.js` | committed & pass | Custom count updates DOM in-place without rebuilding setup |
| ISSUE-015 | `tests/quiz-kana.regression-1.test.js` | committed & pass | `kanaGroupMastered` uses `rec?.n` and `rec.w` |

## Ship Readiness

- **Health score**: 72 → 99 (+27)
- **Issues found**: 15 real bugs (+1 by-design UX observation)
- **Fixes applied**: 15 verified, 0 reverted
- **Automated tests**: 1,421 PASS / 0 FAIL / 4 SKIP (`ts-fsrs` not installed locally), `check:preload` PASS (28 pages), `check:catalog` PASS (22 files), ES2020 parser PASS (219 runtime JS files)
- **PR Summary**: "QA found 15 issues across 31 pages and 8 E2E workflows, fixed and verified all 15 with 6 new regression tests, health score 72 → 99."
