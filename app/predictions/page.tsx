'use client'

import { useMemo, useState, useEffect } from 'react'
import { useSearchParams } from 'next/navigation'
import { AppShell } from '@/components/app-shell'
import { useAuth } from '@/components/auth-provider'
import { useMatches, useUserPredictions } from '@/lib/hooks'
import { useEdition } from '@/components/edition-provider'
import { buildScheduler, type Scheduler } from '@/lib/schedule'
import { savePrediction, PredictionLockedError } from '@/lib/data'
import { fetchStageOverrides, type StageOverrideMap } from '@/lib/stage-access'
import {
  KNOCKOUT_ROUNDS,
  KNOCKOUT_DEADLINES,
  type Match,
  type StageId,
} from '@/lib/types'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { DeadlineBanner } from '@/components/deadline-banner'
import { TeamName } from '@/components/team-name'
import { cn, formatKickoff } from '@/lib/utils'
import { Lock, Save, Loader2, Flag, Eye } from 'lucide-react'
import { toast } from 'sonner'

type Entry = { home: string; away: string }

export default function PredictionsPage() {
  return (
    <AppShell>
      <PredictionsContent />
    </AppShell>
  )
}

function PredictionsContent() {
  const { user } = useAuth()
  const { editionId } = useEdition()
  const searchParams = useSearchParams()
  const { data: matches, isLoading, mutate: refreshMatches } = useMatches()
  const { data: predictions, mutate } = useUserPredictions(user?.id)

  // Scheduler-ul competiției curente: etapele și termenele limită (World Cup =
  // termene fixe; Champions League = 1h înainte de primul meci al etapei).
  const scheduler = buildScheduler(editionId, matches ?? [])
  const isWorldCup = scheduler.competitionId === 'wc'

  const [entries, setEntries] = useState<Record<string, Entry>>({})
  const [stageOverrides, setStageOverrides] = useState<StageOverrideMap>({})
  const [saving, setSaving] = useState<Record<string, boolean>>({})
  // Tab-ul ales manual de utilizator; cât timp e null se afișează etapa în
  // curs (prima cu termenul neexpirat), deci după ce o etapă se blochează se
  // trece automat la următoarea.
  const [pickedStage, setActiveStage] = useState<string | null>(null)
  const activeStage = pickedStage ?? String(scheduler.getActiveStage())
  const [highlightedMatchId, setHighlightedMatchId] = useState<string | null>(
    null,
  )
  const selectedMatchId = searchParams.get('match')

  useEffect(() => {
    let cancelled = false
    fetchStageOverrides(editionId)
      .then((overrides) => {
        if (!cancelled) setStageOverrides(overrides)
      })
      .catch(() => {
        if (!cancelled) setStageOverrides({})
      })
    return () => {
      cancelled = true
    }
  }, [editionId])

  // seed entries from saved predictions
  useEffect(() => {
    if (!predictions) return
    setEntries((prev) => {
      const next = { ...prev }
      for (const p of predictions) {
        if (next[p.matchId] === undefined) {
          next[p.matchId] = { home: String(p.homeScore), away: String(p.awayScore) }
        }
      }
      return next
    })
  }, [predictions])

  useEffect(() => {
    if (!selectedMatchId || !matches) return

    const selectedMatch = matches.find((match) => match.id === selectedMatchId)
    if (!selectedMatch) return

    setActiveStage(String(selectedMatch.stage))
    setHighlightedMatchId(selectedMatchId)

    let nestedFrame = 0
    const frame = requestAnimationFrame(() => {
      nestedFrame = requestAnimationFrame(() => {
        document
          .getElementById(`prediction-match-${selectedMatchId}`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      })
    })
    const timer = window.setTimeout(() => {
      setHighlightedMatchId(null)
    }, 2500)

    return () => {
      cancelAnimationFrame(frame)
      cancelAnimationFrame(nestedFrame)
      window.clearTimeout(timer)
    }
  }, [matches, selectedMatchId])

  const byStage = useMemo(() => {
    const map = new Map<StageId, Match[]>()
    for (const m of matches ?? []) {
      const arr = map.get(m.stage) ?? []
      arr.push(m)
      map.set(m.stage, arr)
    }
    return map
  }, [matches])

  function isMatchLocked(match: Match): boolean {
    const override = stageOverrides[match.stage]
    if (!override) return scheduler.isLocked(match)
    if (!override.isOpen) return true

    const hasResult = match.homeScore !== null || match.awayScore !== null
    const alreadyPredicted = (predictions ?? []).some((p) => p.matchId === match.id)
    const hasStarted = new Date(match.kickoff).getTime() <= Date.now()
    return hasResult || alreadyPredicted || hasStarted
  }

  function setEntry(matchId: string, field: 'home' | 'away', value: string) {
    const clean = value.replace(/[^0-9]/g, '').slice(0, 2)
    setEntries((e) => {
      const existing = e[matchId] ?? { home: '', away: '' }
      return {
        ...e,
        [matchId]: { ...existing, [field]: clean },
      }
    })
  }

  async function handleSave(match: Match) {
    if (!user) return
    const entry = entries[match.id]
    if (!entry || entry.home === '' || entry.away === '') {
      toast.error('Completează ambele scoruri.')
      return
    }
    setSaving((s) => ({ ...s, [match.id]: true }))
    try {
      await savePrediction(user.id, match.id, Number(entry.home), Number(entry.away))
      await mutate()
      toast.success('Pronostic salvat!')
    } catch (err) {
      if (err instanceof PredictionLockedError) {
        toast.error(err.message)
        await refreshMatches()
      } else {
        toast.error('Eroare la salvare.')
      }
    } finally {
      setSaving((s) => ({ ...s, [match.id]: false }))
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-heading text-3xl font-bold">Scorurile mele</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Completează scorurile. Fiecare etapă se blochează automat la termenul
          limită afișat (ora României).
        </p>
      </div>

      {user?.viewOnly ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-12 text-center">
            <Eye className="size-8 text-muted-foreground" />
            <p className="font-heading text-lg font-bold">Cont de supraveghere</p>
            <p className="max-w-md text-pretty text-sm text-muted-foreground">
              Acest cont are doar rol de supraveghere. Poți urmări tot ce se
              întâmplă, dar nu poți completa pronosticuri și nu apari în
              clasamente.
            </p>
          </CardContent>
        </Card>
      ) : isLoading ? (
        <div className="flex flex-col gap-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
      ) : (matches?.length ?? 0) === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-12 text-center">
            <Flag className="size-8 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">
              Nu există meciuri momentan. Administratorul le va adăuga în curând.
            </p>
          </CardContent>
        </Card>
      ) : (
        <Tabs value={activeStage} onValueChange={setActiveStage}>
          <TabsList className="flex w-full flex-wrap">
            {scheduler.stages.map((s) => (
              <TabsTrigger key={s.id} value={String(s.id)} className="flex-1">
                {s.short}
              </TabsTrigger>
            ))}
          </TabsList>

          {scheduler.stages.map((s) => {
            const stageMatches = (byStage.get(s.id as StageId) ?? []).sort(
              (a, b) => +new Date(a.kickoff) - +new Date(b.kickoff),
            )
            // La World Cup, Etapa 5 (faza eliminatorie) grupează meciurile pe
            // runde, fiecare cu termenul ei — restul etapelor au un singur
            // termen. La celelalte competiții fiecare etapă are un termen unic.
            const isWcKnockout = isWorldCup && s.id === 5
            const stageDeadline = isWcKnockout
              ? null
              : scheduler.getStageDeadline(s.id)
            return (
              <TabsContent key={s.id} value={String(s.id)} className="mt-4">
                <p className="mb-3 text-sm font-medium text-muted-foreground">
                  {s.label}
                </p>

                {!isWcKnockout && (
                  <div className="mb-4">
                    <DeadlineBanner
                      deadline={stageDeadline}
                      label="Completează până la"
                    />
                  </div>
                )}

                {stageMatches.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border py-8 text-center text-sm text-muted-foreground">
                    Niciun meci în această etapă.
                  </p>
                ) : isWcKnockout ? (
                  // Etapa 5: grupăm pe runde eliminatorii, fiecare cu termenul ei.
                  <div className="flex flex-col gap-6">
                    {KNOCKOUT_ROUNDS.map(({ round, label }) => {
                      const roundMatches = stageMatches.filter(
                        (m) => m.round === round,
                      )
                      return (
                        <div key={round} className="flex flex-col gap-3">
                          <h3 className="font-heading text-base font-bold">
                            {label}
                          </h3>
                          <DeadlineBanner
                            deadline={KNOCKOUT_DEADLINES[round]}
                            label="Completează până la"
                          />
                          {roundMatches.length === 0 ? (
                            <p className="rounded-lg border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
                              Meciurile vor fi adăugate după stabilirea echipelor
                              calificate.
                            </p>
                          ) : (
                            roundMatches.map((m) => (
                              <MatchRow
                                key={m.id}
                                match={m}
                                highlighted={highlightedMatchId === m.id}
                                entry={entries[m.id]}
                                saving={!!saving[m.id]}
                                onChange={setEntry}
                                onSave={handleSave}
                                scheduler={scheduler}
                        locked={isMatchLocked(m)}
                              locked={isMatchLocked(m)}
                                locked={isMatchLocked(m)}
                              />
                            ))
                          )}
                        </div>
                      )
                    })}
                    {/* meciuri din Etapa 5 fără rundă atribuită */}
                    {stageMatches.filter((m) => !m.round).length > 0 && (
                      <div className="flex flex-col gap-3">
                        <h3 className="font-heading text-base font-bold">
                          Alte meciuri
                        </h3>
                        {stageMatches
                          .filter((m) => !m.round)
                          .map((m) => (
                            <MatchRow
                              key={m.id}
                              match={m}
                              highlighted={highlightedMatchId === m.id}
                              entry={entries[m.id]}
                              saving={!!saving[m.id]}
                              onChange={setEntry}
                              onSave={handleSave}
                              scheduler={scheduler}
                        locked={isMatchLocked(m)}
                              locked={isMatchLocked(m)}
                            />
                          ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    {stageMatches.map((m) => (
                      <MatchRow
                        key={m.id}
                        match={m}
                        highlighted={highlightedMatchId === m.id}
                        entry={entries[m.id]}
                        saving={!!saving[m.id]}
                        onChange={setEntry}
                        onSave={handleSave}
                        scheduler={scheduler}
                        locked={isMatchLocked(m)}
                      />
                    ))}
                  </div>
                )}
              </TabsContent>
            )
          })}
        </Tabs>
      )}
    </div>
  )
}

function MatchRow({
  match,
  highlighted,
  entry,
  saving,
  onChange,
  onSave,
  scheduler,
  locked,
}: {
  match: Match
  highlighted: boolean
  entry: Entry | undefined
  saving: boolean
  onChange: (id: string, field: 'home' | 'away', value: string) => void
  onSave: (m: Match) => void
  scheduler: Scheduler
  locked: boolean
}) {
  const hasResult = match.homeScore !== null && match.awayScore !== null

  return (
    <Card
      id={`prediction-match-${match.id}`}
      className={cn(
        locked && 'opacity-90',
        highlighted && 'bg-primary/5 ring-2 ring-primary',
      )}
    >
      <CardContent className="flex flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">
            {formatKickoff(match.kickoff)}
          </span>
          {locked ? (
            <Badge variant="secondary" className="gap-1">
              <Lock className="size-3" /> Blocat
            </Badge>
          ) : (
            <Badge className="bg-primary/15 text-primary">Deschis</Badge>
          )}
        </div>

        <div className="flex min-w-0 items-center gap-2">
          <TeamName
            team={match.homeTeam}
            competition={scheduler.competitionId}
            align="right"
            className="flex-1 justify-end font-semibold leading-tight"
            wrap
          />
          <div className="flex shrink-0 items-center gap-1">
            <Input
              inputMode="numeric"
              aria-label={`Scor ${match.homeTeam}`}
              className="size-12 p-0 text-center font-heading text-lg font-bold"
              value={entry?.home ?? ''}
              disabled={locked}
              onChange={(e) => onChange(match.id, 'home', e.target.value)}
            />
            <span className="text-muted-foreground">-</span>
            <Input
              inputMode="numeric"
              aria-label={`Scor ${match.awayTeam}`}
              className="size-12 p-0 text-center font-heading text-lg font-bold"
              value={entry?.away ?? ''}
              disabled={locked}
              onChange={(e) => onChange(match.id, 'away', e.target.value)}
            />
          </div>
          <TeamName
            team={match.awayTeam}
            competition={scheduler.competitionId}
            className="flex-1 font-semibold leading-tight"
            wrap
          />
        </div>

        <div className="flex items-center justify-between gap-2">
          {hasResult ? (
            <span className="text-xs font-medium text-muted-foreground">
              Rezultat oficial:{' '}
              <span className="font-bold text-foreground">
                {match.homeScore} - {match.awayScore}
              </span>
            </span>
          ) : (
            <span />
          )}
          {!locked && (
            <Button size="sm" onClick={() => onSave(match)} disabled={saving}>
              {saving ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Save className="size-4" />
              )}
              Salvează
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
