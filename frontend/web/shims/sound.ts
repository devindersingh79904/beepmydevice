/**
 * `react-native-sound` on the web, backed by `Audio`. Subject to autoplay
 * rules, and cannot raise device volume or play through a muted phone.
 */

import {getLogger} from '../../src/utils/logger';

const logger = getLogger('sound.web');

type LoadCallback = (error: Error | null) => void;
type PlayCallback = (success: boolean) => void;

class Sound {
  /** Kept so call sites compile unchanged. */
  static readonly MAIN_BUNDLE = '';
  static readonly DOCUMENT = '';
  static readonly LIBRARY = '';
  static readonly CACHES = '';

  static setCategory(): void {
    // Intentionally empty.
  }

  private readonly audio: HTMLAudioElement;

  constructor(source: string, _basePath: string, onLoad?: LoadCallback) {
    this.audio = new Audio(`/sounds/${source}`);
    this.audio.preload = 'auto';

    this.audio.addEventListener('canplaythrough', () => onLoad?.(null), {once: true});
    this.audio.addEventListener(
      'error',
      () => onLoad?.(new Error(`Could not load /sounds/${source}`)),
      {once: true},
    );
  }

  play(onEnd?: PlayCallback): void {
    void this.audio
      .play()
      .then(() => onEnd?.(true))
      .catch((error: unknown) => {
        // Usually the autoplay policy.
        logger.warn('The browser refused to play the alert tone', {
          reason: String(error),
        });
        onEnd?.(false);
      });
  }

  stop(onStop?: () => void): void {
    this.audio.pause();
    this.audio.currentTime = 0;
    onStop?.();
  }

  release(): void {
    this.audio.pause();
    this.audio.src = '';
  }

  setVolume(value: number): this {
    // Page volume only; a browser cannot change the device's.
    this.audio.volume = Math.max(0, Math.min(1, value));
    return this;
  }

  setNumberOfLoops(loops: number): this {
    this.audio.loop = loops !== 0;
    return this;
  }
}

export default Sound;
