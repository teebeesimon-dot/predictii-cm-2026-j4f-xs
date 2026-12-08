// Control manual al etapelor. Cheia este ID-ul editiei, apoi numarul etapei.
// true = etapa este redeschisa; false = etapa este inchisa fortat.
// Etapele care nu apar aici respecta calendarul automat.
// Pentru o modificare, editeaza doar valoarea necesara si publica deploy-ul.
export const MANUAL_STAGE_OVERRIDES: Record<string, Record<number, boolean>> = {
  // Exemplu:
  // 'wc-2026': { 1: true, 2: false },
}
