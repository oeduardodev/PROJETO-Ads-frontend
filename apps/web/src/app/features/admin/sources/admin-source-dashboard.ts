import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal, type OnInit } from '@angular/core';
import { Router } from '@angular/router';
import { needsManualCheck, sourceFailure } from '../../../core/source-access';
import { AdminSessionService } from '../admin-session.service';
import { AdminAuthenticationRequiredError } from '../reviews/admin-review-api.service';
import { AdminSourceApiService } from './admin-source-api.service';
import type { AdminSource, AdminSourceDetail } from './source.types';

@Component({
  selector: 'app-admin-source-dashboard',
  templateUrl: './admin-source-dashboard.html',
})
export class AdminSourceDashboard implements OnInit {
  readonly sources = signal<AdminSource[]>([]);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly marked = signal(new Set<string>());
  readonly eligible = computed(() => this.sources().filter((row) => row.canAuthorize));
  readonly selection = computed(() => this.eligible().filter((row) => this.marked().has(row.id)));
  readonly allMarked = computed(
    () => this.eligible().length > 0 && this.selection().length === this.eligible().length,
  );
  readonly catalogUnavailable = signal(false);
  readonly flagged = computed(() => this.selection().filter((row) => row.warning));
  readonly confirming = signal(false);
  readonly verified = signal(false);
  readonly reason = signal('');
  readonly authorizing = signal(false);
  readonly batchError = signal('');
  readonly detail = signal<AdminSourceDetail | null>(null);
  readonly detailLoading = signal(false);
  readonly selectedId = signal<string | null>(null);
  readonly runConfirmation = signal(false);
  readonly runReason = signal('');
  readonly runBusy = signal(false);
  readonly message = signal('');
  readonly runError = signal('');
  readonly activeCount = computed(
    () => this.sources().filter((source) => source.status === 'ACTIVE').length,
  );
  readonly unhealthyCount = computed(
    () => this.sources().filter((source) => ['DEGRADED', 'BLOCKED'].includes(source.health)).length,
  );

  private readonly api = inject(AdminSourceApiService);
  private readonly router = inject(Router);
  private readonly session = inject(AdminSessionService);

  ngOnInit(): void {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    this.marked.set(new Set());
    this.cancelAuthorization();
    this.sources.set([]);
    this.detail.set(null);
    try {
      const statusRequest = this.api.catalogStatus();
      const pages = new Map<string, AdminSource>();
      for (let page = 1; ; page++) {
        const items = await this.api.list(page);
        for (const item of items) pages.set(item.id, item);
        if (items.length < 100) break;
      }
      const status = await statusRequest;
      this.catalogUnavailable.set(!status);
      const rows = [...pages.values()]
        .map((row) => {
          const error = status?.get(row.url);
          const manual = needsManualCheck(error);
          const paused = row.status === 'PAUSED';
          const warning = error
            ? sourceFailure(error) + (manual ? ' Consulte o portal manualmente.' : '')
            : status && !status.has(row.url) && !paused
              ? 'Fora do catálogo atual'
              : undefined;
          return { ...row, canAuthorize: row.canAuthorize && !paused && !manual, warning };
        })
        .sort((a, b) => Number(Boolean(b.warning)) - Number(Boolean(a.warning)));
      this.sources.set(rows);
      const id = rows.find((row) => row.id === this.selectedId())?.id ?? rows[0]?.id ?? null;
      this.selectedId.set(id);
      if (id) await this.select(id);
      else this.detail.set(null);
    } catch (error) {
      await this.handleError(error, 'Não foi possível carregar as fontes administrativas.');
      this.error.set(this.runError());
    } finally {
      this.loading.set(false);
    }
  }

  markAll(check: boolean): void {
    if (this.confirming() || this.authorizing()) return;
    this.marked.set(new Set(check ? this.eligible().map((row) => row.id) : []));
  }

  mark(row: AdminSource, check: boolean): void {
    if (!row.canAuthorize || this.confirming() || this.authorizing()) return;
    const selected = new Set(this.marked());
    if (check) selected.add(row.id);
    else selected.delete(row.id);
    this.marked.set(selected);
  }

