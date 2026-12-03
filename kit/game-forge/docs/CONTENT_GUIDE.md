# 内容指南

> 这份文档讲「加内容」的通用配方。所有内容都是 JS 数据 + 已有资产键，**不要求改引擎**。
> 具体 API 见 [CONTRACT.md](./CONTRACT.md)，内容数字以各游戏自己的平衡表为准。

## 0. 三条原则

1. **数据与逻辑分离**：敌人/武器/升级/波次写成数组或对象表；场景只负责遍历和结算。
2. **先复用资产，再补资产**：契约 v0.1 已有 51 帧 + 9 个音效，加内容前先查 [asset-guide](../skill/game-forge/references/asset-guide.md) 的键名表。
3. **可复现**：随机用 `game.rng` / `scene.rng`，同一 seed + 同一输入 = 同一局。平衡测试靠这个。

## 1. 通用配方

```
定义数据（表）
  → 选/加资产帧
  → 场景里实例化 + 更新 + 绘制
  → 触发反馈（粒子/飘字/音效/震屏）
  → 无头截图或模拟验证
  → 调数值
```

## 2. 加一个敌人

以"会分裂的史莱姆"为例。数据表放在游戏的内容层（不是引擎）：

```js
// src/content/enemies.js
export const ENEMIES = {
  slime: {
    name: '史莱姆',
    frames: ['slime_0', 'slime_1'],
    radius: 12,
    hitRadius: 15,
    maxHp: 8,
    speed: 34,
    damage: 1,
    xp: 1,
    drop: 'gem_s',
    color: '#5ef2a0',
  },
  slime_splitter: {
    name: '分裂史莱姆',
    frames: ['slime_0', 'slime_1'],
    radius: 14,
    hitRadius: 17,
    maxHp: 26,
    speed: 28,
    damage: 2,
    xp: 4,
    drop: 'gem_m',
    color: '#ff9f43',
    onDeath: 'split_into_slime',   // 逻辑钩子，场景实现
  },
};
```

场景里实例化（对象池或普通数组都行）：

```js
_spawnEnemy(kind, x, y) {
  const def = ENEMIES[kind];
  this.enemies.push({
    kind, def, x, y,
    hp: def.maxHp,
    anim: this.rng.range(0, 2),
    hitFlash: 0,
  });
}

_updateEnemies(dt) {
  for (const enemy of this.enemies) {
    const angle = Math.atan2(this.player.y - enemy.y, this.player.x - enemy.x);
    enemy.x += Math.cos(angle) * enemy.def.speed * dt;
    enemy.y += Math.sin(angle) * enemy.def.speed * dt;
    enemy.anim += dt * 6;
    enemy.hitFlash = Math.max(0, enemy.hitFlash - dt);
  }
}

_drawEnemies(r) {
  for (const enemy of this.enemies) {
    const frame = enemy.def.frames[Math.floor(enemy.anim) % enemy.def.frames.length];
    r.sprite(frame, enemy.x, enemy.y, { flip: this.player.x < enemy.x, alpha: enemy.hitFlash > 0 ? 0.65 : 1 });
  }
}
```

**平衡检查**：先用 `game.rng` + 固定输入跑一段无头模拟，记录"每秒生成数 / 玩家 DPS / 命中率"，再改表。
建议一次只改一个字段，并且记录改前改后数据（见 [ITERATION.md](./ITERATION.md)）。

**注意**：敌人受击闪烁不要改 `globalAlpha` 之外的状态；命中判定用 `circleOverlap`，与渲染半径分开（`radius` vs `hitRadius`）。

## 3. 加一个武器

武器 = 冷却 + 弹体 + 命中结算 + 视觉反馈。数据表：

```js
// src/content/weapons.js
export const WEAPONS = {
  star: {
    name: '星屑飞镖',
    frame: 'bullet_star',
    cooldown: 0.42,
    damage: 6,
    speed: 420,
    count: 1,
    spread: 0.12,
    pierce: 0,
    size: 14,
    sound: 'shoot',
    color: '#5ee7ff',
  },
  frost: {
    name: '霜环',
    frame: 'ring',
    cooldown: 1.6,
    damage: 4,
    speed: 180,
    count: 1,
    spread: 0,
    pierce: 99,
    size: 28,
    sound: 'shoot',
    color: '#9fb3ff',
    slow: 0.4,          // 命中后减速时长（秒）
  },
};
```

