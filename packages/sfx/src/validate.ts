import { custom, echoTail, FILTERS, recipeListeners, soundCategories, sourceEnd, WAVES, type Recipe } from './catalog.js';

/** Registers an immutable recipe. Built-in sounds and prototype-property names are reserved. */
export function registerRecipe<Name extends string>(name: Name, recipe: Recipe): Name {
  const fail = (message: string): never => { throw new RangeError(message); };
  if (typeof name !== 'string' || !name.trim() || name.length > 128 || name in {} || Object.hasOwn(soundCategories, name)) fail('Sound name is empty, too long or already reserved');
  if (!custom.has(name) && custom.size >= 128) fail('At most 128 custom sounds may be registered');
  const f32 = Math.fround;
  const finite = (value: number): boolean => typeof value === 'number' && Number.isFinite(f32(value));
  const positive = (value: number): boolean => finite(value) && value > 0;
  const nonnegative = (value: number): boolean => finite(value) && value >= 0;
  if (!recipe || !positive(recipe.level) || !finite(recipe.level * 2) || !Array.isArray(recipe.layers) || !recipe.layers.length || recipe.layers.length > 64) fail('A recipe needs a positive level and 1–64 layers');
  for (const layer of recipe.layers) {
    if (!layer || !nonnegative(layer.at) || !positive(layer.attack) || !positive(layer.decay) || !nonnegative(layer.peak) || !positive(layer.freq)) fail('Invalid layer timing, gain or frequency');
    if (layer.hold !== undefined && !nonnegative(layer.hold)) fail('Invalid layer hold');
    if (layer.pan !== undefined && (!finite(layer.pan) || Math.abs(layer.pan) > 1)) fail('Invalid layer pan');
    if ('noise' in layer) {
      if (!(FILTERS as readonly string[]).includes(layer.noise) || (layer.q !== undefined && !positive(layer.q))) fail('Invalid noise filter');
    } else {
      if (!(WAVES as readonly string[]).includes(layer.wave) || (layer.to !== undefined && (!positive(layer.to) || f32(layer.to * 0.25) === 0)) || (layer.glide !== undefined && (!positive(layer.glide) || layer.glide > 10)) || (layer.detune !== undefined && !finite(layer.detune))) fail('Invalid tone');
    }
  }
  const echo = recipe.echo;
  if (echo && (!positive(echo.delay) || echo.delay > 1 || !nonnegative(echo.feedback) || echo.feedback > 0.79 || !nonnegative(echo.wet) || !positive(echo.lowpass))) fail('Invalid echo');
  if (!(sourceEnd(recipe) + echoTail(recipe) <= 10) || !finite(2 * recipe.level * recipe.layers.reduce((sum, layer) => sum + Math.max(1e-4, layer.peak), 0) * (echo ? 128 * Math.max(1, echo.wet) : 1))) fail('A recipe must fit within 10 seconds and have finite mixed gain');
  custom.set(name, Object.freeze({
    level: recipe.level,
    layers: Object.freeze(recipe.layers.map(layer => Object.freeze({ ...layer }))),
    ...(echo ? { echo: Object.freeze({ ...echo }) } : {}),
  }));
  for (const listener of recipeListeners) listener(name);
  return name;
}
