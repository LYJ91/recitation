/* =========================================================================
   2026 성경 암송 도우미 - 앱 로직
   - 5가지 모드: 전체 보기 / 따라 쓰기 / 외워서 쓰기 / 구절 맞추기 / 랜덤 퀴즈
   - 글자 단위 LCS diff 로 정답 여부 시각화
   ========================================================================= */

(function () {
  "use strict";

  // ---------- DOM helpers ----------
  const $  = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  // ---------- State ----------
  const state = {
    traceIdx: 0,
    recallIdx: 0,
    reverseIdx: 0,
    quizIdx: -1,
    quizScore: 0,
    quizAttempts: 0,
  };

  // ---------- Utilities ----------

  /**
   * 채점용 정규화: 공백/구두점 차이는 무시한다.
   * - 모든 종류의 whitespace를 단일 공백으로
   * - 양끝 trim
   * - 한국어 채점에 흔히 영향 없는 문장부호 제거 (선택적)
   */
  function normalize(text, { stripPunct = true } = {}) {
    if (!text) return "";
    let t = text.replace(/\s+/g, " ").trim();
    if (stripPunct) {
      // 마침표, 쉼표, 따옴표, 괄호 등 제거 — 본문 채점 일관성 향상
      t = t.replace(/[.,!?;:'"“”‘’`~()\[\]{}〈〉《》「」『』·•‧…]/g, "");
      t = t.replace(/\s+/g, " ").trim();
    }
    return t;
  }

  /**
   * LCS 기반 글자 단위 diff
   * 반환: [{type: 'match'|'extra'|'missing', char}]
   *  - match  : 정답·입력 모두에 있음 (정확한 글자)
   *  - extra  : 입력에만 있음 (잘못 입력한 글자)
   *  - missing: 정답에만 있음 (빠뜨린 글자)
   *
   * 길이 N (~수백 자) 수준이라 O(N*M) 시간/공간이 충분히 가능.
   */
  function lcsDiff(answer, input) {
    const a = answer || "";
    const b = input  || "";
    const m = a.length, n = b.length;
    if (m === 0 && n === 0) return [];
    if (m === 0) return Array.from(b, (c) => ({ type: "extra", char: c }));
    if (n === 0) return Array.from(a, (c) => ({ type: "missing", char: c }));

    // dp[i][j] = LCS length of a[0..i] and b[0..j]
    const dp = new Array(m + 1);
    for (let i = 0; i <= m; i++) dp[i] = new Uint16Array(n + 1);

    for (let i = 1; i <= m; i++) {
      const ac = a.charCodeAt(i - 1);
      const dpi = dp[i], dpiPrev = dp[i - 1];
      for (let j = 1; j <= n; j++) {
        if (ac === b.charCodeAt(j - 1)) {
          dpi[j] = dpiPrev[j - 1] + 1;
        } else {
          const up = dpiPrev[j], left = dpi[j - 1];
          dpi[j] = up >= left ? up : left;
        }
      }
    }

    const ops = [];
    let i = m, j = n;
    while (i > 0 && j > 0) {
      if (a[i - 1] === b[j - 1]) {
        ops.push({ type: "match", char: a[i - 1] });
        i--; j--;
      } else if (dp[i - 1][j] >= dp[i][j - 1]) {
        ops.push({ type: "missing", char: a[i - 1] });
        i--;
      } else {
        ops.push({ type: "extra", char: b[j - 1] });
        j--;
      }
    }
    while (i > 0) { ops.push({ type: "missing", char: a[i - 1] }); i--; }
    while (j > 0) { ops.push({ type: "extra",   char: b[j - 1] }); j--; }
    return ops.reverse();
  }

  /**
   * diff 결과를 HTML 문자열로 렌더링
   */
  function renderDiff(ops) {
    if (!ops.length) {
      return '<span class="empty-state" style="padding:0">입력된 내용이 없습니다.</span>';
    }
    const escape = (c) => {
      if (c === "&") return "&amp;";
      if (c === "<") return "&lt;";
      if (c === ">") return "&gt;";
      if (c === " ") return "&nbsp;";
      return c;
    };
    return ops
      .map((op) => {
        const c = escape(op.char);
        if (op.type === "match")   return `<span class="diff-char-correct">${c}</span>`;
        if (op.type === "extra")   return `<span class="diff-char-wrong">${c}</span>`;
        if (op.type === "missing") return `<span class="diff-char-missing">${c}</span>`;
        return c;
      })
      .join("");
  }

  /**
   * 채점 결과 점수 계산
   *  - similarity: 0~100 (LCS / max(answer, input))
   *  - exact: 정규화 후 정확히 일치 여부
   */
  function scoreResult(answer, input) {
    const a = normalize(answer);
    const b = normalize(input);
    const exact = a === b && a.length > 0;
    const ops = lcsDiff(a, b);
    const matched = ops.filter((o) => o.type === "match").length;
    const denom = Math.max(a.length, b.length, 1);
    const similarity = Math.round((matched / denom) * 100);
    return { exact, similarity, ops, normalizedAnswer: a, normalizedInput: b };
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function randomIndex(exclude = -1) {
    if (VERSES.length <= 1) return 0;
    let idx;
    do {
      idx = Math.floor(Math.random() * VERSES.length);
    } while (idx === exclude);
    return idx;
  }

  /**
   * [from, to] 사이(번호 기준, 1-base 포함)에서 무작위 인덱스(0-base)를 반환.
   * exclude 는 0-base 인덱스. 가능한 경우 중복 출제 회피.
   */
  function randomIndexInRange(fromNo, toNo, exclude = -1) {
    const lo = Math.max(1, Math.min(fromNo, toNo));
    const hi = Math.min(VERSES.length, Math.max(fromNo, toNo));
    const size = hi - lo + 1;
    if (size <= 0) return -1;
    if (size === 1) return lo - 1;
    let idx;
    do {
      idx = lo - 1 + Math.floor(Math.random() * size);
    } while (idx === exclude);
    return idx;
  }

  /**
   * 한국어 IME 조합 중인 입력에서 엔터를 가로채면 '한글 마침' 동작과 충돌하므로
   * isComposing / keyCode 229 인 경우는 무시한다.
   * Shift+Enter 는 줄바꿈으로 살려두고, Enter 단독일 때만 핸들러 실행.
   */
  function bindEnterToSubmit(inputEl, onSubmit) {
    inputEl.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      if (e.shiftKey) return; // 줄바꿈 허용
      if (e.isComposing || e.keyCode === 229) return; // IME 조합 중
      e.preventDefault();
      onSubmit();
    });
  }

  // ---------- View Mode (Desktop / Mobile) ----------
  /**
   * 디바이스/뷰 모드 관리
   * - 우선순위: 사용자 수동 토글(localStorage) > 자동 감지
   * - 자동 감지: 모바일 UA + 좁은 화면 + 터치 가능 종합 판단
   * - body 에 view-mobile / view-desktop 클래스를 부여하여 CSS가 분기 처리
   */
  const VIEW_STORAGE_KEY = "recitation:view-mode"; // "mobile" | "desktop" | (없음 = 자동)

  function detectIsMobileByEnv() {
    const ua = navigator.userAgent || "";
    const uaIsMobile = /Android|iPhone|iPad|iPod|Mobile|Opera Mini|IEMobile|Windows Phone/i.test(ua);
    // iPad의 데스크탑 모드 등은 UA만으론 잡기 어려우니 보조 신호 함께 사용
    const hasTouch =
      "ontouchstart" in window ||
      (navigator.maxTouchPoints && navigator.maxTouchPoints > 0);
    const narrowViewport = window.matchMedia("(max-width: 820px)").matches;
    // 조건: (모바일 UA) 이거나 (좁은 화면 + 터치)
    return uaIsMobile || (hasTouch && narrowViewport);
  }

  function readSavedView() {
    try {
      const v = localStorage.getItem(VIEW_STORAGE_KEY);
      if (v === "mobile" || v === "desktop") return v;
    } catch (_) {
      // localStorage 차단 환경 무시
    }
    return null;
  }

  function saveView(view) {
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, view);
    } catch (_) {
      // 저장 실패해도 동작에는 영향 없음
    }
  }

  function applyView(view) {
    const isMobile = view === "mobile";
    document.body.classList.toggle("view-mobile", isMobile);
    document.body.classList.toggle("view-desktop", !isMobile);

    const toggle = document.getElementById("view-toggle");
    if (toggle) {
      // 토글 버튼은 "현재 전환 가능한 대상"을 보여줌
      const iconEl = toggle.querySelector(".view-toggle-icon");
      const textEl = toggle.querySelector(".view-toggle-text");
      if (isMobile) {
        if (iconEl) iconEl.textContent = "💻";
        if (textEl) textEl.textContent = "데스크탑 보기";
        toggle.setAttribute("aria-label", "데스크탑 화면 모드로 전환");
      } else {
        if (iconEl) iconEl.textContent = "📱";
        if (textEl) textEl.textContent = "모바일 보기";
        toggle.setAttribute("aria-label", "모바일 화면 모드로 전환");
      }
      toggle.dataset.view = view;
    }
  }

  function setupViewMode() {
    const saved = readSavedView();
    const initialView = saved || (detectIsMobileByEnv() ? "mobile" : "desktop");
    applyView(initialView);

    const toggle = document.getElementById("view-toggle");
    if (toggle) {
      toggle.addEventListener("click", () => {
        const current = document.body.classList.contains("view-mobile")
          ? "mobile"
          : "desktop";
        const next = current === "mobile" ? "desktop" : "mobile";
        applyView(next);
        saveView(next);
      });
    }

    // 사용자가 직접 토글한 적이 없을 때만 화면 회전/리사이즈에 반응
    let resizeTimer;
    window.addEventListener("resize", () => {
      if (readSavedView()) return; // 사용자 선택을 우선
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        applyView(detectIsMobileByEnv() ? "mobile" : "desktop");
      }, 200);
    });
  }

  // ---------- Tab navigation ----------
  function setupTabs() {
    const buttons = $$(".tab-btn");
    const panels  = $$(".tab-panel");
    buttons.forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.tab;
        buttons.forEach((b) => {
          const active = b === btn;
          b.classList.toggle("active", active);
          b.setAttribute("aria-selected", active ? "true" : "false");
        });
        panels.forEach((p) => {
          p.classList.toggle("active", p.id === `tab-${target}`);
        });
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });
  }

  // ---------- Mode 1: List ----------
  function setupListMode() {
    const listEl    = $("#verses-list");
    const searchEl  = $("#list-search");
    const monthEl   = $("#list-month-filter");

    // 월 필터 옵션 채우기
    const months = Array.from(new Set(VERSES.map((v) => v.month)));
    months.forEach((m) => {
      const opt = document.createElement("option");
      opt.value = m;
      opt.textContent = m;
      monthEl.appendChild(opt);
    });

    function render() {
      const q = (searchEl.value || "").trim().toLowerCase();
      const m = monthEl.value;
      const filtered = VERSES.filter((v) => {
        if (m && v.month !== m) return false;
        if (!q) return true;
        return (
          v.book.toLowerCase().includes(q) ||
          v.reference.toLowerCase().includes(q) ||
          v.text.toLowerCase().includes(q) ||
          String(v.no) === q
        );
      });

      if (!filtered.length) {
        listEl.innerHTML =
          '<p class="empty-state">검색 결과가 없습니다. 다른 키워드를 입력해 보세요.</p>';
        return;
      }

      listEl.innerHTML = filtered
        .map(
          (v) => `
        <article class="verse-card">
          <div class="verse-meta">
            <span class="verse-no">${v.no}</span>
            <span class="verse-week">${escapeHtml(v.month)} ${escapeHtml(v.week)}</span>
          </div>
          <h3 class="verse-ref">${escapeHtml(v.reference)}</h3>
          <p class="verse-text">${escapeHtml(v.text)}</p>
        </article>`
        )
        .join("");
    }

    searchEl.addEventListener("input", render);
    monthEl.addEventListener("change", render);
    render();
  }

  // ---------- Helpers: shared select fill ----------
  function fillVerseSelect(selectEl) {
    selectEl.innerHTML = VERSES.map(
      (v) =>
        `<option value="${v.no - 1}">${v.no}. ${escapeHtml(v.month)} ${escapeHtml(
          v.week
        )} — ${escapeHtml(v.reference)}</option>`
    ).join("");
  }

  // ---------- Mode 2: Trace (따라 쓰기) ----------
  function setupTraceMode() {
    const select = $("#trace-select");
    const card   = $("#trace-card");
    const prev   = $("#trace-prev");
    const next   = $("#trace-next");

    fillVerseSelect(select);

    function render() {
      const v = VERSES[state.traceIdx];
      select.value = state.traceIdx;
      card.innerHTML = `
        <div class="practice-meta">
          <span class="verse-no">${v.no}</span>
          <span>${escapeHtml(v.month)} ${escapeHtml(v.week)}</span>
        </div>
        <h3 class="practice-ref">${escapeHtml(v.reference)}</h3>
        <span class="section-label">📖 본문 (보고 그대로 따라 적어보세요)</span>
        <div class="trace-source">${escapeHtml(v.text)}</div>

        <span class="section-label">✍️ 따라 쓰기 (실시간으로 일치 여부가 표시됩니다)</span>
        <textarea id="trace-input" class="input-area" placeholder="여기에 본문을 그대로 따라 적어보세요..."></textarea>

        <div class="live-progress">
          <span id="trace-progress-text">진행률 0% · 일치 0%</span>
          <div class="progress-bar"><div id="trace-progress-fill" class="progress-fill"></div></div>
        </div>

        <span class="section-label">🔍 글자별 비교</span>
        <div id="trace-diff" class="diff-view">
          <span class="empty-state" style="padding:0">아직 입력된 내용이 없습니다.</span>
        </div>
        <div class="diff-legend">
          <span><i class="legend-correct"></i>맞은 글자</span>
          <span><i class="legend-wrong"></i>잘못 입력</span>
          <span><i class="legend-missing"></i>빠진 글자</span>
        </div>

        <div class="action-row">
          <button id="trace-clear" class="btn btn-secondary" type="button">🧹 지우기</button>
        </div>
      `;

      const input        = $("#trace-input", card);
      const diff         = $("#trace-diff", card);
      const progressText = $("#trace-progress-text", card);
      const progressFill = $("#trace-progress-fill", card);
      const clearBtn     = $("#trace-clear", card);

      function update() {
        const result = scoreResult(v.text, input.value);
        diff.innerHTML = renderDiff(result.ops);
        const ratio = Math.min(
          100,
          Math.round(
            (normalize(input.value).length /
              Math.max(normalize(v.text).length, 1)) *
              100
          )
        );
        progressFill.style.width = ratio + "%";
        progressText.textContent = `진행률 ${ratio}% · 일치 ${result.similarity}%`;
      }

      input.addEventListener("input", update);
      clearBtn.addEventListener("click", () => {
        input.value = "";
        update();
        input.focus();
      });
    }

    select.addEventListener("change", () => {
      state.traceIdx = Number(select.value);
      render();
    });
    prev.addEventListener("click", () => {
      state.traceIdx = (state.traceIdx - 1 + VERSES.length) % VERSES.length;
      render();
    });
    next.addEventListener("click", () => {
      state.traceIdx = (state.traceIdx + 1) % VERSES.length;
      render();
    });

    render();
  }

  // ---------- Mode 3: Recall (외워서 쓰기) ----------
  function setupRecallMode() {
    const select = $("#recall-select");
    const card   = $("#recall-card");
    const prev   = $("#recall-prev");
    const next   = $("#recall-next");

    fillVerseSelect(select);

    function render() {
      const v = VERSES[state.recallIdx];
      select.value = state.recallIdx;
      card.innerHTML = `
        <div class="practice-meta">
          <span class="verse-no">${v.no}</span>
          <span>${escapeHtml(v.month)} ${escapeHtml(v.week)}</span>
        </div>
        <h3 class="practice-ref">${escapeHtml(v.reference)}</h3>
        <p class="panel-desc" style="margin-bottom: 14px;">
          위 구절의 본문을 외워서 적어보세요. 본문은 채점 후에 표시됩니다.
        </p>

        <span class="section-label">✍️ 본문 입력</span>
        <textarea id="recall-input" class="input-area"
          placeholder="외운 말씀을 적어보세요..."></textarea>

        <div class="action-row">
          <button id="recall-grade" class="btn btn-primary" type="button">✅ 채점하기</button>
          <button id="recall-show"  class="btn btn-secondary" type="button">👁️ 정답 보기</button>
          <button id="recall-clear" class="btn btn-secondary" type="button">🧹 지우기</button>
        </div>

        <div id="recall-result"></div>
      `;

      const input    = $("#recall-input",  card);
      const gradeBtn = $("#recall-grade",  card);
      const showBtn  = $("#recall-show",   card);
      const clearBtn = $("#recall-clear",  card);
      const resultEl = $("#recall-result", card);

      function showResult(showAnswer) {
        const r = scoreResult(v.text, input.value);
        const banner = bannerHtml(r);
        const answerBlock = showAnswer
          ? `
            <span class="section-label">📖 정답 본문</span>
            <div class="trace-source">${escapeHtml(v.text)}</div>`
          : "";
        const diffBlock = input.value.trim()
          ? `
            <span class="section-label">🔍 글자별 비교 (정답 기준)</span>
            <div class="diff-view">${renderDiff(r.ops)}</div>
            <div class="diff-legend">
              <span><i class="legend-correct"></i>맞은 글자</span>
              <span><i class="legend-wrong"></i>잘못 입력</span>
              <span><i class="legend-missing"></i>빠진 글자</span>
            </div>`
          : "";
        resultEl.innerHTML = `${banner}${answerBlock}${diffBlock}`;
      }

      gradeBtn.addEventListener("click", () => showResult(true));
      showBtn.addEventListener("click", () => {
        resultEl.innerHTML = `
          <span class="section-label">📖 정답 본문</span>
          <div class="trace-source">${escapeHtml(v.text)}</div>`;
      });
      clearBtn.addEventListener("click", () => {
        input.value = "";
        resultEl.innerHTML = "";
        input.focus();
      });
      // Enter = 채점, Shift+Enter = 줄바꿈
      bindEnterToSubmit(input, () => showResult(true));
    }

    select.addEventListener("change", () => {
      state.recallIdx = Number(select.value);
      render();
    });
    prev.addEventListener("click", () => {
      state.recallIdx = (state.recallIdx - 1 + VERSES.length) % VERSES.length;
      render();
    });
    next.addEventListener("click", () => {
      state.recallIdx = (state.recallIdx + 1) % VERSES.length;
      render();
    });

    render();
  }

  function bannerHtml(result) {
    let cls, icon, msg;
    if (result.exact || result.similarity === 100) {
      cls  = "success";
      icon = "🎉";
      msg  = "완벽합니다! 정확하게 외우셨어요.";
    } else if (result.similarity >= 90) {
      cls  = "partial";
      icon = "👏";
      msg  = "거의 맞았어요! 사소한 차이만 다듬어 보세요.";
    } else if (result.similarity >= 60) {
      cls  = "partial";
      icon = "💪";
      msg  = "잘 하고 있어요. 조금만 더 외워봅시다!";
    } else {
      cls  = "fail";
      icon = "🌱";
      msg  = "다시 한 번 천천히 묵상하며 외워봅시다.";
    }
    return `
      <div class="result-banner ${cls}">
        <span class="result-icon">${icon}</span>
        <span>${msg}</span>
        <span class="result-score">${result.similarity}점</span>
      </div>`;
  }

  // ---------- Mode 4: Reverse (구절 위치 맞추기) ----------
  function setupReverseMode() {
    const select  = $("#reverse-select");
    const card    = $("#reverse-card");
    const prev    = $("#reverse-prev");
    const next    = $("#reverse-next");
    const shuffleBtn = $("#reverse-shuffle");

    // 이 모드에서는 정답이 보이면 안 되므로 select 에는 번호만 노출한다.
    select.innerHTML = VERSES.map(
      (v) => `<option value="${v.no - 1}">${v.no}번 문제</option>`
    ).join("");

    function buildOptions(correctIdx) {
      // 정답 + 책이 같은 거 우선 + 무작위 보기 3개로 총 4개
      const correct = VERSES[correctIdx];
      const sameBook = VERSES.filter(
        (v, i) => i !== correctIdx && v.book === correct.book
      );
      const others = VERSES.filter(
        (v, i) => i !== correctIdx && v.book !== correct.book
      );
      const distractors = shuffle(sameBook).slice(0, 2);
      while (distractors.length < 3) {
        const candidate = shuffle(others)[0];
        if (candidate && !distractors.includes(candidate)) {
          distractors.push(candidate);
        } else {
          break;
        }
      }
      const opts = shuffle([correct, ...distractors.slice(0, 3)]);
      return opts;
    }

    function render() {
      const v = VERSES[state.reverseIdx];
      select.value = state.reverseIdx;
      const options = buildOptions(state.reverseIdx);

      card.innerHTML = `
        <div class="practice-meta">
          <span class="verse-no">?</span>
          <span>아래 본문은 어느 책 몇 장 몇 절일까요?</span>
        </div>

        <span class="section-label">📖 본문</span>
        <div class="trace-source">${escapeHtml(v.text)}</div>

        <span class="section-label">🎯 정답 선택</span>
        <div id="reverse-options" class="option-grid"></div>

        <div id="reverse-result" style="margin-top: 14px;"></div>

        <div class="action-row" style="margin-top: 18px;">
          <button id="reverse-reveal" class="btn btn-secondary" type="button">👁️ 정답 보기</button>
        </div>
      `;

      const optsEl = $("#reverse-options", card);
      const resultEl = $("#reverse-result", card);
      const revealBtn = $("#reverse-reveal", card);

      options.forEach((opt) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "option-btn";
        btn.textContent = opt.reference;
        btn.addEventListener("click", () => onPick(btn, opt));
        optsEl.appendChild(btn);
      });

      function onPick(btn, picked) {
        const allBtns = $$(".option-btn", optsEl);
        const isCorrect = picked.no === v.no;
        allBtns.forEach((b) => {
          b.disabled = true;
          if (b.textContent === v.reference) b.classList.add("correct");
        });
        if (!isCorrect) btn.classList.add("wrong");
        resultEl.innerHTML = isCorrect
          ? `<div class="result-banner success">
               <span class="result-icon">✅</span>
               <span>정답입니다! <strong>${escapeHtml(v.reference)}</strong></span>
             </div>`
          : `<div class="result-banner fail">
               <span class="result-icon">❌</span>
               <span>틀렸어요. 정답은 <strong>${escapeHtml(v.reference)}</strong> 입니다.</span>
             </div>`;
      }

      revealBtn.addEventListener("click", () => {
        const allBtns = $$(".option-btn", optsEl);
        allBtns.forEach((b) => {
          b.disabled = true;
          if (b.textContent === v.reference) b.classList.add("correct");
        });
        resultEl.innerHTML = `
          <div class="result-banner partial">
            <span class="result-icon">📖</span>
            <span>정답: <strong>${escapeHtml(v.reference)}</strong></span>
          </div>`;
      });
    }

    select.addEventListener("change", () => {
      state.reverseIdx = Number(select.value);
      render();
    });
    prev.addEventListener("click", () => {
      state.reverseIdx = (state.reverseIdx - 1 + VERSES.length) % VERSES.length;
      render();
    });
    next.addEventListener("click", () => {
      state.reverseIdx = (state.reverseIdx + 1) % VERSES.length;
      render();
    });
    shuffleBtn.addEventListener("click", () => {
      state.reverseIdx = randomIndex(state.reverseIdx);
      render();
    });

    render();
  }

  // ---------- Mode 5: Random Quiz ----------
  function setupQuizMode() {
    const card     = $("#quiz-card");
    const newBtn   = $("#quiz-new");
    const scoreEl  = $("#quiz-score");
    const fromEl   = $("#quiz-range-from");
    const toEl     = $("#quiz-range-to");
    const allBtn   = $("#quiz-range-all");

    const TOTAL = VERSES.length;
    fromEl.max = TOTAL;
    toEl.max   = TOTAL;

    function readRange() {
      let from = parseInt(fromEl.value, 10);
      let to   = parseInt(toEl.value, 10);
      if (!Number.isFinite(from)) from = 1;
      if (!Number.isFinite(to))   to   = TOTAL;
      from = Math.min(TOTAL, Math.max(1, from));
      to   = Math.min(TOTAL, Math.max(1, to));
      if (from > to) [from, to] = [to, from];
      return { from, to };
    }

    function validateRange() {
      const fromRaw = parseInt(fromEl.value, 10);
      const toRaw   = parseInt(toEl.value, 10);
      const badFrom =
        !Number.isFinite(fromRaw) || fromRaw < 1 || fromRaw > TOTAL;
      const badTo =
        !Number.isFinite(toRaw) || toRaw < 1 || toRaw > TOTAL;
      fromEl.classList.toggle("invalid", badFrom);
      toEl.classList.toggle("invalid", badTo);
    }

    function updateScore() {
      scoreEl.innerHTML = `맞춘 문제: <strong>${state.quizScore}</strong> / 시도: <strong>${state.quizAttempts}</strong>`;
    }

    function renderEmpty() {
      const { from, to } = readRange();
      card.innerHTML = `
        <p class="empty-state">
          위의 <strong>🎲 새 문제 출제</strong> 버튼을 눌러 무작위로 한 구절을 받아보세요.<br />
          현재 출제 범위: <strong>${from}번 ~ ${to}번</strong>
          (총 ${to - from + 1}개 구절 중 무작위)
        </p>`;
    }

    function renderQuestion() {
      const v = VERSES[state.quizIdx];
      card.innerHTML = `
        <div class="practice-meta">
          <span class="verse-no">Q</span>
          <span>${escapeHtml(v.month)} ${escapeHtml(v.week)} · 무작위 출제</span>
        </div>
        <h3 class="practice-ref">${escapeHtml(v.reference)}</h3>
        <p class="panel-desc" style="margin-bottom: 14px;">
          위 구절의 본문을 외워서 적어보세요.
        </p>

        <span class="section-label">✍️ 본문 입력</span>
        <textarea id="quiz-input" class="input-area"
          placeholder="외운 말씀을 적어보세요..."></textarea>

        <div class="action-row">
          <button id="quiz-grade" class="btn btn-primary" type="button">✅ 채점하기</button>
          <button id="quiz-skip"  class="btn btn-secondary" type="button">⏭ 건너뛰기 / 다음 문제</button>
          <button id="quiz-show"  class="btn btn-secondary" type="button">👁️ 정답 보기</button>
        </div>

        <div id="quiz-result"></div>
      `;

      const input    = $("#quiz-input",  card);
      const gradeBtn = $("#quiz-grade",  card);
      const skipBtn  = $("#quiz-skip",   card);
      const showBtn  = $("#quiz-show",   card);
      const resultEl = $("#quiz-result", card);

      let alreadyGraded = false;

      gradeBtn.addEventListener("click", () => {
        const r = scoreResult(v.text, input.value);
        const passed = r.exact || r.similarity === 100;
        if (!alreadyGraded) {
          state.quizAttempts += 1;
          if (passed) state.quizScore += 1;
          alreadyGraded = true;
          updateScore();
        }
        resultEl.innerHTML = `
          ${bannerHtml(r)}
          <span class="section-label">📖 정답 본문</span>
          <div class="trace-source">${escapeHtml(v.text)}</div>
          <span class="section-label">🔍 글자별 비교</span>
          <div class="diff-view">${renderDiff(r.ops)}</div>
          <div class="diff-legend">
            <span><i class="legend-correct"></i>맞은 글자</span>
            <span><i class="legend-wrong"></i>잘못 입력</span>
            <span><i class="legend-missing"></i>빠진 글자</span>
          </div>`;
      });

      showBtn.addEventListener("click", () => {
        resultEl.innerHTML = `
          <span class="section-label">📖 정답 본문</span>
          <div class="trace-source">${escapeHtml(v.text)}</div>`;
      });

      skipBtn.addEventListener("click", () => {
        const { from, to } = readRange();
        state.quizIdx = randomIndexInRange(from, to, state.quizIdx);
        renderQuestion();
      });

      // Enter = 채점, Shift+Enter = 줄바꿈
      bindEnterToSubmit(input, () => gradeBtn.click());

      input.focus();
    }

    newBtn.addEventListener("click", () => {
      const { from, to } = readRange();
      state.quizIdx = randomIndexInRange(from, to, state.quizIdx);
      renderQuestion();
    });

    fromEl.addEventListener("input", () => {
      validateRange();
      // 비어있는 카드일 때 안내문 갱신
      if (card.querySelector(".empty-state")) renderEmpty();
    });
    toEl.addEventListener("input", () => {
      validateRange();
      if (card.querySelector(".empty-state")) renderEmpty();
    });
    allBtn.addEventListener("click", () => {
      fromEl.value = 1;
      toEl.value = TOTAL;
      validateRange();
      if (card.querySelector(".empty-state")) renderEmpty();
    });
    // 엔터로도 빠르게 새 문제 출제
    [fromEl, toEl].forEach((el) => {
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          newBtn.click();
        }
      });
    });

    updateScore();
    renderEmpty();
  }

  // ---------- Init ----------
  function init() {
    if (!Array.isArray(window.VERSES) || !window.VERSES.length) {
      document.body.innerHTML =
        '<p style="padding:40px;text-align:center;color:#b03a3a;">구절 데이터를 불러오지 못했습니다.</p>';
      return;
    }
    setupViewMode();
    setupTabs();
    setupListMode();
    setupTraceMode();
    setupRecallMode();
    setupReverseMode();
    setupQuizMode();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
