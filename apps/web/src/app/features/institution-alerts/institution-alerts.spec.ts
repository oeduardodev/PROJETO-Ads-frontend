import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { describe, it, expect } from 'vitest';
import { PUBLIC_ENVIRONMENT } from '../../core/public-environment';
import { InstitutionAlerts } from './institution-alerts';

describe('institution alerts', () => {
  async function setup(email: boolean) {
    const events = new Subject<NavigationEnd>();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: Router, useValue: { events } },
        { provide: PUBLIC_ENVIRONMENT, useValue: { apiBaseUrl: '' } },
      ],
    });
    const fixture = TestBed.createComponent(InstitutionAlerts);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne('/api/v1/alerts').flush({
      pushKey: null,
      email,
      institutions: [
        { id: 'one', acronym: 'UFRJ', name: 'Universidade Federal do Rio de Janeiro' },
        { id: 'two', acronym: 'FACELI', name: 'Faculdade de Ensino Superior de Linhares' },
      ],
    });
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance, http, events };
  }
  it('updates the email action when a different link opens in the same tab', async () => {
    const { component, http, events } = await setup(false);
    for (const [fragment, action] of [
      ['confirmar', 'confirm'],
      ['cancelar', 'unsubscribe'],
    ]) {
      history.replaceState(null, '', '#' + fragment + '=example');
      events.next(new NavigationEnd(2, location.href, location.href));
      expect(component.action()).toBe(action);
      expect(location.hash).toBe('');
    }
    http.verify();
  });
  it('starts empty and keeps selected institutions when filtering or removing another', async () => {
    const { component, http, fixture } = await setup(true);
    expect(component.selected()).toEqual([]);
    component.address.set('test@example.org');
    await component.email();
    http.expectNone('/api/v1/alerts/email');
    component.toggle('one');
    component.search.set('linhares');
    expect(component.filtered().map((i) => i.id)).toEqual(['two']);
    component.toggle('two');
    expect(component.chosen().length).toBe(2);
    component.toggle('two');
    fixture.detectChanges();
    const done = component.email();
    const req = http.expectOne('/api/v1/alerts/email');
    expect(req.request.body).toEqual({ email: 'test@example.org', institutions: ['one'] });
    req.flush({ pending: true });
    await done;
    expect(component.emailMessage()).toContain('confirmação');
    http.verify();
  });
  it('does not collect email addresses if the provider is not configured', async () => {
    const { component, fixture, http } = await setup(false);
    component.toggle('two');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('input[type=email]')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('ainda não estão disponíveis');
    http.verify();
  });
});
