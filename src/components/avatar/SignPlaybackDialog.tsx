import { useEffect, useMemo, useState } from "react";
import { hasRecording, resolvePlan, type ResolvedItem } from "../../avatar/plan";
import { Player } from "../../avatar/player";
import { buildLexicon, tokenize } from "../../language/tokenizer";
import { useLibrary } from "../../storage/useLibrary";
import { Dialog } from "../Dialog";
import { AvatarStage } from "./AvatarStage";

/** Plays a piece of text on the avatar in a dialog (Conversation mode: "Show in signs"). */
export function SignPlaybackDialog({ text, onClose }: { text: string; onClose: () => void }) {
  const snapshot = useLibrary();
  const lexicon = useMemo(() => buildLexicon(snapshot.words), [snapshot.words]);
  const player = useMemo(() => new Player(), []);
  const [items, setItems] = useState<ResolvedItem[]>([]);

  useEffect(() => {
    let cancelled = false;
    void resolvePlan(tokenize(text, lexicon, { hasSign: hasRecording(snapshot.words) }), lexicon).then((plan) => {
      if (cancelled) return;
      setItems(plan.items);
      player.load(plan.timeline, true);
    });
    return () => {
      cancelled = true;
      player.pause();
    };
  }, [text, lexicon, player, snapshot.words]);

  return (
    <Dialog title={`“${text}”`} size="lg" onClose={onClose}>
      <AvatarStage player={player} items={items} />
    </Dialog>
  );
}
