(() => {
  const STORAGE_KEY = "chem_flashcards_v1";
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
    });
  }

  async function idbSet(key, val) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(val, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function idbClear() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(DB_KEY);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }
  function getDeckLabel(deckId) {
    return (DECK_META.find((d) => d.id === deckId) || {}).label || deckId;
  }

  async function saveState() {
    try {
      await idbSet(DB_KEY, {
        version: state.version,
        decks: state.decks,
        currentDeck: state.currentDeck
      });
      return true;
    } catch (e) {
      console.error("IndexedDB 保存に失敗しました:", e);
      alert("データの保存に失敗しました。端末の空き容量を確認してください。");
      return false;
    }
  }

  async function loadInitialData() {
    try {
      const saved = await idbGet(DB_KEY);
      if (saved && saved.decks) {
        for (const d of DECK_META) {
          state.decks[d.id] = Array.isArray(saved.decks[d.id]) ? saved.decks[d.id] : [];
        }
        if (saved.currentDeck && state.decks[saved.currentDeck]) {
          state.currentDeck = saved.currentDeck;
        }
        state.version = saved.version || state.version;
        rebuildOrder();
        renderAll();
        return;
      }
    } catch (e) {
      console.warn("IndexedDB からの読み込みに失敗:", e);
    }

    try {
      const res = await fetch("cards.json", { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        if (json && json.decks) {
          for (const d of DECK_META) {
            state.decks[d.id] = Array.isArray(json.decks[d.id]) ? json.decks[d.id] : [];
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
    renderDeckBar();
    renderProgressAndCounts();
    $("cardView").classList.toggle("hidden", state.isListView);
    $("listView").classList.toggle("hidden", !state.isListView);
    if (state.isListView) renderListView();
    else renderCardView();
  }

  function openEditor(card = null) {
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

  function bindEvents() {
    // デッキ切り替え
    $("deckTabs").addEventListener("click", (e) => {
      const btn = e.target.closest(".deck-tab-btn");
      if (!btn) return;
      state.currentDeck = btn.dataset.deck;
      rebuildOrder();
      saveState();
      renderAll();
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
      $("flashcard").classList.toggle("flipped");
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

    // 暗記切替
    $("memorizeBtn").addEventListener("click", () => {
      const card = getActiveCard();
      if (!card) return;
      card.memorized = !card.memorized;
      saveState();
      renderProgressAndCounts();
      renderCardView();
    });

    // シャッフル・全解除・一覧切替
    $("shuffleBtn").addEventListener("click", () => {
      rebuildOrder(true);
      renderCardView();
    });

    $("clearMemorizedBtn").addEventListener("click", () => {
      if (!confirm("現在のデッキの暗記状態をすべて解除しますか？")) return;
      currentDeckCards().forEach((c) => { c.memorized = false; });
      saveState();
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
        const reader = new FileReader();
        reader.onload = async () => {
          const compressed = await ExcelImporter.compressDataUrl(reader.result);
          state.editorImages[side].push(compressed);
          renderEditorPreviews();
        };
        reader.readAsDataURL(file);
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

    $("saveCardBtn").addEventListener("click", () => {
      const targetDeck = $("modalDeckSelect").value;
      const qHtml = $("qEditor").innerHTML.trim();
      const aHtml = $("aEditor").innerHTML.trim();
      const qImages = [...state.editorImages.q];
      const aImages = [...state.editorImages.a];

      if (state.editingCardId != null) {
        // 元のデッキから削除して移動先へ
        let existing = null;
        for (const d of DECK_META) {
          const arr = state.decks[d.id];
          const idx = arr.findIndex((c) => c.id === state.editingCardId);
          if (idx !== -1) {
            existing = arr.splice(idx, 1)[0];
            break;
          }
        }
        const updated = {
          id: state.editingCardId,
          qLabel: existing ? existing.qLabel : "問",
          qHtml,
          qAlignH: existing ? existing.qAlignH : "left",
          qImages,
          aLabel: existing ? existing.aLabel : "答",
          aHtml,
          aAlignH: existing ? existing.aAlignH : "center",
          aImages,
          memorized: existing ? existing.memorized : false
        };
        state.decks[targetDeck].push(updated);
      } else {
        const nextNum = state.decks[targetDeck].length + 1;
        state.decks[targetDeck].push({
          id: Date.now(),
          qLabel: `問 ${nextNum}`,
          qHtml,
          qAlignH: "left",
          qImages,
          aLabel: `答 ${nextNum}`,
          aHtml,
          aAlignH: "center",
          aImages,
          memorized: false
        });
      }

      saveState();
      rebuildOrder();
      closeEditor();
      renderAll();
    });

    // 一覧からの編集・削除
    $("listTableBody").addEventListener("click", (e) => {
      const editBtn = e.target.closest(".edit-row-btn");
      if (editBtn) {
        const id = Number(editBtn.dataset.id);
        const card = currentDeckCards().find((c) => c.id === id);
        if (card) openEditor(card);
        return;
      }
      const delBtn = e.target.closest(".del-row-btn");
      if (delBtn) {
        const id = Number(delBtn.dataset.id);
        if (!confirm("この問題を削除しますか？")) return;
        state.decks[state.currentDeck] = currentDeckCards().filter((c) => c.id !== id);
        saveState();
        rebuildOrder();
        renderAll();
      }
    });

    // Excel 読み込み・書き出し・JSON出力
    $("excelInput").addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const cards = await ExcelImporter.parseXlsxFile(file);
        state.decks[state.currentDeck] = cards;
        const saved = await saveState();
        rebuildOrder();
        renderAll();
        alert(
          saved
            ? `${cards.length} 問を読み込み、保存しました。`
            : `${cards.length} 問を読み込みましたが、容量上限のため自動保存できませんでした。`
        );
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
      if (!confirm("localStorage の保存をクリアして cards.json から再読み込みしますか？")) return;
      await idbClear();
      await loadInitialData();
    });

      const handleImageZoom = (e) => {
      const img = e.target.closest("img");
      if (!img) return;
      e.stopPropagation();
      openLightbox(img.currentSrc || img.src);
    };
    $("frontImages").addEventListener("click", handleImageZoom);
    $("backImages").addEventListener("click", handleImageZoom);
    $("listTableBody").addEventListener("click", (e) => {
      if (e.target.closest("button")) return;
      const img = e.target.closest("img");
      if (!img) return;
      e.stopPropagation();
      openLightbox(img.currentSrc || img.src);
    });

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
      if (state.isListView) return;
      if (e.code === "Space") {
        e.preventDefault();
        $("flashcard").classList.toggle("flipped");
      } else if (e.key === "ArrowLeft") {
        $("prevBtn").click();
      } else if (e.key === "ArrowRight") {
        $("nextBtn").click();
      } else if (e.key.toLowerCase() === "m") {
        $("memorizeBtn").click();
      }
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
  
    const params = new URLSearchParams(window.location.search);
    if (params.get("admin") !== "1") {
      document.body.classList.add("student-mode");
    }

    bindEvents();
    loadInitialData();
  });
})();