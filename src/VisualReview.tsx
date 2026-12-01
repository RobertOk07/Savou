import { useEffect, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { modelKey, type CatalogueProduct, type VisualCandidate } from './catalogue';
import { isFuelCategory } from './fuel';
import { useLocale } from './LocaleProvider';
import { confirmVisualCandidate } from './scan';
import { colors, fonts } from './theme';
import { feedback, MotionPressable } from './motion';

export function VisualReview({ candidates, onFallback, onConfirm }: {
  candidates: VisualCandidate[];
  onFallback: () => void;
  onConfirm: (product: CatalogueProduct) => void;
}) {
  const { t, formatValue } = useLocale();
  const fuel = candidates.some((candidate) => isFuelCategory(candidate.category));
  const [selected, setSelected] = useState<VisualCandidate>();
  const [code, setCode] = useState('');
  const [error, setError] = useState<'visualCodeMismatch' | 'visualLookupFailed'>();
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => {
    const request = active.current;
    active.current = null;
    request?.abort();
  }, []);

  async function verify() {
    if (!selected || active.current) return;
    if (![selected.model, ...(selected.aliases ?? [])].some((name) => modelKey(code) === modelKey(name))) {
      setError('visualCodeMismatch');
      return;
    }
    const request = new AbortController();
    active.current = request;
    const timer = setTimeout(() => request.abort(), 8_000);
    setError(undefined);
    setBusy(true);
    try {
      const product = await confirmVisualCandidate(selected, code, request.signal);
      if (request.signal.aborted || active.current !== request) return;
      feedback('success');
      onConfirm(product);
    } catch {
      if (active.current === request) setError('visualLookupFailed');
    } finally {
      clearTimeout(timer);
      if (active.current === request) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  function choose(candidate: VisualCandidate) {
    feedback('select');
    setSelected(candidate);
    setCode('');
    setError(undefined);
  }

  return <View style={styles.content}>
    <Text accessibilityRole="header" style={styles.title}>{t(selected ? fuel ? 'visualCheckVehicle' : 'visualVerifyTitle' : 'visualTitle')}</Text>
    <Text style={styles.hint}>{t(selected ? fuel ? 'visualVehicleCodeHelp' : 'visualCodeHelp' : fuel ? 'visualVehicleHelp' : 'visualHelp')}</Text>
    {selected ? <>
      <Text style={styles.model}>{selected.brand} {selected.commercial_name ?? selected.model}</Text>
      {selected.commercial_name && selected.commercial_name !== selected.model && <Text style={styles.hint}>{selected.model}</Text>}
      <TextInput accessibilityLabel={t(fuel ? 'visualModelNameOrCode' : 'visualModelCode')} placeholder={t(fuel ? 'visualModelNameOrCode' : 'visualModelCode')}
        placeholderTextColor={colors.muted} style={styles.input} autoCapitalize="characters" autoCorrect={false}
        maxLength={80} value={code} editable={!busy} returnKeyType="done" onSubmitEditing={() => void verify()}
        onChangeText={(value) => { setCode(value); setError(undefined); }} />
      {error && <Text accessibilityRole="alert" style={styles.hint}>{error === 'visualCodeMismatch'
        ? fuel ? t('visualVehicleMismatch') : t('visualSuffix', { code: selected.model })
        : t(error)}</Text>}
      <MotionPressable accessibilityRole="button" accessibilityState={{ disabled: busy, busy }} disabled={busy}
        style={styles.action} onPress={() => void verify()}>
        <Text style={styles.actionText}>{t(busy ? 'analysing' : 'visualVerify')}</Text>
      </MotionPressable>
      <Pressable accessibilityRole="button" disabled={busy} onPress={() => setSelected(undefined)} style={styles.textAction}>
        <Text style={styles.hint}>{t('visualBack')}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" disabled={busy} onPress={onFallback} style={styles.textAction}>
        <Text style={styles.hint}>{t('visualScanCode')}</Text>
      </Pressable>
    </> : candidates.map((candidate) =>
      <MotionPressable key={candidate.brand + candidate.model} style={styles.candidate} accessibilityRole="button"
        accessibilityLabel={`${candidate.brand} ${candidate.commercial_name ?? candidate.model}`} onPress={() => choose(candidate)}>
        <Image accessible={false} source={{ uri: candidate.image_url }} resizeMode="contain" style={styles.image} />
        <View style={styles.copy}>
          <Text style={styles.model}>{candidate.brand} {candidate.commercial_name ?? candidate.model}</Text>
          {candidate.commercial_name && candidate.commercial_name !== candidate.model && <Text style={styles.hint}>{candidate.model}</Text>}
          {typeof candidate.capacity_kg === 'number' && candidate.capacity_kg > 0 &&
            <Text style={styles.hint}>{t('washerCapacity')} · {formatValue(candidate.capacity_kg)} kg</Text>}
          {typeof candidate.refrigerator_l === 'number' && candidate.refrigerator_l > 0 &&
            <Text style={styles.hint}>{t('refrigeratorCapacity')} · {formatValue(candidate.refrigerator_l)} L</Text>}
          {typeof candidate.freezer_l === 'number' && candidate.freezer_l > 0 &&
            <Text style={styles.hint}>{t('freezerCapacity')} · {formatValue(candidate.freezer_l)} L</Text>}
        </View>
      </MotionPressable>)}
    {!selected && <Pressable accessibilityRole="button" onPress={onFallback} style={styles.textAction}>
      <Text style={styles.model}>{t('visualScanCode')}</Text>
    </Pressable>}
    {!selected && <MotionPressable accessibilityRole="button" style={[styles.candidate, styles.none]} onPress={onFallback}>
      <Text style={styles.model}>{t('visualNone')}</Text>
      <Text style={styles.hint}>{t(fuel ? 'vehicleScanTargets' : 'visualFallback')}</Text>
    </MotionPressable>}
  </View>;
}

const styles = StyleSheet.create({
  content: { gap: 12 },
  title: { color: colors.text, fontFamily: fonts.semibold, fontSize: 22 },
  hint: { color: colors.muted, fontFamily: fonts.regular, fontSize: 14, lineHeight: 20 },
  candidate: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.line,
    borderRadius: 14, padding: 9, gap: 12, minHeight: 60 },
  image: { width: 76, height: 72, borderRadius: 8, backgroundColor: colors.surface },
  copy: { flex: 1 },
  model: { color: colors.text, fontFamily: fonts.semibold, fontSize: 15, lineHeight: 21 },
  none: { flexDirection: 'column', alignItems: 'flex-start', padding: 12, gap: 2 },
  input: { color: colors.text, borderWidth: 1, borderColor: colors.line, borderRadius: 12,
    padding: 12, minHeight: 46, fontFamily: fonts.regular, fontSize: 16 },
  action: { backgroundColor: colors.lime, borderRadius: 12, alignItems: 'center', justifyContent: 'center',
    minHeight: 46, paddingHorizontal: 12 },
  actionText: { color: colors.background, fontFamily: fonts.semibold, fontSize: 15 },
  textAction: { minHeight: 44, justifyContent: 'center' },
});
