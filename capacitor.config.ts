import type { CapacitorConfig } from '@capacitor/cli';

const appHost = 'test.skupa.ro';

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
    url: `https://${appHost}`,
    cleartext: false,
    allowNavigation: [appHost],
  },
};

export default config;
