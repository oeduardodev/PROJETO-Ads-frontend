import { Component, computed, inject, signal, type OnInit } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { PUBLIC_ENVIRONMENT } from '../../core/public-environment';

interface Institution {
  id: string;
  name: string;
  acronym: string;
}
interface Options {
  institutions: Institution[];
  pushKey: string | null;
  email: boolean;
}
function normalize(s: string) {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

@Component({
  selector: 'app-institution-alerts',
  templateUrl: './institution-alerts.html',
  styleUrl: './institution-alerts.css',
})
export class InstitutionAlerts implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly base =
    inject(PUBLIC_ENVIRONMENT).apiBaseUrl.replace(/\/$/u, '') + '/api/v1/alerts';
  readonly options = signal<Options | null>(null);
  readonly search = signal('');
  readonly selected = signal<string[]>([]);
  readonly active = signal<string[]>([]);
  readonly action = signal<'confirm' | 'unsubscribe' | null>(null);
  private token = '';
  readonly busy = signal(false);
  readonly loading = signal(true);
  readonly message = signal('');
  readonly pushMessage = signal('');
  readonly emailMessage = signal('');
  readonly address = signal('');
  readonly supported =
    'serviceWorker' in navigator && 'Notification' in window && 'PushManager' in window;
  readonly filtered = computed(() => {
    const query = normalize(this.search());
    return (
      this.options()?.institutions.filter((i) =>
        normalize(i.acronym + ' ' + i.name).includes(query),
      ) ?? []
    );
  });
  readonly chosen = computed(
    () => this.options()?.institutions.filter((i) => this.selected().includes(i.id)) ?? [],
  );
  readonly following = computed(() =>
    this.options()
      ?.institutions.filter((i) => this.active().includes(i.id))
      .map((i) => i.acronym)
      .join(', '),
  );
  private post<T>(path: string, body: unknown) {
    return firstValueFrom(this.http.post<T>(this.base + '/' + path, body, { timeout: 16000 }));
  }

  constructor() {
    // Wait for Angular to finish writing the new URL before removing the one-time link.
    inject(Router)
      .events.pipe(takeUntilDestroyed())
      .subscribe((event) => {
        if (event instanceof NavigationEnd) this.readEmailAction();
      });
  }

  private readEmailAction() {
    const params = new URLSearchParams(location.hash.slice(1));
    if (params.has('confirmar') || params.has('cancelar')) {
      this.message.set('');
      this.options.set(null);
      this.action.set(params.has('confirmar') ? 'confirm' : 'unsubscribe');
      this.token = params.get('confirmar') ?? params.get('cancelar') ?? '';
      history.replaceState(history.state, '', location.pathname);
      this.loading.set(false);
    }
  }

  async ngOnInit() {
    this.readEmailAction();
    if (this.action()) return;
    try {
      const data = await firstValueFrom(this.http.get<Options>(this.base, { timeout: 15000 }));
      if (this.action()) return;
      this.options.set(data);
      if (this.supported) {
        const sub = await (
          await navigator.serviceWorker.getRegistration('/')
        )?.pushManager.getSubscription();
        if (sub) {
          const result = await this.post<{ institutions: string[] }>('push', {
            action: 'read',
            subscription: sub.toJSON(),
          });
          this.selected.set(result.institutions);
          this.active.set(result.institutions);
        }
      }
    } catch {
      if (this.options())
        this.pushMessage.set(
          'Não foi possível consultar os alertas deste navegador. Atualize antes de alterar sua seleção.',
        );
      else
        this.message.set(
          'Não foi possível carregar as instituições. Recarregue a página para tentar novamente.',
        );
    } finally {
      this.loading.set(false);
    }
  }
  toggle(id: string) {
    if (this.busy()) return;
    this.selected.update((ids) =>
      ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id],
    );
    this.pushMessage.set('');
    this.emailMessage.set('');
  }
  async push(cancel = false) {
    const key = this.options()?.pushKey;
    if (this.busy() || !this.supported || (!cancel && (!key || !this.selected().length))) return;
    this.busy.set(true);
    this.pushMessage.set('');
    try {
      if (!cancel && (await Notification.requestPermission()) !== 'granted') {
        this.pushMessage.set(
          'Permita as notificações nas configurações do navegador para ativar este canal.',
        );
        return;
      }
      const registration = await navigator.serviceWorker.register('/alerts-sw.js');
      await navigator.serviceWorker.ready;
      let sub = await registration.pushManager.getSubscription();
      if (!sub && !cancel)
        sub = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: key,
        });
      if (sub) {
        await this.post('push', {
          action: cancel ? 'cancel' : 'save',
          subscription: sub.toJSON(),
          institutions: this.selected(),
        });
        if (cancel) await sub.unsubscribe();
      }
      this.active.set(cancel ? [] : [...this.selected()]);
      this.pushMessage.set(
        cancel
          ? 'Notificações desativadas neste navegador.'
          : 'Seleção salva. Você receberá apenas novos editais das instituições escolhidas.',
      );
    } catch {
      this.pushMessage.set(
        'Não foi possível alterar as notificações. Confira a permissão do navegador e tente novamente.',
      );
    } finally {
      this.busy.set(false);
    }
  }
  async email() {
    if (this.busy() || !this.selected().length || !this.options()?.email || !this.address().trim())
      return;
    this.busy.set(true);
    this.emailMessage.set('');
    try {
      await this.post('email', { email: this.address().trim(), institutions: this.selected() });
      this.emailMessage.set(
        'Confira o e-mail de confirmação. O link vale por 24 horas. Aguarde 10 minutos antes de solicitar outro.',
      );
    } catch (e) {
      this.emailMessage.set(
        e instanceof HttpErrorResponse && e.status === 429
          ? 'Aguarde alguns minutos antes de tentar novamente.'
          : 'Não foi possível solicitar a confirmação. Confira o endereço e tente novamente.',
      );
    } finally {
      this.busy.set(false);
    }
  }
  async confirm() {
    const action = this.action();
    if (!action || this.busy()) return;
    this.busy.set(true);
    try {
      await this.post(action, { token: this.token });
      this.message.set(
        action === 'confirm' ? 'Alertas por e-mail confirmados.' : 'Alertas por e-mail cancelados.',
      );
      this.action.set(null);
      this.token = '';
    } catch {
      this.message.set('Não foi possível concluir. O link pode ter expirado ou já ter sido usado.');
    } finally {
      this.busy.set(false);
    }
  }
}
