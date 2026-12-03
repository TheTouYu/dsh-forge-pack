import { usageError } from './errors.mjs';

export function parseGlobal(argv) {
  const globals = { repo: null, json: false, quiet: false, help: false, version: false };
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--json') globals.json = true;
    else if (token === '--quiet' || token === '-q') globals.quiet = true;
    else if (token === '--help' || token === '-h') globals.help = true;
    else if (token === '--version' || token === '-v') globals.version = true;
    else if (token === '--repo' || token === '--project') globals.repo = argv[i + 1] ?? null, i += 1;
    else if (token.startsWith('--repo=')) globals.repo = token.slice(7);
    else if (token.startsWith('--project=')) globals.repo = token.slice(10);
    else rest.push(token);
  }
  return { globals, rest };
}

export function parseArgs(argv, spec = {}) {
  const booleans = spec.booleans || [];
  const aliases = spec.aliases || {};
  const multiples = spec.multiples || [];
  const options = {};
  const positional = [];

  const setValue = (name, value) => {
    if (multiples.includes(name)) {
      if (!Array.isArray(options[name])) options[name] = [];
      options[name].push(value);
      return;
    }
    options[name] = value;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--') {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (!token.startsWith('-')) {
      positional.push(token);
      continue;
    }
    let name;
    let inline = null;
    const eq = token.indexOf('=');
    if (token.startsWith('--') && eq > 2) {
      name = token.slice(2, eq);
      inline = token.slice(eq + 1);
    } else if (token.startsWith('--')) {
      name = token.slice(2);
    } else {
      const short = token.slice(1);
      name = aliases[short] || short;
    }
    name = aliases[name] || name;
    if (booleans.includes(name)) {
      if (inline !== null) throw usageError('参数 --' + name + ' 是开关，不接受值');
      options[name] = true;
      continue;
    }
    if (inline !== null) {
      setValue(name, inline);
      continue;
    }
    const next = argv[i + 1];
    if (next === undefined || (next.startsWith('--') && next.length > 2 && !booleans.includes(next.slice(2)))) {
      throw usageError('参数 --' + name + ' 需要一个值');
    }
    setValue(name, next);
    i += 1;
  }
  return { options, positional };
}

export function hasHelp(argv) {
  return argv.includes('--help') || argv.includes('-h');
}
