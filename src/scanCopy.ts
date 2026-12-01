const providerErrors = [
  'unsupported_image', 'image_too_large', 'invalid_image', 'ocr_unsupported', 'not_configured',
  'oracle_access', 'oracle_timeout', 'oracle_unreachable', 'scan_limit', 'upload_timeout',
  'oracle_busy', 'oracle_error',
] as const;

type ProviderError = typeof providerErrors[number];
export type ScanMessage = ProviderError | 'unknownError' | 'invalidResponse' | 'prepareFailed' |
  'networkFailed' | 'scanTimedOut' | 'permissionUnavailable' | 'cameraUnavailable' |
  'captureFailed' | 'libraryFailed' | 'noSupportedFields' | 'reopenScanner' |
  'scanFuelSpecs' | 'noPrice' | 'labelConflictsKept' | 'noNewSpecs';

export const scanErrorKey = (code: unknown): ProviderError | 'unknownError' =>
  providerErrors.find((key) => key === code) ?? 'unknownError';

export class ScanError extends Error {
  readonly code: ScanMessage;

  readonly retryAt?: number;

  constructor(code: ScanMessage, retryAt?: number) {
    super(code);
    this.code = code;
    this.retryAt = retryAt;
  }
}

export function retryAfterTime(header: string | null, now = Date.now()) {
  if (!header) return undefined;
  const value = /^\d+$/.test(header) ? now + Number(header) * 1000 : Date.parse(header);
  return Number.isFinite(value) && value > now ? value : undefined;
}
