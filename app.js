import { PasswordResponses } from 'pdfjs-dist';
import { convertPdf } from './convert.js';

const byId = id => document.getElementById(id);
const input = byId('pdf-file');
const dropzone = byId('dropzone');
const fileRow = byId('file-row');
const changeButton = byId('change-file');
const convertButton = byId('convert');
const progress = byId('progress');
const status = byId('status');
const download = byId('download');
const modeChoices = document.querySelector('.mode-choices');
const modeNote = byId('mode-note');
const clearButton = byId('clear-file');
const stopButton = byId('stop');
let job;
const passwordDialog = byId('password-dialog');
const passwordInput = byId('pdf-password');
let selectedFile = null;
let busy = false;
let outputUrl = null;

function report(message, tone = '') {
  message = window.__asmReceiveStatus ? window.__asmReceiveStatus(message) : message;
  if (status.textContent !== message) status.textContent = message;
  status.dataset.tone = tone;
}

function resetDownload() {
  if (outputUrl) URL.revokeObjectURL(outputUrl);
  outputUrl = null;
  download.hidden = true;
  download.removeAttribute('href');
  download.removeAttribute('download');
}

function friendlySize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function clearFile() {
  passwordInput.value = '';
  resetDownload();
  selectedFile = null;
  input.value = '';
  byId('filename').textContent = '';
  byId('file-size').textContent = '';
  fileRow.hidden = true;
  dropzone.hidden = false;
  convertButton.disabled = true;
  report('');
}

function cancelConversion() {
  if (passwordDialog.open) passwordDialog.close('cancel');
  job?.abort();
}

clearButton.addEventListener('click', () => { clearFile(); dropzone.focus(); });
stopButton.addEventListener('click', cancelConversion);

function pickFiles(files) {
  if (busy || !files.length) return;
  files = Array.from(files);
  clearFile();
  if (files.length !== 1) {
    report('每次请选择一个 PDF 文件。', 'error');
    return;
  }
  const [file] = files;
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    report('请选择 PDF 文件。', 'error');
    return;
  }
  if (!file.size) {
    report('这个文件是空的，请选择另一个 PDF。', 'error');
    return;
  }
  selectedFile = file;
  byId('filename').textContent = file.name;
  byId('file-size').textContent = friendlySize(file.size);
  dropzone.hidden = true;
  fileRow.hidden = false;
  convertButton.disabled = false;
  convertButton.focus();
}

function setBusy(value) {
  busy = value;
  stopButton.hidden = !value;
  clearButton.disabled = value;
  changeButton.disabled = value;
  convertButton.disabled = value || !selectedFile;
  modeChoices.disabled = value;
  progress.hidden = !value;
  if (value) progress.removeAttribute('value');
  convertButton.textContent = value ? '正在转换…' : '转换并下载 Word';
  window.__asmRefreshUi?.();
}

function showProgress(page, total, phase, fraction) {
  progress.max = total + 1;
  progress.value = page > total ? total : page - 1 + (fraction ?? 0);
  if (phase === 'loading-ocr') {
    report(`正在准备文字识别，接下来处理第 ${page} 页…`);
  } else if (phase === 'retry-ocr') {
    report(`第 ${page} 页 OCR 正在重新启动并重试…`);
  } else if (phase === 'ocr') {
    const percent = Math.floor(fraction * 10) * 10;
    report(`正在识别第 ${page} 页，共 ${total} 页（${percent}%）…`);
  } else {
    report(page <= total ? `正在处理第 ${page} 页，共 ${total} 页…` : '正在生成 Word 文档…');
  }
}

function askPassword(reason) {
  return new Promise(resolve => {
    passwordInput.value = '';
    passwordDialog.returnValue = 'cancel';
    byId('password-label').textContent = reason === PasswordResponses.INCORRECT_PASSWORD ?
      '密码不正确，请重新输入' : '请输入 PDF 的打开密码';
    window.__asmUpdatePasswordLabel?.();
    passwordDialog.addEventListener('close', () => {
      const password = passwordDialog.returnValue === 'confirm' ? passwordInput.value : null;
      passwordInput.value = '';
      resolve(password);
    }, { once: true });
    passwordDialog.showModal();
    passwordInput.focus();
  });
}

function pageNumbers(pages) {
  if (!pages.length) return '';
  const ranges = [];
  for (const page of pages) {
    const last = ranges.at(-1);
    if (last && last.end === page - 1) last.end = page;
    else ranges.push({ start: page, end: page });
  }
  const shown = ranges.slice(0, 8).map(({ start, end }) => start === end ? `${start}` : `${start}–${end}`).join('、');
  return `第 ${shown}${ranges.length > 8 ? ' 等' : ''} 页`;
}

