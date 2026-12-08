export interface ContrastResult {
  theme: string;
  pair: string;
  ratio: number;
}

export interface ContrastFailure extends ContrastResult {
  min: number;
}

export function verifyThemesContrast(
  cssText: string,
  requiredThemes?: string[],
): { results: ContrastResult[]; failures: ContrastFailure[] };
