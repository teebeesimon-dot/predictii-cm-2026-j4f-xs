import 'server-only'
import type { NextRequest } from 'next/server'
import { adminDb } from '@/lib/firebase-admin-firestore'

/**
 * Autorizarea cererilor către endpoint-urile de administrare.
 *
 * Aplicatia foloseste autentificare client-side, deci rolul este verificat
 * din documentul utilizatorului din Firestore, nu dintr-un flag trimis de client.
 */
export interface AdminAuthResult {
  ok: boolean
  actorId?: string
  actorName?: string
  reason?: string
}

export async function authorizeAdminRequest(
  req: NextRequest,
  actorIdFromBody?: string,
): Promise<AdminAuthResult> {
  const secret = process.env.CRON_SECRET
  if (secret) {
    const header = req.headers.get('x-push-secret')
    const auth = req.headers.get('authorization')
    if (header === secret || auth === `Bearer ${secret}`) {
      return { ok: true, actorName: 'system (cron)' }
    }
  }

  const actorId =
    actorIdFromBody || req.headers.get('x-actor-id') || undefined
  if (!actorId) {
    return { ok: false, reason: 'Lipsește identitatea (actorId).' }
  }

  const snap = await adminDb().collection('users').doc(actorId).get()
  if (!snap.exists) {
    return { ok: false, reason: 'Utilizator inexistent.' }
  }

  const data = snap.data() ?? {}
  const isAdmin = data.isAdmin === true || data.role === 'admin'
  if (!isAdmin) {
    return { ok: false, reason: 'Acces interzis: doar administratorii.' }
  }

  return {
    ok: true,
    actorId,
    actorName: (data.name as string) || (data.username as string) || actorId,
  }
}
