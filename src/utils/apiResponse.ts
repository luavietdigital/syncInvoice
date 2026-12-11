/**
 * Safely parses a JSON response from backend `/api/*` endpoints.
 * Prevents raw `Unexpected token '<', "<!doctype "... is not valid JSON` crashes
 * when a reverse proxy, gateway timeout (502/504), payload limit (413), or
 * expired hosting session returns an HTML page instead of JSON.
 */
export type ApiErrorKind = 'warmup' | 'rate_limit' | 'timeout' | 'html' | 'http' | 'network';

export class ApiRequestError extends Error {
  public readonly status: number;
  public readonly kind: ApiErrorKind;
  public readonly retryAfterMs?: number;

  constructor(message: string, status: number, kind: ApiErrorKind, retryAfterMs?: number) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.kind = kind;
    this.retryAfterMs = retryAfterMs;
  }
}

function isWarmupHtml(html: string): boolean {
  const lower = html.toLowerCase();
  return (
    lower.includes('starting server') ||
    lower.includes('waking up') ||
    lower.includes('please wait while the server starts') ||
    lower.includes('container is starting')
  );
}

function extractHtmlDiagnostic(res: Response, html: string): string {
  const parts: string[] = [`HTTP ${res.status}`];
  if (res.redirected && res.url) {
    try {
      const parsedUrl = new URL(res.url);
      parts.push(`chuyển hướng ${parsedUrl.pathname}`);
    } catch {
      parts.push('đã chuyển hướng');
    }
  }
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (titleMatch?.[1]) {
    const cleanTitle = titleMatch[1].replace(/\s+/g, ' ').trim().slice(0, 60);
    if (cleanTitle) {
      parts.push(cleanTitle);
    }
  }
  return parts.join(' · ');
}

export async function parseApiJson<T extends Record<string, unknown>>(
  res: Response,
  fallbackError: string
): Promise<T & { error?: string; retryAfterMs?: number }> {
  const rawText = await res.text();
  const trimmed = rawText.trim();

  if (!trimmed) {
    if (!res.ok) {
      const kind: ApiErrorKind =
        res.status === 429
          ? 'rate_limit'
          : res.status === 502 || res.status === 503 || res.status === 504 || res.status === 408
          ? 'timeout'
          : 'http';
      throw new ApiRequestError(`${fallbackError} (HTTP ${res.status}).`, res.status, kind);
    }
    return {} as T & { error?: string; retryAfterMs?: number };
  }

  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as T & { error?: string; retryAfterMs?: number };
    }
    if (!res.ok) {
      throw new ApiRequestError(`${fallbackError} (HTTP ${res.status}).`, res.status, 'http');
    }
    return {} as T & { error?: string; retryAfterMs?: number };
  } catch (err) {
    if (err instanceof ApiRequestError) {
      throw err;
    }
    if (
      err instanceof Error &&
      !err.message.includes('JSON') &&
      !err.message.includes('Unexpected')
    ) {
      throw err;
    }

    const looksLikeHtml =
      trimmed.startsWith('<!') ||
      trimmed.toLowerCase().startsWith('<html') ||
      trimmed.toLowerCase().includes('<head') ||
      trimmed.toLowerCase().includes('<body');

    if (looksLikeHtml && isWarmupHtml(trimmed)) {
      const diag = extractHtmlDiagnostic(res, trimmed);
      throw new ApiRequestError(
        `Máy chủ đang khởi động lại (${diag}). Vui lòng chờ vài giây rồi thử lại.`,
        res.status,
        'warmup',
        3000
      );
    }

    if (res.status === 429) {
      throw new ApiRequestError(
        'Cổng Tổng cục Thuế đang giới hạn tốc độ truy vấn (HTTP 429). Vui lòng chờ ít giây rồi thử lại.',
        429,
        'rate_limit',
        5000
      );
    }

    if (res.status === 504 || res.status === 502 || res.status === 503 || res.status === 408) {
      throw new ApiRequestError(
        `Máy chủ hoặc Cổng Tổng cục Thuế phản hồi quá thời gian (HTTP ${res.status}). Vui lòng thu hẹp khoảng ngày đồng bộ hoặc thử lại sau ít giây.`,
        res.status,
        'timeout',
        2500
      );
    }

    if (res.status === 413) {
      throw new ApiRequestError(
        'Dữ liệu yêu cầu đồng bộ quá lớn (HTTP 413). Vui lòng chia nhỏ khoảng ngày đồng bộ.',
        413,
        'http'
      );
    }

    if (looksLikeHtml) {
      const diag = extractHtmlDiagnostic(res, trimmed);
      throw new ApiRequestError(
        `Phiên kết nối tới máy chủ tạm gián đoạn hoặc máy chủ trả về HTML thay vì dữ liệu JSON (${diag}). Vui lòng bấm tải lại trang (F5) rồi thử lại.`,
        res.status,
        'html',
        2500
      );
    }

    throw new ApiRequestError(`${fallbackError} (HTTP ${res.status}).`, res.status, 'http');
  }
}

export async function fetchApiJsonWithWarmupRetry<T extends Record<string, unknown>>(
  requestFn: () => Promise<Response>,
  fallbackError: string,
  options?: {
    maxWarmupRetries?: number;
    onRetry?: (info: { attempt: number; maxAttempts: number; waitMs: number; kind: ApiErrorKind }) => void;
  }
): Promise<{ res: Response; json: T & { error?: string; retryAfterMs?: number } }> {
  const maxRetries = options?.maxWarmupRetries ?? 4;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const res = await requestFn();
      const json = await parseApiJson<T>(res, fallbackError);
      return { res, json };
    } catch (err) {
      const isWarmup =
        err instanceof ApiRequestError &&
        (err.kind === 'warmup' || (err.kind === 'html' && err.status === 200));
      if (isWarmup && attempt < maxRetries) {
        const waitMs = Math.min(6000, 2200 + attempt * 1100);
        options?.onRetry?.({
          attempt: attempt + 1,
          maxAttempts: maxRetries,
          waitMs,
          kind: err.kind,
        });
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        continue;
      }
      throw err;
    }
  }
  throw new ApiRequestError(fallbackError, 503, 'warmup');
}

