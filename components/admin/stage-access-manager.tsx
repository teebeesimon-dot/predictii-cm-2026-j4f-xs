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
  const [busyStage, setBusyStage] = useState<number | null>(null)
  const scheduler = buildScheduler(editionId, matches)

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

  async function toggleStage(stageId: number, isOpen: boolean) {
    if (!adminId) {
      toast.error('Nu am putut identifica administratorul.')
      return
    }
    setBusyStage(stageId)
    try {
      const response = await fetch('/api/admin/stage-access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actorId: adminId, editionId, stageId, isOpen }),
      })
      const data = (await response.json().catch(() => ({}))) as {
        error?: string
        override?: StageOverrideMap[number]
      }
      if (!response.ok || !data.override) {
        throw new Error(data.error || 'Nu am putut modifica accesul etapei.')
      }
      setOverrides((current) => ({ ...current, [stageId]: data.override! }))
      toast.success(isOpen ? 'Pronosticurile etapei au fost deblocate.' : 'Pronosticurile etapei au fost închise.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Eroare la modificarea etapei.')
    } finally {
      setBusyStage(null)
    }
  }

  const stages = stagesForEdition(editionId)

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Deblocare pronosticuri pe etapă</CardTitle>
          <CardDescription>
            Deblocarea este globală pentru toți participanții. În perioada de recuperare se pot completa doar pronosticurile lipsă, pentru meciurile care nu au început și nu au rezultat introdus.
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
          const nextOpen = !isOpen

          return (
            <Card key={stage.id}>
              <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold">{stage.name}</p>
                    <Badge variant={isOpen ? 'default' : 'secondary'}>
                      {override
                        ? override.isOpen
                          ? 'Deblocată manual'
                          : 'Închisă manual'
                        : isOpen
                          ? 'Deschisă conform calendarului'
                          : 'Închisă conform calendarului'}
                    </Badge>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">{stage.label}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {eligibleMatches} meciuri eligibile pentru completare · {matchesWithResults} cu rezultat · {stageMatches.length} în total
                  </p>
                  {override?.updatedAt ? (
                    <p className="mt-1 text-xs text-muted-foreground">
                      Ultima modificare: {new Date(override.updatedAt).toLocaleString('ro-RO')} {override.updatedBy ? 'de ' + override.updatedBy : ''}
                    </p>
                  ) : null}
                </div>
                <Button
                  className="shrink-0"
                  variant={nextOpen ? 'default' : 'destructive'}
                  disabled={busyStage === stage.id || stageMatches.length === 0}
                  onClick={() => toggleStage(stage.id, nextOpen)}
                >
                  {busyStage === stage.id ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : nextOpen ? (
                    <Unlock className="size-4" />
                  ) : (
                    <Lock className="size-4" />
                  )}
                  {busyStage === stage.id
                    ? 'Se salvează...'
                    : nextOpen
                      ? 'Deblochează etapa'
                      : 'Închide etapa'}
                </Button>
              </CardContent>
            </Card>
          )
        })
      )}
    </div>
  )
}
