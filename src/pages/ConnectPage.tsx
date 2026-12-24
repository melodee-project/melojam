import {
  ArrowRight,
  Check,
  ChevronDown,
  CircleHelp,
  Clipboard,
  ExternalLink,
  LoaderCircle,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { auth, errorMessage } from "../lib/api";
import { copyText } from "../lib/clipboard";
import { notify } from "../lib/toast";
import type { DevicePrompt, ServerConfig, SessionInfo } from "../lib/types";

type Props = {
  onConnected: (session: SessionInfo) => void;
};

type Phase = "form" | "waiting";

const CONNECT_STORAGE_KEY = "melojam.connect";

function rememberedConfig(): Partial<ServerConfig> {
  try {
    return JSON.parse(localStorage.getItem(CONNECT_STORAGE_KEY) ?? "{}") as Partial<ServerConfig>;
  } catch {
    return {};
  }
}

export function ConnectPage({ onConnected }: Props) {
  const remembered = useRef(rememberedConfig());
  const [serverUrl, setServerUrl] = useState(remembered.current.serverUrl ?? "");
  const [caPath, setCaPath] = useState(remembered.current.caPath ?? "");
  const [clientId, setClientId] = useState(remembered.current.clientId ?? "melojam");
  const [advanced, setAdvanced] = useState(Boolean(remembered.current.caPath));
  const [phase, setPhase] = useState<Phase>("form");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<DevicePrompt | null>(null);
  const [copied, setCopied] = useState(false);
  const [slowPoll, setSlowPoll] = useState(false);

  useEffect(() => {
    let active = true;
    auth
      .lastConfig()
      .then((config) => {
        if (!active || !config) return;
        setServerUrl((current) => current || config.serverUrl);
        setCaPath((current) => current || config.caPath || "");
        setClientId((current) => current || config.clientId || "melojam");
        if (config.caPath) setAdvanced(true);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const pollDevice = useCallback(async () => {
    try {
      const result = await auth.poll();
      if (result.status === "authorized" && result.session) {
        setPrompt(null);
        setBusy(false);
        setPhase("form");
        if (result.warning) {
          notify("Signed in, but the session was not saved", result.warning, "error");
        }
        onConnected(result.session);
        return true;
      }
      if (result.status === "denied" || result.status === "expired" || result.status === "error") {
        setPrompt(null);
        setBusy(false);
        setPhase("form");
        setError(result.message ?? "The sign-in request did not complete.");
        void auth.cancel();
        return true;
      }
      if (result.status === "slow_down") setSlowPoll(true);
      return false;
    } catch (pollError) {
      setPrompt(null);
      setBusy(false);
      setPhase("form");
      setError(errorMessage(pollError));
      return true;
    }
  }, [onConnected]);

  useEffect(() => {
    if (!prompt) return;
    let stopped = false;
    let timer: number | null = null;
    const interval = Math.max(1, prompt.interval || 5);
    let attempts = 0;
    const schedule = () => {
      if (stopped) return;
      const wait = interval + (attempts > 0 && slowPoll ? 5 : 0);
      timer = window.setTimeout(tick, wait * 1000);
    };
    const tick = async () => {
      if (stopped) return;
      attempts += 1;
      const finished = await pollDevice();
      if (!finished) schedule();
    };
    schedule();
    return () => {
      stopped = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [prompt, pollDevice, slowPoll]);

  useEffect(() => {
    return () => {
      void auth.cancel();
    };
  }, []);

  async function connect() {
    setError(null);
    setInfo(null);
    const trimmed = serverUrl.trim();
    if (!trimmed) {
      setError("Enter the address of your Melodee server.");
      return;
    }
    setBusy(true);
    const config: ServerConfig = {
      serverUrl: trimmed,
      caPath: caPath.trim() || null,
      clientId: clientId.trim() || "melojam",
    };
    try {
      localStorage.setItem(CONNECT_STORAGE_KEY, JSON.stringify(config));
      const probe = await auth.probeServer(config);
      if (!probe.supported) {
        setError(probe.message ?? "This Melodee server is not supported by this version of the player.");
        setBusy(false);
        return;
      }
      setInfo(`${probe.apiTitle} · API ${probe.apiVersion}`);
      const nextPrompt = await auth.begin(config);
      setPrompt(nextPrompt);
      setPhase("waiting");
      setSlowPoll(false);
      auth.openExternal(nextPrompt.verificationUri).catch(() => undefined);
    } catch (connectError) {
      setError(errorMessage(connectError));
      setBusy(false);
    }
  }

  async function openBrowser() {
    if (!prompt) return;
    try {
      await auth.openExternal(prompt.verificationUri);
    } catch (openError) {
      notify("Could not open your browser", errorMessage(openError), "error");
    }
  }

  async function copyCode() {
    if (!prompt) return;
    const ok = await copyText(prompt.userCode);
    setCopied(ok);
    if (!ok) notify("Copy failed", "Select the code and copy it manually.", "error");
    window.setTimeout(() => setCopied(false), 1800);
  }

  async function cancelSignIn() {
    await auth.cancel().catch(() => undefined);
    setPrompt(null);
    setPhase("form");
    setBusy(false);
    setSlowPoll(false);
  }

  const canConnect = !busy && serverUrl.trim().length > 0;

  return (
    <div className="connect-page">
      <div className="connect-orbit connect-orbit--a" aria-hidden="true" />
      <div className="connect-orbit connect-orbit--b" aria-hidden="true" />
      <div className="connect-grain" aria-hidden="true" />

      <header className="connect-topbar">
        <div className="brand brand--connect">
          <img src="/logo.png" alt="" className="brand__mark" />
          <div>
            <div className="brand__name">MeloJam</div>
            <div className="brand__sub">Listening Room</div>
          </div>
        </div>
        <div className="connect-secure">
          <ShieldCheck size={15} />
          <span>Native client for your own server</span>
        </div>
      </header>

      <main className="connect-layout">
        <section className="connect-intro">
          <div className="eyebrow">
            <Sparkles size={13} />
            Your records, beautifully kept
          </div>
          <h1 className="connect-title">
            Music looks better
            <br />
            <em>up close.</em>
          </h1>
          <p className="connect-lead">
            A considered desktop home for the music on your Melodee server. Warm light, deep shadow, and your
            collection right where you left it.
          </p>
          <div className="connect-pillars">
            <div className="pillar">
              <span className="pillar__icon">
                <Radio size={18} />
              </span>
              <div>
                <strong>Built for long listens</strong>
                <span>Queues of hundreds of songs, with the next one already waiting.</span>
              </div>
            </div>
            <div className="pillar">
              <span className="pillar__icon">
                <Sparkles size={18} />
              </span>
              <div>
                <strong>Artwork leads the way</strong>
                <span>Album covers, portraits and playlists shape the room you listen in.</span>
              </div>
            </div>
            <div className="pillar">
              <span className="pillar__icon">
                <ShieldCheck size={18} />
              </span>
              <div>
                <strong>Yours alone</strong>
                <span>
                  Sign-in happens in your browser and the session stays locked in your system keychain.
                </span>
              </div>
            </div>
          </div>
        </section>

        <section className="connect-card" aria-live="polite">
          {phase === "form" ? (
            <>
              <div className="connect-card__top">
                <div>
                  <div className="eyebrow eyebrow--muted">Get started</div>
                  <h2>Connect your server</h2>
                  <p>
                    Enter the address of your Melodee instance. You will approve the request in the browser.
                  </p>
                </div>
                <div className="connect-badge">
                  <span className="status-dot" />
                  Local &amp; private
                </div>
              </div>

              <form
                className="connect-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void connect();
                }}
              >
                <label className="field">
                  <span className="field__label">Server address</span>
                  <input
                    className="input"
                    value={serverUrl}
                    onChange={(event) => setServerUrl(event.target.value)}
                    placeholder="https://music.example.com"
                    spellCheck={false}
                    autoCapitalize="none"
                    autoComplete="url"
                    inputMode="url"
                    data-testid="server-url"
                  />
                  <span className="field__hint">
                    Use the full Melodee origin, without an /api path. Loopback HTTP is allowed for
                    development.
                  </span>
                </label>

                <button
                  type="button"
                  className="advanced-toggle"
                  onClick={() => setAdvanced((value) => !value)}
                  aria-expanded={advanced}
                >
                  <span>Advanced connection options</span>
                  <ChevronDown size={15} className={advanced ? "rotate" : ""} />
                </button>

                {advanced ? (
                  <div className="advanced-fields">
                    <label className="field">
                      <span className="field__label">Custom CA certificate path</span>
                      <input
                        className="input"
                        value={caPath}
                        onChange={(event) => setCaPath(event.target.value)}
                        placeholder="/path/to/private-ca.pem"
                        spellCheck={false}
                      />
                      <span className="field__hint">
                        Optional. The file is read as a trusted root for this server; certificate verification
                        always stays on.
                      </span>
                    </label>
                    <label className="field">
                      <span className="field__label">Device client ID</span>
                      <input
                        className="input"
                        value={clientId}
                        onChange={(event) => setClientId(event.target.value)}
                        placeholder="melojam"
                        spellCheck={false}
                      />
                      <span className="field__hint">
                        Your server must allowlist this client for browser-approved device sign-in.
                      </span>
                    </label>
                  </div>
                ) : null}

                {error ? (
                  <div className="form-notice form-notice--error" role="alert">
                    <CircleHelp size={17} />
                    <div>{error}</div>
                  </div>
                ) : null}
                {info ? (
                  <div className="form-notice form-notice--info">
                    <Check size={17} />
                    <div>{info}</div>
                  </div>
                ) : null}

                <button type="submit" className="button button--primary button--wide" disabled={!canConnect}>
                  {busy ? <LoaderCircle size={18} className="spin" /> : null}
                  {busy ? "Connecting…" : "Connect & sign in"}
                  {!busy ? <ArrowRight size={18} /> : null}
                </button>
                <p className="connect-footnote">
                  MeloJam requests{" "}
                  <strong>catalog, favorites, playlist, history and playback-reporting</strong> access. It
                  never receives your password.
                </p>
              </form>
            </>
          ) : (
            <div className="device-flow">
              <div className="connect-card__top">
                <div>
                  <div className="eyebrow eyebrow--muted">One more step</div>
                  <h2>Approve this device</h2>
                  <p>
                    A browser window should have opened. Sign in to Melodee and enter this code to let the
                    player connect.
                  </p>
                </div>
                <div className="connect-badge connect-badge--waiting">
                  <LoaderCircle size={12} className="spin" />
                  Waiting
                </div>
              </div>

              <button
                className="device-code"
                onClick={() => void copyCode()}
                type="button"
                aria-label="Copy device code"
              >
                <span>{prompt?.userCode}</span>
                {copied ? <Check size={22} /> : <Clipboard size={22} />}
              </button>

              <div className="device-actions">
                <button
                  type="button"
                  className="button button--primary button--wide"
                  onClick={() => void openBrowser()}
                >
                  <ExternalLink size={17} />
                  Open browser
                </button>
                <button type="button" className="button button--quiet" onClick={() => void copyCode()}>
                  {copied ? "Copied" : "Copy code"}
                </button>
              </div>

              <div className="device-progress">
                <span className="device-progress__pulse" />
                <div>
                  <strong>Listening for approval</strong>
                  <span>
                    Keep this window open. The code expires in{" "}
                    {prompt ? Math.max(1, Math.round(prompt.expiresIn / 60)) : 10} minutes.
                  </span>
                </div>
              </div>

              {slowPoll ? (
                <div className="form-notice form-notice--info">
                  <RefreshCw size={15} />
                  <div>The server asked us to poll a little more slowly. Still waiting for approval.</div>
                </div>
              ) : null}

              <div className="device-footer">
                <p>
                  Didn't see a browser?{" "}
                  <button type="button" className="text-button" onClick={() => void openBrowser()}>
                    Open the approval page
                  </button>
                </p>
                <button type="button" className="button button--quiet" onClick={() => void cancelSignIn()}>
                  Cancel sign in
                </button>
              </div>

              {error ? (
                <div className="form-notice form-notice--error" role="alert">
                  <CircleHelp size={17} />
                  <div>{error}</div>
                </div>
              ) : null}
            </div>
          )}
        </section>
      </main>

      <footer className="connect-footer">
        <span>Private by design · No telemetry</span>
        <span>Uses the Melodee Native API</span>
      </footer>
    </div>
  );
}
