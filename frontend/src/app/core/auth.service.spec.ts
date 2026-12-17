import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService, sessionInterceptor } from './auth.service';

describe('AuthService', () => {
  let auth: AuthService;
  let server: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withInterceptors([sessionInterceptor])), provideHttpClientTesting()],
    });
    auth = TestBed.inject(AuthService);
    server = TestBed.inject(HttpTestingController);
  });

  afterEach(() => server.verify());

  async function signIn(email: string) {
    const done = auth.verify(email, '123456');
    server.expectOne('/api/auth/verify').flush({ email });
    await done;
  }

  it('is signed in when the cookie is still good', async () => {
    const done = auth.restore();
    server.expectOne('/api/auth/guest').flush({ email: 'ada@example.com' });
    await done;

    expect(auth.state()).toBe('signedIn');
    expect(auth.email()).toBe('ada@example.com');
  });

  it('is a guest when the server gives it a session with no email', async () => {
    const done = auth.restore();
    server.expectOne('/api/auth/guest').flush({ email: null });
    await done;

    expect(auth.state()).toBe('guest');
  });

  it('becomes expired when a later request answers 401', async () => {
    await signIn('ada@example.com');

    TestBed.inject(HttpClient).get('/api/assets').subscribe({ error: () => undefined });
    server.expectOne('/api/assets').flush(null, { status: 401, statusText: 'Unauthorized' });

    expect(auth.state()).toBe('expired');
  });

  it('resumes in place when the same user signs in again', async () => {
    const restart = spyOn(auth, 'restartApp');
    await signIn('ada@example.com');
    auth.sessionExpired();

    await signIn('ada@example.com');

    expect(auth.state()).toBe('signedIn');
    expect(restart).not.toHaveBeenCalled();
  });

  it('closes the login form once signed in', async () => {
    auth.openLogin();

    await signIn('ada@example.com');

    expect(auth.loginOpen()).toBeFalse();
  });

  it('stays expired when the form is dismissed, so the library stays closed', async () => {
    await signIn('ada@example.com');
    auth.sessionExpired();

    auth.dismissLogin();

    expect(auth.loginOpen()).toBeFalse();
    expect(auth.state()).toBe('expired');
  });

  it('restarts the app when a different user signs in over an expired session', async () => {
    const restart = spyOn(auth, 'restartApp');
    await signIn('ada@example.com');
    auth.sessionExpired();

    await signIn('bob@example.com');

    expect(restart).toHaveBeenCalled();
    expect(auth.state()).toBe('expired');
  });
});
