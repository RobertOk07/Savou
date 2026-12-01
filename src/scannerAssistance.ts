// Consumer hints are deliberately stricter than native advisory states.
export type ScannerCorrection = 'closer' | 'steady' | 'light' | 'farther' | 'left' | 'right' | 'up' | 'down';

export type AssistanceEvidence = {
  status: string;
  box?: { x: number; y: number; width: number; height: number };
  details?: Record<string, unknown>;
};

export type CorrectionRun = { hint: ScannerCorrection; startedAt: number; lastAt: number; samples: number };

export function observeScannerCorrection(previous: CorrectionRun | undefined, event: AssistanceEvidence, now: number) {
  const hint = actionableCorrection(event);
  if (!hint) return {};
  const run = previous?.hint === hint && now - previous.lastAt <= 750
    ? { ...previous, lastAt: now, samples: previous.samples + 1 }
    : { hint, startedAt: now, lastAt: now, samples: 1 };
  return { run, hint: run.samples >= 3 && now - run.startedAt >= 850 ? hint : undefined };
}

function actionableCorrection({ status, details, box }: AssistanceEvidence): ScannerCorrection | undefined {
  if (!details || details.candidate !== status) return undefined;
  const measured = (key: string) => typeof details[key] === 'number' ? details[key] : undefined;
  if (status === 'light' && details.stage === 'quality' && (measured('light') ?? 1) < 0.27) return status;
  if (status === 'steady' && details.stage === 'tracking' && (measured('motion') ?? 0) >= 0.18) return status;
  if (status === 'closer' && details.stage === 'quality' && (measured('fill') ?? 1) < 0.22) return status;
  if (!box || details.stage !== 'quality') return undefined;
  const nearLeft = box.x <= 0.02;
  const nearRight = box.x + box.width >= 0.98;
  const nearTop = box.y <= 0.02;
  const nearBottom = box.y + box.height >= 0.98;
  if (status === 'right' && nearLeft || status === 'left' && nearRight
    || status === 'down' && nearTop || status === 'up' && nearBottom) return status;
  if (status === 'farther' && (nearLeft && nearRight || nearTop && nearBottom)) return status;
  return undefined;
}
