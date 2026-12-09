import type { Timestamp } from 'firebase/firestore';

export function roundMoney(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100) / 100;
}

export function formatVnd(amount: number): string {
  const safe = roundMoney(amount);
  return (
    new Intl.NumberFormat('vi-VN', {
      maximumFractionDigits: 2,
    }).format(safe) + ' ₫'
  );
}

export function formatNumberVN(value: number): string {
  const safe = Number.isFinite(value) ? Math.round(value * 1000) / 1000 : 0;
  return new Intl.NumberFormat('vi-VN', {
    maximumFractionDigits: 3,
  }).format(safe);
}

export function formatCompactVnd(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const abs = Math.abs(safe);
  const sign = safe < 0 ? '-' : '';
  if (abs >= 1_000_000_000) {
    return `${sign}${(abs / 1_000_000_000).toFixed(2).replace('.', ',')} tỷ ₫`;
  }
  if (abs >= 1_000_000) {
    return `${sign}${(abs / 1_000_000).toFixed(1).replace('.', ',')} tr ₫`;
  }
  return formatVnd(safe);
}

export function formatDateVN(isoDate: string): string {
  if (!isoDate) return '—';
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return isoDate;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function formatDateForGdt(isoDate: string): string {
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return '';
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function formatTimestampVN(ts?: Timestamp | string): string {
  if (!ts) return 'Chưa đồng bộ';
  let date: Date;
  if (typeof ts === 'string') {
    date = new Date(ts);
  } else if (typeof ts.toDate === 'function') {
    date = ts.toDate();
  } else {
    return '—';
  }
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

const VN_DIGITS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
const VN_SCALES = ['', 'nghìn', 'triệu', 'tỷ', 'nghìn tỷ', 'triệu tỷ'];

function readThreeDigits(num: number, fullPrefix: boolean): string {
  const hundred = Math.floor(num / 100);
  const ten = Math.floor((num % 100) / 10);
  const unit = num % 10;
  const parts: string[] = [];

  if (hundred > 0 || fullPrefix) {
    parts.push(`${VN_DIGITS[hundred]} trăm`);
  }
  if (ten > 1) {
    parts.push(`${VN_DIGITS[ten]} mươi`);
    if (unit === 1) parts.push('mốt');
    else if (unit === 4) parts.push('tư');
    else if (unit === 5) parts.push('lăm');
    else if (unit > 0) parts.push(VN_DIGITS[unit]);
  } else if (ten === 1) {
    parts.push('mười');
    if (unit === 5) parts.push('lăm');
    else if (unit > 0) parts.push(VN_DIGITS[unit]);
  } else if (unit > 0) {
    if (hundred > 0 || fullPrefix) parts.push('lẻ');
    parts.push(VN_DIGITS[unit]);
  }

  return parts.join(' ');
}

export function numberToVietnameseWords(amount: number): string {
  const safe = roundMoney(amount);
  if (safe === 0) return 'Không đồng./.';

  const isNegative = safe < 0;
  const absVal = Math.abs(safe);
  const intPart = Math.floor(absVal);
  const fracStr = absVal.toFixed(2).split('.')[1].replace(/0+$/, '');

  let remaining = intPart;
  const groups: number[] = [];
  if (remaining === 0) {
    groups.push(0);
  } else {
    while (remaining > 0) {
      groups.push(remaining % 1000);
      remaining = Math.floor(remaining / 1000);
    }
  }

  const parts: string[] = [];
  if (intPart === 0) {
    parts.push('không');
  } else {
    for (let i = groups.length - 1; i >= 0; i -= 1) {
      const g = groups[i];
      if (g === 0) continue;
      const isHighest = i === groups.length - 1;
      const text = readThreeDigits(g, !isHighest);
      const scale = VN_SCALES[i] || '';
      parts.push(scale ? `${text} ${scale}` : text);
    }
  }

  const fracWords = fracStr
    ? ` phẩy ${fracStr
        .split('')
        .map((d) => VN_DIGITS[Number(d)] || '')
        .join(' ')}`
    : '';
  const suffix = fracStr ? ' đồng./.' : ' đồng chẵn./.';
  const sentence = `${isNegative ? 'Âm ' : ''}${parts.join(' ')}${fracWords}${suffix}`;
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

