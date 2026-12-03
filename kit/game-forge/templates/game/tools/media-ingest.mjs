#!/usr/bin/env node
// tools/media-ingest.mjs — 音频/视频媒体入库脚手架（零依赖）：
// tools/media-sources.json 媒体清单 → audiokit 解析/校验 → assets/audio、assets/video + PROVENANCE 草案 + project/audio/music.json。
//
// 用法:
//   node tools/media-ingest.mjs [--sources tools/media-sources.json] [--out project/audio]
//                              [--audio-dir assets/audio] [--video-dir assets/video]
//                              [--provenance project/assets/PROVENANCE.json]
//                              [--dry-run] [--json] [--help]
//
// 说明:
//   - 源文件缺失/格式或响度可疑只算 warning；manifest schema/场景校验错误才非零退出。
//   - 只复制媒体文件 + 写 music.json / video.json / PROVENANCE；不改 assets/dist、不构建。
//   - 退出码: 0 成功；1 参数/清单/schema/校验/写盘失败。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

const HELP = [
  'media-ingest — 媒体清单 → assets 入库 + music.json + PROVENANCE 草案',
  '',
  '用法: node tools/media-ingest.mjs [选项]',
  '',
  '选项:',
  '  --sources <path>     媒体清单（默认 tools/media-sources.json，回退到工具目录旁的模板清单）',
  '  --out <dir>          输出目录（默认 project/audio；写 music.json / video.json）',
  '  --audio-dir <dir>    音频落盘目录（默认 assets/audio）',
  '  --video-dir <dir>    视频落盘目录（默认 assets/video）',
  '  --provenance <path>  PROVENANCE 路径（默认 project/assets/PROVENANCE.json，与美术条目合并）',
  '  --dry-run            只打印计划，不复制文件、不写盘',
  '  --json               输出稳定 JSON（含 music / videos / provenance / validation / warnings）',
  '  --help               显示本帮助',
  '',
  '清单条目字段:',
  '  id, path              id 与源文件路径（path 相对清单文件）',
  '  kind                 music | ambience | sfx | video',
  '  scene                场景名（music/ambience 必填；与 chapters 的 bgm/ambience 对齐）',
  '  sourceType           original-work | ai-generated | commissioned | procedural-placeholder',
  '  license              授权说明（缺失只 warning，交付前必须补）',
  '  model/prompt/seed    AI 生成记录（可复盘）',
  '  volume/loop/fadeIn/fadeOut  播放参数（music/ambience 默认 loop=true）',
  '  note                 备注',
  '',
  '下一步: --dry-run 看缺口 → 补媒体文件与 license → 去掉 --dry-run 落盘 → 在场景里按 music.json 播放。',
].join('\n');

class CliError extends Error {}

function fail(message) {
  throw new CliError(message);
}

// 统一用 tools/lib/kit-deps.mjs 解析套件位置（pack 的 forge-kit / 相邻 game-forge / 本仓库模板内）。
import { importKit } from './lib/kit-deps.mjs';
async function loadAudiokit() {
  try {
    return await importKit('audiokit/index.mjs');
  } catch (error) {
    fail('无法加载 audiokit：' + error.message);
  }
}

const audiokit = await loadAudiokit();
const {
  AUDIOKIT_VERSION,
  buildAudioManifest,
  buildSceneAudioPlan,
  ingestAudio,
  ingestVideo,
  mergeAudioProvenance,
  summarizeAudioManifest,
  validateAudioManifest,
} = audiokit;

function parseArgs(argv) {
  const options = {
    sources: null,
    out: 'project/audio',
    audioDir: 'assets/audio',
    videoDir: 'assets/video',
    provenance: 'project/assets/PROVENANCE.json',
    dryRun: false,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }
    if (arg === '--dry-run') {
      options.dryRun = true;
      continue;
    }
    if (arg === '--json') {
      options.json = true;
      continue;
    }
    if (arg === '--sources' || arg === '--out' || arg === '--audio-dir' || arg === '--video-dir' || arg === '--provenance') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) fail(arg + ' 需要一个值');
      if (arg === '--sources') options.sources = value;
      else if (arg === '--out') options.out = value;
      else if (arg === '--audio-dir') options.audioDir = value;
      else if (arg === '--video-dir') options.videoDir = value;
      else options.provenance = value;
      i += 1;
      continue;
    }
    if (arg.startsWith('-')) fail('未知选项：' + arg + '（用 --help 查看用法）');
    fail('多余的参数：' + arg + '（media-ingest 不收位置参数）');
  }
  return options;
}

