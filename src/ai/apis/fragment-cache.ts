/**
 * 不可变历史消息的请求体投影缓存辅助（WeakMap 按源消息对象身份索引，随消息 GC 自动释放）。
 *
 * 约定：调用方不得就地修改缓存返回的 JSON 对象（如 `cache_control` 必须在浅拷贝副本上写入）；
 * 仅对 `i < messages.length - 1` 的不可变历史前缀与未提供 `onPayload` 的请求启用。
 */

export interface MemoBox<V> {
  readonly value: V;
}

export function memoSingle<K extends object, V>(
  cache: WeakMap<K, MemoBox<V>>,
  key: K,
  compute: () => V,
): V {
  const hit = cache.get(key);
  if (hit !== undefined) return hit.value;
  const value = compute();
  cache.set(key, { value });
  return value;
}

export function memoByKey<K extends object, V>(
  cache: WeakMap<K, Map<number, V>>,
  target: K,
  variant: number,
  compute: () => V,
): V {
  let variants = cache.get(target);
  if (variants !== undefined && variants.has(variant)) {
    return variants.get(variant) as V;
  }
  const value = compute();
  if (variants === undefined) {
    variants = new Map();
    cache.set(target, variants);
  }
  variants.set(variant, value);
  return value;
}
