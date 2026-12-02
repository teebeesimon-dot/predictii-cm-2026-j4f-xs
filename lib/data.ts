import {
  collection,
  getDocs,
  getDoc,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  orderBy,
  query,
  where,
  arrayUnion,
  arrayRemove,
  deleteField,
  limit,
} from 'firebase/firestore'
import { auth, db } from '@/lib/firebase'
import type {
  AppUser,
  Match,
  Prediction,
  StageId,
  NotificationCategory,
  Group,
  StagePayment,
} from '@/lib/types'
import {
  scorePrediction,
  PARTICIPANTS,
  isViewOnly,
  DEFAULT_EDITION_ID,
  hasEditionAccess,
} from '@/lib/types'
import { WC2026_GROUP_MATCHES } from '@/lib/wc2026-schedule'
import { EDITIONS } from '@/lib/editions'
import { isValidEmail, normalizeEmail } from '@/lib/email'

export { isValidEmail, normalizeEmail } from '@/lib/email'

// Parola implicită atribuită fiecărui participant la creare. Folosită și pentru
// a detecta conturile mai vechi care nu și-au schimbat încă parola.
export const DEFAULT_PASSWORD = 'cm2026'

// Ediția unui document (meci/pronostic): documentele mai vechi nu au câmpul
// editionId și aparțin ediției existente World Cup 2026.
function editionOf(doc: { editionId?: string }): string {
  return doc.editionId ?? DEFAULT_EDITION_ID
}

// Meciurile unei ediții. Pentru edițiile moderne folosim query selectiv pe
// `editionId`, nu scanarea întregii colecții. Doar WC 2026 păstrează scanarea
// legacy, fiindcă documentele istorice fără editionId aparțin acestei ediții.
export async function getMatches(editionId?: string): Promise<Match[]> {
  const source =
    editionId && editionId !== DEFAULT_EDITION_ID
      ? query(collection(db, 'matches'), where('editionId', '==', editionId))
      : query(collection(db, 'matches'), orderBy('kickoff', 'asc'))
  const snap = await getDocs(source)
  const matches = snap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<Match, 'id'>),
  }))
  const selected = editionId
    ? matches.filter((m) => editionOf(m) === editionId)
    : matches
  // Query-ul selectiv nu folosește orderBy ca să nu impună un index compus.
  return selected.sort(
    (a, b) => new Date(a.kickoff).getTime() - new Date(b.kickoff).getTime(),
  )
}

export async function getUsers(): Promise<AppUser[]> {
  const snap = await getDocs(collection(db, 'users'))
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AppUser, 'id'>) }))
}

// Citește un singur profil când interfața are nevoie doar de utilizatorul curent.
// Evită descărcarea întregii colecții `users` pentru datele proprii.
export async function getUserById(userId: string): Promise<AppUser | undefined> {
  const snap = await getDoc(doc(db, 'users', userId))
  if (!snap.exists()) return undefined
  return { id: snap.id, ...(snap.data() as Omit<AppUser, 'id'>) }
}

export async function getStagePayments(editionId: string): Promise<StagePayment[]> {
  const snap = await getDocs(
    query(collection(db, 'stagePayments'), where('editionId', '==', editionId)),
  )
  return snap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<StagePayment, 'id'>),
    paidUserIds: (d.data().paidUserIds as string[] | undefined) ?? [],
  }))
}

export async function setStagePaymentAmount(
  editionId: string,
  stageId: StageId,
  amount: number,
): Promise<void> {
  const id = `${editionId}_${stageId}`
  await setDoc(
    doc(db, 'stagePayments', id),
    { editionId, stageId, amount, updatedAt: Date.now() },
    { merge: true },
  )
}

export async function setStagePrizeAllocation(
  editionId: string,
  stageId: StageId,
  stagePrizePerPayment: number,
  finalPrizePerPayment: number,
): Promise<void> {
  const id = `${editionId}_${stageId}`
  await setDoc(
    doc(db, 'stagePayments', id),
    { editionId, stageId, stagePrizePerPayment, finalPrizePerPayment, updatedAt: Date.now() },
    { merge: true },
  )
}

export async function setStagePaymentStatus(
  editionId: string,
  stageId: StageId,
  userId: string,
  paid: boolean,
): Promise<void> {
  const id = `${editionId}_${stageId}`
  await setDoc(
    doc(db, 'stagePayments', id),
    {
      editionId,
      stageId,
      paidUserIds: paid ? arrayUnion(userId) : arrayRemove(userId),
      updatedAt: Date.now(),
    },
    { merge: true },
  )
}

