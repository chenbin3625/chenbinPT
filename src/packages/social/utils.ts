export function commonParseFactory(urlPatterns: (string | RegExp)[]): (query: string) => string {
  return (query: string): string => {
    for (const regExp of urlPatterns) {
      const match = query.match(regExp);
      if (match) {
        return match[1] as string;
      }
    }
    return query; // 如果没有匹配，返回原始查询
  };
}

/** 推荐条目的稳定唯一键：`category:site:id` */
export function getSocialRecommendationItemKey(item: { category: string; site: string; id: string }): string {
  return `${item.category}:${item.site}:${item.id}`;
}

/**
 * 把 inet_aton 支持的旧式 IPv4 写法（`127.1`、`2130706433`、`0x7f000001`、`0177.0.0.1`）
 * 展开成点分十进制；URL 解析通常会归一化，但这里是独立的安全判据，不能依赖调用方。
 */
function expandLegacyIPv4(host: string): string | null {
  const legacyPart = "(?:0x[0-9a-f]+|[0-9]+)";
  if (!new RegExp(`^${legacyPart}(?:\\.${legacyPart}){0,3}$`, "i").test(host)) {
    return null;
  }

  const parts = host.split(".").map((part) => {
    if (/^0x/i.test(part)) return parseInt(part, 16);
    if (/^0[0-7]+$/.test(part)) return parseInt(part, 8);
    return Number(part);
  });
  if (parts.some((part) => !Number.isInteger(part) || part < 0 || part > 0xffffffff)) {
    return null;
  }

  let value: number;
  if (parts.length === 1) {
    value = parts[0];
  } else if (parts.length === 2) {
    if (parts[0] > 0xff || parts[1] > 0xffffff) return null;
    value = (parts[0] << 24) | parts[1];
  } else if (parts.length === 3) {
    if (parts[0] > 0xff || parts[1] > 0xff || parts[2] > 0xffff) return null;
    value = (parts[0] << 24) | (parts[1] << 16) | parts[2];
  } else {
    if (parts.some((part) => part > 0xff)) return null;
    value = ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
  }

  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff].join(".");
}

/** 本机 / 私网 / 链路本地 / CGNAT 的 IPv4 地址 */
function isPrivateOrLocalIPv4(host: string): boolean {
  host = expandLegacyIPv4(host) ?? host;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4) return false;

  const a = Number(ipv4[1]);
  const b = Number(ipv4[2]);
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 169 && b === 254) return true; // link-local
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT

  return false;
}

/**
 * 把 IPv4-mapped IPv6 地址归一成点分 IPv4，便于复用 IPv4 私网规则。
 *
 * 支持 URL 解析后常见的十六进制写法（`::ffff:7f00:1`）与原始文本里的点分写法
 * （`::ffff:127.0.0.1`）；不是 mapped 地址时返回 `null`。
 */
function normalizeIPv4MappedHost(host: string): string | null {
  const mapped = /^::ffff:(.+)$/.exec(host);
  if (!mapped) return null;

  const tail = mapped[1];
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(tail)) return tail;

  const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
  if (!hex) return null;
  const high = parseInt(hex[1], 16);
  const low = parseInt(hex[2], 16);
  return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
}

/** 本机 / 私网 / 链路本地 / CGNAT 地址（用于拒绝把社交海报 URL 指向内网，见 C2-S-3） */
function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");

  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "::1" || host === "::") return true;
  if (/^f[cd][0-9a-f]{2}:/.test(host)) return true; // IPv6 ULA fc00::/7
  if (/^fe[89ab][0-9a-f]:/.test(host)) return true; // IPv6 link-local fe80::/10

  // IPv4-mapped IPv6（::ffff:127.0.0.1 / ::ffff:7f00:1）归一后复用 IPv4 规则，
  // 否则 `::ffff:127.0.0.1` 能绕过 127.0.0.0/8 的拦截。
  const mappedIPv4 = normalizeIPv4MappedHost(host);
  return isPrivateOrLocalIPv4(mappedIPv4 ?? host);
}

/**
 * 归一化/校验社交媒体信息里的海报 URL（C2-S-3）。
 *
 * `poster` 来自第三方 JSON（PtGen / 豆瓣接口 / 页面 ld+json），会被写入 IndexedDB、经消息传到
 * offscreen，最终被扩展以自身身份请求（offscreen/utils/socialRecommendations.ts 的 fetchPosterDataUrl）。
 * 因此这里至少拦掉非 http(s) 协议、以及指向本机/私网/链路本地的地址（SSRF/内网探测）。
 *
 * 说明：没有做「图床域名白名单」，因为 PtGen 端点可由用户自定义（海报可能来自任意自建图床）；
 * 更严格的允许列表应由下游请求汇点（offscreen 侧）配合实现。
 */
export function normalizeSocialPosterUrl(url?: string | null): string | undefined {
  if (typeof url !== "string") return undefined;
  const value = url.trim();
  if (!value) return undefined;

  // 已解出的 data URL（个别来源会直接返回 base64）保持原样
  if (/^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(value)) return value;

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
  if (isPrivateOrLocalHostname(parsed.hostname)) return undefined;

  return value;
}
