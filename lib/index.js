// dsh-forge-pack: a DSH plugin (Cordis bundle) that registers the two Forge
// skills into the host skill registry. The packed toolkits stay in this
// package; the injected environment section tells the agent where they are.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'dsh-forge-pack'

const PACK_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

const SKILLS = [
  { id: 'meta-forge', env: 'skill-env-meta-forge.md' },
  { id: 'game-forge', env: 'skill-env-game-forge.md' },
  { id: 'qianxing-forge', env: 'skill-env-qianxing-forge.md' },
]

/** Split a SKILL.md into frontmatter fields and body (no YAML dependency). */
export function parseSkillFile(raw) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw)
  if (!match) return { meta: {}, body: raw }
  const meta = {}
  for (const line of match[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line)
    if (!kv) continue
    let value = kv[2].trim()
    if (value.length >= 2) {
      const first = value[0]
      if ((first === '"' && value.endsWith('"')) || (first === "'" && value.endsWith("'"))) {
        value = value.slice(1, -1)
      }
    }
    meta[kv[1]] = value
  }
  return { meta, body: raw.slice(match[0].length) }
}

/** Build the skill definition registered for one packed skill. */
export function buildSkill(item, packRoot = PACK_ROOT) {
  const dir = join(packRoot, 'skills', item.id)
  const file = join(dir, 'SKILL.md')
  const { meta, body } = parseSkillFile(readFileSync(file, 'utf8'))
  const env = readFileSync(join(packRoot, 'lib', item.env), 'utf8')
    .split('{{FORGE_PACK_ROOT}}').join(packRoot)
  return {
    name: meta.name,
    description: meta.description,
    ...(meta.whenToUse ? { whenToUse: meta.whenToUse } : {}),
    content: body.trimEnd() + '\n\n---\n\n' + env.trim() + '\n',
    source: 'dsh-forge-pack',
    path: file,
    resourceBase: { kind: 'directory', path: dir },
  }
}

export function apply(ctx) {
  ctx.inject(['skills'], (ctx) => {
    for (const item of SKILLS) {
      ctx.skills.register(buildSkill(item))
    }
  })
}
