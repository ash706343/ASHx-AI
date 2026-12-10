import { jsPDF } from "jspdf";
import html2canvas from "html2canvas";

/**
 * Detects whether text contains non-Latin scripts (Devanagari/Hindi, Arabic, CJK, Cyrillic, etc.)
 * that standard jsPDF Helvetica/Courier fonts cannot encode directly.
 */
function hasNonLatinScript(text) {
  if (!text) return false;
  return /[\u0400-\u04FF\u0600-\u06FF\u0900-\u097F\u0980-\u0D7F\u0E00-\u0E7F\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/.test(text);
}

/**
 * Sanitizes text to remove non-ASCII mojibake / foreign characters
 * and translates special unicode symbols (smart quotes, dashes, arrows, math, currencies)
 * into standard clean ASCII characters that render flawlessly in PDF standard fonts.
 */
export function sanitizeForPdf(text) {
  if (!text) return "";

  return text
    // Replace non-breaking / zero-width spaces
    .replace(/[\u00A0\u2007\u202F]/g, " ")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    // Replace smart quotes and apostrophes
    .replace(/[\u201C\u201D\u201E\u00AB\u00BB]/g, '"')
    .replace(/[\u2018\u2019\u201A\u2039\u203A]/g, "'")
    // Replace em/en dashes
    .replace(/[\u2014\u2013\u2015]/g, " -- ")
    // Replace ellipsis
    .replace(/\u2026/g, "...")
    // Replace bullets & checkmarks
    .replace(/[\u2022\u25E6\u2023\u2043]/g, "- ")
    .replace(/[\u2713\u2714\u2611]/g, "[v]")
    .replace(/[\u2717\u2718\u274C]/g, "[x]")
    .replace(/[\u2605\u2606]/g, "*")
    // Replace arrows & common math/currency symbols
    .replace(/\u2192/g, "->")
    .replace(/\u2190/g, "<-")
    .replace(/\u2194/g, "<->")
    .replace(/\u21D2/g, "=>")
    .replace(/\u00D7/g, "x")
    .replace(/\u00F7/g, "/")
    .replace(/\u00B1/g, "+/-")
    .replace(/\u2264/g, "<=")
    .replace(/\u2265/g, ">=")
    .replace(/\u2260/g, "!=")
    .replace(/\u2248/g, "~=")
    .replace(/\u00B0/g, " deg")
    .replace(/\u20B9/g, "Rs.")
    .replace(/\u20AC/g, "EUR ")
    .replace(/\u00A3/g, "GBP ")
    .replace(/\u00A5/g, "JPY ")
    // Remove all emojis / pictographs safely via Unicode property
    .replace(/\p{Extended_Pictographic}/gu, "")
    // Remove surrogate pairs
    .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, "")
    // Decompose accented characters into base letters (e.g. a, e)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    // Remove any remaining unsupported characters outside basic printable ASCII
    .replace(/[^\x20-\x7E\n\r\t]/g, "");
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Fallback Unicode-safe PDF renderer using browser font rendering + html2canvas
 * for conversations containing Hindi, Arabic, CJK, Cyrillic, or other non-Latin scripts.
 */
async function exportUnicodeChatToPdf(chat, safeFilename) {
  const container = document.createElement("div");
  container.style.position = "fixed";
  container.style.left = "-10000px";
  container.style.top = "0";
  container.style.width = "760px";
  container.style.padding = "32px";
  container.style.background = "#ffffff";
  container.style.color = "#0f172a";
  container.style.fontFamily = "'Inter', 'Segoe UI', system-ui, sans-serif";
  container.style.lineHeight = "1.6";

  const exportDate = new Date().toLocaleDateString(undefined, {
    year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"
  });

  const msgsHtml = (chat.messages || []).map((msg) => {
    const isUser = msg.role === "user";
    const badgeBg = isUser ? "#eff6ff" : "#f5f3ff";
    const badgeBorder = isUser ? "#bfdbfe" : "#ddd6fe";
    const badgeColor = isUser ? "#1d4ed8" : "#6d28d9";
    const label = isUser ? "You" : "TaskPilot AI";
    const formatted = escapeHtml(msg.text || "").replace(/\n/g, "<br/>");
    return `
      <div style="margin-bottom:18px;">
        <div style="background:${badgeBg};border:1px solid ${badgeBorder};color:${badgeColor};font-weight:700;padding:6px 12px;border-radius:8px;font-size:13px;margin-bottom:8px;">
          ${label}
        </div>
        <div style="font-size:13px;color:#1e293b;white-space:pre-wrap;word-break:break-word;">${formatted}</div>
      </div>
    `;
  }).join("");

  container.innerHTML = `
    <div style="background:#1e293b;color:#fff;padding:12px 18px;border-radius:8px;display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;">
      <strong style="font-size:14px;">TaskPilot AI | Conversation Export</strong>
      <span style="font-size:12px;opacity:0.85;">${escapeHtml(exportDate)}</span>
    </div>
    <h1 style="font-size:22px;margin:0 0 12px 0;color:#0f172a;">${escapeHtml(chat.title || "TaskPilot Conversation")}</h1>
    <hr style="border:none;border-top:1px solid #e2e8f0;margin:0 0 18px 0;"/>
    ${msgsHtml}
  `;

  document.body.appendChild(container);
  try {
    const canvas = await html2canvas(container, { scale: 2, useCORS: true, backgroundColor: "#ffffff" });
    const imgData = canvas.toDataURL("image/png");
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    const pageWidth = 210;
    const pageHeight = 297;
    const imgWidth = pageWidth;
    const imgHeight = (canvas.height * imgWidth) / canvas.width;
    let heightLeft = imgHeight;
    let position = 0;

    doc.addImage(imgData, "PNG", 0, position, imgWidth, imgHeight);
    heightLeft -= pageHeight;
    while (heightLeft > 0) {
      position = heightLeft - imgHeight;
      doc.addPage();
      doc.addImage(imgData, "PNG", 0, position, imgWidth, imgHeight);
      heightLeft -= pageHeight;
    }
    doc.save(`${safeFilename || "TaskPilot_Chat"}.pdf`);
  } finally {
    document.body.removeChild(container);
  }
}

/**
 * Professional PDF Exporter for TaskPilot Chat Conversations.
 * Uses crisp vector PDF layout for Latin/English/code chats and automatic Unicode
 * canvas rendering when non-Latin scripts are present, preventing any mojibake.
 */
export async function exportChatToPdf(chat) {
  if (!chat) return;

  const safeFilename = (chat.title || "Chat_Export")
    .replace(/[^a-zA-Z0-9_\-\s]/g, "")
    .trim()
    .replace(/\s+/g, "_");

  const combinedRaw = [chat.title || "", ...(chat.messages || []).map(m => m.text || "")].join("\n");
  if (hasNonLatinScript(combinedRaw)) {
    await exportUnicodeChatToPdf(chat, safeFilename);
    return;
  }

  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4"
  });

  const pageWidth = 210;
  const pageHeight = 297;
  const marginX = 18;
  const contentWidth = pageWidth - (marginX * 2); // 174mm
  const bottomMargin = 20;

  let y = 25;

  const checkPageBreak = (neededHeight) => {
    if (y + neededHeight > pageHeight - bottomMargin) {
      doc.addPage();
      y = 22;
      return true;
    }
    return false;
  };

  // 1. DOCUMENT HEADER & BRANDING
  doc.setFillColor(30, 41, 59); // Slate-800
  doc.rect(0, 0, pageWidth, 15, "F");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(255, 255, 255);
  doc.text("TaskPilot AI  |  Conversation Export", marginX, 10);

  const exportDate = new Date().toLocaleDateString(undefined, {
    year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"
  });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(exportDate, pageWidth - marginX, 10, { align: "right" });

  // 2. CHAT TITLE
  y = 28;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.setTextColor(15, 23, 42);
  const cleanTitle = sanitizeForPdf(chat.title || "TaskPilot Conversation");
  doc.text(cleanTitle, marginX, y);
  y += 6;

  // Subtle separator line
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.4);
  doc.line(marginX, y, marginX + contentWidth, y);
  y += 10;

  // 3. RENDER EACH MESSAGE
  const messages = chat.messages || [];

  messages.forEach((msg, msgIndex) => {
    const isUser = msg.role === "user";
    const senderName = isUser ? "You" : "TaskPilot AI";
    const cleanText = sanitizeForPdf(msg.text || "");

    checkPageBreak(18);

    // Sender Label Badge
    if (isUser) {
      doc.setFillColor(239, 246, 255); // Light Blue
      doc.setDrawColor(191, 219, 254);
    } else {
      doc.setFillColor(245, 243, 255); // Light Indigo/Purple
      doc.setDrawColor(221, 214, 254);
    }
    doc.setLineWidth(0.3);
    doc.roundedRect(marginX, y - 4, contentWidth, 7.5, 1.5, 1.5, "FD");

    // Sender Icon & Name
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    if (isUser) {
      doc.setTextColor(29, 78, 216); // Blue-700
    } else {
      doc.setTextColor(109, 40, 217); // Purple-700
    }
    doc.text(isUser ? "[USER] " + senderName : "[AI] " + senderName, marginX + 3, y + 1);
    y += 9;

    // Split message into sections: Code Blocks, Tables, and Normal Text
    const segments = parseMessageSegments(cleanText);

    segments.forEach(seg => {
      if (seg.type === "code") {
        renderCodeBlock(doc, seg.code, seg.lang, marginX, contentWidth, checkPageBreak, (newY) => { y = newY; }, y);
      } else if (seg.type === "table") {
        renderTableBlock(doc, seg.rows, marginX, contentWidth, checkPageBreak, (newY) => { y = newY; }, y);
      } else {
        renderTextParagraphs(doc, seg.text, marginX, contentWidth, checkPageBreak, (newY) => { y = newY; }, y);
      }
    });

    y += 8; // Spacing between messages
  });

  // 4. ADD PAGE NUMBERS TO ALL PAGES
  const totalPages = doc.internal.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(148, 163, 184); // Slate-400
    doc.text(`Page ${i} of ${totalPages}`, pageWidth / 2, pageHeight - 8, { align: "center" });
    doc.text("TaskPilot AI Assistant", marginX, pageHeight - 8);
    doc.text("Confidential & Personal", pageWidth - marginX, pageHeight - 8, { align: "right" });
  }

  doc.save(`${safeFilename || "TaskPilot_Chat"}.pdf`);
}