// Id-urile edițiilor care au cel puțin un meci încărcat. Edițiile fără meciuri
// sunt ascunse jucătorilor (selectorul le afișează doar adminilor).
export async function getAvailableEditionIds(): Promise<string[]> {
  // Ediția implicită include documentele legacy fără editionId și este mereu
  // disponibilă. Pentru celelalte ediții citim cel mult un document, în loc să
  // scanăm întregul program la fiecare încărcare a selectorului.
  const candidates = EDITIONS.filter((e) => e.id !== DEFAULT_EDITION_ID)
  const checks = await Promise.all(
    candidates.map(async (edition) => {
      const snap = await getDocs(
        query(
          collection(db, 'matches'),
          where('editionId', '==', edition.id),
          limit(1),
        ),
      )
      return snap.empty ? null : edition.id
    }),
  )
  return [DEFAULT_EDITION_ID, ...checks.filter((id): id is string => Boolean(id))]
}

export async function getAllPredictions(
  editionId?: string,
): Promise<Prediction[]> {
  const source =
    editionId && editionId !== DEFAULT_EDITION_ID
      ? query(
          collection(db, 'predictions'),
          where('editionId', '==', editionId),
        )
      : collection(db, 'predictions')
  const snap = await getDocs(source)
  const predictions = snap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<Prediction, 'id'>),
  }))
  if (!editionId) return predictions
  return predictions.filter((p) => editionOf(p) === editionId)
}

export async function getUserPredictions(
  userId: string,
  editionId?: string,
): Promise<Prediction[]> {
  // Interogăm DOAR pronosticurile acestui user (câteva zeci), în loc să citim
  // întreaga colecție `predictions` și să filtrăm în client. Reduce drastic
  // numărul de citiri Firestore pe pagina Pronosticuri.
  const q =
    editionId && editionId !== DEFAULT_EDITION_ID
      ? query(
          collection(db, 'predictions'),
          where('userId', '==', userId),
          where('editionId', '==', editionId),
        )
      : query(
          collection(db, 'predictions'),
          where('userId', '==', userId),
        )
  const snap = await getDocs(q)
  const mine = snap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<Prediction, 'id'>),
  }))
  // Filtrarea pe ediție rămâne în client, ca să includă și documentele vechi
  // fără câmpul editionId (aparțin ediției World Cup implicite).
  if (!editionId) return mine
  return mine.filter((p) => editionOf(p) === editionId)
}

export class PredictionLockedError extends Error {
  constructor(message = 'Meciul a început deja. Pronosticul nu mai poate fi modificat.') {
    super(message)
    this.name = 'PredictionLockedError'
  }
}

export async function savePrediction(
  userId: string,
  matchId: string,
  homeScore: number,
  awayScore: number,
): Promise<void> {
  // Pentru conturile migrate, scrierea trece prin API si este verificata
  // server-side pe baza ID token-ului Firebase. Conturile legacy raman pe
  // fluxul existent pana la migrarea completa la Firebase Authentication.
  const firebaseUser = auth.currentUser
  if (firebaseUser) {
    const token = await firebaseUser.getIdToken()
    const response = await fetch('/api/predictions/save', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ matchId, homeScore, awayScore }),
    })
    const result = (await response.json().catch(() => ({}))) as { error?: string; editionId?: string }
    if (!response.ok) {
      throw new Error(result.error || 'Nu am putut salva pronosticul.')
    }
    return
  }

  // Compatibilitate temporara pentru conturile care folosesc login-ul legacy.
  const userSnap = await getDoc(doc(db, 'users', userId))
  const userData = userSnap.exists()
    ? (userSnap.data() as Omit<AppUser, 'id'>)
    : null
  if (userData && isViewOnly(userData)) {
    throw new Error('Contul de supraveghere nu poate trimite pronosticuri.')
  }
  const snap = await getDoc(doc(db, 'matches', matchId))
  if (!snap.exists()) throw new Error('Meciul nu există.')
  const match = snap.data() as Omit<Match, 'id'>
  const editionId = editionOf(match)
  if (userData && !hasEditionAccess(userData, editionId)) {
    throw new Error('Nu ai acces la această competiție.')
  }
  if (new Date(match.kickoff).getTime() <= Date.now()) {
    throw new PredictionLockedError()
  }
  const id = `${userId}_${matchId}`
  await setDoc(doc(db, 'predictions', id), {
    userId, matchId, editionId, homeScore, awayScore, updatedAt: Date.now(),
  })
}

