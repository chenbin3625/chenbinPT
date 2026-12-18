/**
 * 普通对象判定：原型为 `Object.prototype` 或 `null`，排除 null、数组与类实例。
 *
 * 多处需要同一判定（Pinia 持久化落盘合并、原生桥接参数校验、内容脚本配置补丁）。
 */
export function isPlainObject(value: unknown): value is Record<string, any> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** 宽松的对象判定：非 null、非数组的 object 均视为对象（不检查原型） */
export function isRecord(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
