import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, useFonts } from '@expo-google-fonts/inter';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { type ComponentRef, useEffect, useRef, useState } from 'react';
import { Image, Keyboard, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import Animated, { cancelAnimation, ReduceMotion, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { CompareProductsIllustration, CostChart, HomeSymbol, Icon, type IconName } from './graphics';
import { applianceCategories, effectiveUsage, energyLabels, isCategory, isEnergyUnit, usesOperatingTime, type ApplianceCategory } from './consumption';
import { fuelAssumptions, isFuelCategory, isFuelUnit, petrolReference, validFuelValue } from './fuel';
import { colors, fonts } from './theme';
import { AnimatedAmount, contentIn, feedback, MotionPressable, motionTiming, Reveal, screenEntrance, sectionLayout, type Direction } from './motion';
import { cebResidentialSchedule, defaultElectricity, domesticTariffs, householdBaseline, type DomesticTariff, type ElectricityAssumptions } from './electricity';
import { languageNames, languages, type MessageKey } from './i18n';
import { useLocale } from './LocaleProvider';
import { LabelScanner } from './LabelScanner';
import { consumerProduct, decodeShoppingSession, emptyShoppingSession, encodeShoppingSession, saveResult, vehiclesEnabled, type ShoppingMode } from './shoppingSession';
import { VisualReview } from './VisualReview';
import { isCatalogueProduct, isVisualCandidate, type CatalogueProduct, type VisualCandidate } from './catalogue';
import { applyCatalogueScan, applyPriceScan, applyScan, type ScanResult } from './scanResult';
import {
  analyseProduct, canonicalNumber, compareDraft, comparisonDestination, displayEnergyProfile, confirmedIdentity, confirmedNumber, confirmProductField, emptyDraft, emptyProduct,
  fieldKeys, hasMeaningfulDraft, openEditor, parseLocalNumber,
  productName as identifyProduct, removeProduct, saveEditor, setProductField, textOf,
  type Draft, type FieldKey, type Product,
} from './productDraft';

type Screen = 'home' | 'empty' | 'scan' | 'edit' | 'analysis' | 'results' | 'savings';
type Journey = ShoppingMode | 'pendingCompare';
type ScanTarget = { index: 0 | 1; kind: 'new' | 'label' | 'replace'; from: Screen; returnMode?: Journey; independent?: boolean; price?: boolean; confirmReplacement?: boolean; labelOnly?: boolean; fuelHint?: boolean };
type Input = ComponentRef<typeof TextInput>;
type Confirmation = { title: string; detail: string; action: string; run: () => void };
type FieldError = 'chooseFuelCategory' | 'needFuelOrPrice' | 'invalidFuel' | 'numberAmbiguous' | 'invalidEnergy' | 'invalidCapacity' | 'invalidPrice' | 'confirmLabel' | 'needEnergyOrPrice';
type Errors = Partial<Record<FieldKey, FieldError>>;

const storageKey = 'savou.shopping-session.v1';
const legacyStorageKey = 'savou.consumer-draft.v1';
const consumerCategories = applianceCategories.filter((category) => vehiclesEnabled || !isFuelCategory(category));
const consumerCatalogueRecord = (record: { category?: ApplianceCategory }) => vehiclesEnabled || !isFuelCategory(record.category);
const allOptionalFields = ['name', 'brand', 'model', 'capacity', 'rating', 'refrigerator_capacity', 'freezer_capacity', 'water'] as const;
const numericFields = ['energy', 'price', 'capacity', 'refrigerator_capacity', 'freezer_capacity', 'water'] as const;
const fieldLabels = {
  hdr_energy: 'energy', energy_profile: 'displayMode', water: 'waterPerCycle', energy: 'energy', price: 'priceInput', name: 'name',
  brand: 'brand', model: 'model', capacity: 'capacity', rating: 'rating',
  refrigerator_capacity: 'refrigeratorCapacity', freezer_capacity: 'freezerCapacity',
} as const satisfies Record<FieldKey, MessageKey>;

function PriceCardOutline({ active }: { active: boolean }) {
  const opacity = useSharedValue(0);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (active && !reduced) {
      opacity.value = withRepeat(withSequence(
        withDelay(2000, withTiming(0.42, { duration: 750, reduceMotion: ReduceMotion.System })),
        withTiming(0, { duration: 900, reduceMotion: ReduceMotion.System }),
      ), -1, false, undefined, ReduceMotion.System);
    }
    return () => { cancelAnimation(opacity); opacity.value = 0; };
  }, [active, opacity, reduced]);
  const fade = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return <Animated.View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={[styles.priceCardOutline, fade]} />;
}

function wrapModelName(name: string) {
  return name.replace(/[^\s-]{13,}/gu, (word) => word.replace(/(.{8})(?=.)/gu, '$1\u200b'));
}

function Button({ label, icon, onPress, primary = false }: {
  label: string; icon?: IconName; onPress: () => void; primary?: boolean;
}) {
  return (
    <MotionPressable accessibilityRole="button" onPress={onPress}
      style={[styles.button, primary && styles.primary]}>
      <Text style={[styles.buttonLabel, primary && styles.primaryLabel]}>{label}</Text>
      {icon && <Icon name={icon} size={19} color={primary ? colors.background : colors.text} />}
    </MotionPressable>
  );
}

function Disclosure({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const rotation = useSharedValue(90);
  useEffect(() => { rotation.value = withTiming(open ? -90 : 90, motionTiming.content); }, [open, rotation]);
  const chevron = useAnimatedStyle(() => ({ transform: [{ rotate: `${rotation.value}deg` }] }));
  return <Animated.View layout={sectionLayout} style={styles.disclosure}>
    <MotionPressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen((value) => !value)}
      style={styles.disclosureButton}>
      <Text style={[styles.rowTitle, styles.grow]}>{label}</Text>
      <Animated.View style={chevron}><Icon name="chevron" size={18} /></Animated.View>
    </MotionPressable>
    {open && <Reveal>{children}</Reveal>}
  </Animated.View>;
}

