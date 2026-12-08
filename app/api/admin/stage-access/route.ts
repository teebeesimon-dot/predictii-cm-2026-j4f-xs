import { type NextRequest, NextResponse } from 'next/server'
import { MANUAL_STAGE_OVERRIDES } from '@/lib/manual-stage-overrides'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Starea etapelor vine din configuratia versionata a proiectului, nu din
// Firestore. Astfel citirea nu consuma cota bazei de date.
export async function GET(req: NextRequest) {
  const editionId = req.nextUrl.searchParams.get('editionId')?.trim()
  if (!editionId) {
    return NextResponse.json({ error: 'Lipsește editionId.' }, { status: 400 })
  }

  const editionOverrides = MANUAL_STAGE_OVERRIDES[editionId] ?? {}
  const overrides = Object.entries(editionOverrides).map(([stage, isOpen]) => ({
    editionId,
    stageId: Number(stage),
    isOpen,
    updatedAt: 0,
    updatedBy: 'Configuratie manuala',
  }))

  return NextResponse.json({ overrides })
}

// Modificarile se fac intentionat in lib/manual-stage-overrides.ts si se
// publica prin deployment. Nu mai scriem in colectia Firestore stageOverrides.
export async function POST() {
  return NextResponse.json(
    { error: 'Etapele se modifica manual in configuratia proiectului.' },
    { status: 405 },
  )
}
