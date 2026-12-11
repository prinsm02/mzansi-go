// Opening screen: the logo for about 3 seconds while settings and history load.
import React, { useEffect, useRef } from 'react';
import { Animated, Image, Text, View } from 'react-native';
import { C } from '../ui/kit.tsx';
// The developer credit lines live outside the public code: src/credit.local.ts is made by the build from a private
// GitHub secret (DEVELOPER_CREDIT) and is git-ignored, so the public repo carries no personal name.
import { CREDIT_LINES } from '../credit.local.ts';

export default function Splash() {
  const fade = useRef(new Animated.Value(0)).current;
  const scale = useRef(new Animated.Value(0.92)).current;
  useEffect(() => {
    Animated.parallel([
      Animated.timing(fade, { toValue: 1, duration: 700, useNativeDriver: true }),
      Animated.spring(scale, { toValue: 1, friction: 6, useNativeDriver: true }),
    ]).start();
  }, []);
  return (
    <View style={{ flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={{ opacity: fade, transform: [{ scale }], alignItems: 'center', gap: 18 }}>
        <Image source={require('../../assets/icon.png')} style={{ width: 150, height: 150, borderRadius: 34 }} />
        <Text style={{ color: C.text, fontSize: 24, fontWeight: '800', fontStyle: 'italic', letterSpacing: 1 }}>
          MZANSI <Text style={{ color: C.red }}>GO</Text>
        </Text>
        <View style={{ alignItems: 'center', gap: 3, marginTop: -6 }}>
          {CREDIT_LINES.length ? CREDIT_LINES.map((t, i) => (
            <Text key={i} style={{ color: i ? '#555' : C.dim, fontSize: i ? 11 : 12, fontStyle: 'italic' }}>{t}</Text>
          )) : <Text style={{ color: C.dim, fontSize: 12, fontStyle: 'italic' }}>Run · Ride · Swim</Text>}
        </View>
      </Animated.View>
    </View>
  );
}
