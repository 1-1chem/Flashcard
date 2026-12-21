/**
 * Excel(.xlsx) 読み込み・書き出し・画像圧縮・バンドルHTML出力モジュール
 * JSZip に依存
 */
const ExcelImporter = (() => {
  const MAX_IMG_SIDE = 1000;
  const JPEG_QUALITY = 0.8;

  function escapeXml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }

  function colLettersToIndex(letters) {
    let idx = 0;
    for (let i = 0; i < letters.length; i++) {
      idx = idx * 26 + (letters.charCodeAt(i) - 64);
    }
    return idx - 1;
  }

  function parseCellRef(ref) {
    const m = /^([A-Z]+)(\d+)$/i.exec(ref || "");
    if (!m) return null;
    return { col: colLettersToIndex(m[1].toUpperCase()), row: parseInt(m[2], 10) - 1 };
  }

  function resolveZipPath(baseDir, target) {
    if (!target) return "";
    if (target.startsWith("/")) return target.slice(1);
    const parts = (baseDir ? baseDir.split("/") : []).concat(target.split("/"));
    const stack = [];
    for (const p of parts) {
      if (!p || p === ".") continue;
      if (p === "..") stack.pop();
      else stack.push(p);
    }
    return stack.join("/");
  }

  function mimeFromExt(path) {
    const lower = (path || "").toLowerCase();
    if (lower.endsWith(".png")) return "image/png";
    if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
    if (lower.endsWith(".gif")) return "image/gif";
    if (lower.endsWith(".webp")) return "image/webp";
    if (lower.endsWith(".svg")) return "image/svg+xml";
    return "application/octet-stream";
  }

  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    const chunk = 0x8000;
    let binary = "";
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  async function compressDataUrl(dataUrl) {
    if (!dataUrl || !dataUrl.startsWith("data:image/")) return dataUrl;
    if (dataUrl.startsWith("data:image/svg+xml")) return dataUrl;

    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (width > MAX_IMG_SIDE || height > MAX_IMG_SIDE) {
          if (width >= height) {
            height = Math.round((height * MAX_IMG_SIDE) / width);
            width = MAX_IMG_SIDE;
          } else {
            width = Math.round((width * MAX_IMG_SIDE) / height);
            height = MAX_IMG_SIDE;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);
        const compressed = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
        resolve(compressed.length < dataUrl.length ? compressed : dataUrl);
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  }

  function rPrToHtml(rPr, text) {
    if (!rPr) return escapeXml(text);
    const has = (tag) => !!rPr.getElementsByTagName(tag)[0];
    const isItalic = has("i");
    const isBold = has("b");
    const isUnderline = has("u");
    const isStrike = has("strike");

    let vert = "";
    const va = rPr.getElementsByTagName("vertAlign")[0];
    if (va) vert = va.getAttribute("val") || "";

    let color = "";
    const colorEl = rPr.getElementsByTagName("color")[0];
    if (colorEl) {
      const rgb = colorEl.getAttribute("rgb");
      if (rgb && rgb.length >= 6) {
        const hex = rgb.length === 8 ? rgb.slice(2) : rgb;
        if (hex.toUpperCase() !== "000000") color = `#${hex}`;
      }
    }

    let fontName = "";
    const rFont = rPr.getElementsByTagName("rFont")[0];
    if (rFont) fontName = (rFont.getAttribute("val") || "").toLowerCase();

    let html = escapeXml(text).replace(/\r?\n/g, "<br>");
    if (color) html = `<span style="color:${color}">${html}</span>`;
    if (isStrike) html = `<s>${html}</s>`;
    if (isUnderline) html = `<u>${html}</u>`;
    if (isBold) html = `<b>${html}</b>`;
    if (fontName.includes("century") || fontName.includes("baskerville")) {
      html = `<span class="font-century">${html}</span>`;
    }
    if (isItalic) {
      html = `<i class="chem-italic">${html}</i>`;
    }
    if (vert === "subscript") html = `<sub>${html}</sub>`;
    if (vert === "superscript") html = `<sup>${html}</sup>`;
    return html;
  }

  function siToHtml(si) {
    const tEl = si.getElementsByTagName("t")[0];
    const rEls = Array.from(si.getElementsByTagName("r"));
    if (rEls.length === 0 && tEl) {
      return escapeXml(tEl.textContent || "").replace(/\r?\n/g, "<br>");
    }
    let out = "";
    for (const child of Array.from(si.childNodes)) {
      if (child.nodeName === "t") {
        out += escapeXml(child.textContent || "").replace(/\r?\n/g, "<br>");
      } else if (child.nodeName === "r") {
        const rPr = child.getElementsByTagName("rPr")[0];
        const rt = child.getElementsByTagName("t")[0];
        out += rPrToHtml(rPr, rt ? rt.textContent || "" : "");
      }
    }
    return out;
  }

  async function parseXlsxFile(file) {
    if (typeof JSZip === "undefined") {
      throw new Error("JSZip が読み込まれていません。");
    }
    const zip = await JSZip.loadAsync(file);
    const parser = new DOMParser();

    // 共有文字列
    const sharedStrings = [];
    const ssFile = zip.file("xl/sharedStrings.xml");
    if (ssFile) {
      const ssXml = parser.parseFromString(await ssFile.async("string"), "application/xml");
      const sis = Array.from(ssXml.getElementsByTagName("si"));
      for (const si of sis) {
        sharedStrings.push(siToHtml(si));
      }
    }

    // 最初のワークシートを取得
    const sheetPath = zip.file("xl/worksheets/sheet1.xml") ? "xl/worksheets/sheet1.xml" : null;
    if (!sheetPath) {
      throw new Error("sheet1.xml が見つかりません。");
    }
    const sheetXml = parser.parseFromString(await zip.file(sheetPath).async("string"), "application/xml");

    // シート関連付け（drawing）
    const cellImages = new Map(); // "row:col" -> [dataUrl]
    const sheetRelsFile = zip.file("xl/worksheets/_rels/sheet1.xml.rels");
    if (sheetRelsFile) {
      const relsXml = parser.parseFromString(await sheetRelsFile.async("string"), "application/xml");
      for (const rel of Array.from(relsXml.getElementsByTagName("Relationship"))) {
        const type = rel.getAttribute("Type") || "";
        if (type.endsWith("/drawing")) {
          const drawingPath = resolveZipPath("xl/worksheets", rel.getAttribute("Target") || "");
          const drawingFile = zip.file(drawingPath);
          if (!drawingFile) continue;

          const drawingDir = drawingPath.includes("/") ? drawingPath.slice(0, drawingPath.lastIndexOf("/")) : "";
          const drawingRelsFile = zip.file(`${drawingDir}/_rels/${drawingPath.split("/").pop()}.rels`);
          const targetMap = new Map();
          if (drawingRelsFile) {
            const dRelsXml = parser.parseFromString(await drawingRelsFile.async("string"), "application/xml");
            for (const dRel of Array.from(dRelsXml.getElementsByTagName("Relationship"))) {
              targetMap.set(dRel.getAttribute("Id"), resolveZipPath(drawingDir, dRel.getAttribute("Target") || ""));
            }
          }

          const dXml = parser.parseFromString(await drawingFile.async("string"), "application/xml");
          const anchors = [
            ...Array.from(dXml.getElementsByTagName("xdr:twoCellAnchor")),
            ...Array.from(dXml.getElementsByTagName("xdr:oneCellAnchor")),
            ...Array.from(dXml.getElementsByTagName("twoCellAnchor")),
            ...Array.from(dXml.getElementsByTagName("oneCellAnchor"))
          ];

          for (const anchor of anchors) {
            const fromEl = anchor.getElementsByTagName("xdr:from")[0] || anchor.getElementsByTagName("from")[0];
            const rowEl = fromEl && (fromEl.getElementsByTagName("xdr:row")[0] || fromEl.getElementsByTagName("row")[0]);
            const colEl = fromEl && (fromEl.getElementsByTagName("xdr:col")[0] || fromEl.getElementsByTagName("col")[0]);
            const blip = anchor.getElementsByTagName("a:blip")[0] || anchor.getElementsByTagName("blip")[0];
            if (!rowEl || !colEl || !blip) continue;

            const rId = blip.getAttribute("r:embed") || blip.getAttribute("embed");
            const imgPath = targetMap.get(rId);
            const zipImg = imgPath ? zip.file(imgPath) : null;
            if (!zipImg) continue;

            const buf = await zipImg.async("arraybuffer");
            const rawUrl = `data:${mimeFromExt(imgPath)};base64,${arrayBufferToBase64(buf)}`;
            const compressedUrl = await compressDataUrl(rawUrl);
            const key = `${parseInt(rowEl.textContent, 10)}:${parseInt(colEl.textContent, 10)}`;
            if (!cellImages.has(key)) cellImages.set(key, []);
            cellImages.get(key).push(compressedUrl);
          }
        }
      }
    }

    // セルの読み込み（A:問番号, B:問題, C:答番号, D:解答）
    const rowsMap = new Map();
    for (const c of Array.from(sheetXml.getElementsByTagName("c"))) {
      const ref = parseCellRef(c.getAttribute("r"));
      if (!ref) continue;
      const t = c.getAttribute("t");
      const vEl = c.getElementsByTagName("v")[0];
      const isEl = c.getElementsByTagName("is")[0];

      let html = "";
      if (t === "s" && vEl) {
        html = sharedStrings[parseInt(vEl.textContent, 10)] || "";
      } else if (t === "inlineStr" && isEl) {
        html = siToHtml(isEl);
      } else if (vEl) {
        html = escapeXml(vEl.textContent || "");
      }

      if (!rowsMap.has(ref.row)) rowsMap.set(ref.row, {});
      rowsMap.get(ref.row)[ref.col] = html;
    }

    const rowIndices = Array.from(rowsMap.keys()).sort((a, b) => a - b);
    const cards = [];
    let num = 1;

    for (const r of rowIndices) {
      const row = rowsMap.get(r);
      const qLabel = (row[0] || "").replace(/<[^>]+>/g, "").trim() || `問 ${num}`;
      const qHtml = row[1] || "";
      const aLabel = (row[2] || "").replace(/<[^>]+>/g, "").trim() || `答 ${num}`;
      const aHtml = row[3] || "";
      const qImages = cellImages.get(`${r}:1`) || [];
      const aImages = cellImages.get(`${r}:3`) || [];

      if (!qHtml && !aHtml && qImages.length === 0 && aImages.length === 0) continue;

      cards.push({
        id: Date.now() + num,
        qLabel,
        qHtml,
        qAlignH: "left",
        qImages,
        aLabel,
        aHtml,
        aAlignH: "center",
        aImages,
        memorized: false
      });
      num++;
    }

    return cards;
  }

  function htmlToPlainText(html) {
    const tmp = document.createElement("div");
    tmp.innerHTML = String(html || "").replace(/<br\s*\/?>/gi, "\n");
    return tmp.textContent || "";
  }

  async function exportDeckToXlsx(deckLabel, cards) {
    const zip = new JSZip();
    const rowsXml = cards.map((card, i) => {
      const r = i + 1;
      const qText = escapeXml(htmlToPlainText(card.qHtml));
      const aText = escapeXml(htmlToPlainText(card.aHtml));
      const qLabel = escapeXml(card.qLabel || `問 ${r}`);
      const aLabel = escapeXml(card.aLabel || `答 ${r}`);
      return `
        <row r="${r}">
          <c r="A${r}" t="inlineStr"><is><t>${qLabel}</t></is></c>
          <c r="B${r}" t="inlineStr"><is><t xml:space="preserve">${qText}</t></is></c>
          <c r="C${r}" t="inlineStr"><is><t>${aLabel}</t></is></c>
          <c r="D${r}" t="inlineStr"><is><t xml:space="preserve">${aText}</t></is></c>
        </row>`;
    }).join("");

    zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`);

    zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`);

    zip.file("xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="${escapeXml(deckLabel)}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`);

    zip.file("xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`);

    zip.file("xl/worksheets/sheet1.xml", `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${rowsXml}</sheetData>
</worksheet>`);

    const blob = await zip.generateAsync({ type: "blob" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${deckLabel}_flashcards.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportBundleHtml(dataObj) {
    const jsonText = JSON.stringify(dataObj);
    const blob = new Blob([jsonText], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "cards.json";
    a.click();
    URL.revokeObjectURL(url);
  }

  return {
    compressDataUrl,
    parseXlsxFile,
    exportDeckToXlsx,
    exportBundleHtml
  };
})();