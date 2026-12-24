export function parseDevVarsValues(content: string): string[]
export function findLeakedSecretFiles(
  values: string[],
  files: Array<{ path: string; content: string }>,
): string[]
