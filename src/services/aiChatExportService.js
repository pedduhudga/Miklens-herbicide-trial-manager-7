import { escapeHtml, sanitizeAiContent } from '../utils/sanitize.js';
import { toastService } from './toastService.js';

export function buildPlainBrief(rawContent = '', userQuestion = '', categoryName = 'Agronomic') {
  const cleaned = String(rawContent || '')
    .replace(/```(?:artifact(?::[a-z_]+)?|formula|suggestions?|followups?)[\s\S]*?```/gi, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/#{1,6}\s*/g, '')
    .replace(/\*\*/g, '*')
    .trim();
  const header = `*Miklens ${categoryName} AI Brief*${userQuestion ? `\n*Query:* ${userQuestion}` : ''}\n`;
  return `${header}\n${cleaned}`.slice(0, 3800);
}

export function shareBriefToWhatsApp(msgContent, userQuestion = '', categoryName = 'Agronomic') {
  const brief = buildPlainBrief(msgContent, userQuestion, categoryName);
  try {
    navigator.clipboard?.writeText(brief);
  } catch {
    // ignore clipboard write errors
  }
  const url = `https://wa.me/?text=${encodeURIComponent(brief)}`;
  window.open(url, '_blank', 'noopener,noreferrer');
}

export function exportAiMessagePdf(msgContent, userQuestion = '', categoryName = 'Agronomic') {
  const printWin = window.open('', '_blank', 'width=900,height=700');
  if (!printWin) {
    toastService.warning('Popup blocked — please allow popups to print.');
    return;
  }
  const htmlBody = sanitizeAiContent(msgContent || '', {
    linkClass: 'font-semibold underline',
    linkStyle: 'color: #047857',
  });
  const safeCatName = escapeHtml(categoryName);
  const safeQuestion = userQuestion ? escapeHtml(userQuestion) : '';
  const safeTimestamp = escapeHtml(new Date().toLocaleString());

  printWin.document.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Miklens ${safeCatName} AI Report</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; padding: 28px; line-height: 1.55; max-width: 820px; margin: 0 auto; }
    .hdr { border-bottom: 2px solid #10b981; padding-bottom: 12px; margin-bottom: 18px; display: flex; justify-content: space-between; align-items: baseline; }
    .hdr h1 { font-size: 18px; margin: 0; color: #064e3b; }
    .meta { font-size: 11px; color: #64748b; }
    .q { background: #f1f5f9; border-left: 4px solid #0f172a; padding: 10px 14px; border-radius: 6px; margin-bottom: 18px; font-size: 13px; }
    table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 12px; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
    th { background: #f8fafc; font-weight: 700; }
    @media print { body { padding: 12px; } }
  </style>
</head>
<body>
  <div class="hdr">
    <h1>Miklens Bio — ${safeCatName} AI Intelligence Brief</h1>
    <span class="meta">${safeTimestamp}</span>
  </div>
  ${safeQuestion ? `<div class="q"><strong>Query:</strong> ${safeQuestion}</div>` : ''}
  <div>${htmlBody}</div>
  <script>window.onload = function() { setTimeout(function() { window.print(); }, 250); };${'</scr' + 'ipt>'}
</body>
</html>`);
  printWin.document.close();
}
