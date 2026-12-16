/** The two-way chat of Conversation mode: signed sentences and typed/spoken replies, in order. */
import type { SentenceWord } from "../language/sentence";

export type Speaker = "signer" | "speaker";

export interface ChatMessage {
  id: number;
  from: Speaker;
  /** English text (for the signer: the smoothed sentence). */
  text: string;
  /** Signer messages: the signed words in sign order. */
  gloss?: string;
  words?: readonly SentenceWord[];
  at: number;
}

/** Messages kept in one conversation. */
export const MAX_MESSAGES = 300;

export class ConversationStore {
  private messages: readonly ChatMessage[] = [];
  private nextId = 1;
  private readonly listeners = new Set<() => void>();

  readonly getSnapshot = (): readonly ChatMessage[] => this.messages;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  add(message: Omit<ChatMessage, "id" | "at"> & { at?: number }): ChatMessage | null {
    const text = message.text.trim();
    if (!text) return null;
    const entry: ChatMessage = { ...message, text, id: this.nextId++, at: message.at ?? Date.now() };
    // Bounded: a conversation left running all day keeps only its latest messages.
    this.messages = [...this.messages.slice(-(MAX_MESSAGES - 1)), entry];
    for (const listener of this.listeners) listener();
    return entry;
  }

  /** The newest message from one side. */
  lastFrom(from: Speaker): ChatMessage | null {
    for (let i = this.messages.length - 1; i >= 0; i -= 1) if (this.messages[i].from === from) return this.messages[i];
    return null;
  }

  clear(): void {
    if (this.messages.length === 0) return;
    this.messages = [];
    for (const listener of this.listeners) listener();
  }
}

export const conversation = new ConversationStore();
