/** Emergency quick phrases: one tap speaks them aloud and shows them full screen. */

export interface EmergencyPhrase {
  id: string;
  /** Button label (sign gloss style). */
  label: string;
  /** Shown huge on screen. */
  display: string;
  /** Spoken aloud. */
  speech: string;
  urdu: string;
}

export const EMERGENCY_PHRASES: readonly EmergencyPhrase[] = [
  { id: "help", label: "HELP", display: "I need help", speech: "Help! I need help, please.", urdu: "مجھے مدد چاہیے" },
  { id: "doctor", label: "DOCTOR", display: "Please call a doctor", speech: "Please call a doctor.", urdu: "براہِ مہربانی ڈاکٹر کو بلائیں" },
  { id: "pain", label: "PAIN", display: "I am in pain", speech: "I am in pain.", urdu: "مجھے درد ہو رہا ہے" },
  {
    id: "call-family",
    label: "CALL FAMILY",
    display: "Please call my family",
    speech: "Please call my family.",
    urdu: "براہِ مہربانی میرے گھر والوں کو فون کریں",
  },
];
