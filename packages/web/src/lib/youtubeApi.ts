/** YouTube's IFrame Player API, loaded once and shared by every player. */
export type YTPlayer = {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(s: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  mute(): void;
  unMute(): void;
  isMuted(): boolean;
  destroy(): void;
};
declare global {
  interface Window {
    YT?: { Player: new (el: HTMLElement, opts: unknown) => YTPlayer };
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApi: Promise<void> | null = null;
export function loadYouTubeApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  ytApi ??= new Promise<void>((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.onerror = () => {
      ytApi = null;
      reject(new Error("unreachable"));
    };
    document.head.appendChild(s);
  });
  return ytApi;
}

/** What YouTube's error codes mean, in words a viewer can use. */
export const youtubeErrorText = (code: number): string =>
  code === 100
    ? "This video was removed or made private."
    : [101, 150, 153].includes(code)
      ? "The owner doesn’t allow this video to play here."
      : "This video can’t be played right now.";