// Varianta pentru ADMINISTRATOR: introduce/corectează pronosticul unui alt
// participant. Marchează pronosticul ca fiind modificat de admin (transparent
// pentru toți) și reține numele adminului.
// Implicit menține garda pe kickoff (ca la jucători). Cu `allowAfterKickoff`
// true, adminul poate corecta pronosticul CHIAR ȘI după startul meciului — de
// folosit responsabil (ex. cineva a uitat să salveze un pronostic completat la
// timp). Rămâne marcat vizibil „modificat de admin”.
export async function adminSetPrediction(
  userId: string,
  matchId: string,
  homeScore: number,
  awayScore: number,
  adminName: string,
  allowAfterKickoff = false,
): Promise<void> {
  const firebaseUser = auth.currentUser
  if (!firebaseUser) {
    throw new Error('Autentificarea Firebase este necesara pentru aceasta operatie.')
  }
  const token = await firebaseUser.getIdToken()
  const response = await fetch('/api/admin/set-prediction', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      userId, matchId, homeScore, awayScore, allowAfterKickoff,
    }),
  })
  const result = (await response.json().catch(() => ({}))) as { error?: string; editionId?: string }
  if (!response.ok) {
    throw new Error(result.error || 'Nu am putut salva pronosticul administrativ.')
  }
}

export async function createMatch(data: Omit<Match, 'id'>): Promise<void> {
  const id = doc(collection(db, 'matches')).id
  await setDoc(doc(db, 'matches', id), data)
}

export async function deleteMatch(matchId: string): Promise<void> {
  await deleteDoc(doc(db, 'matches', matchId))
}

// Șterge toate meciurile unei ediții. Nu atinge pronosticurile sau utilizatorii.
// Pentru ediția implicită (WC 2026) include și documentele legacy fără editionId.
export async function deleteEditionMatches(
  editionId: string,
): Promise<number> {
  const matches = await getMatches(editionId)
  if (matches.length === 0) return 0

  // Firestore permite max 500 operații pe batch.
  const CHUNK = 450
  for (let i = 0; i < matches.length; i += CHUNK) {
    const batch = writeBatch(db)
    for (const m of matches.slice(i, i + CHUNK)) {
      batch.delete(doc(db, 'matches', m.id))
    }
    await batch.commit()
  }
  return matches.length
}

// Seed all 72 group-stage matches if none exist yet. Returns the number added.
export async function seedGroupMatchesIfEmpty(): Promise<number> {
  const existing = await getMatches(DEFAULT_EDITION_ID)
  if (existing.length > 0) return 0

  const batch = writeBatch(db)
  for (const m of WC2026_GROUP_MATCHES) {
    const ref = doc(collection(db, 'matches'))
    batch.set(ref, { ...m, editionId: DEFAULT_EDITION_ID })
  }
  await batch.commit()
  return WC2026_GROUP_MATCHES.length
}

// Înlocuiește numele-placeholder ale barajelor cu echipele reale calificate,
// în meciurile DEJA existente (nu atinge scorurile sau pronosticurile).
const PLAYOFF_NAME_FIXES: Record<string, string> = {
  'Baraj UEFA A': 'Bosnia și Herțegovina',
  'Baraj UEFA B': 'Suedia',
  'Baraj UEFA C': 'Turcia',
  'Baraj UEFA D': 'Cehia',
  'Baraj FIFA 1': 'RD Congo',
  'Baraj FIFA 2': 'Irak',
}

export async function fixPlayoffTeamNames(): Promise<number> {
  const matches = await getMatches()
  const batch = writeBatch(db)
  let updated = 0
  for (const m of matches) {
    const newHome = PLAYOFF_NAME_FIXES[m.homeTeam]
    const newAway = PLAYOFF_NAME_FIXES[m.awayTeam]
    if (!newHome && !newAway) continue
    const patch: Partial<Match> = {}
    if (newHome) patch.homeTeam = newHome
    if (newAway) patch.awayTeam = newAway
    batch.update(doc(db, 'matches', m.id), patch)
    updated += 1
  }
  if (updated > 0) await batch.commit()
  return updated
}