/**
 * Parses markdown message into segments of code blocks, tables, and standard prose.
 */
function parseMessageSegments(fullText) {
  const segments = [];
  const lines = fullText.split(/\r?\n/);
  let inCode = false;
  let codeLang = "";
  let codeBuffer = [];
  let inTable = false;
  let tableBuffer = [];
  let textBuffer = [];

  const flushText = () => {
    if (textBuffer.length > 0) {
      segments.push({ type: "text", text: textBuffer.join("\n") });
      textBuffer = [];
    }
  };

  const flushTable = () => {
    if (tableBuffer.length > 0) {
      segments.push({ type: "table", rows: tableBuffer });
      tableBuffer = [];
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // 1. Code Block Fence
    if (line.trim().startsWith("```")) {
      if (!inCode) {
        flushText();
        flushTable();
        inCode = true;
        codeLang = line.trim().replace(/^```/, "").trim();
        codeBuffer = [];
      } else {
        inCode = false;
        segments.push({ type: "code", code: codeBuffer.join("\n"), lang: codeLang });
        codeBuffer = [];
        codeLang = "";
      }
      continue;
    }

    if (inCode) {
      codeBuffer.push(line);
      continue;
    }

    // 2. Markdown Table Row (lines with pipes)
    const isTableRow = line.trim().startsWith("|") && line.trim().endsWith("|");
    if (isTableRow) {
      flushText();
      inTable = true;
      // Skip markdown alignment row e.g. |---|---|
      if (!line.includes("---")) {
        const cells = line
          .split("|")
          .slice(1, -1)
          .map(c => c.trim().replace(/\*\*/g, ""));
        if (cells.length > 0) {
          tableBuffer.push(cells);
        }
      }
      continue;
    } else if (inTable) {
      flushTable();
      inTable = false;
    }

    // 3. Regular Prose / Markdown Text
    textBuffer.push(line);
  }

  if (inCode && codeBuffer.length > 0) {
    segments.push({ type: "code", code: codeBuffer.join("\n"), lang: codeLang });
  }
  flushTable();
  flushText();

  return segments;
}

/**
 * Renders a monospaced code block with a shaded background container and perfect column alignment.
 */
function renderCodeBlock(doc, codeContent, lang, marginX, contentWidth, checkPageBreak, updateY, startY) {
  let y = startY;
  const rawLines = codeContent.split("\n");
  const lineHeight = 4.2;
  const boxPadding = 4;
  const headerHeight = lang ? 5.5 : 2;

  doc.setFont("courier", "normal");
  doc.setFontSize(8.5);

  // Wrap long code lines to prevent overflow
  const codeLines = [];
  rawLines.forEach(l => {
    // Replace tabs with 4 spaces for strict alignment
    const cleanLine = l.replace(/\t/g, "    ");
    const wrapped = doc.splitTextToSize(cleanLine, contentWidth - (boxPadding * 2));
    if (wrapped.length === 0) codeLines.push("");
    else wrapped.forEach(w => codeLines.push(w));
  });

  const totalHeight = headerHeight + (codeLines.length * lineHeight) + (boxPadding * 2);

  checkPageBreak(Math.min(totalHeight, 35));

  // Background Box
  doc.setFillColor(248, 250, 252); // Slate-50
  doc.setDrawColor(203, 213, 225); // Slate-300
  doc.setLineWidth(0.3);
  doc.roundedRect(marginX, y, contentWidth, totalHeight, 2, 2, "FD");

  // Left Accent Bar (Blue-Indigo)
  doc.setFillColor(99, 102, 241);
  doc.rect(marginX, y, 1.8, totalHeight, "F");

  // Code Language Badge
  if (lang) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(lang.toUpperCase(), marginX + contentWidth - 4, y + 4.5, { align: "right" });
  }

  // Render Code Lines in Monospaced Courier
  doc.setFont("courier", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(30, 41, 59); // Slate-800

  let textY = y + headerHeight + boxPadding + 1;
  codeLines.forEach(line => {
    if (textY > 280) {
      doc.addPage();
      textY = 22;
    }
    doc.text(line, marginX + boxPadding + 2, textY);
    textY += lineHeight;
  });

  y += totalHeight + 4;
  updateY(y);
}

/**
 * Renders structured markdown tables with shaded header, cell borders, and clean wrapping.
 */
function renderTableBlock(doc, rows, marginX, contentWidth, checkPageBreak, updateY, startY) {
  if (!rows || rows.length === 0) return;
  let y = startY;

  const colCount = Math.max(...rows.map(r => r.length));
  if (colCount === 0) return;

  // Calculate balanced column widths (first col narrower, second col wider for descriptions)
  const colWidths = [];
  if (colCount === 2) {
    colWidths.push(contentWidth * 0.35);
    colWidths.push(contentWidth * 0.65);
  } else {
    const equalWidth = contentWidth / colCount;
    for (let c = 0; c < colCount; c++) colWidths.push(equalWidth);
  }

  rows.forEach((row, rowIndex) => {
    const isHeader = rowIndex === 0;
    checkPageBreak(12);

    // Compute row height based on cell text wrapping
    doc.setFont("helvetica", isHeader ? "bold" : "normal");
    doc.setFontSize(9);

    const cellLines = row.map((cellText, cIdx) => {
      const w = colWidths[cIdx] - 4;
      return doc.splitTextToSize(cellText || "", w);
    });

    const maxLines = Math.max(...cellLines.map(cl => cl.length), 1);
    const rowHeight = (maxLines * 4.5) + 4;

    // Header Background vs Normal Row
    if (isHeader) {
      doc.setFillColor(226, 232, 240); // Slate-200
      doc.rect(marginX, y, contentWidth, rowHeight, "F");
      doc.setTextColor(15, 23, 42);
    } else {
      if (rowIndex % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(marginX, y, contentWidth, rowHeight, "F");
      }
      doc.setTextColor(51, 65, 85);
    }

    // Grid Borders
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.2);
    doc.rect(marginX, y, contentWidth, rowHeight, "S");

    // Draw Columns & Text
    let currentX = marginX;
    for (let c = 0; c < colCount; c++) {
      const w = colWidths[c];
      const lines = cellLines[c] || [];

      let cellY = y + 4;
      lines.forEach(l => {
        doc.text(l, currentX + 2, cellY);
        cellY += 4.5;
      });

      currentX += w;
      if (c < colCount - 1) {
        doc.line(currentX, y, currentX, y + rowHeight);
      }
    }

    y += rowHeight;
  });

  y += 5;
  updateY(y);
}

/**
 * Renders standard prose, headings, bullet lists, and horizontal rules cleanly.
 */
function renderTextParagraphs(doc, textContent, marginX, contentWidth, checkPageBreak, updateY, startY) {
  let y = startY;
  const lines = textContent.split(/\r?\n/);

  lines.forEach(rawLine => {
    const trimmed = rawLine.trim();

    // 1. Empty lines
    if (!trimmed) {
      y += 2.5;
      return;
    }

    // 2. Horizontal Rules (---)
    if (/^[-*_]{3,}$/.test(trimmed)) {
      checkPageBreak(5);
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.3);
      doc.line(marginX, y, marginX + contentWidth, y);
      y += 4;
      return;
    }

    // 3. Headings (##, ###, etc.)
    if (trimmed.startsWith("#")) {
      const headingLevel = (trimmed.match(/^#+/) || ["#"])[0].length;
      const headingText = trimmed.replace(/^#+\s*/, "").replace(/\*\*/g, "");

      checkPageBreak(9);
      doc.setFont("helvetica", "bold");
      if (headingLevel === 1) {
        doc.setFontSize(13);
        doc.setTextColor(15, 23, 42);
      } else if (headingLevel === 2) {
        doc.setFontSize(11.5);
        doc.setTextColor(30, 41, 59);
      } else {
        doc.setFontSize(10.5);
        doc.setTextColor(51, 65, 85);
      }

      const wrapped = doc.splitTextToSize(headingText, contentWidth);
      wrapped.forEach(w => {
        checkPageBreak(6);
        doc.text(w, marginX, y);
        y += 5.5;
      });
      y += 2;
      return;
    }

    // 4. Bullet & Numbered Lists
    const isBullet = /^[-*]\s+/.test(trimmed);
    const isNumber = /^\d+\.\s+/.test(trimmed);

    let cleanLine = trimmed;
    let bulletPrefix = "";
    let indentX = marginX;

    if (isBullet) {
      bulletPrefix = "- ";
      cleanLine = trimmed.replace(/^[-*]\s+/, "");
      indentX = marginX + 4;
    } else if (isNumber) {
      const numMatch = trimmed.match(/^(\d+\.)\s+/);
      bulletPrefix = numMatch ? numMatch[1] + " " : "1. ";
      cleanLine = trimmed.replace(/^\d+\.\s+/, "");
      indentX = marginX + 6;
    }

    // Clean inline markdown **bold** and `code`
    cleanLine = cleanLine
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/`([^`]+)`/g, "$1");

    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(51, 65, 85); // Slate-700

    const wrapped = doc.splitTextToSize(cleanLine, contentWidth - (indentX - marginX));

    checkPageBreak(wrapped.length * 4.5);

    if (bulletPrefix) {
      doc.setFont("helvetica", "bold");
      doc.text(bulletPrefix, marginX, y);
      doc.setFont("helvetica", "normal");
    }

    wrapped.forEach((lineText, idx) => {
      checkPageBreak(4.5);
      doc.text(lineText, idx === 0 ? indentX : indentX, y);
      y += 4.5;
    });

    y += 1; // Line spacing
  });

  updateY(y);
}
