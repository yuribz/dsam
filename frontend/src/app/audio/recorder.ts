/** One recording in progress: the recorder, its microphone stream, and the data it has produced so far. */
interface Take {
  recorder: MediaRecorder;
  stream: MediaStream;
  chunks: Blob[];
}

/**
 * Records the microphone into one WebM blob. The microphone is released whenever a recording ends,
 * whether it is kept (stop) or thrown away (discard).
 */
export class Recorder {
  private take: Take | null = null;

  get active(): boolean {
    return this.take !== null;
  }

  /** Asks for the microphone and starts. Rejects if permission is denied or there is no microphone. */
  async start(): Promise<void> {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
    const recorder = new MediaRecorder(stream, { mimeType });
    const chunks: Blob[] = [];
    recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    recorder.start();
    this.take = { recorder, stream, chunks };
  }

  /** Stops and resolves with the recorded audio. Rejects if nothing is being recorded. */
  stop(): Promise<Blob> {
    const take = this.end();
    if (!take) return Promise.reject(new Error('Not recording'));
    return new Promise(resolve => {
      take.recorder.onstop = () => {
        releaseMicrophone(take.stream);
        resolve(new Blob(take.chunks, { type: 'audio/webm' }));
      };
      take.recorder.stop();
    });
  }

  /** Stops and throws the recording away. Used when the editor is closed mid-recording. */
  discard() {
    const take = this.end();
    if (!take) return;
    take.recorder.onstop = () => releaseMicrophone(take.stream);
    take.recorder.stop();
  }

  /** Forgets the current take, so `active` is false straight away. */
  private end(): Take | null {
    const take = this.take;
    this.take = null;
    return take;
  }
}

function releaseMicrophone(stream: MediaStream) {
  stream.getTracks().forEach(track => track.stop());
}
