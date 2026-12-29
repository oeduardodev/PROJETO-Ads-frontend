export function needsManualCheck(error: string | null | undefined): boolean {
  return !!error && /^(?:ROBOTS_)?HTTP_(401|403)$|^ROBOTS_DISALLOW$/u.test(error);
}

export function sourceFailure(error: string): string {
  if (error === 'ROBOTS_DISALLOW') return 'O portal não permite coleta automática neste endereço.';
  if (needsManualCheck(error)) return `Acesso automático recusado (HTTP ${error.slice(-3)}).`;
  if (error === 'ROBOTS_REDIRECT') return 'As regras de acesso apontam para outro endereço.';
  if (error.startsWith('ROBOTS_')) return 'Não foi possível consultar as regras de acesso.';
  return 'Falha na última coleta.';
}
