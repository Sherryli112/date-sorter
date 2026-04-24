pdfjsLib.GlobalWorkerOptions.workerSrc =
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

const dropZone = document.getElementById('drop-zone');
const fileInput = document.getElementById('file-input');
const browseBtn = document.getElementById('browse-btn');
const errorMsg = document.getElementById('error-msg');
const loading = document.getElementById('loading');
const resultSection = document.getElementById('result-section');
const previewContent = document.getElementById('preview-content');
const exportBtn = document.getElementById('export-btn');

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

// --- 事件綁定 ---

browseBtn.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  if (fileInput.files[0]) handleFile(fileInput.files[0]);
});

dropZone.addEventListener('dragover', e => {
  e.preventDefault();
  dropZone.classList.add('drag-over');
});
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
dropZone.addEventListener('drop', e => {
  e.preventDefault();
  dropZone.classList.remove('drag-over');
  if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
});

exportBtn.addEventListener('click', exportToPDF);

// --- 主流程 ---

async function handleFile(file) {
  showError('');
  resultSection.classList.add('hidden');

  if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
    showError('請上傳 PDF 格式的檔案（副檔名需為 .pdf）。');
    return;
  }

  loading.classList.remove('hidden');
  try {
    const lines = await extractTextFromPDF(file);
    const groups = parseAndMergeGroups(lines);

    if (groups.length === 0) {
      showError('未能在 PDF 中找到日期資料，請確認檔案格式是否正確。');
      return;
    }

    const hasEntries = groups.some(g => g.entries.length > 0);
    if (!hasEntries) {
      showError('找到日期標題，但未讀取到含有編號（如 2301-XXXXXXX）的項目，請確認 PDF 內容格式。');
      return;
    }

    const sorted = sortGroups(groups);
    renderPreview(sorted);
    resultSection.classList.remove('hidden');
  } catch (err) {
    showError('讀取 PDF 時發生錯誤：' + err.message);
  } finally {
    loading.classList.add('hidden');
  }
}

// --- PDF 文字提取 ---

async function extractTextFromPDF(file) {
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const allLines = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();

    // 依 Y 座標分組（容差 ±3px 為同一行）
    const lineMap = new Map();
    for (const item of textContent.items) {
      if (!item.str.trim()) continue;
      const rawY = item.transform[5];
      const bucketY = Math.round(rawY / 4) * 4;
      if (!lineMap.has(bucketY)) lineMap.set(bucketY, []);
      lineMap.get(bucketY).push(item);
    }

    // PDF Y 軸由下到上，descending = 文件由上到下
    const sortedYs = [...lineMap.keys()].sort((a, b) => b - a);
    for (const y of sortedYs) {
      const items = lineMap.get(y).sort((a, b) => a.transform[4] - b.transform[4]);
      const lineText = items.map(i => i.str).join(' ').replace(/\s+/g, ' ').trim();
      if (lineText) allLines.push(lineText);
    }
  }

  return allLines;
}

// --- 解析與合併日期群組 ---

const DATE_HEADER_RE = /(\d{4})年(\d{1,2})月(\d{1,2})日/;
const ENTRY_CODE_RE = /2301-(\d{6})(\d+)/;
const PAGE_FOOTER_RE = /雙鷹企業有限公司|^\d{1,3}$/;

function parseAndMergeGroups(lines) {
  const rawGroups = [];
  let currentGroup = null;

  for (const line of lines) {
    if (PAGE_FOOTER_RE.test(line)) continue;

    const dateMatch = line.match(DATE_HEADER_RE);
    if (dateMatch) {
      const dateKey = `${dateMatch[1]}${dateMatch[2].padStart(2, '0')}${dateMatch[3].padStart(2, '0')}`;

      if (currentGroup) rawGroups.push(currentGroup);
      currentGroup = {
        header: `${dateMatch[1]}年${dateMatch[2]}月${dateMatch[3]}日`,
        dateKey,
        entries: []
      };
      continue;
    }

    if (currentGroup && ENTRY_CODE_RE.test(line)) {
      const match = line.match(ENTRY_CODE_RE);
      currentGroup.entries.push({
        text: line,
        yyyymm: match[1],
        seq: parseInt(match[2], 10)
      });
    }
  }

  if (currentGroup) rawGroups.push(currentGroup);

  // 合併相同日期（處理「繼續」跨頁情況）
  const merged = [];
  const seen = new Map();
  for (const group of rawGroups) {
    if (seen.has(group.dateKey)) {
      seen.get(group.dateKey).entries.push(...group.entries);
    } else {
      seen.set(group.dateKey, group);
      merged.push(group);
    }
  }

  return merged;
}

// --- 排序邏輯 ---
// 同一天內：YYYYMM 越新越前；相同則 seq 越大越前

function sortGroups(groups) {
  return groups.map(group => ({
    ...group,
    entries: [...group.entries].sort((a, b) => {
      if (b.yyyymm !== a.yyyymm) return b.yyyymm.localeCompare(a.yyyymm);
      return b.seq - a.seq;
    })
  }));
}

// --- 渲染預覽 ---

function getWeekday(dateKey) {
  const y = parseInt(dateKey.slice(0, 4));
  const m = parseInt(dateKey.slice(4, 6)) - 1;
  const d = parseInt(dateKey.slice(6, 8));
  return `星期${WEEKDAYS[new Date(y, m, d).getDay()]}`;
}

function renderPreview(groups) {
  previewContent.innerHTML = '';

  for (const group of groups) {
    const section = document.createElement('div');
    section.className = 'date-group';

    const header = document.createElement('div');
    header.className = 'date-header';
    header.innerHTML = `
      <span class="date-title">${group.header}</span>
      <span class="weekday">${getWeekday(group.dateKey)}</span>
    `;
    section.appendChild(header);

    if (group.entries.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'entry';
      empty.style.color = '#aaa';
      empty.textContent = '（無可辨識的項目）';
      section.appendChild(empty);
    } else {
      for (const entry of group.entries) {
        const row = document.createElement('div');
        row.className = 'entry';
        row.textContent = entry.text;
        section.appendChild(row);
      }
    }

    previewContent.appendChild(section);
  }
}

// --- 匯出 PDF ---

function exportToPDF() {
  const opt = {
    margin: [12, 12, 12, 12],
    filename: '合約保養排序結果.pdf',
    image: { type: 'jpeg', quality: 0.98 },
    html2canvas: { scale: 2, useCORS: true, logging: false },
    jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
  };

  exportBtn.textContent = '匯出中...';
  exportBtn.disabled = true;

  html2pdf()
    .set(opt)
    .from(previewContent)
    .save()
    .finally(() => {
      exportBtn.textContent = '⬇ 匯出 PDF';
      exportBtn.disabled = false;
    });
}

// --- 工具 ---

function showError(msg) {
  if (msg) {
    errorMsg.textContent = msg;
    errorMsg.classList.remove('hidden');
  } else {
    errorMsg.classList.add('hidden');
  }
}
