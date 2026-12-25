import { categories, categoryOf, sounds, type BuiltinSoundName, type SoundCategory } from '@bloxwap/sfx';
export { version as packageVersion } from '@bloxwap/sfx/package.json';

/** Sound board groups, in the order pads are laid out (and keyboard keys assigned). */
const groupDetails: Record<SoundCategory, { title: string; color: string }> = {
  hover: { title: 'Hover and ambience', color: 'var(--bloxwap-blue)' },
  controls: { title: 'Controls', color: 'var(--bloxwap-green)' },
  feedback: { title: 'Feedback', color: 'var(--bloxwap-yellow)' },
  money: { title: 'Money', color: 'var(--bloxwap-pink)' },
};
export const GROUPS = categories.map(category => ({ ...groupDetails[category], sounds: sounds.filter(name => categoryOf(name) === category) }));

/** Keyboard shortcuts for the pads, left to right, top to bottom. */
export const KEYS = ['q', 'w', 'e', 'r', 't', 'a', 's', 'd', 'f', 'g', 'z', 'x', 'c', 'v', 'b', 'p', 'y', 'u', 'i', 'o', 'h', 'j', 'k', 'l', 'n', 'm'];
if (KEYS.length < sounds.length || new Set(KEYS).size !== KEYS.length) throw new Error('Each catalog sound needs a unique keyboard shortcut');

const DESCRIPTIONS: Record<BuiltinSoundName, string> = {
  chime: 'Soft rising two-note bell',
  sparkle: 'Quick four-note twinkle',
  droplet: 'Single note gliding down',
  bloom: 'Warm slow swell',
  whisper: 'Breathy quiet texture',
  tick: 'Crisp instant tick',
  press: 'Dull muted knock',
  release: 'Bright springy tick',
  toggle: 'Mechanical click-clack',
  success: 'Warm three-note confirmation',
  error: 'Soft descending refusal',
  page: 'Papery flick and glass tick',
  loading: 'Brief unresolved rise',
  ready: 'Focus tick and open fifth',
  payout: 'Deep two-stage coin',
  deposit: 'Wide metallic shimmer',
  'money-machine': 'Rapid banknote flicks followed by one steady high beep',
  'opening-bell': 'Three bright strikes on a brass bell',
  'coin-stack': 'Coins clinking onto a stack, rattling to rest',
  pluck: 'Tight falling pluck',
  notification: 'Bright physical bell',
  loss: 'Heavy two-stage fall',
  'block-break': 'Dry crack and scattered bright ticks',
};

export function describe(name: BuiltinSoundName): string {
  return DESCRIPTIONS[name];
}
