/**
 * Speech → text with the browser's Web Speech API. In Chrome this uses Google's online speech service,
 * so it needs internet; typing always works offline, and the UI says so. The listening itself (restarts,
 * steady final text, cleanup) is in speechSession.ts.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { SpeechSession, type RecognitionConstructor } from "./speechSession";

function recognitionConstructor(): RecognitionConstructor | null {
  const scope = window as unknown as { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}

/** `onText(text, final)` receives the words heard so far, then the final text. */
export function useSpeechInput(onText: (text: string, final: boolean) => void) {
  const supported = recognitionConstructor() !== null;
  const online = useOnline();
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const session = useRef<SpeechSession | null>(null);
  const callback = useRef(onText);
  useEffect(() => {
    callback.current = onText;
  });

  const start = useCallback(() => {
    if (!session.current) {
      const Constructor = recognitionConstructor();
      if (!Constructor) return;
      session.current = new SpeechSession(Constructor, {
        onText: (text, final) => callback.current(text, final),
        onListening: setListening,
        onError: setError,
      });
    }
    session.current.start();
  }, []);

  const stop = useCallback(() => session.current?.stop(), []);

  useEffect(
    () => () => {
      session.current?.dispose();
      session.current = null;
    },
    [],
  );

  return { supported, available: supported && online, online, listening, error, start, stop };
}
