import { Stack } from 'expo-router';
import { LocaleProvider } from '../src/LocaleProvider';
import { colors } from '../src/theme';

export default function RootLayout() {
  return <LocaleProvider><Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }} /></LocaleProvider>;
}
