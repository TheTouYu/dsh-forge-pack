// Frozen v0.1 asset keys (docs/CONTRACT.md section 11) + v0.2 additions.
// assetkit may add keys, never rename or remove existing ones.

export const REQUIRED_FRAMES = [
  'hero_idle_0', 'hero_idle_1', 'hero_run_0', 'hero_run_1', 'hero_run_2', 'hero_run_3',
  'slime_0', 'slime_1', 'moth_0', 'moth_1', 'shell_0', 'shell_1', 'wisp_0', 'wisp_1',
  'boss_eye_0', 'boss_eye_1',
  'bullet_star', 'bullet_orb', 'bullet_bolt', 'shockwave',
  'gem_s', 'gem_m', 'gem_l', 'heart', 'magnet', 'bomb',
  'spark_0', 'spark_1', 'ring', 'star', 'smoke_0', 'smoke_1', 'smoke_2',
  'icon_time', 'icon_kill', 'icon_level', 'icon_pause',
  'weapon_star', 'weapon_orb', 'weapon_bolt', 'weapon_frost',
  'prop_crystal_0', 'prop_crystal_1', 'prop_crystal_2',
  'tile_floor_0', 'tile_floor_1', 'tile_floor_2', 'tile_floor_3', 'tile_rock', 'tile_flower_0', 'tile_flower_1',
];

export const REQUIRED_AUDIO = [
  'shoot', 'hit', 'enemy_die', 'pickup', 'levelup', 'hurt', 'boss_roar', 'ui_click', 'music_loop',
];

// v0.2 additions (kept in their own list so the frozen v0.1 contract stays readable).
export const ADDED_AUDIO = ['orb_cast', 'frost_burst', 'boss_die'];

export const REQUIRED_IMAGES = ['main', 'tiles'];
export const TILE_FRAMES = [
  'tile_floor_0', 'tile_floor_1', 'tile_floor_2', 'tile_floor_3', 'tile_rock', 'tile_flower_0', 'tile_flower_1',
];
export const CHARACTER_FRAMES = [
  'hero_idle_0', 'hero_idle_1', 'hero_run_0', 'hero_run_1', 'hero_run_2', 'hero_run_3',
  'slime_0', 'slime_1', 'moth_0', 'moth_1', 'shell_0', 'shell_1', 'wisp_0', 'wisp_1', 'boss_eye_0', 'boss_eye_1',
];