  unmarkFlagged(): void {
    if (this.confirming() || this.authorizing()) return;
    this.marked.set(
      new Set(
        this.selection()
          .filter((row) => !row.warning)
          .map((row) => row.id),
      ),
    );
  }

  cancelAuthorization(): void {
    this.confirming.set(false);
    this.verified.set(false);
    this.reason.set('');
    this.batchError.set('');
  }

  async authorize(): Promise<void> {
    const rows = this.selection();
    const reason = this.reason().trim();
    if (!this.confirming() || this.authorizing() || !this.verified() || !rows.length || !reason)
      return;
    this.authorizing.set(true);
    this.batchError.set('');
    this.message.set('');
    try {
      const { authorized } = await this.api.authorize(rows, reason);
      this.message.set(
        authorized === 1
          ? '1 fonte autorizada para coleta.'
          : `${authorized} fontes autorizadas para coleta.`,
      );
      await this.load();
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 409) {
        this.batchError.set(
          'A lista mudou. Nenhuma fonte foi autorizada neste lote. Atualize as fontes e refaça a seleção.',
        );
      } else {
        await this.handleError(
          error,
          'Não foi possível confirmar a autorização. Atualize a lista para conferir a situação das fontes.',
        );
        this.batchError.set(this.runError());
      }
    } finally {
      this.authorizing.set(false);
    }
  }

  async select(id: string): Promise<void> {
    this.selectedId.set(id);
    this.detailLoading.set(true);
    this.detail.set(null);
    this.runConfirmation.set(false);
    this.runReason.set('');
    this.runError.set('');
    try {
      const detail = await this.api.get(id);
      if (this.selectedId() === id) this.detail.set(detail);
    } catch (error) {
      await this.handleError(error, 'Não foi possível consultar o histórico desta fonte.');
    } finally {
      if (this.selectedId() === id) this.detailLoading.set(false);
    }
  }

  openRunConfirmation(): void {
    this.message.set('');
    this.runError.set('');
    this.runReason.set('');
    this.runConfirmation.set(true);
  }

  async run(): Promise<void> {
    const source = this.detail();
    const reason = this.runReason().trim();
    if (!source || !reason || !this.runEligible(source)) return;
    this.runBusy.set(true);
    this.runError.set('');
    try {
      const result = await this.api.run(source.id, reason);
      this.message.set(`Execução solicitada. Identificador da fila: ${result.jobId}.`);
      this.runConfirmation.set(false);
      await this.select(source.id);
    } catch (error) {
      await this.handleError(error, 'Não foi possível solicitar a execução.');
    } finally {
      this.runBusy.set(false);
    }
  }

  runEligible(source: AdminSourceDetail): boolean {
    return (
      source.status === 'ACTIVE' &&
      source.health !== 'BLOCKED' &&
      source.allowedDomain.collectionAllowed &&
      !!source.allowedDomain.reviewedAt
    );
  }

  safeHttpsUrl(value: string | null | undefined): string | null {
    if (!value) return null;
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password ? url.toString() : null;
    } catch {
      return null;
    }
  }

  date(value: string | null | undefined): string {
    return value
      ? new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium', timeStyle: 'short' }).format(
          new Date(value),
        )
      : 'Nunca';
  }

  private async handleError(error: unknown, fallback: string): Promise<void> {
    if (
      error instanceof AdminAuthenticationRequiredError ||
      (error instanceof HttpErrorResponse && error.status === 401)
    ) {
      await this.session.signOut();
      await this.router.navigate(['/admin/login'], {
        queryParams: { returnUrl: '/admin/sources' },
      });
      return;
    }
    if (error instanceof HttpErrorResponse && error.status === 403) {
      this.runError.set('Sua conta não tem permissão para consultar ou executar esta fonte.');
      return;
    }
    if (error instanceof HttpErrorResponse && error.status === 429) {
      const retryAfter = error.headers.get('Retry-After');
      this.runError.set(
        retryAfter
          ? `Limite de solicitações ativo. Tente novamente em ${retryAfter} s.`
          : 'Limite de solicitações ativo. Aguarde antes de tentar novamente.',
      );
      return;
    }
    this.runError.set(fallback);
  }
}