function errorMessage(error) {
  if (error.message?.startsWith('OCR_PAGE_ERROR:')) {
    const [, page, code] = error.message.split(':');
    if (code === 'OCR-START') {
      return `第 ${page} 页 OCR 引擎未能启动（OCR-START）。请用最新版 Chrome、Edge 或 Firefox 直接打开下载的 HTML。`;
    }
    if (code === 'OCR-TIMEOUT') {
      return `第 ${page} 页 OCR 引擎处理超时（OCR-TIMEOUT）。如需先导出版面，可选择「保留页面外观」。`;
    }
    return `第 ${page} 页 OCR 引擎处理失败，已自动重试（OCR-READ）。如需先导出版面，可选择「保留页面外观」。`;
  }
  if (error.message?.includes('PASSWORD_CANCELLED')) return '已取消转换。';
  if (error.name === 'InvalidPDFException' || error.name === 'FormatError') return '无法读取这个 PDF。文件可能已损坏，请确认它能正常打开。';
  if (error.name === 'PasswordException') return '此 PDF 需要打开密码，请重试。';
  if (error.name === 'RangeError' || error.message?.includes('memory')) return '浏览器内存不足。可以将 PDF 分成较小的文件后再试。';
  if (error.message?.includes('worker') || error.message?.includes('Worker')) return '无法启动转换引擎。请使用新版 Chrome、Edge 或 Firefox 打开此工具。';
  return '转换中断。可以重试，或选择「保留页面外观」。';
}

input.addEventListener('change', () => pickFiles(input.files));
function openFilePicker() {
  input.value = '';
  input.click();
}
dropzone.addEventListener('click', openFilePicker);
changeButton.addEventListener('click', openFilePicker);

for (const target of [dropzone, fileRow]) {
  target.addEventListener('dragover', event => {
    event.preventDefault();
    event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
    if (!busy) target.classList.add('dragging');
  });
  target.addEventListener('dragleave', event => {
    if (!target.contains(event.relatedTarget)) target.classList.remove('dragging');
  });
  target.addEventListener('drop', event => {
    event.preventDefault();
    target.classList.remove('dragging');
    pickFiles(event.dataTransfer.files);
  });
}
for (const name of ['dragover', 'drop']) {
  window.addEventListener(name, event => {
    if (event.dataTransfer.types.includes('Files')) event.preventDefault();
  });
}

modeChoices.addEventListener('change', () => {
  resetDownload();
  report('');
  window.__asmRefreshUi?.();
});
byId('password-form').addEventListener('submit', event => {
  event.preventDefault();
  passwordDialog.close('confirm');
});
byId('cancel-password').addEventListener('click', () => passwordDialog.close('cancel'));

convertButton.addEventListener('click', async () => {
  if (!selectedFile || busy) return;
  const file = selectedFile;
  const mode = document.querySelector('input[name="mode"]:checked').value;
  const useOcr = mode !== 'appearance';
  job = new AbortController();
  const { signal } = job;
  resetDownload();
  setBusy(true);
  report('正在读取 PDF…');
  try {
    const { blob, nativePages, guardedPages, scanPages, recognizedPages, reviewPages, guarded, unlocked, pageCount } =
      await convertPdf(file, mode, showProgress, askPassword, useOcr, signal);
    signal.throwIfAborted();
    outputUrl = URL.createObjectURL(blob);
    download.href = outputUrl;
    download.download = `converted-${mode}.docx`;
    download.hidden = false;
    download.click();
    const native = nativePages.length ? pageNumbers(nativePages) + '采用原生图文。' : '';
    const recognized = recognizedPages.length ? `${pageNumbers(recognizedPages)}已识别为可编辑文字。` : '';
    const retained = scanPages.length ? `${pageNumbers(scanPages)}${useOcr ? '未识别出可靠文字' :
      '未检测到可编辑文字'}，已保留为图片。` : '';
    const review = reviewPages.length ? `${pageNumbers(reviewPages)}有标黄字段，请对照原件核对。` : '';
    const protection = (guarded ? pageNumbers(guardedPages) + '存在遮盖或可疑文字层，已仅按画面处理。' : '') +
      (unlocked ? '输出未加密。' : '');
    report(`已生成 Word，处理了 PDF 的 ${pageCount} 页。${native}${recognized}${retained}${review}${protection}`,
      (scanPages.length && useOcr) || reviewPages.length || guarded || unlocked ? 'warning' : 'success');
  } catch (error) {
    if (signal.aborted) {
      report('已取消转换。');
      return;
    }
    report(errorMessage(error), error.message?.includes('PASSWORD_CANCELLED') ? '' : 'error');
  } finally {
    job = null;
    setBusy(false);
  }
});

// Avoid restoring a previously chosen text extraction mode across navigations.
function resetSession() {
  modeChoices.querySelector('[value="editable"]').checked = true;
  clearFile();
  window.__asmRefreshUi?.();
}
window.addEventListener('pageshow', resetSession);
window.addEventListener('pagehide', () => {
  cancelConversion();
  resetSession();
});