// Cheie neordonată pentru o pereche de echipe (ignoră gazdă/oaspete și
// diacriticele), astfel încât un meci să fie identificat unic indiferent de
// ordinea în care sunt trecute echipele.
function pairKey(a: string, b: string): string {
  const norm = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
  return [norm(a), norm(b)].sort().join('::')
}

// Re-sincronizează meciurile existente cu programul OFICIAL corect.
//
// Mapează după PERECHEA de echipe (unică în faza grupelor — fiecare pereche se
// întâlnește o singură dată), nu după ora de start. Astfel putem corecta și
// data/ora greșită, nu doar ordinea echipelor. Pentru fiecare meci existent
// actualizăm `kickoff`, `stage` și orientarea gazdă/oaspete ca să corespundă
// programului oficial. Id-urile documentelor, scorurile și pronosticurile rămân
// neatinse (sunt legate de id-ul meciului, nu de oră).
export async function resyncMatchTeams(): Promise<number> {
  const matches = await getMatches()

  // Index al programului corect după perechea de echipe.
  const programByPair = new Map<string, Omit<Match, 'id'>>()
  for (const m of WC2026_GROUP_MATCHES) {
    programByPair.set(pairKey(m.homeTeam, m.awayTeam), m)
  }

  const batch = writeBatch(db)
  let updated = 0
  for (const m of matches) {
    const correct = programByPair.get(pairKey(m.homeTeam, m.awayTeam))
    if (!correct) continue

    const sameOrientation = m.homeTeam === correct.homeTeam
    const needsUpdate =
      m.kickoff !== correct.kickoff ||
      m.stage !== correct.stage ||
      !sameOrientation

    if (!needsUpdate) continue

    const patch: Partial<Match> = {
      kickoff: correct.kickoff,
      stage: correct.stage,
      homeTeam: correct.homeTeam,
      awayTeam: correct.awayTeam,
    }

    // Dacă ordinea gazdă/oaspete s-a inversat, inversăm și scorul deja salvat
    // ca să rămână corect față de noua orientare.
    if (!sameOrientation) {
      patch.homeScore = m.awayScore
      patch.awayScore = m.homeScore
    }

    batch.update(doc(db, 'matches', m.id), patch)
    updated += 1
  }
  if (updated > 0) await batch.commit()
  return updated
}

function slugifyUsername(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // strip diacritics
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '')
}

async function findUserIdByEmail(email: string): Promise<string | null> {
  const snap = await getDocs(
    query(collection(db, 'users'), where('email', '==', email), limit(1)),
  )
  if (snap.empty) return null
  return snap.docs[0].id
}

/**
 * Creează un utilizator în Firestore (login custom neschimbat).
 * `email` e opțional: dacă e prezent, trebuie să fie valid și unic.
 * Nu creează cont Firebase Authentication.
 */
export async function createUser(
  name: string,
  username: string,
  password: string,
  isAdmin = false,
  email?: string,
): Promise<void> {
  const uname = username.trim().toLowerCase()
  const id = doc(collection(db, 'users')).id

  const base = {
    name: name.trim(),
    username: uname,
    password,
    isAdmin,
    createdAt: Date.now(),
    // Parola inițială este una implicită → utilizatorul trebuie s-o schimbe
    // la prima autentificare.
    mustChangePassword: true,
    // Conturile noi nu primesc acces automat la nicio editie.
    // Administratorul acorda accesul explicit din Administrare → Participanti.
    access: Object.fromEntries(EDITIONS.map((edition) => [edition.id, false])),
  }

  const rawEmail = email?.trim() ?? ''
  if (!rawEmail) {
    await setDoc(doc(db, 'users', id), base)
    return
  }

  if (!isValidEmail(rawEmail)) {
    throw new Error('Adresa de email nu este validă.')
  }
  const normalized = normalizeEmail(rawEmail)
  const existingId = await findUserIdByEmail(normalized)
  if (existingId) {
    throw new Error('Acest email este deja folosit de alt utilizator.')
  }
  await setDoc(doc(db, 'users', id), { ...base, email: normalized })
}

/**
 * Setează sau șterge emailul unui utilizator existent (doar Firestore).
 * String gol → elimină câmpul. Nu creează / nu modifică Firebase Auth.
 */
