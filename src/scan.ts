import { fetch } from 'expo/fetch';
import { isCatalogueProduct, type VisualCandidate } from './catalogue';
import { ScanError, retryAfterTime, scanErrorKey } from './scanCopy';
import type { ScanResult } from './scanResult';

const configuredUrl = process.env.EXPO_PUBLIC_SAVOU_API_URL?.trim();
const api = (__DEV__ ? configuredUrl || 'http://127.0.0.1:8000'
  : configuredUrl?.startsWith('https://') ? configuredUrl : undefined)?.replace(/\/$/, '');

export async function recognizeLabel(image: Uint8Array, signal: AbortSignal, visual = false, priceOnly = false): Promise<ScanResult> {
  if (!api) throw new ScanError('not_configured');
  const response = await fetch(`${api}/api/v1/scan`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/jpeg', ...(priceOnly ? { 'X-Savou-Price': '1' } : visual ? { 'X-Savou-Visual': '1' } : {}) },
    body: image.buffer instanceof ArrayBuffer && image.byteOffset === 0 && image.byteLength === image.buffer.byteLength
      ? image.buffer : Uint8Array.from(image).buffer,
    signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new ScanError(scanErrorKey(data?.detail?.code ?? (response.status === 429 ? 'scan_limit' : response.status === 413 ? 'image_too_large' : 'unknown')), retryAfterTime(response.headers.get('Retry-After')));
  if (data?.provider !== 'oracle_document_understanding' || !data.fields || typeof data.label_id !== 'string') {
    throw new ScanError('invalidResponse');
  }
  return data;
}

export async function confirmVisualCandidate(candidate: VisualCandidate, code: string, signal: AbortSignal) {
  if (!api) throw new ScanError('not_configured');
  const query = new URLSearchParams({ brand: candidate.brand, model: candidate.model, code });
  const response = await fetch(`${api}/api/v1/catalogue/confirm?${query}`, { signal });
  const data: unknown = await response.json();
  if (!response.ok || !isCatalogueProduct(data)) throw new ScanError('invalidResponse');
  return data;
}
