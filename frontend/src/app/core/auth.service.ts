import { HttpClient, HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { CanActivateFn } from '@angular/router';
import { firstValueFrom, tap } from 'rxjs';

/**
 * - loading: still asking the server whether the session cookie is good
 * - guest: no account. The server knows this browser by a random id, in a cookie that goes when the browser closes
 * - signedIn: an account, identified by email
 * - expired: the sign-in ended while the app was open; the library is unavailable until the user signs in again
 */
export type AuthState = 'loading' | 'guest' | 'signedIn' | 'expired';

interface SessionInfo {
  /** Null for a guest. */
  email: string | null;
}

/** Who is signed in. The token itself is an HttpOnly cookie, which this code never sees. */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private http = inject(HttpClient);

  readonly state = signal<AuthState>('loading');
  readonly email = signal<string | null>(null);
  /** Whether the login form is on screen. */
  readonly loginOpen = signal(false);

  openLogin() {
    this.loginOpen.set(true);
  }

  /** Closes the login form without signing in. */
  dismissLogin() {
    this.loginOpen.set(false);
  }

  /** Picks up the session this browser already has, or gets it a guest one. */
  async restore() {
    try {
      const session = await firstValueFrom(this.http.post<SessionInfo>('/api/auth/guest', null));
      this.email.set(session.email);
      this.state.set(session.email ? 'signedIn' : 'guest');
    } catch {
      this.state.set('guest'); // the server is unreachable, but drawing still works
    }
  }

  async requestCode(email: string) {
    await firstValueFrom(this.http.post('/api/auth/request-code', { email }));
  }

  async verify(email: string, code: string) {
    const session = await firstValueFrom(this.http.post<SessionInfo>('/api/auth/verify', { email, code }));
    // email() outlives an expired session, so this also holds if the form was dismissed first.
    if (this.email() !== null && session.email !== this.email()) {
      // Someone else signed in over an open editor: start clean, so they never see the previous user's work.
      this.restartApp();
      return;
    }
    this.email.set(session.email);
    this.state.set('signedIn');
    this.loginOpen.set(false);
  }

  async logout() {
    await firstValueFrom(this.http.post('/api/auth/logout', null));
    this.restartApp();
  }

  sessionExpired() {
    if (this.state() !== 'signedIn') return;
    this.state.set('expired');
    this.loginOpen.set(true);
  }

  /** A full page load, which drops everything held in memory. Separate so tests can replace it. */
  restartApp() {
    location.assign('/');
  }
}

/** Any API call answered with 401 means the session is over. */
export const sessionInterceptor: HttpInterceptorFn = (request, next) => {
  const auth = inject(AuthService);
  return next(request).pipe(
    tap({
      error: err => {
        if (err instanceof HttpErrorResponse && err.status === 401) auth.sessionExpired();
      },
    }),
  );
};

/**
 * Guard for the /logout route. Being a route means the editor's unsaved-changes guard runs first.
 * It never activates: a successful logout reloads the app.
 */
export const logoutGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  try {
    await auth.logout();
  } catch {
    /* the server is unreachable: stay where we are */
  }
  return false;
};
