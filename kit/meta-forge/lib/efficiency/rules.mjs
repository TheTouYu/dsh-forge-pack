import { normalizeSpace } from '../core/util.mjs';

// 工具调用效率（TCE）确定性规则表。契约：contracts/FORMATS.md §19；口径：ADR-0010 / spec/12-tool-efficiency.md。
// 12 类按数组顺序匹配（先命中先归类）；repeat（重复命令家族）不是分类，由 detectRepeatFamilies 单独识别，
// 报告 findings 里用 code='repeat-family' 表达。

export const SHELL_TOOLS = ['ops_bash', 'bash', 'pwsh'];
export const DEFAULT_SLOW_MS = 5000;
export const REPEAT_FINDING_CODE = 'repeat-family';

// 测量命令（measurement）：本项目效率工具自身的调用（metaf eff ...）。仪器不得观测自己：
// 报告仍透明计入 summary，但判定基数 basis、findings、repeats 与趋势分类剔除它们（FORMATS §19.2）。
export const MEASUREMENT_PATTERNS = [
  /^(?:npx\s+)?metaf\s+eff\b/i,
  /^(?:node|npx)\s+(?:"[^"]*metaf\.mjs"|'[^']*metaf\.mjs'|\S*metaf\.mjs)\s+eff\b/i,
  /^npm\s+run\s+metaf(?:\s+--)?\s+eff\b/i
];

// 按 ; && || | 换行 切段（与 shell 语句边界同口径；引号内的分隔符不追求精确，判定只多不少）。
function commandSegments(command) {
  return String(command == null ? '' : command).split(/;|&&|\|\||\||\r?\n/);
}

// 任一段以本项目效率工具开头即算测量命令（允许 cd X &&、node 绝对/相对路径前缀）。
// 必须不命中 npm test、node --test test/eff-*.test.js、grep ... bin/metaf.mjs、metaf status。
export function isMeasurementCommand(command) {
  const text = String(command == null ? '' : command);
  if (!text.trim()) return false;
  for (const segment of commandSegments(text)) {
    const token = segment.trim();
    if (!token) continue;
    for (const pattern of MEASUREMENT_PATTERNS) {
      if (pattern.test(token)) return true;
    }
  }
  return false;
}

// repeat-family 不是分类（不进 CLASSES），但趋势/计划同样按 0.5 目标判收敛。
export const REPEAT_TARGET_REDUCTION = 0.5;

