import { type NextRequest, NextResponse } from 'next/server'
import { adminDb } from '@/lib/firebase-admin-firestore'
import { authorizeAdminRequest } from '@/lib/admin-auth'
import { stagesForEdition } from '@/lib/stages'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type StoredOverride = {
  isOpen: boolean
  updatedAt: number
  updatedBy: string
}

// Un singur document per editie: citiri punctuale, fara interogarea colectiei.
function overridesRef(editionId: string) {
  return adminDb().collection('stageOverrides').doc(editionId)
}

// Citirea este folosita si de participantii care salveaza pronosticuri.
export async function GET(req: NextRequest) {
  const editionId = req.nextUrl.searchParams.get('editionId')?.trim()
  if (!editionId) {
    return NextResponse.json({ error: 'Lipsește editionId.' }, { status: 400 })
  }

  try {
    const snap = await overridesRef(editionId).get()
    const stored = (snap.data()?.overrides ?? {}) as Record<string, StoredOverride>
    const overrides = Object.entries(stored).map(([stage, value]) => ({
      editionId,
      stageId: Number(stage),
      ...value,
    }))
    return NextResponse.json({ overrides })
  } catch (error) {
    console.error('[stage-access] GET failed', error)
    return NextResponse.json(
      { error: 'Nu am putut citi configuratia etapelor.' },
      { status: 503 },
    )
  }
}

// isOpen=true: deschide; false: inchide; null: revine la calendar.
export async function POST(req: NextRequest) {
  let body: {
    editionId?: string
    stageId?: number
    isOpen?: boolean | null
    actorId?: string
  }

  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Cerere invalida.' }, { status: 400 })
  }

  const editionId = body.editionId?.trim()
  const stageId = Number(body.stageId)
  if (
    !editionId ||
    !Number.isInteger(stageId) ||
    !stagesForEdition(editionId).some((stage) => stage.id === stageId) ||
    !(body.isOpen === true || body.isOpen === false || body.isOpen === null)
  ) {
    return NextResponse.json({ error: 'Parametri invalizi.' }, { status: 400 })
  }

  const auth = await authorizeAdminRequest(req, body.actorId)
  if (!auth.ok) {
    return NextResponse.json({ error: auth.reason ?? 'Acces interzis.' }, { status: 403 })
  }

  try {
    const ref = overridesRef(editionId)
    const snap = await ref.get()
    const current = (snap.data()?.overrides ?? {}) as Record<string, StoredOverride>
    const next = { ...current }

    if (body.isOpen === null) {
      delete next[String(stageId)]
    } else {
      next[String(stageId)] = {
        isOpen: body.isOpen,
        updatedAt: Date.now(),
        updatedBy: auth.actorName ?? auth.actorId ?? 'Administrator',
      }
    }

    await ref.set(
      { editionId, overrides: next, updatedAt: Date.now() },
      { merge: true },
    )

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[stage-access] POST failed', error)
    return NextResponse.json(
      { error: 'Nu am putut salva setarea etapei.' },
      { status: 503 },
    )
  }
}
