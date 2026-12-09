// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  unifiedPlayTrack,
  unifiedPause,
  unifiedResume,
  unifiedSeekTo,
  unifiedSetRepeatMode,
  unifiedSetShuffleMode,
  unifiedSetSpeed,
  unifiedStop,
  getGlobalAudio,
  resolveAudioSource,
  applyGainPercent,
  boosterDbForPercent,
  boosterMbForPercent,
  bindMusicStore,
  noteUserSeek,
  applyNativeStateToStore,
  startSmoothTime,
  stopSmoothTime,
} from "../audioEngine";
import { useMusicPlayerStore } from "../../useMusicPlayerStore";
import * as api from "../../../utils/tauri";
import * as platform from "../../../utils/platform";
import type { AudioTrackInfo } from "../../../types";

vi.mock("../../../utils/tauri", () => ({
  androidPlayerPlay: vi.fn(async () => "OK"),
  androidPlayerPause: vi.fn(async () => "OK"),
  androidPlayerResume: vi.fn(async () => "OK"),
  androidPlayerSeekTo: vi.fn(async () => "OK"),
  androidPlayerNext: vi.fn(async () => "OK"),
  androidPlayerPrevious: vi.fn(async () => "OK"),
  androidPlayerSetRepeatMode: vi.fn(async () => "OK"),
  androidPlayerSetShuffleMode: vi.fn(async () => "OK"),
  androidPlayerSetSpeed: vi.fn(async () => "OK"),
  androidPlayerSetVolume: vi.fn(async () => "OK"),
  androidPlayerSetBoosterGain: vi.fn(async () => "OK"),
  androidPlayerSetBoosterGainMb: vi.fn(async () => "OK"),
  androidPlayerStop: vi.fn(async () => "OK"),
  androidPlayerGetState: vi.fn(async () => ({
    isPlaying: true,
    currentTimeMs: 15000,
    durationMs: 180000,
  })),
  resolveMediaPaths: vi.fn(async (paths: string[]) =>
    paths.map((p) => ({ input: p, resolved: "/cache/staged.mp3", error: null }))
  ),
}));

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: vi.fn((path: string) => `asset://localhost/${path}`),
}));

const mockTrack: AudioTrackInfo = {
  id: "test_1",
  uri: "content://media/external/audio/media/1234",
  path: "/storage/emulated/0/Music/test.mp3",
  name: "test.mp3",
  title: "Test Song",
  artist: "Test Artist",
  album: "Test Album",
  durationSecs: 180,
  sizeBytes: 5000000,
  createdTimestampMs: 1000,
  modifiedTimestampMs: 1000,
  format: "mp3",
  mimeType: "audio/mpeg",
  coverUrl: null,
};

