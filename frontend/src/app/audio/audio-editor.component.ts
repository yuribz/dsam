import {
  Component, ElementRef, HostListener, OnDestroy, OnInit, computed, effect, inject, signal, viewChildren,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../core/auth.service';
import { Asset, AssetService } from '../core/asset.service';
import { EditorDocument } from '../core/editor-document';
import { describeError } from '../core/errors';
import { UndoHistory } from '../core/history';
import { measure } from '../core/memory';
import { Shortcut, isTyping } from '../core/keyboard';
import { MenuState } from '../core/menu-state';
import { UnsavedWork } from '../core/unsaved';
import { EditorFrameComponent } from '../shared/editor-frame.component';
import { FileMenuComponent } from '../shared/file-menu.component';
import { IconComponent } from '../shared/icon.component';
import { MenuComponent } from '../shared/menu.component';
import { ShortcutHelpComponent } from '../shared/shortcut-help.component';
import {
  Track, applyEffects, audibleTracks, decodeClip, duration, encodeWav, frames, mixdown, normalize,
  peakOf, removeRange, slice, timelineLength, waveformPeaks,
} from './audio-engine';
import { Player } from './playback';
import { Recorder } from './recorder';

/** Height of one lane in pixels. Must match the grid-auto-rows of .lanes in styles.css. */
const LANE_HEIGHT = 96;

@Component({
  selector: 'app-audio-editor',
  imports: [EditorFrameComponent, FileMenuComponent, MenuComponent, IconComponent, ShortcutHelpComponent],
  templateUrl: './audio-editor.component.html',
  styleUrl: './audio-editor.component.css',
})
export class AudioEditorComponent implements OnInit, OnDestroy, UnsavedWork {
  private api = inject(AssetService);
  readonly auth = inject(AuthService);
  private waves = viewChildren<ElementRef<HTMLCanvasElement>>('wave');

  readonly laneHeight = LANE_HEIGHT;
  readonly menus = new MenuState();
  readonly shortcuts: Shortcut[] = [
    { keys: 'Space', action: 'Play / pause' },
    { keys: 'R', action: 'Record / stop recording' },
    { keys: 'T', action: 'Trim to selection' },
    { keys: 'Delete', action: 'Cut selection (closes the gap)' },
    { keys: 'Esc', action: 'Deselect and close menus' },
    { keys: 'Ctrl+Z / Ctrl+Shift+Z', action: 'Undo / redo' },
    { keys: '?', action: 'Show or hide this help' },
  ];

  library = signal<Asset[]>([]);
  tracks = signal<Track[]>([]);
  selectedId = signal<number | null>(null);
  /** Selected time range on the timeline, in seconds. */
  selection = signal<{ start: number; end: number } | null>(null);
  playhead = signal(0);
  playing = signal(false);
  recording = signal(false);
  showHelp = signal(false);

  pitch = signal(0);
  speed = signal(100);
  loudness = signal(0);

  readonly history = new UndoHistory<Track[]>(50);

  timeline = computed(() => Math.max(1, timelineLength(this.tracks())));
  selectionLabel = computed(() => {
    const s = this.selection();
    return s
      ? `Selection ${this.formatTime(s.start)} – ${this.formatTime(s.end)} (${(s.end - s.start).toFixed(2)} s)`
      : 'No selection: edits apply to the whole track';
  });

  private nextId = 0;
  private recordCount = 0;
  private recordingDone = Promise.resolve();
  private dragStart: number | null = null;
  private dragMoved = false;

  private player = new Player();
  private recorder = new Recorder();

  constructor() {
    effect(() => this.refreshLibrary()); // re-runs on sign-in and sign-out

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
    this.doc.markSaved();
  }

  ngOnDestroy() {
    // Leaving mid-recording throws the take away; only the microphone needs releasing.
    this.recorder.discard();
    this.stop();
    this.player.close();
  }

  // --- adding tracks ---------------------------------------------------------

  toggleRecording() {
    return this.recorder.active ? this.stopRecording() : this.startRecording();
  }

  async startRecording() {
    try {
      await this.recorder.start();
      this.recording.set(true);
      this.doc.status.set('Recording…');
    } catch {
      this.doc.status.set('Microphone access was denied or is unavailable.');
    }
  }

  /** Resolves once the recording has become a track. */
  stopRecording(): Promise<void> {
    if (!this.recorder.active) return this.recordingDone;
    this.recording.set(false);
    this.recordingDone = this.recorder.stop().then(blob => this.addBlob(blob, `Recording ${++this.recordCount}`));
    return this.recordingDone;
  }

  async onFile(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) await this.addBlob(file, file.name.replace(/\.[^.]+$/, ''));
  }

  addFromLibrary(asset: Asset) {
    this.api.download(asset).subscribe({
      next: blob => void this.addBlob(blob, asset.name),
      error: async err => this.doc.status.set(`Could not add: ${await describeError(err)}`),
    });
  }

  private async addBlob(blob: Blob, name: string) {
    try {
      const clip = await decodeClip(this.player.context, await blob.arrayBuffer());
      const track: Track = { id: ++this.nextId, name, clip, offset: 0, gainDb: 0, muted: false, solo: false };
      this.commit([...this.tracks(), track]);
      this.selectedId.set(track.id);
      this.doc.status.set(`Added “${name}” (${duration(clip).toFixed(1)} s)`);
    } catch {
      this.doc.status.set('The browser could not decode that audio.');
    }
  }

  removeTrack(id: number) {
    this.commit(this.tracks().filter(t => t.id !== id));
    if (this.selectedId() === id) this.selectedId.set(null);
  }

  removeSelected() {
    const id = this.selectedId();
    if (id !== null) this.removeTrack(id);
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
    this.selection.set(null);
    this.doc.status.set(`Trimmed to ${duration(clip).toFixed(2)} s`);
  }

  cut() {
    const ready = this.editTarget(true);
    if (!ready) return;
    const { track, a, b } = ready;
    const clip = removeRange(track.clip, a, b);
    if (frames(clip) === 0) this.removeTrack(track.id);
    else this.replaceTrack(track.id, { clip });
    this.selection.set(null);
    this.doc.status.set(`Cut ${(b - a).toFixed(2)} s`);
  }

  async applyEffectsToTrack() {
    const semitones = this.pitch();
    const tempo = this.speed() / 100;
    const gainDb = this.loudness();
    if (semitones === 0 && tempo === 1 && gainDb === 0) {
      this.doc.status.set('Move a slider first: pitch, speed or loudness.');
      return;
    }
    const ready = this.editTarget(false);
    if (!ready) return;

    this.doc.status.set('Processing…');
    await new Promise(r => setTimeout(r)); // let the status paint before the heavy work
    const { track, a, b } = ready;
    const clip = applyEffects(track.clip, a, b, { semitones, tempo, gainDb });
    this.replaceTrack(track.id, { clip });
    if (tempo !== 1) this.selection.set(null); // the selected range no longer matches the audio
    this.resetEffects();
    this.doc.status.set('Applied');
  }

  normalizeTrack() {
    const ready = this.editTarget(false);
    if (!ready) return;
    const { track, a, b } = ready;
    if (peakOf(track.clip, a, b) === 0) {
      this.doc.status.set('That part is silent.');
      return;
    }
    this.replaceTrack(track.id, { clip: normalize(track.clip, a, b, -1) });
    this.doc.status.set('Normalized to -1 dB');
  }

  resetEffects() {
    this.pitch.set(0);
    this.speed.set(100);
    this.loudness.set(0);
  }

  deselect() {
    this.selection.set(null);
  }

  /**
   * The track an edit applies to, plus the time range inside that track (seconds from its start).
   * Without a selection the range is the whole track, unless `needSelection` is set.
   */
  private editTarget(needSelection: boolean): { track: Track; a: number; b: number } | null {
    const tracks = this.tracks();
    const track = tracks.find(t => t.id === this.selectedId()) ?? (tracks.length === 1 ? tracks[0] : undefined);
    if (!track) {
      this.doc.status.set('Click a track first.');
      return null;
    }
    const s = this.selection();
    if (needSelection && !s) {
      this.doc.status.set('Drag on the waveform to select a region first.');
      return null;
    }
    const length = duration(track.clip);
    const a = s ? Math.max(0, s.start - track.offset) : 0;
    const b = s ? Math.min(length, s.end - track.offset) : length;
    if (b - a < 0.001) {
      this.doc.status.set('The selection does not overlap this track.');
      return null;
    }
    return { track, a, b };
  }

  private replaceTrack(id: number, change: Partial<Track>) {
    this.commit(this.tracks().map(t => (t.id === id ? { ...t, ...change } : t)));
  }

  // --- undo / redo -----------------------------------------------------------

  private commit(next: Track[]) {
    this.history.record(this.tracks());
    this.tracks.set(next);
  }

  undo() {
    const previous = this.history.undo(this.tracks());
    if (previous) this.tracks.set(previous);
  }

  redo() {
    const next = this.history.redo(this.tracks());
    if (next) this.tracks.set(next);
  }

  // --- timeline pointer: drag to select, click to move the playhead ----------

  timelineDown(e: PointerEvent) {
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const rect = el.getBoundingClientRect();

    const lane = Math.floor((e.clientY - rect.top) / LANE_HEIGHT);
    const track = this.tracks()[lane];
    if (track) this.selectedId.set(track.id);

    this.dragStart = this.timeAt(e);
    this.dragMoved = false;
  }

  timelineMove(e: PointerEvent) {
    if (this.dragStart === null) return;
    const el = e.currentTarget as HTMLElement;
    const t = this.timeAt(e);
    const pxPerSecond = el.getBoundingClientRect().width / this.timeline();
    if (Math.abs(t - this.dragStart) * pxPerSecond > 3) this.dragMoved = true;
    if (this.dragMoved) {
      this.selection.set({ start: Math.min(this.dragStart, t), end: Math.max(this.dragStart, t) });
    }
  }

  timelineUp(e: PointerEvent) {
    if (this.dragStart === null) return;
    if (!this.dragMoved) {
      this.selection.set(null);
      this.playhead.set(this.timeAt(e));
      if (this.playing()) void this.play();
    }
    this.dragStart = null;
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
    this.playhead.set(this.selection()?.start ?? 0);
  }

  async play() {
    const tracks = audibleTracks(this.tracks());
    if (tracks.length === 0) {
      this.doc.status.set('Nothing to play: add a track or unmute one.');
      return;
    }
    const s = this.selection();
    const end = this.timeline();
    const from = s ? s.start : this.playhead() >= end - 0.01 ? 0 : this.playhead();
    const to = s ? s.end : end;
    await this.player.play(
      tracks,
      from,
      to,
      time => this.playhead.set(time),
      time => this.finishPlayback(time),
    );
    this.playing.set(true);
  }

  stop() {
    this.player.stop();
    this.playing.set(false);
  }

  private finishPlayback(time: number) {
    this.playing.set(false);
    this.playhead.set(time);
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

  formatTime(seconds: number): string {
    const m = Math.floor(seconds / 60);
    const s = seconds - m * 60;
    return `${m}:${s.toFixed(2).padStart(5, '0')}`;
  }

  // --- keyboard --------------------------------------------------------------

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    if (isTyping(e.target)) return;
    const key = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (key === 'z') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); }
      else if (key === 'y') { e.preventDefault(); this.redo(); }
      return;
    }
    switch (key) {
      case ' ': e.preventDefault(); void this.togglePlay(); break;
      case 'r': void this.toggleRecording(); break;
      case 't': this.trim(); break;
      case 'delete':
      case 'backspace': e.preventDefault(); this.cut(); break;
      case 'escape': this.menus.close(); this.deselect(); break;
      case '?': this.showHelp.set(!this.showHelp()); break;
    }
  }

  // --- load / save -----------------------------------------------------------

  private refreshLibrary() {
    if (this.auth.state() === 'expired') return this.library.set([]);
    this.api.list('audio').subscribe(list => this.library.set(list));
  }

  // --- file: open, save, export ----------------------------------------------

  /**
   * The project's file life cycle. Its snapshot is the track list: edits always make a new list,
   * and undo brings the old one back, so comparing lists by identity is enough.
   */
  readonly doc = new EditorDocument<Track[]>({
    kind: 'audio',
    convertKind: 'audio',
    // WAV is written in the browser. The others are encoded by the server from that WAV.
    exportFormats: [
      { id: 'wav', label: 'WAV' },
      { id: 'ogg', label: 'Ogg Vorbis', server: true },
      { id: 'opus', label: 'Opus', server: true },
      { id: 'flac', label: 'FLAC', server: true },
      { id: 'mp3', label: 'MP3', server: true },
    ],
    untitledName: 'audio',
    newLabel: 'New project',
    saveFileName: 'asset.wav',
    load: (blob, asset) => this.openAsSingleTrack(blob, asset),
    encode: async () => this.mixToWav(),
    exportFile: async format => format === 'wav'
      ? this.mixToWav()
      : firstValueFrom(this.api.convert('audio', this.mixToWav(), 'mix.wav', format)),
    clear: () => this.clearProject(),
    snapshot: () => this.tracks(),
    isUnchanged: (saved, now) => now.length === 0 || now === saved,
    isEmpty: () => this.tracks().length === 0,
    memoryUsage: () => measure(
      this.tracks().flatMap(t => t.clip.channels),
      this.history.entries().flatMap(tracks => tracks.flatMap(t => t.clip.channels)),
      samples => samples.byteLength,
    ),
    finishPendingWork: () => this.stopRecording(),
    hasPendingWork: () => this.recording(),
    whyNotSave: () => this.whyNothingToMix('save'),
    whyNotExport: () => this.whyNothingToMix('export'),
    onSaved: asset => {
      this.refreshLibrary();
      const n = audibleTracks(this.tracks()).length;
      this.doc.status.set(`Saved “${asset.name}” (${n > 1 ? `mix of ${n} tracks, ` : ''}WAV)`);
    },
    onDeleted: () => this.refreshLibrary(),
  });

  hasUnsavedChanges() {
    return this.doc.hasUnsavedChanges();
  }

  save() {
    return this.doc.save();
  }

  private whyNothingToMix(action: 'save' | 'export'): string | null {
    return audibleTracks(this.tracks()).length === 0
      ? `Nothing to ${action} yet: add a track (and make sure it is not muted).`
      : null;
  }

  /** All audible tracks mixed into one 16-bit stereo WAV. */
  private mixToWav(): Blob {
    const tracks = this.tracks();
    return encodeWav(mixdown(tracks, tracks[0].clip.sampleRate));
  }

  private async openAsSingleTrack(blob: Blob, asset: Asset) {
    this.stop();
    const clip = await decodeClip(this.player.context, await blob.arrayBuffer());
    const track: Track = {
      id: ++this.nextId, name: asset.name, clip, offset: 0, gainDb: 0, muted: false, solo: false,
    };
    this.history.clear();
    this.tracks.set([track]);
    this.selectedId.set(track.id);
    this.selection.set(null);
    this.playhead.set(0);
  }

  private clearProject() {
    this.stop();
    this.history.clear();
    this.tracks.set([]);
    this.selectedId.set(null);
    this.selection.set(null);
    this.playhead.set(0);
  }
}
