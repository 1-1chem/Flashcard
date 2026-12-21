(() => {
  const DECK_META = [
    { id: "matter_composition", label: "物質の構成" },
    { id: "matter_change", label: "物質の変化" },
    { id: "theoretical", label: "理論化学" },
    { id: "inorganic", label: "無機" },
    { id: "organic", label: "有機" },
    { id: "polymer", label: "高分子" }
  ];

  const state = {
    version: String(Date.now()),
    history: {},
    decks: {
      matter_composition: [],
      matter_change: [],
      theoretical: [],
      inorganic: [],
      organic: [],
      polymer: []
    },
    currentDeck: "theoretical",
    filter: "all",
    order: [],
    pointer: 0,
    isListView: false,
    editingCardId: null,
    editorImages: { q: [], a: [] }
  };

  const $ = (id) => document.getElementById(id);
  const DB_NAME = "ChemFlashcardsDB";
  const STORE_NAME = "appState";
  const DB_KEY = "main";

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbGet(key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      tx.oncomplete = tx.onabort = () => db.close();
    });
  }

  async function idbSet(key, val) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(val, key);
      tx.oncomplete = () => { db.close(); resolve(true); };
      tx.onabort = () => { db.close(); reject(tx.error || new Error("保存中断")); };
      tx.onerror = () => reject(tx.error);
    });
  }

  function getDeckLabel(deckId) {
    return (DECK_META.find((d) => d.id === deckId) || {}).label || deckId;
  }

  // データ変更はこの関数に集約。保存成功後にだけ画面へ反映する。
  let busy = false;
  let editorSession = 0;
  let pendingImages = 0;
  function newId() {
    return globalThis.crypto?.randomUUID?.() || `card_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  }
  function normalizeCards(cards) {
    const seen = new Set();
    return cards.filter(c => c && typeof c === "object").map(c => {
      let id = String(c.id ?? "");
      if (!id || seen.has(id)) id = newId();
      seen.add(id);
      return { ...c, id, qImages: Array.isArray(c.qImages) ? c.qImages : [],
        aImages: Array.isArray(c.aImages) ? c.aImages : [] };
    });
  }
  async function commit(change) {
    if (busy) return false;
    busy = true;
    const draft = { version: state.version, decks: Object.fromEntries(
      DECK_META.map(d => [d.id, state.decks[d.id].map(c => ({...c}))])), currentDeck: state.currentDeck, history: structuredClone(state.history) };
    try {
      change(draft);
      recordDay(draft);
      await idbSet(DB_KEY, draft);
      Object.assign(state, draft);
      return true;
    } catch (e) {
      console.error(e);
      alert("変更を保存できませんでした。元のデータは維持されています。");
      return false;
    } finally { busy = false; }
  }

  async function loadInitialData() {
    try {
      const saved = await idbGet(DB_KEY);
      if (saved && saved.decks) {
        for (const d of DECK_META) {
          state.decks[d.id] = Array.isArray(saved.decks[d.id]) ? normalizeCards(saved.decks[d.id]) : [];
        }
        if (saved.currentDeck && state.decks[saved.currentDeck]) {
          state.currentDeck = saved.currentDeck;
        }
        state.version = saved.version || state.version;
        state.history = cleanHistory(saved.history);
        rebuildOrder();
        renderAll();
        return;
      }
    } catch (e) {
      console.warn("IndexedDB からの読み込みに失敗:", e);
      throw e;
    }

    try {
      const res = await fetch("cards.json", { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        if (json && json.decks) {
          for (const d of DECK_META) {
            state.decks[d.id] = Array.isArray(json.decks[d.id]) ? normalizeCards(json.decks[d.id]) : [];
          }
          state.version = json.version || state.version;
        }
      }
    } catch (e) {
      console.warn("cards.json の取得に失敗しました:", e);
    }

    rebuildOrder();
    renderAll();
  }

  function currentDeckCards() {
    return state.decks[state.currentDeck] || [];
  }

  function filteredCards() {
    const cards = currentDeckCards();
    if (state.filter === "unmemorized") return cards.filter((c) => !c.memorized);
    if (state.filter === "memorized") return cards.filter((c) => c.memorized);
    return cards;
  }

  function rebuildOrder(shuffle = false) {
    const ids = filteredCards().map((c) => c.id);
    if (shuffle) {
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
    }
    state.order = ids;
    state.pointer = 0;
    $("flashcard").classList.remove("flipped");
  }

  function getActiveCard() {
    const cards = currentDeckCards();
    const id = state.order[state.pointer];
    return cards.find((c) => c.id === id) || null;
  }

  function renderDeckBar() {
    for (const d of DECK_META) {
      const btn = document.querySelector(`.deck-tab-btn[data-deck="${d.id}"]`);
      const badge = $(`deckCount_${d.id}`);
      if (btn) btn.classList.toggle("active", d.id === state.currentDeck);
      if (badge) badge.textContent = String((state.decks[d.id] || []).length);
    }
    const label = getDeckLabel(state.currentDeck);
    $("currentDeckLabel").textContent = label;
    $("listDeckLabel").textContent = label;
  }

  function renderProgressAndCounts() {
    const cards = currentDeckCards();
    const total = cards.length;
    const memCount = cards.filter((c) => c.memorized).length;
    const unmemCount = total - memCount;
    const pct = total ? Math.round((memCount / total) * 100) : 0;

    $("progressText").textContent = `${memCount} / ${total} 問 (${pct}%)`;
    $("progressBar").style.width = `${pct}%`;
    $("countAll").textContent = String(total);
    $("countUnmem").textContent = String(unmemCount);
    $("countMem").textContent = String(memCount);

    document.querySelectorAll("#filterTabs .tab-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.filter === state.filter);
    });
  }

  function renderImages(container, images) {
    container.innerHTML = "";
    (images || []).forEach((src) => {
      const img = document.createElement("img");
      img.src = src;
      img.alt = "カード画像";
      container.appendChild(img);
    });
  }

  function renderCardView() {
    const card = getActiveCard();
    const empty = $("emptyState");
    const flip = $("flashcard");
    const nav = $("navControls");

    if (!card) {
      empty.classList.remove("hidden");
      flip.classList.add("hidden");
      nav.classList.add("hidden");
      return;
    }

    empty.classList.add("hidden");
    flip.classList.remove("hidden");
    nav.classList.remove("hidden");

    $("frontLabel").textContent = card.qLabel || `問 ${state.pointer + 1}`;
    $("frontText").innerHTML = card.qHtml || "";
    $("frontContentCol").className = `excel-content-col align-${card.qAlignH || "left"}`;
    renderImages($("frontImages"), card.qImages);

    $("backLabel").textContent = card.aLabel || `答 ${state.pointer + 1}`;
    $("backText").innerHTML = card.aHtml || "";
    $("backContentCol").className = `excel-content-col align-${card.aAlignH || "center"}`;
    renderImages($("backImages"), card.aImages);

    $("cardCounter").textContent = `${state.pointer + 1} / ${state.order.length}`;

    const memBtn = $("memorizeBtn");
    memBtn.classList.toggle("is-memorized", !!card.memorized);
    memBtn.classList.toggle("not-memorized", !card.memorized);
    memBtn.textContent = card.memorized ? "☑ 暗記済み" : "☐ 暗記済みにする";
  }

function appendImages(container, images) {
    (images || []).forEach((src) => {
      const img = document.createElement("img");
      img.src = src;
      img.alt = "カード画像";
      container.appendChild(img);
    });
  }

  function renderListView() {
    const tbody = $("listTableBody");
    const cards = filteredCards();
    tbody.innerHTML = "";

    cards.forEach((card, idx) => {
      const tr = document.createElement("tr");

      const tdStatus = document.createElement("td");
      tdStatus.textContent = card.memorized ? "✅" : "☐";

      const tdNum = document.createElement("td");
      tdNum.textContent = String(idx + 1);

      const tdQ = document.createElement("td");
      const qText = document.createElement("div");
      qText.className = "list-cell-text";
      qText.innerHTML = card.qHtml || "";
      const qImgs = document.createElement("div");
      qImgs.className = "list-cell-images";
      appendImages(qImgs, card.qImages);
      tdQ.append(qText, qImgs);

      const tdA = document.createElement("td");
      const aText = document.createElement("div");
      aText.className = "list-cell-text";
      aText.innerHTML = card.aHtml || "";
      const aImgs = document.createElement("div");
      aImgs.className = "list-cell-images";
      appendImages(aImgs, card.aImages);
      tdA.append(aText, aImgs);

      const tdActions = document.createElement("td");
      tdActions.innerHTML = `
        <button class="btn-outline edit-row-btn" data-id="${card.id}" style="padding:4px 8px; font-size:0.78rem;">編集</button>
        <button class="btn-danger del-row-btn" data-id="${card.id}" style="padding:4px 8px; font-size:0.78rem;">削除</button>
      `;

      tr.append(tdStatus, tdNum, tdQ, tdA, tdActions);
      tbody.appendChild(tr);
    });
      document.querySelectorAll("#listFilterBar .tab-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.filter === state.filter);
    });
  }

  function renderAll() {
    renderDashboard();
    renderDeckBar();
    renderProgressAndCounts();
    $("cardView").classList.toggle("hidden", state.isListView);
    $("listView").classList.toggle("hidden", !state.isListView);
    if (state.isListView) renderListView();
    else renderCardView();
  }

  function openEditor(card = null) {
    if (busy) return;
    editorSession++;
    pendingImages = 0;
    $("saveCardBtn").disabled = false;
    state.editingDeck = state.currentDeck;
    state.editingCardId = card ? card.id : null;
    $("modalTitle").textContent = card ? "問題の編集" : "問題を追加";
    $("modalDeckSelect").value = state.currentDeck;
    $("qEditor").innerHTML = card ? (card.qHtml || "") : "";
    $("aEditor").innerHTML = card ? (card.aHtml || "") : "";
    state.editorImages = {
      q: card ? [...(card.qImages || [])] : [],
      a: card ? [...(card.aImages || [])] : []
    };
    renderEditorPreviews();
    $("editorModal").classList.add("open");
  }

  function closeEditor() {
    if (busy) return;
    editorSession++;
    $("editorModal").classList.remove("open");
    state.editingCardId = null;
  }

  function openLightbox(src) {
    if (!src) return;
    $("lightboxImg").src = src;
    $("imageLightbox").classList.add("open");
    $("imageLightbox").setAttribute("aria-hidden", "false");
  }

  function closeLightbox() {
    $("imageLightbox").classList.remove("open");
    $("imageLightbox").setAttribute("aria-hidden", "true");
    $("lightboxImg").src = "";
  }

  function renderEditorPreviews() {
    for (const side of ["q", "a"]) {
      const wrap = $(`${side}ImgPreview`);
      wrap.innerHTML = "";
      state.editorImages[side].forEach((src, i) => {
        const div = document.createElement("div");
        div.className = "img-thumb";
        div.innerHTML = `<img src="${src}" alt=""><button type="button" data-side="${side}" data-idx="${i}">×</button>`;
        wrap.appendChild(div);
      });
    }
  }


  // 第3段階：全分野バックアップと復元
  const RECOVERY_KEY = "beforeRestore";
  function snapshot() {
    return { format: "chem-flashcards-backup", schemaVersion: 1,
      exportedAt: new Date().toISOString(), version: state.version,
      currentDeck: state.currentDeck, decks: state.decks, history: state.history };
  }
  function downloadBackup(data) {
    const blob = new Blob([JSON.stringify(data)], {type: "application/json"});
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `flashcards_backup_${new Date().toISOString().replace(/[:.]/g,"-")}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  function validateBackup(data) {
    if (!data || typeof data !== "object" || !data.decks ||
        (data.format !== undefined && (data.format !== "chem-flashcards-backup" || data.schemaVersion !== 1))) {
      throw new Error("対応していないバックアップ形式です。");
    }
    const decks = {};
    for (const {id} of DECK_META) {
      if (!Array.isArray(data.decks[id])) throw new Error(`${getDeckLabel(id)} のデータがありません。`);
      const seen = new Set();
      decks[id] = data.decks[id].map((c, i) => {
        const fail = () => { throw new Error(`${getDeckLabel(id)} の ${i+1} 問目の形式が不正です。`); };
        if (!c || typeof c !== "object" || !["string","number"].includes(typeof c.id) ||
            !String(c.id) || seen.has(String(c.id)) || typeof c.qHtml !== "string" || typeof c.aHtml !== "string" ||
            typeof c.memorized !== "boolean") fail();
        seen.add(String(c.id));
        // 復元ファイルから実行可能なHTMLを持ち込まない。
        function safeHtml(html) {
          const t = document.createElement("template"); t.innerHTML = html;
          for (const el of t.content.querySelectorAll("*")) {
            if (!/^(B|STRONG|I|EM|U|S|STRIKE|SUB|SUP|SPAN|FONT|DIV|P|BR|UL|OL|LI|TABLE|TBODY|THEAD|TR|TD|TH|HR|IMG|A)$/.test(el.tagName)) fail();
            for (const a of [...el.attributes]) {
              if (/^on/i.test(a.name) || !/^(style|class|color|face|size|align|colspan|rowspan|src|alt|width|height|title)$/.test(a.name)) fail();
              if (a.name === "style" && /url\s*\(|expression\s*\(|@import|\\/i.test(a.value)) fail();
              if (a.name === "src" && !/^data:image\/(png|jpeg|gif|webp|bmp);base64,[a-z0-9+/=\s]+$/i.test(a.value)) fail();
            }
          }
          return html;
        }
        const images = key => {
          if (!Array.isArray(c[key]) || !c[key].every(x => typeof x === "string" && /^data:image\/(png|jpeg|gif|webp|bmp);base64,[a-z0-9+/=\s]+$/i.test(x))) fail();
          return [...c[key]];
        };
        return { ...c, id: String(c.id), qHtml: safeHtml(c.qHtml), aHtml: safeHtml(c.aHtml), qImages: images("qImages"), aImages: images("aImages") };
      });
    }
    return {version: String(data.version || Date.now()), decks, history: cleanHistory(data.history),
      currentDeck: DECK_META.some(d => d.id === data.currentDeck) ? data.currentDeck : "theoretical"};
  }
  async function restoreBackup(data) {
    if (busy || $("editorModal").classList.contains("open")) return;
    const next = validateBackup(data);
    recordDay(next);
    const counts = DECK_META.map(d => `${d.label}: ${next.decks[d.id].length} 問`).join("\n");
    if (!confirm(`全6分野を以下のデータで置き換えます。\n${counts}\n\n現在のデータは復元直前の退避データとして保存します。続けますか？`)) return;
    busy = true;
    try {
      const db = await openDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error || new Error("復元中断")); };
        try {
          const store = tx.objectStore(STORE_NAME);
          store.put(snapshot(), RECOVERY_KEY);
          store.put(next, DB_KEY);
        } catch(e) { tx.abort(); }
      });
      Object.assign(state, next); state.filter = "all";
      rebuildOrder(); renderAll(); alert("全6分野の復元が完了しました。");
    } finally { busy = false; }
  }
  function bindBackupEvents() {
    $("backupAllBtn").addEventListener("click", () => {
      if (busy || $("editorModal").classList.contains("open")) return;
      try { downloadBackup(snapshot()); } catch(e) { alert("バックアップ失敗: " + e.message); }
    });
    $("restoreAllInput").addEventListener("change", async e => {
      const file = e.target.files[0];
      try { if (file) await restoreBackup(JSON.parse(await file.text())); }
      catch(err) { alert("復元できませんでした: " + err.message); }
      finally { e.target.value = ""; }
    });
    $("undoRestoreBtn").addEventListener("click", async () => {
      if (busy) return;
      try { const old = await idbGet(RECOVERY_KEY);
        if (!old) { alert("復元直前の退避データはありません。"); return; }
        await restoreBackup(old);
      } catch(e) { alert("復元できませんでした: " + e.message); }
    });
  }

  // 学習記録：日付は端末の現地時間。解答を表示した異なるカードを数える。
  function dayKey(date = new Date()) {
    return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
  }
  function cleanHistory(raw) {
    const out = {};
    for (const [key, value] of Object.entries(raw || {})) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || !value || !Number.isSafeInteger(value.mastered) || value.mastered < 0) continue;
      out[key] = {mastered:value.mastered, start:Number.isSafeInteger(value.start)&&value.start>=0?value.start:value.mastered, seen:[...new Set(Array.isArray(value.seen)?value.seen.filter(x=>typeof x==="string"):[])]};
    }
    return out;
  }
  function totals(d) {
    const rows = DECK_META.map(({id,label}) => ({label:({inorganic:"無機化学",organic:"有機化学",polymer:"高分子・天然物"})[id]||label,total:d.decks[id].length,known:d.decks[id].filter(c=>c.memorized).length}));
    return {rows,total:rows.reduce((a,r)=>a+r.total,0),known:rows.reduce((a,r)=>a+r.known,0)};
  }
  function recordDay(d) {
    const key=dayKey(), known=totals(d).known;
    if (!d.history[key]) d.history[key]={start:totals(state).known,mastered:known,seen:[]};
    d.history[key].mastered=known;
  }
  function renderDashboard() {
    const root=$("learningDashboard"); if(!root)return;
    const {rows,total,known}=totals(state), pct=total?100*known/total:0;
    const today=state.history[dayKey()], delta=today?known-today.start:0;
    let streak=0, date=new Date();
    if (!today?.seen.length) date.setDate(date.getDate()-1);
    while(state.history[dayKey(date)]?.seen.length){streak++;date.setDate(date.getDate()-1);}
    const days=Array.from({length:7},(_,i)=>{const d=new Date();d.setDate(d.getDate()-6+i);return dayKey(d);});
    const max=Math.max(1,...days.map(k=>state.history[k]?.seen.length||0));
    const bars=days.map(k=>{const v=state.history[k];return `<div class="ld-day"><span>${v?v.seen.length:"–"}</span><div class="ld-track"><i style="height:${100*(v?.seen.length||0)/max}%"></i></div><small>${k.slice(5).replace("-","/")}</small><small>${v?v.mastered+"問":"–"}</small></div>`;}).join("");
    root.innerHTML=`<div class="ld-total"><div class="ld-ring" style="--pct:${pct}%"><strong>${pct.toFixed(1)}%</strong></div><div><strong>${known} / ${total} 問</strong><p>残り ${total-known} 問</p></div></div><div class="ld-stats"><div>今日の暗記純増<strong>${delta>=0?"+":""}${delta}問</strong></div><div>今日の学習数<strong>${today?.seen.length||0}問</strong></div><div>連続学習<strong>${streak}日</strong></div></div><h3>分野別の達成率</h3>${rows.map(r=>{const p=r.total?100*r.known/r.total:0;return `<div class="ld-row"><span>${r.label}</span><span>${r.known}/${r.total}問 (${Math.round(p)}%)</span><div class="ld-bar"><i style="width:${p}%"></i></div></div>`;}).join("")}<h3>直近7日間の学習数</h3><div class="ld-days">${bars}</div><p class="ld-note">棒：解答を表示した異なる問題数 ／ 下段：その日の暗記済み総数。– は記録なし。暗記純増には教材の追加・削除も反映されます。</p>`;
  }

  function revealCard() {
    if (busy || !getActiveCard()) return;
    const el = $("flashcard");
    const opening = !el.classList.contains("flipped");
    el.classList.toggle("flipped");
    if (opening) {
      const key = JSON.stringify([state.currentDeck, getActiveCard().id]);
      if (!(state.history[dayKey()]?.seen || []).includes(key)) {
        void commit(d => { recordDay(d); d.history[dayKey()].seen.push(key); }).then(ok => { if (ok) renderDashboard(); });
      }
    }
  }

  function bindEvents() {
    bindBackupEvents();
    // デッキ切り替え
    $("deckTabs").addEventListener("click", async (e) => {
      const btn = e.target.closest(".deck-tab-btn");
      if (!btn) return;
      if (busy) return;
      if (await commit(d => { d.currentDeck = btn.dataset.deck; })) { rebuildOrder(); renderAll(); }
    });
    
    $("listFilterBar").addEventListener("click", (e) => {
      const btn = e.target.closest(".tab-btn");
      if (!btn) return;
      state.filter = btn.dataset.filter;
      rebuildOrder();
      renderAll();
    });
    
    // フィルター
    $("filterTabs").addEventListener("click", (e) => {
      const btn = e.target.closest(".tab-btn");
      if (!btn) return;
      state.filter = btn.dataset.filter;
      rebuildOrder();
      renderAll();
    });

    // カード裏返し
    $("flashcard").addEventListener("click", () => {
      revealCard();
    });

    // 前後移動
    $("prevBtn").addEventListener("click", () => {
      if (!state.order.length) return;
      state.pointer = (state.pointer - 1 + state.order.length) % state.order.length;
      $("flashcard").classList.remove("flipped");
      renderCardView();
    });

    $("nextBtn").addEventListener("click", () => {
      if (!state.order.length) return;
      state.pointer = (state.pointer + 1) % state.order.length;
      $("flashcard").classList.remove("flipped");
      renderCardView();
    });

    // 暗記切替：保存成功後、暗記済みにした場合は次の問題へ
    $("memorizeBtn").addEventListener("click", async () => {
      const card = getActiveCard();
      if (!card || busy) return;
      const deck = state.currentDeck;
      const marking = !card.memorized;
      const oldOrder = [...state.order];
      const oldPointer = state.pointer;
      if (await commit(d => {
        const c = d.decks[deck].find(c => c.id === card.id);
        c.memorized = marking;
      })) {
        const allowed = new Set(filteredCards().map(c => c.id));
        state.order = state.order.filter(id => allowed.has(id));
        const candidates = oldOrder.slice(oldPointer + 1).concat(oldOrder.slice(0, oldPointer));
        const target = !marking && allowed.has(card.id) ? card.id : candidates.find(id => allowed.has(id));
        state.pointer = Math.max(0, state.order.indexOf(target));
        $("flashcard").classList.remove("flipped");
        renderAll();
      }
    });

    // シャッフル・全解除・一覧切替
    $("shuffleBtn").addEventListener("click", () => {
      rebuildOrder(true);
      renderCardView();
    });

    $("clearMemorizedBtn").addEventListener("click", async () => {
      if (!confirm("現在のデッキの暗記状態をすべて解除しますか？")) return;
      if (!(await commit(d => d.decks[d.currentDeck].forEach(c => { c.memorized = false; })))) return;
      rebuildOrder();
      renderAll();
    });

    $("toggleViewBtn").addEventListener("click", () => {
      state.isListView = !state.isListView;
      $("toggleViewBtn").textContent = state.isListView ? "🃏 カード表示" : "📋 一覧表示";
      renderAll();
    });

    // 追加・編集
    $("addCardBtn").addEventListener("click", () => openEditor(null));
    $("editCurrentBtn").addEventListener("click", () => {
      const card = getActiveCard();
      if (card) openEditor(card);
    });
    $("closeModalBtn").addEventListener("click", closeEditor);

    // リッチテキストツールバー
    document.querySelectorAll("#editorModal .editor-box").forEach((box) => {
      const side = box.dataset.side;
      const editor = box.querySelector(".rich-input");
      const picker = box.querySelector(".color-picker");
      const colorBtn = box.querySelector(".apply-color-btn");

      box.querySelectorAll("button[data-cmd]").forEach((btn) => {
        btn.addEventListener("mousedown", (e) => {
          e.preventDefault();
          editor.focus();
          document.execCommand(btn.dataset.cmd, false, null);
        });
      });

      colorBtn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        editor.focus();
        document.execCommand("foreColor", false, picker.value);
      });

      picker.addEventListener("change", () => {
        editor.focus();
        document.execCommand("foreColor", false, picker.value);
      });

      const fileInput = $(`${side}ImageInput`);
      fileInput.addEventListener("change", async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const session = editorSession;
        pendingImages++;
        $("saveCardBtn").disabled = true;
        try {
          const raw = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(file);
          });
          const compressed = await ExcelImporter.compressDataUrl(raw);
          if (session === editorSession) {
            state.editorImages[side].push(compressed);
            renderEditorPreviews();
          }
        } catch (e) { alert("画像を読み込めませんでした。"); }
        finally {
          if (session === editorSession) {
            pendingImages--;
            $("saveCardBtn").disabled = pendingImages > 0;
          }
        }
        fileInput.value = "";
      });
    });

    $("qImgPreview").addEventListener("click", handleRemoveEditorImg);
    $("aImgPreview").addEventListener("click", handleRemoveEditorImg);

    function handleRemoveEditorImg(e) {
      const btn = e.target.closest("button[data-side]");
      if (!btn) return;
      const side = btn.dataset.side;
      const idx = parseInt(btn.dataset.idx, 10);
      state.editorImages[side].splice(idx, 1);
      renderEditorPreviews();
    }

    // 編集・追加：同じ分野では位置と暗記状態を維持
    $("saveCardBtn").addEventListener("click", async () => {
      if (busy || pendingImages) return;
      const sourceDeck = state.editingDeck;
      const targetDeck = $("modalDeckSelect").value;
      const id = state.editingCardId;
      const fields = { qHtml: $("qEditor").innerHTML.trim(), aHtml: $("aEditor").innerHTML.trim(),
        qImages: [...state.editorImages.q], aImages: [...state.editorImages.a] };
      const btn = $("saveCardBtn");
      btn.disabled = true;
      try {
        const ok = await commit(d => {
          const source = d.decks[sourceDeck], target = d.decks[targetDeck];
          if (id != null) {
            const idx = source.findIndex(c => c.id === id);
            if (idx < 0) throw new Error("編集対象なし");
            const updated = {...source[idx], ...fields};
            if (sourceDeck === targetDeck) source[idx] = updated;
            else {
              if (target.some(c => c.id === id)) updated.id = newId();
              source.splice(idx, 1); target.push(updated);
            }
          } else {
            const n = target.length + 1;
            target.push({id: newId(), qLabel: `問 ${n}`, aLabel: `答 ${n}`, qAlignH: "left", aAlignH: "center", memorized: false, ...fields});
          }
          d.currentDeck = targetDeck;
        });
        if (ok) { state.filter = "all"; rebuildOrder(); closeEditor(); renderAll(); }
      } finally { btn.disabled = false; }
    });

