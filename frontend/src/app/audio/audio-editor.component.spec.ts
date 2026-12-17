import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AudioEditorComponent } from './audio-editor.component';

describe('AudioEditorComponent', () => {
  // An error in a lifecycle hook compiles fine but leaves the editor half drawn, so mount it for real.
  it('renders completely on first load and asks for the saved audio', () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const fixture = TestBed.createComponent(AudioEditorComponent);

    fixture.detectChanges();
    TestBed.tick();

    expect(fixture.nativeElement.textContent).toContain('File');
    // Once for the Track menu and once for the library drawer.
    expect(TestBed.inject(HttpTestingController).match('/api/assets?kind=audio').length).toBe(2);
    fixture.destroy();
  });
});