describe("Unified Audio Engine (Cross-Platform & Media3)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Android Native Media3 Execution", () => {
    beforeEach(() => {
      vi.spyOn(platform, "isAndroid").mockReturnValue(true);
    });

    it("dispatches androidPlayerPlay when on Android", async () => {
      await unifiedPlayTrack(mockTrack, [mockTrack], 0);

      expect(api.androidPlayerPlay).toHaveBeenCalledTimes(1);
      expect(api.androidPlayerPlay).toHaveBeenCalledWith(
        JSON.stringify(mockTrack),
        JSON.stringify([mockTrack]),
        0,
      );
    });

    it("dispatches androidPlayerPause on pause", async () => {
      await unifiedPause();
      expect(api.androidPlayerPause).toHaveBeenCalledTimes(1);
    });

    it("dispatches androidPlayerResume on resume", async () => {
      await unifiedResume();
      expect(api.androidPlayerResume).toHaveBeenCalledTimes(1);
    });

    it("dispatches androidPlayerSeekTo in milliseconds", async () => {
      await unifiedSeekTo(45.5);
      expect(api.androidPlayerSeekTo).toHaveBeenCalledWith(45500);
    });

    it("dispatches repeat mode, shuffle mode, speed, and stop", async () => {
      await unifiedSetRepeatMode("all");
      expect(api.androidPlayerSetRepeatMode).toHaveBeenCalledWith("all");

      await unifiedSetShuffleMode(true);
      expect(api.androidPlayerSetShuffleMode).toHaveBeenCalledWith(true);

      await unifiedSetSpeed(1.25);
      expect(api.androidPlayerSetSpeed).toHaveBeenCalledWith(1.25);

      await unifiedStop();
      expect(api.androidPlayerStop).toHaveBeenCalledTimes(1);
    });
  });

  describe("Android Sound Booster routing", () => {
    beforeEach(() => {
      vi.spyOn(platform, "isAndroid").mockReturnValue(true);
    });

    it("maps boost percent to LoudnessEnhancer mB and nominal dB", () => {
      expect(boosterMbForPercent(0)).toBe(0);
      expect(boosterMbForPercent(50)).toBe(0);
      expect(boosterMbForPercent(100)).toBe(0);
      expect(boosterMbForPercent(200)).toBe(2667);
      expect(boosterMbForPercent(400)).toBe(8000);
      expect(boosterMbForPercent(999)).toBe(8000);

      expect(boosterDbForPercent(0)).toBe(0);
      expect(boosterDbForPercent(50)).toBe(0);
      expect(boosterDbForPercent(100)).toBe(0);
      expect(boosterDbForPercent(200)).toBeCloseTo(26.67, 1);
      expect(boosterDbForPercent(400)).toBe(80);
      expect(boosterDbForPercent(999)).toBe(80);
    });

    it("routes <=100% to volume and disables the enhancer", async () => {
      applyGainPercent(80);
      await Promise.resolve();

      expect(api.androidPlayerSetVolume).toHaveBeenCalledWith(0.8);
      expect(api.androidPlayerSetBoosterGainMb).toHaveBeenCalledWith(0);
    });

    it("routes >100% to full volume plus an aggressive enhancer mB call (US1)", async () => {
      applyGainPercent(200);
      await Promise.resolve();

      expect(api.androidPlayerSetVolume).toHaveBeenCalledWith(1);
      expect(api.androidPlayerSetBoosterGainMb).toHaveBeenCalledWith(2667);
      expect(api.androidPlayerSetBoosterGainMb).toHaveBeenCalledTimes(1);
    });
  });

  describe("008-real-volume-boost-400: aggressive 8000 mB gain (US1)", () => {
    beforeEach(() => {
      vi.spyOn(platform, "isAndroid").mockReturnValue(true);
    });

    it("T003 gain mapping is monotonic with contract anchors", () => {
      // Anchors from contracts/booster-loudness-mapping.contract.md.
      expect(boosterMbForPercent(100)).toBe(0);
      expect(boosterMbForPercent(150)).toBe(1333);
      expect(boosterMbForPercent(200)).toBe(2667);
      expect(boosterMbForPercent(250)).toBe(4000);
      expect(boosterMbForPercent(300)).toBe(5333);
      expect(boosterMbForPercent(350)).toBe(6667);
      expect(boosterMbForPercent(400)).toBe(8000);

      const steps = [100, 125, 150, 175, 200, 250, 300, 350, 400];
      const mbs = steps.map(boosterMbForPercent);
      for (let i = 1; i < mbs.length; i++) {
        expect(mbs[i]).toBeGreaterThan(mbs[i - 1]);
      }
    });

    it("T004 issues exactly one gain IPC per boost change above 100%", async () => {
      applyGainPercent(200);
      await Promise.resolve();
      await Promise.resolve();

      const totalGainCalls =
        vi.mocked(api.androidPlayerSetBoosterGain).mock.calls.length +
        vi.mocked(api.androidPlayerSetBoosterGainMb).mock.calls.length;
      expect(totalGainCalls).toBe(1);
      expect(api.androidPlayerSetBoosterGainMb).toHaveBeenCalledWith(2667);
      expect(api.androidPlayerSetVolume).toHaveBeenCalledWith(1);
    });

    it("T004 keeps the disable pair at or below 100%", async () => {
      applyGainPercent(80);
      await Promise.resolve();
      await Promise.resolve();

      expect(api.androidPlayerSetVolume).toHaveBeenCalledWith(0.8);
      expect(api.androidPlayerSetBoosterGainMb).toHaveBeenCalledWith(0);
    });
  });

  describe("003-volume-boost-accuracy: boost preserved across seeks (US2)", () => {
    beforeEach(() => {
      vi.spyOn(platform, "isAndroid").mockReturnValue(true);
    });

    it("T010 seeks never touch enhancer gain or volume", async () => {
      applyGainPercent(300);
      await Promise.resolve();
      vi.clearAllMocks();

      noteUserSeek(42);
      await unifiedSeekTo(42);
      await Promise.resolve();

      expect(api.androidPlayerSeekTo).toHaveBeenCalledWith(42000);
      expect(api.androidPlayerSetBoosterGain).not.toHaveBeenCalled();
      expect(api.androidPlayerSetBoosterGainMb).not.toHaveBeenCalled();
      expect(api.androidPlayerSetVolume).not.toHaveBeenCalled();
    });
  });

  describe("004-boost-slider-debounce: per-tick fan-out pinned (T002)", () => {
    beforeEach(() => {
      vi.spyOn(platform, "isAndroid").mockReturnValue(true);
      bindMusicStore(useMusicPlayerStore);
    });

    it("T002 a 10-tick drag burst coalesces to at most 3 engine applies", () => {
      vi.useFakeTimers();
      try {
        const store = useMusicPlayerStore.getState();
        for (let i = 0; i < 10; i++) {
          store.setVolumeGainPercent(150 + i * 10);
        }
        // Leading apply fired synchronously; glide the rest out fully.
        vi.advanceTimersByTime(5000);

        expect(vi.mocked(api.androidPlayerSetBoosterGainMb).mock.calls.length).toBeLessThanOrEqual(3);
        const lastMb = vi.mocked(api.androidPlayerSetBoosterGainMb).mock.calls.at(-1)?.[0];
        expect(lastMb).toBe(boosterMbForPercent(240));
      } finally {
        vi.useRealTimers();
      }
    });

    it("T008 state follows every tick while the engine glides behind", () => {
      vi.useFakeTimers();
      try {
        const store = useMusicPlayerStore.getState();
        store.setVolumeGainPercent(150);
        store.setVolumeGainPercent(200);
        store.setVolumeGainPercent(250);

        // UI number is live on every movement (US2)...
        expect(useMusicPlayerStore.getState().volumeGainPercent).toBe(250);
        // ...while the engine applied only the leading value so far.
        expect(vi.mocked(api.androidPlayerSetBoosterGainMb).mock.calls.length).toBe(1);

        vi.advanceTimersByTime(5000);
        const lastMb = vi.mocked(api.androidPlayerSetBoosterGainMb).mock.calls.at(-1)?.[0];
        expect(lastMb).toBe(boosterMbForPercent(250));
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("Seek settle guard (no snap-back to stale positions)", () => {
    beforeEach(() => {
      vi.spyOn(platform, "isAndroid").mockReturnValue(true);
      // Clear any real-timer smooth interval leaked by earlier sync tests so
      // fake-timer tests below own their clock. Also reset seek-guard state
      // so each test starts outside any settle window.
      stopSmoothTime();
      noteUserSeek(0);
      bindMusicStore(useMusicPlayerStore);
      useMusicPlayerStore.setState({ currentTime: 30.31, duration: 117.2, isPlaying: true });
    });

    it("ignores a lagging native snapshot right after a user seek", () => {
      noteUserSeek(30.31);
      // Native still reports pre-seek/buffering position (0).
      applyNativeStateToStore({ isPlaying: true, currentTimeMs: 0, durationMs: 117265 });
      expect(useMusicPlayerStore.getState().currentTime).toBeCloseTo(30.31, 2);
    });

    it("adopts the native position once it catches up to the seek target", () => {
      noteUserSeek(30.31);
      applyNativeStateToStore({ isPlaying: true, currentTimeMs: 31500, durationMs: 117265 });
      // Store writes are quantized to whole seconds (seekbar renders MM:SS).
      expect(useMusicPlayerStore.getState().currentTime).toBe(31);
    });

    it("adopts lagging positions again after the settle window expires", () => {
      vi.useFakeTimers();
      try {
        noteUserSeek(30.31);
        vi.setSystemTime(Date.now() + 5000);
        applyNativeStateToStore({ isPlaying: true, currentTimeMs: 2000, durationMs: 117265 });
        expect(useMusicPlayerStore.getState().currentTime).toBeCloseTo(2, 2);
      } finally {
        vi.useRealTimers();
      }
    });

    it("advances currentTime smoothly between native polls while playing", () => {
      // A real-timer smooth interval may leak from earlier sync tests.
      stopSmoothTime();
      vi.useFakeTimers();
      try {
        bindMusicStore(useMusicPlayerStore);
        useMusicPlayerStore.setState({ currentTime: 10, duration: 100, isPlaying: true });
        applyNativeStateToStore({ isPlaying: true, currentTimeMs: 10000, durationMs: 100000 });
        startSmoothTime();
        vi.advanceTimersByTime(1000);
        const advanced = useMusicPlayerStore.getState().currentTime;
        expect(advanced).toBeGreaterThan(10.5);
        expect(advanced).toBeLessThan(11.5);
      } finally {
        stopSmoothTime();
        vi.useRealTimers();
      }
    });

    it("freezes smooth time while paused", () => {
      stopSmoothTime();
      vi.useFakeTimers();
      try {
        bindMusicStore(useMusicPlayerStore);
        useMusicPlayerStore.setState({ currentTime: 10, duration: 100, isPlaying: false });
        applyNativeStateToStore({ isPlaying: false, currentTimeMs: 10000, durationMs: 100000 });
        startSmoothTime();
        vi.advanceTimersByTime(2000);
        expect(useMusicPlayerStore.getState().currentTime).toBeCloseTo(10, 2);
      } finally {
        stopSmoothTime();
        vi.useRealTimers();
      }
    });
  });

  describe("Audio Source Resolution", () => {
    it("resolves content URIs via Android stage bridge", async () => {
      const resolved = await resolveAudioSource(mockTrack);
      expect(resolved).toContain("staged.mp3");
    });

    it("preserves web URLs without staging", async () => {
      const httpTrack: AudioTrackInfo = { ...mockTrack, uri: "https://example.com/stream.mp3" };
      const resolved = await resolveAudioSource(httpTrack);
      expect(resolved).toBe("https://example.com/stream.mp3");
    });

    describe("Linux WebKitGTK asset:// media block (WebKit bug 146351)", () => {
      const desktopTrack: AudioTrackInfo = {
        ...mockTrack,
        uri: "",
        path: "/home/user/Music/song.mp3",
      };
      const ASSET_URL = "asset://localhost//home/user/Music/song.mp3";

      beforeEach(() => {
        vi.spyOn(platform, "isAndroid").mockReturnValue(false);
      });

      it("returns a blob: URL via fetch on Linux, keeping asset:// off the element", async () => {
        vi.spyOn(platform, "isLinux").mockReturnValue(true);
        const fetchMock = vi.fn(async () => ({
          ok: true,
          blob: async () => new Blob(["audio-bytes"], { type: "audio/mpeg" }),
        }));
        vi.stubGlobal("fetch", fetchMock);
        Object.defineProperty(URL, "createObjectURL", {
          value: vi.fn(() => "blob:linux-mock"),
          configurable: true,
        });
        Object.defineProperty(URL, "revokeObjectURL", {
          value: vi.fn(),
          configurable: true,
        });
        try {
          const resolved = await resolveAudioSource(desktopTrack);
          expect(fetchMock).toHaveBeenCalledWith(ASSET_URL);
          expect(resolved).toBe("blob:linux-mock");
        } finally {
          vi.unstubAllGlobals();
        }
      });

      it("keeps the direct asset:// URL on non-Linux desktop", async () => {
        vi.spyOn(platform, "isLinux").mockReturnValue(false);
        const fetchMock = vi.fn();
        vi.stubGlobal("fetch", fetchMock);
        try {
          const resolved = await resolveAudioSource(desktopTrack);
          expect(resolved).toBe(ASSET_URL);
          expect(fetchMock).not.toHaveBeenCalled();
        } finally {
          vi.unstubAllGlobals();
        }
      });
    });
  });

  describe("macOS / WebKit AudioContext recovery & graph rebuild", () => {
    interface MockCtxRecord {
      state: string;
      gainNode: {
        gain: { value: number; setTargetAtTime: ReturnType<typeof vi.fn> };
        connect: ReturnType<typeof vi.fn>;
      };
      resume: ReturnType<typeof vi.fn>;
      suspend: ReturnType<typeof vi.fn>;
      close: ReturnType<typeof vi.fn>;
      createMediaElementSource: ReturnType<typeof vi.fn>;
      listeners: Record<string, Array<() => void>>;
      emit: (type: string) => void;
    }

    let createdContexts: MockCtxRecord[];
    let playSpy: ReturnType<typeof vi.spyOn>;
    let pauseSpy: ReturnType<typeof vi.spyOn>;
    let loadSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(async () => {
      vi.spyOn(platform, "isAndroid").mockReturnValue(false);
      vi.spyOn(platform, "isLinux").mockReturnValue(false);
      vi.spyOn(platform, "isMacOS").mockReturnValue(true);
      bindMusicStore(useMusicPlayerStore);
      useMusicPlayerStore.setState({
        currentTrack: {
          ...mockTrack,
          uri: "",
          path: "/Users/paliz/Music/song.mp3",
        },
        volumeGainPercent: 200,
        playbackRate: 1.25,
        isPlaying: true,
      });

      createdContexts = [];
      class FakeAudioContext {
        state = "running";
        currentTime = 0;
        destination = {};
        listeners: Record<string, Array<() => void>> = {};
        gainNode = {
          gain: { value: 1, setTargetAtTime: vi.fn() },
          connect: vi.fn(),
        };
        resume = vi.fn(async () => {
          this.state = "running";
        });
        suspend = vi.fn(async () => {
          this.state = "suspended";
        });
        close = vi.fn(async () => {
          this.state = "closed";
        });
        createGain = vi.fn(() => this.gainNode);
        createBiquadFilter = vi.fn(() => ({
          type: "peaking",
          frequency: { value: 0 },
          Q: { value: 1 },
          gain: { value: 0 },
          connect: vi.fn(),
        }));
        createMediaElementSource = vi.fn(() => ({ connect: vi.fn() }));
        addEventListener = vi.fn((type: string, cb: () => void) => {
          this.listeners[type] = this.listeners[type] ?? [];
          this.listeners[type].push(cb);
        });
        emit = (type: string) => {
          for (const cb of this.listeners[type] ?? []) cb();
        };
        constructor() {
          createdContexts.push(this as unknown as MockCtxRecord);
        }
      }

      vi.stubGlobal("AudioContext", FakeAudioContext);
      playSpy = vi
        .spyOn(HTMLMediaElement.prototype, "play")
        .mockImplementation(async () => {});
      pauseSpy = vi
        .spyOn(HTMLMediaElement.prototype, "pause")
        .mockImplementation(() => {});
      loadSpy = vi
        .spyOn(HTMLMediaElement.prototype, "load")
        .mockImplementation(() => {});

      await unifiedStop();
    });

    afterEach(async () => {
      await unifiedStop();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it("suspends AudioContext on pause and rebuilds fresh Audio + AudioContext on macOS resume", async () => {
      const macTrack: AudioTrackInfo = {
        ...mockTrack,
        uri: "data:audio/mpeg;base64,SUQz",
        path: "/Users/paliz/Music/song.mp3",
      };

      await unifiedPlayTrack(macTrack);
      expect(createdContexts).toHaveLength(1);
      const firstAudio = getGlobalAudio();
      const firstCtx = createdContexts[0];
      expect(firstAudio).not.toBeNull();
      expect(firstCtx.createMediaElementSource).toHaveBeenCalledTimes(1);

      // Simulate playback progressed to 42.5s before user pauses.
      if (!firstAudio) throw new Error("expected globalAudio");
      Object.defineProperty(firstAudio, "currentTime", {
        value: 42.5,
        writable: true,
        configurable: true,
      });
      Object.defineProperty(firstAudio, "paused", {
        value: true,
        configurable: true,
      });

      await unifiedPause();
      expect(pauseSpy).toHaveBeenCalled();
      expect(firstCtx.suspend).toHaveBeenCalledTimes(1);

      playSpy.mockClear();
      await unifiedResume();

      // Old AudioContext closed & replaced with a fresh CoreAudio-bound graph.
      expect(firstCtx.close).toHaveBeenCalledTimes(1);
      expect(createdContexts).toHaveLength(2);
      const secondAudio = getGlobalAudio();
      const secondCtx = createdContexts[1];
      expect(secondAudio).not.toBe(firstAudio);
      expect(secondAudio?.src).toBe("data:audio/mpeg;base64,SUQz");
      expect(secondAudio?.playbackRate).toBe(1.25);
      expect(secondCtx.gainNode.gain.setTargetAtTime).toHaveBeenCalledWith(2, 0, 0.02);
      expect(loadSpy).toHaveBeenCalled();
      expect(playSpy).toHaveBeenCalledTimes(1);

      // Saved seek position restores once metadata loads on the fresh element.
      secondAudio?.dispatchEvent(new Event("loadedmetadata"));
      expect(secondAudio?.currentTime).toBe(42.5);

      await unifiedStop();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it("closes AudioContext on unifiedStop and creates a fresh context on next play", async () => {
      const macTrack: AudioTrackInfo = {
        ...mockTrack,
        uri: "data:audio/mpeg;base64,SUQz",
        path: "/Users/paliz/Music/song.mp3",
      };

      await unifiedPlayTrack(macTrack);
      expect(createdContexts).toHaveLength(1);
      const firstCtx = createdContexts[0];

      await unifiedStop();
      expect(firstCtx.close).toHaveBeenCalledTimes(1);

      await unifiedPlayTrack(macTrack);
      expect(createdContexts).toHaveLength(2);

      await unifiedStop();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it("recovers an interrupted AudioContext on resume even on non-macOS", async () => {
      vi.spyOn(platform, "isMacOS").mockReturnValue(false);
      const track: AudioTrackInfo = {
        ...mockTrack,
        uri: "data:audio/mpeg;base64,SUQz",
        path: "/Users/paliz/Music/song.mp3",
      };

      await unifiedPlayTrack(track);
      expect(createdContexts).toHaveLength(1);
      const firstCtx = createdContexts[0];
      const audio = getGlobalAudio();
      if (!audio) throw new Error("expected globalAudio");
      Object.defineProperty(audio, "paused", { value: false, configurable: true });

      // WebKit sets state = "interrupted" on route/session interruptions while playing.
      firstCtx.state = "interrupted";
      firstCtx.emit("statechange");
      expect(firstCtx.resume).toHaveBeenCalled();

      // If still interrupted when user taps resume, rebuild cleanly.
      firstCtx.state = "interrupted";
      await unifiedResume();
      expect(firstCtx.close).toHaveBeenCalledTimes(1);
      expect(createdContexts).toHaveLength(2);

      await unifiedStop();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it("rebuilds live audio graph on mediaDevices devicechange on macOS", async () => {
      const listeners: Record<string, Array<() => void>> = {};
      Object.defineProperty(navigator, "mediaDevices", {
        value: {
          addEventListener: vi.fn((type: string, cb: () => void) => {
            listeners[type] = listeners[type] ?? [];
            listeners[type].push(cb);
          }),
        },
        configurable: true,
      });

      const macTrack: AudioTrackInfo = {
        ...mockTrack,
        uri: "data:audio/mpeg;base64,SUQz",
        path: "/Users/paliz/Music/song.mp3",
      };

      await unifiedPlayTrack(macTrack);
      expect(createdContexts).toHaveLength(1);
      const audio = getGlobalAudio();
      if (!audio) throw new Error("expected globalAudio");
      Object.defineProperty(audio, "paused", { value: false, configurable: true });

      for (const cb of listeners["devicechange"] ?? []) cb();
      await vi.waitFor(() => {
        expect(createdContexts).toHaveLength(2);
      });
      expect(createdContexts[0].close).toHaveBeenCalledTimes(1);

      await unifiedStop();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });
  });
});
