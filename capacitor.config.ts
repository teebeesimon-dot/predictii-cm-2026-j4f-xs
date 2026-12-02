import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'ro.just4fun.predictii',
  appName: 'SKUPA',
  webDir: 'public',
  plugins: {
    FirebaseAuthentication: {
      providers: ['google.com'],
    },
  },
  server: {
    // Domeniu dedicat pentru Closed Testing, asociat ramurii de test in Vercel.
    url: 'https://test.skupa.ro',
    cleartext: false,
  },
};

export default config;
