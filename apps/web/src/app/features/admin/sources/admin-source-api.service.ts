import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { PUBLIC_ENVIRONMENT } from '../../../core/public-environment';
import { AdminAuthenticationRequiredError } from '../reviews/admin-review-api.service';
import { AdminSessionService } from '../admin-session.service';
import type { AdminSource, AdminSourceDetail, ManualSourceRunResult } from './source.types';

@Injectable({ providedIn: 'root' })
export class AdminSourceApiService {
  private readonly http = inject(HttpClient);
  private readonly session = inject(AdminSessionService);
  private readonly environment = inject(PUBLIC_ENVIRONMENT);

  private get baseUrl(): string {
    return `${this.environment.apiBaseUrl.replace(/\/$/u, '')}/api/v1/admin/sources`;
  }

  async catalogStatus(): Promise<Map<string, string | null> | null> {
    const base = this.environment.apiBaseUrl.replace(/\/$/u, '');
    try {
      const result = await firstValueFrom(
        this.http.get<{ sources?: { url?: string; error?: string | null }[] }>(
          `${base}/api/v1/official-feed`,
          { timeout: 5000 },
        ),
      );
      const status = new Map<string, string | null>();
      for (const row of result.sources ?? []) {
        if (row.url) status.set(row.url, typeof row.error === 'string' ? row.error : null);
      }
      return status.size ? status : null;
    } catch {
      return null;
    }
  }

  async list(page = 1): Promise<AdminSource[]> {
    const headers = await this.headers();
    const params = new HttpParams().set('page', page).set('page_size', 100);
    return firstValueFrom(this.http.get<AdminSource[]>(this.baseUrl, { headers, params }));
  }

  async authorize(sources: AdminSource[], reason: string): Promise<{ authorized: number }> {
    const headers = await this.headers();
    return firstValueFrom(
      this.http.post<{ authorized: number }>(
        `${this.baseUrl}/authorize`,
        {
          sources: sources.map(({ id, url }) => ({ id, url })),
          reason,
          confirm: true,
        },
        { headers },
      ),
    );
  }

  async get(id: string): Promise<AdminSourceDetail> {
    const headers = await this.headers();
    return firstValueFrom(
      this.http.get<AdminSourceDetail>(`${this.baseUrl}/${encodeURIComponent(id)}`, { headers }),
    );
  }

  async run(id: string, reason: string): Promise<ManualSourceRunResult> {
    const headers = await this.headers();
    return firstValueFrom(
      this.http.post<ManualSourceRunResult>(
        `${this.baseUrl}/${encodeURIComponent(id)}/run`,
        { reason },
        { headers },
      ),
    );
  }

  private async headers(): Promise<HttpHeaders> {
    const token = await this.session.accessToken();
    if (!token) throw new AdminAuthenticationRequiredError();
    return new HttpHeaders({ Authorization: `Bearer ${token}` });
  }
}