function Field({ label, value, onChange, placeholder, numeric, error, onSubmit, inputRef, next, autoFocus }: {
  label: string; value: string; onChange: (value: string) => void; placeholder?: string; numeric?: boolean;
  error?: string; onSubmit?: () => void; inputRef?: (ref: Input | null) => void; next?: boolean; autoFocus?: boolean;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={[styles.inputBox, error && styles.invalidInput]}>
        <TextInput autoFocus={autoFocus} ref={inputRef} accessibilityLabel={label} value={value} onChangeText={onChange}
          placeholder={placeholder} placeholderTextColor={colors.muted} selectionColor={colors.lime}
          keyboardType={numeric ? 'decimal-pad' : 'default'} maxLength={numeric ? 24 : 80}
          returnKeyType={next ? 'next' : 'done'} onSubmitEditing={onSubmit}
          keyboardAppearance="dark"
          submitBehavior={next ? 'submit' : 'blurAndSubmit'}
          style={[styles.input, numeric && styles.numeric]} />
      </View>
      {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    </View>
  );
}

function Options({ values, selected, onSelect, horizontal = false }: {
  values: readonly { label: string; value: string }[]; selected: string; onSelect: (value: string) => void; horizontal?: boolean;
}) {
  return <View style={[styles.periodOptions, horizontal && styles.horizontalOptions]}>
    {values.map(({ label, value }) => <MotionPressable key={value} accessibilityRole="button"
      accessibilityState={{ selected: value === selected }} onPress={() => { if (value !== selected) { feedback('select'); onSelect(value); } }}
      style={[styles.periodOption, horizontal && styles.horizontalOption, value === selected && styles.periodSelected]}>
      <Text style={[styles.periodLabel, value === selected && styles.accent]}>{label}</Text>
    </MotionPressable>)}
  </View>;
}

function NumberChoices({ options, onSelect, currency }: {
  options: [number, number]; onSelect: (value: number) => void; currency?: boolean;
}) {
  const { t, exactMoney, formatValue } = useLocale();
  return <View style={styles.field}>
    <Text style={styles.hint}>{t('confirmNumber')}</Text>
    <View style={styles.resultActions}>{options.map((value) => <Button key={value}
      label={t('useValue', { value: currency ? exactMoney(value) : formatValue(value) })} onPress={() => onSelect(value)} />)}</View>
  </View>;
}

function ProductReview({ product, index, replace, rename, focusedFuel, onChange, onSave }: {
  product: Product; index: number; replace: boolean; rename: boolean; focusedFuel: boolean; onChange: (product: Product) => void; onSave: (product: Product) => void;
}) {
  const { t, exactMoney } = useLocale();
  const category = product.category ?? 'refrigerator';
  const fuelProduct = isFuelCategory(category) || isFuelUnit(product.energyUnit);
  const optionalFields = allOptionalFields.filter((key) => category === 'washer'
    ? key !== 'refrigerator_capacity' && key !== 'freezer_capacity'
    : key !== 'water' && (category === 'refrigerator' || !['capacity', 'refrigerator_capacity', 'freezer_capacity'].includes(key)));
  const [details, setDetails] = useState(rename);
  const [changeCategory, setChangeCategory] = useState(false);
  const relevantUnits = fuelProduct ? ['litres_per_100km', 'km_per_litre']
    : category === 'washer' ? ['hundred_cycles', 'cycle', 'year', 'month']
      : category === 'television' ? ['thousand_hours', 'watts', 'year', 'month']
        : product.category === 'refrigerator' ? ['year', 'month'] : ['watts', 'year', 'month', 'thousand_hours'];
  const [errors, setErrors] = useState<Errors>({});
  const inputs = useRef<Partial<Record<FieldKey, Input>>>({});
  const focus = (key: FieldKey) => {
    if (!inputs.current[key] && optionalFields.some((field) => field === key)) {
      setDetails(true);
      requestAnimationFrame(() => inputs.current[key]?.focus());
    } else inputs.current[key]?.focus();
  };

  function save() {
    const next: Errors = {};
    for (const key of numericFields) {
      if (product.fields[key]?.status === 'unconfirmed') continue;
      const parsed = parseLocalNumber(textOf(product, key));
      if (parsed.kind === 'ambiguous') next[key] = 'numberAmbiguous';
      if (parsed.kind === 'invalid' || (parsed.kind === 'number' && key !== 'price' && parsed.value <= 0)) {
        next[key] = key === 'energy' ? (fuelProduct ? 'invalidFuel' : 'invalidEnergy')
          : key !== 'price' ? 'invalidCapacity' : 'invalidPrice';
      }
    }
    if (isFuelUnit(product.energyUnit) && !isFuelCategory(product.category)) next.energy = 'chooseFuelCategory';
    if (confirmedNumber(product, 'energy') === undefined && (focusedFuel || confirmedNumber(product, 'price') === undefined)) {
      const first = focusedFuel || product.fields.energy?.status === 'unconfirmed' ? 'energy'
        : product.fields.price?.status === 'unconfirmed' ? 'price' : 'energy';
      next[first] ??= product.fields[first]?.status === 'unconfirmed' ? 'confirmLabel'
        : fuelProduct ? 'needFuelOrPrice' : 'needEnergyOrPrice';
    }
    setErrors(next);
    const first = fieldKeys.find((key) => next[key]);
    if (first) {
      focus(first);
      return;
    }
    Keyboard.dismiss();
    onSave(product);
  }

  function renderField(key: FieldKey, next?: FieldKey) {
    const numeric = numericFields.some((field) => field === key);
    const text = textOf(product, key);
    const parsed = numeric ? parseLocalNumber(text) : undefined;
    const field = product.fields[key];
    return <View key={key} style={styles.field}>
      <Field label={t(key === 'energy' && fuelProduct ? 'fuelUse' : key === 'capacity' && category === 'washer' ? 'washerCapacity' : fieldLabels[key])} value={text}
        placeholder={key === 'energy' ? (fuelProduct ? t(product.energyUnit === 'km_per_litre' ? 'fuelExampleKm' : 'fuelExampleLitres') : ['year', 'month'].includes(product.energyUnit) ? t('energyExample') : t(energyLabels[product.energyUnit])) : t('optional')}
        numeric={numeric} error={errors[key] && t(errors[key])} next={Boolean(next)} onSubmit={rename ? () => { Keyboard.dismiss(); onSave(product); } : next ? () => focus(next) : save}
        autoFocus={rename && key === 'name'} inputRef={(ref) => { if (ref) inputs.current[key] = ref; else delete inputs.current[key]; }}
        onChange={(value) => {
          setErrors((current) => ({ ...current, [key]: undefined }));
          onChange(setProductField(product, key, value));
        }} />
      {field?.source.kind === 'document' && field.status === 'unconfirmed' && <View style={styles.field}>
        <Text style={styles.hint}>{t('checkLabel')}</Text>
        {field.status === 'unconfirmed' && !field.unitUncertain && !field.options?.length && (numeric ? parsed?.kind === 'number' && (key === 'price' || parsed.value > 0) : Boolean(text.trim())) &&
          <Button label={t('confirmValue')} onPress={() => {
            setErrors((current) => ({ ...current, [key]: undefined }));
            onChange(confirmProductField(product, key));
          }} />}
      </View>}
      {field?.options?.map((option, index) => <Button key={index}
        label={t('useValue', { value: option.unit ? `${option.text} ${t(energyLabels[option.unit])}` : option.text })}
        onPress={() => {
          const next = confirmProductField(product, key, option.text);
          const selectedField = next.fields[key];
          if (!selectedField) return;
          const unitUncertain = key === 'energy' && !option.unit;
          selectedField.unitUncertain = unitUncertain;
          selectedField.status = unitUncertain || (key === 'price' && parseLocalNumber(option.text).kind !== 'number') ? 'unconfirmed' : 'confirmed';
          setErrors((current) => ({ ...current, [key]: undefined }));
          onChange({ ...next, energyUnit: option.unit ?? next.energyUnit });
        }} />)}
      {field?.unitUncertain && <Text style={styles.hint}>{t('checkUnit')}</Text>}
      {parsed?.kind === 'ambiguous' && <NumberChoices options={parsed.options} currency={key === 'price'}
        onSelect={(value) => {
          setErrors((current) => ({ ...current, [key]: undefined }));
          const next = confirmProductField(product, key, canonicalNumber(value));
          if (field?.unitUncertain && next.fields[key]) next.fields[key]!.status = 'unconfirmed';
          onChange(next);
        }} />}
      {parsed?.kind === 'number' && key === 'price' && <Text style={styles.hint}>{t('priceUsed', { price: exactMoney(parsed.value) })}</Text>}
    </View>;
  }

  if (rename) return <View style={styles.section}>
    <Text accessibilityRole="header" style={styles.heading}>{t('renameProduct')}</Text>
    {renderField('name')}
    <Button label={t('saveName')} primary onPress={() => { Keyboard.dismiss(); onSave(product); }} />
  </View>;
  return <Animated.View layout={sectionLayout} style={styles.section}>
    <Text accessibilityRole="header" style={styles.heading}>{t(replace ? 'replaceNamed' : 'reviewNamed', { number: index + 1 })}</Text>
    <Text style={styles.body}>{t(focusedFuel ? 'onlyFuelHelp' : fuelProduct ? 'reviewFuelHelp' : 'reviewApplianceHelp')}</Text>
    <View style={styles.panel}>
      {(!focusedFuel || confirmedNumber(product, 'energy') === undefined) && renderField('energy', focusedFuel ? undefined : 'price')}
      {product.category && !changeCategory && (!focusedFuel || !isFuelCategory(product.category)) &&
        <Button label={t('changeProductType', { category: t(`category_${category}`) })} onPress={() => setChangeCategory(true)} />}
      {(!product.category || changeCategory) && (!focusedFuel || !isFuelCategory(product.category)) && <>
      <Text style={styles.fieldLabel}>{t('applianceType')}</Text>
      <Options values={consumerCategories.filter((value) => !focusedFuel || isFuelCategory(value)).map((value) => ({ label: t(`category_${value}`), value }))}
          selected={product.category ?? ''} onSelect={(value) => {
            if (!isCategory(value)) return;
            const nextFuel = isFuelCategory(value);
            const nextUnit = nextFuel ? 'litres_per_100km'
              : value === 'washer' ? 'hundred_cycles' : value === 'television' ? 'thousand_hours'
                : value === 'refrigerator' ? 'year' : 'watts';
            const changedBasis = nextFuel !== isFuelUnit(product.energyUnit) || !product.fields.energy?.text;
            const fields = { ...product.fields };
            if (changedBasis && fields.energy) fields.energy = { ...fields.energy, status: 'unconfirmed', unitUncertain: true };
            setChangeCategory(false);
            onChange({ ...product, category: value, catalogue: undefined, useHdr: false, fields,
              energyUnit: changedBasis ? nextUnit : product.energyUnit });
          }} />
      {focusedFuel && errors.energy === 'chooseFuelCategory' && <Text accessibilityRole="alert" style={styles.hint}>{t('chooseFuelCategory')}</Text>}
      </>}
      {(!focusedFuel || confirmedNumber(product, 'energy') === undefined) &&
        <Options values={Object.entries(energyLabels).filter(([unit]) => relevantUnits.includes(unit) || unit === product.energyUnit).map(([value, label]) => ({ value, label: t(label) }))}
          selected={product.fields.energy?.unitUncertain ? '' : product.energyUnit} onSelect={(value) => {
            if (!isEnergyUnit(value)) return;
            const energy = product.fields.energy;
            const nextCategory = !product.category && !['year', 'month'].includes(value)
              ? (value === 'cycle' || value === 'hundred_cycles' ? 'washer' : 'appliance') : product.category;
            const reading = parseLocalNumber(energy?.text ?? '');
            const confirmsUnit = energy?.unitUncertain && !energy.options?.length && energy.source.kind === 'document'
              && (energy.source.confidence ?? 0) >= 0.85 && reading.kind === 'number' && reading.value > 0;
            onChange({
              ...product, category: nextCategory, energyUnit: value, useHdr: false,
              fields: energy ? { ...product.fields, energy: {
                ...energy, unitUncertain: false, status: confirmsUnit ? 'confirmed' : energy.status,
              } } : product.fields,
            });
          }} />}
      {category === 'television' && product.energyUnit === 'thousand_hours'
        && (!product.fields.energy_profile || product.fields.energy_profile.source.kind === 'manual') && <>
        <Text style={styles.fieldLabel}>{t('displayMode')}</Text>
        <Options values={[{ label: 'SDR', value: 'sdr' }, { label: 'HDR', value: 'hdr' }]}
          selected={product.fields.energy_profile?.text ?? ''} onSelect={(value) => onChange(setProductField(product, 'energy_profile', value))} />
      </>}
      {!focusedFuel && renderField('price', details ? 'name' : undefined)}
    </View>
    {!focusedFuel && <Button label={details ? t('hideDetails') : t('addDetails')} onPress={() => setDetails((value) => !value)} />}
    {!focusedFuel && details && <Reveal><View style={styles.panel}>{optionalFields.map((key, index) => renderField(key, optionalFields[index + 1]))}</View></Reveal>}
    <Button label={t('seeEstimate')} primary icon="arrow" onPress={save} />
  </Animated.View>;
}

function electricitySummary(electricity: ElectricityAssumptions, { t, money, formatValue }: ReturnType<typeof useLocale>) {
  if (electricity.mode === 'flat') return t('tariffFlatSummary', { rate: money(electricity.rate) });
  const kwh = formatValue(householdBaseline(electricity));
  const household = t(electricity.householdSource === 'default' ? 'tariffDefaultBaseline' : 'tariffUserBaseline', { kwh });
  const tariff = t(electricity.tariffSource === 'default' ? 'tariffAssumed' : 'tariffSelected', { code: electricity.tariff });
  return `${tariff} · ${household}`;
}

function ElectricityMethod({ electricity }: { electricity: ElectricityAssumptions }) {
  const { t, formatValue, date } = useLocale();
  const ceb = electricity.mode === 'ceb';
  const effective = date(cebResidentialSchedule.effectiveFrom);
  return <View style={styles.disclosure}>
    <Text style={styles.hint}>{ceb ? t('tariffCebMethod') : t('tariffFlatMethod')}</Text>
    {ceb && electricity.oldApplianceKwh !== undefined &&
      <Text style={styles.hint}>{t('tariffReplacementSummary', { kwh: formatValue(electricity.oldApplianceKwh) })}</Text>}
    {ceb && <>
      <Text style={styles.hint}>{t('tariffSourceDate', { date: effective })}</Text>
      <Text accessibilityRole="link" style={[styles.hint, styles.sourceLink]}
        onPress={() => { void Linking.openURL(cebResidentialSchedule.source).catch(() => {}); }}>{t('tariffSource')}</Text>
    </>}
    <Text style={styles.hint}>{t('tariffExclusions')}</Text>
    <Text style={styles.hint}>{t('tariffProjection')}</Text>
  </View>;
}

function AssumptionsEditor({ draft, onChange, onApplied }: {
  draft: Draft; onChange: (settings: Pick<Draft, 'years' | 'electricity' | 'usage' | 'fuel'>) => void; onApplied: () => void;
}) {
  const locale = useLocale();
  const { t, formatValue } = locale;
  const settings = draft.electricity;
  const ceb = settings.mode === 'ceb' ? settings : defaultElectricity;
  const [advanced, setAdvanced] = useState(false);
  const [replacing, setReplacing] = useState(() => 'oldApplianceKwh' in ceb && ceb.oldApplianceKwh !== undefined);
  const [oldUnit, setOldUnit] = useState('month');
  const [distanceUnit, setDistanceUnit] = useState('year');
  const [mode, setMode] = useState(settings.mode);
  const [tariff, setTariff] = useState<DomesticTariff>(ceb.tariff);
  const [years, setYears] = useState(() => canonicalNumber(draft.years));
  const [rate, setRate] = useState(() => settings.mode === 'flat' ? canonicalNumber(settings.rate) : '');
  const [household, setHousehold] = useState(() => canonicalNumber(ceb.householdKwh));
  const [oldAppliance, setOldAppliance] = useState(() =>
    'oldApplianceKwh' in ceb && ceb.oldApplianceKwh !== undefined ? canonicalNumber(ceb.oldApplianceKwh) : '');
  const [householdEdited, setHouseholdEdited] = useState(ceb.householdSource === 'user');
  const [tariffEdited, setTariffEdited] = useState(ceb.tariffSource === 'user');
  const hasFuel = draft.products.some((product) => isFuelCategory(product.category));
  const hasElectricity = draft.products.some((product) => !isFuelCategory(product.category));
  const fuel = fuelAssumptions(draft.fuel);
  const [distance, setDistance] = useState<string>();
  const [petrol, setPetrol] = useState<string>();
  const distanceFactor = distanceUnit === 'week' ? 52 : 1;
  const distanceText = distance ?? canonicalNumber(fuel.annualKm / distanceFactor);
  const km = parseLocalNumber(distanceText);
  const annualKm = km.kind === 'number' ? km.value * distanceFactor : undefined;
  const petrolValue = parseLocalNumber(petrol ?? canonicalNumber(fuel.pricePerLitre));
  const validKm = annualKm !== undefined && validFuelValue(annualKm, 200_000);
  const validPetrol = petrolValue.kind === 'number' && validFuelValue(petrolValue.value, 1000);
  const usesCycles = draft.products.some((product) => product.category === 'washer' || ['cycle', 'hundred_cycles'].includes(product.energyUnit));
  const timedCategories = [...new Set(draft.products.filter((product) => usesOperatingTime(product.energyUnit))
    .map((product) => product.category ?? 'appliance'))];
  const [cycles, setCycles] = useState<string>();
  const [minutes, setMinutes] = useState<Partial<Record<ApplianceCategory, string>>>({});
  const cycleDisplay = cycles ?? canonicalNumber(effectiveUsage('washer', draft.usage).cyclesPerWeek);
  const cycleValue = parseLocalNumber(cycleDisplay);
  const validCycles = cycleValue.kind === 'number' && cycleValue.value >= 0 && cycleValue.value <= 70;
  const minuteInputs = timedCategories.map((category) => {
    const text = minutes[category] ?? canonicalNumber(effectiveUsage(category, draft.usage).minutesPerDay);
    const parsed = parseLocalNumber(text);
    return { category, text, parsed, valid: parsed.kind === 'number' && parsed.value >= 0 && parsed.value <= 1440 };
  });
  const [submitted, setSubmitted] = useState(false);

  const yearValue = parseLocalNumber(years);
  const rateValue = parseLocalNumber(rate);
  const householdValue = parseLocalNumber(household);
  const oldValue = parseLocalNumber(oldAppliance);
  const validYears = yearValue.kind === 'number' && yearValue.value > 0;
  const monthlyOld = oldValue.kind === 'number' ? oldValue.value / (oldUnit === 'year' ? 12 : 1) : undefined;
  const validOld = oldValue.kind === 'empty' || householdEdited && monthlyOld !== undefined
    && householdValue.kind === 'number' && monthlyOld <= householdValue.value;

  function apply() {
    setSubmitted(true);
    if (!validYears || (hasFuel && (!validKm || !validPetrol)) || (usesCycles && !validCycles) || minuteInputs.some(({ valid }) => !valid)) return;
    let electricity: ElectricityAssumptions;
    if (!hasElectricity) electricity = draft.electricity;
    else if (mode === 'flat') {
      if (rateValue.kind !== 'number') return;
      electricity = { mode, rate: rateValue.value };
    } else {
      if (householdValue.kind !== 'number' || !validOld) return;
      electricity = {
        mode, tariff, householdKwh: householdValue.value,
        householdSource: householdEdited || oldValue.kind === 'number' ? 'user' : 'default',
        tariffSource: tariffEdited ? 'user' : 'default',
        ...(monthlyOld !== undefined ? { oldApplianceKwh: monthlyOld } : {}),
      };
    }
    Keyboard.dismiss();
    const usage = { ...draft.usage };
    if (usesCycles && cycles !== undefined && cycleValue.kind === 'number') usage.cyclesPerWeek = cycleValue.value;
    for (const { category, parsed } of minuteInputs) {
      if (minutes[category] !== undefined && parsed.kind === 'number') {
        usage.minutesByCategory = { ...usage.minutesByCategory, [category]: parsed.value };
      }
    }
    const nextFuel = { ...draft.fuel };
    if (hasFuel && distance !== undefined && annualKm !== undefined) nextFuel.annualKm = annualKm;
    if (hasFuel && petrol !== undefined && petrolValue.kind === 'number') nextFuel.pricePerLitre = petrolValue.value;
    onChange({ years: yearValue.value, electricity, usage: Object.keys(usage).length ? usage : undefined,
      fuel: Object.keys(nextFuel).length ? nextFuel : undefined });
    setDistance(undefined);
    setPetrol(undefined);
    setCycles(undefined);
    setMinutes({});
    feedback('select');
    onApplied();
  }

  return <View style={styles.assumptions}>
    <View style={styles.panel}>
      {usesCycles && <Field label={t('cyclesPerWeek')} value={cycleDisplay} onChange={setCycles} numeric
        error={submitted && !validCycles ? t('invalidCycles') : undefined} />}
      {minuteInputs.map(({ category, text, valid }) => <Field key={category}
        label={minuteInputs.length > 1 ? t('minutesForCategory', { category: t(`category_${category}`) }) : t('minutesPerDay')}
        value={text} onChange={(value) => setMinutes((current) => ({ ...current, [category]: value }))} numeric
        error={submitted && !valid ? t('invalidMinutes') : undefined} />)}
      {hasFuel && <>
        <Options values={[{ label: t('distanceWeek'), value: 'week' }, { label: t('distanceYear'), value: 'year' }]}
          selected={distanceUnit} onSelect={(value) => {
            if (value === distanceUnit || (distance !== undefined && annualKm === undefined)) return;
            if (distance !== undefined && annualKm !== undefined) setDistance(canonicalNumber(annualKm / (value === 'week' ? 52 : 1)));
            setDistanceUnit(value);
          }} />
        <Field label={t(distanceUnit === 'week' ? 'weeklyDistance' : 'annualDistance')} value={distanceText} onChange={setDistance} numeric
          error={submitted && !validKm ? t('invalidDistance') : undefined} />
        {km.kind === 'ambiguous' && <NumberChoices options={km.options} onSelect={(value) => setDistance(canonicalNumber(value))} />}
        <Field label={t('petrolPrice')} value={petrol ?? canonicalNumber(fuel.pricePerLitre)} onChange={setPetrol} numeric
          error={submitted && !validPetrol ? t('invalidPetrol') : undefined} />
        {petrolValue.kind === 'ambiguous' && <NumberChoices options={petrolValue.options} onSelect={(value) => setPetrol(canonicalNumber(value))} />}
        <Text style={styles.hint}>{t('fuelDefaultHelp')}</Text>
      </>}
      <Field label={t('tariffYears')} value={years} onChange={setYears} numeric
        error={submitted && !validYears ? t('tariffInvalidYears') : undefined} />
      {yearValue.kind === 'ambiguous' && <NumberChoices options={yearValue.options} onSelect={(value) => setYears(canonicalNumber(value))} />}
      {hasElectricity && <>
        <Button label={t('tariffAdvanced')} onPress={() => setAdvanced(!advanced)} />
        {(advanced || submitted && (mode === 'flat' ? rateValue.kind !== 'number' : householdValue.kind !== 'number' || !validOld)) && <View style={styles.field}>
        <Text style={styles.fieldLabel}>{t('tariffMode')}</Text>
        <Options values={[{ label: t('tariffCeb'), value: 'ceb' }, { label: t('tariffFlat'), value: 'flat' }]} selected={mode}
          onSelect={(value) => setMode(value === 'flat' ? 'flat' : 'ceb')} />
        {mode === 'ceb' && <>
          <Field label={t('tariffHousehold')} value={household} numeric onChange={(value) => { setHousehold(value); setHouseholdEdited(true); }}
            error={submitted && householdValue.kind !== 'number' ? t('tariffInvalidHousehold') : undefined} />
          {householdValue.kind === 'ambiguous' && <NumberChoices options={householdValue.options}
            onSelect={(value) => { setHousehold(canonicalNumber(value)); setHouseholdEdited(true); }} />}
          <Text style={styles.hint}>{t('tariffHouseholdHelp', { kwh: formatValue(defaultElectricity.householdKwh) })}</Text>
          <Button label={t('replacementOptions')} onPress={() => setReplacing(!replacing)} />
          {(replacing || submitted && !validOld) && <View style={styles.field}>
            <Options values={[{ label: t(energyLabels.month), value: 'month' }, { label: t(energyLabels.year), value: 'year' }]}
              selected={oldUnit} onSelect={(value) => {
                if (value === oldUnit || (oldAppliance !== '' && monthlyOld === undefined)) return;
                if (monthlyOld !== undefined) setOldAppliance(canonicalNumber(monthlyOld * (value === 'year' ? 12 : 1)));
                setOldUnit(value);
              }} />
          <Field label={t('tariffOld')} value={oldAppliance} onChange={setOldAppliance} numeric
            error={submitted && !validOld
              ? householdEdited ? t('tariffInvalidOld') : t('tariffReplacementNeedsBillUse') : undefined} />
          {oldValue.kind === 'ambiguous' && <NumberChoices options={oldValue.options} onSelect={(value) => setOldAppliance(canonicalNumber(value))} />}
          <Text style={styles.hint}>{t('tariffReplacementHelp')}</Text>
          </View>}
        </>}
        {mode === 'ceb' ? <>
          <Text style={styles.fieldLabel}>{t('tariffCode')}</Text>
          <Options values={domesticTariffs.map((code) => ({ label: code === '110A' ? t('tariffSocial') : code, value: code }))}
            selected={tariff} onSelect={(value) => { setTariff(value as DomesticTariff); setTariffEdited(true); }} />
          <Text style={styles.hint}>{t('tariffHelp')}</Text>
        </> : <>
          <Field label={t('tariffRate')} value={rate} numeric onChange={setRate}
            error={submitted && rateValue.kind !== 'number' ? t('tariffInvalidRate') : undefined} />
          {rateValue.kind === 'ambiguous' && <NumberChoices options={rateValue.options} currency onSelect={(value) => setRate(canonicalNumber(value))} />}
        </>}
        </View>}
      </>}
      <Button label={t('tariffApply')} primary onPress={apply} />
    </View>
  </View>;
}

export default function ConsumerComparison() {
  const locale = useLocale();
  const { t, language, languageReady, chooseLanguage, formatValue, period, money, exactMoney } = locale;
  const { bottom: bottomInset } = useSafeAreaInsets();
  const [languageOpen, setLanguageOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [loaded, fontError] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold });
  const { width } = useWindowDimensions();
  const native = Platform.OS !== 'web';
  const wide = !native && width >= 820;
  const [{ screen, direction }, setRoute] = useState<{ screen: Screen; direction: Direction }>({ screen: 'home', direction: 'fade' });
  const reducedMotion = useReducedMotion();
  const contentScroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [scanTarget, setScanTarget] = useState<ScanTarget>();
  const [scanNote, setScanNote] = useState<'checkFuel' | 'checkEnergy' | 'labelConflicts' | ''>('');
  const [priceIndex, setPriceIndex] = useState<0 | 1>();
  const [priceText, setPriceText] = useState('');
  const [priceError, setPriceError] = useState('');
  const [resultNotice, setResultNotice] = useState<{ key: 'priceSaved' | 'resultUpdated' | 'changesCancelled' }>();
  const [session, setSession] = useState(emptyShoppingSession);
  const [mode, setMode] = useState<Journey>('estimate');
  const [pendingComparison, setPendingComparison] = useState<Draft>(emptyDraft);
  const pendingFromEstimate = useRef(false);
  const [history, setHistory] = useState<{ mode: ShoppingMode; draft: Draft; justSaved?: boolean }>();
  const comparing = (history?.mode ?? mode) !== 'estimate';
  const draft = history ? { ...history.draft, editor: null } : (mode === 'pendingCompare' ? pendingComparison : session[mode]);
  function updateDraft(next: Draft) {
    if (history) return;
    if (mode === 'pendingCompare') setPendingComparison(next);
    else setSession((current) => ({ ...current, [mode]: next }));
  }
  function commitProduct(next: Draft) {
    if (mode === 'pendingCompare' && next.products.length === 2) {
      setSession((current) => ({ ...saveResult(current, 'compare', current.compare), compare: next }));
      setPendingComparison(emptyDraft());
      setMode('compare');
    } else updateDraft(next);
    navigate(comparisonDestination(next));
  }
  const [hydrated, setHydrated] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const [renameMode, setRenameMode] = useState(false);
  const [menuIndex, setMenuIndex] = useState<0 | 1>();
  const [comparisonMenu, setComparisonMenu] = useState(false);
  const [assumptionsOpen, setAssumptionsOpen] = useState(false);
  const [catalogueReview, setCatalogueReview] = useState<{ scan: ScanResult; candidates: CatalogueProduct[] }>();
  const [visualReview, setVisualReview] = useState<{ scan: ScanResult; candidates: VisualCandidate[] }>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const storageQueue = useRef(Promise.resolve());
  const storageReadable = useRef(false);
  const ready = languageReady && hydrated && (loaded || fontError || !native);
  const currentAnalysis = draft.products[0] && analyseProduct(draft.products[0], draft);
  const result = compareDraft(draft);
  const comparison = result?.comparison;
  const singleFuel = isFuelCategory(draft.products[0]?.category);
  const fuelResult = Boolean(result?.fuelComparison);
  const fuel = fuelAssumptions(draft.fuel);
  const baseProductName = (product: Product, index: number) => {
    const category = product.category && product.category !== 'appliance' ? t(`category_${product.category}`) : undefined;
    const value = confirmedNumber(product, 'energy');
    const specification = value === undefined ? undefined : t('specificationName', {
      reading: formatValue(value), unit: t(energyLabels[product.energyUnit]),
    });
    const brand = confirmedIdentity(product, 'brand');
    return identifyProduct(product, index, t('productName', { number: index + 1 }), category, specification,
      brand && category ? t('brandCategory', { brand, category }) : undefined);
  };
  const productName = (product: Product, index: number) => {
    const name = baseProductName(product, index);
    const other = draft.products[index === 0 ? 1 : 0];
    return other && name.trim().toLocaleLowerCase() === baseProductName(other, index === 0 ? 1 : 0).trim().toLocaleLowerCase()
      ? t('duplicateProductName', { name, number: index + 1 }) : name;
  };
  const fuelSummary = () => <View style={styles.field}>
    <Text style={styles.hint}>{t(draft.fuel?.annualKm === undefined ? 'assumedDistance' : 'customDistance', { value: formatValue(fuel.annualKm) })}</Text>
    <Text style={styles.hint}>{t(draft.fuel?.pricePerLitre === undefined ? 'officialPetrol' : 'customPetrol', { value: exactMoney(fuel.pricePerLitre) })}</Text>
  </View>;
  const fuelMethod = () => <>
    {fuelSummary()}
    <Text style={styles.hint}>{t('fuelMethod')}</Text>
    <Text style={styles.hint}>{t('fuelExcluded')}</Text>
    <Text accessibilityRole="link" style={[styles.hint, styles.sourceLink]}
      onPress={() => { void Linking.openURL(petrolReference.sourceUrl).catch(() => {}); }}>{t('petrolSource')}</Text>
  </>;
  const higherUse = comparison && Math.max(...comparison.products.map((product) => product.annualUse));
  const savingsPercent = comparison && higherUse && comparison.resourceSavings > 0
    ? 100 * (comparison.resourceSavings / draft.years) / higherUse : undefined;

  useEffect(() => {
    let active = true;
    Promise.all([AsyncStorage.getItem(storageKey), AsyncStorage.getItem(legacyStorageKey)]).then(([raw, legacy]) => {
      if (active) {
        storageReadable.current = true;
        setSession(decodeShoppingSession(raw, legacy));
      }
    }).catch(() => {
      if (active) setStorageError(true);
    }).finally(() => {
      if (active) setHydrated(true);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!hydrated || !storageReadable.current) return;
    const data = encodeShoppingSession(session);
    storageQueue.current = storageQueue.current.then(() => AsyncStorage.setItem(storageKey, data))
      .then(() => setStorageError(false), () => setStorageError(true));
  }, [session, hydrated]);

  useEffect(() => {
    if (!resultNotice) return;
    const dismiss = setTimeout(() => setResultNotice(undefined), 4200);
    return () => clearTimeout(dismiss);
  }, [resultNotice]);

  function navigate(next: Screen, backward = false) {
    if (next === 'home' || next === 'scan' || next === 'empty' || next === 'edit') setHistory(undefined);
    if (next === screen) return;
    setResultNotice(undefined);
    Keyboard.dismiss();
    setRoute({ screen: next, direction: next === 'scan' ? 'scan' : screen === 'scan' && backward ? 'dismiss' : backward || next === 'home' ? 'back' : 'forward' });
  }

  function openComparison() {
    setHistory(undefined);
    setMode('compare');
    navigate(comparisonDestination(session.compare));
  }

  function openEstimate() {
    setHistory(undefined);
    setMode('estimate');
    const destination = comparisonDestination(session.estimate);
    navigate(destination === 'empty' ? 'home' : destination, true);
  }

  function finishComparison() {
    if (mode !== 'compare' || draft.products.length !== 2 || history) return;
    setSession((current) => ({
      ...saveResult(current, 'compare', current.compare),
      compare: { ...current.compare, products: [], editor: null },
    }));
    setHistory({ mode: 'compare', draft: { ...draft, editor: null }, justSaved: true });
    contentScroll.current?.scrollTo({ y: 0, animated: !reducedMotion });
  }

  function compareFromEstimate() {
    const estimate = session.estimate;
    if (!estimate.products[0]) return;
    pendingFromEstimate.current = true;
    setPendingComparison({ ...estimate, products: [estimate.products[0]], editor: null });
    setMode('pendingCompare');
    setScanNote('');
    setScanTarget({ index: 1, kind: 'new', from: 'analysis' });
    navigate('scan');
  }

  function openSavedResult(item: typeof session.saved[number]) {
    setScanNote('');
    if (item.draft.products.length) {
      const snapshot = { ...item.draft, editor: null };
      setHistory({ ...item });
      navigate(comparisonDestination(snapshot));
      return;
    }
    activateSavedResult(item);
  }

  function activateSavedResult(item: typeof session.saved[number]) {
    setSession((current) => ({ ...saveResult(current, item.mode, current[item.mode]), [item.mode]: item.draft }));
    setHistory(undefined);
    setMode(item.mode);
    navigate(comparisonDestination(item.draft));
  }

  function begin(index: 0 | 1, replace = false, rename = false) {
    setRenameMode(rename);
    if (screen !== 'scan') setScanNote('');
    if (!draft.editor) updateDraft(openEditor(draft, index, replace));
    navigate('edit');
  }

  function openScan(index: 0 | 1, kind: ScanTarget['kind'], confirmReplacement = false, price = false) {
    setScanNote('');
    setScanTarget({ index, kind, from: screen, confirmReplacement, price,
      fuelHint: !price && isFuelCategory(draft.editor?.product.category ?? draft.products[index]?.category) });
    navigate('scan');
  }

  function startHomeScan() {
    setMode('estimate');
    setSession((current) => ({ ...saveResult(current, 'estimate', current.estimate), estimate: { ...current.estimate, editor: null } }));
    setScanNote('');
    setScanTarget({ index: 0, kind: session.estimate.products.length ? 'replace' : 'new', from: history ? 'home' : screen, returnMode: mode, independent: true });
    navigate('scan');
  }

  function finishScan(scan: ScanResult, selected?: CatalogueProduct) {
    if (!scanTarget) return 'reopenScanner' as const;
    const { index, kind } = scanTarget;
    if (!scanTarget.price && !vehiclesEnabled && (isFuelCategory(scan.category ?? undefined) || isFuelUnit(scan.fields.energy?.unit))) return 'noSupportedFields' as const;
    if (scanTarget.price && !scan.fields.price) return 'noPrice' as const;
    const candidates = !scanTarget.price && (!scan.fields.energy || scan.catalogue?.match === 'exact') && Array.isArray(scan.catalogue?.candidates)
      ? scan.catalogue.candidates.filter(isCatalogueProduct).filter(consumerCatalogueRecord) : [];
    if (!selected && candidates.length && (scan.catalogue?.match !== 'exact' || candidates.length !== 1)) {
      setCatalogueReview({ scan, candidates });
      return;
    }
    const visual = !scanTarget.price && !scanTarget.labelOnly && !scan.fields.energy && Array.isArray(scan.visual_candidates)
      ? scan.visual_candidates.filter(isVisualCandidate).filter(consumerCatalogueRecord).slice(0, 3) : undefined;
    if (!selected && !candidates.length && visual?.length) {
      setVisualReview({ scan, candidates: visual });
      return;
    }
    const entry = selected ?? candidates[0];
    const opening = draft.editor?.index === index && draft.editor.replace === (kind === 'replace') ? draft.editor.product
      : kind === 'label' ? draft.products[index] : undefined;
    const product = opening ?? emptyProduct();
    const mapped = scanTarget.price ? applyPriceScan(product, scan)
      : entry ? applyCatalogueScan(product, scan, entry) : applyScan(product, scan);
    if (scanTarget.price) {
      if (!mapped.changed) return mapped.conflict ? 'labelConflictsKept' as const : 'noPrice' as const;
      const next = { ...draft, products: draft.products.map((item, position) => position === index ? mapped.product : item) };
      updateDraft(next);
      navigate(comparisonDestination({ ...next, editor: null }), true);
      showPrice(index, mapped.product);
      return;
    }
    const fuelDetected = isFuelCategory(mapped.product.category) || isFuelUnit(mapped.product.energyUnit);
    if (!mapped.conflict && !entry && !scan.fields.energy && confirmedNumber(mapped.product, 'energy') === undefined && (fuelDetected || scanTarget.fuelHint || mapped.changed)) {
      const next = openEditor(draft, index, kind === 'replace');
      const needsFuel = fuelDetected || scanTarget.fuelHint;
      const proposed = mapped.product;
      updateDraft({ ...next, editor: { index, replace: kind === 'replace',
        product: needsFuel && !isFuelUnit(proposed.energyUnit) ? { ...proposed, energyUnit: 'litres_per_100km' } : proposed } });
      if (needsFuel) setScanTarget((target) => target && { ...target, fuelHint: true });
      return needsFuel ? 'scanFuelSpecs' as const : 'noSupportedFields' as const;
    }
    if (!mapped.changed) return mapped.conflict
      ? 'labelConflictsKept' as const
      : 'noNewSpecs' as const;
    const next = openEditor(draft, index, kind === 'replace');
    const staged = { ...next, editor: { index, product: mapped.product, replace: kind === 'replace' } };
    setRenameMode(false);
    if (confirmedNumber(mapped.product, 'energy') === undefined || (isFuelUnit(mapped.product.energyUnit) && !isFuelCategory(mapped.product.category))) {
      updateDraft(staged);
      setScanNote(isFuelCategory(mapped.product.category) || isFuelUnit(mapped.product.energyUnit) ? 'checkFuel' : 'checkEnergy');
      return fuelDetected ? 'scanFuelSpecs' as const : 'noSupportedFields' as const;
    }
    const saved = saveEditor(staged, mapped.product);
    const apply = () => {
      setScanNote(mapped.conflict ? 'labelConflicts' : '');
      commitProduct(saved);
    };
    if (scanTarget.confirmReplacement) {
      setConfirmation({
        title: t('replaceSecond'),
        detail: t('keepFirst'),
        action: t('replaceProduct'),
        run: apply,
      });
    } else apply();
  }

  function rescanMatch(scan: ScanResult) {
    if (scanTarget) {
      const { index, kind } = scanTarget;
      const replace = kind === 'replace';
      const staged = draft.editor?.index === index && draft.editor.replace === replace
        ? draft : openEditor(draft, index, replace);
      if (staged.editor) {
        const mapped = applyScan(staged.editor.product, scan);
        if (mapped.changed) updateDraft({ ...staged, editor: { ...staged.editor, product: mapped.product } });
      }
    }
    setVisualReview(undefined);
    setCatalogueReview(undefined);
    setScanTarget((target) => target && { ...target, labelOnly: true,
      fuelHint: target.fuelHint || isFuelCategory(scan.category) || isFuelUnit(scan.fields.energy?.unit) });
  }

  function showPrice(index: 0 | 1, product = draft.products[index]) {
    setMenuIndex(undefined);
    setPriceIndex(index);
    setPriceText(textOf(product, 'price'));
    setPriceError('');
    setResultNotice(undefined);
  }

  function savePrice() {
    if (priceIndex === undefined) return;
    const parsed = parseLocalNumber(priceText);
    if (parsed.kind !== 'number') {
      setPriceError(t('confirmPrice'));
      return;
    }
    const products = [...draft.products];
    products[priceIndex] = setProductField(products[priceIndex], 'price', canonicalNumber(parsed.value));
    updateDraft({ ...draft, products });
    Keyboard.dismiss();
    setPriceIndex(undefined);
    setResultNotice({ key: 'priceSaved' });
    feedback('success');
  }

  function cancelPrice() {
    Keyboard.dismiss();
    setPriceIndex(undefined);
    setResultNotice({ key: 'changesCancelled' });
  }

  function startNewComparison() {
    pendingFromEstimate.current = false;
    setPendingComparison({ ...session.compare, products: [], editor: null });
    setMode('pendingCompare');
    setScanNote('');
    setScanTarget({ index: 0, kind: 'new', from: 'empty' });
    navigate('scan');
  }

  function leavePendingComparison() {
    setPendingComparison(emptyDraft());
    setScanNote('');
    if (pendingFromEstimate.current) openEstimate();
    else openComparison();
  }

  function cancelEditor() {
    if (!draft.editor) return;
    const run = () => {
      if (mode === 'pendingCompare') {
        leavePendingComparison();
        return;
      }
      const next = { ...draft, editor: null };
      updateDraft(next);
      setScanNote('');
      navigate(mode === 'estimate' && !next.products.length ? 'home' : comparisonDestination(next));
    };
    setConfirmation({ title: t('confirmDiscardProduct'), detail: t('keepSavedProducts'), action: t('discardChanges'), run });
  }

  function remove(index: number) {
    setConfirmation({
      title: t('removeNamed', { name: productName(draft.products[index], index) }),
      detail: t('keepOther'),
      action: t('confirmRemoval'),
      run: () => {
        const next = removeProduct(draft, index);
        updateDraft(next);
        navigate(mode === 'estimate' && !next.products.length ? 'home' : comparisonDestination(next));
      },
    });
  }

  function back() {
    if (screen === 'savings') navigate('results', true);
    else if (history) navigate('home', true);
    else if (screen === 'scan') {
      if (mode === 'pendingCompare') leavePendingComparison();
      else {
        if (scanTarget?.returnMode) setMode(scanTarget.returnMode);
        navigate(scanTarget?.from ?? 'home', true);
      }
    }
    else if (screen === 'edit' && mode === 'pendingCompare') leavePendingComparison();
    else if (screen === 'edit' && draft.products.length) {
      navigate(comparisonDestination({ ...draft, editor: null }), true);
    } else navigate('home');
  }

  const title = { home: 'Savou', empty: t('compare'), scan: t('scanner'), edit: t('details'), analysis: t(comparing ? 'comparisonProgress' : 'estimate'), results: t('comparison'), savings: t('exploreSavings') }[screen];
  const pendingEditor = !history && draft.editor && <Button label={t('continueProductEdit')} onPress={() => navigate('edit')} />;
  const savedResults = session.saved.filter(({ draft: saved }) => hasMeaningfulDraft(saved) &&
    saved.products.every(consumerProduct) && (!saved.editor || consumerProduct(saved.editor.product)));
  const periodOptions = Array.from(new Set([2, 5, 10, 15, draft.years])).sort((a, b) => a - b)
    .map((years) => ({ label: period(years, true), value: String(years) }));

  const roundMoney = (value: number) => money(Math.round(value));
  const compactMoney = (value: number) => value > 0 && value < 0.5 ? t('belowOneRupee') : roundMoney(value);
  function resultSummary(kind: ShoppingMode, saved: Draft) {
    const names = saved.products.map(baseProductName).join(' · ');
    if (!names) return { names: t('continueSavedEdit'), figure: undefined };
    const savedComparison = kind === 'compare' && compareDraft(saved)?.comparison;
    const monthly = saved.products.length === 1 ? analyseProduct(saved.products[0], saved).monthly : undefined;
    const figure = savedComparison && savedComparison.savings > 0
      ? t('savedSavings', { value: compactMoney(savedComparison.savings), period: period(saved.years) })
      : monthly !== undefined ? t('savedMonthly', { value: compactMoney(monthly) }) : undefined;
    return { names, figure };
  }

  function resultLabel(kind: ShoppingMode, saved: Draft) {
    const { names, figure } = resultSummary(kind, saved);
    return [t(kind === 'estimate' ? 'estimate' : 'compare'), names, figure].filter(Boolean).join(' · ');
  }

  function currentResultCard(kind: ShoppingMode, saved: Draft, label: string, onPress: () => void) {
    const { names, figure } = resultSummary(kind, saved);
    return <MotionPressable accessibilityRole="button" accessibilityLabel={[label, names, figure].filter(Boolean).join(' · ')}
      onPress={onPress} style={styles.currentResultCard}>
      <Icon name={kind === 'estimate' ? 'chart' : 'compare'} color={colors.lime} size={20} />
      <View style={styles.currentResultContent}>
        <Text style={styles.cardLabel}>{label}</Text>
        <Text style={styles.rowTitle}>{names}</Text>
        {figure && <Text style={styles.cardFigure}>{figure}</Text>}
      </View>
      <Icon name="chevron" color={colors.muted} size={16} />
    </MotionPressable>;
  }

  const savingsHeadline = t(comparison?.winner === null ? 'costDifferenceOverPeriod'
    : result?.pricesKnown ? fuelResult ? 'savingsOverPeriod' : 'purchaseElectricSavings' : fuelResult ? 'fuelSavingsOverPeriod' : 'electricSavingsOverPeriod', { period: period(draft.years) });
  let outcome = t(result?.pricesKnown ? 'sameCost' : fuelResult ? 'sameFuelCost' : 'sameRunningCost');
  if (comparison && comparison.winner !== null) {
    const winner = comparison.products[comparison.winner];
    const other = comparison.products[1 - comparison.winner];
    const outcomeKey = !result?.pricesKnown ? fuelResult ? 'winnerFuelShort' : 'winnerElectricShort'
      : winner.price < other.price && winner.annualCost < other.annualCost
        ? fuelResult ? 'winnerBuyAndFuel' : 'winnerBuyAndRun' : 'winnerCombinedShort';
    outcome = t(outcomeKey, { name: productName(draft.products[comparison.winner], comparison.winner) });
  }
  const resource = t(fuelResult ? 'resourcePetrol' : 'resourceElectricity');
  const scope = t(fuelResult ? 'combinedFuelScope' : result?.typeMismatch ? 'combinedRunningScope' : 'combinedElectricScope');
  const resourceName = comparison && comparison.efficient !== null
    ? productName(draft.products[comparison.efficient], comparison.efficient) : undefined;
  function resourceClaim(name: string, annual: number, unit: string, resourceLabel: string) {
    const measure = (value: number) => `${formatValue(value < 10 ? Math.round(value * 10) / 10 : Math.round(value))} ${unit}`;
    return t('namedResource', { name, resource: resourceLabel, annual: measure(annual), total: measure(annual * draft.years), period: period(draft.years) });
  }
  const useClaim = comparison && resourceName
    ? resourceClaim(resourceName, comparison.resourceSavings / draft.years, fuelResult ? 'L' : 'kWh', resource) : undefined;
  const firstWater = result?.products[0].annualWater;
  const secondWater = result?.products[1].annualWater;
  const waterIndex = firstWater !== undefined && secondWater !== undefined && firstWater !== secondWater
    ? firstWater < secondWater ? 0 : 1 : null;
  const waterClaim = waterIndex !== null && firstWater !== undefined && secondWater !== undefined
    ? resourceClaim(productName(draft.products[waterIndex], waterIndex), Math.abs(firstWater - secondWater), 'L', t('resourceWater')) : undefined;
  const payback = result?.pricesKnown ? comparison?.payback ?? null : null;
  let paybackText: string | undefined;
  if (comparison && payback !== null) {
    const premium = Math.abs(comparison.products[0].price - comparison.products[1].price);
    const amount = premium < 0.5 ? exactMoney(premium) : roundMoney(premium);
    const months = payback * 12;
    const roundedMonths = Math.round(months);
    const duration = months >= 24 ? period(Math.round(payback))
      : t(roundedMonths === 1 ? 'monthCount' : 'monthsCount', { value: formatValue(roundedMonths) });
    const higherPrice = comparison.products[0].price > comparison.products[1].price ? 0 : 1;
    const name = productName(draft.products[higherPrice], higherPrice);
    paybackText = t(months < 1 ? 'namedPaybackShort' : 'namedPayback', { name, amount, resource, duration });
  }
  const menuAction = !history && <MotionPressable accessibilityRole="button" accessibilityLabel={t('comparisonOptions')}
    onPress={() => { feedback('select'); setComparisonMenu(true); }} style={styles.nativeBack}>
    <Icon name="more" size={22} />
  </MotionPressable>;
  const scanner = scanTarget && <LabelScanner key={scanTarget.labelOnly ? "label-only" : "product"} purpose={scanTarget.kind} fuelHint={scanTarget.fuelHint} priceOnly={scanTarget.price} independent={scanTarget.independent}
    comparisonStep={comparing && scanTarget.kind === 'new' ? scanTarget.index : undefined}
    visual={!scanTarget.price && !scanTarget.labelOnly && scanTarget.kind !== "label"}
    onResult={finishScan} onCancel={back} onManual={() => {
      if (scanTarget.price) {
        back();
        showPrice(scanTarget.index);
      } else {
        if (scanTarget.fuelHint && draft.editor && isFuelUnit(draft.editor.product.energyUnit)) setScanNote('checkFuel');
        begin(scanTarget.index, scanTarget.kind === 'replace');
      }
    }} />;

  function vehicleCode(product: Product) {
    const item = product.catalogue;
    return item && isFuelCategory(product.category) && item.variant !== item.model ? item.variant : undefined;
  }

  function identity(index: 0 | 1) {
    return <View style={styles.identity}>
      {draft.products[index].catalogue?.image_url
        ? <Image source={{ uri: draft.products[index].catalogue!.image_url }} resizeMode="contain" style={styles.catalogueThumbnail} />
        : <Icon name={isFuelCategory(draft.products[index].category) ? "bike" : draft.products[index].category === "washer" ? "washer" : !draft.products[index].category || draft.products[index].category === "refrigerator" ? "fridge" : "flash"} color={colors.muted} />}
      <View style={styles.grow}>
        <Text accessibilityRole="header" style={styles.rowTitle}>{productName(draft.products[index], index)}</Text>
        {vehicleCode(draft.products[index]) && <Text style={styles.hint}>{vehicleCode(draft.products[index])}</Text>}
      </View>
      {!history && !draft.editor && <MotionPressable accessibilityRole="button" accessibilityLabel={t('optionsProduct', { number: index + 1 })}
        onPress={() => { feedback('select'); setMenuIndex(index); }} style={styles.iconButton}>
        <Icon name="more" size={20} />
      </MotionPressable>}
    </View>;
  }

  function usageDisclosure(product: Product, brief = false) {
    const usage = effectiveUsage(product.category, draft.usage);
    if (usesOperatingTime(product.energyUnit)) {
      const profile = displayEnergyProfile(product);
      const key = product.energyUnit === 'watts' ? 'ratedPowerEstimate'
        : profile === 'sdr' ? 'sdrEstimate' : profile === 'hdr' ? 'hdrEstimate' : 'timeEstimate';
      const estimate = t(key, { value: formatValue(usage.minutesPerDay) });
      if (brief) return estimate;
      return draft.usage?.minutesByCategory?.[product.category ?? 'appliance'] !== undefined || draft.usage?.minutesPerDay !== undefined
        ? estimate : t('illustrativeUsage', { estimate });
    }
    if (product.category === 'washer' || ['cycle', 'hundred_cycles'].includes(product.energyUnit)) {
      const estimate = t(brief ? 'cycleEstimateBrief' : 'cycleEstimate', { value: formatValue(usage.cyclesPerWeek) });
      if (brief) return estimate;
      return draft.usage?.cyclesPerWeek === undefined ? t('illustrativeUsage', { estimate }) : estimate;
    }
    return undefined;
  }

  function specifications(index: 0 | 1) {
    const product = draft.products[index];
    const analysis = analyseProduct(product, draft);
    const hdr = confirmedNumber(product, 'hdr_energy');
    const canSelectMode = product.category === 'television' && product.energyUnit === 'thousand_hours'
      && product.fields.energy_profile?.text === 'sdr' && hdr !== undefined && confirmedNumber(product, 'energy') !== undefined;
    return <View style={styles.disclosure}>
      {screen === 'savings' && <Text style={styles.rowTitle}>{productName(product, index)}</Text>}
      {analysis.annualKwh !== undefined && <Text style={styles.body}>{formatValue(analysis.annualKwh)} {t('kwhYear')}</Text>}
      {analysis.capacity !== undefined && <Text style={styles.body}>{product.category === 'washer' ? `${t('washerCapacity')} · ${formatValue(analysis.capacity)} kg` : t('totalCapacity', { value: formatValue(analysis.capacity) })}</Text>}
      {(['brand', 'model', 'rating', 'refrigerator_capacity', 'freezer_capacity'] as const).map((key) => {
        const value = product.fields[key];
        return value?.text && value.status === 'confirmed' &&
          ((key !== 'brand' && key !== 'model') || confirmedIdentity(product, key))
          ? <Text key={key} style={styles.body}>{t(fieldLabels[key])} · {value.text}</Text> : null;
      })}
      {usageDisclosure(product) && <Text style={styles.hint}>{usageDisclosure(product)}</Text>}
      {!history && canSelectMode && <View style={styles.field}>
        <Text style={styles.fieldLabel}>{t('displayMode')}</Text>
        <Options values={[
          { label: t('sdrReading', { value: formatValue(confirmedNumber(product, 'energy')!) }), value: 'sdr' },
          { label: t('hdrReading', { value: formatValue(hdr!) }), value: 'hdr' },
        ]} selected={product.useHdr ? 'hdr' : 'sdr'} onSelect={(value) => {
          updateDraft({ ...draft, products: draft.products.map((item, position) =>
            position === index ? { ...item, useHdr: value === 'hdr' } : item) });
        }} />
      </View>}
      {analysis.annualLitres !== undefined && <Text style={styles.body}>{t('fuelAnnualLitres', { value: formatValue(analysis.annualLitres) })}</Text>}
      {isFuelCategory(product.category) && product.fields.energy?.source.kind === 'catalogue' && <Text style={styles.hint}>{t('manufacturerFuel')}</Text>}
      {analysis.annualWater !== undefined && <Text style={styles.body}>{t('waterAnnual', { value: formatValue(Math.round(analysis.annualWater)) })}</Text>}
      {(!product.category || product.category === 'refrigerator' || product.category === 'washer') && analysis.capacity === undefined && <Text style={styles.hint}>{t('noCapacity')}</Text>}
      {product.catalogue && <>
        {product.catalogue.standard && <Text style={styles.hint}>{t(isFuelCategory(product.category) ? 'fuelTestStandard' : 'catalogueStandard', { standard: product.catalogue.standard })}</Text>}
        <Text style={styles.hint}>{t('catalogueProvenance')}</Text>
        <Text accessibilityRole="link" style={[styles.hint, styles.sourceLink]}
          onPress={() => { void Linking.openURL(product.catalogue!.source_url).catch(() => {}); }}>
          {t('catalogueSource')}
        </Text>
      </>}
    </View>;
  }

  const languageButton = <Pressable accessibilityRole="button" accessibilityLabel={`${t('language')} · ${languageNames[language]}`}
    accessibilityState={{ expanded: languageOpen }} onPress={() => { feedback('select'); setLanguageOpen(true); }}
    style={({ pressed }) => [styles.languageButton, pressed && styles.pressed]}>
    <HomeSymbol name="globe" size={16} />
    <Text style={styles.buttonLabel}>{language.toUpperCase()}</Text>
    <HomeSymbol name="down" size={13} />
  </Pressable>;

  const currentEstimate = { mode: 'estimate' as const, draft: session.estimate };
  const seenEstimates = new Set<string>();
  const recentEstimates = [currentEstimate, ...savedResults.filter((item) => item.mode === 'estimate')].flatMap((item) => {
    const product = item.draft.products[0];
    const energy = product?.fields.energy;
    if (!product || !consumerProduct(product) || !energy || energy.source.kind === 'manual') return [];
    const key = energy.source.kind === 'document' ? energy.source.labelId : JSON.stringify(product.catalogue ?? product);
    const monthly = analyseProduct(product, item.draft).monthly;
    if (monthly === undefined || seenEstimates.has(key)) return [];
    seenEstimates.add(key);
    return [{ item, product, monthly }];
  }).slice(0, 3);

  return <SafeAreaView accessibilityLanguage={language} style={styles.screen}>
    <Stack.Screen options={{ title: `${title} · Savou`, ...(native ? { statusBarStyle: 'light' as const } : {}) }} />
    <StatusBar style="light" />
    {ready && <Animated.View key={screen} style={styles.motionScreen} entering={screenEntrance[direction]}>
    {native && screen !== 'home' && screen !== 'scan' && screen !== 'empty' && <View style={styles.nativeNavigation}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('back')} onPress={back} style={styles.nativeBack}>
        <Icon name="back" size={23} />
      </Pressable>
      <Text accessibilityRole="header" style={styles.nativeNavigationTitle}>{title}</Text>
      {screen === 'results' ? menuAction : <View style={styles.nativeBack} />}
    </View>}
    {native && screen === 'scan' && scanner}
    {!(native && screen === 'scan') && <ScrollView ref={contentScroll} keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
      automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'} keyboardShouldPersistTaps="handled"
      contentContainerStyle={[styles.wrap, wide && styles.wrapWide, screen === 'home' && styles.referenceHome]}>
      {!native && screen !== 'home' && <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('savouHome')} onPress={() => navigate('home')} style={styles.wordmarkHit}>
          <Text style={styles.wordmark}>savou<Text style={styles.accent}>.</Text></Text>
        </Pressable>
      </View>}
      {!native && screen !== 'home' && screen !== 'empty' && screen !== 'scan' && <Pressable accessibilityRole="button" onPress={back} style={styles.back}>
        <Icon name="back" size={18} color={colors.muted} /><Text style={styles.hint}>{t('back')}</Text>
      </Pressable>}
      {storageError && <Text accessibilityRole="alert" style={styles.error}>{t('draftLost')}</Text>}

      {screen === 'home' && <>
        <View style={styles.homeWordmarkRow}>
          <Text accessibilityLabel="Savou" style={styles.nativeWordmark}>savou<Text style={styles.accent}>.</Text></Text>
          {languageButton}
        </View>
        <Animated.View key={language} entering={contentIn} style={styles.heroCopy}>
          <View style={styles.homeIntro}>
            <Text accessibilityRole="header" style={styles.homeBenefit}>
              {t('headlineFirst')}{'\n'}{t('headlineSecond')}<Text style={styles.accent}>.</Text>
            </Text>
            <Text style={styles.homeHelp}>{t('homeReferenceHelp')}</Text>
          </View>
          <MotionPressable accessibilityRole="button" accessibilityLabel={t('startScanning')} accessibilityHint={t('homeScanSubtitle')}
            onPress={startHomeScan} style={styles.homeScanCard}>
            <View style={styles.homeScanIcon}><HomeSymbol name="barcode" size={48} /></View>
            <View style={styles.homeScanCopy}>
              <Text style={styles.homeScanTitle}>{t('scan')}</Text>
              <Text style={styles.homeScanSubtitle}>{t('homeScanSubtitle')}</Text>
            </View>
            <Icon name="arrow" size={25} color={colors.background} />
          </MotionPressable>
        </Animated.View>

        <View style={styles.homeGuide}>
          <Text accessibilityRole="header" style={styles.homeSectionTitle}>{t('homeScanGuide')}</Text>
          <View style={styles.homeGuideGrid}>
            {(['energy', 'power'] as const).map((kind) => <View key={kind} style={styles.homeGuideItem}>
              <View style={[styles.homeGuideTile, width < 360 && styles.homeGuideTileNarrow]}>
                {kind === 'energy' ? <HomeSymbol name="energy" size={width < 360 ? 39 : 55} />
                  : <Icon name="flash" size={width < 360 ? 35 : 47} />}
              </View>
              <View style={styles.currentResultContent}>
                <Text style={styles.homeGuideTitle}>{t(kind === 'energy' ? 'homeEnergyLabels' : 'homePowerLabels')}</Text>
                <Text style={styles.homeGuideText}>{t(kind === 'energy' ? 'homeEnergyExamples' : 'homePowerExamples')}</Text>
              </View>
            </View>)}
          </View>
        </View>

        <View style={styles.homeRecents}>
          <View style={styles.homeRecentHeader}>
            <Text accessibilityRole="header" style={[styles.homeSectionTitle, styles.grow]}>{t('homeRecent')}</Text>
            <MotionPressable accessibilityRole="button" accessibilityLabel={t('savedResults')} onPress={() => setLibraryOpen(true)}
              style={styles.homeViewAll}>
              <Text style={styles.homeGuideText}>{t('homeViewAll')}</Text>
              <Icon name="arrow" size={17} color={colors.muted} />
            </MotionPressable>
          </View>
          {recentEstimates.length === 0 ? <View style={styles.homeRecentEmpty}>
            <Icon name="fridge" size={34} color={colors.muted} />
            <Text style={[styles.homeGuideText, styles.grow]}>{t('homeRecentEmpty')}</Text>
          </View> : <View style={styles.homeRecentList}>
            {recentEstimates.map(({ item, product, monthly }, index) => {
              const name = baseProductName(product, 0);
              const category = t(`category_${product.category ?? 'appliance'}`);
              const cost = t('savedMonthly', { value: compactMoney(monthly) });
              return <MotionPressable key={index} accessibilityRole="button"
                accessibilityLabel={[t('estimate'), name, category, cost].join(' · ')}
                onPress={() => item === currentEstimate ? openEstimate() : openSavedResult(item)}
                style={[styles.homeRecentRow, index > 0 && styles.breakdownDivider]}>
                <Icon name={product.category === 'washer' ? 'washer' : product.category === 'refrigerator' ? 'fridge' : 'flash'}
                  size={23} color={colors.muted} />
                <View style={styles.currentResultContent}>
                  <Text style={styles.cardLabel}>{category}</Text>
                  <Text style={styles.homeGuideTitle}>{wrapModelName(name)}</Text>
                </View>
                <Text style={styles.cardFigure}>{cost}</Text>
                <Icon name="chevron" size={13} color={colors.muted} />
              </MotionPressable>;
            })}
          </View>}
          {hasMeaningfulDraft(session.compare) && currentResultCard('compare', session.compare,
            t(session.compare.products.length === 2 ? 'resumeComparison' : 'continueComparison'), openComparison)}
        </View>
      </>}

      {screen !== 'home' && screen !== 'scan' && screen !== 'empty' && !!scanNote && <Text accessibilityRole="alert" style={styles.hint}>{t(scanNote)}</Text>}
      {!native && screen === 'scan' && scanner}

      {screen === 'empty' && <View style={styles.emptyComparison}>
        <Text accessibilityRole="header" style={styles.emptyPageTitle}>{t('compare')}</Text>
        <View style={styles.emptyContent}>
          <View style={styles.emptyIllustration} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <CompareProductsIllustration />
          </View>
          <Text accessibilityRole="header" style={styles.emptyHeadline}>{t('findBetterDeal')}</Text>
          <Text style={styles.emptyDescription}>{t('empty')}</Text>
          <MotionPressable accessibilityRole="button" onPress={() => openScan(0, 'new')} style={styles.emptyScanButton}>
            <Icon name="scan" size={23} color={colors.background} />
            <Text style={styles.emptyScanLabel}>{t('scanFirstProduct')}</Text>
          </MotionPressable>
          <Pressable accessibilityRole="button" onPress={() => begin(0)}
            style={({ pressed }) => [styles.manualAction, pressed && styles.pressed]}>
            <Text style={styles.emptyManualLabel}>{t('manual')}</Text>
          </Pressable>
        </View>
      </View>}

      {screen === 'edit' && draft.editor && <>
        {draft.editor.index === 1 && draft.products[0] && <Text style={styles.hint}>
          {t('keepingProduct', { name: productName(draft.products[0], 0) })}
        </Text>}
        <ProductReview key={`${draft.editor.index}-${draft.editor.replace}`} product={draft.editor.product}
          index={draft.editor.index} replace={draft.editor.replace && comparing} rename={renameMode} focusedFuel={scanNote === 'checkFuel'}
          onChange={(product) => {
            if (draft.editor) updateDraft({ ...draft, editor: { ...draft.editor, product } });
          }}
          onSave={(product) => {
            const next = saveEditor(draft, product);
            setRenameMode(false);
            setScanNote('');
            commitProduct(next);
          }} />
        {draft.products.length > 0 && <Button label={t('viewSavedProducts')}
          onPress={() => navigate(comparisonDestination({ ...draft, editor: null }), true)} />}
        <Button label={t('discardProduct')} onPress={cancelEditor} />
      </>}

      {screen === 'analysis' && currentAnalysis && <View style={styles.section}>
        {comparing && !native && <Text accessibilityRole="header" style={styles.panelTitle}>{t('comparisonProgress')}</Text>}
        {history && <Text style={styles.hint}>{t(history.mode === 'compare' ? 'savedComparisonLabel' : 'savedEstimateLabel')}</Text>}
        {identity(0)}
        <View style={styles.summary}>
          <Text style={styles.caption}>{t(singleFuel ? 'monthlyFuelEstimate' : 'monthlyEstimate')}</Text>
          {currentAnalysis.monthly === undefined
            ? <Text style={styles.body}>{t(singleFuel ? 'needFuel' : 'needEnergy')}</Text>
            : <View>
              <AnimatedAmount amount={currentAnalysis.monthly} format={compactMoney} style={styles.savings} />
              {usageDisclosure(draft.products[0], true) && <Text style={styles.body}>{usageDisclosure(draft.products[0], true)}</Text>}
              <AnimatedAmount amount={currentAnalysis.annual!} format={(value) => t('annualValue', { value: compactMoney(value) })} style={styles.rowTitle} />
            </View>}
          {!history && <MotionPressable accessibilityRole="button" onPress={() => setAssumptionsOpen(true)} style={styles.estimateAdjust}>
            <Icon name="edit" size={15} color={colors.lime} />
            <Text style={styles.inlineActionLabel}>{t('assumptionsShort')}</Text>
          </MotionPressable>}
          {draft.years !== 1 && currentAnalysis.operating !== undefined && <Text style={styles.hint}>
            {t(singleFuel ? 'fuelOver' : 'electricityOver', { value: compactMoney(currentAnalysis.operating), period: period(draft.years) })}
          </Text>}
          {currentAnalysis.annualWater !== undefined && <Text style={styles.hint}>
            {t('waterAnnual', { value: formatValue(Math.round(currentAnalysis.annualWater)) })}
          </Text>}
        </View>
        {!history && (pendingEditor || (comparing
          ? <Button label={t('scanSecond')} primary icon="scan" onPress={() => openScan(1, 'new')} />
          : <MotionPressable accessibilityRole="button" onPress={compareFromEstimate} style={styles.estimateCompare}>
            <Icon name="compare" size={20} color={colors.background} />
            <Text style={[styles.buttonLabel, styles.primaryLabel, styles.grow]}>{t('compareAnother')}</Text>
            <Icon name="arrow" size={19} color={colors.background} />
          </MotionPressable>))}
        {!history && comparing && <Button label={t(mode === 'pendingCompare' ? 'cancelNewComparison' : 'backToHome')}
          onPress={mode === 'pendingCompare' ? leavePendingComparison : () => navigate('home')} />}
        {(currentAnalysis.price !== undefined || !history && !draft.editor) && <Animated.View layout={sectionLayout} style={styles.estimatePrice}>
          <PriceCardOutline active={currentAnalysis.price === undefined && !history && priceIndex === undefined && !assumptionsOpen && !comparisonMenu && menuIndex === undefined} />
          {history && currentAnalysis.price !== undefined ? <View style={styles.priceCardCopy}>
            <Text style={styles.cardLabel}>{t('purchasePrice')}</Text>
            <Text style={styles.priceAmount}>{compactMoney(currentAnalysis.price)}</Text>
          </View> : <MotionPressable accessibilityRole="button" accessibilityLabel={currentAnalysis.price === undefined
              ? t('addPrice') : t('editPriceValue', { value: compactMoney(currentAnalysis.price) })}
              onPress={() => { feedback('select'); showPrice(0); }} style={styles.estimatePriceAction}>
              <View style={[styles.priceCardCopy, styles.grow]}>
                <Text style={styles.cardLabel}>{t('purchasePrice')}</Text>
                <Text style={currentAnalysis.price === undefined ? styles.inlineActionLabel : styles.priceAmount}>
                  {currentAnalysis.price === undefined ? t('addPrice') : compactMoney(currentAnalysis.price)}
                </Text>
              </View>
              <View style={styles.priceCardIcon}>
                <Icon name={currentAnalysis.price === undefined ? 'arrow' : 'edit'} size={18} color={colors.lime} />
              </View>
            </MotionPressable>}
          {currentAnalysis.combined !== undefined && <Animated.View entering={contentIn} style={styles.priceCardTotal}>
            <Text style={styles.hint}>
              {t(singleFuel ? 'combinedFuelOver' : 'combinedOver', { value: compactMoney(currentAnalysis.combined), period: period(draft.years) })}
            </Text>
          </Animated.View>}
        </Animated.View>}
        <Disclosure label={t('specifications')}>
          {specifications(0)}
          {confirmedNumber(draft.products[0], 'energy') !== undefined && <Text style={styles.hint}>{t('consumptionEvidence', {
            value: `${formatValue((draft.products[0].useHdr ? confirmedNumber(draft.products[0], 'hdr_energy') : undefined) ?? confirmedNumber(draft.products[0], 'energy')!)} ${t(energyLabels[draft.products[0].energyUnit])}`,
          })}</Text>}
          {!history && <Button label={t('correctReading')} onPress={() => begin(0)} />}
        </Disclosure>
        <Disclosure label={t('assumptionsMethod')}>
          {!singleFuel && <Text style={styles.hint}>{electricitySummary(draft.electricity, locale)}</Text>}
          {singleFuel ? fuelMethod() : <ElectricityMethod electricity={draft.electricity} />}
        </Disclosure>
        {history && <Button label={t(history.mode === 'compare' ? 'makeComparisonActive' : 'makeEstimateActive')}
          onPress={() => activateSavedResult(history)} />}
      </View>}

      {screen === 'results' && result && <View style={[styles.section, styles.comparisonPage]}>
        {!native && <View style={styles.comparisonHeading}>
          <Text accessibilityRole="header" style={[styles.heading, styles.grow]}>{t('comparison')}</Text>
          {menuAction}
        </View>}
        {history && <Text accessibilityRole={history.justSaved ? 'alert' : undefined} style={styles.accent}>{t(history.justSaved ? 'comparisonSaved' : 'savedComparisonLabel')}</Text>}
        <View style={styles.comparisonSummary}>
          {comparison ? <>
            <Animated.Text key={savingsHeadline} entering={contentIn} style={styles.caption}>{savingsHeadline}</Animated.Text>
            {comparison.savings > 0 && comparison.savings < 0.5
              ? <Text style={[styles.savings, native && styles.savingsNative]}>{t('belowOneRupee')}</Text>
              : <AnimatedAmount amount={comparison.savings} format={roundMoney} style={[styles.savings, native && styles.savingsNative, wide && styles.savingsWide]} />}
            <Animated.Text key={outcome} entering={contentIn} style={styles.outcome}>{outcome}</Animated.Text>
            <Text style={styles.hint}>{result.pricesKnown ? scope : t('priceMissingScope')}</Text>
            <Text style={styles.hint}>{fuelResult || savingsPercent === undefined || savingsPercent < 1 || savingsPercent > 99
              ? useClaim ?? t(fuelResult ? 'sameFuelUse' : 'sameEnergy')
              : t('namedEfficiency', { name: resourceName!, percent: formatValue(Math.round(savingsPercent)), resource })}</Text>
            {comparison && waterIndex !== null && <Text style={styles.hint}>{t('waterWinner', { name: productName(draft.products[waterIndex], waterIndex) })}</Text>}
          </> : <Text style={styles.body}>{t(result.typeMismatch ? 'differentAppliances' : result.capabilityMismatch ? 'differentWasherCapacity' : result.viewingModeMismatch ? 'differentViewingModes' : fuelResult ? 'needBothFuel' : 'needBothEnergy')}</Text>}
        </View>
        {!history && <View style={styles.periodControl}>
          <View style={styles.comparisonHeading}>
            <Text style={[styles.fieldLabel, styles.grow]}>{t('ownership')}</Text>
            <MotionPressable accessibilityRole="button" onPress={() => { feedback('select'); setAssumptionsOpen(true); }}
              style={styles.compactAction}>
              <Icon name="edit" size={15} color={colors.muted} />
              <Text style={styles.hint}>{t('assumptionsShort')}</Text>
            </MotionPressable>
          </View>
          <Options values={periodOptions} selected={String(draft.years)}
            onSelect={(value) => updateDraft({ ...draft, years: Number(value) })} />
        </View>}
        <Animated.View layout={sectionLayout} style={styles.comparisonTable}>
          <View style={[styles.breakdownRow, styles.columnHeadingRow]}>
            <Text style={[styles.hint, styles.breakdownLabel]}>{t('costMur')}</Text>
            {result.products.map((_, index) => {
              const name = productName(draft.products[index], index);
              const heading = <>
                <Text accessibilityLabel={name} style={[styles.breakdownValue, styles.productColumnName]}>{wrapModelName(name)}</Text>
                {vehicleCode(draft.products[index]) && <Text style={styles.hint}>{vehicleCode(draft.products[index])}</Text>}
              </>;
              return history || draft.editor ? <View key={index} style={styles.productColumnHeading}>{heading}</View>
                : <Pressable key={index} accessibilityRole="button"
                  accessibilityLabel={t('namedProductOptions', { name })}
                  onPress={() => { feedback('select'); setMenuIndex(index === 0 ? 0 : 1); }}
                  style={({ pressed }) => [styles.productColumnHeading, pressed && styles.pressed]}>
                  {heading}
                  <Icon name="more" color={colors.muted} size={18} />
                </Pressable>;
            })}
          </View>
          {([
            [t('purchasePrice'), 'price'],
            [t(fuelResult ? 'monthlyFuel' : result?.typeMismatch ? 'monthlyRunning' : 'monthlyElectricity'), 'monthly'],
            [result.pricesKnown ? scope : t(fuelResult ? 'fuelAfterPeriod' : result.typeMismatch ? 'runningAfterPeriod' : 'energyAfterPeriod', { period: period(draft.years) }), result.pricesKnown ? 'combined' : 'operating'],
          ] as const).map(([label, key]) => <View key={key} style={[styles.breakdownRow, styles.breakdownDivider]}>
            <Text style={[styles.hint, styles.breakdownLabel]}>{label}</Text>
            {result.products.map((product, index) => {
              const value = product[key];
              if (key === 'price' && !history) return <Pressable key={index} accessibilityRole="button"
                accessibilityLabel={t(value === undefined ? 'addNamedPrice' : 'editNamedPrice', { name: productName(draft.products[index], index), value: value === undefined ? '' : compactMoney(value) })}
                onPress={() => showPrice(index === 0 ? 0 : 1)} style={styles.priceCell}>
                <Text style={[styles.breakdownValue, styles.priceCellText, styles.accent]}>{value === undefined ? t('addPriceShort') : compactMoney(value)}</Text>
              </Pressable>;
              return <Text key={index} style={[styles.breakdownValue, (key === 'combined' || key === 'operating') && comparison?.winner === index && styles.accent]}>
                {value === undefined ? t('unavailable') : compactMoney(value)}
              </Text>;
            })}
          </View>)}
          {result.products.some((item) => item.annualWater !== undefined) && <View style={[styles.breakdownRow, styles.breakdownDivider]}>
            <Text style={[styles.hint, styles.breakdownLabel]}>{t('waterAnnualLabel')}</Text>
            {result.products.map((item, index) => <Text key={index} style={styles.breakdownValue}>
              {item.annualWater === undefined ? t('unavailable') : `${formatValue(Math.round(item.annualWater))} L`}
            </Text>)}
          </View>}
        </Animated.View>
        {fuelResult && <>{fuelSummary()}<Text style={styles.hint}>{t('fuelExcluded')}</Text></>}
        {paybackText && <View style={styles.paybackNote}>
          <Text style={styles.hint}>{paybackText}</Text>
          {payback !== null && payback > draft.years && comparison && comparison.winner !== null && <Text style={styles.hint}>{t('paybackPeriodWinner', { period: period(draft.years), name: productName(draft.products[comparison.winner], comparison.winner) })}</Text>}
        </View>}
        {[...new Set(draft.products.map((product) => usageDisclosure(product, true)).filter((line): line is string => Boolean(line)))].map((line) => <Text key={line} style={styles.hint}>{line}</Text>)}

        {result.capacityMismatch && comparison && <Text style={styles.warning}>{t('differenceCapacity')}</Text>}
        {draft.products.every((product) => !product.category || product.category === 'refrigerator' || product.category === 'washer') && result.products.some((product) => product.capacity === undefined) && <Text style={styles.hint}>{t('unknownCapacity')}</Text>}
        {pendingEditor}
        <Button label={t('exploreSavings')} icon="arrow" onPress={() => navigate('savings')} />
        {!history && <Button label={t('finishComparison')} onPress={finishComparison} />}
        {history && !history.justSaved && <Button label={t('makeComparisonActive')} onPress={() => activateSavedResult(history)} />}
      </View>}

      {screen === 'savings' && result && <View style={[styles.section, styles.comparisonPage]}>
        {!native && <Text accessibilityRole="header" style={styles.heading}>{t('exploreSavings')}</Text>}
        {comparison && <View style={styles.detailSection}>
          <Text accessibilityRole="header" style={styles.panelTitle}>{outcome}</Text>
          <Text style={styles.hint}>{result.pricesKnown ? scope : t('priceMissingScope')}</Text>
          {paybackText && <Text style={styles.hint}>{paybackText}</Text>}
          {payback !== null && payback > draft.years && <Text style={styles.hint}>{t('paybackOutside', { period: period(draft.years) })}</Text>}
          <Text accessibilityRole="header" style={styles.panelTitle}>{t(fuelResult ? 'fuelSavings' : waterClaim ? 'electricityAndWater' : 'environmentDetails')}</Text>
          <Text style={styles.body}>{useClaim ?? t(fuelResult ? 'sameFuelUse' : 'sameEnergy')}</Text>
          {waterClaim && <Text style={styles.body}>{waterClaim}</Text>}
        </View>}
        {comparison ? <View style={styles.chartPanel}>
          <Text accessibilityRole="header" style={styles.panelTitle}>{result.pricesKnown ? t(fuelResult ? 'combinedFuelChart' : 'combinedChart') : t(fuelResult ? 'fuelChart' : 'energyChart')}</Text>
          <CostChart lines={comparison.products} years={draft.years} payback={comparison.payback} compact={native} operatingOnly={!result.pricesKnown} />
          {comparison.products.map((product, index) => <View key={index} style={styles.legend}>
            <View style={[styles.swatch, index === 1 && styles.swatchLime]} />
            <Text style={[styles.hint, styles.grow]}>{productName(draft.products[index], index)}</Text>
            <Text style={styles.total}>{compactMoney(product.total)}</Text>
          </View>)}
        </View> : <Text style={styles.body}>{t(result.typeMismatch ? 'differentAppliances' : result.capabilityMismatch ? 'differentWasherCapacity' : result.viewingModeMismatch ? 'differentViewingModes' : fuelResult ? 'needBothFuel' : 'needBothEnergy')}</Text>}
        <View style={styles.detailSection}>
          <Text accessibilityRole="header" style={styles.panelTitle}>{t('financialBreakdown')}</Text>
          <View style={styles.comparisonTable}>
            <View style={styles.breakdownRow}>
              <Text style={[styles.hint, styles.breakdownLabel]}>{t('costMur')}</Text>
              {result.products.map((_, index) => <Text key={index} style={styles.breakdownValue}>{wrapModelName(productName(draft.products[index], index))}</Text>)}
            </View>
            {([[t('purchasePrice'), 'price'], [t(fuelResult ? 'monthlyFuel' : result?.typeMismatch ? 'monthlyRunning' : 'monthlyElectricity'), 'monthly'], [t(fuelResult ? 'annualFuel' : result?.typeMismatch ? 'annualRunning' : 'annualElectricity'), 'annual'], [t(fuelResult ? 'projectedFuel' : result?.typeMismatch ? 'projectedRunning' : 'projectedElectricity'), 'operating'], [scope, 'combined']] as const)
              .map(([label, key]) => <View key={key} style={[styles.breakdownRow, styles.breakdownDivider]}>
                <Text style={[styles.hint, styles.breakdownLabel]}>{label}</Text>
                {result.products.map((product, index) => <Text key={index} style={styles.breakdownValue}>
                  {product[key] === undefined ? t('unavailable') : exactMoney(product[key])}
                </Text>)}
              </View>)}
          </View>
        </View>
        <View style={styles.detailSection}>
          <Text accessibilityRole="header" style={styles.panelTitle}>{t('technicalSpecifications')}</Text>
          {specifications(0)}{specifications(1)}
          {!fuelResult && !result.typeMismatch && <Text style={styles.hint}>{t('checkSize')}</Text>}
        </View>
        <View style={styles.detailSection}>
          <Text accessibilityRole="header" style={styles.panelTitle}>{t('methodology')}</Text>
          {result.typeMismatch ? null : fuelResult ? fuelMethod() : <>
            <Text style={styles.hint}>{electricitySummary(draft.electricity, locale)}</Text>
            <ElectricityMethod electricity={draft.electricity} />
          </>}
        </View>
      </View>}
      {!native && screen !== 'home' && <View style={styles.footer}><Text style={styles.footerText}>{t('tagline')}</Text><Text style={styles.footerText}>{t('market')}</Text></View>}
    </ScrollView>}
    </Animated.View>}
    {ready && screen !== 'scan' && <View style={styles.tabBar}>
      <Pressable accessibilityRole={native ? 'tab' : 'button'} accessibilityState={{ selected: screen === 'home' }}
        onPress={() => { feedback('select'); navigate('home'); }} style={({ pressed }) => [styles.tab, pressed && styles.pressed]}>
        <Icon name="home" color={screen === 'home' ? colors.lime : colors.muted} />
        <Text style={[styles.tabLabel, screen === 'home' && styles.accent]}>{t('home')}</Text>
      </Pressable>
      <View style={styles.tab}>
        <MotionPressable accessibilityRole="button" onPress={startHomeScan} style={styles.globalScan}>
          <Icon name="scan" color={colors.background} size={20} />
          <Text style={[styles.tabLabel, styles.primaryLabel]}>{t('scanNav')}</Text>
        </MotionPressable>
      </View>
      <Pressable accessibilityRole={native ? 'tab' : 'button'} accessibilityState={{ selected: screen !== 'home' && comparing }}
        onPress={() => { feedback('select'); openComparison(); }} style={({ pressed }) => [styles.tab, pressed && styles.pressed]}>
        <Icon name="compare" color={screen !== 'home' && comparing ? colors.lime : colors.muted} />
        <Text style={[styles.tabLabel, screen !== 'home' && comparing && styles.accent]}>{t('compare')}</Text>
      </Pressable>
    </View>}
    {resultNotice && (screen === 'analysis' || screen === 'results') && <Animated.View pointerEvents="none"
      entering={contentIn} style={[styles.resultNotice, { bottom: 68 + bottomInset }]}>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.resultNoticeText}>{t(resultNotice.key)}</Text>
    </Animated.View>}
    <Modal transparent visible={Boolean(visualReview) || Boolean(catalogueReview) || languageOpen || libraryOpen || assumptionsOpen || comparisonMenu || priceIndex !== undefined || menuIndex !== undefined || Boolean(confirmation)}
      animationType={native && !reducedMotion ? "fade" : "none"} onRequestClose={() => { if (visualReview) rescanMatch(visualReview.scan); else if (catalogueReview) rescanMatch(catalogueReview.scan); setLanguageOpen(false); setLibraryOpen(false); setAssumptionsOpen(false); setComparisonMenu(false); setPriceIndex(undefined); setMenuIndex(undefined); setConfirmation(undefined); if (priceIndex !== undefined || assumptionsOpen) setResultNotice({ key: 'changesCancelled' }); }}>
      <SafeAreaView style={styles.modalShade}>
        <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets
          style={styles.priceModalScroll} contentContainerStyle={[styles.priceModalContent, native && styles.menuSheet]}>
          <Animated.View entering={native ? screenEntrance.scan : undefined} layout={sectionLayout} accessibilityViewIsModal style={styles.modalCard}>
            {native && <View style={styles.sheetHandle} accessibilityElementsHidden />}
            {visualReview ? <VisualReview candidates={visualReview.candidates}
              onFallback={() => rescanMatch(visualReview.scan)}
              onConfirm={(product) => {
                const message = finishScan({ ...visualReview.scan, visual_candidates: undefined }, product);
                setVisualReview(undefined);
                if (message === 'labelConflictsKept') { back(); setScanNote('labelConflicts'); }
              }} /> : catalogueReview ? <>
              <Text accessibilityRole="header" style={styles.panelTitle}>{t('catalogueConfirm')}</Text>
              <Text style={styles.hint}>{t('catalogueConfirmHelp')}</Text>
              {catalogueReview.candidates.map((item) => <View key={`${item.brand}:${item.variant ?? item.model}`}>
                <Button label={`${item.brand} ${item.model}`} onPress={() => {
                  const message = finishScan(catalogueReview.scan, item);
                  setCatalogueReview(undefined);
                  if (message) setScanNote(message === 'labelConflictsKept' ? 'labelConflicts' : '');
                  if (message) back();
                }} />
                {item.variant && item.variant !== item.model && <Text style={styles.hint}>{item.variant}</Text>}
              </View>)}
              {catalogueReview.candidates.some((item) => isFuelCategory(item.category)) && <Text style={styles.hint}>{t('vehicleScanTargets')}</Text>}
              <Button label={t('catalogueRescan')} onPress={() => rescanMatch(catalogueReview.scan)} />
            </> : libraryOpen ? <>
              <Text accessibilityRole="header" style={styles.panelTitle}>{t('savedResults')}</Text>
              {hasMeaningfulDraft(session.estimate) && <Button label={resultLabel('estimate', session.estimate)}
                onPress={() => { setLibraryOpen(false); openEstimate(); }} />}
              {hasMeaningfulDraft(session.compare) && <Button label={t('resumeComparison')}
                onPress={() => { setLibraryOpen(false); openComparison(); }} />}
              {savedResults.map((item, index) => <Button key={index} label={resultLabel(item.mode, item.draft)}
                onPress={() => { setLibraryOpen(false); openSavedResult(item); }} />)}
              {!savedResults.length && !hasMeaningfulDraft(session.estimate) && !hasMeaningfulDraft(session.compare)
                && <Text style={styles.hint}>{t('homeRecentEmpty')}</Text>}
              <Button label={t('cancel')} onPress={() => setLibraryOpen(false)} />
            </> : languageOpen ? <>
              <Text accessibilityRole="header" style={styles.panelTitle}>{t('language')}</Text>
              {languages.map((option) => <Pressable key={option} accessibilityRole="radio"
                accessibilityState={{ checked: language === option }} accessibilityLanguage={option}
                onPress={() => { if (language !== option) feedback('select'); chooseLanguage(option); setLanguageOpen(false); }}
                style={({ pressed }) => [styles.button, language === option && styles.preferred, pressed && styles.pressed]}>
                <Text style={[styles.buttonLabel, language === option && styles.accent]}>{languageNames[option]}</Text>
              </Pressable>)}
              <Button label={t('cancel')} onPress={() => setLanguageOpen(false)} />
            </> : confirmation ? <>
              <Text accessibilityRole="header" style={styles.panelTitle}>{confirmation.title}</Text>
              <Text style={styles.body}>{confirmation.detail}</Text>
              <Button label={confirmation.action} primary onPress={() => { setConfirmation(undefined); confirmation.run(); }} />
              <Button label={t('cancel')} onPress={() => setConfirmation(undefined)} />
            </> : assumptionsOpen ? <>
              <Text accessibilityRole="header" style={styles.panelTitle}>{t('assumptionsShort')}</Text>
              <AssumptionsEditor draft={draft} onChange={(values) => updateDraft({ ...draft, ...values })}
                onApplied={() => { setAssumptionsOpen(false); setResultNotice({ key: 'resultUpdated' }); }} />
              <Button label={t('cancel')} onPress={() => { setAssumptionsOpen(false); setResultNotice({ key: 'changesCancelled' }); }} />
            </> : comparisonMenu ? <>
              <Text accessibilityRole="header" style={styles.panelTitle}>{t('comparisonOptions')}</Text>
              {!draft.editor && ([0, 1] as const).map((index) => <Button key={index}
                label={t('optionsProduct', { number: index + 1 })}
                onPress={() => { setComparisonMenu(false); setMenuIndex(index); }} />)}
              <Button label={t('newComparison')} onPress={() => { setComparisonMenu(false); startNewComparison(); }} />
              <Button label={t('cancel')} onPress={() => setComparisonMenu(false)} />
            </> : menuIndex !== undefined ? <>
              <Text accessibilityRole="header" style={styles.panelTitle}>{productName(draft.products[menuIndex], menuIndex)}</Text>
              <Button label={t('renameProduct')} onPress={() => { setMenuIndex(undefined); begin(menuIndex, false, true); }} />
              <Button label={t('editProduct')} onPress={() => { setMenuIndex(undefined); begin(menuIndex); }} />
              <Button label={confirmedNumber(draft.products[menuIndex], 'price') === undefined ? t('addPrice') : t('editPrice')}
                onPress={() => showPrice(menuIndex)} />
              <Button label={t('scanAnother')} onPress={() => { setMenuIndex(undefined); openScan(menuIndex, 'label'); }} />
              <Button label={t('replaceProduct')} onPress={() => { setMenuIndex(undefined); openScan(menuIndex, 'replace'); }} />
              <Button label={t('removeProduct')} onPress={() => { setMenuIndex(undefined); remove(menuIndex); }} />
              <Button label={t('cancel')} onPress={() => setMenuIndex(undefined)} />
            </> : priceIndex !== undefined && <>
              <Text accessibilityRole="header" style={styles.panelTitle}>{t('purchasePrice')}</Text>
              <Text style={styles.hint}>{productName(draft.products[priceIndex], priceIndex)}</Text>
              <Field key={priceIndex} label={t('priceInput')} value={priceText} numeric error={priceError}
                  onChange={(text) => { setPriceText(text); setPriceError(''); }} onSubmit={savePrice} />
                {(() => {
                  const price = parseLocalNumber(priceText);
                  if (price.kind === 'ambiguous') return <NumberChoices options={price.options} currency onSelect={(value) => {
                    setPriceText(canonicalNumber(value)); setPriceError('');
                  }} />;
                  return price.kind === 'number' ? <Text style={styles.hint}>{t('priceUsed', { price: exactMoney(price.value) })}</Text> : null;
                })()}
                <Button label={t('savePrice')} primary onPress={savePrice} />
              {confirmedNumber(draft.products[priceIndex], 'price') === undefined && <Button label={t('scanPrice')}
                onPress={() => { setPriceIndex(undefined); openScan(priceIndex, 'label', false, true); }} />}
              <Button label={t('cancel')} onPress={cancelPrice} />
            </>}
          </Animated.View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  </SafeAreaView>;
}
const styles = StyleSheet.create({
  homeBenefit: { color: colors.text, fontFamily: fonts.bold, fontSize: 37, lineHeight: 39, letterSpacing: -1.55 },
  homeIntro: { gap: 11, paddingHorizontal: 8 },
  homeHelp: { color: colors.muted, fontFamily: fonts.regular, fontSize: 15, lineHeight: 21 },
  homeScanCard: { minHeight: 85, borderRadius: 20, paddingHorizontal: 18, paddingVertical: 12, gap: 13,
    flexDirection: 'row', alignItems: 'center', backgroundColor: colors.lime },
  homeScanIcon: { paddingRight: 12, borderRightWidth: StyleSheet.hairlineWidth, borderColor: colors.muted },
  homeScanCopy: { flex: 1, minWidth: 0, gap: 4 },
  homeScanTitle: { color: colors.background, fontFamily: fonts.bold, fontSize: 19, lineHeight: 23 },
  homeScanSubtitle: { color: colors.surface, fontFamily: fonts.medium, fontSize: 13, lineHeight: 17 },
  homeGuide: { marginTop: 32, gap: 17, paddingHorizontal: 2 },
  homeSectionTitle: { color: colors.text, fontFamily: fonts.bold, fontSize: 18, lineHeight: 22, letterSpacing: -0.3 },
  homeGuideGrid: { flexDirection: 'row', gap: 13 },
  homeGuideItem: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 },
  homeGuideTile: { width: 78, height: 89, alignItems: 'center', justifyContent: 'center',
    borderRadius: 17, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, backgroundColor: colors.surface },
  homeGuideTileNarrow: { width: 55, height: 73 },
  homeGuideTitle: { color: colors.text, fontFamily: fonts.bold, fontSize: 14, lineHeight: 17 },
  homeGuideText: { color: colors.muted, fontFamily: fonts.regular, fontSize: 13, lineHeight: 17 },
  homeRecents: { marginTop: 33, gap: 10 },
  homeRecentHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 2 },
  homeViewAll: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6 },
  homeRecentEmpty: { minHeight: 82, paddingHorizontal: 24, paddingVertical: 12, gap: 19,
    flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  homeRecentList: { backgroundColor: colors.surface, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line, paddingHorizontal: 12 },
  homeRecentRow: { minHeight: 54, paddingVertical: 7, flexDirection: 'row', alignItems: 'center', gap: 9 },
  currentResultCard: { minHeight: 72, backgroundColor: colors.surface, borderRadius: 13, borderWidth: 1,
    borderColor: colors.line, padding: 14, gap: 12, flexDirection: 'row', alignItems: 'center' },
  currentResultContent: { flex: 1, minWidth: 0, gap: 3 },
  cardLabel: { color: colors.muted, fontFamily: fonts.medium, fontSize: 13, lineHeight: 18 },
  cardFigure: { color: colors.lime, fontFamily: fonts.medium, fontSize: 13, lineHeight: 18 },
  inlineActionLabel: { color: colors.lime, fontFamily: fonts.semibold, fontSize: 14 },
  estimateAdjust: { minHeight: 44, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 7 },
  estimateCompare: { minHeight: 52, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: colors.lime,
    borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 10 },
  estimatePrice: { backgroundColor: colors.surface, borderRadius: 15, paddingHorizontal: 16, paddingVertical: 10,
    borderWidth: 1, borderColor: colors.line },
  priceCardOutline: { position: 'absolute', top: -1, right: -1, bottom: -1, left: -1, borderRadius: 15, borderWidth: 1, borderColor: colors.lime },
  estimatePriceAction: { minHeight: 50, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  priceCardCopy: { gap: 4 },
  priceCardIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.background, justifyContent: 'center', alignItems: 'center' },
  priceAmount: { color: colors.text, fontFamily: fonts.bold, fontSize: 22, fontVariant: ['tabular-nums'] },
  priceCardTotal: { marginTop: 8, paddingTop: 9, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  resultNotice: { position: 'absolute', alignSelf: 'center', maxWidth: '86%', paddingHorizontal: 16,
    paddingVertical: 10, borderRadius: 18, borderWidth: 1, borderColor: colors.muted, backgroundColor: colors.surface },
  resultNoticeText: { color: colors.text, fontFamily: fonts.medium, fontSize: 14, textAlign: 'center' },
  priceCell: { flex: 1, flexBasis: 0, minWidth: 0, minHeight: 44, justifyContent: 'center' },
  priceCellText: { flex: 0, flexBasis: 'auto', textDecorationLine: 'underline' },
  catalogueThumbnail: { width: 38, height: 44 },
  identity: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  sourceLink: { color: colors.lime, minHeight: 44, paddingVertical: 12, textDecorationLine: 'underline' },
  disclosure: { gap: 10 },
  disclosureButton: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingVertical: 8 },
  preferred: { borderColor: colors.lime },
  manualAction: { minHeight: 46, alignItems: 'center', justifyContent: 'center' },
  priceModalScroll: { width: '100%', maxWidth: 400 },
  menuSheet: { justifyContent: 'flex-end' },
  sheetHandle: { alignSelf: 'center', width: 32, height: 4, borderRadius: 2, backgroundColor: colors.muted, opacity: 0.55 },
  motionScreen: { flex: 1 },
  priceModalContent: { flexGrow: 1, justifyContent: 'center' },
  invalidInput: { borderColor: colors.error },
  modalShade: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, backgroundColor: '#101110CC' },
  modalCard: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: 16, padding: 18, gap: 14, width: '100%', maxWidth: 400 },
  screen: { flex: 1, backgroundColor: colors.background },
  wrap: { width: '100%', maxWidth: 1280, alignSelf: 'center', paddingHorizontal: 22, paddingBottom: 24, flexGrow: 1 },
  nativeNavigation: { minHeight: 50, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  nativeBack: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  nativeNavigationTitle: { flex: 1, textAlign: 'center', fontFamily: fonts.semibold, color: colors.text, fontSize: 17 },
  referenceHome: { width: '100%', maxWidth: 530, paddingTop: 15, paddingHorizontal: '5%', paddingBottom: 28 },
  homeWordmarkRow: { paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  languageButton: { minHeight: 36, borderRadius: 21, paddingHorizontal: 12, gap: 7, flexDirection: 'row',
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, alignItems: 'center', backgroundColor: colors.surface },
  nativeWordmark: { color: colors.text, fontFamily: fonts.bold, fontSize: 37, lineHeight: 43, letterSpacing: -2.3 },
  emptyComparison: { flexGrow: 1, width: '100%', maxWidth: 500, alignSelf: 'center', paddingTop: 12 },
  emptyPageTitle: { color: colors.text, fontFamily: fonts.bold, fontSize: 30, letterSpacing: -0.7 },
  emptyContent: { flexGrow: 1, justifyContent: 'center', paddingTop: 38, paddingBottom: 44, alignItems: 'stretch' },
  emptyIllustration: { width: 154, height: 110, alignSelf: 'center', marginBottom: 33 },
  emptyHeadline: { color: colors.text, fontFamily: fonts.bold, fontSize: 34, lineHeight: 40, letterSpacing: -1.1, textAlign: 'center' },
  emptyDescription: { color: colors.muted, fontFamily: fonts.regular, fontSize: 16, lineHeight: 23, textAlign: 'center', marginTop: 20, marginBottom: 22 },
  emptyScanButton: { minHeight: 60, borderRadius: 15, backgroundColor: colors.lime, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 12 },
  emptyScanLabel: { flexShrink: 1, color: colors.background, fontFamily: fonts.semibold, fontSize: 18, textAlign: 'center' },
  emptyManualLabel: { color: colors.muted, fontFamily: fonts.medium, fontSize: 16, textAlign: 'center', marginTop: 10 },
  savingsNative: { fontSize: 50, lineHeight: 56 },
  periodControl: { gap: 4, marginTop: 1 },
  horizontalOptions: { flexWrap: 'nowrap' },
  horizontalOption: { flexBasis: 'auto', paddingHorizontal: 12 },
  periodOptions: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, borderRadius: 10, backgroundColor: colors.surface, padding: 3 },
  periodOption: { flexGrow: 1, flexBasis: 52, minHeight: 44, paddingHorizontal: 4, justifyContent: 'center', alignItems: 'center', borderRadius: 7, borderWidth: 1, borderColor: 'transparent' },
  periodSelected: { backgroundColor: colors.background, borderColor: colors.line },
  periodLabel: { color: colors.text, fontFamily: fonts.semibold, fontSize: 13, fontVariant: ['tabular-nums'] },
  wrapWide: { paddingHorizontal: 60 },
  header: { minHeight: 73, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderColor: colors.line },
  wordmarkHit: { minHeight: 48, justifyContent: 'center' },
  wordmark: { fontFamily: fonts.bold, fontSize: 34, letterSpacing: -2.2, color: colors.text },
  accent: { color: colors.lime },
  hero: { paddingTop: 36, paddingBottom: 42, gap: 28, flex: 1, justifyContent: 'center' },
  heroCopy: { gap: 28, marginTop: 28 },
  body: { fontSize: 15, lineHeight: 23, fontFamily: fonts.regular, color: colors.muted },
  grow: { flex: 1, minWidth: 0 },
  button: { minHeight: 49, paddingHorizontal: 14, paddingVertical: 10, borderWidth: 1, borderColor: colors.line, borderRadius: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  primary: { backgroundColor: colors.lime, borderColor: colors.lime },
  buttonLabel: { color: colors.text, fontFamily: fonts.semibold, fontSize: 13, flexShrink: 1 },
  primaryLabel: { color: colors.background },
  pressed: { opacity: 0.72 },
  back: { minHeight: 47, flexDirection: 'row', gap: 8, alignItems: 'center', alignSelf: 'flex-start' },
  section: { gap: 16, paddingTop: 8, paddingBottom: 36, flexGrow: 1 },
  heading: { fontFamily: fonts.bold, fontSize: 38, lineHeight: 43, letterSpacing: -1.8, color: colors.text },
  rowTitle: { fontFamily: fonts.semibold, color: colors.text, fontSize: 17 },
  hint: { fontFamily: fonts.regular, color: colors.muted, fontSize: 13, lineHeight: 19 },
  panel: { gap: 12, padding: 16, borderColor: colors.line, borderWidth: 1, borderRadius: 10, backgroundColor: colors.surface },
  panelTitle: { fontFamily: fonts.semibold, color: colors.text, fontSize: 20, letterSpacing: -0.5 },
  field: { gap: 6 },
  fieldLabel: { fontFamily: fonts.medium, color: colors.text, fontSize: 13 },
  inputBox: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 11, gap: 8, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.line, borderRadius: 7 },
  input: { flex: 1, minWidth: 0, minHeight: 44, paddingVertical: 9, color: colors.text, fontFamily: fonts.regular, fontSize: 16 },
  numeric: { fontVariant: ['tabular-nums'] },
  assumptions: { gap: 12, paddingTop: 15, borderTopWidth: 1, borderColor: colors.line },
  error: { fontFamily: fonts.medium, color: colors.error, fontSize: 14 },
  summary: { gap: 9 },
  caption: { fontFamily: fonts.semibold, color: colors.muted, letterSpacing: 2, fontSize: 11, marginTop: 8 },
  savings: { fontFamily: fonts.bold, color: colors.lime, fontVariant: ['tabular-nums'], fontSize: 53, letterSpacing: -3 },
  savingsWide: { fontSize: 74, letterSpacing: -4 },
  warning: { fontFamily: fonts.medium, color: colors.error, fontSize: 13, lineHeight: 19 },
  chartPanel: { minWidth: 0, gap: 12, padding: 16, borderColor: colors.line, borderWidth: 1, borderRadius: 10, backgroundColor: colors.surface },
  legend: { flexDirection: 'row', gap: 9, alignItems: 'center' },
  swatch: { width: 15, height: 2, backgroundColor: colors.muted },
  swatchLime: { backgroundColor: colors.lime },
  total: { color: colors.text, fontFamily: fonts.semibold, fontVariant: ['tabular-nums'], fontSize: 14 },
  resultActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  comparisonPage: { gap: 18, width: '100%', maxWidth: 640, alignSelf: 'center' },
  comparisonHeading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  comparisonSummary: { gap: 7, paddingTop: 7 },
  outcome: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 23, color: colors.text },
  compactAction: { minHeight: 44, flexShrink: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 6 },
  comparisonTable: { paddingHorizontal: 12, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, borderRadius: 14 },
  columnHeadingRow: { alignItems: 'flex-start' },
  productColumnHeading: { flex: 1, flexBasis: 0, minWidth: 0, minHeight: 44, alignItems: 'flex-end', gap: 4, paddingVertical: 4 },
  productColumnName: { flex: 0, flexBasis: 'auto', alignSelf: 'stretch', lineHeight: 18 },
  paybackNote: { gap: 3, paddingLeft: 10, borderLeftWidth: 2, borderColor: colors.line },
  detailSection: { gap: 10, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingTop: 16 },
  breakdownRow: { flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 44, paddingVertical: 7 },
  breakdownDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  breakdownLabel: { flex: 1, flexBasis: 0, minWidth: 0 },
  breakdownValue: { flex: 1, flexBasis: 0, minWidth: 0, textAlign: 'right', color: colors.text, fontFamily: fonts.semibold, fontSize: 13, fontVariant: ['tabular-nums'] },
  globalScan: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, minHeight: 44,
    paddingHorizontal: 13, borderRadius: 24, backgroundColor: colors.lime },
  tabBar: { alignSelf: 'center', width: '83%', maxWidth: 560, marginHorizontal: '8.6%', flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  tab: { flex: 1, minHeight: 56, alignItems: 'center', justifyContent: 'center', gap: 5 },
  tabLabel: { color: colors.muted, fontFamily: fonts.medium, fontSize: 11 },
  footer: { minHeight: 52, borderTopWidth: 1, borderColor: colors.line, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  footerText: { color: colors.muted, fontFamily: fonts.medium, fontSize: 11 },
});