export async function updateUserEmail(
  userId: string,
  email: string,
): Promise<{ ok: boolean; error?: string }> {
  const raw = email.trim()
  if (!raw) {
    await updateDoc(doc(db, 'users', userId), { email: deleteField() })
    return { ok: true }
  }
  if (!isValidEmail(raw)) {
    return { ok: false, error: 'Adresa de email nu este validă.' }
  }
  const normalized = normalizeEmail(raw)
  const existingId = await findUserIdByEmail(normalized)
  if (existingId && existingId !== userId) {
    return { ok: false, error: 'Acest email este deja folosit de alt utilizator.' }
  }
  await updateDoc(doc(db, 'users', userId), { email: normalized })
  return { ok: true }
}

export async function deleteUser(userId: string): Promise<void> {
  await deleteDoc(doc(db, 'users', userId))
}

// Actualizează drepturile de acces / vizibilitatea unui utilizator (setate de
// admin): cont de supraveghere (viewOnly) și/sau ascuns din clasamente
// (hideFromStandings).
export async function updateUserAccess(
  userId: string,
  access: { viewOnly?: boolean; hideFromStandings?: boolean },
): Promise<void> {
  await updateDoc(doc(db, 'users', userId), access)
}

// Salvează un token Firebase Cloud Messaging în documentul utilizatorului.
// Folosește arrayUnion, deci e idempotent (nu adaugă duplicate) și suportă mai
// multe dispozitive per utilizator.
export async function saveFcmToken(
  userId: string,
  token: string,
): Promise<void> {
  if (!userId || !token) return
  await updateDoc(doc(db, 'users', userId), {
    fcmTokens: arrayUnion(token),
    fcmUpdatedAt: Date.now(),
  })
}

// Elimină un token FCM (ex. la delogare sau când tokenul devine invalid).
export async function removeFcmToken(
  userId: string,
  token: string,
): Promise<void> {
  if (!userId || !token) return
  await updateDoc(doc(db, 'users', userId), {
    fcmTokens: arrayRemove(token),
    fcmUpdatedAt: Date.now(),
  })
}

// Setează (sau revocă) accesul unui utilizator la o anumită ediție. Folosit de
// admin pentru a bifa cine participă la fiecare competiție/an.
export async function setUserEditionAccess(
  userId: string,
  editionId: string,
  allowed: boolean,
): Promise<void> {
  await updateDoc(doc(db, 'users', userId), {
    [`access.${editionId}`]: allowed,
  })
}

// Resetare parolă de către admin: setează noua parolă și forțează utilizatorul
// să o schimbe la următoarea autentificare.
export async function updateUserPassword(
  userId: string,
  password: string,
): Promise<void> {
  await updateDoc(doc(db, 'users', userId), {
    password,
    mustChangePassword: true,
  })
}

// Schimbarea parolei de către utilizatorul însuși: verifică parola curentă și,
// dacă e corectă, o înlocuiește și dezactivează forțarea schimbării.
export async function changeOwnPassword(
  userId: string,
  currentPassword: string,
  newPassword: string,
): Promise<{ ok: boolean; error?: string }> {
  const snap = await getDoc(doc(db, 'users', userId))
  if (!snap.exists()) {
    return { ok: false, error: 'Cont inexistent.' }
  }
  const data = snap.data() as Omit<AppUser, 'id'>
  if (data.password !== currentPassword) {
    return { ok: false, error: 'Parola curentă este incorectă.' }
  }
  if (newPassword.length < 4) {
    return { ok: false, error: 'Noua parolă trebuie să aibă minim 4 caractere.' }
  }
  if (newPassword === currentPassword) {
    return { ok: false, error: 'Noua parolă trebuie să fie diferită de cea curentă.' }
  }
  await updateDoc(doc(db, 'users', userId), {
    password: newPassword,
    mustChangePassword: false,
  })
  return { ok: true }
}

// Seed the fixed participant list + admin account if the collection is empty.
// Default password for every participant is "cm2026". Admin password: "admin".
export async function seedUsersIfEmpty(): Promise<boolean> {
  const existing = await getUsers()
  if (existing.length > 0) return false

  await createUser('Administrator', 'admin', 'admin', true)
  for (const fullName of PARTICIPANTS) {
    await createUser(fullName, slugifyUsername(fullName), DEFAULT_PASSWORD, false)
  }
  return true
}

