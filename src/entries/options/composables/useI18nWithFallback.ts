import { useI18n } from "vue-i18n";

/**
 * 在组件内组合 `useI18n()`，额外提供「key 缺失时回退英文」的 `tWithFallback`。
 */
export function useI18nWithFallback() {
  const { t, te } = useI18n();

  function tWithFallback(key: string, fallback: string, args?: Record<string, unknown>): string {
    return te(key) ? t(key, args as any) : fallback;
  }

  return { t, te, tWithFallback };
}
