import { type NextRequest, NextResponse } from 'next/server'
import { authorizeAdminRequest } from '@/lib/admin-auth'
import { adminDb } from '@/lib/firebase-admin-notifications'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const editionId = req.nextUrl.searchParams.get('editionId')?.trim()
  if (!editionId) {
    return NextResponse.json({ error: 'Lipsește editionId.' }, { status: 400 })
  }

  try {
    const snapshot = await adminDb()
      .collection('stageOverrides')
      .where('editionId', '==', editionId)
      .get()
    const overrides = snapshot.docs.map((item) => ({
      stageId: Number(item.data().stageId),
      editionId: String(item.data().editionId),
      isOpen: item.data().isOpen === true,
      updatedAt: Number(item.data().updatedAt ?? 0),
      updatedBy: typeof item.data().updatedBy === 'string' ? item.data().updatedBy : undefined,
    }))
    return NextResponse.json({ overrides })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Eroare la citirea etapelor.' },
      { status: 500 },
    )
  }
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    actorId?: string
    editionId?: string
    stageId?: number
    isOpen?: boolean
  }

  let auth
  try {
    auth = await authorizeAdminRequest(req, body.actorId)
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Eroare la autorizare.' },
      { status: 500 },
    )
  }
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.reason ?? 'Neautorizat.' },
      { status: 403 },
    )
  }

  const editionId = String(body.editionId ?? '').trim()
  const stageId = Number(body.stageId)
  if (!editionId || !Number.isInteger(stageId) || stageId < 1 || typeof body.isOpen !== 'boolean') {
    return NextResponse.json({ error: 'Date invalide pentru etapa selectată.' }, { status: 400 })
  }

  try {
    const updatedAt = Date.now()
    const override = {
      editionId,
      stageId,
      isOpen: body.isOpen,
      updatedAt,
      updatedBy: auth.actorName ?? 'Administrator',
      updatedById: auth.actorId ?? null,
    }
    await adminDb()
      .collection('stageOverrides')
      .doc(editionId + '_' + stageId)
      .set(override, { merge: true })

    return NextResponse.json({ success: true, override })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Eroare la salvarea etapei.' },
      { status: 500 },
    )
  }
}
