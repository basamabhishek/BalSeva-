import QRCode from 'qrcode';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import type { TokenReceiptData } from '../types.ts';
import { formatISTDate } from './dateAge.ts';

export function buildColonyQrUrl(qrToken: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/?qr=${encodeURIComponent(qrToken)}`;
}

export async function generateQrDataUrl(text: string, size = 360): Promise<string> {
  return QRCode.toDataURL(text, {
    width: size,
    margin: 2,
    errorCorrectionLevel: 'H',
    color: {
      dark: '#064E3B',
      light: '#FFFFFF',
    },
  });
}

export async function downloadQrPng(qrToken: string, colonyCode: string): Promise<void> {
  const url = buildColonyQrUrl(qrToken);
  const dataUrl = await generateQrDataUrl(url, 720);
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = `BalSeva-QR-${colonyCode}.png`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export async function downloadQrPosterPdf(opts: {
  qrToken: string;
  colonyName: string;
  colonyCode: string;
  vaccinationCentre: string;
  label: string;
}): Promise<void> {
  const url = buildColonyQrUrl(opts.qrToken);
  const qrImg = await generateQrDataUrl(url, 600);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  // Top green banner
  doc.setFillColor(6, 95, 70);
  doc.rect(0, 0, 210, 38, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.text('BalSeva – Digital Child Welfare Services', 105, 17, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(12);
  doc.text('ASHA Smart Vaccination Queue – Instant Daily Token Registration', 105, 27, { align: 'center' });

  // Colony block
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.text(opts.colonyName, 105, 56, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(12);
  doc.setTextColor(71, 85, 105);
  doc.text(opts.vaccinationCentre, 105, 65, { align: 'center' });
  doc.text(`Colony Code: ${opts.colonyCode}  |  ${opts.label}`, 105, 73, { align: 'center' });

  // QR Frame
  doc.setDrawColor(6, 95, 70);
  doc.setLineWidth(1);
  doc.roundedRect(52, 82, 106, 106, 6, 6);
  doc.addImage(qrImg, 'PNG', 57, 87, 96, 96);

  // Instructions
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('How Parents Register (1–2 Minutes)', 105, 204, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.setTextColor(51, 65, 85);
  const steps = [
    '1. Open your mobile camera or QR scanner and scan the QR code above.',
    '2. Enter Father Name, Mother Name, Mobile Number, and Children Details (1–5 children).',
    '3. Review details, accept consent, and receive your Daily Queue Token (001–100) instantly.',
    '4. Show your Token Number to the ASHA worker when called.',
  ];
  let y = 216;
  for (const step of steps) {
    doc.text(step, 24, y);
    y += 9;
  }

  // Footer
  doc.setDrawColor(226, 232, 240);
  doc.line(20, 265, 190, 265);
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text(`Direct URL: ${url}`, 105, 273, { align: 'center' });
  doc.text('Tokens reset automatically to 001 every vaccination day (IST).', 105, 280, { align: 'center' });

  doc.save(`BalSeva-QR-Poster-${opts.colonyCode}.pdf`);
}

export const APP_LOGO_PATH = '/assets/aistudio/balcare_fa3e2bcf.png';

function sanitizeFileSegment(raw: string): string {
  return raw
    .trim()
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

/**
 * Generates a clean filename based on the registered baby name or baby names.
 * e.g. "Aarav_Kumar_Token_001.png" or "Aarav_Kumar_Ananya_Kumar_Token_002.png"
 */
export function buildBabyTokenImageFilename(
  receipt: TokenReceiptData,
  extension: 'png' | 'pdf' = 'png',
): string {
  const babyNames = receipt.children
    .map((c) => sanitizeFileSegment(c.fullName))
    .filter(Boolean)
    .join('_');

  const safeNames = (babyNames || 'BalSeva_Child').slice(0, 80).replace(/_+$/g, '');
  return `${safeNames}_Token_${receipt.tokenDisplay}.${extension}`;
}

function loadImageElement(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Renders the daily vaccination token receipt to a crisp high-resolution PNG
 * and triggers download named after the baby's name or babies' names.
 */
export async function downloadTokenReceiptImage(receipt: TokenReceiptData): Promise<string> {
  const filename = buildBabyTokenImageFilename(receipt, 'png');
  const qrPayload = JSON.stringify({
    ref: receipt.referenceCode,
    token: receipt.tokenDisplay,
    date: receipt.sessionDate,
    colony: receipt.colonyName,
  });

  const [logoImg, qrImg] = await Promise.all([
    loadImageElement(APP_LOGO_PATH),
    generateQrDataUrl(qrPayload, 280).then((url) => loadImageElement(url)),
  ]);

  const width = 1080;
  const childRowHeight = 76;
  const childrenBlockHeight = 64 + receipt.children.length * childRowHeight;
  const height = 740 + childrenBlockHeight;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas not supported');

  // Outer canvas background
  ctx.fillStyle = '#F6F9F7';
  ctx.fillRect(0, 0, width, height);

  // Main white card
  const pad = 44;
  const cardW = width - pad * 2;
  const cardH = height - pad * 2;
  drawRoundedRect(ctx, pad, pad, cardW, cardH, 28);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#CBD5E1';
  ctx.stroke();

  // Clip header banner to top corners of card
  ctx.save();
  drawRoundedRect(ctx, pad, pad, cardW, 170, 28);
  ctx.clip();
  ctx.fillStyle = '#064E3B';
  ctx.fillRect(pad, pad, cardW, 170);
  ctx.fillRect(pad, pad + 130, cardW, 40);
  ctx.restore();

  // Logo circle + Brand Header
  if (logoImg) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(pad + 68, pad + 85, 42, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.clip();
    ctx.drawImage(logoImg, pad + 30, pad + 47, 76, 76);
    ctx.restore();
  }

  ctx.fillStyle = '#A7F3D0';
  ctx.font = '600 20px "Public Sans", sans-serif';
  ctx.fillText('BalSeva – Digital Child Welfare Services', pad + 128, pad + 66);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 30px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(receipt.vaccinationCentre.slice(0, 44), pad + 128, pad + 106);

  ctx.fillStyle = '#D1FAE5';
  ctx.font = '500 20px "Public Sans", sans-serif';
  ctx.fillText(`Date (IST): ${formatISTDate(receipt.sessionDate)}  ·  ${receipt.colonyName}`, pad + 128, pad + 140);

  // Token Hero Band
  const heroY = pad + 196;
  drawRoundedRect(ctx, pad + 36, heroY, cardW - 72, 210, 20);
  ctx.fillStyle = '#ECFDF5';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#A7F3D0';
  ctx.stroke();

  ctx.fillStyle = '#065F46';
  ctx.font = '700 22px "Public Sans", sans-serif';
  ctx.fillText(
    receipt.isWaitlist ? 'WAITING LIST TOKEN' : 'DAILY VACCINATION QUEUE TOKEN',
    pad + 68,
    heroY + 46,
  );

  ctx.fillStyle = '#064E3B';
  ctx.font = '700 104px "JetBrains Mono", monospace';
  ctx.fillText(receipt.tokenDisplay, pad + 68, heroY + 150);

  ctx.fillStyle = '#334155';
  ctx.font = '600 20px "Public Sans", sans-serif';
  ctx.fillText(
    `Children Registered: ${receipt.childrenCount}   ·   Families Ahead: ${receipt.waitingAhead}`,
    pad + 68,
    heroY + 188,
  );

  if (qrImg) {
    drawRoundedRect(ctx, pad + cardW - 236, heroY + 16, 176, 176, 14);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.drawImage(qrImg, pad + cardW - 228, heroY + 24, 160, 160);
  }

  // Parent & Reference Details Grid
  const metaY = heroY + 242;
  ctx.fillStyle = '#64748B';
  ctx.font = '600 18px "Public Sans", sans-serif';
  ctx.fillText("Father's Name", pad + 40, metaY);
  ctx.fillText("Mother's Name", pad + 500, metaY);

  ctx.fillStyle = '#0F172A';
  ctx.font = '700 25px "Public Sans", sans-serif';
  ctx.fillText(receipt.fatherName, pad + 40, metaY + 34);
  ctx.fillText(receipt.motherName, pad + 500, metaY + 34);

  ctx.fillStyle = '#64748B';
  ctx.font = '600 18px "Public Sans", sans-serif';
  ctx.fillText('Mobile (Protected)', pad + 40, metaY + 86);
  ctx.fillText('Reference Number', pad + 500, metaY + 86);

  ctx.fillStyle = '#0F172A';
  ctx.font = '600 22px "JetBrains Mono", monospace';
  ctx.fillText(receipt.mobileMasked, pad + 40, metaY + 118);
  ctx.fillText(receipt.referenceCode, pad + 500, metaY + 118);

  // Children List Box
  const listY = metaY + 152;
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 22px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(`Registered Baby / Children (${receipt.childrenCount})`, pad + 40, listY);

  drawRoundedRect(ctx, pad + 36, listY + 18, cardW - 72, receipt.children.length * childRowHeight, 16);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#E2E8F0';
  ctx.stroke();

  receipt.children.forEach((child, idx) => {
    const rowY = listY + 18 + idx * childRowHeight;
    if (idx > 0) {
      ctx.beginPath();
      ctx.moveTo(pad + 36, rowY);
      ctx.lineTo(pad + cardW - 36, rowY);
      ctx.strokeStyle = '#E2E8F0';
      ctx.stroke();
    }
    ctx.fillStyle = '#0F172A';
    ctx.font = '700 24px "Public Sans", sans-serif';
    ctx.fillText(`${idx + 1}. ${child.fullName}`, pad + 60, rowY + 34);

    ctx.fillStyle = '#64748B';
    ctx.font = '500 18px "Public Sans", sans-serif';
    ctx.fillText(`${child.gender}  ·  DOB: ${formatISTDate(child.dateOfBirth)}`, pad + 60, rowY + 60);

    ctx.fillStyle = '#065F46';
    ctx.font = '700 22px "Public Sans", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(child.ageLabel, pad + cardW - 60, rowY + 46);
    ctx.textAlign = 'left';
  });

  // Footer Privacy & Queue Note
  const footerY = listY + 46 + receipt.children.length * childRowHeight;
  ctx.fillStyle = '#64748B';
  ctx.font = '500 17px "Public Sans", sans-serif';
  ctx.fillText(
    'Show this token image to the ASHA worker when your token number is called.',
    pad + 40,
    footerY,
  );
  ctx.fillText(
    'Queue token tracks daily registration order only; vaccination administration is recorded separately.',
    pad + 40,
    footerY + 28,
  );

  const dataUrl = canvas.toDataURL('image/png');
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  return filename;
}

export async function downloadTokenReceiptPdf(receipt: TokenReceiptData): Promise<void> {
  const qrPayload = JSON.stringify({
    ref: receipt.referenceCode,
    token: receipt.tokenDisplay,
    date: receipt.sessionDate,
    colony: receipt.colonyName,
  });
  const qrImg = await generateQrDataUrl(qrPayload, 300);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a5' });

  // Header
  doc.setFillColor(6, 95, 70);
  doc.rect(0, 0, 148, 28, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('BalSeva – ASHA Vaccination Token', 74, 12, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(receipt.vaccinationCentre, 74, 20, { align: 'center' });

  // Large Token Box
  doc.setFillColor(236, 253, 245);
  doc.setDrawColor(16, 185, 129);
  doc.roundedRect(14, 34, 120, 32, 4, 4, 'FD');
  doc.setTextColor(6, 95, 70);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(receipt.isWaitlist ? 'WAITING LIST TOKEN' : 'DAILY QUEUE TOKEN', 74, 42, { align: 'center' });
  doc.setFontSize(30);
  doc.text(receipt.tokenDisplay, 74, 58, { align: 'center' });

  // Metadata + QR
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'bold');
  doc.text('Colony:', 14, 76);
  doc.setFont('helvetica', 'normal');
  doc.text(receipt.colonyName, 44, 76);

  doc.setFont('helvetica', 'bold');
  doc.text('Date (IST):', 14, 83);
  doc.setFont('helvetica', 'normal');
  doc.text(formatISTDate(receipt.sessionDate), 44, 83);

  doc.setFont('helvetica', 'bold');
  doc.text('Parents:', 14, 90);
  doc.setFont('helvetica', 'normal');
  doc.text(`${receipt.fatherName} & ${receipt.motherName}`, 44, 90);

  doc.setFont('helvetica', 'bold');
  doc.text('Mobile:', 14, 97);
  doc.setFont('helvetica', 'normal');
  doc.text(receipt.mobileMasked, 44, 97);

  doc.setFont('helvetica', 'bold');
  doc.text('Reference:', 14, 104);
  doc.setFont('helvetica', 'normal');
  doc.text(receipt.referenceCode, 44, 104);

  doc.addImage(qrImg, 'PNG', 105, 70, 30, 30);

  // Children table
  autoTable(doc, {
    startY: 112,
    margin: { left: 14, right: 14 },
    head: [['#', 'Child Full Name', 'Gender', 'Age']],
    body: receipt.children.map((c, idx) => [String(idx + 1), c.fullName, c.gender, c.ageLabel]),
    theme: 'grid',
    headStyles: { fillColor: [6, 95, 70], fontSize: 8.5 },
    bodyStyles: { fontSize: 8.5 },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 155;
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    'Note: Queue token confirms daily registration order only. Actual vaccination is recorded separately by clinical staff.',
    14,
    Math.min(finalY + 10, 196),
    { maxWidth: 120 },
  );

  doc.save(buildBabyTokenImageFilename(receipt, 'pdf'));
}

export function exportReportToExcel(report: {
  type: 'daily' | 'colony' | 'monthly';
  date: string;
  month: string;
  totals: {
    totalFamilies: number;
    totalChildren: number;
    completedFamilies: number;
    absentFamilies: number;
    pendingFamilies: number;
    waitlistedFamilies: number;
  };
  colonySummary: Array<{
    colonyCode: string;
    colonyName: string;
    vaccinationCentre: string;
    totalFamilies: number;
    totalChildren: number;
    completedFamilies: number;
    waitingFamilies: number;
    absentFamilies: number;
    waitlistedFamilies: number;
  }>;
  dailyRows: Array<{
    sessionDate: string;
    colonyName: string;
    tokenDisplay: string;
    referenceCode: string;
    fatherName: string;
    motherName: string;
    mobile: string;
    childrenCount: number;
    childrenSummary: string;
    queueStatus: string;
    registeredAt: string;
  }>;
  monthlyBreakdown: Array<{
    date: string;
    families: number;
    children: number;
    completed: number;
    absent: number;
    waiting: number;
  }>;
}): void {
  const wb = XLSX.utils.book_new();

  const summarySheet = XLSX.utils.json_to_sheet([
    { Metric: 'Report Type', Value: report.type.toUpperCase() },
    { Metric: 'Period (IST)', Value: report.type === 'monthly' ? report.month : report.date },
    { Metric: 'Total Registered Families', Value: report.totals.totalFamilies },
    { Metric: 'Total Registered Children', Value: report.totals.totalChildren },
    { Metric: 'Queue Completed Families', Value: report.totals.completedFamilies },
    { Metric: 'Pending / Waiting Families', Value: report.totals.pendingFamilies },
    { Metric: 'Absent Families', Value: report.totals.absentFamilies },
    { Metric: 'Waitlisted Families', Value: report.totals.waitlistedFamilies },
  ]);
  XLSX.utils.book_append_sheet(wb, summarySheet, 'Summary');

  const colonySheet = XLSX.utils.json_to_sheet(
    report.colonySummary.map((c) => ({
      'Colony Code': c.colonyCode,
      'Colony Name': c.colonyName,
      'Vaccination Centre': c.vaccinationCentre,
      Families: c.totalFamilies,
      Children: c.totalChildren,
      'Queue Completed': c.completedFamilies,
      Waiting: c.waitingFamilies,
      Absent: c.absentFamilies,
      Waitlisted: c.waitlistedFamilies,
    })),
  );
  XLSX.utils.book_append_sheet(wb, colonySheet, 'Colony Report');

  const rowsSheet = XLSX.utils.json_to_sheet(
    report.dailyRows.map((r) => ({
      'Date (IST)': r.sessionDate,
      Colony: r.colonyName,
      Token: r.tokenDisplay,
      Reference: r.referenceCode,
      "Father's Name": r.fatherName,
      "Mother's Name": r.motherName,
      Mobile: r.mobile,
      'Children Count': r.childrenCount,
      'Children Details': r.childrenSummary,
      'Queue Status': r.queueStatus,
    })),
  );
  XLSX.utils.book_append_sheet(wb, rowsSheet, 'Registrations');

  if (report.monthlyBreakdown.length > 0) {
    const monthlySheet = XLSX.utils.json_to_sheet(report.monthlyBreakdown);
    XLSX.utils.book_append_sheet(wb, monthlySheet, 'Daily Breakdown');
  }

  const periodTag = report.type === 'monthly' ? report.month : report.date;
  XLSX.writeFile(wb, `BalSeva-${report.type}-report-${periodTag}.xlsx`);
}

export function exportReportToPdf(report: {
  type: 'daily' | 'colony' | 'monthly';
  date: string;
  month: string;
  totals: {
    totalFamilies: number;
    totalChildren: number;
    completedFamilies: number;
    absentFamilies: number;
    pendingFamilies: number;
    waitlistedFamilies: number;
  };
  colonySummary: Array<{
    colonyCode: string;
    colonyName: string;
    totalFamilies: number;
    totalChildren: number;
    completedFamilies: number;
    waitingFamilies: number;
    absentFamilies: number;
  }>;
  dailyRows: Array<{
    sessionDate: string;
    colonyName: string;
    tokenDisplay: string;
    fatherName: string;
    motherName: string;
    mobile: string;
    childrenCount: number;
    childrenSummary: string;
    queueStatus: string;
  }>;
}): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const periodLabel = report.type === 'monthly' ? `Month: ${report.month}` : `Date (IST): ${report.date}`;

  doc.setFillColor(6, 95, 70);
  doc.rect(0, 0, 297, 22, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(`BalSeva – ${report.type.toUpperCase()} Vaccination Queue Report`, 14, 11);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`${periodLabel}  |  Families: ${report.totals.totalFamilies}  |  Children: ${report.totals.totalChildren}  |  Queue Completed: ${report.totals.completedFamilies}  |  Absent: ${report.totals.absentFamilies}`, 14, 17.5);

  if (report.type === 'colony') {
    autoTable(doc, {
      startY: 28,
      head: [['Code', 'Colony Name', 'Families', 'Children', 'Queue Completed', 'Waiting', 'Absent']],
      body: report.colonySummary.map((c) => [
        c.colonyCode,
        c.colonyName,
        String(c.totalFamilies),
        String(c.totalChildren),
        String(c.completedFamilies),
        String(c.waitingFamilies),
        String(c.absentFamilies),
      ]),
      headStyles: { fillColor: [6, 95, 70] },
      styles: { fontSize: 9 },
    });
  } else {
    autoTable(doc, {
      startY: 28,
      head: [['Date', 'Colony', 'Token', 'Parents', 'Mobile', 'Kids', 'Children Details', 'Queue Status']],
      body: report.dailyRows.map((r) => [
        r.sessionDate,
        r.colonyName,
        r.tokenDisplay,
        `${r.fatherName} / ${r.motherName}`,
        r.mobile,
        String(r.childrenCount),
        r.childrenSummary,
        r.queueStatus,
      ]),
      headStyles: { fillColor: [6, 95, 70] },
      styles: { fontSize: 8 },
    });
  }

  const periodTag = report.type === 'monthly' ? report.month : report.date;
  doc.save(`BalSeva-${report.type}-report-${periodTag}.pdf`);
}
