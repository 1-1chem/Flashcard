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
    if (!rPr) return escapeXml(text).replace(/\r?\n/g, "<br>");
    const has = (tag) => { const el = rPr.getElementsByTagName(tag)[0]; return !!el && !["0", "false", "none"].includes(el.getAttribute("val")); };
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
    const first = rowsMap.get(rowIndices[0]) || {};
    const clean = v => String(v || "").replace(/<[^>]+>/g, "").trim();
    const five = clean(first[0]) === "ID" && clean(first[3]) === "問題" && clean(first[4]) === "解答";
    let num = 1;

    for (const r of rowIndices) {
      const row = rowsMap.get(r);
      if (five && r === rowIndices[0]) continue;
      const qLabel = (five ? `問 ${num}` : row[0] || "").replace(/<[^>]+>/g, "").trim() || `問 ${num}`;
      const qHtml = row[five ? 3 : 1] || "";
      const aLabel = (five ? `答 ${num}` : row[2] || "").replace(/<[^>]+>/g, "").trim() || `答 ${num}`;
      const aHtml = row[five ? 4 : 3] || "";
      const qImages = cellImages.get(`${r}:${five ? 3 : 1}`) || [];
      const aImages = cellImages.get(`${r}:${five ? 4 : 3}`) || [];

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

  // HTMLの文字装飾をExcelのリッチテキストに変換する。
  function richRuns(html) {
    const root = document.createElement("div");
    root.innerHTML = String(html || "");
    const runs = [];
    const add = (text, f) => { if (text) runs.push({text, f: {...f}}); };
    function walk(node, inherited) {
      if (node.nodeType === 3) { add(node.nodeValue, inherited); return; }
      if (node.nodeType !== 1) return;
      const tag = node.tagName.toLowerCase(), f = {...inherited}, st = node.style;
      if (["script", "style"].includes(tag)) return;
      if (tag === "br") { add("\n", f); return; }
      if (["b", "strong"].includes(tag)) f.bold = true;
      if (["i", "em"].includes(tag)) f.italic = true;
      if (tag === "u") f.underline = true;
      if (["s", "strike", "del"].includes(tag)) f.strike = true;
      if (tag === "sub" || tag === "sup") f.vert = tag === "sub" ? "subscript" : "superscript";
      if (st.fontWeight) f.bold = st.fontWeight === "bold" || Number(st.fontWeight) >= 600;
      if (st.fontStyle) f.italic = /italic|oblique/.test(st.fontStyle);
      if (st.textDecoration) { f.underline = st.textDecoration.includes("underline"); f.strike = st.textDecoration.includes("line-through"); }
      if (st.verticalAlign === "sub" || st.verticalAlign === "super") f.vert = st.verticalAlign === "sub" ? "subscript" : "superscript";
      const color = st.color || node.getAttribute("color") || "";
      if (color) {
        const ctx = document.createElement("canvas").getContext("2d");
        ctx.fillStyle = "#000000"; ctx.fillStyle = color;
        if (/^#[0-9a-f]{6}$/i.test(ctx.fillStyle)) f.color = ctx.fillStyle.slice(1).toUpperCase();
      }
      if (node.classList.contains("font-century") || /century|baskerville/i.test(st.fontFamily)) f.font = "Century Schoolbook";
      const block = ["div", "p", "li"].includes(tag) && node !== root;
      if (block && runs.length && !runs.at(-1).text.endsWith("\n")) add("\n", f);
      for (const child of node.childNodes) walk(child, f);
      if (block && node.nextSibling && !runs.at(-1)?.text.endsWith("\n")) add("\n", f);
    }
    walk(root, {});
    return runs.map(({text, f}) => `<r><rPr>${f.font ? `<rFont val="${f.font}"/>` : ""}${f.bold ? "<b/>" : ""}${f.italic ? "<i/>" : ""}${f.strike ? "<strike/>" : ""}${f.color ? `<color rgb="FF${f.color}"/>` : ""}${f.underline ? "<u/>" : ""}${f.vert ? `<vertAlign val="${f.vert}"/>` : ""}</rPr><t xml:space="preserve">${escapeXml(text)}</t></r>`).join("");
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  async function exportDeckToXlsx(deckLabel, cards) {
    try {
      if (typeof JSZip === "undefined") throw new Error("JSZip が読み込まれていません。");
      const zip = new JSZip();
      const ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
      const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
      const pkg = "http://schemas.openxmlformats.org/package/2006/relationships";
      const xml = '<?xml version="1.0" encoding="UTF-8"?>';
      const anchors = [], imageRels = [], rows = [];
      const defaults = new Map();
      const plain = (ref, text) => `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
      const rich = (ref, html) => `<c r="${ref}" s="1" t="inlineStr"><is>${richRuns(html) || '<t/>'}</is></c>`;
      for (const [i, card] of cards.entries()) {
        const r = i + 1;
        // Excelの行高はpt、画像の位置と寸法はpxで計算する。
        const MAX_ROW_PX = 540; // 405pt（Excelの上限409pt以内）
        const GAP = 8;
        const textHeight = (html) => {
          const tmp = document.createElement("div");
          tmp.innerHTML = String(html || "");
          tmp.querySelectorAll("br").forEach(el => el.replaceWith("\n"));
          tmp.querySelectorAll("div,p,li").forEach(el => el.append("\n"));
          const ctx = document.createElement("canvas").getContext("2d");
          ctx.font = "bold 17px Arial, sans-serif";
          let lines = 0;
          for (const line of (tmp.textContent || "").split("\n")) {
            let width = 0; lines++;
            for (const ch of line) {
              const w = ctx.measureText(ch).width;
              if (width + w > 390) { lines++; width = 0; }
              width += w;
            }
          }
          return Math.max(30, lines * 26 + 12);
        };
        let height = 45;
        for (const [col, images, html] of [[1, card.qImages, card.qHtml], [3, card.aImages, card.aHtml]]) {
          let offset = textHeight(html);
          const loaded = [];
          for (const src of images || []) {
            const img = await new Promise((resolve, reject) => { const el = new Image(); el.onload = () => resolve(el); el.onerror = () => reject(new Error(`問${r}の画像を読み込めません。`)); el.src = src; });
            const scale = Math.min(1, 360 / img.width, 180 / img.height);
            loaded.push({img, w: img.width * scale, h: img.height * scale});
          }
          const available = MAX_ROW_PX - offset - GAP * loaded.length - 12;
          if (offset > MAX_ROW_PX - 12 || (loaded.length && available < loaded.length)) {
            throw new Error(`問${r}の文章・画像がExcelの行高上限を超えます。カードを分割してください。`);
          }
          const total = loaded.reduce((sum, item) => sum + item.h, 0);
          const fit = total ? Math.min(1, available / total) : 1;
          for (const item of loaded) {
            const img = item.img;
            const w = Math.max(1, Math.floor(item.w * fit));
            const h = Math.max(1, Math.floor(item.h * fit));
            const canvas = document.createElement("canvas"); canvas.width = img.width; canvas.height = img.height;
            canvas.getContext("2d").drawImage(img, 0, 0);
            const data = canvas.toDataURL("image/png").split(",")[1];
            if (!data) throw new Error(`問${r}の画像を変換できません。`);
            const n = anchors.length + 1;
            zip.file(`xl/media/image${n}.png`, data, {base64:true}); defaults.set("png", "image/png");
            imageRels.push(`<Relationship Id="rId${n}" Type="${rel}/image" Target="../media/image${n}.png"/>`);
            anchors.push(`<xdr:oneCellAnchor><xdr:from><xdr:col>${col}</xdr:col><xdr:colOff>38100</xdr:colOff><xdr:row>${i}</xdr:row><xdr:rowOff>${offset*9525}</xdr:rowOff></xdr:from><xdr:ext cx="${w*9525}" cy="${h*9525}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${n}" name="Image ${n}"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId${n}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>`);
            offset += h + GAP;
          }
          height = Math.max(height, Math.ceil((offset + 12) * .75));
        }
        rows.push(`<row r="${r}" ht="${height}" customHeight="1">${plain(`A${r}`,card.qLabel || `問 ${r}`)}${rich(`B${r}`,card.qHtml)}${plain(`C${r}`,card.aLabel || `答 ${r}`)}${rich(`D${r}`,card.aHtml)}</row>`);
      }
      const drawing = anchors.length > 0;
      zip.file("[Content_Types].xml", `${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${[...defaults].map(([e,t])=>`<Default Extension="${e}" ContentType="${t}"/>`).join("")}<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${drawing?'<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>':""}</Types>`);
      zip.file("_rels/.rels", `${xml}<Relationships xmlns="${pkg}"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
      const name = String(deckLabel || "Flashcards").replace(/[\\/?*:[\]]/g,"_").slice(0,31) || "Flashcards";
      zip.file("xl/workbook.xml", `${xml}<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets><sheet name="${escapeXml(name)}" sheetId="1" r:id="rId1"/></sheets></workbook>`);
      zip.file("xl/_rels/workbook.xml.rels", `${xml}<Relationships xmlns="${pkg}"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${rel}/styles" Target="styles.xml"/></Relationships>`);
      zip.file("xl/styles.xml", `${xml}<styleSheet xmlns="${ns}"><fonts count="1"><font><sz val="12"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
      zip.file("xl/worksheets/sheet1.xml", `${xml}<worksheet xmlns="${ns}" xmlns:r="${rel}"><cols><col min="1" max="1" width="10" customWidth="1"/><col min="2" max="2" width="65" customWidth="1"/><col min="3" max="3" width="10" customWidth="1"/><col min="4" max="4" width="65" customWidth="1"/></cols><sheetData>${rows.join("")}</sheetData>${drawing?'<drawing r:id="rId1"/>':""}</worksheet>`);
      if (drawing) {
        zip.file("xl/worksheets/_rels/sheet1.xml.rels", `${xml}<Relationships xmlns="${pkg}"><Relationship Id="rId1" Type="${rel}/drawing" Target="../drawings/drawing1.xml"/></Relationships>`);
        zip.file("xl/drawings/drawing1.xml", `${xml}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${rel}">${anchors.join("")}</xdr:wsDr>`);
        zip.file("xl/drawings/_rels/drawing1.xml.rels", `${xml}<Relationships xmlns="${pkg}">${imageRels.join("")}</Relationships>`);
      }
      downloadBlob(await zip.generateAsync({type:"blob", compression:"DEFLATE", mimeType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}), `${deckLabel}_flashcards.xlsx`);
    } catch (err) { console.error(err); alert(`Excel出力エラー: ${err.message}`); }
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