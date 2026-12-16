import {
  Component, ElementRef, HostListener, OnDestroy, OnInit, computed, effect, inject, signal, viewChildren,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { Asset, AssetService } from '../core/asset.service';
import { downloadBlob, safeFileName } from '../core/download';
import { describeError } from '../core/errors';
import { UnsavedWork, saveTarget } from '../core/unsaved';
import { EditorFrameComponent } from '../shared/editor-frame.component';
import { ExportFormat, FileMenuComponent } from '../shared/file-menu.component';
import {
  Clip, Track, applyEffects, audibleTracks, dbToGain, decodeClip, duration, encodeWav, mixdown, normalize,
  peakOf, removeRange, slice, timelineLength, waveformPeaks, frames,
} from './audio-engine';

const LANE_HEIGHT = 96; // keep in sync with .lanes in styles.css
const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;

@Component({
  selector: 'app-audio-editor',
  imports: [EditorFrameComponent, FileMenuComponent],
  template: `
    <app-editor-frame
      #frame
      [kind]="'audio'"
      [current]="current()"
      [status]="status()"
      (open)="openAsset($event)"
      (deleted)="onDeleted($event)">

      <div tools class="topstack">
        <div class="menubar">
          <div class="menus">
            <app-file-menu [formats]="exportFormats" [serverFormats]="serverFormats()" newLabel="New project"
                           (newDoc)="newDoc()" (library)="frame.libraryOpen.set(true)"
                           (save)="save()" (saveAs)="save(true)" (exportAs)="exportAs($event)" />
          </div>
        </div>
        <div class="row">
          @if (!recording()) {
            <button class="danger" (click)="startRecording()" title="Record a new track">● Record</button>
          } @else {
            <button (click)="stopRecording()">■ Stop recording</button>
          }
          <label class="btn">
            Add file…
            <input type="file" accept="audio/*" hidden (change)="onFile($event)" />
          </label>
          <select (change)="addFromLibrary($event)" title="Add a saved audio asset as a new track">
            <option value="">Add from library…</option>
            @for (a of library(); track a.id) {
              <option [value]="a.id">{{ a.name }}</option>
            }
          </select>
          <span class="sep"></span>
          <button [class.on]="playing()" (click)="togglePlay()" title="Play / pause (Space)">
            {{ playing() ? '❚❚ Pause' : '▶ Play' }}
          </button>
          <button (click)="stopAndRewind()" title="Stop and go to start">■</button>
          <span class="time">{{ fmt(playhead()) }} / {{ fmt(timeline()) }}</span>
          <span class="sep"></span>
          <button (click)="undo()" [disabled]="!canUndo()" title="Undo (Ctrl+Z)">Undo</button>
          <button (click)="redo()" [disabled]="!canRedo()" title="Redo (Ctrl+Shift+Z)">Redo</button>
        </div>
      </div>

      <div class="audio-body">
        <div class="lanes">
          @for (t of tracks(); track t.id) {
            <div class="lane-head" [class.sel]="t.id === selectedId()" (click)="selectedId.set(t.id)">
              <div class="lane-row">
                <input class="lane-name" [value]="t.name" (keydown)="$event.stopPropagation()"
                       (input)="patch(t.id, { name: $any($event.target).value })" />
                <button class="icon" title="Remove track" (click)="removeTrack(t.id)">✕</button>
              </div>
              <div class="lane-row">
                <button [class.on]="t.muted" (click)="patch(t.id, { muted: !t.muted })" title="Mute">M</button>
                <button [class.on]="t.solo" (click)="patch(t.id, { solo: !t.solo })" title="Solo">S</button>
                <label title="Where this track starts on the timeline">Start
                  <input type="number" step="0.05" min="0" [value]="t.offset"
                         (change)="patch(t.id, { offset: nonNegative($any($event.target).value) })"
                         (keydown)="$event.stopPropagation()" /> s
                </label>
              </div>
              <label class="lane-row">Vol
                <input type="range" min="-24" max="12" step="0.5" [value]="t.gainDb"
                       (input)="patch(t.id, { gainDb: +$any($event.target).value })" />
                {{ t.gainDb }} dB
              </label>
            </div>
            <div class="lane-wave" [class.sel]="t.id === selectedId()">
              <canvas #wave width="1400" [height]="laneHeight"></canvas>
            </div>
          }

          @if (tracks().length === 0) {
            <p class="muted lanes-empty">
              No tracks yet. Record, add a file, or add a saved asset.
            </p>
          }

          @if (tracks().length > 0) {
            <div class="tl-overlay"
                 (pointerdown)="tlDown($event)" (pointermove)="tlMove($event)" (pointerup)="tlUp($event)"
                 (pointercancel)="tlUp($event)">
              @if (sel(); as s) {
                <div class="tl-sel" [style.left.%]="(s.a / timeline()) * 100"
                     [style.width.%]="((s.b - s.a) / timeline()) * 100"></div>
              }
              <div class="tl-playhead" [style.left.%]="(playhead() / timeline()) * 100"></div>
            </div>
          }
        </div>

        <div class="fx">
          <div class="row">
            <strong>Edit selected track</strong>
            <span class="muted">{{ selectionLabel() }}</span>
          </div>
          <div class="row">
            <button (click)="trim()" title="Keep only the selection (T)">Trim to selection</button>
            <button (click)="cut()" title="Remove the selection and close the gap (Delete)">Cut selection</button>
            <button (click)="clearSelection()" [disabled]="!sel()">Deselect</button>
          </div>
          <div class="row">
            <label>Pitch
              <input type="range" min="-12" max="12" step="1" [value]="pitch()" (input)="pitch.set(+$any($event.target).value)" />
              {{ pitch() > 0 ? '+' : '' }}{{ pitch() }} st
            </label>
            <label>Speed
              <input type="range" min="50" max="200" step="1" [value]="speed()" (input)="speed.set(+$any($event.target).value)" />
              {{ speed() }}%
            </label>
            <label>Loudness
              <input type="range" min="-24" max="12" step="0.5" [value]="loudness()" (input)="loudness.set(+$any($event.target).value)" />
              {{ loudness() > 0 ? '+' : '' }}{{ loudness() }} dB
            </label>
            <button class="primary" (click)="applyFx()">Apply</button>
            <button (click)="normalizeTrack()" title="Make the loudest point -1 dB">Normalize</button>
            <button class="ghost" (click)="resetFx()">Reset sliders</button>
          </div>
        </div>
      </div>
    </app-editor-frame>
  `,
})
export class AudioEditorComponent implements OnInit, OnDestroy , UnsavedWork{
  private api = inject(AssetService);
  private waves = viewChildren<ElementRef<HTMLCanvasElement>>('wave');

  readonly laneHeight = LANE_HEIGHT;

  current = signal<Asset | null>(null);
  status = signal('');
  library = signal<Asset[]>([]);

  tracks = signal<Track[]>([]);
  selectedId = signal<number | null>(null);
  /** Selected time range on the timeline, in seconds. */
  sel = signal<{ a: number; b: number } | null>(null);
  playhead = signal(0);
  playing = signal(false);
  recording = signal(false);

  pitch = signal(0);
  speed = signal(100);
  loudness = signal(0);

  canUndo = signal(false);
  canRedo = signal(false);

  timeline = computed(() => Math.max(1, timelineLength(this.tracks())));
  selectionLabel = computed(() => {
    const s = this.sel();
    return s
      ? `Selection ${this.fmt(s.a)} – ${this.fmt(s.b)} (${(s.b - s.a).toFixed(2)} s)`
      : 'No selection: edits apply to the whole track';
  });

  private history: Track[][] = [];
  private future: Track[][] = [];
  private nextId = 0;
  private recordCount = 0;

  private audioCtx?: AudioContext;
  private buffers = new WeakMap<Clip, AudioBuffer>();
  private sources: AudioBufferSourceNode[] = [];
  private playFrom = 0;
  private playTo = 0;
  private playStartedAt = 0;
  private raf = 0;
  private recorder: MediaRecorder | null = null;
  private recorded = Promise.resolve();
  private dragFrom: number | null = null;
  private dragMoved = false;

  constructor() {
    // Redraw the waveforms whenever tracks, canvases or the timeline length change.
    effect(() => {
      const tracks = this.tracks();
      const canvases = this.waves();
      const seconds = this.timeline();
      canvases.forEach((ref, i) => {
        if (tracks[i]) this.drawWave(ref.nativeElement, tracks[i], seconds);
      });
    });
  }

  ngOnInit() {
    this.refreshLibrary();
    this.api.converters().subscribe({
      next: c => this.serverFormats.set(c.audio?.formats ?? []),
      error: () => this.serverFormats.set([]),
    });
  }

  ngOnDestroy() {
    // Leaving mid-recording (and discarding it): just release the microphone.
    const recorder = this.recorder;
    if (recorder) {
      recorder.onstop = () => recorder.stream.getTracks().forEach(t => t.stop());
      recorder.stop();
    }
    this.stop();
    void this.audioCtx?.close();
  }

  private get ctx(): AudioContext {
    return (this.audioCtx ??= new AudioContext());
  }

  // --- adding tracks ---------------------------------------------------------

  async startRecording() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
      const recorder = new MediaRecorder(stream, { mimeType: mime });
      const chunks: Blob[] = [];

      let finished = () => {};
      this.recorded = new Promise<void>(resolve => (finished = resolve));

      recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      recorder.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());
        await this.addBlob(new Blob(chunks, { type: 'audio/webm' }), `Recording ${++this.recordCount}`);
        finished();
      };
      recorder.start();
      this.recorder = recorder;
      this.recording.set(true);
      this.status.set('Recording…');
    } catch {
      this.status.set('Microphone access was denied or is unavailable.');
    }
  }

  /** Resolves once the recording has become a track. */
  stopRecording(): Promise<void> {
    if (!this.recorder) return Promise.resolve();
    this.recorder.stop();
    this.recorder = null;
    this.recording.set(false);
    return this.recorded;
  }

  async onFile(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) await this.addBlob(file, file.name.replace(/\.[^.]+$/, ''));
  }

  async addFromLibrary(event: Event) {
    const select = event.target as HTMLSelectElement;
    const asset = this.library().find(a => a.id === select.value);
    select.value = '';
    if (!asset) return;
    this.api.download(asset).subscribe({
      next: blob => void this.addBlob(blob, asset.name),
      error: async err => this.status.set(`Could not add: ${await describeError(err)}`),
    });
  }

  private async addBlob(blob: Blob, name: string) {
    try {
      const clip = await decodeClip(this.ctx, await blob.arrayBuffer());
      const track: Track = { id: ++this.nextId, name, clip, offset: 0, gainDb: 0, muted: false, solo: false };
      this.commit([...this.tracks(), track]);
      this.selectedId.set(track.id);
      this.status.set(`Added “${name}” (${duration(clip).toFixed(1)} s)`);
    } catch {
      this.status.set('The browser could not decode that audio.');
    }
  }

  removeTrack(id: number) {
    this.commit(this.tracks().filter(t => t.id !== id));
    if (this.selectedId() === id) this.selectedId.set(null);
  }

  /** Changes mixer settings (name, volume, mute, solo, start). Not recorded in undo history. */
  patch(id: number, change: Partial<Pick<Track, 'name' | 'gainDb' | 'muted' | 'solo' | 'offset'>>) {
    this.tracks.update(list => list.map(t => (t.id === id ? { ...t, ...change } : t)));
  }

  nonNegative(value: string) {
    return Math.max(0, Number(value) || 0);
  }

  // --- editing the selected track -------------------------------------------

  trim() {
    const ready = this.editTarget(true);
    if (!ready) return;
    const { track, a, b } = ready;
    const clip = slice(track.clip, a, b);
    // With several tracks the trimmed audio stays where it was; alone, it moves to the start.
    const offset = this.tracks().length > 1 ? track.offset + a : 0;
    this.replaceTrack(track.id, { clip, offset });
    this.sel.set(null);
    this.status.set(`Trimmed to ${duration(clip).toFixed(2)} s`);
  }

  cut() {
    const ready = this.editTarget(true);
    if (!ready) return;
    const { track, a, b } = ready;
    const clip = removeRange(track.clip, a, b);
    if (frames(clip) === 0) this.removeTrack(track.id);
    else this.replaceTrack(track.id, { clip });
    this.sel.set(null);
    this.status.set(`Cut ${(b - a).toFixed(2)} s`);
  }

  async applyFx() {
    const semitones = this.pitch();
    const tempo = this.speed() / 100;
    const gainDb = this.loudness();
    if (semitones === 0 && tempo === 1 && gainDb === 0) {
      this.status.set('Move a slider first: pitch, speed or loudness.');
      return;
    }
    const ready = this.editTarget(false);
    if (!ready) return;

    this.status.set('Processing…');
    await new Promise(r => setTimeout(r)); // let the status paint before the heavy work
    const { track, a, b } = ready;
    const clip = applyEffects(track.clip, a, b, { semitones, tempo, gainDb });
    this.replaceTrack(track.id, { clip });
    if (tempo !== 1) this.sel.set(null); // the selected range no longer matches the audio
    this.resetFx();
    this.status.set('Applied');
  }

  normalizeTrack() {
    const ready = this.editTarget(false);
    if (!ready) return;
    const { track, a, b } = ready;
    if (peakOf(track.clip, a, b) === 0) {
      this.status.set('That part is silent.');
      return;
    }
    this.replaceTrack(track.id, { clip: normalize(track.clip, a, b, -1) });
    this.status.set('Normalized to -1 dB');
  }

  resetFx() {
    this.pitch.set(0);
    this.speed.set(100);
    this.loudness.set(0);
  }

  clearSelection() {
    this.sel.set(null);
  }

  /**
   * The track an edit applies to, plus the time range inside that track (seconds from its start).
   * Without a selection the range is the whole track, unless `needSelection` is set.
   */
  private editTarget(needSelection: boolean): { track: Track; a: number; b: number } | null {
    const tracks = this.tracks();
    const track = tracks.find(t => t.id === this.selectedId()) ?? (tracks.length === 1 ? tracks[0] : undefined);
    if (!track) {
      this.status.set('Click a track first.');
      return null;
    }
    const s = this.sel();
    if (needSelection && !s) {
      this.status.set('Drag on the waveform to select a region first.');
      return null;
    }
    const length = duration(track.clip);
    const a = s ? Math.max(0, s.a - track.offset) : 0;
    const b = s ? Math.min(length, s.b - track.offset) : length;
    if (b - a < 0.001) {
      this.status.set('The selection does not overlap this track.');
      return null;
    }
    return { track, a, b };
  }

  private replaceTrack(id: number, change: Partial<Track>) {
    this.commit(this.tracks().map(t => (t.id === id ? { ...t, ...change } : t)));
  }

  // --- undo / redo -----------------------------------------------------------

  private commit(next: Track[]) {
    this.history.push(this.tracks());
    if (this.history.length > 50) this.history.shift();
    this.future = [];
    this.tracks.set(next);
    this.syncHistory();
  }

  undo() {
    const previous = this.history.pop();
    if (!previous) return;
    this.future.push(this.tracks());
    this.tracks.set(previous);
    this.syncHistory();
  }

  redo() {
    const next = this.future.pop();
    if (!next) return;
    this.history.push(this.tracks());
    this.tracks.set(next);
    this.syncHistory();
  }

  private syncHistory() {
    this.canUndo.set(this.history.length > 0);
    this.canRedo.set(this.future.length > 0);
  }

  // --- timeline pointer: drag to select, click to move the playhead ----------

  tlDown(e: PointerEvent) {
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const rect = el.getBoundingClientRect();

    const lane = Math.floor((e.clientY - rect.top) / LANE_HEIGHT);
    const track = this.tracks()[lane];
    if (track) this.selectedId.set(track.id);

    this.dragFrom = this.timeAt(e);
    this.dragMoved = false;
  }

  tlMove(e: PointerEvent) {
    if (this.dragFrom === null) return;
    const el = e.currentTarget as HTMLElement;
    const t = this.timeAt(e);
    const pxPerSecond = el.getBoundingClientRect().width / this.timeline();
    if (Math.abs(t - this.dragFrom) * pxPerSecond > 3) this.dragMoved = true;
    if (this.dragMoved) this.sel.set({ a: Math.min(this.dragFrom, t), b: Math.max(this.dragFrom, t) });
  }

  tlUp(e: PointerEvent) {
    if (this.dragFrom === null) return;
    if (!this.dragMoved) {
      this.sel.set(null);
      this.playhead.set(this.timeAt(e));
      if (this.playing()) void this.play();
    }
    this.dragFrom = null;
  }

  private timeAt(e: PointerEvent): number {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    return (x / rect.width) * this.timeline();
  }

  // --- playback --------------------------------------------------------------

  async togglePlay() {
    if (this.playing()) this.stop();
    else await this.play();
  }

  stopAndRewind() {
    this.stop();
    this.playhead.set(this.sel()?.a ?? 0);
  }

  async play() {
    const tracks = audibleTracks(this.tracks());
    if (tracks.length === 0) {
      this.status.set('Nothing to play: add a track or unmute one.');
      return;
    }
    this.stop();
    const ctx = this.ctx;
    await ctx.resume();

    const s = this.sel();
    const end = this.timeline();
    const from = s ? s.a : this.playhead() >= end - 0.01 ? 0 : this.playhead();
    const to = s ? s.b : end;
    const startAt = ctx.currentTime + 0.05;

    for (const t of tracks) {
      const node = ctx.createBufferSource();
      node.buffer = this.bufferFor(t.clip);
      const gain = ctx.createGain();
      gain.gain.value = dbToGain(t.gainDb);
      node.connect(gain).connect(ctx.destination);

      const wait = t.offset - from; // seconds from "now" until this track begins
      if (wait >= 0) node.start(startAt + wait);
      else if (-wait < duration(t.clip)) node.start(startAt, -wait);
      else continue; // this track has already ended before `from`
      node.stop(startAt + (to - from));
      this.sources.push(node);
    }

    this.playFrom = from;
    this.playTo = to;
    this.playStartedAt = startAt;
    this.playing.set(true);
    this.raf = requestAnimationFrame(this.tick);
  }

  stop() {
    cancelAnimationFrame(this.raf);
    for (const s of this.sources) {
      try { s.stop(); } catch { /* already stopped */ }
    }
    this.sources = [];
    this.playing.set(false);
  }

  private tick = () => {
    if (!this.playing()) return;
    const t = this.playFrom + (this.ctx.currentTime - this.playStartedAt);
    if (t >= this.playTo) {
      this.stop();
      this.playhead.set(this.playTo);
      return;
    }
    this.playhead.set(Math.max(this.playFrom, t));
    this.raf = requestAnimationFrame(this.tick);
  };

  private bufferFor(clip: Clip): AudioBuffer {
    let buffer = this.buffers.get(clip);
    if (!buffer) {
      buffer = this.ctx.createBuffer(clip.channels.length, frames(clip), clip.sampleRate);
      clip.channels.forEach((ch, i) => buffer!.getChannelData(i).set(ch));
      this.buffers.set(clip, buffer);
    }
    return buffer;
  }

  // --- drawing ---------------------------------------------------------------

  private drawWave(canvas: HTMLCanvasElement, track: Track, timelineSeconds: number) {
    const c = canvas.getContext('2d')!;
    const { width, height } = canvas;
    c.clearRect(0, 0, width, height);

    const secondsPerPixel = timelineSeconds / width;
    const x0 = Math.floor(track.offset / secondsPerPixel);
    const columns = Math.max(1, Math.min(width - x0, Math.ceil(duration(track.clip) / secondsPerPixel)));
    const peaks = waveformPeaks(track.clip, columns, secondsPerPixel);

    c.fillStyle = track.muted ? '#7a8190' : '#3b6cf6';
    for (let x = 0; x < columns; x++) {
      const h = Math.max(1, peaks[x] * height * 0.9);
      c.fillRect(x0 + x, (height - h) / 2, 1, h);
    }
  }

  fmt(seconds: number): string {
    const m = Math.floor(seconds / 60);
    const s = seconds - m * 60;
    return `${m}:${s.toFixed(2).padStart(5, '0')}`;
  }

  // --- keyboard --------------------------------------------------------------

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    if (isTyping(e.target)) return;
    const k = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (k === 'z') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); }
      else if (k === 'y') { e.preventDefault(); this.redo(); }
      return;
    }
    if (k === ' ') { e.preventDefault(); void this.togglePlay(); }
    else if (k === 'delete' || k === 'backspace') { e.preventDefault(); this.cut(); }
    else if (k === 't') this.trim();
    else if (k === 'escape') this.clearSelection();
  }

  // --- load / save -----------------------------------------------------------

  private refreshLibrary() {
    this.api.list('audio').subscribe(list => this.library.set(list));
  }

  openAsset(asset: Asset) {
    this.api.download(asset).subscribe({
      next: async blob => {
        this.stop();
        const clip = await decodeClip(this.ctx, await blob.arrayBuffer());
        const track: Track = {
          id: ++this.nextId, name: asset.name, clip, offset: 0, gainDb: 0, muted: false, solo: false,
        };
        this.history = [];
        this.future = [];
        this.tracks.set([track]);
        this.selectedId.set(track.id);
        this.sel.set(null);
        this.playhead.set(0);
        this.syncHistory();
        this.current.set(asset);
        this.markSaved();
        this.status.set(`Opened “${asset.name}”`);
      },
      error: async err => this.status.set(`Open failed: ${await describeError(err)}`),
    });
  }

  // --- export ----------------------------------------------------------------

  /** WAV is written in the browser. The others are encoded by the server from that WAV. */
  readonly exportFormats: ExportFormat[] = [
    { id: 'wav', label: 'WAV' },
    { id: 'ogg', label: 'Ogg Vorbis', server: true },
    { id: 'opus', label: 'Opus', server: true },
    { id: 'flac', label: 'FLAC', server: true },
    { id: 'mp3', label: 'MP3', server: true },
  ];
  serverFormats = signal<string[] | null>(null);

  async exportAs(format: string) {
    const tracks = this.tracks();
    if (audibleTracks(tracks).length === 0) {
      this.status.set('Nothing to export yet: add a track (and make sure it is not muted).');
      return;
    }
    const base = safeFileName(this.current()?.name || 'audio');
    try {
      this.status.set(`Exporting ${format.toUpperCase()}…`);
      const wav = encodeWav(mixdown(tracks, tracks[0].clip.sampleRate));
      const blob = format === 'wav' ? wav : await firstValueFrom(this.api.convert('audio', wav, 'mix.wav', format));
      downloadBlob(blob, `${base}.${format}`);
      this.status.set(`Exported ${base}.${format}`);
    } catch (err) {
      this.status.set(`Export failed: ${await describeError(err)}`);
    }
  }

  async save(saveAs = false): Promise<boolean> {
    await this.stopRecording();
    if (audibleTracks(this.tracks()).length === 0) {
      this.status.set('Nothing to save yet: add a track (and make sure it is not muted).');
      return false;
    }
    const target = await saveTarget(this.current(), saveAs);
    if (!target) return false;
    try {
      const tracks = this.tracks();
      const blob = encodeWav(mixdown(tracks, tracks[0].clip.sampleRate));
      const asset = await firstValueFrom(this.api.save({ ...target, kind: 'audio', blob, filename: 'asset.wav' }));
      this.current.set(asset);
      this.markSaved(tracks);
      this.refreshLibrary();
      const n = audibleTracks(tracks).length;
      this.status.set(`Saved “${asset.name}” (${n > 1 ? `mix of ${n} tracks, ` : ''}WAV)`);
      return true;
    } catch (err) {
      this.status.set(`Save failed: ${await describeError(err)}`);
      return false;
    }
  }

  // --- unsaved changes -------------------------------------------------------

  /** The track list as last saved or opened. Edits always make a new list, and undo brings the old one back. */
  private savedTracks: Track[] | null = null;
  private detached = false;

  private markSaved(tracks = this.tracks()) {
    this.savedTracks = tracks;
    this.detached = false;
  }

  hasUnsavedChanges(): boolean {
    if (this.recording()) return true;
    return this.tracks().length > 0 && (this.detached || this.tracks() !== this.savedTracks);
  }

  newDoc() {
    this.stop();
    this.current.set(null);
    this.history = [];
    this.future = [];
    this.tracks.set([]);
    this.selectedId.set(null);
    this.sel.set(null);
    this.playhead.set(0);
    this.syncHistory();
    this.status.set('New project');
  }

  onDeleted(id: string) {
    if (this.current()?.id === id) {
      this.current.set(null);
      this.detached = true; // the only saved copy is gone
    }
    this.refreshLibrary();
    this.status.set('Deleted');
  }
}
