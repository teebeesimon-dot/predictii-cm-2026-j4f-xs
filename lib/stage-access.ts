export interface StageOverride {
  editionId: string
  stageId: number
  isOpen: boolean
  updatedAt: number
  updatedBy?: string
}

export type StageOverrideMap = Record<number, StageOverride>

export async function fetchStageOverrides(
  editionId: string,
): Promise<StageOverrideMap> {
  const response = await fetch(
    '/api/admin/stage-access?editionId=' + encodeURIComponent(editionId),
    { cache: 'no-store' },
  )
  if (!response.ok) {
    throw new Error('Nu am putut încărca starea etapelor.')
  }

  const data = (await response.json()) as { overrides?: StageOverride[] }
  return Object.fromEntries(
    (data.overrides ?? []).map((item) => [item.stageId, item]),
  )
}
