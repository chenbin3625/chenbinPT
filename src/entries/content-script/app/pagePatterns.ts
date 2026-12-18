/**
 * 安全地测试站点定义里的 URL 模式。
 *
 * `TPattern` 允许 string 与 RegExp 两种形态：
 * - 字符串按旧语义 `new RegExp(pattern, "i")` 编译；
 * - RegExp 对象保留自身的 `m`/`s`/`u` 等 flags，但**缺少 `i` 时补上**（K / REVIEW-FINDINGS）。
 *   旧实现是 `new RegExp(regexp, "i")`：`i` 始终存在、其它 flags 被抹掉；本轮 CS-1 一度改成
 *   「完全保留自身 flags」，于是 `myanonamouse` 等定义为小写、实际 URL 大小写混用的站点会漏判。
 *   这里取两者兼容：`i` 一定生效，其它 flags 不再被抹掉。
 * 非法正则一律视为「不匹配」而不是抛错 —— 站点定义或用户自定义地址里一个笔误不应该让整个面板
 * （list/detail 都不识别）失效。
 */
export function testUrlPattern(pattern: unknown, url: string): boolean {
  if (typeof pattern === "string") {
    if (pattern === "") return false;
    try {
      return new RegExp(pattern, "i").test(url);
    } catch {
      return false;
    }
  }
  if (pattern instanceof RegExp) {
    try {
      const flags = pattern.flags.includes("i") ? pattern.flags : `${pattern.flags}i`;
      return new RegExp(pattern.source, flags).test(url);
    } catch {
      return false;
    }
  }
  return false;
}

/** 当前页面用于匹配站点/社交解析器的 URL：只用 origin + pathname，避免 query 影响页面识别 */
export function getCurrentPageUrlForMatch(): string {
  try {
    return `${window.location.origin}${window.location.pathname}`;
  } catch {
    return window.location.href;
  }
}