export async function updateMatchResult(
  matchId: string,
  homeScore: number | null,
  awayScore: number | null,
): Promise<void> {
  // Rezultatele introduse manual sunt validate si scrise server-side.
  const firebaseUser = auth.currentUser
  if (!firebaseUser) {
    throw new Error('Autentificarea Firebase este necesara pentru modificarea rezultatelor.')
  }
  const token = await firebaseUser.getIdToken()
  const response = await fetch('/api/admin/update-match-result', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ matchId, homeScore, awayScore }),
  })
  const result = (await response.json().catch(() => ({}))) as { error?: string; editionId?: string }
  if (!response.ok) {
    throw new Error(result.error || 'Nu am putut actualiza rezultatul meciului.')
  }
  if (result.editionId) await mutate(['leaderboard-summaries', result.editionId])
}

export async function updateMatch(matchId: string, data: Partial<Match>): Promise<void> {
  await updateDoc(doc(db, 'matches', matchId), data)
}

export interface StandingRow {
  userId: string
  username: string
  name: string
  points: number
  exact: number
  correct1x2: number
  played: number // matches with official result AND a prediction
  predicted: number // total predictions on finished matches
  // shared 1-based position (ties get the same rank)
  rank: number
}

export interface StandingsViewer {
  id?: string
  isAdmin?: boolean
  editionId?: string
  allowedUserIds?: ReadonlySet<string>
}

// Compute a standings table. If stage is provided, only matches in that stage.
//
// `viewer` controlează vizibilitatea jucătorilor ascunși (hideFromStandings),
// accesul la ediția curentă și, unde este necesar, setul de membri ai grupelor.
// Pozițiile se recalculează după toate aceste filtre.
export function computeStandings(
  users: AppUser[],
  matches: Match[],
  predictions: Prediction[],
  stage?: StageId,
  viewer?: StandingsViewer,
): StandingRow[] {
  const relevant = matches.filter(
    (m) =>
      m.homeScore !== null &&
      m.awayScore !== null &&
      (stage === undefined || m.stage === stage),
  )
  const predByKey = new Map(predictions.map((p) => [`${p.userId}_${p.matchId}`, p]))

  // Note: we intentionally do NOT exclude admins here. In this league the
  // administrator (e.g. Simon) is also a participant, so excluding admins would
  // drop a real player from the standings. We only hide a dedicated, non-playing
  // admin account (username "admin" / name "Administrator").
  const isDedicatedAdmin = (u: AppUser) =>
    u.username === 'admin' || (u.name ?? '').toLowerCase() === 'administrator'

  // Un jucător ascuns e vizibil doar pentru sine și pentru admini.
  const canSeeHidden = (u: AppUser) =>
    viewer?.isAdmin === true || viewer?.id === u.id

  const rows: Omit<StandingRow, 'rank'>[] = users
    .filter((u) => !isDedicatedAdmin(u) && !isViewOnly(u))
    .filter((u) => !viewer?.editionId || hasEditionAccess(u, viewer.editionId))
    .filter(
      (u) => !viewer?.allowedUserIds || viewer.allowedUserIds.has(u.id),
    )
    .filter((u) => !u.hideFromStandings || canSeeHidden(u))
    .map((u) => {
      let points = 0
      let exact = 0
      let correct = 0
      let predicted = 0
      for (const m of relevant) {
        const pred = predByKey.get(`${u.id}_${m.id}`)
        if (!pred) continue
        predicted += 1
        const s = scorePrediction(pred, m)
        points += s
        if (s === 3) exact += 1
        else if (s === 1) correct += 1
      }
      return {
        userId: u.id,
        username: u.username,
        name: u.name || u.username,
        points,
        exact,
        correct1x2: correct,
        played: predicted,
        predicted,
      }
    })

  rows.sort(
    (a, b) =>
      b.points - a.points ||
      b.exact - a.exact ||
      b.correct1x2 - a.correct1x2 ||
      a.name.localeCompare(b.name),
  )

  // Clasamentul departajeaza mai intai dupa puncte, apoi dupa scoruri exacte.
  // Participantii impart pozitia doar daca ambele valori sunt egale.
  let lastPoints: number | null = null
  let lastExact: number | null = null
  let lastRank = 0
  return rows.map((row, i) => {
    let rank: number
    if (
      lastPoints !== null &&
      row.points === lastPoints &&
      row.exact === lastExact
    ) {
      rank = lastRank
    } else {
      rank = i + 1
      lastRank = rank
      lastPoints = row.points
      lastExact = row.exact
    }
    return { ...row, rank }
  })
}

