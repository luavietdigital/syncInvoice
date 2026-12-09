/**
 * Safely parses a JSON response from backend `/api/*` endpoints.
 * Prevents raw `Unexpected token '<', "<!doctype "... is not valid JSON` crashes
 * when a reverse proxy, gateway timeout (502/504), payload limit (413), or
 * expired hosting session returns an HTML page instead of JSON.
 */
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
): Promise<T & { error?: string }> {
  const rawText = await res.text();
  const trimmed = rawText.trim();

  if (!trimmed) {
    if (!res.ok) {
      throw new Error(`${fallbackError} (HTTP ${res.status}).`);
    }
    return {} as T & { error?: string };
  }

  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as T & { error?: string };
    }
    if (!res.ok) {
      throw new Error(`${fallbackError} (HTTP ${res.status}).`);
    }
    return {} as T & { error?: string };
  } catch (err) {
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

    if (res.status === 504 || res.status === 502 || res.status === 503 || res.status === 408) {
      throw new Error(
        `Máy chủ hoặc Cổng Tổng cục Thuế phản hồi quá thời gian (HTTP ${res.status}). Vui lòng thu hẹp khoảng ngày đồng bộ hoặc thử lại sau ít giây.`
      );
    }

    if (res.status === 413) {
      throw new Error(
        'Dữ liệu yêu cầu đồng bộ quá lớn (HTTP 413). Vui lòng chia nhỏ khoảng ngày đồng bộ.'
      );
    }

    if (looksLikeHtml) {
      const diag = extractHtmlDiagnostic(res, trimmed);
      throw new Error(
        `Phiên kết nối tới máy chủ tạm gián đoạn hoặc máy chủ trả về HTML thay vì dữ liệu JSON (${diag}). Vui lòng bấm tải lại trang (F5) rồi thử lại.`
      );
    }

    throw new Error(`${fallbackError} (HTTP ${res.status}).`);
  }
}
