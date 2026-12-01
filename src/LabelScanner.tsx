import AsyncStorage from '@react-native-async-storage/async-storage';
import { CameraView, useCameraPermissions, type LensInfo } from 'expo-camera';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { File, Paths } from 'expo-file-system';
import { useEffect, useRef, useState } from 'react';
import { GestureHandlerRootView, PinchGestureHandler, State } from 'react-native-gesture-handler';
import { ActivityIndicator, AppState, Image, Linking, Platform, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { isCategory } from './consumption';
import { isVisualCandidate } from './catalogue';
import { Icon, type IconName } from './graphics';
import { recognizeLabel } from './scan';
import { ScanError, type ScanMessage } from './scanCopy';
import { useLocale } from './LocaleProvider';
import type { ScanResult } from './scanResult';
import { colors, fonts } from './theme';
import { pinchMagnification, scannerZoom, ultraWideLens, wideLens } from './scannerZoom';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { contentIn, feedback, motionTiming, MotionPressable, Reveal } from './motion';
import { observeScannerCorrection, type AssistanceEvidence, type CorrectionRun, type ScannerCorrection } from './scannerAssistance';

const guidanceBuild = (Platform.OS === 'ios' || Platform.OS === 'android') && process.env.EXPO_PUBLIC_SAVOU_CAMERA_GUIDANCE !== '0';
const correctionCopy = {
  closer: 'guidanceCloser', steady: 'guidanceSteady', light: 'guidanceLight', farther: 'guidanceFarther',
  left: 'guidanceLeft', right: 'guidanceRight', up: 'guidanceUp', down: 'guidanceDown',
} as const satisfies Record<ScannerCorrection, string>;
type Guidance = ScannerCorrection | 'position' | 'ready' | 'tilted';
type GuidanceEvent = AssistanceEvidence & { status: Guidance };
const lensPreference = 'savou.scanner.lens';

type Photo = { uri: string; width: number; height: number };

function clearCachePhoto(uri?: string) {
  if (Platform.OS === 'web' || !uri?.startsWith(Paths.cache.uri)) return;
  try { new File(uri).delete(); } catch { /* The cache may already be cleaned. */ }
}

export function LabelScanner({ purpose, visual, fuelHint, priceOnly, independent, comparisonStep, onResult, onManual, onCancel }: {
  purpose: 'new' | 'label' | 'replace';
  visual: boolean;
  fuelHint?: boolean;
  priceOnly?: boolean;
  independent?: boolean;
  comparisonStep?: 0 | 1;
  onResult: (result: ScanResult) => ScanMessage | void;
  onManual: () => void;
  onCancel: () => void;
}) {
  const { t } = useLocale();
  const { height: windowHeight } = useWindowDimensions();
  const camera = useRef<CameraView>(null);
  const active = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const pickerOpen = useRef(false);
  const [selectingPhoto, setSelectingPhoto] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const [cameraEnabled, setCameraEnabled] = useState(Platform.OS !== 'web');
  const [asked, setAsked] = useState(false);
  const [ready, setReady] = useState(false);
  const [torch, setTorch] = useState(false);
  const [phase, setPhase] = useState<'capturing' | 'preparing' | 'analysing'>();
  const working = phase !== undefined;
  const [recoveryCategory, setRecoveryCategory] = useState<ScanResult['category']>();
  const [error, setError] = useState<ScanMessage>();
  const retryImage = useRef<Uint8Array | undefined>(undefined);
  const [retry, setRetry] = useState<{ until: number; expires: number; hasImage: boolean }>();
  const [now, setNow] = useState(Date.now);
  const cooldown = !!retry && now < retry.until;
  useEffect(() => {
    if (!retry) return;
    const tick = () => {
      const time = Date.now();
      setNow(time);
      if (time >= retry.expires) {
        retryImage.current = undefined;
        if (time >= retry.until) setRetry(undefined);
      }
    };
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [retry]);
  const canPreview = cameraEnabled && permission?.granted;
  const ios = Platform.OS === 'ios';
  const [guidance, setGuidance] = useState<Guidance>();
  const [correction, setCorrection] = useState<ScannerCorrection>();
  const [stillUri, setStillUri] = useState<string>();
  const correctionRun = useRef<CorrectionRun | undefined>(undefined);
  const cornerEmphasis = useSharedValue(0);
  const cornerStyle = useAnimatedStyle(() => ({ opacity: cornerEmphasis.value }));
  const guidanceExpiry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [foreground, setForeground] = useState(() => !AppState.currentState || AppState.currentState === 'active');
  const [lensTypes, setLensTypes] = useState<string[]>([]);
  const [lens, setLens] = useState<string>();
  const [activeLens, setActiveLens] = useState<string>();
  const [canUseTorch, setCanUseTorch] = useState(true);
  const [maxPhysicalZoom, setMaxPhysicalZoom] = useState(2);
  const [magnification, setMagnification] = useState(1);
  const [savedLens, setSavedLens] = useState<string | null>();
  const restored = useRef(false);
  const pinchStart = useRef(1);
  const hasUltraWide = lensTypes.includes(ultraWideLens);
  const switching = ios && Boolean(lens && activeLens !== lens);

  const followingGuidance = guidanceBuild && canPreview && ready && foreground && !working && !selectingPhoto && !switching && !priceOnly && !fuelHint;
  useEffect(() => {
    if (!guidanceBuild) return;
    const subscription = AppState.addEventListener('change', (state) => setForeground(state === 'active'));
    return () => { subscription.remove(); clearTimeout(guidanceExpiry.current); };
  }, []);
  useEffect(() => {
    clearTimeout(guidanceExpiry.current);
    setGuidance(undefined);
    correctionRun.current = undefined;
    setCorrection(undefined);
  }, [followingGuidance, lens]);
  const emphasiseCorners = followingGuidance && !error && guidance === 'ready';
  useEffect(() => {
    cornerEmphasis.value = withTiming(emphasiseCorners ? 1 : 0, motionTiming.content);
  }, [cornerEmphasis, emphasiseCorners]);
  const guidanceProps = guidanceBuild ? {
    ...(Platform.OS === 'android' ? { savouAssistance: !priceOnly && !fuelHint } : {}),
    savouGuidanceEnabled: followingGuidance,
    onSavouGuidance: ({ nativeEvent }: { nativeEvent: GuidanceEvent }) => {
      if (!followingGuidance || !mounted.current || active.current || pickerOpen.current) return;
      clearTimeout(guidanceExpiry.current);
      guidanceExpiry.current = setTimeout(() => {
        setGuidance(undefined);
        correctionRun.current = undefined;
        setCorrection(undefined);
      }, 850);
      const next = observeScannerCorrection(correctionRun.current, nativeEvent, performance.now());
      correctionRun.current = next.run;
      setCorrection(next.hint);
      setGuidance(nativeEvent.status);
    },
  } : {};
  function discoverLenses(lenses: LensInfo[]) {
    const types = lenses.map((item) => item.deviceType);
    setLensTypes((previous) => previous.join() === types.join() ? previous : types);
  }

  useEffect(() => {
    if (!ios) return;
    let current = true;
    AsyncStorage.getItem(lensPreference).catch(() => null).then((value) => {
      if (current) setSavedLens(value);
    });
    return () => { current = false; };
  }, [ios]);

  useEffect(() => {
    if (savedLens === undefined || !lensTypes.length || restored.current) return;
    restored.current = true;
    const preferred = lensTypes.includes(ultraWideLens) && savedLens === ultraWideLens
      ? ultraWideLens : lensTypes.includes(wideLens) ? wideLens : undefined;
    setLens(preferred);
    setMagnification(preferred === ultraWideLens ? 0.5 : 1);
  }, [lensTypes, savedLens]);

  function selectLens(next: string, value: number) {
    restored.current = true;
    setLens(next);
    setGuidance(undefined);
    setMagnification(value);
    void AsyncStorage.setItem(lensPreference, next).catch(() => {});
  }

  function pinch(scale: number) {
    if (working || switching) return;
    const next = pinchMagnification(pinchStart.current, scale, hasUltraWide);
    if (hasUltraWide && next < 0.98 && lens !== ultraWideLens) {
      selectLens(ultraWideLens, next);
    } else if (lens === ultraWideLens && next > 1.04 && lensTypes.includes(wideLens)) {
      selectLens(wideLens, next);
    } else {
      const minimum = lens === ultraWideLens ? 0.5 : 1;
      const max = minimum * (lens ? maxPhysicalZoom : 2);
      setMagnification(Math.round(Math.max(minimum, Math.min(max, next)) * 100) / 100);
    }
  }


  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; active.current?.abort(); retryImage.current = undefined; };
  }, []);

  useEffect(() => {
    if (cameraEnabled && permission && !permission.granted && permission.canAskAgain && !asked) {
      setAsked(true);
      void requestPermission().catch(() => setError('permissionUnavailable'));
    }
  }, [cameraEnabled, permission, asked, requestPermission]);

  async function process(photo?: Photo, ownsPhoto = false, controller = new AbortController()) {
    if (active.current && active.current !== controller) return;
    if (!mounted.current || controller.signal.aborted) { if (ownsPhoto) clearCachePhoto(photo?.uri); return; }
    active.current = controller;
    setPhase('preparing');
    setError(undefined);
    let prepared: string | undefined;
    let recoveryPhoto: string | undefined;
    let image = photo ? undefined : retryImage.current;
    retryImage.current = undefined;
    setRetry(undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let preparing = Boolean(photo);
    try {
      if (photo) {
        const context = ImageManipulator.manipulate(photo.uri);
        const longEdge = 1800;
        if (Math.max(photo.width, photo.height) > longEdge) {
          context.resize(photo.width >= photo.height ? { width: longEdge } : { height: longEdge });
        }
        const rendered = await context.renderAsync();
        const web = Platform.OS === 'web';
        for (const compress of [0.78, 0.64]) {
          clearCachePhoto(prepared);
          const data = await rendered.saveAsync({ compress, format: SaveFormat.JPEG, base64: web });
          prepared = data.uri;
          image = web && data.base64
            ? Uint8Array.from(atob(data.base64), (character) => character.charCodeAt(0))
            : await new File(data.uri).bytes();
          if (image.byteLength <= 320_000) break;
        }
      }
      if (!image?.byteLength) throw new ScanError('prepareFailed');
      preparing = false;
      if (controller.signal.aborted) return;
      const started = Date.now();
      timer = setTimeout(() => controller.abort(), 45_000);
      if (guidanceBuild) setStillUri(prepared);
      setPhase('analysing');
      let result = await recognizeLabel(image, controller.signal, visual, priceOnly);
      const reading = result.fields.energy;
      // Reserve a second admission only for a readable number on a standard label
      // whose unit or confidence remains unresolved after server-side recovery.
      if (photo && !priceOnly && !result.catalogue && !result.visual_candidates?.length
        && (result.category === 'washer' || result.category === 'refrigerator' || result.category === 'television')
        && reading?.needs_review && reading.normalized && !reading.alternatives?.length
        && Math.max(photo.width, photo.height) > 1800 && Date.now() - started < 5_000
        && !controller.signal.aborted) {
        const retryController = new AbortController();
        const abortRetry = () => retryController.abort();
        controller.signal.addEventListener('abort', abortRetry, { once: true });
        const retryTimer = setTimeout(abortRetry, 5_000);
        try {
          setPhase('preparing');
          const context = ImageManipulator.manipulate(photo.uri);
          const edge = Math.min(2200, Math.max(photo.width, photo.height));
          context.resize(photo.width >= photo.height ? { width: edge } : { height: edge });
          const web = Platform.OS === 'web';
          const retry = await (await context.renderAsync()).saveAsync({ compress: 0.85, format: SaveFormat.JPEG, base64: web });
          recoveryPhoto = retry.uri;
          const detail = web && retry.base64
            ? Uint8Array.from(atob(retry.base64), (character) => character.charCodeAt(0))
            : await new File(retry.uri).bytes();
          if (!retryController.signal.aborted && detail.byteLength <= 480_000) {
            setPhase('analysing');
            const recovered = await recognizeLabel(detail, retryController.signal, false, false);
            const next = recovered.fields.energy;
            if (recovered.category === result.category && next && !next.needs_review
              && next.normalized === reading.normalized && (!reading.unit || reading.unit === next.unit)
              && (!result.fields.energy_profile?.normalized
                || result.fields.energy_profile.normalized === recovered.fields.energy_profile?.normalized)) {
              result = recovered;
            }
          }
        } catch {
          // A rejected recovery attempt leaves the first result available.
        } finally {
          clearTimeout(retryTimer);
          controller.signal.removeEventListener('abort', abortRetry);
        }
      }
      if (mounted.current && !controller.signal.aborted) {
        setRecoveryCategory(result.category);
        if (result.status === 'no_supported_fields' && !priceOnly && !fuelHint && !isCategory(result.category) && !result.catalogue && !(Array.isArray(result.visual_candidates) && result.visual_candidates.some(isVisualCandidate))) {
          setError('noSupportedFields');
        } else {
          const message = onResult(result);
          if (message) setError(message);
          else feedback('success');
        }
      }
    } catch (problem) {
      if (mounted.current) {
        const message = controller.signal.aborted ? 'scanTimedOut'
          : problem instanceof ScanError ? problem.code : preparing ? 'prepareFailed' : 'networkFailed';
        setError(message);
        const recoverable = ['scanTimedOut', 'networkFailed', 'oracle_timeout', 'oracle_unreachable', 'oracle_busy',
          'oracle_error', 'ocr_unsupported', 'upload_timeout', 'scan_limit', 'unknownError'].includes(message);
        if (image && recoverable) {
          const time = Date.now();
          const until = problem instanceof ScanError ? problem.retryAt ?? time : time;
          const expires = time + 120_000;
          const hasImage = until < expires;
          retryImage.current = hasImage ? image : undefined;
          setNow(time);
          setRetry({ until, expires, hasImage });
        }
      }
    } finally {
      clearTimeout(timer);
      clearCachePhoto(prepared);
      clearCachePhoto(recoveryPhoto);
      if (ownsPhoto) clearCachePhoto(photo?.uri);
      if (active.current === controller) active.current = null;
      if (mounted.current) {
        setStillUri(undefined);
        setPhase(undefined);
      }
    }
  }

  async function capture() {
    if (!camera.current || !ready || switching || cooldown || active.current || pickerOpen.current) return;
    const controller = new AbortController();
    active.current = controller;
    setError(undefined);
    setPhase('capturing');
    feedback('capture');
    try {
      const photo = await camera.current.takePictureAsync({ quality: 0.9, shutterSound: false });
      if (!photo) throw new Error();
      await process(photo, true, controller);
    } catch {
      active.current = null;
      if (mounted.current && !controller.signal.aborted) { setPhase(undefined); setError('captureFailed'); }
    }
  }

  async function choosePhoto() {
    if (active.current || pickerOpen.current || cooldown) return;
    pickerOpen.current = true;
    setSelectingPhoto(true);
    try {
      const selection = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
      if (!selection.canceled) await process(selection.assets[0], false);
    } catch {
      if (mounted.current) setError('libraryFailed');
    } finally {
      pickerOpen.current = false;
      if (mounted.current) setSelectingPhoto(false);
    }
  }

  function cancel() {
    active.current?.abort();
    retryImage.current = undefined;
    onCancel();
  }

  const native = Platform.OS !== 'web';
  const recognitionMiss = error === 'noSupportedFields' || error === 'noNewSpecs' || error === 'scanFuelSpecs';
  const powerPlate = recoveryCategory && ['air_fryer', 'kettle', 'microwave', 'toaster', 'fan', 'heater'].includes(recoveryCategory);
  const recoveryHint = fuelHint || error === 'scanFuelSpecs' ? 'recoveryVehicle'
    : powerPlate ? 'recoveryPower'
    : recoveryCategory === 'washer' ? 'recoveryWasher'
    : recoveryCategory === 'television' ? 'recoveryTelevision'
    : 'recoveryLabel';
  const visibleCorrection = followingGuidance && (!error || recognitionMiss) ? correction : undefined;
  const previewHeight = Math.min(500, Math.max(260, Math.round(windowHeight * 0.53)));
  const labRecoveryHint = visibleCorrection ? correctionCopy[visibleCorrection]
    : recoveryCategory === 'washer' ? 'guidanceRetryWasher' : 'guidanceRetryLabel';
  const phaseCopy = phase === 'capturing' ? 'capturing' : phase === 'preparing' ? 'preparingPhoto' : 'analysing';
  const showingStill = guidanceBuild && working && !!stillUri;
  const title = independent ? t('scan') : purpose === 'label' ? t('scanAnother') : purpose === 'replace' ? t('scanReplacement') : comparisonStep !== undefined ? t(comparisonStep === 0 ? 'scanFirstProduct' : 'scanSecond') : t('scan');
  return <ScrollView scrollEnabled={native} style={native && styles.scroll} contentContainerStyle={[styles.screen, native && styles.nativeScreen]}>
    <View style={styles.header}>
      <IconAction icon="close" label={t('cancelScanning')} onPress={cancel} />
      <Text accessibilityRole="header" style={styles.title}>{title}</Text>
      {native && canPreview && canUseTorch ? <IconAction icon="flash" label={torch ? t('torchOff') : t('torchOn')}
        selected={torch} disabled={working || switching} onPress={() => { feedback('select'); setTorch(!torch); }} /> : <View style={styles.iconButton} />}
    </View>
    <View style={[canPreview ? styles.preview : styles.message, native && styles.nativePreview, guidanceBuild && canPreview && { flex: 0, height: previewHeight }]}>
      {canPreview ? <>
        <GestureHandlerRootView style={StyleSheet.absoluteFill}>
          <PinchGestureHandler enabled={native && ready && !working}
            onHandlerStateChange={({ nativeEvent }) => {
              if (nativeEvent.state === State.ACTIVE) pinchStart.current = magnification;
            }}
            onGestureEvent={({ nativeEvent }) => pinch(nativeEvent.scale)}>
            <View collapsable={false} style={StyleSheet.absoluteFill}>
              <CameraView {...guidanceProps} ref={camera} style={StyleSheet.absoluteFill} facing="back" selectedLens={lens}
                zoom={native ? scannerZoom(lens, magnification, lens ? maxPhysicalZoom : 2) : 0}
                enableTorch={torch && (phase === undefined || phase === 'capturing')}
                onCameraReady={() => {
                  setReady(true);
                  if (ios) void camera.current?.getAvailableLensesAsync()
                    .then((available) => { if (mounted.current && available.length) discoverLenses(available); }).catch(() => {});
                }}
                onAvailableLensesChanged={(event) => {
                  if (!ios) return;
                  discoverLenses(event.lenses);
                  const info = event as typeof event & {
                    activeDeviceType?: string; canUseTorch?: boolean; maxPhysicalZoom?: number;
                  };
                  if (info.activeDeviceType !== undefined) setActiveLens(info.activeDeviceType);
                  if (info.canUseTorch !== undefined) setCanUseTorch(info.canUseTorch);
                  if (info.maxPhysicalZoom !== undefined) setMaxPhysicalZoom(info.maxPhysicalZoom);
                }}
                onMountError={() => {
                  setCameraEnabled(false);
                  setReady(false);
                  setError('cameraUnavailable');
                }} />
            </View>
          </PinchGestureHandler>
        </GestureHandlerRootView>
        {ios && hasUltraWide && lensTypes.includes(wideLens) && ready && !working && <View style={styles.lenses}>
          {[ultraWideLens, wideLens].map((option) => {
            const wide = option === wideLens;
            const selected = option === lens || (!lens && wide);
            const value = selected ? magnification : wide ? 1 : 0.5;
            const display = Number(value.toFixed(2)).toLocaleString(t('scannerZoomLocale'), { maximumFractionDigits: 2 });
            return <MotionPressable key={option} accessibilityRole="button"
              accessibilityLabel={t(wide ? 'scannerWideLens' : 'scannerUltraWideLens')}
              accessibilityValue={{ text: `${display}×` }} accessibilityState={{ selected, disabled: switching }}
              disabled={switching} style={[styles.lens, selected && styles.lensSelected]}
              onPress={() => { feedback('select'); selectLens(option, wide ? 1 : 0.5); }}>
              <Text style={[styles.label, selected && styles.lensTextSelected]}>{display}×</Text>
            </MotionPressable>;
          })}
        </View>}
        <View pointerEvents="none" style={styles.frame}>
          <Corners neutral={guidanceBuild} />
          {guidanceBuild && <Animated.View style={[StyleSheet.absoluteFill, cornerStyle]}><Corners /></Animated.View>}
        </View>
      </> : !working && !recognitionMiss && <Text style={styles.hint}>{!native ? t('cameraOrUpload') : t('cameraAccess')}</Text>}
      {showingStill && <Animated.View entering={contentIn} pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Image source={{ uri: stillUri }} accessible={false} style={StyleSheet.absoluteFill} resizeMode="cover" />
      </Animated.View>}
      {working && <View style={[StyleSheet.absoluteFill, styles.progressOverlay, showingStill && styles.stillScrim]}>
        <Reveal><View style={showingStill ? styles.processingCard : styles.progressContent}>
          <ActivityIndicator color={colors.lime} />
          <Text accessibilityLiveRegion="polite" accessibilityRole="alert" style={styles.hint}>{t(phaseCopy)}</Text>
        </View></Reveal>
      </View>}
    </View>
    {canPreview && !recognitionMiss && <Text style={[styles.hint, working && styles.controlsHidden]}
      accessibilityElementsHidden={working} importantForAccessibility={working ? 'no-hide-descendants' : 'auto'}>
      {t(visibleCorrection ? correctionCopy[visibleCorrection] : priceOnly ? 'priceScanTarget' : fuelHint ? 'vehicleScanTargets' : guidanceBuild ? 'guidancePosition' : purpose === 'label' ? 'frameLabel' : 'frameEnergy')}
    </Text>}
    {recognitionMiss ? <Reveal><View style={styles.progressContent}>
      <Text accessibilityRole="alert" style={styles.title}>{t('recoveryTitle')}</Text>
      <Text style={styles.hint}>{t(followingGuidance ? labRecoveryHint : recoveryHint)}</Text>
    </View></Reveal> : !!error && <Reveal><Text accessibilityRole="alert" style={styles.hint}>{t(error)}</Text></Reveal>}
    {cooldown && <Text style={styles.hint}>{t('scanRetryWait', { seconds: Math.ceil((retry.until - now) / 1000) })}</Text>}
    {retry?.hasImage && now < retry.expires && <Action label={t('retryPhoto')} primary
      disabled={working || cooldown} onPress={() => void process()} />}
    <View style={[styles.actionGroup, working && (guidanceBuild ? styles.dim : styles.controlsHidden)]} pointerEvents={working ? 'none' : 'auto'}
      accessibilityElementsHidden={working} importantForAccessibility={working ? 'no-hide-descendants' : 'auto'}>
      {native && canPreview ? <View style={styles.controls}>
        <IconAction icon="photo" label={t('choosePhoto')} disabled={working || cooldown} onPress={() => void choosePhoto()} />
        <MotionPressable accessibilityRole="button" accessibilityLabel={t('capture')} accessibilityState={{ disabled: !ready || switching || working || cooldown }}
          disabled={!ready || switching || working || cooldown} onPress={() => void capture()} style={[styles.shutter, !ready && styles.dim]}>
          <View style={styles.shutterFill} />
        </MotionPressable>
        <View style={styles.iconButton} />
      </View> : <>
        {canPreview ? <Action label={t('capture')} onPress={() => void capture()} primary disabled={!ready || switching || working || cooldown} />
          : (!native && !cameraEnabled || permission?.canAskAgain) && <Action label={t('useCamera')} primary disabled={working} onPress={() => {
            if (cameraEnabled) void requestPermission().catch(() => setError('permissionUnavailable'));
            else setCameraEnabled(true);
          }} />}
        {native && permission && !permission.granted && !permission.canAskAgain && <Action
          label={t('cameraSettings')} onPress={() => void Linking.openSettings().catch(() => setError('permissionUnavailable'))} />}
        <Action label={native ? t('choosePhoto') : t('uploadLabel')} disabled={working || cooldown} onPress={() => void choosePhoto()} />
      </>}
      <MotionPressable accessibilityRole="button" disabled={working} onPress={onManual} style={styles.manual}>
        <Text style={styles.manualLabel}>{t('manual')}</Text>
      </MotionPressable>
    </View>
  </ScrollView>;
}