// Un punct pe graficul de evoluție: poziția fiecărui jucător după meciul `idx`.
export interface PositionHistoryPoint {
  idx: number // numărul meciului încheiat (1-based), în ordine cronologică
  label: string // etichetă scurtă pentru axă (ex. „M1")
  ranks: Record<string, number> // userId -> poziție după acest meci
}

export interface PositionHistory {
  points: PositionHistoryPoint[]
  players: { userId: string; name: string }[]
}

// Calculează evoluția pozițiilor: pentru fiecare meci încheiat (în ordine
// cronologică), recalculează clasamentul cumulativ și reține poziția fiecărui
// jucător. Permite desenarea unui grafic „poziție după fiecare meci".
// Dacă `stage` e dat, se iau în calcul doar meciurile acelei etape, iar
// pozițiile reflectă clasamentul etapei respective.
export function computePositionHistory(
  users: AppUser[],
  matches: Match[],
  predictions: Prediction[],
  stage?: StageId,
  viewer?: StandingsViewer,
): PositionHistory {
  const scoped = stage ? matches.filter((m) => m.stage === stage) : matches
  const finished = scoped
    .filter((m) => m.homeScore !== null && m.awayScore !== null)
    .sort((a, b) => +new Date(a.kickoff) - +new Date(b.kickoff))

  // Setul de jucători (și ordinea) din clasamentul final al scopului — respectă
  // filtrele de vizibilitate (ascunși/supraveghere).
  const finalRows = computeStandings(users, matches, predictions, stage, viewer)
  const players = finalRows.map((r) => ({ userId: r.userId, name: r.name }))

  const points: PositionHistoryPoint[] = []
  for (let i = 0; i < finished.length; i++) {
    const prefix = finished.slice(0, i + 1)
    const rows = computeStandings(users, prefix, predictions, stage, viewer)
    const ranks: Record<string, number> = {}
    for (const r of rows) ranks[r.userId] = r.rank
    points.push({ idx: i + 1, label: `M${i + 1}`, ranks })
  }

  return { points, players }
}

// =============================================================================
// Preferințe utilizator (Faza 3). Se scriu pe documentul `users`, deci nu e
// nevoie de o colecție nouă. Toate folosesc updateDoc cu căi „punctate", ca să
// atingă doar câmpul vizat, fără să rescrie tot documentul.
// =============================================================================

export async function setResumeCardEnabled(
  userId: string,
  enabled: boolean,
): Promise<void> {
  await updateDoc(doc(db, 'users', userId), {
    'preferences.showResumeCard': enabled,
  })
}

export async function setFavouriteTeam(
  userId: string,
  team: string,
): Promise<void> {
  await updateDoc(doc(db, 'users', userId), {
    'preferences.favouriteTeam': team.trim(),
  })
}

export async function setDisplayNamePref(
  userId: string,
  name: string,
): Promise<void> {
  await updateDoc(doc(db, 'users', userId), {
    'preferences.displayName': name.trim(),
  })
}

export async function setNotificationPreference(
  userId: string,
  channel: 'push' | 'inApp',
  category: NotificationCategory,
  enabled: boolean,
): Promise<void> {
  await updateDoc(doc(db, 'users', userId), {
    [`preferences.notifications.${channel}.${category}`]: enabled,
  })
}

// Reține ultima poziție de clasament văzută (pentru „schimbare rang" pe
// rezumat). Scriere ieftină, apelată cel mult o dată la deschidere.
export async function updateLastSeenRank(
  userId: string,
  rank: number,
): Promise<void> {
  await updateDoc(doc(db, 'users', userId), {
    'preferences.lastSeenRank': rank,
    'preferences.lastSeenRankAt': Date.now(),
  })
}

// =============================================================================
// Centrul de notificări (Faza 3). Citește istoricul din `notification_history`
// (scris de engine) pentru un utilizator și gestionează starea citit/șters în
// preferințele lui. Reutilizează colecția existentă — fără colecție nouă.
// =============================================================================

export interface StoredNotification {
  key: string
  type: string
  title: string
  body: string
  recipientType: 'all' | 'user' | 'users'
  metadata: Record<string, unknown>
  sentAt: number
}

