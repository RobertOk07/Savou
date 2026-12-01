import { Fragment, useEffect, useState } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedProps, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Circle, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import { useLocale } from './LocaleProvider';
import { colors, fonts } from './theme';
import { motionTiming } from './motion';

const paths = {
  home: 'M2.5 10.5 12 2l9.5 8.5v11h-19Z',
  compare: 'M21 7H3m4-4L3 7l4 4M3 17h18m-4-4 4 4-4 4',
  fridge: 'M7 2.5h10a2 2 0 0 1 2 2v15a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-15a2 2 0 0 1 2-2ZM5 9h14M8 5.5v1m0 5v3m-1 6v1m10-1v1',
  washer: 'M4 3h16v18H4zM4 8h16M7 5.5h1m3 0h1M16 14a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  bike: 'M8 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm14 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM5 17l4-6h5l5 6m-5-6-2 6H5m10-9h3l1 3',
  air: 'M3 5h18v9H3zM6 11h12m-9 6v3m3-3v4m3-4v3',
  arrow: 'M4 12h15m-6-6 6 6-6 6',
  back: 'm14 5-7 7 7 7',
  chevron: 'm9 5 7 7-7 7',
  scan: 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5M7 12h10',
  edit: 'm4 16 11-11 4 4L8 20H4zm9-9 4 4',
  close: 'm6 6 12 12M18 6 6 18',
  flash: 'm13 2-8 12h6l-1 8 9-12h-6z',
  photo: 'M3 4h18v16H3zM3 16l5-5 4 4 3-3 6 6M15 8h.01',
  more: 'M5 12h.01m7 0h.01m7 0h.01',
  chart: 'M3 4v16h18M7 15l4-4 4 2 5-6',
};
export type IconName = keyof typeof paths;

export function Icon({ name, color = colors.text, size = 24 }: { name: IconName; color?: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d={paths[name]} fill="none" stroke={color} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

export function Scanner() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 440 300">
      <Rect x={106} y={36} width={228} height={228} rx={16} fill={colors.background} stroke={colors.line} strokeDasharray="4 6" />
      <Path d="M151 65h-12a10 10 0 0 0-10 10v12m160-22h12a10 10 0 0 1 10 10v12M129 213v12a10 10 0 0 0 10 10h12m160-22v12a10 10 0 0 1-10 10h-12" stroke={colors.lime} strokeWidth={2} fill="none" />
      <Rect x={180} y={88} width={80} height={124} rx={9} fill={colors.surface} stroke={colors.muted} strokeWidth={1.5} />
      <Path d="M180 130h80m-68-28v15m0 24v16m-2 55v5m60-5v5" stroke={colors.muted} strokeWidth={1.5} strokeLinecap="round" />
      <Line x1={124} y1={152} x2={316} y2={152} stroke={colors.lime} strokeWidth={1.5} />
      <Circle cx={316} cy={152} r={3} fill={colors.lime} />
    </Svg>
  );
}

export function DocumentScan() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 140 115">
      <Path d="M3 31V3h28m78 0h28v28M3 84v28h28m78 0h28V84"
        stroke={colors.lime} strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <Path d="M20 29h99M20 42h77M20 74h99M20 87h58"
        stroke={colors.muted} strokeOpacity={0.55} strokeWidth={1.5} strokeLinecap="round" fill="none" />
      <Line x1={6} y1={57} x2={135} y2={57} stroke={colors.lime} strokeWidth={2.5} strokeLinecap="round" />
      <Circle cx={135} cy={57} r={4.5} fill={colors.lime} />
    </Svg>
  );
}

export function CompareProductsIllustration() {
  return <Svg width="100%" height="100%" viewBox="0 0 160 114">
    <Rect x={3} y={22} width={55} height={70} rx={9} fill={colors.surface} stroke={colors.muted} strokeWidth={1.7} />
    <Rect x={102} y={22} width={55} height={70} rx={9} fill={colors.surface} stroke={colors.muted} strokeWidth={1.7} />
    <Path d="M17 43h27m-27 12h22m-22 12h15m84 0 8-11 7 5 12-18"
      stroke={colors.muted} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    <Path d="M68 44h24m-7-8 7 8-7 8M93 69H68m8-8-8 8 8 8"
      stroke={colors.lime} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" fill="none" />
  </Svg>;
}

const AnimatedLine = Animated.createAnimatedComponent(Line);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedPath = Animated.createAnimatedComponent(Path);

function ChartLine({ left, right, start, end, index }: {
  left: number; right: number; start: number; end: number; index: number;
}) {
  const from = useSharedValue(start);
  const to = useSharedValue(end);
  useEffect(() => {
    from.value = withTiming(start, motionTiming.values);
    to.value = withTiming(end, motionTiming.values);
  }, [start, end, from, to]);
  const points = useAnimatedProps(() => ({ y1: from.value, y2: to.value }));
  return <AnimatedLine animatedProps={points} x1={left} x2={right}
    stroke={index === 0 ? colors.muted : colors.lime}
    strokeWidth={2.5} strokeDasharray={index === 0 ? '7 4' : undefined} />;
}

