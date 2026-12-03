import { NextRequest, NextResponse } from 'next/server'
import { unstable_cache } from 'next/cache'
import { adminAuth, adminDb } from '@/lib/firebase-admin'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function bearerToken(req: NextRequest): string | null {
  const match = /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization') || '')
  return match?.[1]?.trim() || null
}

type CachedLeaderboardSource = {
  users: Array<{ id: string; data: Record<string, any> }>
  groups: Array<{ members: string[] }>
  summaries: Array<{ id: string; data: Record<string, any> }>
}

// Cache comun pentru toti participantii. Fara cache, fiecare deschidere a
// clasamentului rescana integral users, groups si leaderboard_summaries,
// consumand rapid cota zilnica Firestore.
const getCachedLeaderboardSource = unstable_cache(
  async (editionId: string): Promise<CachedLeaderboardSource> => {
    const db = adminDb()
    const [usersSnapshot, groupsSnapshot, summariesSnapshot] = await Promise.all([
      db.collection('users').get(),
      db.collection('groups').where('editionId', '==', editionId).get(),
      db.collection('leaderboard_summaries').where('editionId', '==', editionId).get(),
    ])
    return {
      users: usersSnapshot.docs.map((doc) => ({ id: doc.id, data: doc.data() })),
      groups: groupsSnapshot.docs.map((doc) => ({
        members: (doc.data().members ?? []) as string[],
      })),
      summaries: summariesSnapshot.docs.map((doc) => ({ id: doc.id, data: doc.data() })),
    }
  },
  ['leaderboard-summaries-source'],
  { revalidate: 300, tags: ['leaderboard-summaries'] },
)

export async function GET(req: NextRequest) {
  const token = bearerToken(req)
  if (!token) return NextResponse.json({ error: 'Autentificare necesara.' }, { status: 401 })

  try {
    const decoded = await adminAuth().verifyIdToken(token)
    const db = adminDb()
    const profiles = await db.collection('users').where('authUid', '==', decoded.uid).limit(2).get()
    if (profiles.size !== 1) {
      return NextResponse.json({ error: 'Contul nu este asociat unui profil SKUPA unic.' }, { status: 403 })
    }

    const editionId = req.nextUrl.searchParams.get('editionId') || 'wc-2026'
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(editionId)) {
      return NextResponse.json({ error: 'Ediție invalida.' }, { status: 400 })
    }

    const viewerDoc = profiles.docs[0]
    const viewer = viewerDoc.data()
    const isAdmin = viewer.isAdmin === true || viewer.role === 'admin'
    const source = await getCachedLeaderboardSource(editionId)
    const groupMemberIds = new Set<string>()
    for (const group of source.groups) {
      for (const memberId of group.members) groupMemberIds.add(memberId)
    }
    const viewerInGroup = groupMemberIds.has(viewerDoc.id)
    const usersById = new Map(source.users.map((user) => [user.id, user.data]))
    const summaries = source.summaries.flatMap((summaryDoc) => {
      const userId = String(summaryDoc.data.userId ?? '')
      const participant = usersById.get(userId)
      if (!participant || participant.viewOnly === true || participant.username === 'admin' || String(participant.name ?? '').toLowerCase() === 'administrator') return []
      const participantAdmin = participant.isAdmin === true || participant.role === 'admin'
      const hasAccess = participantAdmin || (editionId === 'wc-2026'
        ? participant.access?.[editionId] !== false
        : participant.access?.[editionId] === true)
      if (!hasAccess) return []
      if (!isAdmin && source.groups.length > 0 && (!viewerInGroup || !groupMemberIds.has(userId))) return []
      if (!isAdmin && participant.hideFromStandings === true && userId !== viewerDoc.id) return []
      return [{ id: summaryDoc.id, ...summaryDoc.data }]
    })
    return NextResponse.json({ editionId, summaries })
  } catch (error) {
    console.error('[leaderboard-summaries] read failed', error)
    const quotaExceeded =
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      String(error.code) === '8'
    return NextResponse.json(
      {
        error: quotaExceeded
          ? 'Baza de date a atins temporar limita de citiri. Incearca din nou mai tarziu.'
          : 'Nu am putut incarca statisticile clasamentului.',
      },
      { status: quotaExceeded ? 503 : 500 },
    )
  }
}
