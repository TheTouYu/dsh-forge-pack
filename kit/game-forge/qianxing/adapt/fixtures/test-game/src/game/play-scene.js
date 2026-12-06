// 夹具占位：只用来给 HUD/存档/遥测关键词扫描提供文本，不参与运行。
export function drawHUD(ctx) {
  // HUD: 血条 / 分数 / 波次 / 技能冷却
  return { hp: 95, score: 0, wave: 0 };
}

export function saveProgress() {
  localStorage.setItem('qx-fixture-save', 'v1');
}