function Corners({ neutral = false }: { neutral?: boolean }) {
  const line = neutral && styles.neutralCorner;
  return <>
    <View style={[styles.corner, line, styles.topLeft]} /><View style={[styles.corner, line, styles.topRight]} />
    <View style={[styles.corner, line, styles.bottomLeft]} /><View style={[styles.corner, line, styles.bottomRight]} />
  </>;
}

function IconAction({ icon, label, onPress, selected, disabled = false }: {
  icon: IconName; label: string; onPress: () => void; selected?: boolean; disabled?: boolean;
}) {
  return <MotionPressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected, disabled }} disabled={disabled} onPress={onPress}
    style={styles.iconButton}>
    <Icon name={icon} color={selected ? colors.lime : colors.text} />
  </MotionPressable>;
}

function Action({ label, onPress, primary = false, disabled = false }: {
  label: string; onPress: () => void; primary?: boolean; disabled?: boolean;
}) {
  return <MotionPressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={[styles.button, primary && styles.primary, disabled && styles.dim]}>
    <Text style={[styles.label, primary && styles.dark]}>{label}</Text>
  </MotionPressable>;
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  screen: { gap: 12, paddingVertical: 12 },
  nativeScreen: { flexGrow: 1, paddingHorizontal: 18 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  iconButton: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  actionGroup: { gap: 12 },
  controlsHidden: { opacity: 0 },
  progressOverlay: { justifyContent: 'center', padding: 16, borderRadius: 14, backgroundColor: '#101110E8' },
  stillScrim: { justifyContent: 'flex-end', backgroundColor: '#10111026' },
  processingCard: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12,
    minHeight: 54, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 13, borderWidth: 1,
    borderColor: colors.line, backgroundColor: '#101110F0' },
  progressContent: { gap: 12 },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-evenly', paddingTop: 4 },
  shutter: { width: 70, height: 70, borderRadius: 35, borderWidth: 2, borderColor: colors.text, padding: 5 },
  shutterFill: { flex: 1, borderRadius: 32, backgroundColor: colors.text },
  neutralCorner: { borderColor: '#F4F5EFAD' },
  manual: { minHeight: 48, justifyContent: 'center', alignItems: 'center' },
  manualLabel: { color: colors.muted, fontFamily: fonts.medium, fontSize: 13 },
  title: { color: colors.text, fontFamily: fonts.bold, fontSize: 17, flex: 1, textAlign: 'center' },
  hint: { color: colors.text, fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, textAlign: 'center' },
  preview: { height: 300, maxWidth: 620, borderRadius: 18, overflow: 'hidden', backgroundColor: colors.surface },
  nativePreview: { flex: 1, minHeight: 260, maxWidth: 620, width: '100%', alignSelf: 'center' },
  lenses: { position: 'absolute', bottom: 14, alignSelf: 'center', flexDirection: 'row', gap: 3,
    padding: 3, backgroundColor: '#101110D9', borderRadius: 25 },
  lens: { minWidth: 48, height: 44, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center', borderRadius: 22 },
  lensSelected: { backgroundColor: colors.surface },
  lensTextSelected: { color: colors.lime },
  frame: { position: 'absolute', top: '14%', bottom: '14%', left: '12%', right: '12%' },
  corner: { position: 'absolute', width: 28, height: 28, borderColor: colors.lime },
  topLeft: { top: 0, left: 0, borderTopWidth: 2, borderLeftWidth: 2, borderTopLeftRadius: 8 },
  topRight: { top: 0, right: 0, borderTopWidth: 2, borderRightWidth: 2, borderTopRightRadius: 8 },
  bottomLeft: { bottom: 0, left: 0, borderBottomWidth: 2, borderLeftWidth: 2, borderBottomLeftRadius: 8 },
  bottomRight: { bottom: 0, right: 0, borderBottomWidth: 2, borderRightWidth: 2, borderBottomRightRadius: 8 },
  message: { minHeight: 120, padding: 16, gap: 12, borderRadius: 14, justifyContent: 'center', backgroundColor: colors.surface },
  button: { minHeight: 48, borderWidth: 1, borderColor: colors.line, borderRadius: 9, alignItems: 'center', justifyContent: 'center', padding: 10 },
  primary: { backgroundColor: colors.lime, borderColor: colors.lime },
  label: { color: colors.text, fontFamily: fonts.semibold },
  dark: { color: colors.background },
  dim: { opacity: 0.55 },
});
