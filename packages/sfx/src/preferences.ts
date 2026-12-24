import { categories, categoryOf, isCategory, type SoundCategory, type SoundName } from './catalog.js';

export interface Preference {
  readonly enabled: boolean;
  readonly volume: number;
  readonly categoryVolumes?: Partial<Record<SoundCategory, number>>;
}
export interface VolumeOptions { category?: SoundCategory }
export type Override = Partial<Pick<Preference, 'enabled' | 'volume'>>;
export const defaults: Preference = /*#__PURE__*/ Object.freeze({ enabled: true, volume: 1 });
let saved = defaults;
let effective = saved;
let explicitVolume = false;
export const hasExplicitVolume = (): boolean => explicitVolume;
const owners = /*#__PURE__*/ new Map<object, Override>();
const listeners = /*#__PURE__*/ new Set<() => void>();
const savedListeners = /*#__PURE__*/ new Set<() => void>();

const equalCategories = (a: Preference['categoryVolumes'], b: Preference['categoryVolumes']): boolean =>
  a === b || (!!a && !!b && categories.every(c => a[c] === b[c]));
const equal = (a: Preference, b: Preference): boolean => a.enabled === b.enabled && a.volume === b.volume && equalCategories(a.categoryVolumes, b.categoryVolumes);
const unit = (value: number): number => Math.min(1, Math.max(0, value));
export const getPreference = (): Preference => effective;
export const getSavedPreference = (): Preference => saved;
export function subscribePreference(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function subscribeSavedPreference(listener: () => void): () => void {
  savedListeners.add(listener);
  return () => { savedListeners.delete(listener); };
}
function publish(): void {
  let next = saved;
  for (const override of owners.values()) next = { ...next, ...override };
  if (equal(effective, next)) return;
  effective = Object.freeze(next);
  for (const listener of listeners) listener();
}
export function restorePreference(next: Preference, explicit = true): void {
  if (explicit && next !== defaults) explicitVolume = true;
  if (equal(saved, next)) return;
  saved = Object.freeze({ ...next, ...(next.categoryVolumes ? { categoryVolumes: Object.freeze({ ...next.categoryVolumes }) } : {}) });
  publish();
  for (const listener of savedListeners) listener();
}
/** Later mounted providers win for the fields they override; removal reveals the previous owner. */
export function overridePreference(owner: object, value: Override | null): void {
  if (value === null) owners.delete(owner);
  else owners.set(owner, {
    ...(typeof value.enabled === 'boolean' ? { enabled: value.enabled } : {}),
    ...(Number.isFinite(value.volume) ? { volume: unit(value.volume!) } : {}),
  });
  publish();
}
export function setEnabled(value: boolean): void {
  if (typeof value === 'boolean') restorePreference({ ...saved, enabled: value }, false);
}
export const isEnabled = (): boolean => effective.enabled;
export function setVolume(value: number, options?: VolumeOptions): void {
  if (!Number.isFinite(value)) return;
  if (options?.category !== undefined) {
    if (isCategory(options.category)) restorePreference({ ...saved, categoryVolumes: { ...saved.categoryVolumes, [options.category]: unit(value) } }, false);
  } else restorePreference({ ...saved, volume: unit(value) });
}
export function getVolume(options?: VolumeOptions): number {
  return isCategory(options?.category) ? effective.categoryVolumes?.[options.category] ?? 1 : effective.volume;
}
/** Fast-path category multiplier lookup for playback: optional chaining skips lookup when no category overrides exist. */
export const getCategoryVolume = (name: SoundName, category?: SoundCategory): number =>
  effective.categoryVolumes?.[isCategory(category) ? category : categoryOf(name)] ?? 1;