发射逻辑（在 `Scene.update`）：

```js
_updateWeapon(dt) {
  this.weaponTimer -= dt;
  if (this.weaponTimer > 0) return;
  const def = WEAPONS[this.weapon];
  this.weaponTimer = def.cooldown;

  const target = nearest(this.player.x, this.player.y, this.enemies, 520);
  if (!target) return;
  const baseAngle = Math.atan2(target.y - this.player.y, target.x - this.player.x);

  for (let i = 0; i < def.count; i += 1) {
    const spread = def.count === 1 ? 0 : (i - (def.count - 1) / 2) * def.spread;
    this.bullets.push({
      x: this.player.x, y: this.player.y - 8,
      vx: Math.cos(baseAngle + spread) * def.speed,
      vy: Math.sin(baseAngle + spread) * def.speed,
      damage: def.damage, life: 1.4, frame: def.frame,
    });
  }
  this.audio.play(def.sound, { rate: 0.95 + this.rng.next() * 0.1 });
}
```

命中结算用圆碰撞；伤害数字用 `FloatText`：

```js
for (let i = this.bullets.length - 1; i >= 0; i -= 1) {
  const bullet = this.bullets[i];
  bullet.x += bullet.vx * dt;
  bullet.y += bullet.vy * dt;
  bullet.life -= dt;

  const enemy = nearest(bullet.x, bullet.y, this.enemies, 18);
  if (enemy) {
    this._damage(enemy, bullet.damage, bullet.x, bullet.y);
    if (weaponDef.pierce <= 0) this.bullets.splice(i, 1);
  } else if (bullet.life <= 0) {
    this.bullets.splice(i, 1);
  }
}

_damage(enemy, amount, x, y) {
  enemy.hp -= amount;
  enemy.hitFlash = 0.08;
  this.float.add(String(Math.round(amount)), x, y - 8, { color: '#ffd166', size: 11 });
  this.fx.burst(x, y, { count: 6, colors: ['#ffd166', '#ffffff'], speed: [40, 130], life: [0.1, 0.25], size: [1, 2] });
  if (enemy.hp <= 0) this._killEnemy(enemy);
}
```

## 4. 加一个升级选项（三选一）

升级 = 选项数据 + 应用函数 + 展示。数据：

```js
export const UPGRADES = [
  { id: 'damage', name: '星屑强化', desc: '伤害 +10%', icon: 'weapon_star', rarity: 'common',
    apply: (run) => { run.damageMul *= 1.1; } },
  { id: 'haste', name: '星轨加速', desc: '冷却 -8%', icon: 'weapon_bolt', rarity: 'common',
    apply: (run) => { run.cooldownMul *= 0.92; } },
  { id: 'hp', name: '星核护盾', desc: '最大生命 +1', icon: 'heart', rarity: 'rare',
    apply: (run) => { run.maxHp += 1; run.hp = Math.min(run.maxHp, run.hp + 1); } },
  { id: 'orbit', name: '环绕星屑', desc: '获得环绕弹体', icon: 'weapon_orb', rarity: 'epic',
    apply: (run) => { run.orbits += 1; }, maxStacks: 2 },
];
```

抽取 3 个不重复选项，用 `game.rng.shuffle` 保证可复现：

```js
_rollUpgrades(count = 3) {
  const pool = UPGRADES.filter((up) => (this.stacks[up.id] || 0) < (up.maxStacks || 99));
  return this.rng.shuffle(pool).slice(0, count);
}
```

卡片 UI 用 `UI.panel / UI.text / UI.icon` 画，输入用 `game.input.pointer.justDown` + 命中矩形判定；
升级时暂停世界更新（`this.paused = true`），选完再继续。全套参考 stardust-survivors 的升级界面。

## 5. 加一个关卡 / 场景

```js
export class CaveScene extends Scene {
  enter() {
    this.time = 0;
    this.game.camera.snap(360, 480);
    this.game.audio.music('music_loop', { volume: 0.35 });
  }

  exit() {
    this.game.audio.stopMusic();
  }

  update(dt) {
    this.time += dt;
    // 只更新本关存在的东西
  }

  draw(r) {
    r.rect(0, 0, this.game.width, this.game.height, '#0a0c14');
    r.camera(this.game.camera, (rr) => {
      // 世界内容
    });
    UI.text(r, '洞窟 ' + Math.floor(this.time), 16, 28, { size: 14 });
  }
}

game.addScene('cave', (g) => new CaveScene(g));
game.setScene('cave');     // 切场景：旧 exit() → 新 enter()，并发 bus.emit('scene')
```