function defaultSourcesPath() {
  const local = resolve('tools/media-sources.json');
  if (existsSync(local)) return local;
  return join(HERE, 'media-sources.json');
}

function readJson(path, label) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    fail('读取' + label + '失败：' + path + '（' + error.message + '）');
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    fail(label + ' 不是合法 JSON：' + path + '（' + error.message + '）');
  }
}

function resolveSourcePath(sourcesPath, sourcePath) {
  const base = dirname(resolve(sourcesPath));
  if (sourcePath == null || String(sourcePath).trim() === '') return null;
  return resolve(base, sourcePath);
}

function buildReport(options) {
  const sourcesPath = options.sources ? resolve(options.sources) : defaultSourcesPath();
  if (!existsSync(sourcesPath)) fail('媒体清单不存在：' + sourcesPath + '（先准备 tools/media-sources.json）');
  const manifestJson = readJson(sourcesPath, '媒体清单');
  if (!manifestJson || typeof manifestJson !== 'object' || Array.isArray(manifestJson)) fail('媒体清单顶层必须是对象');
  const sourceEntries = Array.isArray(manifestJson.sources) ? manifestJson.sources : null;
  if (!sourceEntries) fail('媒体清单缺少 sources 数组');
  const requiredScenes = Array.isArray(manifestJson.scenes) ? manifestJson.scenes.map(String) : [];

  const warnings = [];
  const audioEntries = [];
  const videos = [];
  const provenanceEntries = [];
  const skipped = [];

  sourceEntries.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      fail('sources[' + index + '] 必须是对象');
    }
    const id = entry.id == null ? 'sources[' + index + ']' : String(entry.id);
    if (entry.kind === 'video') {
      const sourcePath = resolveSourcePath(sourcesPath, entry.path);
      if (!sourcePath) fail(id + ' 缺少 path');
      const result = ingestVideo({
        path: sourcePath,
        id: entry.id,
        scene: entry.scene,
        sourceType: entry.sourceType,
        license: entry.license,
        model: entry.model,
        prompt: entry.prompt,
        note: entry.note,
        createdAt: entry.createdAt,
        outDir: options.videoDir,
        dryRun: options.dryRun,
      });
      videos.push(result.video);
      provenanceEntries.push(result.provenance);
      warnings.push(...result.warnings);
      return;
    }
    const kind = entry.kind == null ? 'sfx' : String(entry.kind);
    if (!['music', 'ambience', 'sfx'].includes(kind)) {
      fail(id + ' 的 kind 非法：' + JSON.stringify(entry.kind) + '（可选 music/ambience/sfx/video）');
    }
    const sourcePath = resolveSourcePath(sourcesPath, entry.path);
    if (!sourcePath) fail(id + ' 缺少 path');
    const result = ingestAudio({
      path: sourcePath,
      id: entry.id,
      kind,
      sourceType: entry.sourceType,
      license: entry.license,
      model: entry.model,
      prompt: entry.prompt,
      seed: entry.seed,
      note: entry.note,
      createdAt: entry.createdAt,
      scene: entry.scene,
      volume: entry.volume,
      loop: entry.loop,
      fadeIn: entry.fadeIn,
      fadeOut: entry.fadeOut,
      outDir: options.audioDir,
      dryRun: options.dryRun,
    });
    audioEntries.push(result.entry);
    provenanceEntries.push(result.provenance);
    warnings.push(...result.warnings);
    if (!result.copied && !options.dryRun) skipped.push(result.entry.id);
  });

  let manifest;
  try {
    manifest = buildAudioManifest(audioEntries, { generatedAt: new Date().toISOString() });
  } catch (error) {
    fail('构建 music.json 失败：' + error.message);
  }
  const validation = validateAudioManifest({
    manifest,
    files: audioEntries.map((entry) => entry.file),
    requiredScenes,
  });
  warnings.push(...validation.warnings);

  let provenance = null;
  if (provenanceEntries.length > 0) {
    let existing = null;
    if (existsSync(options.provenance)) {
      try {
        existing = readJson(options.provenance, '已有 PROVENANCE');
      } catch (error) {
        warnings.push('已有 PROVENANCE 读取失败，将覆盖为新媒体条目：' + error.message);
        existing = null;
      }
    }
    try {
      provenance = mergeAudioProvenance(existing, provenanceEntries);
    } catch (error) {
      fail('生成 PROVENANCE 失败：' + error.message);
    }
  }

  const musicPath = join(options.out, 'music.json');
  const videoPath = join(options.out, 'video.json');
  if (!options.dryRun) {
    try {
      mkdirSync(options.out, { recursive: true });
      writeFileSync(musicPath, JSON.stringify(manifest, null, 2) + '\n');
      if (videos.length > 0) {
        writeFileSync(videoPath, JSON.stringify({ schemaVersion: 1, videos }, null, 2) + '\n');
      }
      if (provenance) {
        mkdirSync(dirname(options.provenance), { recursive: true });
        writeFileSync(options.provenance, JSON.stringify(provenance, null, 2) + '\n');
      }
    } catch (error) {
      fail('写盘失败：' + error.message);
    }
  }

  return {
    sourcesPath,
    dryRun: options.dryRun,
    musicPath,
    videoPath: videos.length > 0 ? videoPath : null,
    provenancePath: provenance ? options.provenance : null,
    music: manifest,
    videos,
    provenance,
    validation,
    warnings,
    skipped,
    summary: summarizeAudioManifest(manifest),
    scenePlan: buildSceneAudioPlan(manifest),
  };
}

