/**
 * Splits source code into lines numbered from 1, the same way the model
 * guardrail numbers evidence lines, so a TA's line N is the checker's line N.
 */
export function splitSourceLines(sourceCode: string): string[] {
  return sourceCode.split(/\r?\n/);
}