切场景时旧场景的定时器/音频/粒子要自己清理；`Game` 只负责调用 `exit/enter`。

## 6. 波次与难度曲线

波次是纯数据 + 时间轴。建议结构：

```js
export const WAVES = [
  { at: 0,  spawn: [{ kind: 'slime', count: 6, interval: 0.8 }] },
  { at: 15, spawn: [{ kind: 'slime', count: 8, interval: 0.6 }, { kind: 'moth', count: 3, interval: 1.2 }] },
  { at: 30, spawn: [{ kind: 'shell', count: 4, interval: 1.0 }], elite: 'slime_splitter', boss: null },
  { at: 60, boss: 'eye' },
];
```

难度参数建议：生成间隔随 `t` 收缩有下限；敌人属性按 `1 + t/60` 线性增长而不是指数；
每 60 秒一个精英/首领节点，方便截图记录进度。

## 7. 命名与资产键

- 内容 id：小写 + 下划线（`slime_splitter`），与帧名前缀一致最好记。
- 帧名以契约 §11 为准；新增帧遵循 `<类别>_<名字>_<序号>`。
- 音效名：`shoot / hit / enemy_die / pickup / levelup / hurt / boss_roar / ui_click / music_loop`。
- 玩家可见文字用中文，像素资产里只允许 ASCII（契约硬性规定）。

## 8. 内容验收清单

- [ ] 同 seed 两次运行结果一致（记录结束分数/时间）
- [ ] 新内容在 45–60fps 下不超预算（见 ARCHITECTURE 性能预算）
- [ ] 命中/受伤/死亡/拾取都有视觉或听觉反馈
- [ ] 数值改动只动数据表，场景逻辑无 diff
- [ ] 无头截图里新内容可见、不遮挡 HUD
- [ ] 手机竖屏 + 触摸操作可用

## 9. 内容/数值改动必须带数据与截图验收

内容/数值改动（新敌人、新武器、难度曲线、掉落率、AI 强度）不接受"感觉没问题"：

- **数据**：改前/改后都要有可对比数字——胜率/分数/时长/帧预算/相邻阶矩阵，附样本量与环境；样本 <30 只写方向、不下结论。
- **截图**：在 360×640 + 同 seed + 固定输入下出图，新内容可见、不被 HUD 遮挡、中文可读；感知类改动按 [ITERATION.md](./ITERATION.md) §10 的场景清单出图。
- **门禁**：AI/难度改动过校准与固定局面基线（口径见 docs/DIFFICULTY.md）；玩家数据按认真局口径分析（见 docs/TELEMETRY.md）。
- **记录**：调参记 configVersion/TUNING 的改前→改后；结论进 state/journal/retro，不只留在聊天里。
- 没有数据与截图的内容改动，不进入合并/发布流程。

## 10. 内容/叙事/音频生产线（v0.4）

新游戏/新章节开工前先读三份契约，并跑对应门禁：

| 内容 | 契约 | 门禁命令 |
| --- | --- | --- |
| 英雄 / 章节 / Boss / 成长 | [CONTENT-SCHEMA.md](./CONTENT-SCHEMA.md) | `node tools/content-check.mjs`（发布前加 `--strict`） |
| 剧情 / 演出 / 镜头 | [STORY-PIPELINE.md](./STORY-PIPELINE.md) | `node tools/story-check.mjs`（引用率 100%，无死代码） |
| 音乐 / 环境音 / 视频 | [AUDIO-VIDEO-PIPELINE.md](./AUDIO-VIDEO-PIPELINE.md) | `node tools/media-ingest.mjs --dry-run` → 去 dry-run 落盘 + 试听 |
| 美术 / 立绘 / 动画帧 | [ART-GENERATION.md](./ART-GENERATION.md) | `node tools/art-generate.mjs` → 生成 → `node tools/art-slice.mjs` → artkit review |

- 内容示例：`templates/game/src/content/*.example.js`（英雄/章节/成长/剧本），复制后改名再填。
- 角色机制必须互异（签名去重），每章必须有新机制；成长≥3 维且至少 2 维可见——这些由 content-check 判定。
- 叙事资产必须被剧本/界面引用；程序占位与无来源素材不得进入交付（PROVENANCE 门禁）。
