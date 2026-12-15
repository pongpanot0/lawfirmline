import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'walkthrough:v1:seen';

export async function hasSeenWalkthrough(): Promise<boolean> {
  return (await AsyncStorage.getItem(KEY)) === '1';
}

export function markWalkthroughSeen(): Promise<void> {
  return AsyncStorage.setItem(KEY, '1');
}
