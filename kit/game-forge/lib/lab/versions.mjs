export function versionOf(packageJson) {
  if (packageJson && typeof packageJson.version === 'string') return packageJson.version;
  return '0.0.0';
}

export function nodeMajor() {
  return String(process.versions.node.split('.')[0]);
}