function ChartMarker({ x, y, labelX, bottom }: { x: number; y: number; labelX: number; bottom: number }) {
  const cx = useSharedValue(x);
  const cy = useSharedValue(y);
  const label = useSharedValue(labelX);
  useEffect(() => {
    cx.value = withTiming(x, motionTiming.values);
    cy.value = withTiming(y, motionTiming.values);
    label.value = withTiming(labelX, motionTiming.values);
  }, [x, y, labelX, cx, cy, label]);
  const position = useAnimatedProps(() => ({ cx: cx.value, cy: cy.value }));
  const leader = useAnimatedProps(() => ({ d: `M${label.value + 51} 17 H${cx.value} V${bottom}` }));
  return <>
    <AnimatedPath animatedProps={leader} stroke={colors.text} strokeDasharray="3 4" fill="none" />
    <AnimatedCircle animatedProps={position} r={4} fill={colors.text} />
  </>;
}

export function CostChart({ lines, years, payback, compact = false, operatingOnly = false }: {
  lines: readonly [{ price: number; total: number }, { price: number; total: number }];
  years: number;
  payback: number | null;
  compact?: boolean;
  operatingOnly?: boolean;
}) {
  const { t, chartMoney, formatValue, period } = useLocale();
  const [width, setWidth] = useState(320);
  const height = compact ? 148 : 178;
  const left = 71;
  const right = Math.max(left + 50, width - 9);
  const top = 29;
  const bottom = height - 23;
  const peak = Math.max(...lines.map(({ total }) => total), 1);
  const magnitude = 10 ** Math.floor(Math.log10(peak / 3));
  const step = [1, 2, 2.5, 5, 10].map((value) => value * magnitude)
    .find((value) => value >= peak / 3) ?? magnitude * 10;
  const y = (cost: number) => bottom - (cost / (step * 3)) * (bottom - top);
  const x = (time: number) => left + (time / years) * (right - left);
  const point = payback !== null && payback <= years ? payback : null;
  const pointX = point === null ? left : x(point);
  const pointY = point === null ? bottom : y(lines[0].price + (lines[0].total - lines[0].price) * (point / years));
  const annotationX = Math.max(left, Math.min(pointX - 51, right - 155));
  const labelProps = { fill: colors.muted, fontSize: 10, fontFamily: fonts.medium };
  return (
    <View onLayout={({ nativeEvent }) => setWidth(Math.round(nativeEvent.layout.width))}
      accessible accessibilityRole="image" accessibilityLabel={point === null
        ? t('chartNoBreakEven')
        : t('chartBreakEven', { period: period(point) })}>
      <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
        {[0, 1, 2, 3].map((index) => {
          const value = index * step;
          const row = y(value);
          return <Fragment key={index}>
            <SvgText {...labelProps} x={left - 8} y={row + 3} textAnchor="end">
              {chartMoney(value)}
            </SvgText>
            <Line x1={left} x2={right} y1={row} y2={row} stroke={colors.line} strokeDasharray={index === 0 ? undefined : '3 5'} />
          </Fragment>;
        })}
        {lines.map((item, index) => <ChartLine key={index} left={left} right={right}
          start={y(item.price)} end={y(item.total)} index={index} />)}
        {point !== null && <>
          <ChartMarker x={pointX} y={pointY} labelX={annotationX} bottom={bottom} />
          <SvgText {...labelProps} fill={colors.text} x={annotationX} y={12}>
            {t('breakEven', { period: period(point, true) })}
          </SvgText>
        </>}
        <SvgText {...labelProps} x={left} y={height - 5}>{t(operatingOnly ? 'chartStart' : 'chartPurchase')}</SvgText>
        <SvgText {...labelProps} x={right} y={height - 5} textAnchor="end">{t('chartYear', { value: formatValue(years) })}</SvgText>
      </Svg>
    </View>
  );
}

export function HomeSymbol({ name, size }: { name: 'globe' | 'down' | 'barcode' | 'energy'; size: number }) {
  const arrows = ['#159447', '#72BD4C', '#EFEB33', '#F7A520', '#EC382A'];
  return <Svg width={size} height={size} viewBox="0 0 48 48" accessibilityElementsHidden aria-hidden>
    {name === 'energy' ? arrows.map((color, index) => {
      const y = 3 + index * 9;
      const tip = 19 + index * 6;
      return <Path key={color} d={`M3 ${y}h${tip - 7}l4 3.5-4 3.5H3Q2 ${y + 7} 2 ${y + 6}V${y + 1}Q2 ${y} 3 ${y}Z`} fill={color} />;
    }) : name === 'globe' ? <>
      <Circle cx={24} cy={24} r={18} stroke={colors.text} strokeWidth={3.5} fill="none" />
      <Path d="M6 24h36M24 6c-12 9-12 27 0 36 12-9 12-27 0-36Z" stroke={colors.text} strokeWidth={3.5} fill="none" />
    </> : <Path d={name === 'down' ? 'm13 19 11 11 11-11'
      : 'M14 5H9a4 4 0 0 0-4 4v6m29-10h5a4 4 0 0 1 4 4v6M5 33v6a4 4 0 0 0 4 4h5m29-10v6a4 4 0 0 1-4 4h-5M14 18v12m5-12v12m5-12v12m5-12v12m5-12v12'}
      fill="none" stroke={name === 'down' ? colors.muted : colors.background} strokeWidth={name === 'down' ? 5 : 2.6} strokeLinecap="round" strokeLinejoin="round" />}
  </Svg>;
}
