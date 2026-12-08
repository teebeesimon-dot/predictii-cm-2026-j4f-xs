'use client'

import { useEffect, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import type { Match } from '@/lib/types'
import { buildScheduler } from '@/lib/schedule'
import { stagesForEdition } from '@/lib/stages'
import { fetchStageOverrides, type StageOverrideMap } from '@/lib/stage-access'
import { Lock, Unlock, Loader2 } from 'lucide-react'
import { toast } from 'sonner'

export function StageAccessManager({
  editionId,
  matches,
  adminId,
}: {
  editionId: string
  matches: Match[]
  adminId: string
}) {
  const [overrides, setOverrides] = useState<StageOverrideMap>({})
  const [loading, setLoading] = useState(true)
  const [savingStage, setSavingStage] = useState<number | null>(null)
  const scheduler = buildScheduler(editionId, matches)

  async function loadOverrides() {
    const value = await fetchStageOverrides(editionId)
    setOverrides(value)
  }

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    fetchStageOverrides(editionId)
      .then((value) => {
        if (!cancelled) setOverrides(value)
      })
      .catch(() => {
        if (!cancelled) toast.error('Nu am putut încărca starea etapelor.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [editionId])

  async function setStageAccess(stageId: number, isOpen: boolean | null) {
    if (!adminId || savingStage !== null) return
    setSavingStage(stageId)
    try {
      const response = await fetch('/api/admin/stage-access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ editionId, stageId, isOpen, actorId: adminId }),
      })
      const data = (await response.json()) as { error?: string }
      if (!response.ok) throw new Error(data.error ?? 'Nu am putut salva setarea.')
      await loadOverrides()
      toast.success(
        isOpen === null
          ? 'Etapa respecta din nou calendarul automat.'
          : isOpen
            ? 'Etapa a fost deschisa manual.'
            : 'Etapa a fost inchisa manual.',
      )
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Eroare la salvare.')
    } finally {
      setSavingStage(null)
    }
  }

  const stages = stagesForEdition(editionId)

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Deblocare pronosticuri pe etapă</CardTitle>
          <CardDescription>
            Poti deschide sau inchide manual fiecare etapa ori poti reveni la calendarul automat. La redeschidere se pot completa doar pronosticurile lipsa, pentru meciurile care nu au inceput si nu au rezultat introdus. Pronosticurile deja salvate raman blocate.
          </CardDescription>
        </CardHeader>
      </Card>

      {loading ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            Se încarcă starea etapelor...
          </CardContent>
        </Card>
      ) : (
        stages.map((stage) => {
          const stageMatches = matches.filter((match) => match.stage === stage.id)
          const override = overrides[stage.id]
          const openByCalendar = stageMatches.some((match) => !scheduler.isLocked(match))
          const isOpen = override ? override.isOpen : openByCalendar
          const eligibleMatches = stageMatches.filter(
            (match) =>
              match.homeScore === null &&
              match.awayScore === null &&
              new Date(match.kickoff).getTime() > Date.now(),
          ).length
          const matchesWithResults = stageMatches.filter(
            (match) => match.homeScore !== null || match.awayScore !== null,
          ).length
          const saving = savingStage === stage.id

          return (
            <Card key={stage.id}>
              <CardContent className="flex flex-col gap-3 p-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold">{stage.name}</p>
                      <Badge variant={isOpen ? 'default' : 'secondary'}>
                        {override
                          ? override.isOpen
                            ? 'Deblocata manual'
                            : 'Inchisa manual'
                          : isOpen
                            ? 'Deschisa conform calendarului'
                            : 'Inchisa conform calendarului'}
                      </Badge>
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">{stage.label}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {eligibleMatches} meciuri eligibile pentru completare · {matchesWithResults} cu rezultat · {stageMatches.length} în total
                    </p>
                    <div className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
                      {isOpen ? <Unlock className="size-4" /> : <Lock className="size-4" />}
                      {override ? 'Control manual' : 'Control automat'}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant={override?.isOpen === true ? 'default' : 'outline'}
                      disabled={savingStage !== null || saving}
                      onClick={() => setStageAccess(stage.id, true)}
                    >
                      {saving && override?.isOpen !== true ? <Loader2 className="size-4 animate-spin" /> : <Unlock className="size-4" />}
                      Deschide
                    </Button>
                    <Button
                      size="sm"
                      variant={override?.isOpen === false ? 'default' : 'outline'}
                      disabled={savingStage !== null || saving}
                      onClick={() => setStageAccess(stage.id, false)}
                    >
                      {saving && override?.isOpen !== false ? <Loader2 className="size-4 animate-spin" /> : <Lock className="size-4" />}
                      Inchide
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!override || savingStage !== null}
                      onClick={() => setStageAccess(stage.id, null)}
                    >
                      Revino la calendar
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          )
        })
      )}
    </div>
  )
}