// 一覧の編集・削除・画像拡大を1つに統合
    $("listTableBody").addEventListener("click", async (e) => {
      const editBtn = e.target.closest(".edit-row-btn");
      if (editBtn) {
        const id = editBtn.dataset.id;
        const card = currentDeckCards().find((c) => String(c.id) === String(id));
        if (card) openEditor(card);
        return;
      }
      const delBtn = e.target.closest(".del-row-btn");
      if (delBtn) {
        const id = delBtn.dataset.id;
        if (!confirm("この問題を削除しますか？")) return;
        if (!(await commit(d => { d.decks[d.currentDeck] = d.decks[d.currentDeck].filter(c => c.id !== id); }))) return;
        rebuildOrder();
        renderAll();
        return;
      }
      const img = e.target.closest("img");
      if (img) {
        e.stopPropagation();
        openLightbox(img.currentSrc || img.src);
      }
    });

    // Excel 読み込み・書き出し・JSON出力
    $("excelInput").addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const deck = state.currentDeck;
      if (busy || (state.decks[deck].length && !confirm(`${getDeckLabel(deck)} の既存問題を置き換えますか？`))) { e.target.value = ""; return; }
      try {
        const cards = normalizeCards(await ExcelImporter.parseXlsxFile(file));
        if (!cards.length) throw new Error("問題が見つかりません。");
        if (await commit(d => { d.decks[deck] = cards; })) {
          rebuildOrder(); renderAll(); alert(`${cards.length} 問を読み込み、保存しました。`);
        }
      } catch (err) {
        alert(`Excel読み込みエラー: ${err.message}`);
      } finally {
        e.target.value = "";
      }
    });

    $("exportExcelBtn").addEventListener("click", async () => {
      await ExcelImporter.exportDeckToXlsx(getDeckLabel(state.currentDeck), currentDeckCards());
    });

    $("exportBundleHtmlBtn").addEventListener("click", () => {
      ExcelImporter.exportBundleHtml({
        version: String(Date.now()),
        decks: state.decks
      });
    });

    $("resetSampleBtn").addEventListener("click", async () => {
      const deck = state.currentDeck;
      if (busy || !confirm(`${getDeckLabel(deck)} だけを初期データに戻しますか？`)) return;
      try {
        const res = await fetch("cards.json", {cache: "no-store"});
        if (!res.ok) throw new Error("cards.json がありません。");
        const json = await res.json();
        if (!Array.isArray(json.decks?.[deck])) throw new Error("初期データがありません。");
        if (await commit(d => { d.decks[deck] = normalizeCards(json.decks[deck]); })) { rebuildOrder(); renderAll(); }
      } catch (e) { alert(e.message + " 現在の問題は変更していません。"); }

    });

      const handleImageZoom = (e) => {
      const img = e.target.closest("img");
      if (!img) return;
      e.stopPropagation();
      openLightbox(img.currentSrc || img.src);
    };
    $("frontImages").addEventListener("click", handleImageZoom);
    $("backImages").addEventListener("click", handleImageZoom);


    $("closeLightboxBtn").addEventListener("click", closeLightbox);
    $("imageLightbox").addEventListener("click", (e) => {
      if (e.target === $("imageLightbox")) closeLightbox();
    });

    // キーボード操作
    document.addEventListener("keydown", (e) => {
      if ($("imageLightbox").classList.contains("open")) {
        if (e.key === "Escape") closeLightbox();
        return;
      }
      if ($("editorModal").classList.contains("open")) return;
      if (document.body.classList.contains("quest-active") || state.isListView || busy || e.target.closest?.("button, input, select, textarea, [contenteditable]")) return;
      if (e.code === "Space") {
        e.preventDefault();
        revealCard();
      } else if (e.key === "ArrowLeft") {
        $("prevBtn").click();
      } else if (e.key === "ArrowRight") {
        $("nextBtn").click();
      } else if (e.key.toLowerCase() === "m") {
        $("memorizeBtn").click();
      }
    });
  }

  document.addEventListener("DOMContentLoaded", async () => {
  
    const params = new URLSearchParams(window.location.search);
    if (params.get("admin") !== "1") {
      document.body.classList.add("student-mode");
    }

    try { await loadInitialData(); await commit(() => {}); renderDashboard(); bindEvents();
      window.QuestOpening?.init({getStats:()=>totals(state), selectDeck:async i=>{
        const deck=DECK_META[i]?.id;
        if(!deck || busy)return false;
        if(state.currentDeck!==deck && !(await commit(d=>{d.currentDeck=deck;})))return false;
        state.filter="all"; state.isListView=false; rebuildOrder(); renderAll(); return true;
      }});
    }
    catch (e) { alert("保存データを読み込めません。再読み込みしてください。データは消去していません。"); }
  });
})();