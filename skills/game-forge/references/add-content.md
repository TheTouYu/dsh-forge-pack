# 内容配方：敌人 / 武器 / 升级 / 关卡 / 波次

> 原则：**数据表 + 现有帧名 + 场景遍历**。加内容不改引擎；改引擎前先确认没有数据方案。
> 代码片段是模式示意，真实字段以所在游戏的 content 表为准。

## 0. 放在哪

| 内容 | 位置 |
| --- | --- |
| 敌人/武器/升级/波次数据 | 游戏仓库 `src/content/*.js` |
| 场景与结算 | 游戏仓库 `src/game/*.js` |
| 可复用的通用模式 | 本仓库 `examples/mini/scene.js` |
| 新增帧/音效 | 本仓库 `assetkit/`（见 asset-guide.md） |

## 1. 加敌人

```js
// src/content/enemies.js
export const ENEMIES = {
  slime: { name: '史莱姆', frames: ['slime_0', 'slime_1'], radius: 12, maxHp: 8,
           speed: 34, damage: 1, xp: 1, drop: 'gem_s', color: '#5ef2a0' },
  wisp:  { name: '光灵', frames: ['wisp_0', 'wisp_1'], radius: 16, maxHp: 14,
           speed: 48, damage: 2, xp: 3, drop: 'gem_m', color: '#a26bff',
           behavior: 'zigzag' },
};
```

场景里生成与更新：

```js
_spawnEnemy(kind, x, y) {
  const def = ENEMIES[kind];
  this.enemies.push({ kind, def, x, y, hp: def.maxHp, anim: this.rng.range(0, 2), hitFlash: 0 });
}

_updateEnemies(dt) {
  for (const enemy of this.enemies) {
    const angle = Math.atan2(this.player.y - enemy.y, this.player.x - enemy.x);
    const zigzag = enemy.def.behavior === 'zigzag' ? Math.sin(this.time * 4 + enemy.phase) * 0.6 : 0;
    enemy.x += Math.cos(angle + zigzag) * enemy.def.speed * dt;
    enemy.y += Math.sin(angle + zigzag) * enemy.def.speed * dt;
    enemy.anim += dt * 6;
    enemy.hitFlash = Math.max(0, enemy.hitFlash - dt);
  }
}
```

新增行为时加 `behavior` 字段 + 一个分支函数，不要复制整个敌人类。

## 2. 加武器

武器 = 冷却 + 弹体 + 命中结算 + 反馈。

```js
// src/content/weapons.js
export const WEAPONS = {
  star: { name: '星屑飞镖', frame: 'bullet_star', cooldown: 0.42, damage: 6,
          speed: 420, count: 1, spread: 0.12, pierce: 0, sound: 'shoot' },
  frost: { name: '霜环', frame: 'ring', cooldown: 1.6, damage: 4,
           speed: 180, count: 1, spread: 0, pierce: 99, sound: 'shoot', slow: 0.4 },
};
```

```js
_updateWeapon(dt) {
  this.weaponTimer -= dt;
  if (this.weaponTimer > 0) return;
  const def = WEAPONS[this.weapon];
  this.weaponTimer = def.cooldown * this.run.cooldownMul;

  const target = nearest(this.player.x, this.player.y, this.enemies, 560);
  if (!target) return;
  const base = Math.atan2(target.y - this.player.y, target.x - this.player.x);
  for (let i = 0; i < def.count; i += 1) {
    const spread = def.count === 1 ? 0 : (i - (def.count - 1) / 2) * def.spread;
    this.bullets.push({
      x: this.player.x, y: this.player.y - 8,
      vx: Math.cos(base + spread) * def.speed,
      vy: Math.sin(base + spread) * def.speed,
      damage: def.damage * this.run.damageMul, life: 1.4, frame: def.frame, pierce: def.pierce,
    });
  }
  this.game.audio.play(def.sound, { rate: 0.95 + this.rng.next() * 0.1 });
}
```

命中：用 `nearest` + `circleOverlap`（判定半径和视觉半径分开），命中后 `hitFlash` + 粒子 + 飘字 +（可选）震屏。

## 3. 加升级（三选一）

```js
export const UPGRADES = [
  { id: 'damage', name: '星屑强化', desc: '伤害 +10%', icon: 'weapon_star', apply: (run) => { run.damageMul *= 1.1; } },
  { id: 'haste',  name: '星轨加速', desc: '冷却 -8%',  icon: 'weapon_bolt', apply: (run) => { run.cooldownMul *= 0.92; } },
  { id: 'hp',     name: '星核护盾', desc: '最大生命 +1', icon: 'heart', apply: (run) => { run.maxHp += 1; run.hp += 1; }, maxStacks: 3 },
];
```

抽 3 个不重复选项（可复现）：`this.rng.shuffle(pool).slice(0, 3)`；用 `UI.panel/UI.text/UI.icon` 画卡片。
选中后调用 `apply`，再把 `stacks[id] += 1`；世界更新暂停到选择结束。

## 4. 加关卡 / 场景

```js
export class CaveScene extends Scene {
  enter() { this.time = 0; this.game.camera.snap(360, 480); this.game.audio.music('music_loop', { volume: 0.35 }); }
  exit()  { this.game.audio.stopMusic(); this.fx.clear(); }
  update(dt) { this.time += dt; }
  draw(r) {
    r.rect(0, 0, this.game.width, this.game.height, '#0a0c14');
    r.camera(this.game.camera, (rr) => { /* 世界 */ });
    UI.text(r, '洞窟 ' + Math.floor(this.time), 16, 28, { size: 14 });
  }
}
game.addScene('cave', (g) => new CaveScene(g));
game.setScene('cave');
```

切场景 = 旧 `exit()` → 新 `enter()` → `bus.emit('scene')`。定时器、音乐、粒子自己清理。

## 5. 波次与难度

```js
export const WAVES = [
  { at: 0,  spawn: [{ kind: 'slime', count: 6, interval: 0.8 }] },
  { at: 15, spawn: [{ kind: 'slime', count: 8, interval: 0.6 }, { kind: 'moth', count: 3, interval: 1.2 }] },
  { at: 30, spawn: [{ kind: 'shell', count: 4, interval: 1.0 }], elite: 'slime_splitter' },
  { at: 60, boss: 'eye' },
];
```

难度经验值：

- 生成间隔有下限（别小于 0.35s），数量随 `t` 缓涨；
- 属性成长用 `@1 + t/60`（线性），不要指数；
- 每 60s 一个精英/首领节点，正好对应一次截图验收点；
- 所有随机都走 `game.rng`，同 seed 的难度曲线可复现。

## 6. 反馈三件套

```js
this.fx.burst(x, y, { count: 12, colors: ['#ffd166', '#fff'], speed: [40, 160], shape: 'spark' });
this.float.add('+25', x, y - 10, { color: '#ffd166', size: 13 });
this.game.audio.play('pickup', { volume: 0.7 });
this.game.camera.shake(0.08);   // 小事件用很小值；受伤/死亡才用 0.4+
```

## 7. 数据改动验收

1. 只改数据表的一处，跑固定 seed 模拟（如 30s），记录结束分数/击杀数。
2. `node examples/mini/snapshot.mjs` 或游戏仓库自己的快照，确认视觉。
3. 数据 diff 与逻辑 diff 分开提交，方便回滚。
4. 平衡结论写进提交信息（改前/改后数字）。
