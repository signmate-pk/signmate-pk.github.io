import { Dialog } from "./Dialog";

const GROUPS: { title: string; keys: [string, string][] }[] = [
  {
    title: "Everywhere",
    keys: [
      ["?", "Show this list"],
      ["P", "Performance panel"],
      ["Ctrl + Shift + K", "Kiosk mode on / off"],
    ],
  },
  {
    title: "Translate and Conversation",
    keys: [
      ["Space", "Speak the sentence"],
      ["Backspace", "Remove the last word"],
      ["Esc", "Clear the sentence"],
    ],
  },
  {
    title: "Text → Sign",
    keys: [
      ["Space", "Play / pause"],
      ["← →", "Previous / next word"],
      ["R", "Replay"],
    ],
  },
  {
    title: "Learn",
    keys: [
      ["Enter", "Next word"],
      ["R", "Try again"],
      ["W", "Watch again"],
    ],
  },
  {
    title: "Training Studio",
    keys: [
      ["R", "Record a sample"],
      ["Esc", "Cancel recording"],
      ["Space / S / Backspace", "Bulk mode: pause / skip / redo"],
    ],
  },
];

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Keyboard shortcuts" size="lg" onClose={onClose}>
      <div className="shortcuts">
        {GROUPS.map((group) => (
          <section key={group.title}>
            <h3 className="section-title">{group.title}</h3>
            <dl className="shortcuts__list">
              {group.keys.map(([key, action]) => (
                <div key={key + action}>
                  <dt>
                    <kbd>{key}</kbd>
                  </dt>
                  <dd>{action}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