function mapNotificationDoc(
  id: string,
  data: Record<string, unknown>,
): StoredNotification {
  return {
    key: (data.notificationKey as string) ?? id,
    type: (data.type as string) ?? 'general',
    title: (data.title as string) ?? '',
    body: (data.body as string) ?? '',
    recipientType:
      (data.recipientType as StoredNotification['recipientType']) ?? 'all',
    metadata: (data.metadata as Record<string, unknown>) ?? {},
    sentAt: typeof data.sentAt === 'number' ? (data.sentAt as number) : 0,
  }
}

// Notificările destinate unui utilizator: cele trimise „tuturor" + cele care îl
// au explicit în recipientIds. Două interogări cu un singur `where` fiecare
// (fără index compus), îmbinate și sortate în client — exact ca celelalte
// interogări optimizate din aplicație.
export async function getUserNotifications(
  userId: string,
  max = 100,
): Promise<StoredNotification[]> {
  if (!userId) return []
  try {
    const [allSnap, mineSnap] = await Promise.all([
      getDocs(
        query(
          collection(db, 'notification_history'),
          where('recipientType', '==', 'all'),
        ),
      ),
      getDocs(
        query(
          collection(db, 'notification_history'),
          where('recipientIds', 'array-contains', userId),
        ),
      ),
    ])
    const byKey = new Map<string, StoredNotification>()
    for (const d of [...allSnap.docs, ...mineSnap.docs]) {
      const n = mapNotificationDoc(d.id, d.data() as Record<string, unknown>)
      byKey.set(n.key, n)
    }
    return Array.from(byKey.values())
      .sort((a, b) => b.sentAt - a.sentAt)
      .slice(0, max)
  } catch {
    // Colecția poate lipsi sau regulile pot bloca citirea în anumite medii;
    // întoarcem gol în loc să aruncăm (Centrul afișează starea „gol").
    return []
  }
}

export async function markNotificationRead(
  userId: string,
  key: string,
): Promise<void> {
  await updateDoc(doc(db, 'users', userId), {
    'preferences.notifications.readKeys': arrayUnion(key),
  })
}

export async function markAllNotificationsRead(
  userId: string,
  before: number = Date.now(),
): Promise<void> {
  await updateDoc(doc(db, 'users', userId), {
    'preferences.notifications.readAllBefore': before,
  })
}

export async function clearReadNotifications(
  userId: string,
  keys: string[],
): Promise<void> {
  if (keys.length === 0) return
  await updateDoc(doc(db, 'users', userId), {
    'preferences.notifications.clearedKeys': arrayUnion(...keys),
  })
}

// ---------------------------------------------------------------------------
// Grupe (colecția `groups`) — specifică fiecărei ediții
// ---------------------------------------------------------------------------

export async function getGroups(editionId: string): Promise<Group[]> {
  if (!editionId) return []
  const snap = await getDocs(
    query(collection(db, 'groups'), where('editionId', '==', editionId)),
  )
  const groups = snap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<Group, 'id'>),
  }))
  return groups.sort((a, b) => a.name.localeCompare(b.name, 'ro'))
}

export async function createGroup(input: {
  editionId: string
  name: string
  emoji: string
  members: string[]
}): Promise<string> {
  const id = doc(collection(db, 'groups')).id
  const now = Date.now()
  await setDoc(doc(db, 'groups', id), {
    editionId: input.editionId,
    name: input.name.trim(),
    emoji: input.emoji.trim(),
    members: [...new Set(input.members)],
    createdAt: now,
    updatedAt: now,
  })
  return id
}

export async function updateGroup(
  groupId: string,
  patch: {
    name?: string
    emoji?: string
    members?: string[]
  },
): Promise<void> {
  const data: {
    updatedAt: number
    name?: string
    emoji?: string
    members?: string[]
  } = { updatedAt: Date.now() }
  if (patch.name !== undefined) data.name = patch.name.trim()
  if (patch.emoji !== undefined) data.emoji = patch.emoji.trim()
  if (patch.members !== undefined) data.members = [...new Set(patch.members)]
  await updateDoc(doc(db, 'groups', groupId), data)
}

export async function deleteGroup(groupId: string): Promise<void> {
  await deleteDoc(doc(db, 'groups', groupId))
}
