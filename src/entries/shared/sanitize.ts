/**
 * 动态替换值（来自页面 / 搜索框 / 站点定义）的最大长度，避免把整个标题塞进目录名。
 *
 * OUI-4：`$search:keyword$` / `$torrent.title$` 等值最终会被拼进下载器的保存路径 / 标签，
 * 属于「页面内容 → 下载器路径」的注入面（Info8）。这里统一清洗**替换值**（不动模板本身，
 * 模板里的 `/` 是用户自己配置的路径分隔符）：
 * - 路径分隔符（`/`、`\`）与 `../`：可让保存路径逃出用户配置的目录（目录穿越）；
 * - NUL 及其它控制字符：会截断路径 / 破坏下载器解析；
 * - `<>:"|?*`：Windows 客户端（qBittorrent 等在 Windows 上）的非法文件名字符。
 *
 * 分隔符与非法字符替换为 `-`、控制字符替换为空格、连续点折叠为单个点、空白压缩、限长 200。
 */
export const DYNAMIC_REPLACE_VALUE_MAX_LENGTH = 200;

export function sanitizeDynamicReplaceValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/[\u0000-\u001f\u007f]/g, " ") // NUL / 控制字符
    .replace(/[\\/]+/g, "-") // 路径分隔符（含目录穿越所需的 `/`、`\`）
    .replace(/\.{2,}/g, ".") // 连续点（`..` 是父目录）
    .replace(/[<>:"|?*]/g, "-") // 跨平台非法文件名字符
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, DYNAMIC_REPLACE_VALUE_MAX_LENGTH);
}
