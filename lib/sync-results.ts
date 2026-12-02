// Logica de sincronizare a rezultatelor: preia scorurile de la football-data.org
// și actualizează DOAR câmpurile homeScore/awayScore în Firestore pentru
// meciurile la care scorul s-a schimbat.
//
// După modificarea scorurilor, statisticile agregate ale edițiilor afectate
// sunt reconstruite server-side, astfel încât clasamentele să nu mai descarce
// colecția completă de pronosticuri.

import {
  collection,
  getDocs,
  doc,
  writeBatch,
  setDoc,
  getDoc,
  serverTimestamp,
  query,
  where,
} from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { DEFAULT_EDITION_ID, type Match } from '@/lib/types'
import { getCompetition } from '@/lib/editions'
import {
  fetchWorldCupMatches,
  diffScores,
  type ScoreUpdate,
} from '@/lib/football-data'

const SYNC_META_DOC = 'sync'
const META_COLLECTION = 'meta'

export interface SyncResult {
  ok: boolean
  checked: number
  updated: number
  changes: ScoreUpdate[]
  unmatched: number
  message: string
  ranAt: number
}

export interface SyncStatus {
  lastRunAt: number | null
  lastUpdatedCount: number | null
  lastCheckedCount: number | null
  lastMessage: string | null
  lastError: string | null
}

// Citește doar meciurile care pot necesita sincronizare:
// - orice meci fără scor (recuperare chiar dacă cron-ul a lipsit mult timp);
// - meciurile recente/viitoare (live, finalizări și corecții API întârziate).
// Meciurile istorice cu rezultat complet nu mai sunt facturate la fiecare cron.
async function getFirestoreMatches(): Promise<Match[]> {
  const recentCutoff = new Date(Date.now() - 72 * 3600_000).toISOString()
  const [unscoredSnap, recentSnap] = await Promise.all([
    getDocs(query(collection(db, 'matches'), where('homeScore', '==', null))),
    getDocs(
      query(collection(db, 'matches'), where('kickoff', '>=', recentCutoff)),
    ),
  ])
  const byId = new Map<string, Match>()
  for (const d of [...unscoredSnap.docs, ...recentSnap.docs]) {
    byId.set(d.id, { id: d.id, ...(d.data() as Omit<Match, 'id'>) })
  }
  return Array.from(byId.values())
}

// Salvează starea ultimei sincronizări (pentru afișare în admin).
async function writeSyncStatus(status: Partial<SyncStatus> & { lastRunAt: number }) {
  await setDoc(
    doc(db, META_COLLECTION, SYNC_META_DOC),
    { ...status, updatedAt: serverTimestamp() },
    { merge: true },
  )
}

// Citește starea ultimei sincronizări.
export async function getSyncStatus(): Promise<SyncStatus> {
  const snap = await getDoc(doc(db, META_COLLECTION, SYNC_META_DOC))
  if (!snap.exists()) {
    return {
      lastRunAt: null,
      lastUpdatedCount: null,
      lastCheckedCount: null,
      lastMessage: null,
      lastError: null,
    }
  }
  const d = snap.data()
  return {
    lastRunAt: typeof d.lastRunAt === 'number' ? d.lastRunAt : null,
    lastUpdatedCount: typeof d.lastUpdatedCount === 'number' ? d.lastUpdatedCount : null,
    lastCheckedCount: typeof d.lastCheckedCount === 'number' ? d.lastCheckedCount : null,
    lastMessage: typeof d.lastMessage === 'string' ? d.lastMessage : null,
    lastError: typeof d.lastError === 'string' ? d.lastError : null,
  }
}

