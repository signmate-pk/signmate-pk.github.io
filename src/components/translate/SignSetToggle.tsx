import { updateSettings, useSettings, type Settings } from "../../state/settings";
import { Segmented } from "../ui";

const OPTIONS: readonly { value: Settings["signSet"]; label: string }[] = [
  { value: "words", label: "Words" },
  { value: "letters", label: "Letters" },
];

/** Switches live recognition between everyday words and fingerspelled letters (recognition/letters.ts). */
export function SignSetToggle() {
  const { signSet } = useSettings();
  return <Segmented label="Recognize" value={signSet} options={OPTIONS} onChange={(value) => updateSettings({ signSet: value })} />;
}
