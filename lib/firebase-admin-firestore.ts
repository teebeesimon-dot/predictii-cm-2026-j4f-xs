import 'server-only'
import { cert, getApps, initializeApp, type App } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { loadFirebaseServiceAccount } from '@/lib/firebase-admin-credentials'

/**
 * Firebase Admin dedicat exclusiv Firestore.
 * Pastreaza auth/messaging in afara grafului de import al rutelor API
 * care au nevoie doar de baza de date.
 */
let cachedApp: App | null = null

function getFirestoreAdminApp(): App {
  if (cachedApp) return cachedApp

  const existing = getApps()
  if (existing.length) {
    cachedApp = existing[0]
    return cachedApp
  }

  cachedApp = initializeApp({
    credential: cert(loadFirebaseServiceAccount()),
  })

  return cachedApp
}

export function adminDb() {
  return getFirestore(getFirestoreAdminApp())
}