function printText(report) {
  const lines = [];
  lines.push('[media] audiokit v' + AUDIOKIT_VERSION + ' · 清单 ' + report.sourcesPath);
  lines.push(
    '[media] tracks ' + report.summary.tracks + '（' + Object.entries(report.summary.byKind).map(([kind, count]) => kind + ' ' + count).join(' / ') + '）· videos ' + report.videos.length
  );
  if (report.summary.scenes.length > 0) lines.push('[media] 场景: ' + report.summary.scenes.join(', '));
  for (const [scene, plan] of Object.entries(report.scenePlan)) {
    const music = plan.music.map((track) => track.trackId + '（' + Math.round(track.fadeIn) + 'ms 淡入）').join(', ') || '无';
    const ambience = plan.ambience.map((track) => track.trackId).join(', ') || '无';
    lines.push('  - ' + scene + ': BGM ' + music + ' · 环境音 ' + ambience);
  }
  if (report.skipped.length > 0) lines.push('[media] 未复制（源文件缺失）: ' + report.skipped.join(', '));
  for (const warning of report.warnings) lines.push('[warn] ' + warning);
  for (const error of report.validation.errors) lines.push('[error] ' + error);
  if (report.validation.ok) lines.push('[media] 校验通过（errors 0 / warnings ' + report.validation.warnings.length + '）');
  if (report.dryRun) {
    lines.push('[media] dry-run：未写文件；去掉 --dry-run 将写入 ' + report.musicPath + (report.videoPath ? '、' + report.videoPath : '') + (report.provenancePath ? '、' + report.provenancePath : ''));
  } else {
    lines.push('[media] 已写入 ' + report.musicPath + (report.videoPath ? '、' + report.videoPath : '') + (report.provenancePath ? '、' + report.provenancePath : ''));
  }
  console.log(lines.join('\n'));
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(HELP);
    return 0;
  }
  const report = buildReport(options);
  if (options.json) console.log(JSON.stringify(report, null, 2));
  else printText(report);
  return report.validation.ok ? 0 : 1;
}

try {
  process.exitCode = main();
} catch (error) {
  if (error instanceof CliError) {
    console.error('[media] ' + error.message);
    process.exitCode = 1;
  } else {
    console.error('[media] 未预期错误：' + (error && error.stack ? error.stack : error));
    process.exitCode = 1;
  }
}
