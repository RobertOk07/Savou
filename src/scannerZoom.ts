export const ultraWideLens = 'AVCaptureDeviceTypeBuiltInUltraWideCamera';
export const wideLens = 'AVCaptureDeviceTypeBuiltInWideAngleCamera';

export function pinchMagnification(start: number, scale: number, hasUltraWide: boolean) {
  return Math.min(2, Math.max(hasUltraWide ? 0.5 : 1, start * scale));
}

export function scannerZoom(lens: string | undefined, magnification: number, maxPhysicalZoom: number) {
  const baseline = lens === ultraWideLens ? 0.5 : 1;
  const factor = Math.min(maxPhysicalZoom, Math.max(1, magnification / baseline));
  // The standalone iOS build's physical-lens prop maps 0...1 to 1...2.
  // On Android and virtual/default devices use the original normalized zoom.
  return lens ? factor - 1 : (factor - 1) * 0.2;
}