export const CLASSES = [
  {
    code: 'powershell',
    title: 'PowerShell 包装',
    patterns: [/\bpowershell(?:\.exe)?\b/i, /\bpwsh\b/i, /\.ps1\b/i, /^\s*get-[a-z]+\b/i, /\binvoke-expression\b/i],
    recommendation: '能用 bash/Node 一步完成的不要绕 PowerShell；必须用时非交互 -NoProfile 并限制输出',
    structuralFix: '把 PowerShell 调用替换为等价 bash/Node 命令（仓库约定 MSYS bash），保留可复跑的 .sh/.mjs 脚本',
    acceptance: '7 天内 PowerShell 包装调用下降 ≥80%，或登记例外',
    template: "bash -lc \"grep -rn 关键字 <dir> | head -20\"  # 替代 Get-ChildItem -Recurse/Select-String；确需 pwsh 时加 -NoProfile 且只输出必要字段",
    targetReduction: 0.8,
    kind: 'tool-choice',
    savingsFactor: 0.6,
    ownerHint: 'agent'
  },
  {
    code: 'test-suite',
    title: '完整测试/验收套件',
    patterns: [
      /\b(?:npm|pnpm|yarn)\s+(?:run\s+)?test\b/i,
      /\bnode\s+--test\b/i,
      /\b(?:pytest|jest|vitest|mocha|rspec)\b/i,
      /\bgo\s+test\b/i,
      /\bcargo\s+test\b/i,
      /\bctest\b/i,
      /\bdotnet\s+test\b/i,
      /\b(?:npm|pnpm|yarn)\s+run\s+verify\b/i
    ],
    recommendation: '优先跑受影响子集/定向用例；同一 suite 一轮只跑一次并复用 TAP/证据；需要全量时后台跑',
    structuralFix: '把该命令纳入 evidence 复用/定向选择；连续重复时改跑受影响子集（node --test <files>），全量放后台',
    acceptance: '7 天内该类阻塞时间下降 ≥50%，或登记例外',
    template: "node --test test/<受影响文件>.test.js  # 定向子集；全量单次并放后台：ops_bash run_in_background → job_output(wait:true)",
    targetReduction: 0.5,
    kind: 'reuse',
    savingsFactor: 0.5,
    ownerHint: 'project'
  },
  {
    code: 'build-compile',
    title: '构建/编译',
    patterns: [
      /\b(?:npm|pnpm|yarn)\s+(?:run\s+)?build\b/i,
      /\btsc\b/i,
      /\bwebpack\b/i,
      /\brollup\b/i,
      /\besbuild\b/i,
      /\bcargo\s+build\b/i,
      /\bgo\s+build\b/i,
      /\bcmake\b/i,
      /\bmsbuild\b/i,
      /\bdotnet\s+build\b/i,
      /\bgradle\b/i,
      /\bmvn\b/i,
      /^\s*make\b/i
    ],
    recommendation: '构建纳入后台或增量缓存；连续构建先复用上一次产物哈希',
    structuralFix: '启用增量构建/缓存，把构建固定在验收流水线中单次执行，并用产物哈希作为证据',
    acceptance: '7 天内构建阻塞时间下降 ≥40%，或登记例外',
    template: "npm run build  # 单次执行；放后台：ops_bash run_in_background → job_output(wait:true)；产物哈希作证据",
    targetReduction: 0.4,
    kind: 'reuse',
    savingsFactor: 0.5,
    ownerHint: 'project'
  },
  {
    code: 'network-fetch',
    title: '网络抓取/下载',
    patterns: [
      /\bcurl\b/i,
      /\bwget\b/i,
      /\bgit\s+(?:clone|fetch|pull|push)\b/i,
      /\binvoke-webrequest\b/i,
      /\b(?:irm|iwr)\b/i,
      /\baria2c\b/i,
      /\bscp\b/i,
      /\brsync\b/i
    ],
    recommendation: '网络请求加超时与重试上限；结果落盘复用，避免同轮重复抓取',
    structuralFix: '把远端结果落盘/缓存为证据（含时间戳与 ETag），后续轮次读本地缓存；大下载后台执行',
    acceptance: '7 天内网络阻塞时间下降 ≥40%，或登记例外',
    template: "curl -fsSL --max-time 30 <url> -o /tmp/<name>.json  # 落盘带时间戳复用；大下载放后台：run_in_background",
    targetReduction: 0.4,
    kind: 'tool-choice',
    savingsFactor: 0.4,
    ownerHint: 'agent'
  },
  {
    code: 'git-history',
    title: 'Git 历史查询',
    patterns: [/\bgit\s+(?:log|show|diff|blame|reflog|rev-list|shortlog)\b/i],
    recommendation: '限制 git 输出（-n/--oneline/-U0/路径过滤），只取需要的一段',
    structuralFix: '固定查询模板：git log --oneline -n 20、git diff --stat、git show <hash>:<file>；按需分页',
    acceptance: '7 天内 git 历史类阻塞时间下降 ≥60%，或登记例外',
    template: "git log --oneline -n 20 -- <path>  # 或 git diff --stat / git show <hash>:<file>",
    targetReduction: 0.6,
    kind: 'scope',
    savingsFactor: 0.7,
    ownerHint: 'agent'
  },
  {
    code: 'server-foreground',
    title: '前台常驻服务',
    patterns: [
      /\b(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:dev|start|serve)\b/i,
      /\bvite(?:\s|$)/i,
      /\bnext\s+dev\b/i,
      /\bnodemon\b/i,
      /\bhttp\.server\b/i,
      /\b(?:uvicorn|gunicorn)\b/i,
      /\bflask\s+run\b/i,
      /\bserve\b/i
    ],
    recommendation: '常驻服务一律后台启动（run_in_background），用日志/健康检查一次性确认就绪',
    structuralFix: '服务类命令固定后台化：启动 → 日志确认端口就绪 → 结束；禁止前台阻塞等待服务退出',
    acceptance: '7 天内前台常驻命令为 0，或登记例外',
    template: "ops_bash run_in_background: npm run dev  # 启动后看日志确认端口就绪即结束，禁止前台等退出",
    targetReduction: 0.85,
    kind: 'background',
    savingsFactor: 0.85,
    ownerHint: 'agent'
  },
  {
    code: 'wait-poll',
    title: '等待/轮询循环',
    patterns: [
      /^\s*(?:sleep|start-sleep|watch)\b/i,
      /\bwhile\s+(?:true|:)/i,
      /\buntil\b/i,
      /\bsleep\s+\d+/i,
      /\buntil\s+[^\n]*(?:curl|check|ready|healthy)/i,
      /\bfor\s+\w+\s+in\s+[^\n]*\bdo\s+sleep\b/i,
      /\b(?:curl|invoke-webrequest|iwr)\b[^|]*(?:health|ready|poll)\b/i
    ],
    recommendation: '把 sleep/轮询改成后台 job 注册 + 完成事件通知，或单次带超时的检查',
    structuralFix: '用后台执行 + 完成事件替代轮询：run_in_background 启动 → job_output(wait:true) 一次收口；确需轮询时设固定短超时与退避',
    acceptance: '7 天内 wait-poll 类阻塞时间下降 ≥50%，或登记例外',
    template: "ops_bash run_in_background: <长命令> → job_output({job_id, wait:true})  # 一次收口替代 sleep/轮询",
    targetReduction: 0.5,
    kind: 'background',
    savingsFactor: 0.9,
    ownerHint: 'agent'
  },
  {
    code: 'unbounded-scan',
    title: '无界扫描',
    patterns: [
      /^\s*(?:grep|rg)\b/i,
      /\bgrep\b[^|\n]*\s-[a-zA-Z]*[rR]\b/i,
      /\bfind\s+[^\n]*\s-(?:name|iname|type|path|newer)\b/i,
      /\bget-childitem\b[^|\n]*-recurse\b/i,
      /\bdir\s+\/s\b/i,
      /\bfindstr\s+\/s\b/i,
      /^\s*tree\b/i,
      /\bdu\s+-a\b/i,
      /\bls\s+-R\b/i
    ],
    recommendation: '先限定目录/文件类型/深度再扫；大仓库用 rg 且限制 max-count',
    structuralFix: '给扫描命令加范围（目录/glob/深度/max-count），把结果落盘作为证据供后续复用',
    acceptance: '7 天内扫描类阻塞时间下降 ≥50%，或登记例外',
    template: "rg -n -g '!node_modules' -g '!.git' -m 20 \"关键字\" lib/  # 限定目录/glob/max-count",
    targetReduction: 0.5,
    kind: 'scope',
    savingsFactor: 0.5,
    ownerHint: 'agent'
  },
  {
    code: 'file-dump',
    title: '文件整份输出',
    patterns: [
      /^\s*cat\b/i,
      /\|\s*(?:head|tail)\b/i,
      /^\s*(?:head|tail)\b/i,
      /^\s*sed\s+-n\b/i,
      /^\s*type\s+/i,
      /\bget-content\b/i,
      /^\s*more\b/i,
      /^\s*less\b/i
    ],
    recommendation: '先用 grep -n 定位再按行号读片段（head/tail/sed -n），单次输出 ≤200 行',
    structuralFix: '把「定位 + 片段读取」固化为一步：grep -n 关键字 → sed -n “a,bp”；大文件先 wc -l 再切片',
    acceptance: '7 天内整份输出类阻塞时间下降 ≥50%，或登记例外',
    template: "grep -n \"关键字\" <file> | head -20  # 再 sed -n \"A,Bp\" <file>；或 read 工具 offset/limit（单次 ≤200 行）",
    targetReduction: 0.5,
    kind: 'tool-choice',
    savingsFactor: 0.6,
    ownerHint: 'agent'
  },
  {
    code: 'python-script',
    title: 'Python 脚本',
    patterns: [/^\s*python3?(?:\.exe)?\b/i, /\bpy\s+-3\b/i, /\.py\b/i, /\bpip\s+(?:install|download)\b/i, /\buv\s+run\b/i],
    recommendation: 'Python 脚本默认后台跑并把结果落盘；一次性数据任务优先复用产物',
    structuralFix: 'Python 脚本后台化 + 结果落盘；把重复数据任务固化为带参数的可复用脚本',
    acceptance: '7 天内 Python 类阻塞时间下降 ≥40%，或登记例外',
    template: "ops_bash run_in_background: python3 tools/<task>.py > /tmp/<task>.log 2>&1 → job_output(wait:true)  # 结果落盘复用",
    targetReduction: 0.4,
    kind: 'scope',
    savingsFactor: 0.4,
    ownerHint: 'agent'
  },
  {
    code: 'long-node-script',
    title: '长时 Node 脚本',
    patterns: [/^\s*(?:node|tsx|ts-node|bun)\s/i],
    recommendation: '脚本默认后台运行；脚本内部加进度日志与超时；验收用产物哈希而非重复跑',
    structuralFix: '长脚本固定后台化 + 进度/产物落盘；把一次长跑拆成可复用的证据步骤',
    acceptance: '7 天内前台长 Node 脚本阻塞时间下降 ≥40%，或登记例外',
    template: "ops_bash run_in_background: node scripts/<task>.mjs > /tmp/<task>.log 2>&1 → job_output(wait:true)  # 产物落盘复用",
    targetReduction: 0.4,
    kind: 'scope',
    savingsFactor: 0.4,
    ownerHint: 'agent'
  },
  {
    code: 'other',
    title: '其他命令',
    patterns: [],
    recommendation: '人工复核 top 命令，判断是否可后台化或收窄范围',
    structuralFix: '逐条复核 top 慢命令：能后台的登记后台模式，能收窄的改写；无法优化的登记例外并说明原因',
    acceptance: 'top 慢命令在 7 天内完成逐条复核并登记结论',
    template: "metaf eff top --n 10  # 逐条复核；能后台的改 run_in_background，无法优化的登记 project/efficiency/exceptions.json（reason/owner/since）",
    targetReduction: 0.3,
    kind: 'exceptions',
    savingsFactor: 0.2,
    ownerHint: 'agent'
  }
];

