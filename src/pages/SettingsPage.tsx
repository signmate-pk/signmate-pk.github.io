import { AudioLines, Check, Copy, Cpu, Gauge, Library, Monitor, Palette, RotateCcw, ScrollText, Trash2, Video } from "lucide-react";
import { StarterCredits } from "../components/StarterCredits";
import { ThemeGrid } from "../components/ThemePicker";
import { routeHref } from "../app/router";
import { enterKiosk } from "../kiosk/session";
import { speak, speechSupported, useVoices } from "../language/speech";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { clearDiagnostics, getDiagnostics, subscribeDiagnostics } from "../lib/diagnostics";
import { fewShotThreshold } from "../recognition/combine";
import {
  resetSettings,
  SENTENCE_PAUSE_CHOICES,
  SPEECH_RATE_CHOICES,
  updateSettings,
  useSettings,
  type Settings,
} from "../state/settings";
import { getEngine } from "../tracking/engine";
import { useEngineStatus } from "../tracking/hooks";
import { SettingRow, Segmented, Switch } from "../components/ui";

function Section({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section className="card settings-section">
      <header className="card__header">
        <h2 className="settings-section__title">
          {icon}
          {title}
        </h2>
      </header>
      {children}
    </section>
  );
}

function ToggleRow({
  title,
  description,
  setting,
}: {
  title: string;
  description?: string;
  setting: { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];
}) {
  const settings = useSettings();
  return (
    <SettingRow title={title} description={description}>
      {(id) => (
        <Switch id={id} label={title} checked={settings[setting]} onChange={(value) => updateSettings({ [setting]: value })} />
      )}
    </SettingRow>
  );
}

function CameraSelect() {
  const settings = useSettings();
  const status = useEngineStatus();
  const live = status.camera.state === "live";
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      getEngine()
        .camera.listDevices()
        .then((list) => {
          if (!cancelled) setDevices(list);
        })
        .catch(() => undefined);
    };
    refresh();
    navigator.mediaDevices?.addEventListener?.("devicechange", refresh);
    return () => {
      cancelled = true;
      navigator.mediaDevices?.removeEventListener?.("devicechange", refresh);
    };
  }, [live]); // device names become readable once camera permission is granted

  return (
    <SettingRow
      title="Camera"
      description={status.camera.state === "live" ? `In use: ${status.camera.label}` : "Choose which webcam to use."}
    >
      {(id) => (
        <select
          id={id}
          className="select"
          value={settings.cameraId ?? ""}
          onChange={(event) => updateSettings({ cameraId: event.target.value || null })}
        >
          <option value="">Default camera</option>
          {devices.map((device, index) => (
            <option key={device.deviceId || index} value={device.deviceId}>
              {device.label || `Camera ${index + 1}`}
            </option>
          ))}
        </select>
      )}
    </SettingRow>
  );
}

