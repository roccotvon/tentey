import { Tabs } from 'expo-router/js-tabs';
import { View } from 'react-native';

import { OfflinePill } from '@/components/navigation/OfflinePill';
import { TabBar } from '@/components/navigation/TabBar';
import { useTheme } from '@/theme/ThemeProvider';

/** Home, Teams, Notes, Chats (Tentey and your DMs) and Schedule, in a floating capsule. Teams sits right after Home. */
export default function TabsLayout() {
  const { colors } = useTheme();
  return (
    <View style={{ flex: 1 }}>
      <Tabs tabBar={(props) => <TabBar {...props} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.bg }, animation: 'fade' }}>
        <Tabs.Screen name="home" options={{ title: 'Home' }} />
        <Tabs.Screen name="teams" options={{ title: 'Teams' }} />
        <Tabs.Screen name="notes" options={{ title: 'Notes' }} />
        <Tabs.Screen name="ask" options={{ title: 'Chats' }} />
        <Tabs.Screen name="schedule" options={{ title: 'Schedule' }} />
      </Tabs>
      <OfflinePill />
    </View>
  );
}