export const CLASS_BY_CODE = Object.freeze(Object.fromEntries(CLASSES.map((entry) => [entry.code, entry])));
export const CLASS_CODES = CLASSES.map((entry) => entry.code);

export function isShellTool(tool) {
  return SHELL_TOOLS.includes(String(tool || ''));
}

// 契约 FORMATS §19.1：shell 记录 = tool 属于 ops_bash|bash|pwsh 或 jobKind 为 bash|pwsh。
export function isShellRecord(record) {
  if (!record || typeof record !== 'object') return false;
  if (isShellTool(record.tool)) return true;
  const kind = String(record.jobKind || '');
  return kind === 'bash' || kind === 'pwsh';
}

export function getClass(code) {
  return CLASS_BY_CODE[code] || CLASS_BY_CODE.other;
}

// 命令归一化：用于重复家族识别（不是分类）。保留管道结构，替换路径/数字/长参数等易变部分。
export function normalizeCommand(command) {
  let text = String(command == null ? '' : command).replace(/\r\n?/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  // 绝对路径归一（保留相对路径，便于按文件/目录区分家族）
  text = text.replace(/\b[A-Za-z]:[\\/][^\s'"|;>&]*/g, '<path>');
  text = text.replace(/(^|[\s'"=])\/[^\s'"|;>&]+/g, '$1<path>');
  // 长十六进制（hash/commit）
  text = text.replace(/\b[0-9a-f]{8,}\b/gi, 'H');
  // 纯数字参数（保留 2>&1 这类重定向）
  text = text.replace(/(?<![>&])\b\d+\b(?![>&])/g, 'N');
  // 很长的引号参数（内联脚本/JSON）
  text = text.replace(/'[^']{24,}'|"[^"]{24,}"/g, '<arg>');
  return normalizeSpace(text);
}

// 分类：按 CLASSES 顺序取第一个命中；空命令或无命中归 other（永不返回 null）。
export function classifyCommand(command) {
  const text = String(command == null ? '' : command);
  if (!text.trim()) return CLASS_BY_CODE.other;
  for (const entry of CLASSES) {
    if (entry.code === 'other') continue;
    for (const pattern of entry.patterns) {
      if (pattern.test(text)) return entry;
    }
  }
  return CLASS_BY_CODE.other;
}

// 记录级分类：非 shell 记录返回 null（契约 FORMATS §19.1：分类只对 shell 记录）。
export function classifyRecord(record) {
  if (!isShellRecord(record)) return null;
  return classifyCommand(record.command || '');
}

export function estimateSavingsMs(classEntry, blockedMs) {
  const ms = Number(blockedMs);
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  const factor = Number(classEntry && classEntry.savingsFactor);
  const safe = Number.isFinite(factor) && factor > 0 && factor <= 1 ? factor : 0.2;
  return Math.round(ms * safe);
}

function seconds(ms) {
  return Math.round(ms / 1000);
}

// 重复命令家族：只收 count >= repeatMinCount 且累计 blockedMs >= slowMs 的家族（口径同 FORMATS §19.2）。
export function detectRepeatFamilies(records, options = {}) {
  const repeatMinCount = Number.isFinite(options.repeatMinCount) && options.repeatMinCount > 0 ? Math.floor(options.repeatMinCount) : 3;
  const slowMs = Number.isFinite(options.slowMs) && options.slowMs > 0 ? options.slowMs : DEFAULT_SLOW_MS;
  const families = new Map();
  for (const record of records || []) {
    if (!isShellRecord(record)) continue;
    const normalized = normalizeCommand(record.command);
    if (!normalized) continue;
    let family = families.get(normalized);
    if (!family) {
      family = { normalizedCommand: normalized, sampleCommand: record.command || '', count: 0, blockedMs: 0, slowCount: 0 };
      families.set(normalized, family);
    }
    const blocked = Number(record.blockedMs) || 0;
    family.count += 1;
    family.blockedMs += blocked;
    if (blocked >= slowMs) family.slowCount += 1;
    // 用最慢的一条命令原文作为 sample（可复现的代表样本）
    if (blocked >= (Number(family.sampleBlockedMs) || 0)) {
      family.sampleBlockedMs = blocked;
      family.sampleCommand = record.command || family.sampleCommand;
    }
  }
  const out = [];
  for (const family of families.values()) {
    if (family.count < repeatMinCount) continue;
    if (family.blockedMs < slowMs) continue;
    out.push({
      normalizedCommand: family.normalizedCommand,
      sampleCommand: String(family.sampleCommand || '').slice(0, 4000),
      count: family.count,
      blockedMs: family.blockedMs,
      slowCount: family.slowCount,
      hint: '重复 ' + family.count + ' 次、累计 ' + seconds(family.blockedMs) + 's；建议合并为一次批处理或在证据复用中缓存结果'
    });
  }
  out.sort((a, b) => b.blockedMs - a.blockedMs || b.count - a.count || a.normalizedCommand.localeCompare(b.normalizedCommand));
  return out;
}