function DeviceInfo() {
  const status = useEngineStatus();
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const chrome = /(?:Chrome|Edg)\/(\d+)/.exec(navigator.userAgent);
  const rows: [string, string][] = [
    ["Browser", chrome ? `${navigator.userAgent.includes("Edg/") ? "Edge" : "Chrome"} ${chrome[1]}` : "Unknown"],
    ["CPU threads", String(navigator.hardwareConcurrency || "?")],
    ["Memory", memory ? `≥ ${memory} GB` : "Unknown"],
    ["Screen", `${window.screen.width}×${window.screen.height} @${window.devicePixelRatio}x`],
    [
      "Tracker",
      status.models.state === "ready"
        ? `${status.models.delegate}, loaded in ${(status.models.loadMs / 1000).toFixed(1)} s${status.models.note ? ` (${status.models.note})` : ""}`
        : status.models.state,
    ],
  ];
  return (
    <dl className="info-grid">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Diagnostics() {
  const entries = useSyncExternalStore(subscribeDiagnostics, getDiagnostics);
  const [copied, setCopied] = useState(false);
  const recent = entries.slice(-60).reverse();
  const copy = () => {
    const text = entries
      .map((entry) => `${new Date(entry.time).toISOString()} [${entry.level}] ${entry.source}: ${entry.message}`)
      .join("\n");
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => undefined);
  };
  return (
    <>
      <div className="row gap-sm diagnostics__actions">
        <button type="button" className="btn btn--small" onClick={copy} disabled={entries.length === 0}>
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />} {copied ? "Copied" : "Copy log"}
        </button>
        <button type="button" className="btn btn--small" onClick={clearDiagnostics} disabled={entries.length === 0}>
          <Trash2 aria-hidden="true" /> Clear
        </button>
      </div>
      {recent.length === 0 ? (
        <p className="muted">No messages yet.</p>
      ) : (
        <ol className="diagnostics">
          {recent.map((entry) => (
            <li key={entry.id} className={`diagnostics__entry diagnostics__entry--${entry.level}`}>
              <time>{new Date(entry.time).toLocaleTimeString()}</time>
              <span className="diagnostics__source">{entry.source}</span>
              <span className="diagnostics__message">{entry.message}</span>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

function RecognitionSection() {
  const settings = useSettings();
  const voices = useVoices();
  const english = voices.filter((voice) => voice.lang.toLowerCase().startsWith("en"));
  const listed = english.length > 0 ? english : voices;
  return (
    <Section icon={<AudioLines aria-hidden="true" />} title="Recognition & speech">
      <SettingRow
        title="Confidence needed"
        description={`Translate and Conversation add SignMate’s best guess even below this. Below it, some signs are tried again first to find a surer word. The Accuracy Test still counts signs below it as “?”. Now ${Math.round(settings.recognitionThreshold * 100)}% (${Math.round(fewShotThreshold(settings.recognitionThreshold) * 100)}% for a word you recorded but have not retrained yet).`}
      >
        {(id) => (
          <input
            id={id}
            type="range"
            className="range"
            min={20}
            max={95}
            step={5}
            value={Math.round(settings.recognitionThreshold * 100)}
            onChange={(event) => updateSettings({ recognitionThreshold: Number(event.target.value) / 100 })}
          />
        )}
      </SettingRow>
      <SettingRow title="Sentence ends after a pause of">
        {() => (
          <Segmented
            label="Sentence pause"
            value={String(settings.sentencePauseMs)}
            options={SENTENCE_PAUSE_CHOICES.map((ms) => ({ value: String(ms), label: `${ms / 1000} s` }))}
            onChange={(value) => updateSettings({ sentencePauseMs: Number(value) })}
          />
        )}
      </SettingRow>
      <ToggleRow
        title="End-of-sentence gesture"
        description="Both open hands, palms toward the camera, held for half a second, finishes the sentence."
        setting="endGesture"
      />
      <ToggleRow
        title="Recognize left-handed signing"
        description="Also matches every sign made with the other hand (mirror image)."
        setting="mirroredSigning"
      />
      <SettingRow
        title="Subtitles"
        description="A second-language line under each sentence, word by word, from an offline dictionary (draft Urdu: have it checked by a native speaker)."
      >
        {() => (
          <Segmented
            label="Subtitles"
            value={settings.subtitleLanguage}
            options={[
              { value: "off", label: "Off" },
              { value: "ur", label: "Urdu" },
            ]}
            onChange={(subtitleLanguage) => updateSettings({ subtitleLanguage })}
          />
        )}
      </SettingRow>
      <ToggleRow title="Speak finished sentences automatically" setting="autoSpeak" />
      <SettingRow
        title="Voice"
        description={speechSupported() ? "Voices marked “offline” work without internet." : "This browser cannot speak."}
      >
        {(id) => (
          <select
            id={id}
            className="select"
            value={settings.voiceUri ?? ""}
            onChange={(event) => updateSettings({ voiceUri: event.target.value || null })}
            disabled={!speechSupported()}
          >
            <option value="">Automatic (offline English voice)</option>
            {listed.map((voice) => (
              <option key={voice.voiceURI} value={voice.voiceURI}>
                {voice.name} ({voice.lang}){voice.localService ? " · offline" : ""}
              </option>
            ))}
          </select>
        )}
      </SettingRow>
      <SettingRow title="Speaking speed">
        {() => (
          <div className="row gap-sm">
            <Segmented
              label="Speaking speed"
              value={String(settings.speechRate)}
              options={SPEECH_RATE_CHOICES.map((rate) => ({ value: String(rate), label: rate === 1 ? "Normal" : rate < 1 ? "Slower" : "Faster" }))}
              onChange={(value) => updateSettings({ speechRate: Number(value) })}
            />
            <button
              type="button"
              className="btn btn--small"
              onClick={() => speak("Hello, I am SignMate.", { voiceUri: settings.voiceUri, rate: settings.speechRate })}
              disabled={!speechSupported()}
            >
              Test
            </button>
          </div>
        )}
      </SettingRow>
    </Section>
  );
}

export function SettingsPage() {
  const settings = useSettings();
  return (
    <div className="settings">
      <div className="page-head">
        <h1>Settings</h1>
        <p className="muted">Saved on this computer. Everything runs offline.</p>
      </div>

      <div className="settings__grid">
        <Section icon={<Palette aria-hidden="true" />} title="Appearance">
          <div className="setting-row setting-row--stack">
            <div className="setting-row__text">
              <span className="setting-row__title">Theme</span>
              <p className="setting-row__description">Ten colour themes. High contrast below works with every one.</p>
            </div>
            <ThemeGrid />
          </div>
          <ToggleRow title="High contrast" description="Pure black and white with a bright accent." setting="highContrast" />
          <ToggleRow title="Large text" description="Bigger text everywhere, for projectors and visitors." setting="largeText" />
        </Section>

        <Section icon={<Monitor aria-hidden="true" />} title="Exhibition">
          <SettingRow
            title="Kiosk mode"
            description="Full screen with large text, a welcome screen for visitors, and a full reset after 60 seconds without anyone using it. Training and Settings are hidden. To leave: hold the exit button for 2 seconds, or press Ctrl + Shift + K."
          >
            {() => (
              <button type="button" className="btn btn--primary" onClick={enterKiosk}>
                <Monitor aria-hidden="true" /> Start kiosk mode
              </button>
            )}
          </SettingRow>
          <ToggleRow
            title="Speak signed messages in Conversation"
            description="Reads each signed sentence aloud for the hearing person."
            setting="conversationSpeak"
          />
        </Section>

        <Section icon={<Video aria-hidden="true" />} title="Camera">
          <CameraSelect />
          <SettingRow
            title="Camera quality"
            description="Auto lowers the resolution by itself if this laptop cannot keep up, instead of lagging."
          >
            {() => (
              <Segmented
                label="Camera quality"
                value={settings.cameraQuality}
                options={[
                  { value: "auto", label: "Auto" },
                  { value: "720p", label: "720p" },
                  { value: "540p", label: "540p" },
                  { value: "360p", label: "360p" },
                ]}
                onChange={(cameraQuality) => updateSettings({ cameraQuality })}
              />
            )}
          </SettingRow>
          <ToggleRow title="Mirror view" description="Show the camera like a mirror (recommended)." setting="mirror" />
          <ToggleRow
            title="Show camera image"
            description="Turn off for a privacy view that shows only the skeleton."
            setting="showVideo"
          />
          <ToggleRow
            title="Keep camera on between screens"
            description="Switching screens is instant. Turn off to release the camera on non-camera screens."
            setting="keepCameraOn"
          />
        </Section>

        <Section icon={<Cpu aria-hidden="true" />} title="Tracking">
          <SettingRow title="Processor" description="Auto uses the graphics chip and falls back to the CPU if needed.">
            {() => (
              <Segmented
                label="Processor"
                value={settings.delegate}
                options={[
                  { value: "auto", label: "Auto" },
                  { value: "GPU", label: "GPU" },
                  { value: "CPU", label: "CPU" },
                ]}
                onChange={(delegate) => updateSettings({ delegate })}
              />
            )}
          </SettingRow>
          <SettingRow title="Smoothing" description="Removes jitter. Higher is steadier but reacts a little later.">
            {() => (
              <Segmented
                label="Smoothing"
                value={settings.smoothing}
                options={[
                  { value: "off", label: "Off" },
                  { value: "low", label: "Low" },
                  { value: "medium", label: "Medium" },
                  { value: "high", label: "High" },
                ]}
                onChange={(smoothing) => updateSettings({ smoothing })}
              />
            )}
          </SettingRow>
          <ToggleRow
            title="Track face & upper body"
            description="Knows where the hands are relative to the face and chest. Needed for accurate recognition."
            setting="poseEnabled"
          />
          <ToggleRow title="Show hand skeleton" setting="showSkeleton" />
          <ToggleRow title="Show upper body" setting="showPose" />
          <ToggleRow title="Live performance panel" description="FPS, timings and latency. Shortcut: P." setting="showPerf" />
        </Section>

        <RecognitionSection />

        <Section icon={<Library aria-hidden="true" />} title="Starter library & credits">
          <StarterCredits />
        </Section>

        <Section icon={<ScrollText aria-hidden="true" />} title="This device & diagnostics">
          <SettingRow
            title="Accuracy & performance test"
            description="Accuracy per word, the most confused pairs, and every speed target measured on this laptop."
          >
            {() => (
              <a className="btn" href={routeHref("accuracy")}>
                <Gauge aria-hidden="true" /> Open the Accuracy Test
              </a>
            )}
          </SettingRow>
          <DeviceInfo />
          <Diagnostics />
          <div className="settings__reset">
            <button type="button" className="btn" onClick={resetSettings}>
              <RotateCcw aria-hidden="true" /> Reset all settings
            </button>
          </div>
        </Section>
      </div>
    </div>
  );
}