// Rulează o sincronizare completă: preia scorurile, calculează diferențele și
// scrie în Firestore doar ce s-a schimbat. `includeLive` controlează dacă
// actualizăm și scorurile meciurilor în desfășurare (pe lângă cele finalizate).
export async function runResultsSync(
  options: { includeLive?: boolean } = {},
): Promise<SyncResult> {
  const ranAt = Date.now()
  const token = process.env.FOOTBALL_DATA_API_TOKEN

  if (!token) {
    const message = 'Lipsește FOOTBALL_DATA_API_TOKEN.'
    await writeSyncStatus({ lastRunAt: ranAt, lastError: message }).catch(() => {})
    return { ok: false, checked: 0, updated: 0, changes: [], unmatched: 0, message, ranAt }
  }

  try {
    const firestoreMatches = await getFirestoreMatches()

    // Grupăm meciurile din Firestore pe competiție (prin ediția lor) și
    // sincronizăm fiecare competiție cu propriul cod football-data. Astfel
    // scorurile se actualizează pentru TOATE competițiile care au meciuri
    // (World Cup, Champions League etc.), nu doar World Cup.
    const codeByEdition = new Map<string, number>()
    for (const m of firestoreMatches) {
      const editionId = m.editionId ?? DEFAULT_EDITION_ID
      if (codeByEdition.has(editionId)) continue
      const code = getCompetition(editionId)?.footballDataCode
      if (code) codeByEdition.set(editionId, code)
    }
    const codes = Array.from(new Set(codeByEdition.values()))
    // Dacă nu există încă meciuri, sincronizăm măcar World Cup (implicit).
    if (codes.length === 0) {
      const wc = getCompetition(DEFAULT_EDITION_ID)?.footballDataCode
      if (wc) codes.push(wc)
    }

    // Un fetch per competiție (rămânem sub limita de 10 cereri/minut).
    const perCompetition = await Promise.all(
      codes.map((code) => fetchWorldCupMatches(token, code)),
    )
    const apiMatches = perCompetition.flat()

    const unmatched = apiMatches.filter((a) => !a.roHome || !a.roAway).length
    const changes = diffScores(firestoreMatches, apiMatches, {
      includeLive: options.includeLive,
    })
    const scoreChanges = changes.filter(
      (change) => change.fromHome !== change.toHome || change.fromAway !== change.toAway,
    )

    if (changes.length > 0) {
      // Firestore acceptă maxim 500 operații per batch; avem cel mult 72 meciuri.
      const batch = writeBatch(db)
      for (const c of changes) {
        batch.update(doc(db, 'matches', c.matchId), {
          homeScore: c.toHome,
          awayScore: c.toAway,
          liveStatus: c.toLiveStatus,
          liveMinute: c.toLiveMinute,
          livePeriod: c.toLivePeriod,
        })
      }
      await batch.commit()

      // Statisticile clasamentului se reconstruiesc doar când se schimbă scorul,
      // nu la fiecare actualizare de minut/status live.
      if (scoreChanges.length > 0) {
      // Rezultatul oficial s-a schimbat: refacem statisticile doar pentru
      // participantii afectati de fiecare meci. Daca rebuild-ul punctual esueaza,
      // incercam o reconstructie completa a editiei pentru a nu lasa clasamentul
      // in urma fata de scorurile deja salvate.
      const {
        rebuildAffectedLeaderboardSummaries,
        rebuildEditionLeaderboardSummaries,
      } = await import('@/lib/server/leaderboard-aggregates')
      const affectedMatches = scoreChanges.map((change) => {
        const match = firestoreMatches.find((item) => item.id === change.matchId)
        return {
          matchId: change.matchId,
          editionId: match?.editionId ?? DEFAULT_EDITION_ID,
        }
      })
      const affectedEditions = new Set(affectedMatches.map((item) => item.editionId))
      try {
        await rebuildAffectedLeaderboardSummaries(affectedMatches)
      } catch (error) {
        console.error('[sync-results] targeted summary rebuild failed', error)
        // Fallback-ul complet este mai costisitor, dar păstrează corectitudinea.
        for (const editionId of affectedEditions) {
          await rebuildEditionLeaderboardSummaries(editionId)
        }
      }
      }
    }

    const message =
      scoreChanges.length > 0
        ? `Scor actualizat la ${scoreChanges.length} meci(uri).`
        : changes.length > 0
          ? `Actualizate datele live pentru ${changes.length} meci(uri), fără schimbare de scor.`
          : 'Niciun scor nou.'

    await writeSyncStatus({
      lastRunAt: ranAt,
      lastUpdatedCount: scoreChanges.length,
      lastCheckedCount: firestoreMatches.length,
      lastMessage: message,
      lastError: null,
    }).catch(() => {})

    return {
      ok: true,
      checked: firestoreMatches.length,
      updated: scoreChanges.length,
      changes,
      unmatched,
      message,
      ranAt,
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Eroare necunoscută la sincronizare.'
    await writeSyncStatus({ lastRunAt: ranAt, lastError: message }).catch(() => {})
    return { ok: false, checked: 0, updated: 0, changes: [], unmatched: 0, message, ranAt }
  }
}
